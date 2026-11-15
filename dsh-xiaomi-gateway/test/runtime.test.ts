import { afterEach, expect, spyOn, test } from 'bun:test';
import { mkdtemp, readFile, writeFile, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { createConnection } from 'node:net';
import { Store, stateDirectory, writePrivate } from '../src/store.js';
import { Auth } from '../src/auth.js';
import { GatewayProxy } from '../src/proxy.js';
import { rewriteAsset } from '../src/frame.js';
import { apply, API } from '../src/index.js';
import type { HostContext } from '../src/types.js';

const folders: string[] = [],
  cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  await Promise.all(
    folders.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function temporary() {
  const path = await mkdtemp(join(tmpdir(), 'dsh-gateway-'));
  folders.push(path);
  return path;
}
async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
function nativeClose(server: Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}
async function fixture(autoLogin = false) {
  const store = new Store(await temporary());
  await store.update({ autoLogin });
  let calls = 0,
    htmlCalls = 0;
  const proxy = new GatewayProxy(
    store,
    {
      async passcode() {
        calls++;
        return '012345';
      },
    },
    '127.0.0.1',
    (async (input) => {
      if (String(input).endsWith('.js'))
        return new Response('function route(e){window.location.hash=e}');
      htmlCalls++;
      return new Response(
        '<html><head><script src="//cdn.cnbj1.fds.api.mi-img.com/mijia-tob/prod/ai-config/app.js"></script></head><body></body></html>',
      );
    }) as typeof fetch,
  );
  cleanups.push(() => proxy.close());
  const session = await proxy.session('http://127.0.0.1:3081');
  const base = new URL(session.url).origin;
  const activate = await fetch(base + '/activate', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.token, Origin: base },
  });
  const cookie = activate.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  expect(activate.status).toBe(200);
  return {
    proxy,
    store,
    session,
    base,
    cookie,
    calls: () => calls,
    htmlCalls: () => htmlCalls,
  };
}

test('profile settings persist, concurrent edits serialize, and corrupt files stay untouched', async () => {
  const dir = await temporary();
  const a = new Store(stateDirectory({ dir: join(dir, 'a') })),
    b = new Store(stateDirectory({ dir: join(dir, 'b') }));
  await Promise.all([
    a.update({ autoLogin: true }),
    a.update({ gatewayDid: '123' }),
  ]);
  expect(await new Store(a.directory).settings()).toMatchObject({
    autoLogin: true,
    gatewayDid: '123',
  });
  expect((await b.settings()).autoLogin).toBe(false);
  expect((await stat(join(a.directory, 'settings.json'))).mode & 0o777).toBe(
    0o600,
  );
  for (const gatewayUrl of [
    'file:///etc/passwd',
    'http://user:pass@localhost/',
    'http://localhost/path',
    'http://localhost/?secret=1',
  ])
    await expect(a.update({ gatewayUrl })).rejects.toThrow();
  await writeFile(join(a.directory, 'settings.json'), 'broken');
  await expect(a.settings()).rejects.toThrow();
  expect(await readFile(join(a.directory, 'settings.json'), 'utf8')).toBe(
    'broken',
  );
});

test('manual mode never fetches codes; live settings stop automatic login and revoke old views', async () => {
  const f = await fixture();
  const request = () =>
    fetch(f.base + '/passcode', {
      method: 'POST',
      headers: { Cookie: f.cookie, Origin: f.base, 'X-DSH-Gateway': '1' },
    });
  expect(await (await request()).json()).toEqual({ manual: true });
  expect(f.calls()).toBe(0);
  await f.store.update({ autoLogin: true });
  expect(await (await request()).json()).toEqual({ passcode: '012345' });
  expect(f.calls()).toBe(1);
  await f.store.update({ autoLogin: false });
  expect(await (await request()).json()).toEqual({ manual: true });
  expect(f.calls()).toBe(1);
  f.proxy.invalidate();
  expect((await request()).status).toBe(401);
});

test('isolated gateway proxy requires its own capability, checks origin and never proxies arbitrary paths', async () => {
  const f = await fixture(true);
  expect((await fetch(f.base + '/')).status).toBe(200);
  expect(f.htmlCalls()).toBe(0);
  expect((await fetch(f.base + '/passcode', { method: 'POST' })).status).toBe(
    401,
  );
  expect(
    (
      await fetch(f.base + '/passcode', {
        method: 'POST',
        headers: {
          Cookie: f.cookie,
          Origin: 'http://evil.test',
          'X-DSH-Gateway': '1',
        },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await fetch(f.base + '/activate', {
        method: 'POST',
        headers: { Authorization: 'Bearer invalid', Origin: f.base },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await fetch(f.base + '/asset/not-listed', {
        headers: { Cookie: f.cookie },
      })
    ).status,
  ).toBe(404);
  expect(
    (await fetch(f.base + '/api/settings', { headers: { Cookie: f.cookie } }))
      .status,
  ).toBe(404);
  const html = await (
    await fetch(f.base + '/', { headers: { Cookie: f.cookie } })
  ).text();
  expect(html).toContain('__dshGatewaySetHash');
  expect(html).not.toContain(f.session.token);
  const asset = html.match(/src="(\/asset\/[^"]+)"/)?.[1];
  expect(asset).toBeTruthy();
  const source = await (
    await fetch(f.base + asset, { headers: { Cookie: f.cookie } })
  ).text();
  expect(source).toContain('window.__dshGatewaySetHash(e)');
  expect(f.calls()).toBe(0);
});

test('gateway transport forwards binary frames and closes sockets in the production Node runtime', async () => {
  // Bun 1.4.0's built-in ws upgrade shim differs from Node; verify this transport on its actual host.
  const { mkdir } = await import('node:fs/promises');
  const cache = new URL('../node_modules/.cache/', import.meta.url);
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(join(cache.pathname, 'gateway-ws-'));
  try {
    const built = await Bun.build({
      entrypoints: [new URL('./websocket-node.ts', import.meta.url).pathname],
      outdir: directory,
      target: 'node',
      format: 'esm',
      packages: 'external',
    });
    expect(built.success).toBe(true);
    const process = Bun.spawn(['node', built.outputs[0].path], {
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [output, error] = await Promise.all([
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
    ]);
    expect(await process.exited, error).toBe(0);
    expect(output).toContain('Node WebSocket lifecycle verified');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('frame diagnostics require a current view and origin and log only allowed transport metadata', async () => {
  const f = await fixture(),
    log = spyOn(console, 'info').mockImplementation(() => {});
  const headers = {
    Cookie: f.cookie,
    Origin: f.base,
    'X-DSH-Gateway': '1',
    'X-DSH-Gateway-Event': 'socket-close',
    'X-DSH-Gateway-Code': '1006',
  };
  const report = (patch: Record<string, string> = {}) =>
    fetch(f.base + '/diagnostic', {
      method: 'POST',
      headers: { ...headers, ...patch },
    });
  try {
    expect((await report({ Origin: 'http://evil.test' })).status).toBe(403);
    expect((await report({ Cookie: '' })).status).toBe(401);
    expect(
      (await report({ 'X-DSH-Gateway-Event': 'secret-passcode' })).status,
    ).toBe(400);
    expect(
      (await report({ 'X-DSH-Gateway-Code': f.session.token })).status,
    ).toBe(400);
    expect(log).not.toHaveBeenCalled();
    expect((await report()).status).toBe(200);
    const record = JSON.parse(String(log.mock.calls[0]![1]));
    expect(record).toMatchObject({ event: 'socket-close', code: 1006 });
    expect(JSON.stringify(record)).not.toContain(f.session.token);
    f.proxy.release(f.session.token);
    expect((await report()).status).toBe(401);
  } finally {
    log.mockRestore();
  }
});

test('authorization state never exposes credentials or QR text and forgetting removes private files', async () => {
  const store = new Store(await temporary()),
    auth = new Auth(store);
  cleanups.push(() => auth.close());
  await writePrivate(join(store.directory, 'mihome-auth.json'), {
    ssecurity: 'secret',
    serviceToken: 'token',
    cUserId: 'account',
  });
  await writePrivate(join(store.directory, 'login-state.json'), {
    id: 'one',
    state: 'waiting',
    qr: 'https://qr.example/secret',
    expires_at: Date.now() / 1000 + 100,
  });
  const status = await auth.status();
  expect(status.authorized).toBe(true);
  expect(JSON.stringify(status)).not.toMatch(/secret|token|qr.example/);
  await expect(auth.qr('wrong')).rejects.toThrow();
  expect(await auth.qr('one')).toBe('https://qr.example/secret');
  await auth.forget();
  expect((await auth.status()).authorized).toBe(false);
});

test('automatic login disabled at the auth layer never contacts the cloud', async () => {
  const store = new Store(await temporary(), { autoLogin: false });
  const auth = new Auth(store);
  cleanups.push(() => auth.close());
  await expect(auth.passcode('view')).rejects.toThrow('自动登录已关闭');
});

test('host API follows DSH authenticated fetch registration and unregisters on dispose', async () => {
  const directory = await temporary(),
    routes = new Map<string, { fetch(request: Request): Promise<Response> }>();
  const disposers: (() => unknown)[] = [],
    effects: (() => unknown)[] = [];
  const ctx = {
    get: () => ({ dir: directory }),
    provide: () => {},
    webServer: { host: '127.0.0.1', protocol: 'http:' },
    effect: (setup: () => unknown) => effects.push(setup),
    on: (_: string, dispose: () => unknown) => disposers.push(dispose),
    connection: {
      fetch: {
        register: (route: {
          path: string;
          fetch(request: Request): Promise<Response>;
        }) => {
          routes.set(route.path, route);
          return () => routes.delete(route.path);
        },
      },
    },
  } as unknown as HostContext;
  apply(ctx);
  for (const setup of effects) {
    const dispose = setup();
    if (typeof dispose === 'function') disposers.push(dispose as () => unknown);
  }
  const response = await routes
    .get(API + 'settings')!
    .fetch(new Request('http://127.0.0.1:3081' + API + 'settings'));
  expect((await response.json()).autoLogin).toBe(false);
  await Promise.all(disposers.map((dispose) => dispose()));
  expect(routes.size).toBe(0);
});

test('vendor route rewrite handles current bundles without corrupting non-assignment or property expressions', () => {
  expect(rewriteAsset('function Wp(e){window.location.hash=e}')).toBe(
    'function Wp(e){window.__dshGatewaySetHash(e)}',
  );
  expect(rewriteAsset('(window.location.hash=value$)')).toBe(
    '(window.__dshGatewaySetHash(value$))',
  );
  const untouched =
    'window.location.hash===value;window.location.hash=object.property;';
  expect(rewriteAsset(untouched)).toBe(untouched);
});

test('removing authorization aborts an in-flight login before deleting private state', async () => {
  const store = new Store(await temporary());
  let started = false,
    cancelled = false;
  const { MiHome } = await import('../src/cloud.js');
  class PendingLogin extends MiHome {
    async begin(signal: AbortSignal): Promise<{ qr: string; poll: string }> {
      started = true;
      return new Promise((_, reject) =>
        signal.addEventListener(
          'abort',
          () => {
            cancelled = true;
            reject(new Error('cancelled'));
          },
          { once: true },
        ),
      );
    }
  }
  const auth = new Auth(store, () => new PendingLogin());
  cleanups.push(() => auth.close());
  await Promise.all([auth.start(), auth.start()]);
  expect(started).toBe(true);
  await auth.forget();
  expect(cancelled).toBe(true);
  expect((await auth.status()).authorized).toBe(false);
  await expect(
    readFile(join(store.directory, 'mihome-auth.json')),
  ).rejects.toThrow();
  await expect(
    readFile(join(store.directory, 'login-state.json')),
  ).rejects.toThrow();
});
