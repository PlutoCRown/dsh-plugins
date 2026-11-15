import { ActionError, messageOf } from './errors.js'

export interface StoreHit { id: string; repo: string; skill: string; installs: number }
export interface StoreRepo { repo: string; zh: string; en: string }

const REPO = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/
const SKILL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export const recommendedRepos: readonly StoreRepo[] = [
  { repo: 'anthropics/skills', zh: 'Anthropic 官方的 Agent Skills', en: "Anthropic's Agent Skills" },
  { repo: 'openai/skills', zh: 'OpenAI 为 Codex 准备的 Skill 目录', en: "OpenAI's skills catalog for Codex" },
  { repo: 'obra/superpowers', zh: '一套软件开发方法和配套 Skill', en: 'A software development method and its skills' },
  { repo: 'mattpocock/skills', zh: 'Matt Pocock 整理的工程师 Skill', en: 'Engineering skills collected by Matt Pocock' },
  { repo: 'vercel-labs/agent-skills', zh: 'Vercel 官方的 Skill 合集', en: "Vercel's official skills" },
  { repo: 'supabase/agent-skills', zh: 'Supabase 官方 Skill', en: "Supabase's official skills" },
]

export async function searchStore(query: string): Promise<StoreHit[]> {
  const text = query.trim().slice(0, 100)
  if ([...text].length < 2) throw new ActionError('store-query-short', '至少输入两个字符')
  let response: Response
  try {
    response = await fetch(`https://skills.sh/api/search?q=${encodeURIComponent(text)}&limit=40`, {
      headers: { 'user-agent': 'plutocrown-dsh-skill-manager', accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    })
  } catch (error) {
    throw new ActionError('store-network', `连不上 skills.sh：${messageOf(error)}`)
  }
  if (response.status === 429) {
    await response.body?.cancel()
    throw new ActionError('store-rate-limited', 'skills.sh 要求稍后再试')
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new ActionError('store-failed', `skills.sh 返回了 ${response.status}`)
  }
  const body = await response.json() as { skills?: { source?: unknown; skillId?: unknown; installs?: unknown }[] }
  const results: StoreHit[] = []
  for (const item of Array.isArray(body.skills) ? body.skills : []) {
    if (typeof item.source !== 'string' || typeof item.skillId !== 'string' || !REPO.test(item.source) || !SKILL.test(item.skillId)) continue
    results.push({ id: `${item.source}/${item.skillId}`, repo: item.source, skill: item.skillId, installs: typeof item.installs === 'number' ? item.installs : 0 })
  }
  return results
}
