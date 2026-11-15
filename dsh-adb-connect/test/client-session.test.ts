import { afterEach, expect, test } from 'bun:test';
import { PairingSession, type PairingStatus } from '../src/client-session.js';

type Request = { action: string; body?: Record<string, unknown>; init?: RequestInit };
const sessions: PairingSession[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.close();
});
const status = (id = 'owned'): PairingStatus => ({
  adb_available: true,
  adb_path: '/mock/adb',
  picker_available: true,
  session: { id, state: 'waiting', expires_at: 120_000 },
  connection: null,
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture() {
  const calls: Request[] = [],
    timers = new Map<number, () => void>();
  let sequence = 0,
    handler = async (_request: Request): Promise<Response> => Response.json(status());
  const env = {
    async fetch(input: string, init?: RequestInit) {
      const request = {
        action: new URL(input, 'http://mock/').pathname.split('/').at(-1)!,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        init,
      };
      calls.push(request);
      return init?.keepalive ? Response.json({}) : handler(request);
    },
    setTimeout(callback: () => void) {
      const id = ++sequence;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
    now: () => 0,
    AbortController,
    URLSearchParams,
  };
  const session = new PairingSession('chat-original', env);
  sessions.push(session);
  return {
    session,
    calls,
    timers,
    handle(value: typeof handler) {
      handler = value;
    },
  };
}

test('closing aborts requests, releases polling and cancels only the QR owned by that dialog', async () => {
  const f = fixture();
  await f.session.action('start');
  await flush();
  f.handle(async () => Response.json(status('observed-newer')));
  await f.session.refresh();
  expect(f.session.snapshot.status?.session?.id).toBe('observed-newer');
  expect(f.timers.size).toBe(1);
  f.session.close();
  f.session.close();
  const cancellations = f.calls.filter((call) => call.action === 'cancel');
  expect(cancellations.map((call) => call.body)).toEqual([
    { session_id: 'chat-original', id: 'owned' },
  ]);
  expect(cancellations[0]!.init?.keepalive).toBe(true);
  expect(f.calls.find((call) => call.action === 'start')!.init?.signal?.aborted).toBe(true);
  expect(f.timers.size).toBe(0);
});

test('a start result arriving after close is cancelled without updating detached subscribers or polling', async () => {
  const f = fixture(),
    response = deferred<Response>();
  f.handle(() => response.promise);
  let updates = 0;
  f.session.subscribe(() => {
    updates++;
  });
  const pending = f.session.action('start');
  f.session.close();
  const before = updates;
  response.resolve(Response.json(status('late-owned')));
  await pending;
  expect(updates).toBe(before);
  expect(f.calls.filter((call) => call.action === 'cancel').map((call) => call.body)).toEqual([
    { session_id: 'chat-original', id: 'late-owned' },
  ]);
  expect(f.calls.some((call) => call.action === 'status')).toBe(false);
  expect(f.timers.size).toBe(0);
});

for (const outcome of ['status', 'error'] as const)
  test(`a stale polling ${outcome} cannot overwrite a newer action or reschedule polling`, async () => {
    const f = fixture();
    await f.session.action('start');
    await flush();
    const response = deferred<Response>();
    let held = false;
    f.handle(async (request) => {
      if (request.action === 'status' && !held) {
        held = true;
        return response.promise;
      }
      return Response.json(status('new-owned'));
    });
    const oldPoll = f.session.refresh();
    await f.session.action('start');
    await flush();
    if (outcome === 'status') response.resolve(Response.json(status('stale')));
    else response.reject(new Error('stale failure'));
    await oldPoll;
    expect(f.session.snapshot.status?.session?.id).toBe('new-owned');
    expect(f.session.snapshot.error).toBe('');
    expect(f.timers.size).toBe(1);
  });

test('concurrent actions remain single-flight and cannot replace the captured chat session', async () => {
  const f = fixture(),
    response = deferred<Response>();
  f.handle((request) =>
    request.action === 'start' ? response.promise : Promise.resolve(Response.json(status())),
  );
  const first = f.session.action('start', { session_id: 'wrong-chat' });
  await Promise.all([
    f.session.action('start'),
    f.session.action('pick'),
    f.session.action('path', { path: '/another/adb' }),
  ]);
  expect(f.calls.map((call) => call.action)).toEqual(['start']);
  expect(f.calls[0]!.body?.session_id).toBe('chat-original');
  response.resolve(Response.json(status()));
  await first;
  await flush();
  expect(f.session.snapshot.busy).toBe(false);
});

test('failed actions surface errors, release busy state, and a subsequent retry can recover', async () => {
  const f = fixture();
  f.handle(async (request) =>
    request.action === 'start'
      ? Response.json({ error: 'mock service failure' }, { status: 400 })
      : Response.json(status()),
  );
  await f.session.action('start');
  await flush();
  expect(f.session.snapshot.error).toBe('mock service failure');
  expect(f.session.snapshot.busy).toBe(false);
  f.handle(async () => Response.json(status('retry-owned')));
  await f.session.action('start');
  await flush();
  expect(f.session.snapshot.error).toBe('');
  expect(f.session.snapshot.status?.session?.id).toBe('retry-owned');
});
