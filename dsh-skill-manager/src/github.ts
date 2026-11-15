import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ActionError, messageOf } from './errors.js'
import { parseSkillFile } from './frontmatter.js'
import { readZip } from './zip.js'

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const SKILL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const COMMAND = /^(?:npx|bunx|pnpx|pnpm\s+dlx|yarn\s+dlx)\s+(?:(?:-y|--yes)\s+)?skills(?:@\S+)?\s+add\s+/i
const MAX_ARCHIVE = 60 * 1024 * 1024

export interface GithubAddress { owner: string; repo: string; ref: string; path: string; skill?: string }

function invalid(input: string): ActionError {
  return new ActionError('github-url-invalid', `这不是 GitHub 仓库地址：${input.slice(0, 200)}`)
}

function isRef(ref: string): boolean {
  return ref !== '' && ref.split('/').every(part => part !== '' && !part.startsWith('.'))
}

function repository(segments: string[], input: string): { owner: string; repo: string; tail: string[] } {
  if (segments.length < 2) throw invalid(input)
  const owner = segments[0] ?? ''
  const repo = (segments[1] ?? '').replace(/\.git$/i, '')
  if (!NAME.test(owner) || !NAME.test(repo) || repo === '.' || repo === '..') throw invalid(input)
  const tail = segments.slice(2)
  if (tail.some(part => part.split('/').some(piece => piece === '..' || piece === '.'))) throw invalid(input)
  return { owner, repo, tail }
}

function refTries(rest: string[]): { ref: string; path: string }[] {
  const tries: { ref: string; path: string }[] = []
  for (let length = 1; length <= Math.min(4, rest.length); length += 1) {
    const ref = rest.slice(0, length).join('/')
    if (!isRef(ref)) continue
    const folder = rest.slice(length)
    const last = folder.at(-1)
    tries.push({ ref, path: (last === 'SKILL.md' ? folder.slice(0, -1) : folder).join('/') })
  }
  return tries
}

/** Read a GitHub URL, `owner/repo`, a skills.sh page, or a `skills add` command. */
export function parseGithub(input: string): GithubAddress {
  const raw = input.trim()
  const command = COMMAND.exec(raw)
  let address = raw
  let named: string | undefined
  if (command !== null) {
    const words = raw.slice(command[0].length).trim().split(/\s+/).map(word => word.replace(/^['"]|['"]$/g, ''))
    address = ''
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index] ?? ''
      if (word === '--skill' || word === '-s') named = words[++index]
      else if (word.startsWith('--skill=')) named = word.slice('--skill='.length)
      else if (!word.startsWith('-') && address === '') address = word
    }
  }
  const text = address.replace(/^git\+/i, '')
  if (text === '') throw invalid(raw)
  const skill = named !== undefined && SKILL.test(named) ? named : undefined
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(text)
  if (scp !== null) {
    if ((scp[1] ?? '').toLowerCase() !== 'github.com') throw new ActionError('github-only', `只能读取 GitHub，不能读取 ${scp[1]}`)
    const { owner, repo, tail } = repository((scp[2] ?? '').split('/').filter(Boolean), raw)
    if (tail.length > 0) throw invalid(raw)
    return { owner, repo, ref: 'HEAD', path: '', ...skill === undefined ? {} : { skill } }
  }
  const schemed = /^(?:https?|ssh):\/\//i.test(text)
  const first = text.split(/[/#]/)[0] ?? ''
  if (schemed || first.includes('.')) {
    let url: URL
    try { url = new URL(schemed ? text : `https://${text}`) } catch { throw invalid(raw) }
    let segments: string[]
    try { segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent) } catch { throw invalid(raw) }
    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    if (host === 'skills.sh') {
      const { owner, repo, tail } = repository(segments, raw)
      const pageSkill = tail.length === 1 && SKILL.test(tail[0] ?? '') ? tail[0] : skill
      return { owner, repo, ref: 'HEAD', path: '', ...pageSkill === undefined ? {} : { skill: pageSkill } }
    }
    if (host !== 'github.com' && host !== 'raw.githubusercontent.com') throw new ActionError('github-only', `只能读取 GitHub，不能读取 ${url.hostname}`)
    const { owner, repo, tail } = repository(segments, raw)
    if (host === 'github.com' && tail.length === 0) return { owner, repo, ref: 'HEAD', path: '', ...skill === undefined ? {} : { skill } }
    const rest = host === 'github.com' ? tail.slice(1) : tail
    if (host === 'github.com' && (tail[0] !== 'tree' && tail[0] !== 'blob' || rest.length === 0)) throw invalid(raw)
    const tries = refTries(rest)
    const chosen = tries[0]
    if (chosen === undefined) throw invalid(raw)
    return { owner, repo, ref: chosen.ref, path: chosen.path, ...skill === undefined ? {} : { skill } }
  }
  const [path, hash] = text.split('#')
  const { owner, repo, tail } = repository((path ?? '').split('/').filter(Boolean), raw)
  const ref = hash === undefined || hash === '' ? 'HEAD' : hash
  if (!isRef(ref)) throw invalid(raw)
  const last = tail.at(-1)
  return { owner, repo, ref, path: (last === 'SKILL.md' ? tail.slice(0, -1) : tail).join('/'), ...skill === undefined ? {} : { skill } }
}

export interface RemoteSkill { path: string; name?: string; description?: string; problem?: string; selected: boolean }

export function skillsInZip(files: { path: string; data: Buffer }[], under: string, named?: string): RemoteSkill[] {
  const wrapper = files.length > 0 && files.every(file => file.path.startsWith(`${files[0]?.path.split('/')[0]}/`)) ? `${files[0]?.path.split('/')[0]}/` : ''
  const relative = files.map(file => ({ path: file.path.slice(wrapper.length), data: file.data }))
  const dirs = new Set<string>()
  for (const file of relative) {
    if (!file.path.endsWith('/SKILL.md') && file.path !== 'SKILL.md') continue
    const dir = file.path === 'SKILL.md' ? '' : file.path.slice(0, -'/SKILL.md'.length)
    if (dir.split('/').includes('node_modules')) continue
    if (under === '' || dir === under || dir.startsWith(`${under}/`)) dirs.add(dir)
  }
  const outer = [...dirs].filter(dir => ![...dirs].some(other => other !== '' && other !== dir && dir.startsWith(`${other}/`))).sort()
  return outer.slice(0, 300).map(dir => {
    const file = relative.find(item => item.path === (dir === '' ? 'SKILL.md' : `${dir}/SKILL.md`))
    try {
      const parsed = parseSkillFile(file?.data.toString('utf8') ?? '')
      const name = parsed.fields.name
      const folder = dir.split('/').at(-1) ?? ''
      const selected = named !== undefined && (named === name || named === folder || named === dir)
      return { path: dir, ...typeof name === 'string' ? { name } : {}, ...parsed.fields.description !== undefined ? { description: parsed.fields.description } : {}, ...typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ? { problem: 'name-invalid' } : {}, selected }
    } catch {
      return { path: dir, problem: 'unreadable', selected: false }
    }
  })
}

export async function stageArchive(files: { path: string; data: Buffer }[], staging: string, skills: readonly { path: string }[]): Promise<void> {
  await mkdir(staging, { recursive: true })
  const wrapper = files.length > 0 && files.every(file => file.path.startsWith(`${files[0]?.path.split('/')[0]}/`)) ? `${files[0]?.path.split('/')[0]}/` : ''
  for (const file of files) {
    const path = file.path.slice(wrapper.length)
    const kept = skills.some(skill => skill.path === '' ? path === 'SKILL.md' || !path.includes('/') : path === `${skill.path}/SKILL.md` || path.startsWith(`${skill.path}/`))
    if (!kept) continue
    const dest = join(staging, path)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, file.data)
  }
}

export async function downloadGithub(address: GithubAddress, staging: string): Promise<{ dir: string; skills: RemoteSkill[] }> {
  const url = `https://codeload.github.com/${address.owner}/${address.repo}/zip/${address.ref.split('/').map(encodeURIComponent).join('/')}`
  let response: Response
  try {
    response = await fetch(url, { headers: { 'user-agent': 'plutocrown-dsh-skill-manager' }, signal: AbortSignal.timeout(60_000) })
  } catch (error) {
    throw new ActionError('github-network', `连不上 GitHub：${messageOf(error)}`)
  }
  if (response.status === 404) {
    await response.body?.cancel()
    throw new ActionError('github-not-found', `没有找到公开仓库 ${address.owner}/${address.repo}`)
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new ActionError('github-failed', `GitHub 返回了 ${response.status}`)
  }
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of response.body ?? []) {
    const bytes = Buffer.from(chunk)
    total += bytes.length
    if (total > MAX_ARCHIVE) throw new ActionError('github-too-large', '仓库压缩包超过 60 MB')
    chunks.push(bytes)
  }
  const files = readZip(Buffer.concat(chunks))
  const skills = skillsInZip(files, address.path, address.skill)
  await stageArchive(files, staging, skills)
  return { dir: staging, skills }
}
