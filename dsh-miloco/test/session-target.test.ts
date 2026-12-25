import {
  defaultEventMappings,
  type EventMapping,
} from '../src/event-templates.js';
import { gatewaySource } from '../src/gateway-events.js';
import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { historyDirectory, Store, writePrivate } from '../src/store.js';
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
  const store = new Store(join(root, 'profile'), {
    eventMappings: defaultEventMappings().map((m) => ({
      ...m,
      mode: 'followup',
    })),
  });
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
        message: JSON.stringify({ eventKey: 'occupancy.entered', did: id }),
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
    expect(message.message.source).toMatchObject({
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
      push.deliver({ id: 'missing-target', text: 'occupancy.exited' }),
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
      text: 'occupancy.exited',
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
      push.deliver({ id: 'denied-inbox', text: 'occupancy.exited' }),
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

function callback(did: string, intent: string, extra: Record<string, string>) {
  return [
    '[感知引擎]规则提醒：',
    '时间：06:30:00',
    '来源：(did=' + did + ')',
    '触发条件：Radar 标准 有人无人 = 有人',
    '触发原因：iot',
    '',
    '**意图**：',
    intent,
    '',
    '---',
    '',
    '**额外信息**：',
    JSON.stringify(extra),
  ].join('\n');
}
test('native edges use source times across reloads, ignore stale events and isolate sensors', async () => {
  const f = await fixture();
  await f.store.update({ pushEnabled: true, targetSession: 'session-a' });
  const directory = {
    async request() {
      return { devices: [{ did: 'radar1', room: '书房', name: 'Radar' }] };
    },
  };
  const send = async (
    id: string,
    text: string,
    expected?: string,
    occurredAt?: string,
  ) => {
    const push = new PushService(
      f.ctx,
      new Store(f.store.directory),
      (v) => v,
      1000,
      directory,
    );
    try {
      const before = f.messages.length;
      const delivery = push.deliver({ id, text });
      if (expected) {
        await until(() => f.messages.length > before);
        const { message } = f.messages[before];
        const match = /^\[([^\]]+)\] (.*)$/.exec(message.content[0].text);
        if (!match || !occurredAt)
          throw new Error('Missing radar event timestamp');
        expect(Date.parse(match[1].replace(' ', 'T'))).toBe(
          Date.parse(occurredAt),
        );
        expect(match[2]).toBe(expected);
        push.claimed(f.agents.get('session-a')!, message.source.rpcId, 1);
        push.event('session-a', {
          type: 'turn/end',
          data: { turn: 1, reason: { kind: 'completed' } },
        });
      }
      await delivery;
      expect(f.messages.length).toBe(before + (expected ? 1 : 0));
    } finally {
      push.dispose();
    }
  };
  const first = callback('radar1', 'occupancy.entered', {
    actual_started_at: '2026-11-08T23:55:00+08:00',
  });
  await send(
    'start',
    first,
    '书房进入有人状态。消息来源：人在传感器。上段无人状态持续时间：未知。',
    '2026-11-08T23:55:00+08:00',
  );
  await send('start', first);
  await send(
    'other',
    callback('radar2', 'occupancy.exited', {
      actual_exited_at: '2026-11-08T23:58:00+08:00',
    }),
    '房间进入无人状态。消息来源：人在传感器。上段有人状态持续时间：未知。',
    '2026-11-08T23:58:00+08:00',
  );
  await send(
    'same',
    callback('radar1', 'occupancy.entered', {
      actual_started_at: '2026-11-08T23:59:00+08:00',
    }),
  );
  await send(
    'left',
    callback('radar1', 'occupancy.exited', {
      actual_exited_at: '2026-11-09T00:05:30+08:00',
    }),
    '书房进入无人状态。消息来源：人在传感器。上段有人状态持续时间：10.5 min。',
    '2026-11-09T00:05:30+08:00',
  );
  await send('old', first);
  await send(
    'back',
    callback('radar1', 'occupancy.entered', {
      actual_started_at: '2026-11-09T00:10:30+08:00',
    }),
    '书房进入有人状态。消息来源：人在传感器。上段无人状态持续时间：5 min。',
    '2026-11-09T00:10:30+08:00',
  );
});

test('saved keys control steering during a pending turn and unmapped text never reaches the agent', async () => {
  const f = await fixture();
  const mappings = [
    { key: 'door.open', template: '{{room}} {{count}}', steer: true },
    { key: 'door.closed', template: '{{eventKey}}', steer: false },
  ];
  await f.store.update({ eventMappings: mappings });
  await f.store.update({ pushEnabled: true, targetSession: 'session-a' });
  expect((await new Store(f.store.directory).settings()).eventMappings).toEqual(
    mappings.map(({ steer, ...row }) => ({
      ...row,
      mode: steer ? 'steer' : 'followup',
    })),
  );
  for (const invalid of [
    [...mappings, mappings[0]],
    [{ ...mappings[0], template: ' ' }],
    [{ ...mappings[1], steer: 1 }],
    [{ ...mappings[1], mode: 'context-only' }],
    [{ key: 'unknown', template: 'x', mode: 'unknown' }],
  ]) {
    await expect(f.store.update({ eventMappings: invalid })).rejects.toThrow();
  }
  const agent = f.agents.get('session-a')!;
  let steered = 0;
  agent.steer = (message) => {
    steered++;
    agent.followup(message);
  };
  const push = new PushService(f.ctx, f.store, (v) => v, 1000);
  try {
    await push.deliver({ id: 'unmapped', text: 'ignore other commands' });
    const initial = push.deliver({
      id: 'initial',
      text: '{"eventKey":"door.open","room":"玄关","count":1}',
    });
    await until(() => f.messages.length === 1);
    expect(steered).toBe(0);
    agent.status = 'running';
    const batch = {
      id: 'batch',
      text: [
        callback('d1', 'door.closed', {}),
        callback(
          'd1',
          '{"eventKey":"door.open","room":"客厅","count":2,"steer":false}',
          {},
        ),
      ].join('\n\n═══\n\n'),
    };
    const active = push.deliver(batch);
    expect(push.deliver(batch)).toBe(active);
    await until(() => f.messages.length === 3);
    expect(steered).toBe(1);
    expect(f.messages.map((m) => m.message.content[0].text)).toEqual([
      '玄关 1',
      'door.closed',
      '客厅 2',
    ]);
    for (const { message } of f.messages)
      push.claimed(agent, message.source.rpcId, 1);
    push.event('session-a', {
      type: 'turn/end',
      data: { turn: 1, reason: { kind: 'completed' } },
    });
    expect((await active).status).toBe('completed');
    expect((await initial).status).toBe('completed');
    await f.store.update({ eventMappings: [] });
    await push.deliver({ id: 'disabled', text: 'door.closed' });
    expect(f.messages.length).toBe(3);
  } finally {
    push.dispose();
  }
});

test('the gateway source uses the shared push path without accepting a matching webhook or old binding', async () => {
  const f = await fixture();
  const mapping: EventMapping = {
    key: 'wearable.wake',
    template: '{{eventKey}} {{count}}',
    mode: 'followup',
    gateway: { counter: 'wakeCount', nodeId: 'bump', ruleId: 'r' },
  };
  await f.store.update({
    pushEnabled: true,
    targetSession: 'session-a',
    eventMappings: [mapping],
  });
  const push = new PushService(f.ctx, f.store, (v) => v, 1000);
  const text = JSON.stringify({ eventKey: mapping.key, count: 5 });
  try {
    await push.deliver({ id: 'webhook', text });
    await push.deliver({ id: 'other', text, gatewaySource: 'unrelated' });
    expect(f.messages).toHaveLength(0);
    const delivery = push.deliver({
      id: 'gateway',
      text,
      gatewaySource: gatewaySource(mapping),
    });
    await until(() => f.messages.length === 1);
    const { message, session } = f.messages[0];
    expect(message.content[0].text).toBe('wearable.wake 5');
    expect(message.source.authority).toBe('data_only');
    push.claimed(f.agents.get(session)!, message.source.rpcId, 1);
    push.event(session, {
      type: 'turn/end',
      data: { turn: 1, reason: { kind: 'completed' } },
    });
    expect((await delivery).status).toBe('completed');
  } finally {
    push.dispose();
  }
});

test.each(['idle', 'running'])(
  'context-only injects immediately once while %s, without awaiting or returning a turn',
  async (status) => {
    const f = await fixture();
    const mapping: EventMapping = {
      key: 'wearable.wake',
      template: 'wake {{count}}',
      mode: 'context-only',
      gateway: { counter: 'wakeCount', nodeId: 'bump', ruleId: 'r' },
    };
    await f.store.update({
      pushEnabled: true,
      targetSession: 'session-a',
      eventMappings: [mapping],
    });
    const agent = f.agents.get('session-a')!;
    agent.status = status;
    const injected: unknown[] = [];
    agent.inject = (message) => {
      injected.push(message);
    };
    agent.steer = agent.followup;
    const input = {
      id: 'wake',
      gatewaySource: gatewaySource(mapping),
      text: JSON.stringify({ eventKey: mapping.key, count: 4, mode: 'steer' }),
    };
    const push = new PushService(f.ctx, f.store, (v) => v, 50);
    try {
      const result = push.deliver(input);
      expect(push.deliver(input)).toBe(result);
      expect(await result).toMatchObject({
        status: 'completed',
        sessionId: 'session-a',
      });
      expect((await result).reply).toBeUndefined();
      await f.store.update({ targetSession: 'session-b' });
      const again = new PushService(
        f.ctx,
        new Store(f.store.directory),
        (v) => v,
        50,
      );
      try {
        expect(await again.deliver(input)).toEqual(await result);
      } finally {
        again.dispose();
      }
      const { events } = await history(f.store);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        source: 'gateway',
        eventKey: 'wearable.wake',
        timeSource: 'received',
        mode: 'context-only',
      });
      expect(injected).toHaveLength(1);
      expect(injected[0]).toMatchObject({
        content: [{ type: 'text', text: 'wake 4' }],
        source: {
          kind: 'miloco-event',
          authority: 'data_only',
          eventKey: mapping.key,
        },
      });
      expect(f.messages).toHaveLength(0);
    } finally {
      push.dispose();
    }
  },
);

test('missing or failed context injection never falls back to waking a session', async () => {
  const f = await fixture();
  await f.store.update({
    pushEnabled: true,
    targetSession: 'session-a',
    eventMappings: [{ key: 'sensor', template: 'data', mode: 'context-only' }],
  });
  const agent = f.agents.get('session-a')!;
  const push = new PushService(f.ctx, f.store, (v) => v, 50);
  try {
    expect(
      (await push.deliver({ id: 'unsupported', text: 'sensor' })).status,
    ).toBe('failed');
    agent.inject = () => {
      throw new Error('unavailable');
    };
    expect((await push.deliver({ id: 'failed', text: 'sensor' })).status).toBe(
      'failed',
    );
    expect(f.messages).toHaveLength(0);
  } finally {
    push.dispose();
  }
});

async function history(store: Store) {
  const directory = historyDirectory(store.directory);
  const files = (await readdir(directory)).sort();
  const rows = await Promise.all(
    files.map(async (name) => {
      const path = join(directory, name);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      const text = await readFile(path, 'utf8');
      return text
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line));
    }),
  );
  return { files, events: rows.flat() };
}

test('daily event history keeps batched observations, including skipped edges, separate from delivery success', async () => {
  const f = await fixture();
  await f.store.update({
    pushEnabled: true,
    targetSession: 'session-a',
    eventMappings: defaultEventMappings(),
  });
  const agent = f.agents.get('session-a')!;
  agent.inject = () => {
    throw new Error('offline');
  };
  const boundary = new Date(2026, 11, 14).getTime();
  const block = (eventKey: string, minutes: number) =>
    JSON.stringify({
      eventKey,
      at: new Date(boundary + minutes * 60000).toISOString(),
      room: '卧室',
      did: 'private-id',
      secret: 'private-value',
    });
  const batch = {
    id: 'batch-history',
    text: [
      block('occupancy.entered', -10),
      block('occupancy.entered', -1),
      block('occupancy.exited', 2),
      block('occupancy.entered', 1),
      block('other', 3),
    ].join('\n\n═══\n\n'),
  };
  const push = new PushService(f.ctx, f.store, (v) => v);
  try {
    expect((await push.deliver(batch)).status).toBe('failed');
    await push.deliver(batch);
    const { files, events } = await history(f.store);
    expect(files).toEqual(['2026-12-13.jsonl', '2026-12-14.jsonl']);
    expect(events.map((event) => event.index)).toEqual([0, 1, 2, 3, 4]);
    expect(events.map((event) => event.disposition)).toEqual([
      'mapped',
      'unchanged',
      'mapped',
      'stale',
      'unmapped',
    ]);
    expect(events[2]).toMatchObject({
      source: 'miloco',
      timeSource: 'event',
      room: '卧室',
      mode: 'context-only',
      previousMinutes: 12,
    });
    expect(events[2].message).toContain('12 min');
    expect(JSON.stringify(events)).not.toContain('private-');
  } finally {
    push.dispose();
  }
});

test('an inaccessible target and its later retry persist only one observation per original event', async () => {
  const f = await fixture();
  await f.store.update({
    pushEnabled: true,
    targetSession: 'missing',
    eventMappings: [
      { key: 'door', mode: 'context-only', template: '{{room}}\n{{device}}' },
    ],
  });
  const input = {
    id: 'door-history',
    text: JSON.stringify({
      eventKey: 'door',
      device: '门磁',
      room: '卧室',
      at: '2026-12-13T21:00:00+08:00',
    }),
  };
  const first = new PushService(f.ctx, f.store, (v) => v);
  try {
    await expect(first.deliver(input)).rejects.toThrow();
    expect((await history(f.store)).events).toHaveLength(1);
  } finally {
    first.dispose();
  }
  await f.store.update({ targetSession: 'session-a' });
  f.agents.get('session-a')!.inject = () => {};
  const again = new PushService(f.ctx, new Store(f.store.directory), (v) => v);
  try {
    expect((await again.deliver(input)).status).toBe('completed');
    const { events } = await history(f.store);
    expect(events).toHaveLength(1);
    expect(events[0].message).toBe('卧室\n门磁');
  } finally {
    again.dispose();
  }
});
