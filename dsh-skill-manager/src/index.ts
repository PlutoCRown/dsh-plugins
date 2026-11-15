import { readdir, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { API_PATH, DAY_MS, SCAN_TTL_MS, SERVICE, STATE_DIR, USAGE_DAYS } from './constants.js'
import { editableSkill, summarize, type CatalogEntry } from './catalog.js'
import { ActionError, messageOf } from './errors.js'
import { checkDescription, checkSkillName } from './frontmatter.js'
import {
  candidatesIn, checkFolder, createSkill, importDirectory, listTrash, moveToTrash, purgeTrash, readSkill,
  restoreTrash, shownPath, skillRoot, skippedSkills, writeSkill,
} from './files.js'
import { downloadGithub, parseGithub, skillsInZip, stageArchive } from './github.js'
import { readZip } from './zip.js'
import { declarations, policyFor, refreshSavedRows, rememberSkills, setSkillState } from './modes.js'
import { recommendedRepos, searchStore } from './store.js'
import { StateStore, type SkillState } from './state.js'
import { catalogTokens } from './tokens.js'
import { scanEvents, summarizeUsage, type UsageEvent } from './usage.js'

interface SkillSnapshot {
  skills: { name: string; description: string; whenToUse?: string; path?: string; source: string; provider: string; invocation?: { modelInvocable?: boolean; userInvocable?: boolean } }[]
}

export interface HostContext {
  logger?: { warn(message: string): void }
  configEditor: Parameters<typeof declarations>[0] & { documentPath: string }
  agentPresets: {
    defaultId?: string
    list(): Promise<{ id: string; name?: string; broken?: string }[]>
    acquireScope(id: string): Promise<{ key: unknown; [Symbol.asyncDispose](): Promise<void> }>
  }
  connection: { fetch: { register(route: { path: string; methods: readonly 'POST'[]; requestBody: 'buffered'; fetch(request: Request): Promise<Response> }): () => void } }
  get(name: string): unknown
  provide(name: string, value: unknown): void
  effect(setup: () => void | (() => void)): unknown
}

const STATES = new Set<SkillState>(['on', 'user', 'agent', 'off'])

export const name = 'plutocrown-skill-manager'
export const inject = ['agentPresets', 'configEditor', 'connection']

export function apply(ctx: HostContext): void {
  const directory = join(dirname(ctx.configEditor.documentPath), STATE_DIR)
  const store = new StateStore(directory)
  const scans = new Map<string, { at: number; value: { hasSkillTool: boolean; skills: CatalogEntry[]; error?: string } }>()
  const usageCache = new Map<string, { at: number; uses: ReturnType<typeof scanEvents> }>()
  const watchers = new Set<() => void>()
  const notify = () => { for (const listener of watchers) listener() }
  ctx.provide(SERVICE, {
    policyFor: (preset: string) => policyFor(store, preset),
    watch: (listener: () => void) => { watchers.add(listener); return () => watchers.delete(listener) },
  })
  void refreshSavedRows(ctx.configEditor, store, message => ctx.logger?.warn(message))
  void readdir(join(directory, 'staging')).then(async (ids) => {
    const cutoff = Date.now() - DAY_MS
    for (const id of ids) {
      const path = join(directory, 'staging', id)
      const info = await stat(path).catch(() => undefined)
      if (info !== undefined && info.mtimeMs < cutoff) await rm(path, { recursive: true, force: true })
    }
  }).catch(() => undefined)

  const forget = (preset?: string) => {
    if (preset === undefined) scans.clear()
    else for (const key of scans.keys()) if (key.startsWith(`${preset}\0`)) scans.delete(key)
  }

  async function scan(mode: { id: string; broken?: string }, refresh: boolean, cwd?: string) {
    const key = `${mode.id}\0${cwd ?? ''}`
    const cached = scans.get(key)
    if (!refresh && cached !== undefined && Date.now() - cached.at < SCAN_TTL_MS) return cached.value
    if (mode.broken !== undefined) return { hasSkillTool: false, skills: [], error: mode.broken }
    const skills = ctx.get('skills') as { snapshot(options: { scope: unknown; cwd?: string }): Promise<SkillSnapshot> } | undefined
    if (skills === undefined) return { hasSkillTool: false, skills: [] }
    let lease: { key: unknown; [Symbol.asyncDispose](): Promise<void> } | undefined
    try {
      lease = await ctx.agentPresets.acquireScope(mode.id)
      const snapshot = await skills.snapshot({ scope: lease.key, ...cwd === undefined ? {} : { cwd } })
      const tools = ctx.get('tools') as { schemas(scope: unknown): { name: string }[] } | undefined
      const value = {
        hasSkillTool: tools?.schemas(lease.key).some(schema => schema.name === 'skill') === true,
        skills: snapshot.skills.map(skill => ({
          name: skill.name,
          description: skill.description,
          ...skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse },
          ...skill.path === undefined ? {} : { path: skill.path },
          source: skill.source,
          provider: skill.provider,
          invocation: skill.invocation,
        })),
      }
      scans.set(key, { at: Date.now(), value })
      return value
    } catch (error) {
      return { hasSkillTool: false, skills: [], error: messageOf(error) }
    } finally {
      await lease?.[Symbol.asyncDispose]()
    }
  }

  async function list(refresh: boolean) {
    const state = await store.read()
    let project: string | undefined
    let projectError: string | undefined
    if (state.project !== undefined) {
      try { project = await checkFolder(state.project) } catch (error) { projectError = messageOf(error) }
    }
    const roster = await ctx.agentPresets.list()
    const declared = declarations(ctx.configEditor)
    const scanned = []
    for (const mode of roster) scanned.push({ id: mode.id, ...await scan(mode, refresh, project) })
    const known = Object.fromEntries(Object.entries(state.skills).flatMap(([skill, record]) => record.info === undefined ? [] : [[skill, record.info]]))
    const view = summarize(scanned, known)
    if (view.skills.some(skill => skill.seen)) await rememberSkills(store, view.skills).catch(() => undefined)
    const root = skillRoot()
    return {
      ...project === undefined ? {} : { project: shownPath(project) },
      ...projectError === undefined ? {} : { projectError },
      recentProjects: (state.recentProjects ?? []).map(shownPath),
      modes: roster.map(mode => {
        const found = scanned.find(item => item.id === mode.id)
        const visible = (found?.skills ?? []).filter(skill => skill.invocation?.modelInvocable !== false)
        return {
          id: mode.id,
          ...typeof mode.name === 'string' ? { name: mode.name } : {},
          ...mode.id === ctx.agentPresets.defaultId ? { isDefault: true } : {},
          editable: declared.has(mode.id),
          hasSkillTool: found?.hasSkillTool === true,
          ...found?.hasSkillTool === true ? { tokens: catalogTokens(visible.map(skill => ({ name: skill.name, description: skill.description ?? skill.name }))) } : {},
        }
      }),
      skills: view.skills.map(({ seen: _seen, ...skill }) => skill),
      errors: view.errors,
      skipped: await skippedSkills(root, new Set(view.skills.map(skill => skill.name))),
      trash: (await listTrash(join(directory, 'trash')).catch(() => [])).map(entry => ({ ...entry, from: shownPath(entry.from) })),
      registry: ctx.get('skills') !== undefined,
    }
  }

  async function importItems(items: unknown[], rootFor: (item: { path?: unknown }) => string) {
    if (items.length === 0) throw new ActionError('bad-request', '先选择要导入的 Skill')
    const imported: string[] = []
    for (const item of items) {
      const record = item as { path?: unknown; name?: unknown }
      const skill = checkSkillName(record.name)
      const path = await importDirectory(skillRoot(), rootFor(record), skill)
      await store.update(state => { state.skills[skill] = { info: { path, source: 'user-dsh', display: shownPath(path) } } })
      imported.push(skill)
    }
    forget()
    return { imported }
  }

  async function handle(body: Record<string, unknown>): Promise<unknown> {
    switch (body.action) {
      case 'list': return list(body.refresh === true)
      case 'setMode': {
        const skill = checkSkillName(body.skill)
        if (typeof body.preset !== 'string' || !STATES.has(body.state as SkillState)) throw new ActionError('bad-request', '状态只能是打开、仅用户、仅 Agent 或关闭')
        const result = await setSkillState(ctx.configEditor, store, body.preset, skill, body.state as SkillState)
        forget(body.preset)
        notify()
        return result
      }
      case 'create': {
        const skill = checkSkillName(body.name)
        const description = checkDescription(body.description)
        const path = await createSkill(skillRoot(), skill, description)
        await store.update(state => { state.skills[skill] = { info: { description, path, source: 'user-dsh', display: shownPath(path) } } })
        const enable = new Set(Array.isArray(body.modes) ? body.modes.filter((item): item is string => typeof item === 'string') : [])
        const scope = Array.isArray(body.scope) ? body.scope.filter((item): item is string => typeof item === 'string') : []
        const mounted: string[] = []
        for (const id of scope) {
          if (enable.has(id) || !declarations(ctx.configEditor).has(id)) continue
          const result = await setSkillState(ctx.configEditor, store, id, skill, 'off')
          if (result.mounted) mounted.push(id)
          if (result.failed !== undefined) throw new ActionError('failed', result.failed)
        }
        forget()
        notify()
        return { name: skill, mounted }
      }
      case 'read': {
        const skill = checkSkillName(body.skill)
        const info = (await store.read()).skills[skill]?.info
        if (!editableSkill(info) || info?.path === undefined) throw new ActionError('skill-read-only', '这个 Skill 不能在这里修改')
        return { text: await readSkill(info.path), path: shownPath(info.path) }
      }
      case 'write': {
        const skill = checkSkillName(body.skill)
        const info = (await store.read()).skills[skill]?.info
        if (!editableSkill(info) || info?.path === undefined) throw new ActionError('skill-read-only', '这个 Skill 不能在这里修改')
        const changed = await writeSkill(info.path, skill, String(body.text ?? ''), body.base, body.overwrite === true)
        forget()
        return { changed }
      }
      case 'remove': {
        const skill = checkSkillName(body.skill)
        const info = (await store.read()).skills[skill]?.info
        if (!editableSkill(info) || info?.path === undefined) throw new ActionError('skill-read-only', '这个 Skill 不能删除')
        const entry = await moveToTrash(join(directory, 'trash'), dirname(info.path), skill, info.description)
        forget()
        return { id: entry.id }
      }
      case 'restore':
        await restoreTrash(join(directory, 'trash'), String(body.id ?? ''))
        forget()
        return {}
      case 'purge':
        await purgeTrash(join(directory, 'trash'), String(body.id ?? ''))
        return {}
      case 'project': {
        const folder = await checkFolder(body.path)
        await store.update(state => {
          if (folder === undefined) delete state.project
          else {
            state.project = folder
            state.recentProjects = [folder, ...(state.recentProjects ?? []).filter(item => item !== folder)].slice(0, 8)
          }
        })
        forget()
        return { project: folder === undefined ? '' : shownPath(folder) }
      }
      case 'previewFolder': {
        const folder = await checkFolder(body.path)
        if (folder === undefined) throw new ActionError('bad-request', '请填写文件夹')
        return { items: await candidatesIn(folder) }
      }
      case 'importFolder':
        return importItems(Array.isArray(body.items) ? body.items : [], item => String(item.path ?? ''))
      case 'previewZip': {
        const encoded = String(body.data ?? '')
        if (encoded.length > 28_000_000) throw new ActionError('zip-too-large', 'zip 超过 20 MB')
        const files = readZip(Buffer.from(encoded, 'base64'))
        const skills = skillsInZip(files, '')
        const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
        await stageArchive(files, join(directory, 'staging', id), skills)
        return { id, skills }
      }
      case 'previewGithub': {
        const address = parseGithub(String(body.address ?? ''))
        const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
        const preview = await downloadGithub(address, join(directory, 'staging', id))
        return { id, label: `${address.owner}/${address.repo}`, skills: preview.skills }
      }
      case 'importGithub': {
        const id = String(body.id ?? '')
        if (!/^[\w-]+$/.test(id)) throw new ActionError('bad-request', '这次预览已经失效')
        const staging = join(directory, 'staging', id)
        const result = await importItems(Array.isArray(body.items) ? body.items : [], item => {
          const folder = String(item.path ?? '')
          if (folder.split('/').some(part => part === '..')) throw new ActionError('bad-request', 'Skill 路径无效')
          return join(staging, folder)
        })
        await rm(staging, { recursive: true, force: true })
        return result
      }
      case 'storeSearch': return { skills: await searchStore(String(body.query ?? '')) }
      case 'storeIndex': return { repos: recommendedRepos }
      case 'usage': return usageOf(ctx, usageCache, body.days)
      default: throw new ActionError('bad-request', '未知操作')
    }
  }

  ctx.effect(() => ctx.connection.fetch.register({
    path: API_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const value = await request.json()
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ActionError('bad-request', '请求必须是对象')
        return Response.json({ ok: true, value: await handle(value as Record<string, unknown>) }, { headers: { 'cache-control': 'no-store' } })
      } catch (error) {
        const known = error instanceof ActionError
        return Response.json({ ok: false, code: known ? error.code : 'failed', error: messageOf(error) }, { status: known ? 400 : 500, headers: { 'cache-control': 'no-store' } })
      }
    },
  }))
}

async function usageOf(ctx: HostContext, cache: Map<string, { at: number; uses: ReturnType<typeof scanEvents> }>, daysValue: unknown) {
  const days = USAGE_DAYS.includes(daysValue as typeof USAGE_DAYS[number]) ? daysValue as typeof USAGE_DAYS[number] : 30
  const service = ctx.get('sessionQuery') as {
    listSessions(): Promise<{ header: { id: string; createdAt: number; agentPreset?: string }; live?: boolean }[]>
    readSession(id: string): Promise<{ events: UsageEvent[] }>
  } | undefined
  if (service === undefined) return { available: false, skills: {}, scanned: 0, truncated: false, failed: 0 }
  const records = [...await service.listSessions()].sort((left, right) => right.header.createdAt - left.header.createdAt).slice(0, 400)
  const sessions: { uses: ReturnType<typeof scanEvents> }[] = []
  let failed = 0
  for (const record of records) {
    const cached = cache.get(record.header.id)
    if (!record.live && cached !== undefined && Date.now() - cached.at < 10 * 60_000) {
      sessions.push({ uses: cached.uses })
      continue
    }
    try {
      const uses = scanEvents((await service.readSession(record.header.id)).events, record.header.agentPreset ?? ctx.agentPresets.defaultId ?? '')
      if (!record.live) cache.set(record.header.id, { at: Date.now(), uses })
      sessions.push({ uses })
    } catch { failed += 1 }
  }
  return { available: true, days, skills: summarizeUsage(sessions, Date.now() - days * DAY_MS), scanned: sessions.length, failed, truncated: records.length === 400 }
}
