/** Offline transport verification in the production Node runtime. */
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { Store } from '../src/store.js';
import { GatewayProxy } from '../src/proxy.js';
const directory = await mkdtemp(join(tmpdir(), 'gateway-node-'));
const gateway = createServer(),
  ws = new WebSocketServer({ server: gateway });
let proxy: GatewayProxy | undefined;
try {
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const store = new Store(directory);
  await store.update({
    gatewayUrl: `http://127.0.0.1:${(gateway.address() as { port: number }).port}/`,
  });
  ws.on('connection', (client) =>
    client.on('message', (data, binary) => client.send(data, { binary })),
  );
  proxy = new GatewayProxy(
    store,
    {
      async passcode() {
        throw new Error('Must not request a passcode');
      },
    },
    '127.0.0.1',
  );
  const view = await proxy.session('http://127.0.0.1:3081'),
    base = new URL(view.url).origin;
  const activation = await fetch(base + '/activate', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + view.token, Origin: base },
  });
  const cookie = activation.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  assert.equal(activation.status, 200);
  const socket = new WebSocket(
    base.replace('http:', 'ws:') + '/centrallinkws/',
    {
      headers: { Cookie: cookie, Origin: base },
    },
  );
  await once(socket, 'open');
  const received = once(socket, 'message');
  socket.send(Buffer.from([5, 1, 2, 3, 4]));
  const [data, binary] = await received;
  assert.deepEqual(Buffer.from(data), Buffer.from([5, 1, 2, 3, 4]));
  assert.equal(binary, true);
  const closed = once(socket, 'close');
  await proxy.close();
  proxy = undefined;
  await closed;
  const open = await new Promise<boolean>((resolve) => {
    const probe = createConnection({
      host: '127.0.0.1',
      port: Number(new URL(base).port),
    });
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => resolve(false));
  });
  assert.equal(open, false);
  console.log('Node WebSocket lifecycle verified');
} finally {
  await proxy?.close();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  await new Promise<void>((resolve) => {
    gateway.closeAllConnections();
    gateway.close(() => resolve());
  });
  await rm(directory, { recursive: true, force: true });
}
