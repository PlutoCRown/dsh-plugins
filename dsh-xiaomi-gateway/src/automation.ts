import { randomUUID } from 'node:crypto';
import { mkdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  agentCall,
  createVariable,
  deleteGraph,
  deleteVariable,
  disableRule,
  enableRule,
  exportLocalBackup,
  getDeviceSpec,
  getRule,
  isMissingScopeError,
  listRules,
  listVariables,
  setGraph,
  setVariableConfig,
  setVariableValue,
  withMutationWorkflow,
  type ResourceDeps,
  type VarEntry,
  type RuleView,
} from '@eyaeya/xgg-core';
import type { Settings } from './types.js';
import { AutomationError, draftNodes, prepareGraph } from './graph.js';

const id = z.string().regex(/^[a-zA-Z0-9]{1,100}$/);
const name = z.string().trim().min(1).max(160);
const variable = { scope: id, id };
const value = z.union([z.string().max(4096), z.number()]);
export const automationSchema = z.discriminatedUnion('command', [
  z.strictObject({
    command: z.literal('rules.create'),
    name,
    nodes: draftNodes,
    id: id.default(() => String(Date.now())),
  }),
  z.strictObject({
    command: z.literal('rules.update'),
    id,
    name: name.optional(),
    nodes: draftNodes,
    autoLayout: z.boolean().default(true),
  }),
  z.strictObject({ command: z.literal('rules.enable'), id }),
  z.strictObject({ command: z.literal('rules.disable'), id }),
  z.strictObject({ command: z.literal('rules.delete'), id }),
  z.strictObject({
    command: z.literal('variables.create'),
    ...variable,
    name,
    value,
  }),
  z.strictObject({ command: z.literal('variables.rename'), ...variable, name }),
  z.strictObject({ command: z.literal('variables.set'), ...variable, value }),
  z.strictObject({ command: z.literal('variables.delete'), ...variable }),
  z.strictObject({ command: z.literal('apply'), planId: z.uuid() }),
]);
export type AutomationRequest = z.output<typeof automationSchema>;
type Change = Exclude<AutomationRequest, { command: 'apply' }>;
export const writeMethods = {
  'rules.create': ['/api/setGraph'],
  'rules.update': ['/api/setGraph'],
  'rules.enable': ['/api/changeGraphConfig'],
  'rules.disable': ['/api/changeGraphConfig'],
  'rules.delete': ['/api/deleteGraph', '/api/deleteVar'],
  'variables.create': ['/api/createVar'],
  'variables.rename': ['/api/setVarConfig'],
  'variables.set': ['/api/setVarValue'],
  'variables.delete': ['/api/deleteVar'],
} satisfies Record<Change['command'], string[]>;
export function permissions(settings: Settings) {
  const { agentEditRules, agentToggleRules, agentVariables, agentDeleteRules } =
    settings;
  return { agentEditRules, agentToggleRules, agentVariables, agentDeleteRules };
}
type Permission = keyof ReturnType<typeof permissions>;
interface Context {
  deps: ResourceDeps;
  spec: typeof getDeviceSpec;
}
type GraphCheck = Awaited<ReturnType<typeof prepareGraph>>;
type Target = RuleView | VarEntry | null;
interface Prepared {
  before: Target | { rule: RuleView; locals: Record<string, VarEntry> };
  after: Target;
  required: Permission[];
  warnings?: GraphCheck['warnings'];
  devices?: GraphCheck['devices'];
  write(): Promise<unknown>;
  verify(): Promise<boolean>;
}

async function scopeValues(
  scope: string,
  deps: ResourceDeps,
): Promise<Record<string, VarEntry>> {
  try {
    return await listVariables(scope, deps);
  } catch (error) {
    if (isMissingScopeError(error)) return {};
    throw error;
  }
}
async function readRule(id: string, deps: ResourceDeps) {
  const cfg = (await listRules(deps)).find((r) => r.id === id);
  if (!cfg) return null;
  const body = await getRule(id, deps);
  if (body.id !== id) throw new AutomationError('网关返回了其他规则。');
  return { id, cfg, nodes: body.nodes };
}
const json = z.json();
function references(
  value: z.output<typeof json>,
  scope: string,
  id: string,
): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (!Array.isArray(value) && value.scope === scope && value.id === id)
    return true;
  return Object.values(value).some((item) => references(item, scope, id));
}
async function prepareVariable(
  change: Extract<Change, { scope: string }>,
  deps: ResourceDeps,
): Promise<Prepared> {
  const { scope, id } = change;
  if (
    scope !== 'global' &&
    !(await listRules(deps)).some((r) => 'R' + r.id === scope)
  )
    throw new AutomationError('作用域须为 global 或已有规则的 R 加规则 ID。');
  const read = async () => {
    const vars = await scopeValues(scope, deps);
    return Object.hasOwn(vars, id) ? vars[id] : null;
  };
  const before = await read();
  const target = { scope, id };
  let after: VarEntry | null, write: Prepared['write'];
  if (change.command === 'variables.create') {
    if (before) throw new AutomationError('变量已存在。');
    const entry: VarEntry = {
      type: typeof change.value === 'number' ? 'number' : 'string',
      value: change.value,
      userData: { name: change.name },
    };
    after = entry;
    write = () => createVariable({ ...target, ...entry }, deps);
  } else {
    if (!before) throw new AutomationError('找不到指定变量。');
    if (change.command === 'variables.set') {
      if (typeof change.value !== before.type)
        throw new AutomationError('变量类型不符。');
      after = { ...before, value: change.value };
      write = () => setVariableValue({ ...target, value: change.value }, deps);
    } else if (change.command === 'variables.rename') {
      const userData = { ...before.userData, name: change.name };
      after = { ...before, userData };
      write = () => setVariableConfig({ ...target, userData }, deps);
    } else {
      for (const rule of await listRules(deps)) {
        if (scope !== 'global' && scope !== 'R' + rule.id) continue;
        const { nodes } = await getRule(rule.id, deps);
        if (references(json.parse(nodes), scope, id))
          throw new AutomationError(
            `规则 ${rule.id} 仍引用此变量，请先修改对应节点。`,
          );
      }
      after = null;
      write = () => deleteVariable(target, deps);
    }
  }
  return {
    before,
    after,
    required: ['agentVariables'],
    write,
    verify: async () => {
      const actual = await read();
      return after === null
        ? actual === null
        : actual?.type === after.type &&
            actual.userData.name === after.userData.name &&
            actual.value === after.value;
    },
  };
}
async function prepare(
  change: Change,
  { deps, spec }: Context,
): Promise<Prepared> {
  if ('scope' in change) return prepareVariable(change, deps);
  const { id } = change;
  const before = await readRule(id, deps);
  if (change.command === 'rules.delete') {
    if (!before) throw new AutomationError('规则不存在。');
    const locals = await scopeValues('R' + id, deps);
    const required: Permission[] = ['agentDeleteRules'];
    if (Object.keys(locals).length) required.push('agentVariables');
    return {
      before: { rule: before, locals },
      after: null,
      required,
      // deleteGraph also clears the local scope. With no local variables,
      // issue only the rule deletion, never a blanket variable deletion.
      write: () =>
        required.includes('agentVariables')
          ? deleteGraph(id, deps)
          : agentCall({
              ...deps,
              kind: 'write',
              method: '/api/deleteGraph',
              params: { id },
            }),
      verify: async () =>
        !(await readRule(id, deps)) &&
        !Object.keys(await scopeValues('R' + id, deps)).length,
    };
  }
  if (change.command === 'rules.enable' || change.command === 'rules.disable') {
    if (!before) throw new AutomationError('规则不存在。');
    const enable = change.command === 'rules.enable';
    if (before.cfg.enable === enable)
      throw new AutomationError('规则已处于目标状态，无需修改。');
    const check = enable
      ? await prepareGraph(
          id,
          draftNodes.parse(before.nodes),
          deps,
          spec,
          false,
        )
      : undefined;
    const after = { ...before, cfg: { ...before.cfg, enable } };
    return {
      before,
      after,
      required: ['agentToggleRules'],
      warnings: check?.warnings,
      devices: check?.devices,
      write: () =>
        enable
          ? enableRule(id, deps, { getDeviceSpec: check?.getDeviceSpec })
          : disableRule(id, deps),
      verify: async () => matches(await readRule(id, deps), after),
    };
  }
  const creating = change.command === 'rules.create';
  if (creating && before)
    throw new AutomationError('规则 ID 已被占用，不能覆盖已有规则。');
  if (!creating && !before) throw new AutomationError('待修改的规则不存在。');
  const required: Permission[] = ['agentEditRules'];
  if (before?.cfg.enable) required.push('agentToggleRules');
  const check = await prepareGraph(
    id,
    change.nodes,
    deps,
    spec,
    creating || change.autoLayout,
  );
  const cfg = before?.cfg ?? {
    id,
    enable: false,
    uiType: 'test',
    userData: {
      name: '',
      transform: { x: 0, y: 0, scale: 1, rotate: 0 },
      version: 0,
    },
  };
  const after: RuleView = {
    id,
    cfg: {
      ...cfg,
      userData: {
        ...cfg.userData,
        name: change.name ?? cfg.userData.name,
        lastUpdateTime: Date.now(),
      },
    },
    nodes: check.nodes,
  };
  return {
    before,
    after,
    required,
    warnings: check.warnings,
    devices: check.devices,
    write: () =>
      setGraph({ ...after }, deps, {
        getDeviceSpec: check.getDeviceSpec,
        listAvailVars: check.listAvailVars,
        beforeWrite: async () => {
          if (!isDeepStrictEqual(before, await readRule(id, deps)))
            throw new AutomationError('写入前规则已变化，请重新预览。');
        },
      }),
    verify: async () => matches(await readRule(id, deps), after),
  };
}
function matches(actual: RuleView | null, expected: RuleView) {
  return (
    actual?.cfg.enable === expected.cfg.enable &&
    actual.cfg.userData.name === expected.cfg.userData.name &&
    isDeepStrictEqual(actual.nodes, expected.nodes)
  );
}

interface Plan {
  change: Change;
  owner: string;
  host: string;
  expires: number;
  before: Prepared['before'];
  devices?: Prepared['devices'];
  required: Permission[];
}
export class AutomationPlans {
  private plans = new Map<string, Plan>();
  clear() {
    this.plans.clear();
  }
  take(id: string, owner: string, settings: Settings) {
    const plan = this.plans.get(id);
    if (
      !plan ||
      plan.owner !== owner ||
      plan.host !== settings.gatewayUrl ||
      plan.expires <= Date.now()
    )
      throw new AutomationError('预览不存在或已失效，请在当前会话重新预览。');
    this.plans.delete(id);
    if (plan.required.some((key) => !settings[key]))
      throw new AutomationError('未开启所需权限，请检查小米网关设置。');
    return plan;
  }
  async preview(
    change: Change,
    owner: string,
    settings: Settings,
    ctx: Context,
    signal: AbortSignal,
  ) {
    const { before, after, required, warnings, devices } = await prepare(
      change,
      ctx,
    );
    signal.throwIfAborted();
    const planId = randomUUID(),
      expires = Date.now() + 600000;
    for (const [key, plan] of this.plans)
      if (plan.expires <= Date.now() || this.plans.size >= 32)
        this.plans.delete(key);
    this.plans.set(
      planId,
      structuredClone({
        change,
        owner,
        host: settings.gatewayUrl,
        before,
        expires,
        required,
        devices,
      }),
    );
    return {
      preview: true,
      planId,
      expiresAt: new Date(expires).toISOString(),
      command: change.command,
      id: change.id,
      scope: 'scope' in change ? change.scope : undefined,
      required,
      missing: required.filter((key) => !settings[key]),
      before,
      after,
      warnings,
      devices,
    };
  }
  async apply(
    plan: Plan,
    ctx: Context,
    directory: string,
    signal: AbortSignal,
  ) {
    const { deps } = ctx;
    const folder = join(directory, 'automation-backups');
    const backup = join(folder, randomUUID() + '.bak');
    let writing = false;
    try {
      return await withMutationWorkflow(
        { ...deps, operation: 'dsh.' + plan.change.command },
        async () => {
          await mkdir(folder, { recursive: true, mode: 0o700 });
          await exportLocalBackup(backup, deps);
          await chmod(backup, 0o600);
          const prepared = await prepare(plan.change, ctx);
          if (
            !isDeepStrictEqual(plan.devices, prepared.devices) ||
            !isDeepStrictEqual(plan.before, prepared.before) ||
            !isDeepStrictEqual(plan.required, prepared.required) ||
            Date.now() >= plan.expires
          )
            throw new AutomationError(
              '预览已过期或网关状态已改变，未写入，请重新预览。',
            );
          signal.throwIfAborted();
          writing = true;
          await prepared.write();
          if (!(await prepared.verify())) throw new Error('readback mismatch');
          return {
            command: plan.change.command,
            id: plan.change.id,
            backup,
            readbackConfirmed: true,
            after: prepared.after,
          };
        },
      );
    } catch (error) {
      if (writing)
        throw new AutomationError(
          `写入结果未确认，请先查询网关，勿直接重试。备份位于 ${backup}`,
        );
      throw error;
    }
  }
}
