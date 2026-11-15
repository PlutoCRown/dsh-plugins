export interface UsageEvent {
  type: string
  time: number
  data?: { agentPreset?: string; name?: string; arguments?: string; callId?: string; source?: { kind?: string; name?: string }; message?: { toolCallId?: string; isError?: boolean } }
}

export interface SkillUse { name: string; kind: 'model' | 'user'; at: number; mode: string }

/** Count skill-tool results and `/name` invocations. Message text is never kept. */
export function scanEvents(events: readonly UsageEvent[], mode: string): SkillUse[] {
  const calls = new Map<string, SkillUse>()
  const uses: SkillUse[] = []
  let current = mode
  for (const event of events) {
    if (event.type === 'agent-preset/selected' && typeof event.data?.agentPreset === 'string') current = event.data.agentPreset
    else if (event.type === 'tool/call' && event.data?.name === 'skill' && typeof event.data.callId === 'string') {
      let name: unknown
      try { name = JSON.parse(event.data.arguments ?? '').name } catch { continue }
      if (typeof name === 'string') calls.set(event.data.callId, { name, kind: 'model', at: event.time, mode: current })
    } else if (event.type === 'tool/result') {
      const call = calls.get(event.data?.message?.toolCallId ?? '')
      if (call === undefined) continue
      calls.delete(event.data?.message?.toolCallId ?? '')
      if (event.data?.message?.isError !== true) uses.push(call)
    } else if (event.type === 'user/message' && event.data?.source?.kind === 'skill-invocation' && typeof event.data.source.name === 'string') {
      uses.push({ name: event.data.source.name, kind: 'user', at: event.time, mode: current })
    }
  }
  return uses
}

export interface UsageCount { model: number; user: number; lastAt: number }
export interface UsageSummary { model: number; user: number; lastAt: number; modes: Record<string, UsageCount> }

export function summarizeUsage(sessions: readonly { uses: readonly SkillUse[] }[], since: number): Record<string, UsageSummary> {
  const skills = new Map<string, { model: number; user: number; lastAt: number; modes: Map<string, UsageCount> }>()
  for (const session of sessions) {
    for (const use of session.uses) {
      if (use.at < since) continue
      let skill = skills.get(use.name)
      if (skill === undefined) {
        skill = { model: 0, user: 0, lastAt: use.at, modes: new Map() }
        skills.set(use.name, skill)
      }
      let mode = skill.modes.get(use.mode)
      if (mode === undefined) {
        mode = { model: 0, user: 0, lastAt: use.at }
        skill.modes.set(use.mode, mode)
      }
      skill[use.kind] += 1
      mode[use.kind] += 1
      skill.lastAt = Math.max(skill.lastAt, use.at)
      mode.lastAt = Math.max(mode.lastAt, use.at)
    }
  }
  return Object.fromEntries([...skills].map(([name, skill]) => [name, { model: skill.model, user: skill.user, lastAt: skill.lastAt, modes: Object.fromEntries(skill.modes) }]))
}
