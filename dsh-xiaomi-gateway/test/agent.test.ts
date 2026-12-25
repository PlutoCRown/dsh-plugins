import { afterEach, expect, test, setSystemTime } from 'bun:test';
import { mkdtemp, rm, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCipheriv, createDecipheriv } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import {
  makeFakeTransportPair,
  StubGatewayServer,
  createIpcClient,
  decodeLocalBackup,
} from '@eyaeya/xgg-core';
import { Store, writePrivate } from '../src/store.js';
import { MiHome } from '../src/cloud.js';
import { Auth } from '../src/auth.js';
import { GatewayAgent } from '../src/agent.js';
import { startReadSession } from '../src/agent-session.js';
import { createTool, createAutomationTool } from '../src/tools.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function directory() {
  const dir = await mkdtemp(join('/tmp', 'xgg-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const signal = () => new AbortController().signal;
const cfg = {
  id: 'rule1',
  userData: {
    name: 'Fixture',
    transform: { x: 0, y: 0, scale: 1, rotate: 0 },
    lastUpdateTime: 1,
  },
  uiType: 'graph',
  enable: false,
};
const graph = { id: cfg.id, cfg, nodes: [] };
const responseFile = z.object({ result: z.object({ file: z.string() }) });

/** Independent fixture encoder: exercise upstream JPAKE + encrypted DATA + real private IPC. */
async function fixture(
  simulate?: (method: string, params: Record<string, unknown>) => unknown,
) {
  const dir = await directory();
  const store = new Store(join(dir, 'profile'), { agentEnabled: true });
  const calls: string[] = [];
  let starts = 0,
    codes = 0,
    sessionPath = '',
    fail = false,
    hang = false;
  const agent = new GatewayAgent(
    store,
    {
      async status() {
        return { authorized: true, state: 'idle' };
      },
      async agentPasscode() {
        codes++;
        return '012345';
      },
    },
    {
      rpcTimeoutMs: 700,
      spec: async (urn) => ({
        type: urn,
        description: 'test',
        services: [
          {
            iid: 2,
            type: 'urn:miot-spec-v2:service:test',
            description: 'test',
            properties: [
              {
                iid: 1,
                type: 'urn:miot-spec-v2:property:test',
                description: 'test',
                format: 'bool',
                access: ['read', 'notify', 'write'],
              },
              {
                iid: 2,
                type: 'urn:miot-spec-v2:property:test',
                description: 'test',
                format: 'bool',
                access: ['read'],
              },
            ],
          },
        ],
      }),
      start: async (options) => {
        starts++;
        const [client, server] = makeFakeTransportPair();
        const stub = new StubGatewayServer({
          passcode: '012345',
          transport: server,
        });
        stub.start();
        cleanup.push(() => stub.stop());
        const handle = await startReadSession({
          ...options,
          socketBaseDir: dir,
          connect: async () => client,
        });
        sessionPath = handle.socketPath;
        while (!stub.negotiatedClientKey) await sleep(1);
        const sendKey = stub.serverKey!,
          sendSalt = stub.serverSalt!,
          recvKey = stub.negotiatedClientKey!,
          recvSalt = stub.negotiatedClientSalt!;
        let counter = 0;
        const iv = (salt: Buffer, n: number) => {
          const value = Buffer.alloc(12);
          salt.copy(value);
          value.writeUInt32LE(n, 8);
          return value;
        };
        const loop = (async () => {
          for (;;) {
            const frame = await server.receive();
            const body = frame.subarray(1);
            const decipher = createDecipheriv(
              'aes-128-gcm',
              recvKey,
              iv(recvSalt, body.readUInt32LE(0)),
            );
            decipher.setAuthTag(body.subarray(-16));
            const plain = Buffer.concat([
              decipher.update(body.subarray(4, -16)),
              decipher.final(),
            ]);
            const request = z
              .object({
                id: z.union([z.number(), z.string()]),
                method: z.string(),
                params: z.record(z.string(), z.unknown()),
              })
              .parse(JSON.parse(inflateRawSync(plain.subarray(4)).toString()));
            calls.push(request.method);
            if (hang) continue;
            const result =
              simulate?.(request.method, request.params) ??
              (() => {
                switch (request.method) {
                  case '/api/getGraphList':
                    return [cfg];
                  case '/api/getGraph':
                    return { id: 'rule1', nodes: [] };
                  case '/api/getDevList':
                    return {};
                  case '/api/getVarScopeList':
                    return { scopes: ['global'] };
                  case '/api/getVarList':
                    return {
                      value1: {
                        type: 'number',
                        value: 7,
                        userData: { name: 'Fixture' },
                      },
                    };
                  case '/api/getVarValue':
                    return { value: 7 };
                  case '/api/getLog':
                    return request.params.num === 0
                      ? '3|1700000000000|i|rule1|node1|success\nunparsed-sensitive-content'
                      : '';
                  default:
                    throw new Error(
                      'Unexpected fixture RPC: ' + request.method,
                    );
                }
              })();
            const json = Buffer.from(
              JSON.stringify(
                fail
                  ? {
                      jsonrpc: '2.0',
                      id: request.id,
                      error: { code: -1, message: 'secret-code-token' },
                    }
                  : { jsonrpc: '2.0', id: request.id, result },
              ),
            );
            const length = Buffer.alloc(4);
            length.writeUInt32LE(json.length);
            const cipher = createCipheriv(
              'aes-128-gcm',
              sendKey,
              iv(sendSalt, ++counter),
            );
            const encrypted = Buffer.concat([
              cipher.update(Buffer.concat([length, deflateRawSync(json)])),
              cipher.final(),
            ]);
            const prefix = Buffer.alloc(5);
            prefix[0] = 5;
            prefix.writeUInt32LE(counter, 1);
            server.send(
              Buffer.concat([prefix, encrypted, cipher.getAuthTag()]),
            );
          }
        })().catch(() => {});
        cleanup.push(async () => {
          await handle.stop();
          await loop;
        });
        return handle;
      },
    },
  );
  cleanup.push(() => agent.close());
  return {
    agent,
    store,
    dir,
    calls,
    starts: () => starts,
    codes: () => codes,
    socket: () => sessionPath,
    fail: () => {
      fail = true;
    },
    hang: () => {
      hang = true;
    },
  };
}

test('permission defaults, migration, partial persistence and profile isolation', async () => {
  const dir = await directory(),
    a = new Store(join(dir, 'a')),
    b = new Store(join(dir, 'b'));
  expect((await a.settings()).agentEnabled).toBe(false);
  await a.update({ agentEnabled: true });
  await a.update({ gatewayDid: '123' });
  expect((await new Store(a.directory).settings()).agentEnabled).toBe(true);
  expect((await b.settings()).agentEnabled).toBe(false);
  await writeFile(
    join(b.directory, 'settings.json'),
    JSON.stringify({
      gatewayUrl: 'http://127.0.0.1/',
      gatewayDid: '',
      autoLogin: true,
    }),
  );
  expect((await b.settings()).agentEnabled).toBe(false);
  const auth = new Auth(b);
  cleanup.push(() => auth.close());
  await expect(auth.agentPasscode(signal())).rejects.toThrow('开启 Agent');
});

test('unknown commands, extra fields and disabled access fail before transport or authentication', async () => {
  const f = await fixture();
  await f.store.update({ agentEnabled: false });
  const tool = createTool(f.agent, signal());
  expect(
    JSON.parse(await tool.execute({ command: 'status' }, { signal: signal() }))
      .enabled,
  ).toBe(false);
  for (const args of [
    { command: 'rules.set', id: 'rule1' },
    { command: 'rules.get', id: 'rule1', body: graph },
    { command: 'logs', id: 'rule1', maxBlocks: 6 },
    { command: 'rules.list' },
  ])
    await expect(tool.execute(args, { signal: signal() })).rejects.toThrow();
  expect(f.starts()).toBe(0);
  expect(f.codes()).toBe(0);
});

test('encrypted session reads canonical resources, reuses one login and blocks direct IPC writes', async () => {
  const f = await fixture();
  expect(
    await f.agent.query({ command: 'rules.get', id: 'rule1' }, signal()),
  ).toMatchObject({
    source: 'xiaomi-central-hub',
    readOnly: true,
    result: graph,
  });
  expect(
    await f.agent.query(
      { command: 'variables.get', scope: 'global', id: 'value1' },
      signal(),
    ),
  ).toMatchObject({ result: { value: 7 } });
  expect(f.starts()).toBe(1);
  expect(f.codes()).toBe(1);
  const client = createIpcClient({ path: f.socket() });
  try {
    for (const [method, kind] of [
      ['/api/setGraph', 'write'],
      ['/api/setGraph', 'read'],
      ['/api/future', 'read'],
      ['/api/getGraphList', 'write'],
    ] as const)
      await expect(
        client.request(method, {}, { kind, timeoutMs: 300 }),
      ).rejects.toThrow();
  } finally {
    client.close();
  }
  expect(
    f.calls.every(
      (method) => !method.includes('setGraph') && !method.includes('future'),
    ),
  ).toBe(true);
  await f.agent.invalidate();
  expect((await f.agent.status()).connected).toBe(false);
  await expect(stat(f.socket())).rejects.toThrow();
  expect(
    JSON.parse(
      await readFile(join(f.store.directory, 'agent-session.json'), 'utf8'),
    ).sessions,
  ).toEqual({});
});

test('exports private rule JSON and official backup without changing gateway state; bounded logs report coverage', async () => {
  const f = await fixture();
  for (const command of ['rules.export', 'backup.export'] as const) {
    const result = responseFile.parse(
      await f.agent.query(
        command === 'rules.export' ? { command, id: 'rule1' } : { command },
        signal(),
      ),
    );
    expect(
      result.result.file.startsWith(join(f.store.directory, 'exports') + '/'),
    ).toBe(true);
    expect((await stat(result.result.file)).mode & 0o777).toBe(0o600);
    const bytes = await readFile(result.result.file);
    if (command === 'rules.export')
      expect(JSON.parse(bytes.toString())).toEqual(graph);
    else
      expect(decodeLocalBackup(bytes)).toMatchObject({
        version: 2,
        rules: [graph],
        variables: { global: { value1: { value: 7 } } },
      });
  }
  const logs = await f.agent.query(
    { command: 'logs', id: 'rule1', maxBlocks: 2, tail: 1 },
    signal(),
  );
  expect(logs).toMatchObject({
    result: {
      entries: [{ graphId: 'rule1', message: 'node1 success' }],
      unparsedCount: 1,
      blocksRead: 2,
      stopReason: 'empty-block',
    },
  });
  expect(JSON.stringify(logs)).not.toContain('unparsed-sensitive-content');
  f.fail();
  await expect(
    f.agent.query({ command: 'rules.list' }, signal()),
  ).rejects.toThrow('只读查询未完成');
  try {
    await f.agent.query({ command: 'rules.list' }, signal());
  } catch (error) {
    expect(String(error)).not.toContain('secret-code-token');
  }
});

test('cancellation drops queued reads, closes pending IPC and unload removes session resources', async () => {
  const f = await fixture();
  await f.agent.query({ command: 'connect' }, signal());
  f.hang();
  const controller = new AbortController();
  const first = f.agent.query({ command: 'devices.list' }, controller.signal);
  const second = f.agent.query({ command: 'rules.list' }, signal());
  const rejected = Promise.allSettled([first, second]);
  await sleep(20);
  await f.agent.close();
  const results = await rejected;
  expect(results.every((result) => result.status === 'rejected')).toBe(true);
  expect(f.calls).toEqual(['/api/getDevList']);
  await expect(stat(f.socket())).rejects.toThrow();
  await expect(f.agent.query({ command: 'connect' }, signal())).rejects.toThrow(
    '卸载',
  );
});

test('canceled late connection is stopped and never becomes the current session', async () => {
  const dir = await directory(),
    store = new Store(dir, { agentEnabled: true });
  let stopped = 0;
  const agent = new GatewayAgent(
    store,
    {
      async status() {
        return { authorized: true, state: 'idle' };
      },
      async agentPasscode() {
        throw new Error('unused');
      },
    },
    {
      async start() {
        await sleep(20);
        return {
          socketPath: 'unused',
          done: Promise.resolve(),
          async stop() {
            stopped++;
          },
        };
      },
    },
  );
  cleanup.push(() => agent.close());
  const pending = agent.query({ command: 'connect' }, signal());
  const result = Promise.allSettled([pending]);
  await sleep(5);
  await agent.invalidate();
  expect((await result)[0]!.status).toBe('rejected');
  expect(stopped).toBe(1);
  expect((await agent.status()).connected).toBe(false);
});

test('browser auto-login and Agent code permissions remain independent at the shared auth boundary', async () => {
  const dir = await directory(),
    store = new Store(dir, {
      agentEnabled: true,
      autoLogin: false,
      gatewayDid: '123',
    });
  await writePrivate(join(dir, 'mihome-auth.json'), {
    ssecurity: 'fixture',
    serviceToken: 'fixture',
    cUserId: 'fixture',
  });
  let calls = 0;
  class Cloud extends MiHome {
    async call() {
      calls++;
      return [{ passcode: '001234' }];
    }
  }
  const auth = new Auth(store, (data) => new Cloud(data));
  cleanup.push(() => auth.close());
  expect(await auth.agentPasscode(signal())).toBe('001234');
  await expect(auth.passcode('page')).rejects.toThrow('自动登录已关闭');
  await store.update({ agentEnabled: false, autoLogin: true });
  await expect(auth.agentPasscode(signal())).rejects.toThrow('开启 Agent');
  expect(await auth.passcode('page2')).toBe('001234');
  expect(calls).toBe(2);
});

test('handshake cancellation closes the transport without publishing session metadata', async () => {
  const dir = await directory(),
    [client, server] = makeFakeTransportPair();
  const controller = new AbortController();
  let codes = 0;
  const pending = startReadSession({
    directory: dir,
    host: 'http://fixture/',
    signal: controller.signal,
    socketBaseDir: dir,
    connect: async () => client,
    async passcode() {
      codes++;
      return '001234';
    },
  });
  const result = Promise.allSettled([pending]);
  await server.receive(); // Consume the protocol offer, then cancel while waiting for the peer.
  controller.abort();
  expect((await result)[0]!.status).toBe('rejected');
  expect(codes).toBe(1);
  await expect(server.receive()).rejects.toThrow();
  await expect(stat(join(dir, 'agent-session.json'))).rejects.toThrow();
});

test('an unresponsive gateway has a bounded RPC deadline and can still be cleanly disposed', async () => {
  const f = await fixture();
  await f.agent.query({ command: 'connect' }, signal());
  f.hang();
  await expect(
    f.agent.query({ command: 'devices.list' }, signal()),
  ).rejects.toThrow('只读查询未完成');
  await f.agent.close();
  await expect(stat(f.socket())).rejects.toThrow();
});

const testGraph = z.object({
  id: z.string(),
  cfg: z.object({
    id: z.string(),
    userData: z.looseObject({ name: z.string() }),
    enable: z.boolean(),
    uiType: z.string(),
  }),
  nodes: z.array(z.looseObject({ id: z.string() })),
});
const sensorRule = {
  command: 'rules.create',
  name: 'Delay',
  id: '123',
  nodes: [
    {
      id: 'sensor',
      type: 'deviceInput',
      cfg: { name: 'Trigger' },
      props: {
        did: 'sensor1',
        siid: 2,
        piid: 1,
        dtype: 'boolean',
        operator: '=',
        v1: false,
      },
      outputs: { output: ['wait.input'] },
    },
    {
      id: 'wait',
      type: 'statusLast',
      cfg: { name: '5 min', unit: 'min', value: 5 },
      inputs: { input: null },
      props: { timeout: 300000 },
      outputs: { output: ['off.trigger'] },
    },
    {
      id: 'off',
      type: 'deviceOutput',
      cfg: { name: 'Lamp' },
      inputs: { trigger: null },
      props: { did: 'light1', siid: 2, piid: 1, value: false },
    },
  ],
};
async function authoring() {
  const rules = new Map<string, z.output<typeof testGraph>>();
  const vars = new Map<
    string,
    { type: string; value: number | string; userData: { name: string } }
  >();
  const mutations: string[] = [];
  let locals = false;
  let ignoreWrite = false;
  const device = {
    specV2Access: true,
    specV3Access: false,
    online: true,
    pushAvailable: true,
    name: 'Test',
    model: 'sensor.test',
    modelName: 'Test',
    urn: 'urn:miot-spec-v2:device:test',
    roomId: 'test',
    roomName: 'Room',
    icon: '',
  };
  const f = await fixture((method, params) => {
    const key = z.object({ id: z.string() });
    const target = () => key.parse(params).id;
    switch (method) {
      case '/api/getGraphList':
        return [...rules.values()].map((g) => g.cfg);
      case '/api/getGraph':
        return rules.get(target());
      case '/api/getDevList':
        return { devList: { sensor1: device, light1: device } };
      case '/api/getVarList':
        return params.scope === 'global'
          ? Object.fromEntries(vars)
          : locals && params.scope === 'R123'
            ? {
                count: {
                  type: 'number',
                  value: 1,
                  userData: { name: 'local' },
                },
              }
            : {};
      case '/api/getVarScopeList':
        return { scopes: locals ? ['global', 'R123'] : ['global'] };
    }
    mutations.push(method);
    if (ignoreWrite) return {};
    switch (method) {
      case '/api/setGraph':
        rules.set(target(), testGraph.parse(params));
        break;
      case '/api/changeGraphConfig':
        rules.get(target())!.cfg.enable = z.boolean().parse(params.enable);
        break;
      case '/api/deleteGraph':
        rules.delete(target());
        break;
      case '/api/createVar':
        vars.set(
          target(),
          z
            .object({
              type: z.string(),
              value: z.union([z.number(), z.string()]),
              userData: z.object({ name: z.string() }),
            })
            .parse(params),
        );
        break;
      case '/api/setVarValue':
        vars.get(target())!.value = z
          .union([z.number(), z.string()])
          .parse(params.value);
        break;
      case '/api/setVarConfig':
        vars.get(target())!.userData = z
          .object({ name: z.string() })
          .parse(params.userData);
        break;
      case '/api/deleteVar':
        if (!params.all) vars.delete(target());
        else if (params.scope === 'R123') locals = false;
        break;
      default:
        throw new Error('Unknown write');
    }
    return {};
  });
  const tool = createAutomationTool(f.agent, signal());
  const call = async (input: unknown, session = 'main') =>
    JSON.parse(
      await tool.execute(input, {
        signal: signal(),
        agent: { session: { id: session } },
      }),
    );
  const preview = async (input: unknown) =>
    z
      .object({
        result: z.object({ planId: z.uuid(), missing: z.array(z.string()) }),
      })
      .parse(await call(input)).result;
  const commit = (planId: string, session?: string) =>
    call({ command: 'apply', planId }, session);
  const apply = async (input: unknown) => commit((await preview(input)).planId);
  return {
    ...f,
    preview,
    commit,
    apply,
    rules,
    vars,
    mutations,
    local: () => {
      locals = true;
    },
    ignore: () => {
      ignoreWrite = true;
    },
  };
}

test('plans are read-only, session-bound, one-use, and enforce distinct write permissions', async () => {
  const f = await authoring();
  const proposal = await f.preview(sensorRule);
  expect(proposal.missing).toEqual(['agentEditRules']);
  await expect(f.commit(proposal.planId)).rejects.toThrow('权限');
  expect(f.mutations).toEqual([]);
  await f.store.update({ agentEditRules: true });
  const { planId } = await f.preview(sensorRule);
  await expect(f.commit(planId, 'other')).rejects.toThrow();
  const saved = await f.commit(planId);
  expect(saved.readOnly).toBe(false);
  expect(saved.result.readbackConfirmed).toBe(true);
  expect((await stat(saved.result.backup)).mode & 0o777).toBe(0o600);
  expect(f.rules.get('123')?.cfg.enable).toBe(false);
  expect(f.mutations).toEqual(['/api/setGraph']);
  await expect(f.commit(planId)).rejects.toThrow();
  await expect(f.preview(sensorRule)).rejects.toThrow();
  await expect(f.apply({ command: 'rules.enable', id: '123' })).rejects.toThrow(
    '权限',
  );
  await f.store.update({ agentToggleRules: true });
  await f.apply({ command: 'rules.enable', id: '123' });
  expect(f.rules.get('123')?.cfg.enable).toBe(true);
  const edit = { ...sensorRule, command: 'rules.update', name: 'New' };
  await f.store.update({ agentToggleRules: false });
  await expect(f.apply(edit)).rejects.toThrow('权限');
  await f.store.update({ agentToggleRules: true });
  const stale = await f.preview(edit);
  f.rules.get('123')!.cfg.userData.name = 'Changed elsewhere';
  await expect(f.commit(stale.planId)).rejects.toThrow('改变');
  await f.apply(edit);
  expect(f.rules.get('123')?.cfg).toMatchObject({
    enable: true,
    userData: { name: 'New' },
  });
  await f.apply({ command: 'rules.disable', id: '123' });
  expect(f.rules.get('123')?.cfg.enable).toBe(false);
  await expect(f.apply({ command: 'rules.delete', id: '123' })).rejects.toThrow(
    '权限',
  );
  await f.store.update({ agentDeleteRules: true });
  await f.apply({ command: 'rules.delete', id: '123' });
  expect(f.rules.size).toBe(0);
  expect(f.mutations).not.toContain('/api/deleteVar');
});
test('variable writes round-trip and cannot delete a referenced variable', async () => {
  const f = await authoring();
  const target = { id: 'wakes', scope: 'global' };
  const create = {
    ...target,
    command: 'variables.create',
    name: 'Count',
    value: 0,
  };
  await expect(f.apply(create)).rejects.toThrow('权限');
  await f.store.update({ agentVariables: true, agentEditRules: true });
  await f.apply(create);
  await f.apply({ ...target, command: 'variables.set', value: 3 });
  await f.apply({ ...target, command: 'variables.rename', name: 'New' });
  expect(f.vars.get('wakes')).toMatchObject({
    value: 3,
    userData: { name: 'New' },
  });
  const remove = { ...target, command: 'variables.delete' };
  const pending = await f.preview(remove);
  await f.agent.invalidate();
  await expect(f.commit(pending.planId)).rejects.toThrow();
  await f.apply(remove);
  expect(f.vars.size).toBe(0);
  const withVar = {
    ...sensorRule,
    nodes: [
      {
        id: 'start',
        type: 'onLoad',
        cfg: { name: 'Start' },
        outputs: { output: ['count.input'] },
      },
      {
        id: 'count',
        type: 'varSetNumber',
        cfg: { name: 'Count' },
        inputs: { input: null },
        props: { ...target, elements: [{ type: 'const', value: '1' }] },
      },
    ],
  };
  await expect(f.preview(withVar)).rejects.toThrow();
  await f.apply(create);
  await f.apply(withVar);
  await expect(f.preview(remove)).rejects.toThrow('引用');
});
test('invalid graphs fail before mutation and unconfirmed writes never retry', async () => {
  const f = await authoring();
  await f.store.update({ agentEditRules: true });
  for (const patch of [
    { props: { ...sensorRule.nodes[2].props, did: 'missing' } },
    { props: { ...sensorRule.nodes[2].props, piid: 2 } },
    { outputs: { output: ['missing.input'] } },
    { type: 'unknown' },
  ]) {
    const nodes = sensorRule.nodes.map((n, i) =>
      i === 2 ? { ...n, ...patch } : n,
    );
    await expect(f.preview({ ...sensorRule, nodes })).rejects.toThrow();
  }
  expect(f.mutations).toEqual([]);
  f.ignore();
  await expect(f.apply(sensorRule)).rejects.toThrow('未确认');
  expect(f.mutations).toEqual(['/api/setGraph']);
});

test('the delete preview accounts for dependent local variables and the private backup includes them', async () => {
  const f = await authoring();
  await f.store.update({ agentEditRules: true, agentDeleteRules: true });
  await f.apply(sensorRule);
  f.local();
  const remove = { command: 'rules.delete', id: '123' };
  await expect(f.apply(remove)).rejects.toThrow('权限');
  expect(f.rules.has('123')).toBe(true);
  await f.store.update({ agentVariables: true });
  const saved = await f.apply(remove);
  const backup = decodeLocalBackup(await readFile(saved.result.backup));
  expect(backup.variables.R123.count.value).toBe(1);
  expect(f.rules.size).toBe(0);
  expect(f.mutations).toContain('/api/deleteVar');
});

test('expired plans, revoked grants, changed hubs and backup failures prevent mutations', async () => {
  const f = await authoring();
  await f.store.update({ agentEditRules: true });
  await f.store.update({ autoLogin: true });
  expect((await new Store(f.store.directory).settings()).agentEditRules).toBe(
    true,
  );
  const expired = await f.preview(sensorRule);
  try {
    setSystemTime(Date.now() + 610000);
    await expect(f.commit(expired.planId)).rejects.toThrow('失效');
  } finally {
    setSystemTime();
  }
  const revoked = await f.preview(sensorRule);
  await f.store.update({ agentEditRules: false });
  await expect(f.commit(revoked.planId)).rejects.toThrow('权限');
  await f.store.update({ agentEditRules: true });
  await writeFile(join(f.store.directory, 'automation-backups'), 'occupied');
  await expect(f.apply(sensorRule)).rejects.toThrow();
  expect(f.mutations).toEqual([]);
  await f.store.update({ gatewayDid: '198' });
  expect((await f.agent.status()).readOnly).toBe(true);
});
