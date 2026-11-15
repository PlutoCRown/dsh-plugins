import { ActionError } from './errors.js'
import { DESCRIPTION_MAX, SKILL_NAME } from './constants.js'

export interface SkillDocument {
  fields: Record<string, string>
  body: string
}

/** Read the flat `key: value` pairs DSH cares about. Nested YAML is left unread. */
export function parseSkillFile(text: string): SkillDocument {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!normalized.startsWith('---\n')) throw new ActionError('skill-no-frontmatter', 'SKILL.md 需要以 frontmatter 开头')
  const end = normalized.indexOf('\n---', 4)
  if (end === -1) throw new ActionError('skill-no-frontmatter', 'SKILL.md 的 frontmatter 没有结束')
  const fields: Record<string, string> = {}
  for (const line of normalized.slice(4, end).split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const split = trimmed.indexOf(':')
    if (split <= 0) continue
    const key = trimmed.slice(0, split).trim()
    let value = trimmed.slice(split + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    if (key !== '' && value !== '') fields[key] = value
  }
  return { fields, body: normalized.slice(end + 4).replace(/^\n/, '') }
}

export function newSkillText(name: string, description: string): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`
}

export function replaceSkillName(text: string, name: string): string {
  const normalized = text.replace(/\r\n?/g, '\n')
  if (!/^---\n[\s\S]*?\n---/.test(normalized)) return text
  if (/^name:.*$/m.test(normalized)) return normalized.replace(/^name:.*$/m, `name: ${name}`)
  return normalized.replace(/^---\n/, `---\nname: ${name}\n`)
}

export function checkSkillName(name: unknown): string {
  if (typeof name !== 'string' || !SKILL_NAME.test(name)) throw new ActionError('skill-name-invalid', `不是合法的 Skill 名称：${String(name)}`)
  return name
}

export function checkDescription(value: unknown): string {
  const description = typeof value === 'string' ? value.trim() : ''
  if (description === '') throw new ActionError('skill-description-empty', 'Skill 需要一段说明')
  if (description.length > DESCRIPTION_MAX || /[\r\n]/.test(description)) {
    throw new ActionError('skill-description-invalid', `说明只能是一行，最多 ${DESCRIPTION_MAX} 个字符`)
  }
  return description
}

export function invocationFromFields(fields: Record<string, string>): { modelInvocable: boolean; userInvocable: boolean } {
  const flag = (value: string | undefined, disabled: boolean) => {
    const text = (value ?? '').trim().toLowerCase()
    const on = ['true', 'yes', 'on', '1'].includes(text)
    const off = ['false', 'no', 'off', '0'].includes(text)
    if (disabled) return !on
    return !off
  }
  return {
    modelInvocable: flag(fields['disable-model-invocation'], true),
    userInvocable: flag(fields['user-invocable'], false),
  }
}
