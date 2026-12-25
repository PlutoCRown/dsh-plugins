import { expect, test } from 'bun:test';
import { z } from 'zod';
import { createRequest } from '../src/client-request.js';

const target = z.object({ targetSession: z.string() });
const missing = () => new Response('not found', { status: 404 });
function fixture(reply: () => Response, delays = [0, 0]) {
  const lifetime = new AbortController();
  const methods: (string | undefined)[] = [];
  const request = createRequest(
    'http://localhost/',
    lifetime.signal,
    (key) => key,
    async (_, init) => {
      methods.push(init.method);
      return reply();
    },
    delays,
  );
  return { request, methods, lifetime };
}

test('transient DSH fallback recovers on reads and returns validated selection', async () => {
  let attempt = 0;
  const { request, methods } = fixture(() =>
    ++attempt === 1
      ? missing()
      : Response.json({ targetSession: 'voice', extra: 1 }),
  );
  expect(await request('target', target)).toEqual({ targetSession: 'voice' });
  expect(methods).toEqual(['GET', 'GET']);
});

test('a write is never retried, even when the fallback is plain text', async () => {
  const { request, methods } = fixture(missing);
  await expect(
    request('target', target, { sessionId: 'voice' }),
  ).rejects.toThrow('404');
  expect(methods).toEqual(['POST']);
});

test('reads stop retrying after the configured budget', async () => {
  const { request, methods } = fixture(missing);
  await expect(request('target', target)).rejects.toThrow('404');
  expect(methods).toHaveLength(3);
});

test('structured failures survive, malformed success responses are rejected', async () => {
  for (const [response, reason] of [
    [Response.json({ error: 'denied' }, { status: 403 }), 'denied'],
    [new Response('<html>login</html>'), 'apiInvalid'],
    [
      new Response('not found', {
        headers: { 'Content-Type': 'application/json' },
      }),
      'apiInvalid',
    ],
    [Response.json({ targetSession: 123 }), 'apiInvalid'],
  ] as const) {
    const { request, methods } = fixture(() => response);
    await expect(request('target', target)).rejects.toThrow(reason);
    expect(methods).toHaveLength(1);
  }
});

test('closing the view or unloading the plugin cancels delayed reads', async () => {
  for (const scope of ['panel', 'plugin']) {
    const { request, methods, lifetime } = fixture(missing, [1000]);
    const panel = new AbortController();
    const pending = request('target', target, undefined, panel.signal);
    await Bun.sleep(5);
    const reason = new Error('closed');
    (scope === 'panel' ? panel : lifetime).abort(reason);
    await expect(pending).rejects.toBe(reason);
    expect(methods).toHaveLength(1);
  }
});
