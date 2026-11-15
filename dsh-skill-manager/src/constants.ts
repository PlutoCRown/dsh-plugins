/** Identifiers shared by the host plugin and the per-mode policy row. */
export const PROVIDER = 'plutocrown-skill-manager'
export const SERVICE = 'plutocrownSkillManager'
export const POLICY_MODULE = '@plutocrown/dsh-skill-manager/policy'
export const POLICY_ROW_ID = 'plutocrown-skill-manager-policy'
export const PRESET_MODULE = '@deepseek-ai/dsh-agent-preset'
export const STATE_DIR = '.dsh-skill-manager'
export const API_PATH = '/api/plutocrown-skill-manager'

/** Lower ranks win inside one scope. The filesystem provider uses 100–600. */
export const RANK = -1000

export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const DESCRIPTION_MAX = 1024
export const SKILL_FILE_MAX = 200_000
export const SCAN_TTL_MS = 60_000
export const USAGE_DAYS = [7, 30, 90, 365] as const
export const DAY_MS = 24 * 60 * 60 * 1000
