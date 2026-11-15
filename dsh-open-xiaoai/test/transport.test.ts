import { afterEach, expect, test } from 'bun:test';
import { createServer } from 'node:net';
import { WebSocket } from 'ws';
import { Transport } from '../src/transport.js';
import { defaults } from '../src/store.js';
import { COMMANDS } from '../src/protocol.js';

const cleanup: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Mock speaker did not progress');
}
async function fixture() {
  const events: unknown[] = [];
  const transport = new Transport(async (event, connection) => {
    await connection.interrupt();
    events.push(event);
  }, 100);
  cleanup.push(() => transport.stop());
  const settings = {
    ...defaults(),
    enabled: true,
    bindHost: '127.0.0.1',
    advertiseHost: '127.0.0.1',
    peerAddress: '127.0.0.1',
    port: await freePort(),
  };
  await transport.configure(settings);
  const url = transport.connectionUrl(settings);
  const calls: string[] = [];
  async function speaker(reply = true) {
    const ws = new WebSocket(url);
    cleanup.push(() => ws.terminate());
    ws.on('message', (raw) => {
      const request = JSON.parse(raw.toString()).Request;
      calls.push(
        request.command === 'run_shell' ? request.payload : request.command,
      );
      if (!reply) return;
      const data =
        request.command === 'get_version'
          ? 'mock-client'
          : {
              exit_code: 0,
              stdout:
                request.payload === COMMANDS.refresh
                  ? 'model=LX06\nrom=fixture\nmic=on\n'
                  : '',
            };
      ws.send(JSON.stringify({ Response: { id: request.id, code: 0, data } }));
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    if (reply) await until(() => transport.status.ready);
    return ws;
  }
  return { transport, settings, url, speaker, events, calls };
}
test('speaker authentication rejects a wrong token and browser Origin; final text uses only fixed RPC commands', async () => {
  const f = await fixture();
  for (const options of [
    { url: f.url.replace(f.settings.token, 'wrong-token') },
    { url: f.url, origin: 'https://untrusted.test' },
  ]) {
    const ws = new WebSocket(
      options.url,
      options.origin ? { origin: options.origin } : {},
    );
    await new Promise<void>((resolve) => {
      ws.once('error', () => resolve());
    });
  }
  const ws = await f.speaker();
  expect(f.transport.status).toMatchObject({
    connected: true,
    ready: true,
    model: 'LX06',
    mic: 'on',
    clientVersion: 'mock-client',
  });
  for (const payload of [
    Buffer.from([0, 1, 2]),
    'not JSON',
    JSON.stringify({
      Event: { event: 'instruction', data: { NewLine: '{malformed' } },
    }),
  ])
    ws.send(payload);
  ws.send(
    JSON.stringify({
      Event: {
        event: 'instruction',
        data: {
          NewLine: JSON.stringify({
            header: {
              namespace: 'SpeechRecognizer',
              name: 'RecognizeResult',
              dialog_id: 'dialog',
            },
            payload: { is_final: true, results: [{ text: 'fixture voice' }] },
          }),
        },
      },
    }),
  );
  await until(() => f.events.length === 1);
  expect(f.calls).toContain(COMMANDS.abort_native);
  await expect(f.transport.action('run_shell')).rejects.toThrow();
  await f.transport.action('mic_off');
  expect(f.transport.status.mic).toBe('off');
});

test('disconnect cancels pending device RPC and a new connection cannot satisfy an old request; stopping releases the port', async () => {
  const f = await fixture(),
    first = await f.speaker();
  first.removeAllListeners('message');
  const action = f.transport.action('refresh');
  first.terminate();
  await expect(action).rejects.toThrow();
  await until(() => !f.transport.status.connected);
  await f.speaker();
  expect(f.transport.status.ready).toBe(true);
  await f.transport.stop();
  expect(f.transport.status.listening).toBe(false);
  const replacement = createServer();
  await new Promise<void>((resolve, reject) => {
    replacement.once('error', reject);
    replacement.listen(f.settings.port, '127.0.0.1', resolve);
  });
  await new Promise<void>((resolve) => replacement.close(() => resolve()));
});

test('a timeout leaves no ready peer or accepted text and a conflicting port fails visibly', async () => {
  const f = await fixture();
  await f.speaker(false);
  await until(() => !f.transport.status.connected);
  expect(f.transport.status.ready).toBe(false);
  expect(f.events).toEqual([]);
  expect(f.transport.status.error).not.toBe('');
  const other = new Transport(async () => {});
  cleanup.push(() => other.stop());
  await expect(other.configure(f.settings)).rejects.toThrow();
  expect(other.status.listening).toBe(false);
  expect(other.status.error).not.toBe('');
});
