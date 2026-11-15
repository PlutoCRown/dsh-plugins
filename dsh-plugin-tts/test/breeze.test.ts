import './environment.js';
import { afterEach, expect, test } from 'bun:test';
import { readFile, rm, stat } from 'node:fs/promises';
import {
  breezeConfig,
  breezeHealth,
  synthesizeBreeze,
} from '../src/breeze.js';

const paths: string[] = [];
afterEach(async () => {
  await Promise.all(
    paths.splice(0).map((path) => rm(path, { force: true })),
  );
});
function wave() {
  const buffer = Buffer.alloc(46);
  buffer.write('RIFF');
  buffer.writeUInt32LE(38, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(24000, 24);
  buffer.writeUInt32LE(48000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(2, 40);
  buffer.writeInt16LE(120, 44);
  return buffer;
}
const transport = (
  handler: (url: string, init?: RequestInit) => Promise<Response>,
) => handler as typeof fetch;

test('Breeze keeps server defaults unless explicitly overridden, preserves exact voice parameters and writes private WAV files', async () => {
  const requests: any[] = [];
  const fake = transport(async (url, init) => {
    expect(url).toBe('http://127.0.0.1:7891/v1/audio/speech');
    requests.push(JSON.parse(String(init?.body)));
    return new Response(wave());
  });
  const original = await synthesizeBreeze(
    'first',
    'unused',
    null,
    {},
    fake,
  );
  paths.push(original);
  expect(requests[0]).toEqual({
    input: 'first',
    response_format: 'wav',
    stream: false,
  });
  const configured = await synthesizeBreeze(
    'second',
    'unused',
    null,
    {
      refAudio: '/server/reference.wav',
      refText: 'exact transcript',
      cfgScale: 1,
      seed: 42,
      maxTokens: 300,
      instruction: 'warm',
    },
    fake,
  );
  paths.push(configured);
  expect(requests[1]).toMatchObject({
    ref_audio: '/server/reference.wav',
    ref_text: 'exact transcript',
    cfg_scale: 1,
    seed: 42,
    max_tokens: 300,
    instruct: 'warm',
  });
  expect(await readFile(configured)).toEqual(wave());
  expect((await stat(configured)).mode & 0o777).toBe(0o600);
});

test('invalid reference pairs, backend errors and non-audio bodies cannot produce playable output', async () => {
  expect(() => breezeConfig({ refAudio: '/reference.wav' })).toThrow();
  expect(() => breezeConfig({ seed: '42' })).toThrow();
  for (const response of [
    new Response(JSON.stringify({ detail: 'fixture failure' }), {
      status: 400,
    }),
    new Response('not audio'),
    new Response(JSON.stringify({ audio: 'bad' })),
  ]) {
    await expect(
      synthesizeBreeze(
        'fixture',
        '',
        null,
        {},
        transport(async () => response),
      ),
    ).rejects.toThrow();
  }
});

test('health checks never synthesize, and a service must identify a ready Breeze model', async () => {
  const config = breezeConfig();
  const healthy = {
    ready: true,
    busy: false,
    engine: 'breeze-mlx',
    model: 'fixture-model',
    profile_id: 'profile-a',
    defaults: {
      has_reference: true,
      cfg_scale: 1,
      seed: 42,
      max_tokens: 300,
    },
  };
  const fake = transport(async (url, init) => {
    expect(url.endsWith('/health')).toBe(true);
    expect(init?.method).toBeUndefined();
    return Response.json(healthy);
  });
  expect((await breezeHealth(config, fake)).profile_id).toBe('profile-a');
  await expect(
    breezeHealth(
      config,
      transport(async () => Response.json({ ...healthy, ready: false })),
    ),
  ).rejects.toThrow();
});

test('the shared playback cache follows the Breeze endpoint, parameters and server profile', async () => {
  const { apply } = await import('../src/index.js');
  const { Readable } = await import('node:stream');
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const temporary = await mkdtemp(join(tmpdir(), 'breeze-cache-test-'));
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = temporary;
  let profile = 'profile-a',
    calls = 0;
  const backend = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname === '/health')
        return Response.json({
          ready: true,
          busy: false,
          engine: 'breeze-mlx',
          model: 'fixture',
          profile_id: profile,
          defaults: {
            has_reference: true,
            cfg_scale: 1,
            seed: 42,
            max_tokens: 300,
          },
        });
      expect((await request.json()).input).toBe('中文朗读检查。');
      calls++;
      return new Response(wave());
    },
  });
  const routes: any[] = [],
    dispose: (() => void)[] = [];
  apply({
    get: () => ({
      register(route: any) {
        routes.push(route);
        return () => {};
      },
    }),
    effect(setup: () => () => void) {
      dispose.push(setup());
    },
  });
  const speak = async (seed?: number) => {
    const route = routes.find(
      (route) => route.path === '/dsh-tts-api/speak',
    );
    const body = {
      text: '中文朗读检查。',
      provider: 'breeze',
      custom: {
        baseUrl: `http://127.0.0.1:${backend.port}`,
        ...(seed === undefined ? {} : { seed }),
      },
    };
    const bytes = Buffer.from(JSON.stringify(body));
    const split = bytes.indexOf(Buffer.from('中')) + 1;
    const request = Object.assign(
      Readable.from([bytes.subarray(0, split), bytes.subarray(split)]),
      { method: 'POST', url: '/dsh-tts-api/speak' },
    );
    let status = 0,
      result = '';
    await route.handler(request, {
      writeHead(value: number) {
        status = value;
      },
      end(value: string) {
        result = value;
      },
    });
    expect(status).toBe(200);
    return JSON.parse(result);
  };
  try {
    const first = await speak();
    const cached = await speak();
    expect(cached.url).toBe(first.url);
    expect(calls).toBe(1);
    profile = 'profile-b';
    await speak();
    expect(calls).toBe(2);
    await speak(7);
    expect(calls).toBe(3);
  } finally {
    for (const stop of dispose.reverse()) stop();
    backend.stop(true);
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    await rm(temporary, { recursive: true, force: true });
  }
});
