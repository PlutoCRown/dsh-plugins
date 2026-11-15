import { afterEach, expect, test } from 'bun:test';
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
import { createTool } from '../src/tools.js';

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
async function fixture() {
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
      rpcTimeoutMs: 300,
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
            const result = (() => {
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
                  throw new Error('Unexpected fixture RPC: ' + request.method);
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
