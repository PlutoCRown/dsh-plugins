import { z } from 'zod';
import { dirname, join } from 'node:path';
import { API_PATH, SCAN_TTL_MS, SERVICE, STATE_DIR } from './constants.js';
import { editableSkill, summarize, type CatalogEntry } from './catalog.js';
import { ActionError, messageOf } from './errors.js';
import { checkSkillName } from './frontmatter.js';
import {
  readSkill,
  shownPath,
  skillRoot,
  skippedSkills,
  writeSkill,
} from './files.js';
import {
  declarations,
  policyFor,
  refreshSavedRows,
  rememberSkills,
  setSkillState,
} from './modes.js';
import { StateStore, wantsPolicy, type SkillState } from './state.js';
import { catalogTokens, skillTokens } from './tokens.js';

interface SkillSnapshot {
  skills: {
    name: string;
    description: string;
    whenToUse?: string;
    path?: string;
    resourceBase?: { kind: 'directory'; path: string } | { kind: 'url'; url: string } | { kind: 'opaque'; description: string };
    source: string;
    provider: string;
    invocation?: { modelInvocable?: boolean; userInvocable?: boolean };
  }[];
}

export interface HostServices {
  skills: {
    snapshot(options: { scope: unknown }): Promise<SkillSnapshot>;
  };
  tools: object;
}

export interface HostContext {
  logger?: { warn(message: string): void };
  configEditor: Parameters<typeof declarations>[0] & {
    documentPath: string;
  };
  agentPresets: {
    defaultId?: string;
    list(): Promise<{ id: string; name?: string; broken?: string }[]>;
    compositionInventory?(): Promise<{
      id: string;
      rows: readonly { moduleName: string; enabled: boolean | 'conditional' }[];
    }[]>;
    acquireScope(
      id: string,
    ): Promise<{ key: unknown; [Symbol.asyncDispose](): Promise<void> }>;
  };
  connection: {
    fetch: {
      register(route: {
        path: string;
        methods: readonly 'POST'[];
        requestBody: 'buffered';
        fetch(request: Request): Promise<Response>;
      }): () => void;
    };
  };
  get<K extends keyof HostServices>(name: K): HostServices[K] | undefined;
  provide(name: string, value: unknown): void;
  effect(setup: () => void | (() => void)): unknown;
}

const STATES = new Set<SkillState>(['on', 'user', 'agent', 'off']);

export const name = 'plutocrown-skill-manager';
export const inject = ['agentPresets', 'configEditor', 'connection'];

export function apply(ctx: HostContext): void {
  const directory = join(dirname(ctx.configEditor.documentPath), STATE_DIR);
  const store = new StateStore(directory);
  const scans = new Map<
    string,
    {
      at: number;
      value: {
        hasSkillTool: boolean | null;
        skills: CatalogEntry[];
        error?: string;
      };
    }
  >();
  const watchers = new Set<() => void>();
  const notify = () => {
    for (const listener of watchers) listener();
  };
  ctx.provide(SERVICE, {
    policyFor: (preset: string) => policyFor(store, preset),
    watch: (listener: () => void) => {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  });
  void refreshSavedRows(ctx.configEditor, store, (message) =>
    ctx.logger?.warn(message),
  );

  const forget = (preset?: string) => {
    if (preset === undefined) scans.clear();
    else scans.delete(preset);
  };

  // A PTC root can bind skill without exposing it as a model entry.
  // null means the host cannot tell us whether the registration exists.
  async function hasSkillTool(scope: unknown, preset: string): Promise<boolean | null> {
    try {
      const tools = ctx.get('tools');
      if (tools === undefined) return false;
      if (typeof tools !== 'object' || tools === null) return null;
      if ('getRegistration' in tools && typeof tools.getRegistration === 'function')
        return tools.getRegistration('skill', scope) !== undefined;
      if ('get' in tools && typeof tools.get === 'function') {
        if (tools.get('skill', scope) !== undefined) return true;
        if (tools.get('run_code', scope) === undefined) return false;
        const inventory = await ctx.agentPresets.compositionInventory?.();
        const mode = inventory?.find((entry) => entry.id === preset);
        if (!mode) return null;
        const rows = mode.rows.filter((row) => row.moduleName === '@deepseek-ai/dsh-tool-skill');
        if (rows.some((row) => row.enabled === true)) return true;
        return rows.some((row) => row.enabled === 'conditional') ? null : false;
      }
      return null;
    } catch (error) {
      ctx.logger?.warn(`Skill lookup failed for ${preset}: ${messageOf(error)}`);
      return null;
    }
  }

  async function scan(mode: { id: string; broken?: string }, refresh: boolean) {
    const key = mode.id;
    const cached = scans.get(key);
    if (
      !refresh &&
      cached !== undefined &&
      Date.now() - cached.at < SCAN_TTL_MS
    )
      return cached.value;
    if (mode.broken !== undefined)
      return { hasSkillTool: false, skills: [], error: mode.broken };
    const skills = ctx.get('skills');
    if (skills === undefined) return { hasSkillTool: false, skills: [] };
    let lease:
      { key: unknown; [Symbol.asyncDispose](): Promise<void> } | undefined;
    try {
      lease = await ctx.agentPresets.acquireScope(mode.id);
      const snapshot = await skills.snapshot({
        scope: lease.key,
      });
      const value = {
        hasSkillTool: await hasSkillTool(lease.key, mode.id),
        skills: snapshot.skills.map((skill) => {
          // Packaged providers such as Office expose their instruction directory
          // without a path field. They are file-backed Skills all the same.
          const path = skill.path ?? (skill.resourceBase?.kind === 'directory'
            ? join(skill.resourceBase.path, 'SKILL.md')
            : undefined);
          return {
            name: skill.name,
            description: skill.description,
            ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
            ...(path === undefined ? {} : { path }),
            source: skill.source,
            provider: skill.provider,
            invocation: skill.invocation,
          };
        }),
      };
      scans.set(key, { at: Date.now(), value });
      return value;
    } catch (error) {
      return { hasSkillTool: false, skills: [], error: messageOf(error) };
    } finally {
      await lease?.[Symbol.asyncDispose]();
    }
  }

  async function list(refresh: boolean) {
    const state = await store.read();
    const roster = await ctx.agentPresets.list();
    const declared = declarations(ctx.configEditor);
    const scanned: {
      id: string;
      hasSkillTool: boolean | null;
      skills: CatalogEntry[];
      error?: string;
    }[] = [];
    for (const mode of roster)
      scanned.push({
        id: mode.id,
        ...(await scan(mode, refresh)),
      });
    const known = Object.fromEntries(
      Object.entries(state.skills).flatMap(([skill, record]) =>
        record.info === undefined ? [] : [[skill, record.info]],
      ),
    );
    let view = summarize(scanned, known);
    if (view.skills.some((skill) => skill.seen)) {
      const changed = await rememberSkills(store, view.skills);
      if (changed) {
        notify();
        // Newly discovered file locations can activate already-saved policies.
        // Refresh those scopes before returning, so an earlier ignored setting
        // takes effect without requiring the user to choose it again.
        for (const mode of roster) {
          if (!wantsPolicy(state.presets[mode.id])) continue;
          forget(mode.id);
          const index = scanned.findIndex((item) => item.id === mode.id);
          scanned[index] = { id: mode.id, ...(await scan(mode, true)) };
        }
        view = summarize(scanned, known);
      }
    }
    const root = skillRoot();
    return {
      modes: roster.map((mode) => {
        const found = scanned.find((item) => item.id === mode.id);
        const visible = (found?.skills ?? []).filter(
          (skill) => skill.invocation?.modelInvocable !== false,
        );
        return {
          id: mode.id,
          ...(typeof mode.name === 'string' ? { name: mode.name } : {}),
          ...(mode.id === ctx.agentPresets.defaultId
            ? { isDefault: true }
            : {}),
          editable: declared.has(mode.id),
          hasSkillTool: found?.hasSkillTool ?? null,
          ...(found?.hasSkillTool === true
            ? {
                tokens: catalogTokens(
                  visible.map((skill) => ({
                    name: skill.name,
                    description: skill.description ?? skill.name,
                  })),
                ),
              }
            : {}),
        };
      }),
      skills: view.skills.map(({ seen: _seen, ...skill }) => ({
        ...skill,
        tokens: skillTokens(skill.name, skill.description ?? ''),
      })),
      errors: view.errors,
      skipped: await skippedSkills(
        root,
        new Set(view.skills.map((skill) => skill.name)),
      ),
      registry: ctx.get('skills') !== undefined,
    };
  }

  async function handle(body: Record<string, unknown>): Promise<unknown> {
    switch (body.action) {
      case 'list':
        return list(body.refresh === true);
      case 'setMode': {
        const skill = checkSkillName(body.skill);
        if (
          typeof body.preset !== 'string' ||
          !STATES.has(body.state as SkillState)
        )
          throw new ActionError(
            'bad-request',
            '状态只能是打开、仅用户、仅 Agent 或关闭',
          );
        const result = await setSkillState(
          ctx.configEditor,
          store,
          body.preset,
          skill,
          body.state as SkillState,
        );
        forget(body.preset);
        notify();
        return result;
      }
      case 'read': {
        const skill = checkSkillName(body.skill);
        const info = (await store.read()).skills[skill]?.info;
        if (!editableSkill(info) || info?.path === undefined)
          throw new ActionError('skill-read-only', '这个 Skill 不能在这里修改');
        return {
          text: await readSkill(info.path),
          path: shownPath(info.path),
        };
      }
      case 'write': {
        const skill = checkSkillName(body.skill);
        const info = (await store.read()).skills[skill]?.info;
        if (!editableSkill(info) || info?.path === undefined)
          throw new ActionError('skill-read-only', '这个 Skill 不能在这里修改');
        const changed = await writeSkill(
          info.path,
          skill,
          String(body.text ?? ''),
          body.base,
          body.overwrite === true,
        );
        forget();
        return { changed };
      }
      default:
        throw new ActionError('bad-request', '未知操作');
    }
  }

  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: API_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          const parsed = z
            .record(z.string(), z.unknown())
            .safeParse(await request.json());
          if (!parsed.success)
            throw new ActionError('bad-request', '请求必须是对象');
          const value = parsed.data;
          return Response.json(
            { ok: true, value: await handle(value) },
            { headers: { 'cache-control': 'no-store' } },
          );
        } catch (error) {
          const known = error instanceof ActionError;
          return Response.json(
            {
              ok: false,
              code: known ? error.code : 'failed',
              error: messageOf(error),
            },
            {
              status: known ? 400 : 500,
              headers: { 'cache-control': 'no-store' },
            },
          );
        }
      },
    }),
  );
}
