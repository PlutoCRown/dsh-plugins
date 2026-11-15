import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ActionError, messageOf } from './errors.js'
import type { PluginRow } from './rows.js'

export type SkillState = 'on' | 'user' | 'agent' | 'off'
export const LISTED_STATES = ['off', 'user', 'agent'] as const
export type ListedState = typeof LISTED_STATES[number]

export interface SkillInfo {
  description?: string
  whenToUse?: string
  path?: string
  source?: string
  display?: string
}

export interface PresetRecord {
  off?: string[]
  user?: string[]
  agent?: string[]
  base?: PluginRow[]
}

export interface PluginState {
  version: number
  presets: Record<string, PresetRecord>
  skills: Record<string, { info?: SkillInfo }>
  project?: string
  recentProjects?: string[]
}

const empty = (): PluginState => ({ version: 1, presets: {}, skills: {}, recentProjects: [] })

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export class StateStore {
  readonly file: string
  private queue: Promise<void> = Promise.resolve()

  constructor(readonly dir: string) {
    this.file = join(dir, 'state.json')
  }

  async read(): Promise<PluginState> {
    let text: string
    try {
      text = await readFile(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty()
      throw new ActionError('state-damaged', `${this.file} 无法读取：${messageOf(error)}`)
    }
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch (error) {
      throw new ActionError('state-damaged', `${this.file} 已损坏：${messageOf(error)}。修好或删掉它之前不会覆盖。`)
    }
    if (!isRecord(value) || !isRecord(value.presets) || (value.skills !== undefined && !isRecord(value.skills))) {
      throw new ActionError('state-damaged', `${this.file} 已损坏。修好或删掉它之前不会覆盖。`)
    }
    return {
      version: 1,
      presets: value.presets as PluginState['presets'],
      skills: (value.skills ?? {}) as PluginState['skills'],
      ...typeof value.project === 'string' ? { project: value.project } : {},
      recentProjects: Array.isArray(value.recentProjects) ? value.recentProjects.filter((item): item is string => typeof item === 'string') : [],
    }
  }

  update(change: (state: PluginState) => void): Promise<void> {
    const run = this.queue.then(async () => {
      const current = await this.read()
      change(current)
      await mkdir(this.dir, { recursive: true })
      const temporary = `${this.file}.${process.pid}.${Date.now()}.tmp`
      await writeFile(temporary, `${JSON.stringify(current, null, 2)}\n`)
      await rename(temporary, this.file)
    })
    this.queue = run.catch(() => undefined)
    return run
  }
}

export function listed(record: PresetRecord | undefined, key: ListedState): string[] {
  const value = record?.[key]
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export function assignState(record: PresetRecord, skill: string, target: SkillState): void {
  for (const key of LISTED_STATES) {
    const names = new Set(listed(record, key))
    names.delete(skill)
    if (target === key) names.add(skill)
    if (names.size > 0) record[key] = [...names].sort()
    else delete record[key]
  }
}

export function wantsPolicy(record: PresetRecord | undefined): boolean {
  return LISTED_STATES.some(key => listed(record, key).length > 0)
}
