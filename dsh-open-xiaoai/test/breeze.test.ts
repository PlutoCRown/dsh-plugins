import { afterEach, expect, test } from 'bun:test';
import { createServer } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { Breeze } from '../src/breeze.js';
import { Store, defaults, validate } from '../src/store.js';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'xiaoai-breeze-'));
  cleanup.push(() => rm(home, { recursive: true, force: true }));
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('No test port');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const file = join(home, 'run.sh');
  await writeFile(
    file,
    `#!/usr/bin/env node
const http = require('node:http');
require('node:fs').appendFileSync(__dirname+'/starts','1');
http.createServer((req,res)=>{
  if(req.url==='/health')return res.end(JSON.stringify({engine:'breeze-mlx',ready:true}));
  let data='';
  req.on('data',chunk=>data+=chunk);
  req.on('end',()=>{
    const text=JSON.parse(data).input;
    setTimeout(()=>res.end(text),text==='slow'?450:0);
  });
}).listen(Number(process.argv[process.argv.indexOf('--port')+1]), '127.0.0.1');
`,
    { mode: 0o700 },
  );
  let enabled = true;
  const manager = new Breeze(home, () => enabled, addr.port, 300);
  cleanup.push(() => manager.reset(true));
  const call = (text: string, signal = new AbortController().signal) =>
    manager.generate(text, signal).then((b) => b.toString());
  const starts = () => readFile(join(home, 'starts'), 'utf8').catch(() => '');
  return {
    home,
    manager,
    starts,
    call,
    disable: () => {
      enabled = false;
    },
    port: addr.port,
  };
}

test('old settings migrate, and disabling auto-start persists without changing the speaker', async () => {
  const f = await fixture();
  const { breezeAutoStart: _, ...old } = defaults();
  expect(validate(old).breezeAutoStart).toBe(true);
  const store = new Store(f.home, old);
  await store.update({ breezeAutoStart: false });
  await store.update({ targetSession: 'another' });
  expect(await new Store(f.home).settings()).toEqual({
    ...old,
    targetSession: 'another',
    breezeAutoStart: false,
  });
  expect(await f.starts()).toBe('');
});

test('concurrent calls share one child, busy time is excluded, idle expiry unloads and next call restarts', async () => {
  const f = await fixture();
  expect(await f.starts()).toBe('');
  expect(await Promise.all([f.call('first'), f.call('second')])).toEqual([
    'first',
    'second',
  ]);
  await delay(170);
  expect(await f.call('slow')).toBe('slow');
  await delay(170);
  expect(f.manager.state).toBe('running');
  expect(await f.starts()).toBe('1');
  await delay(350);
  expect(f.manager.state).toBe('idle');
  expect(await f.call('again')).toBe('again');
  expect(await f.starts()).toBe('11');
  f.disable();
  await f.manager.reset();
  await expect(f.call('disabled')).rejects.toThrow();
  expect(f.manager.state).toBe('idle');
  expect(await f.starts()).toBe('11');
});

test('manual Breeze is reused even with automation off, and is never killed on disposal', async () => {
  const f = await fixture();
  const manual = Bun.serve({
    hostname: '127.0.0.1',
    port: f.port,
    fetch(req) {
      return new URL(req.url).pathname === '/health'
        ? Response.json({ ready: true, engine: 'breeze-mlx' })
        : new Response('manual');
    },
  });
  cleanup.push(() => manual.stop(true));
  expect(await f.call('first')).toBe('manual');
  f.disable();
  expect(await f.call('second')).toBe('manual');
  await f.manager.reset(true);
  expect(await f.starts()).toBe('');
  expect((await fetch(manual.url)).status).toBe(200);
  await expect(f.call('disposed')).rejects.toThrow();
});

test('failed startup is recoverable and disposal during startup cancels queued speech', async () => {
  const f = await fixture();
  const file = join(f.home, 'run.sh');
  const original = await readFile(file);
  await writeFile(file, '#!/bin/sh\nexit 1\n');
  await expect(f.call('fail')).rejects.toThrow();
  expect(f.manager.state).toBe('idle');
  await writeFile(file, original);
  expect(await f.call('recover')).toBe('recover');
  await f.manager.reset();
  const pending = Promise.allSettled([f.call('active'), f.call('pending')]);
  await delay(45);
  await f.manager.reset(true);
  expect((await pending).every((r) => r.status === 'rejected')).toBe(true);
  expect(f.manager.state).toBe('idle');
});

test('legacy profiles accept a fixed volume, preserve zero and reject invalid patches', async () => {
  const { home } = await fixture();
  const { breezeVolume, ...old } = defaults();
  await writeFile(join(home, 'settings.json'), JSON.stringify(old));
  const store = new Store(home);
  expect((await store.settings()).breezeVolume).toBe(breezeVolume);
  for (const level of [0, 80]) {
    await store.update({ breezeVolume: level });
    await store.update({ continuous: true });
    for (const invalid of [-1, 101, 4.2, '90'])
      await expect(store.update({ breezeVolume: invalid })).rejects.toThrow();
    expect((await new Store(home).settings()).breezeVolume).toBe(level);
  }
});
