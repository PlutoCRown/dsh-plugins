import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store, writePrivate } from '../src/store.js';
import { selectTarget } from '../src/session-target.js';
import { PushService } from '../src/push.js';
import {
  configuredWebhook,
  configureWebhook,
  parseWebhook,
} from '../src/webhook.js';
import type { Agent, HostContext } from '../src/types.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'miloco-target-'));
  directories.push(root);
  const store = new Store(join(root, 'profile'));
  const messages: { session: string; message: any }[] = [];
  const agents = new Map<string, Agent>(
    ['session-a', 'session-b'].map((id) => [
      id,
      {
        session: { id },
        followup(message: unknown) {
          messages.push({ session: id, message });
        },
      },
    ]),
  );
  const ctx: Pick<HostContext, 'sessionController'> = {
    sessionController: {
      async resolveAgent(id) {
        return agents.has(id)
          ? { agent: agents.get(id)! }
          : { error: { code: 'not-found' } };
      },
      async create() {
        throw new Error(
          'An explicit target must never fall back to another session',
        );
      },
    },
  };
  return { root, store, ctx, agents, messages };
}
async function until(check: () => boolean) {
  for (let n = 0; n < 100; n++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('Fixture did not progress');
}

test('selecting a main session persists per profile without granting device writes or enabling push', async () => {
  const f = await fixture(),
    before = await f.store.settings();
  expect(await selectTarget(f.ctx, f.store, 'session-a')).toEqual({
    targetSession: 'session-a',
    pushEnabled: false,
  });
  expect(await new Store(f.store.directory).settings()).toEqual({
    ...before,
    targetSession: 'session-a',
  });
  expect(
    (await stat(join(f.store.directory, 'settings.json'))).mode & 0o777,
  ).toBe(0o600);
  const other = new Store(join(f.root, 'other-profile'));
  expect((await other.settings()).targetSession).toBe('');
  expect((await other.settings()).pushToken).not.toBe(before.pushToken);
  for (const id of ['missing', '../escape', 'a'.repeat(101), null]) {
    await expect(selectTarget(f.ctx, f.store, id)).rejects.toThrow();
    expect((await f.store.settings()).targetSession).toBe('session-a');
  }
  await selectTarget(f.ctx, f.store, '');
  expect((await f.store.settings()).targetSession).toBe('');
});

test('a cancelled selection cannot change the saved session', async () => {
  const f = await fixture(),
    abort = new AbortController();
  const ctx = {
    sessionController: {
      ...f.ctx.sessionController,
      async resolveAgent(id: string) {
        abort.abort();
        return f.ctx.sessionController.resolveAgent(id);
      },
    },
  };
  await expect(
    selectTarget(ctx, f.store, 'session-a', abort.signal),
  ).rejects.toThrow();
  expect((await f.store.settings()).targetSession).toBe('');
});

test('new events follow the saved main session, external session keys cannot reroute them, and retries never replay into a new target', async () => {
  const f = await fixture();
  await f.store.update({ pushEnabled: true });
  const push = new PushService(f.ctx, f.store, (value) => value, 1000);
  const send = async (id: string, session: string, turn: number) => {
    const parsed = parseWebhook({
      action: 'agent',
      payload: {
        message: 'fixture observation',
        traceId: id,
        sessionKey: 'foreign-session',
      },
    });
    if (parsed.kind !== 'agent') throw new Error('Unexpected fixture');
    const delivery = push.deliver(parsed.event);
    await until(() => f.messages.length === turn);
    const message = f.messages[turn - 1];
    expect(message.session).toBe(session);
    expect(message.message.source.kind).toBe('miloco-event');
    expect(JSON.parse(message.message.content[0].text)).toMatchObject({
      authority: 'data_only',
      source_session: 'foreign-session',
    });
    push.claimed(f.agents.get(session)!, message.message.source.rpcId, turn);
    push.event(session, {
      type: 'turn/end',
      data: { turn, reason: { kind: 'completed' } },
    });
    expect((await delivery).sessionId).toBe(session);
  };
  try {
    await selectTarget(f.ctx, f.store, 'session-a');
    await send('first', 'session-a', 1);
    await selectTarget(f.ctx, f.store, 'session-b');
    await send('second', 'session-b', 2);
    expect(
      (await push.deliver({ id: 'miloco-first', text: 'retry' })).sessionId,
    ).toBe('session-a');
    expect(f.messages.length).toBe(2);
    f.agents.delete('session-b');
    await expect(
      push.deliver({ id: 'missing-target', text: 'fixture' }),
    ).rejects.toThrow();
    expect(f.messages.length).toBe(2);
  } finally {
    push.dispose();
  }
});

test('the native webhook rejects invalid payloads and uses stable event IDs', () => {
  expect(() =>
    parseWebhook({
      id: 'invalid-event',
      text: 'invalid observation',
      lane: 'iot',
    }),
  ).toThrow();
  const parsed = parseWebhook({
    action: 'agent',
    payload: {
      message: 'fixture',
      traceId: 'trace',
      idempotencyKey: 'stable',
    },
  });
  expect(parsed.kind === 'agent' && parsed.event.id).toBe('miloco-stable');
});

test('the standalone inbox uses the host default preset', async () => {
  const f = await fixture();
  await f.store.update({ pushEnabled: true });
  const creations: unknown[] = [];
  f.ctx.sessionController.create = async (input) => {
    creations.push(input);
    const id = input.sessionId;
    f.agents.set(id, {
      session: { id },
      followup(message) {
        f.messages.push({ session: id, message });
      },
    });
  };
  const push = new PushService(f.ctx, f.store, (value) => value, 1000);
  try {
    const delivery = push.deliver({
      id: 'ordinary-event',
      text: 'fixture',
    });
    await until(() => f.messages.length === 1);
    expect(creations).toEqual([
      { sessionId: 'plutocrown-miloco-inbox', cwd: f.store.directory },
    ]);
    const message = f.messages[0];
    expect(message.session).toBe('plutocrown-miloco-inbox');
    push.claimed(
      f.agents.get(message.session)!,
      message.message.source.rpcId,
      1,
    );
    push.event(message.session, {
      type: 'turn/end',
      data: { turn: 1, reason: { kind: 'completed' } },
    });
    expect((await delivery).status).toBe('completed');
  } finally {
    push.dispose();
  }
});

test('an inaccessible standalone inbox fails without creating a replacement session', async () => {
  const f = await fixture();
  await f.store.update({ pushEnabled: true });
  f.ctx.sessionController.resolveAgent = async () => ({
    error: { code: 'access-denied' },
  });
  const push = new PushService(f.ctx, f.store, (value) => value);
  try {
    await expect(
      push.deliver({ id: 'denied-inbox', text: 'fixture' }),
    ).rejects.toThrow('无法读取推送会话');
    expect(f.messages).toEqual([]);
    expect(await f.store.records()).toEqual({});
  } finally {
    push.dispose();
  }
});

test('invalid settings cannot overwrite saved permissions, delivery target or private push token', async () => {
  const f = await fixture();
  const before = await f.store.update({
    targetSession: 'session-a',
    pushEnabled: true,
  });
  for (const patch of [
    null,
    [],
    'invalid',
    { readOnly: 'false' },
    { home: 123 },
    { pushToken: 'replacement' },
  ]) {
    await expect(f.store.update(patch)).rejects.toThrow();
    expect(await f.store.settings()).toEqual(before);
  }
});

test('malformed native webhook requests cannot be delivered or choose an IM destination', () => {
  const payload = { message: 'fixture event', idempotencyKey: 'stable' };
  for (const value of [
    null,
    [],
    { action: 'agent', payload: [] },
    ...[
      { message: ' ' },
      { timeoutMs: -1 },
      { timeoutMs: Number.MAX_SAFE_INTEGER + 1 },
      { sessionKey: 123 },
      { lane: [] },
      { deliver: true },
      { resolveTarget: { channel: 'im' } },
    ].map((patch) => ({
      action: 'agent',
      payload: { ...payload, ...patch },
    })),
  ]) {
    expect(() => parseWebhook(value)).toThrow();
  }
});

test('the panel reports only the saved webhook for the current data directory and profile', async () => {
  const { root, store } = await fixture();
  const home = join(root, 'home');
  const settings = await store.update({ home, pushEnabled: true });
  expect(await configuredWebhook(settings)).toBeNull();
  const config = join(home, 'config.json');
  await writePrivate(config, {});
  const url = 'http://localhost:3080/plutocrown-miloco/webhook';
  await configureWebhook(store, url);
  expect(await configuredWebhook(await store.settings())).toBe(url);
  const other = new Store(join(root, 'other'), { home });
  expect(await configuredWebhook(await other.settings())).toBeNull();
  for (const change of [
    { platform: 'other' },
    { webhook_url: url + '?secret=hidden' },
  ]) {
    await writePrivate(config, {
      agent: {
        platform: '',
        webhook_url: url,
        auth_bearer: settings.pushToken,
        ...change,
      },
    });
    expect(await configuredWebhook(settings)).toBeNull();
  }
});
