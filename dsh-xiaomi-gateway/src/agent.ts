import { z } from 'zod';
import { mkdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  VERSION,
  SessionStore,
  createIpcClient,
  listRules,
  viewRule,
  listDevices,
  listScopes,
  listVariables,
  getVariableValue,
  fetchRuleLogs,
  filterRuleLogs,
  validateGraph,
  getDeviceSpec,
  exportLocalBackup,
  XggError,
  type ResourceDeps,
  type RunAgentMainHandle,
} from '@eyaeya/xgg-core';
import {
  AutomationPlans,
  automationSchema,
  permissions,
  writeMethods,
  type AutomationRequest,
} from './automation.js';
import { AutomationError } from './graph.js';
import { Store, writePrivate } from './store.js';
import type { Auth } from './auth.js';
import { startReadSession } from './agent-session.js';

const id = z.string().min(1).max(160);
export const querySchema = z.discriminatedUnion('command', [
  z.object({ command: z.literal('status') }).strict(),
  z.object({ command: z.literal('connect') }).strict(),
  z.object({ command: z.literal('rules.list') }).strict(),
  z.object({ command: z.literal('rules.get'), id }).strict(),
  z.object({ command: z.literal('rules.validate'), id }).strict(),
  z.object({ command: z.literal('rules.export'), id }).strict(),
  z.object({ command: z.literal('devices.list') }).strict(),
  z
    .object({
      command: z.literal('devices.spec'),
      urn: z.string().startsWith('urn:').max(500),
    })
    .strict(),
  z.object({ command: z.literal('variables.scopes') }).strict(),
  z.object({ command: z.literal('variables.list'), scope: id }).strict(),
  z.object({ command: z.literal('variables.get'), scope: id, id }).strict(),
  z
    .object({
      command: z.literal('logs'),
      id,
      maxBlocks: z.number().int().min(1).max(5).default(2),
      tail: z.number().int().min(1).max(200).default(50),
    })
    .strict(),
  z.object({ command: z.literal('backup.export') }).strict(),
]);
export type GatewayQuery = z.infer<typeof querySchema>;
function isChange(
  args: GatewayQuery | AutomationRequest,
): args is Exclude<AutomationRequest, { command: 'apply' }> {
  return Object.hasOwn(writeMethods, args.command);
}
export interface AgentStatus {
  enabled: boolean;
  connected: boolean;
  connecting: boolean;
  readOnly: boolean;
  permissions: ReturnType<typeof permissions>;
  sdkVersion: string;
  gatewayUrl: string;
}
export interface AgentDependencies {
  start?: typeof startReadSession;
  spec?: typeof getDeviceSpec;
  timeoutMs?: number;
  rpcTimeoutMs?: number;
}
function queryError(error: unknown): Error {
  if (error instanceof XggError) {
    return new Error(
      `网关只读查询未完成（${error.code}），请检查连接、账号授权与网关固件；不会自动重试取码或写入。`,
    );
  }
  return new Error('网关只读查询未完成，请检查设置、授权或连接后重试。');
}
export class GatewayAgent {
  private closed = false;
  private controller = new AbortController();
  private chain: Promise<unknown> = Promise.resolve();
  private running?: { host: string; handle: RunAgentMainHandle };
  private connecting = false;
  private plans = new AutomationPlans();
  private grant?: { method: string; leaseId: string; signal: AbortSignal };
  constructor(
    readonly store: Store,
    private auth: Pick<Auth, 'status' | 'agentPasscode'>,
    private dependencies: AgentDependencies = {},
  ) {}
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.chain.catch(() => {}).then(work);
    this.chain = operation;
    return operation;
  }
  async status(): Promise<AgentStatus> {
    const settings = await this.store.settings();
    return {
      enabled: settings.agentEnabled,
      connected: Boolean(
        settings.agentEnabled &&
        this.running &&
        this.running.host === new URL(settings.gatewayUrl).origin,
      ),
      connecting: this.connecting,
      readOnly:
        !settings.agentEnabled ||
        !Object.values(permissions(settings)).some(Boolean),
      permissions: permissions(settings),
      sdkVersion: VERSION,
      gatewayUrl: settings.gatewayUrl,
    };
  }
  private async stopSession(): Promise<void> {
    const running = this.running;
    this.running = undefined;
    if (running) await running.handle.stop();
  }
  invalidate(): Promise<void> {
    this.plans.clear();
    this.grant = undefined;
    this.controller.abort();
    this.controller = new AbortController();
    return this.enqueue(() => this.stopSession());
  }
  async close(): Promise<void> {
    this.closed = true;
    await this.invalidate();
    this.controller.abort();
  }
  private async connect(host: string, signal: AbortSignal): Promise<void> {
    if (this.running?.host === host) return;
    await this.stopSession();
    if (!(await this.auth.status()).authorized)
      throw new Error('请先在小米网关设置中连接米家账号。');
    this.connecting = true;
    try {
      const handle = await (this.dependencies.start ?? startReadSession)({
        host,
        directory: this.store.directory,
        signal,
        passcode: (signal) => this.auth.agentPasscode(signal),
        consumeWrite: (method, leaseId) => {
          const pending = this.grant;
          if (
            !pending ||
            pending.signal.aborted ||
            pending.leaseId !== leaseId ||
            pending.method !== method
          )
            return false;
          this.grant = undefined;
          return true;
        },
        rpcTimeoutMs: this.dependencies.rpcTimeoutMs,
      });
      if (signal.aborted || this.closed) {
        await handle.stop();
        signal.throwIfAborted();
        throw new Error('插件已卸载。');
      }
      const running = { host, handle };
      this.running = running;
      void handle.done
        .finally(() => {
          if (this.running === running) this.running = undefined;
        })
        .catch(() => {});
    } finally {
      this.connecting = false;
    }
  }
  async query(input: unknown, caller: AbortSignal): Promise<unknown> {
    return this.execute(querySchema.parse(input), caller, '');
  }
  async automate(
    input: unknown,
    caller: AbortSignal,
    owner: string,
  ): Promise<unknown> {
    if (!owner) throw new AutomationError('自动化编排需要 DSH 会话。');
    return this.execute(automationSchema.parse(input), caller, owner);
  }
  private async execute(
    args: GatewayQuery | AutomationRequest,
    caller: AbortSignal,
    owner: string,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('小米网关插件已卸载。'));
    caller.throwIfAborted();
    if (args.command === 'status') return this.status();
    const signal = AbortSignal.any([
      caller,
      this.controller.signal,
      AbortSignal.timeout(this.dependencies.timeoutMs ?? 90_000),
    ]);
    return this.enqueue(async () => {
      signal.throwIfAborted();
      const settings = await this.store.settings();
      if (!settings.agentEnabled)
        throw new Error('请先在小米网关设置中开启 Agent 查询网关。');
      const plan =
        args.command === 'apply'
          ? this.plans.take(args.planId, owner, settings)
          : undefined;
      const host = new URL(settings.gatewayUrl).origin;
      const startedAt = new Date().toISOString();
      try {
        if (args.command === 'devices.spec') {
          const result = await (this.dependencies.spec ?? getDeviceSpec)(
            args.urn,
            { timeoutMs: this.dependencies.rpcTimeoutMs ?? 10_000 },
          );
          signal.throwIfAborted();
          return {
            source: 'miot-spec',
            readOnly: true,
            startedAt,
            completedAt: new Date().toISOString(),
            result,
          };
        }
        await this.connect(host, signal);
        signal.throwIfAborted();
        const deps: ResourceDeps = {
          baseUrl: host,
          store: new SessionStore({
            path: join(this.store.directory, 'agent-session.json'),
          }),
          timeoutMs: this.dependencies.rpcTimeoutMs ?? 10_000,
          ipcClient: (path) => {
            signal.throwIfAborted();
            const client = createIpcClient({ path });
            const close = () => {
              signal.removeEventListener('abort', close);
              client.close();
            };
            signal.addEventListener('abort', close, { once: true });
            return {
              close,
              request: async (method, params, options) => {
                signal.throwIfAborted();
                if (options?.kind !== 'write')
                  return client.request(method, params, options);
                if (
                  !plan ||
                  !options.leaseId ||
                  !writeMethods[plan.change.command].includes(method) ||
                  (method === '/api/deleteVar' &&
                    !plan.required.includes('agentVariables'))
                )
                  throw new AutomationError('未授权的网关写入。');
                const current = await this.store.settings();
                signal.throwIfAborted();
                if (
                  Date.now() >= plan.expires ||
                  !current.agentEnabled ||
                  current.gatewayUrl !== settings.gatewayUrl ||
                  current.gatewayDid !== settings.gatewayDid ||
                  plan.required.some((key) => !current[key])
                )
                  throw new AutomationError('网关或权限已更改。');
                // A grant belongs to a single SDK call on its connection-bound lease.
                this.grant = { method, leaseId: options.leaseId, signal };
                try {
                  return await client.request(method, params, options);
                } finally {
                  this.grant = undefined;
                }
              },
            };
          },
        };
        const context = { deps, spec: this.dependencies.spec ?? getDeviceSpec };
        let result: unknown;
        if (plan)
          result = await this.plans.apply(
            plan,
            context,
            this.store.directory,
            signal,
          );
        else if (isChange(args))
          result = await this.plans.preview(
            args,
            owner,
            settings,
            context,
            signal,
          );
        else if (args.command !== 'apply') result = await this.read(args, deps);
        signal.throwIfAborted();
        return {
          source: 'xiaomi-central-hub',
          startedAt,
          completedAt: new Date().toISOString(),
          gatewayUrl: settings.gatewayUrl,
          readOnly: !plan,
          result,
        };
      } catch (error) {
        if (error instanceof AutomationError || error instanceof z.ZodError)
          throw error;
        signal.throwIfAborted();
        if (plan || isChange(args))
          throw new AutomationError(
            '未写入。请检查网关连接、设备规格、变量及备份目录。',
          );
        throw queryError(error);
      }
    });
  }
  private async read(args: GatewayQuery, deps: ResourceDeps): Promise<unknown> {
    switch (args.command) {
      case 'status':
      case 'connect':
        return this.status();
      case 'devices.list':
        return listDevices(deps);
      case 'devices.spec':
        throw new Error('Spec queries use the public registry.');
      case 'rules.list':
        return listRules(deps);
      case 'rules.get':
        return viewRule(args.id, deps);
      case 'rules.validate': {
        const graph = await viewRule(args.id, deps);
        return {
          id: args.id,
          scope: 'local-schema-and-topology',
          deviceSpecChecked: false,
          issues: await validateGraph({ graph }),
        };
      }
      case 'variables.scopes':
        return listScopes(deps);
      case 'variables.list':
        return listVariables(args.scope, deps);
      case 'variables.get':
        return getVariableValue(args.scope, args.id, deps);
      case 'logs': {
        const {
          entries,
          unparsed,
          rawLines: _raw,
          ...scan
        } = await fetchRuleLogs({ ...deps, maxBlocks: args.maxBlocks });
        return {
          entries: filterRuleLogs(entries, {
            ruleId: args.id,
            tail: args.tail,
          }).map(({ raw: _raw, ...entry }) => entry),
          unparsedCount: unparsed.length,
          ...scan,
        };
      }
      case 'rules.export':
      case 'backup.export': {
        const directory = join(this.store.directory, 'exports');
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const file = join(
          directory,
          randomUUID() + (args.command === 'rules.export' ? '.json' : '.bak'),
        );
        if (args.command === 'rules.export') {
          await writePrivate(file, await viewRule(args.id, deps));
          return { file, id: args.id, format: 'rule-json' };
        }
        const exported = await exportLocalBackup(file, deps);
        await chmod(file, 0o600);
        return { ...exported, format: 'official-local-backup-v2' };
      }
    }
  }
}
