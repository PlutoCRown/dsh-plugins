import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { SKILL_FILE_MAX } from './constants.js'
import { ActionError, messageOf } from './errors.js'
import { checkSkillName, newSkillText, parseSkillFile, replaceSkillName } from './frontmatter.js'
import { displayPath } from './catalog.js'

export function skillRoot(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return join(env.DSH_HOME || join(home, '.dsh'), 'skills')
}

export function expandHome(path: string, home = homedir()): string {
  if (path === '~') return home
  if (path.startsWith('~/')) return join(home, path.slice(2))
  return path
}

async function directory(path: string): Promise<boolean> {
  return lstat(path).then(info => info.isDirectory(), () => false)
}

export async function checkFolder(value: unknown, home = homedir()): Promise<string | undefined> {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const expanded = expandHome(value.trim(), home)
  if (!isAbsolute(expanded)) throw new ActionError('bad-request', '请填写绝对路径')
  const resolved = await realpath(expanded).catch(() => undefined)
  if (resolved === undefined || !(await directory(resolved))) throw new ActionError('bad-request', '这个文件夹不存在')
  return resolved
}

function contained(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

async function copyTree(from: string, to: string, budget = { files: 0, bytes: 0 }): Promise<void> {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === '.DS_Store' || entry.name === 'node_modules') continue
    const src = join(from, entry.name)
    const dest = join(to, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) await copyTree(src, dest, budget)
    else if (entry.isFile()) {
      const info = await lstat(src)
      budget.files += 1
      budget.bytes += info.size
      if (budget.files > 200 || budget.bytes > 20 * 1024 * 1024) throw new ActionError('skill-too-large', 'Skill 文件夹太大，没有导入')
      await copyFile(src, dest)
    }
  }
}

export async function createSkill(root: string, name: string, description: string): Promise<string> {
  const skill = checkSkillName(name)
  const dir = join(root, skill)
  if (await directory(dir)) throw new ActionError('skill-exists', `已经有名为 ${skill} 的 Skill`)
  await mkdir(root, { recursive: true })
  await mkdir(dir)
  const path = join(dir, 'SKILL.md')
  try {
    await writeFile(path, newSkillText(skill, description), { flag: 'wx' })
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  return path
}

export async function readSkill(path: string): Promise<string> {
  const text = await readFile(path, 'utf8')
  if (text.length > SKILL_FILE_MAX) throw new ActionError('skill-text-too-long', 'SKILL.md 太长，无法在页面里打开')
  return text
}

export async function writeSkill(path: string, name: string, text: string, base: unknown, overwrite: boolean): Promise<boolean> {
  if (typeof text !== 'string' || text.trim() === '') throw new ActionError('skill-text-empty', 'SKILL.md 不能是空的')
  if (text.length > SKILL_FILE_MAX) throw new ActionError('skill-text-too-long', 'SKILL.md 超过长度限制')
  const current = await readFile(path, 'utf8')
  const plain = (value: string) => value.replace(/\r\n?/g, '\n')
  if (!overwrite && typeof base === 'string' && plain(base) !== plain(current) && plain(text) !== plain(current)) {
    throw new ActionError('skill-conflict', '这个文件在你编辑期间被改过')
  }
  const parsed = parseSkillFile(text)
  if (parsed.fields.name !== undefined && parsed.fields.name !== name) throw new ActionError('skill-name-invalid', '文件里的 name 要和这个 Skill 的名称一致')
  if (plain(text) === plain(current)) return false
  const next = current.includes('\r\n') ? plain(text).replace(/\n/g, '\r\n') : plain(text)
  await writeFile(path, next)
  return true
}

export interface SkillCandidate {
  path: string
  folder: string
  name?: string
  description?: string
  problem?: string
}

export async function candidatesIn(folder: string): Promise<SkillCandidate[]> {
  const own = join(folder, 'SKILL.md')
  const dirs = await readFile(own, 'utf8').then(() => [folder], async () => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    return entries.filter(entry => entry.isDirectory()).map(entry => join(folder, entry.name))
  })
  const found: SkillCandidate[] = []
  for (const dir of dirs) {
    const file = join(dir, 'SKILL.md')
    const folderName = basename(dir)
    try {
      const parsed = parseSkillFile(await readFile(file, 'utf8'))
      const name = parsed.fields.name
      found.push({
        path: dir,
        folder: folderName,
        ...typeof name === 'string' ? { name } : {},
        ...parsed.fields.description !== undefined ? { description: parsed.fields.description } : {},
        ...typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ? { problem: 'name-invalid' } : {},
      })
    } catch (error) {
      found.push({ path: dir, folder: folderName, problem: error instanceof ActionError ? error.code : 'unreadable' })
    }
  }
  return found
}

export async function importDirectory(root: string, from: string, name: string): Promise<string> {
  const skill = checkSkillName(name)
  const source = await realpath(from)
  const file = join(source, 'SKILL.md')
  await readFile(file, 'utf8').catch(() => { throw new ActionError('skill-no-file', '这个文件夹里没有 SKILL.md') })
  const dest = join(root, skill)
  if (await directory(dest)) throw new ActionError('skill-exists', `已经有名为 ${skill} 的 Skill`)
  if (!contained(resolve(root), resolve(dest))) throw new ActionError('bad-request', '导入位置不在 DSH 的 Skill 目录里')
  await mkdir(root, { recursive: true })
  await copyTree(source, dest)
  const text = await readFile(join(dest, 'SKILL.md'), 'utf8')
  const rewritten = replaceSkillName(text, skill)
  if (rewritten !== text) await writeFile(join(dest, 'SKILL.md'), rewritten)
  return join(dest, 'SKILL.md')
}

export interface TrashEntry { id: string; name: string; from: string; at: number; description?: string }

export async function moveToTrash(trashRoot: string, from: string, name: string, description?: string): Promise<TrashEntry> {
  const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
  const dir = join(trashRoot, id)
  await mkdir(dir, { recursive: true })
  const entry: TrashEntry = { id, name, from, at: Date.now(), ...description === undefined ? {} : { description } }
  await writeFile(join(dir, 'meta.json'), JSON.stringify(entry))
  const dest = join(dir, 'skill')
  try {
    await rename(from, dest)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await copyTree(from, dest)
    await rm(from, { recursive: true, force: true })
  }
  return entry
}

export async function listTrash(trashRoot: string): Promise<TrashEntry[]> {
  const entries = await readdir(trashRoot, { withFileTypes: true }).catch(() => [])
  const found: TrashEntry[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const meta = JSON.parse(await readFile(join(trashRoot, entry.name, 'meta.json'), 'utf8')) as TrashEntry
      if (typeof meta?.id === 'string' && typeof meta.from === 'string') found.push(meta)
    } catch {
      // A damaged trash entry stays on disk and is left out of the list.
    }
  }
  return found.sort((left, right) => right.at - left.at)
}

export async function restoreTrash(trashRoot: string, id: string): Promise<void> {
  if (!/^[\w-]+$/.test(id)) throw new ActionError('bad-request', '回收站记录无效')
  const dir = join(trashRoot, id)
  const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')) as TrashEntry
  if (typeof meta.from !== 'string' || !isAbsolute(meta.from) || meta.from.startsWith(trashRoot)) throw new ActionError('bad-request', '这条记录没有可恢复的位置')
  if (await directory(meta.from)) throw new ActionError('skill-exists', '原来的位置已经有一个 Skill')
  await mkdir(dirname(meta.from), { recursive: true })
  await rename(join(dir, 'skill'), meta.from)
  await rm(dir, { recursive: true, force: true })
}

export async function purgeTrash(trashRoot: string, id: string): Promise<void> {
  if (!/^[\w-]+$/.test(id)) throw new ActionError('bad-request', '回收站记录无效')
  await rm(join(trashRoot, id), { recursive: true, force: true })
}

export async function skippedSkills(root: string, listed: ReadonlySet<string>): Promise<{ path: string; name: string; reason: string }[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const found: { path: string; name: string; reason: string }[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || listed.has(entry.name)) continue
    const path = join(root, entry.name, 'SKILL.md')
    try {
      const parsed = parseSkillFile(await readFile(path, 'utf8'))
      if (parsed.fields.name !== entry.name) found.push({ path, name: entry.name, reason: 'frontmatter 里的 name 和文件夹名不一致' })
      else if (parsed.fields.description === undefined) found.push({ path, name: entry.name, reason: '缺少 description' })
    } catch (error) {
      found.push({ path, name: entry.name, reason: messageOf(error) })
    }
  }
  return found
}

export function shownPath(path: string): string {
  return displayPath(path)
}
