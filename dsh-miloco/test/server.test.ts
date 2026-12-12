import { afterEach, expect, test } from 'bun:test';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  readdir,
  rm,
  stat,
  access,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { Store, writePrivate } from '../src/store.js';
import { OfficialServer } from '../src/server.js';
import { OFFICIAL_REPOSITORY } from '../src/server-types.js';
import {
  portOccupied,
  runCommand,
  type RunCommand,
} from '../src/server-process.js';
import { backupDatabase, lease } from '../src/server-data.js';

const cleanup: (() => Promise<unknown>)[] = [];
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
async function settled(server: OfficialServer) {
  for (let i = 0; i < 200; i++) {
    const value = await server.status();
    if (!value.busy) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Server fixture did not settle');
}
async function fixture(existing = false) {
  const directory = await mkdtemp(join(tmpdir(), 'miloco-server-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const home = join(directory, 'account'),
    store = new Store(join(directory, 'profile'), { home });
  await store.settings();
  const config = {
    server: {
      token: 'fixture-backend-secret',
      url: `http://127.0.0.1:${await freePort()}`,
    },
    directories: { storage: '.' },
    agent: {
      platform: '',
      webhook_url: 'http://localhost/webhook',
      auth_bearer: 'fixture-webhook-secret',
    },
    perf: { enabled: true },
    unrelated: 'keep',
  };
  if (existing) await writePrivate(join(home, 'config.json'), config);
  const calls: string[] = [];
  let fail = '',
    hold = '';
  const run: RunCommand = async (command, args, options) => {
    options.signal.throwIfAborted();
    calls.push(command);
    if (command === 'git' && args[0] === 'clone') {
      const source = args.at(-1)!;
      if (args.at(-2) !== OFFICIAL_REPOSITORY || args.includes('--branch'))
        throw new Error('Expected the default branch of the official repository');
      for (const path of [
        'web/dist/index.html',
        'web/dist/watch.html',
        'backend/.venv/bin/python',
        'backend/miloco/src/miloco/perception/models/det_4C.onnx',
      ]) {
        const file = join(source, path);
        await mkdir(join(file, '..'), { recursive: true });
        await writeFile(file, 'offline fixture');
      }
      for (const path of ['web/dist/assets', 'web/dist/fonts'])
        await mkdir(join(source, path), { recursive: true });
    }
    if (hold && command === hold)
      await new Promise<void>((_resolve, reject) =>
        options.signal.addEventListener(
          'abort',
          () => reject(new Error('fixture cancelled')),
          {
            once: true,
          },
        ),
      );
    if (fail && command === fail) throw new Error('fixture install failure');
  };
  const mockSpawn: typeof spawn = ((
    _command: string,
    _args: string[],
    options: any,
  ) =>
    spawn(
      process.execPath,
      [
        '-e',
        `
const fs=require('node:fs'),http=require('node:http');const config=JSON.parse(fs.readFileSync(process.env.MILOCO_HOME+'/config.json'));
const server=http.createServer((req,res)=>{if(req.headers.authorization!=='Bearer '+config.server.token){res.writeHead(401).end();return;}res.setHeader('content-type','application/json');res.end(JSON.stringify({code:0,data:{is_bound:false,auth_state:'ok'}}));});
server.listen(config.server.port,'127.0.0.1');process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
`,
      ],
      options,
    )) as typeof spawn;
  const server = new OfficialServer(store, {
    run,
    spawn: mockSpawn,
    startupTimeoutMs: 2000,
  });
  cleanup.push(() => server.dispose());
  return {
    directory,
    home,
    store,
    config,
    server,
    calls,
    run,
    mockSpawn,
    fail: (value: string) => {
      fail = value;
    },
    hold: (value: string) => {
      hold = value;
    },
  };
}

test('plugin initialization never downloads, preserves existing backend data and mode, and isolates profiles', async () => {
  const existing = await fixture(true),
    fresh = await fixture();
  expect((await existing.server.status()).policy.mode).toBe('external');
  expect((await fresh.server.status()).policy.mode).toBe('managed');
  expect(existing.calls).toEqual([]);
  expect(fresh.calls).toEqual([]);
  expect(
    JSON.parse(await readFile(join(existing.home, 'config.json'), 'utf8')),
  ).toEqual(existing.config);
  await existing.server.configure({ autoStart: false, port: 1812 });
  const reload = new OfficialServer(existing.store, { run: existing.run });
  cleanup.push(() => reload.dispose());
  expect((await reload.status()).policy).toMatchObject({
    mode: 'external',
    autoStart: false,
    port: 1812,
  });
  expect((await fresh.server.status()).policy.port).toBe(1810);
});

test('install ignores a legacy pin, coalesces duplicate requests and leaves account settings intact', async () => {
  const f = await fixture(true);
  const policy = { mode: 'external', autoStart: false, port: 1812 } as const;
  await writePrivate(join(f.server.root, 'policy.json'), {
    ...policy,
    ref: 'v1.0.0',
  });
  expect((await f.server.status()).policy).toEqual(policy);
  await f.server.action('install');
  await f.server.action('install');
  const installed = await settled(f.server);
  expect(installed.phase).toBe('idle');
  expect(installed.installed).toBe(true);
  expect(
    JSON.parse(await readFile(join(f.home, 'config.json'), 'utf8')),
  ).toEqual(f.config);
  expect(
    (await stat(join(f.server.root, 'installation.json'))).mode & 0o777,
  ).toBe(0o600);
  expect(await readdir(join(f.server.root, 'releases'))).toHaveLength(1);
});

test('failed or cancelled installation retains the active release and removes only the incomplete candidate', async () => {
  for (const outcome of ['failed', 'cancelled', 'cancelled-early'] as const) {
    const f = await fixture(true);
    await f.server.action('install');
    expect((await settled(f.server)).installed).toBe(true);
    const record = join(f.server.root, 'installation.json');
    const before = await readFile(record, 'utf8');
    const releases = join(f.server.root, 'releases');
    const directories = await readdir(releases);
    if (outcome === 'failed') f.fail('pnpm');
    else if (outcome === 'cancelled') f.hold('pnpm');
    await f.server.action('install');
    if (outcome !== 'failed') {
      if (outcome === 'cancelled')
        for (
          let i = 0;
          i < 100 && (await f.server.status()).phase !== 'web';
          i++
        )
          await new Promise((resolve) => setTimeout(resolve, 5));
      await f.server.action('cancel');
    }
    const status = await settled(f.server);
    expect(status.phase).toBe(outcome === 'failed' ? 'failed' : 'cancelled');
    expect(status.installed).toBe(true);
    expect(await readFile(record, 'utf8')).toBe(before);
    expect(await readdir(releases)).toEqual(directories);
    expect(
      JSON.parse(await readFile(join(f.home, 'config.json'), 'utf8')),
    ).toEqual(f.config);
  }
});

test('managed official entry starts and stops as an owned process, retains feature settings and credentials, and auto-starts on reload', async () => {
  const f = await fixture(true),
    port = await freePort();
  await f.server.configure({ mode: 'managed', autoStart: false, port });
  await f.server.action('install');
  expect((await settled(f.server)).phase).toBe('idle');
  await f.server.action('start');
  expect((await settled(f.server)).running).toBe(true);
  const config = JSON.parse(
    await readFile(join(f.home, 'config.json'), 'utf8'),
  );
  expect(config.server.token).toBe(f.config.server.token);
  expect(config.agent).toEqual(f.config.agent);
  expect(config.perf).toEqual({ enabled: true });
  expect(config.unrelated).toBe('keep');
  await expect(f.server.configure({ port: port + 1 })).rejects.toThrow();
  await expect(
    f.server.updateSettings({ home: join(f.directory, 'other-account') }),
  ).rejects.toThrow();
  await f.server.updateSettings({ readOnly: false });
  expect((await f.store.settings()).readOnly).toBe(false);
  await f.server.action('stop');
  expect((await settled(f.server)).running).toBe(false);
  expect(await portOccupied(port)).toBe(false);
  await f.server.configure({ autoStart: true });
  const reload = new OfficialServer(f.store, {
    run: f.run,
    spawn: f.mockSpawn,
    startupTimeoutMs: 2000,
  });
  cleanup.push(() => reload.dispose());
  await reload.initialize();
  expect((await settled(reload)).running).toBe(true);
  await reload.dispose();
  expect(await portOccupied(port)).toBe(false);
  expect(
    JSON.parse(await readFile(join(f.home, 'config.json'), 'utf8')).server
      .token,
  ).toBe(f.config.server.token);
});

test('missing installs, occupied external ports and damaged installation records fail without touching external services', async () => {
  const f = await fixture(true);
  await f.server.configure({ mode: 'managed', autoStart: false });
  await f.server.action('start');
  expect((await settled(f.server)).phase).toBe('failed');
  await f.server.action('install');
  await settled(f.server);
  const port = await freePort(),
    external = createServer();
  await new Promise<void>((resolve) =>
    external.listen(port, '127.0.0.1', resolve),
  );
  cleanup.push(
    () => new Promise<void>((resolve) => external.close(() => resolve())),
  );
  await f.server.configure({ port });
  await f.server.action('start');
  expect((await settled(f.server)).phase).toBe('failed');
  expect(await portOccupied(port)).toBe(true);
  expect(
    JSON.parse(await readFile(join(f.home, 'config.json'), 'utf8')),
  ).toEqual(f.config);
  await writePrivate(join(f.server.root, 'installation.json'), {
    active: { id: '../../other-account' },
  });
  const broken = new OfficialServer(f.store, { run: f.run });
  cleanup.push(() => broken.dispose());
  await expect(broken.status()).rejects.toThrow();
});

test('cancelling the command runner terminates its subprocess and keeps diagnostic output in a private local log', async () => {
  const f = await fixture(),
    controller = new AbortController(),
    marker = join(f.directory, 'started'),
    logPath = join(f.directory, 'install.log');
  const command = runCommand(
    process.execPath,
    [
      '-e',
      `require('node:fs').writeFileSync(process.argv[1],String(process.pid));console.log('offline diagnostic');setInterval(()=>{},1000);`,
      marker,
    ],
    { cwd: f.directory, signal: controller.signal, logPath },
  );
  for (let i = 0; i < 100; i++) {
    try {
      await access(marker);
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  const pid = Number(await readFile(marker, 'utf8'));
  controller.abort();
  await expect(command).rejects.toThrow();
  expect(() => process.kill(pid, 0)).toThrow();
  expect((await stat(logPath)).mode & 0o777).toBe(0o600);
});

test('SQLite account snapshots include committed WAL data and runtime leases do not steal another owner', async () => {
  const f = await fixture(true),
    database = new DatabaseSync(join(f.home, 'miloco.db'));
  database.exec(
    'PRAGMA journal_mode=WAL; CREATE TABLE kv (key TEXT PRIMARY KEY,value TEXT);',
  );
  database
    .prepare('INSERT INTO kv VALUES (?,?)')
    .run('account', 'fixture-private-token');
  const destination = join(f.directory, 'backup');
  await backupDatabase(f.home, destination);
  const copy = new DatabaseSync(join(destination, 'miloco.db'), {
    readOnly: true,
  });
  expect(
    copy.prepare('SELECT value FROM kv WHERE key=?').get('account')?.value,
  ).toBe('fixture-private-token');
  copy.close();
  database.close();
  expect((await stat(join(destination, 'miloco.db'))).mode & 0o777).toBe(0o600);
  const lock = join(f.directory, 'lease'),
    release = await lease(lock);
  await expect(lease(lock)).rejects.toThrow();
  await release();
  const replacement = await lease(lock);
  await release();
  await expect(lease(lock)).rejects.toThrow();
  await replacement();
});
