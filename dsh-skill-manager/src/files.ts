import { readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SKILL_FILE_MAX } from './constants.js';
import { ActionError, messageOf } from './errors.js';
import { parseSkillFile } from './frontmatter.js';
import { displayPath } from './catalog.js';

export function skillRoot(
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  return join(env.DSH_HOME || join(home, '.dsh'), 'skills');
}

export async function readSkill(path: string): Promise<string> {
  const text = await readFile(path, 'utf8');
  if (text.length > SKILL_FILE_MAX)
    throw new ActionError(
      'skill-text-too-long',
      'SKILL.md 太长，无法在页面里打开',
    );
  return text;
}

export async function writeSkill(
  path: string,
  name: string,
  text: string,
  base: unknown,
  overwrite: boolean,
): Promise<boolean> {
  if (typeof text !== 'string' || text.trim() === '')
    throw new ActionError('skill-text-empty', 'SKILL.md 不能是空的');
  if (text.length > SKILL_FILE_MAX)
    throw new ActionError('skill-text-too-long', 'SKILL.md 超过长度限制');
  const current = await readFile(path, 'utf8');
  const plain = (value: string) => value.replace(/\r\n?/g, '\n');
  if (
    !overwrite &&
    typeof base === 'string' &&
    plain(base) !== plain(current) &&
    plain(text) !== plain(current)
  ) {
    throw new ActionError('skill-conflict', '这个文件在你编辑期间被改过');
  }
  const parsed = parseSkillFile(text);
  if (parsed.fields.name !== undefined && parsed.fields.name !== name)
    throw new ActionError(
      'skill-name-invalid',
      '文件里的 name 要和这个 Skill 的名称一致',
    );
  if (plain(text) === plain(current)) return false;
  const next = current.includes('\r\n')
    ? plain(text).replace(/\n/g, '\r\n')
    : plain(text);
  await writeFile(path, next);
  return true;
}

export async function skippedSkills(
  root: string,
  listed: ReadonlySet<string>,
): Promise<{ path: string; name: string; reason: string }[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const found: { path: string; name: string; reason: string }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || listed.has(entry.name)) continue;
    const path = join(root, entry.name, 'SKILL.md');
    try {
      const parsed = parseSkillFile(await readFile(path, 'utf8'));
      if (parsed.fields.name !== entry.name)
        found.push({
          path,
          name: entry.name,
          reason: 'frontmatter 里的 name 和文件夹名不一致',
        });
      else if (parsed.fields.description === undefined)
        found.push({ path, name: entry.name, reason: '缺少 description' });
    } catch (error) {
      found.push({ path, name: entry.name, reason: messageOf(error) });
    }
  }
  return found;
}

export function shownPath(path: string): string {
  return displayPath(path);
}
