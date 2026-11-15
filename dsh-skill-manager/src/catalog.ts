import { homedir } from 'node:os';
import { sep } from 'node:path';
import { PROVIDER } from './constants.js';
import type { SkillInfo } from './state.js';

export type ModeTreatment = 'on' | 'user' | 'agent' | 'off';
const POLICY = new Set([PROVIDER, 'dsh-mode-skills', 'dsh-modes']);

export interface CatalogEntry {
  name: string;
  description?: string;
  whenToUse?: string;
  path?: string;
  source?: string;
  provider?: string;
  invocation?: { modelInvocable?: boolean; userInvocable?: boolean };
}

export interface SkillView {
  name: string;
  description?: string;
  whenToUse?: string;
  source?: string;
  provider?: string;
  path?: string;
  display?: string;
  packaged?: boolean;
  seen?: boolean;
  editable: boolean;
  modes: Record<string, ModeTreatment>;
}

export function modeTreatment(entry: CatalogEntry): ModeTreatment {
  const model = entry.invocation?.modelInvocable !== false;
  const user = entry.invocation?.userInvocable !== false;
  if (
    !model &&
    !user &&
    entry.provider !== undefined &&
    POLICY.has(entry.provider)
  )
    return 'off';
  if (!model && user && entry.provider === PROVIDER) return 'user';
  if (model && !user && entry.provider === PROVIDER) return 'agent';
  if (!model && user) return 'user';
  if (model && !user) return 'agent';
  return 'on';
}

export function displayPath(path: string, home = homedir()): string {
  const marker = `${sep}node_modules${sep}`;
  const packaged = path.lastIndexOf(marker);
  if (packaged !== -1) return path.slice(packaged + marker.length);
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

function details(
  entry: CatalogEntry,
  home: string,
): SkillInfo & { packaged?: boolean; provider?: string } {
  const packaged =
    typeof entry.path === 'string' &&
    entry.path.includes(`${sep}node_modules${sep}`);
  return {
    description: entry.description,
    ...(typeof entry.whenToUse === 'string'
      ? { whenToUse: entry.whenToUse }
      : {}),
    source: entry.source,
    provider: entry.provider,
    ...(typeof entry.path === 'string'
      ? { path: entry.path, display: displayPath(entry.path, home) }
      : {}),
    ...(packaged ? { packaged: true } : {}),
  };
}

export function editableSkill(
  info: { path?: string; source?: string } | undefined,
): boolean {
  return (
    typeof info?.path === 'string' &&
    info.source !== 'bundled' &&
    !info.path.includes(`${sep}node_modules${sep}`)
  );
}

export function summarize(
  scans: readonly { id: string; skills?: CatalogEntry[]; error?: string }[],
  known: Record<string, SkillInfo> = {},
  home = homedir(),
): { skills: SkillView[]; errors: Record<string, string> } {
  const byName = new Map<string, SkillView>();
  const errors: Record<string, string> = {};
  for (const scan of scans) {
    if (scan.error !== undefined) {
      errors[scan.id] = scan.error;
      continue;
    }
    for (const entry of scan.skills ?? []) {
      let skill = byName.get(entry.name);
      if (skill === undefined) {
        skill = { name: entry.name, modes: {}, editable: false };
        byName.set(entry.name, skill);
      }
      skill.modes[scan.id] = modeTreatment(entry);
      const setting =
        entry.provider !== undefined && POLICY.has(entry.provider);
      if (setting) {
        if (skill.description === undefined)
          Object.assign(skill, known[entry.name] ?? details(entry, home));
      } else if (skill.seen !== true) {
        Object.assign(skill, details(entry, home), { seen: true });
      }
    }
  }
  const skills = [...byName.values()].map((skill) => ({
    ...skill,
    editable: editableSkill(skill),
  }));
  skills.sort((left, right) => left.name.localeCompare(right.name));
  return { skills, errors };
}
