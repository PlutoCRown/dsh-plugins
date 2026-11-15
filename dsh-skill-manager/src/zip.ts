import { inflateRawSync } from 'node:zlib'
import { ActionError } from './errors.js'

export interface ZipFile { path: string; data: Buffer }

const LIMITS = { maxFiles: 2000, maxBytes: 80 * 1024 * 1024, maxFile: 20 * 1024 * 1024 }

function safePath(name: string): string | undefined {
  const path = name.replaceAll('\\', '/')
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return undefined
  const parts = path.split('/').filter(part => part !== '' && part !== '.')
  if (parts.length === 0 || parts.some(part => part === '..')) return undefined
  if (parts[0] === '__MACOSX' || parts.at(-1) === '.DS_Store') return undefined
  return parts.join('/')
}

/** Read an uncompressed or deflate zip. Encrypted archives and zip64 are refused. */
export function readZip(buffer: Buffer, limits = LIMITS): ZipFile[] {
  let end = -1
  const min = Math.max(0, buffer.length - 22 - 65_535)
  for (let offset = buffer.length - 22; offset >= min; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) { end = offset; break }
  }
  if (end < 0) throw new ActionError('zip-invalid', '这个文件不是可读取的 zip')
  const count = buffer.readUInt16LE(end + 8)
  const directory = buffer.readUInt32LE(end + 16)
  if (count === 0xffff || directory === 0xffffffff) throw new ActionError('zip-unsupported', '不支持 zip64')
  const files: ZipFile[] = []
  let total = 0
  let cursor = directory
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) throw new ActionError('zip-invalid', 'zip 目录不完整')
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const size = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const local = buffer.readUInt32LE(cursor + 42)
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength)
    cursor += 46 + nameLength + extraLength + commentLength
    if ((flags & 1) !== 0) throw new ActionError('zip-unsupported', '不支持加密的 zip')
    if (method !== 0 && method !== 8) continue
    if (name.endsWith('/')) continue
    const path = safePath(name)
    if (path === undefined) throw new ActionError('zip-invalid', 'zip 里有越出压缩包的路径')
    if (size > limits.maxFile || compressedSize > limits.maxFile) throw new ActionError('zip-too-large', 'zip 里有过大的文件')
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw new ActionError('zip-invalid', 'zip 本地文件头不完整')
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)
    if (compressed.length !== compressedSize) throw new ActionError('zip-invalid', 'zip 内容被截断')
    const data = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed)
    if (data.length !== size && size !== 0) throw new ActionError('zip-invalid', 'zip 解压后的大小对不上')
    total += data.length
    if (files.length >= limits.maxFiles || total > limits.maxBytes) throw new ActionError('zip-too-large', 'zip 解压后超出限制')
    files.push({ path, data })
  }
  return files
}
