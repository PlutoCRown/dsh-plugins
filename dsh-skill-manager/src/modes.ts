import { readFile } from 'node:fs/promises';
import { POLICY_ROW_ID, PRESET_MODULE } from './constants.js';
import { ActionError, messageOf } from './errors.js';
import { parseSkillFile } from './frontmatter.js';
import { planRows, refreshRows, same, type PluginRow } from './rows.js';
import {
  assignState,
  listed,
  wantsPolicy,
  type PresetRecord,
  type SkillInfo,
  type SkillState,
  type StateStore,
} from './state.js';

export interface ModeDeclaration {
  id: string;
  entry: unknown;
  plugins: PluginRow[];
  builtIn: PluginRow[];
}

interface Editor {
  configuration(): {
    entry: {
      options: {
        name?: string;
        config?: { id?: string; plugins?: PluginRow[] };
      };
    };
    inherited: { plugins?: PluginRow[] };
  }[];
  edit(
    entry: unknown,
    update: (
      current: { plugins?: PluginRow[] },
      inherited: { plugins?: PluginRow[] },
    ) => { plugins?: PluginRow[] },
  ): Promise<void>;
}

export function declarations(editor: Editor): Map<string, ModeDeclaration> {
  const found = new Map<string, ModeDeclaration>();
  for (const item of editor.configuration()) {
    if (item.entry.options.name !== PRESET_MODULE) continue;
    const config = item.entry.options.config ?? {};
    if (typeof config.id !== 'string') continue;
    found.set(config.id, {
      id: config.id,
      entry: item.entry,
      plugins: Array.isArray(config.plugins) ? config.plugins : [],
      builtIn: Array.isArray(item.inherited.plugins)
        ? item.inherited.plugins
        : [],
    });
  }
  return found;
}

export async function policyFor(
  store: StateStore,
  preset: string,
): Promise<{
  off: string[];
  user: {
    name: string;
    path: string;
    description: string;
    whenToUse?: string;
  }[];
  agent: {
    name: string;
    path: string;
    description: string;
    whenToUse?: string;
  }[];
}> {
  const state = await store.read();
  const record = state.presets[preset] ?? {};
  const off = listed(record, 'off');
  const filed = async (names: string[]) => {
    const out: {
      name: string;
      path: string;
      description: string;
      whenToUse?: string;
    }[] = [];
    for (const name of names) {
      const path = state.skills[name]?.info?.path;
      if (off.includes(name) || typeof path !== 'string') continue;
      try {
        const { fields } = parseSkillFile(await readFile(path, 'utf8'));
        out.push({
          name,
          path,
          description: fields.description?.trim() || name,
          ...(fields.whenToUse?.trim() ? { whenToUse: fields.whenToUse } : {}),
        });
      } catch {
        // The file is gone; the skill stays as its own provider lists it.
      }
    }
    return out;
  };
  return {
    off,
    user: await filed(listed(record, 'user')),
    agent: await filed(listed(record, 'agent')),
  };
}

export async function rememberSkills(
  store: StateStore,
  skills: readonly (SkillInfo & { name: string; seen?: boolean })[],
): Promise<boolean> {
  const state = await store.read();
  const changed = skills.filter(
    (skill) =>
      skill.seen === true &&
      JSON.stringify(state.skills[skill.name]?.info ?? null) !==
        JSON.stringify({
          description: skill.description,
          whenToUse: skill.whenToUse,
          path: skill.path,
          source: skill.source,
          display: skill.display,
        }),
  );
  if (changed.length === 0) return false;
  await store.update((next) => {
    for (const skill of changed) {
      const info: SkillInfo = {
        ...(skill.description === undefined
          ? {}
          : { description: skill.description }),
        ...(skill.whenToUse === undefined
          ? {}
          : { whenToUse: skill.whenToUse }),
        ...(skill.path === undefined ? {} : { path: skill.path }),
        ...(skill.source === undefined ? {} : { source: skill.source }),
        ...(skill.display === undefined ? {} : { display: skill.display }),
      };
      next.skills[skill.name] = { ...next.skills[skill.name], info };
    }
  });
  return true;
}

export async function setSkillState(
  editor: Editor,
  store: StateStore,
  preset: string,
  skill: string,
  target: SkillState,
): Promise<{ mounted: boolean; failed?: string }> {
  const declared = declarations(editor);
  const mode = declared.get(preset);
  if (mode === undefined)
    throw new ActionError('not-editable', `不能修改模式 ${preset}`);
  if (target === 'user' || target === 'agent') {
    const path = (await store.read()).skills[skill]?.info?.path;
    if (path === undefined)
      throw new ActionError('skill-unavailable', `无法加载 ${skill} 的指令，不能应用此调用权限`);
    try {
      parseSkillFile(await readFile(path, 'utf8'));
    } catch (error) {
      throw new ActionError('skill-unavailable', `无法加载 ${skill} 的指令：${messageOf(error)}`);
    }
  }
  await store.update((state) => {
    const record = (state.presets[preset] ??= {});
    assignState(record, skill, target);
  });
  const state = await store.read();
  const record = state.presets[preset] ?? {};
  const wanted = wantsPolicy(record);
  const rows = planRows({
    current: mode.plugins,
    builtIn: mode.builtIn,
    base: record.base,
    preset,
    wanted,
  });
  if (same(rows, mode.plugins) && (!wanted || same(record.base, mode.builtIn)))
    return { mounted: false };
  let builtIn = mode.builtIn;
  try {
    await editor.edit(mode.entry, (current, inherited) => {
      builtIn = Array.isArray(inherited.plugins) ? inherited.plugins : [];
      const currentRows = Array.isArray(current.plugins)
        ? current.plugins
        : builtIn;
      return {
        ...current,
        plugins: planRows({
          current: currentRows,
          builtIn,
          base: record.base,
          preset,
          wanted,
        }),
      };
    });
  } catch (error) {
    return { mounted: false, failed: messageOf(error) };
  }
  await store.update((next) => {
    const saved: PresetRecord = (next.presets[preset] ??= {});
    if (wanted) saved.base = builtIn;
    else delete saved.base;
    if (Object.keys(saved).length === 0) delete next.presets[preset];
  });
  const hadRow = mode.plugins.some((row) => row.id === POLICY_ROW_ID);
  return {
    mounted: wanted && !hadRow && rows.some((row) => row.id === POLICY_ROW_ID),
  };
}

export async function refreshSavedRows(
  editor: Editor,
  store: StateStore,
  warn: (message: string) => void,
): Promise<void> {
  let state;
  try {
    state = await store.read();
  } catch (error) {
    warn(messageOf(error));
    return;
  }
  for (const mode of declarations(editor).values()) {
    const next = refreshRows({
      current: mode.plugins,
      builtIn: mode.builtIn,
      base: state.presets[mode.id]?.base,
      preset: mode.id,
    });
    if (next === undefined) continue;
    try {
      let builtIn = mode.builtIn;
      await editor.edit(mode.entry, (current, inherited) => {
        builtIn = Array.isArray(inherited.plugins) ? inherited.plugins : [];
        const currentRows = Array.isArray(current.plugins)
          ? current.plugins
          : builtIn;
        const rows = refreshRows({
          current: currentRows,
          builtIn,
          base: state.presets[mode.id]?.base,
          preset: mode.id,
        });
        return rows === undefined ? current : { ...current, plugins: rows };
      });
      await store.update((saved) => {
        (saved.presets[mode.id] ??= {}).base = builtIn;
      });
    } catch (error) {
      warn(`没有更新模式 ${mode.id} 的策略行：${messageOf(error)}`);
    }
  }
}
