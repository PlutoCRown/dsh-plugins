import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { Speech, VoiceSource } from '../src/tools.js';
import { defaults } from '../src/store.js';
import { clipId, synthesize, pcm } from '../src/voice.js';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});
function wav() {
  const b = Buffer.alloc(524, 1);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(24000, 24);
  b.writeUInt32LE(48000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(b.length - 44, 40);
  return b;
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'voice-test-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const settings = {
    ...defaults(),
    enabled: true,
    takeover: true,
    targetSession: 'first',
  };
  const played: Buffer[] = [],
    spoken: string[] = [],
    generated: string[] = [];
  const speaker = {
    speakerSignal: new AbortController().signal,
    async play(data: Buffer) {
      played.push(data);
    },
    async say(text: string) {
      spoken.push(text);
    },
  };
  const service = (generate: typeof synthesize) =>
    new Speech(root, () => settings, speaker, generate);
  const speech = service(async (text) => {
    generated.push(text);
    return wav();
  });
  const run = (svc: Speech, name: string, args: unknown, id = 'first') => {
    const tool = svc.tools().find((t) => t.name === name);
    if (!tool) throw new Error(name);
    return tool
      .execute(args, {
        agent: { session: { id }, followup() {} },
        signal: new AbortController().signal,
      })
      .then((value): unknown => JSON.parse(value));
  };
  return { root, settings, played, spoken, generated, service, speech, run };
}

test('save once, restart, query and play without Breeze, isolate and delete both artifacts', async () => {
  const f = await fixture();
  const save = { action: 'save', text: '该起床了。' };
  const { id } = z
    .object({ id: clipId })
    .parse(await f.run(f.speech, 'voice_library', save));
  expect(await f.run(f.speech, 'voice_library', save)).toMatchObject({
    id,
    reused: true,
  });
  expect(f.generated).toEqual([save.text]);
  expect(f.played).toHaveLength(0);
  const offline = f.service(async () => {
    throw new Error('offline');
  });
  const list = { action: 'list', query: '起床' };
  expect(await f.run(offline, 'voice_library', list)).toMatchObject({
    total: 1,
    items: [{ id, text: save.text }],
  });
  await f.run(offline, 'voice_play', { id });
  expect(f.played).toEqual([wav().subarray(44)]);
  await expect(f.run(offline, 'voice_play', { id }, 'other')).rejects.toThrow();
  f.settings.targetSession = 'other';
  expect(await f.run(offline, 'voice_library', list, 'other')).toMatchObject({
    total: 0,
  });
  await expect(f.run(offline, 'voice_play', { id }, 'other')).rejects.toThrow();
  f.settings.targetSession = 'first';
  await expect(
    f.run(offline, 'voice_library', { action: 'delete', id: '../../data' }),
  ).rejects.toThrow();
  await f.run(offline, 'voice_library', { action: 'delete', id });
  await expect(f.run(offline, 'voice_play', { id })).rejects.toThrow();
  expect(await f.run(offline, 'voice_library', list)).toMatchObject({
    total: 0,
  });
  expect(f.played).toHaveLength(1);
  expect(
    (await readdir(join(f.root, 'voices'), { recursive: true })).filter(
      (name) => name.endsWith('.wav') || name.endsWith('.json'),
    ),
  ).toHaveLength(0);
});

test('takeover gates all playback, closing and reopening it cannot revive in-flight synthesis', async () => {
  const f = await fixture();
  await f.run(f.speech, 'xiaoai_say', { text: '好啦。' });
  expect(f.spoken).toEqual(['好啦。']);
  expect(f.generated).toEqual([]);
  await f.run(f.speech, 'breeze_tts', { text: '早呀。' });
  expect(f.played).toEqual([pcm(wav())]);
  const pending = Promise.withResolvers<Buffer>();
  const slow = f.service(() => pending.promise);
  const result = f.run(slow, 'breeze_tts', { text: '等一下。' });
  f.settings.takeover = false;
  slow.reset();
  for (const [name, args] of [
    ['xiaoai_say', { text: '拒绝' }],
    ['voice_play', { id: 'a'.repeat(24) }],
    ['breeze_tts', { text: '拒绝' }],
  ] as const)
    await expect(f.run(slow, name, args)).rejects.toThrow();
  f.settings.takeover = true;
  pending.resolve(wav());
  await expect(result).rejects.toThrow();
  expect(f.played).toHaveLength(1);
  expect(f.spoken).toHaveLength(1);
});

test('Breeze request contract, invalid audio and service failure stay silent', async () => {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const { input } = z
        .strictObject({
          input: z.string(),
          stream: z.literal(false),
          response_format: z.literal('wav'),
        })
        .parse(await req.json());
      if (new URL(req.url).pathname !== '/v1/audio/speech')
        return new Response(null, { status: 404 });
      if (input === 'down') return new Response(null, { status: 503 });
      return new Response(input === 'ok' ? wav() : Buffer.from('bad'), {
        headers: { 'Content-Type': 'audio/wav' },
      });
    },
  });
  cleanup.push(() => server.stop(true));
  const f = await fixture();
  const svc = f.service((text, signal) =>
    synthesize(text, signal, server.url.href),
  );
  for (const text of ['bad', 'down'])
    await expect(
      f.run(svc, 'voice_library', { action: 'save', text }),
    ).rejects.toThrow();
  expect(await f.run(svc, 'voice_library', { action: 'list' })).toMatchObject({
    total: 0,
  });
  await f.run(svc, 'breeze_tts', { text: 'ok' });
  expect(f.played).toEqual([pcm(wav())]);
});

test('VoiceSource injects a brief voice hint only for voice turns and stays silent for typed turns', () => {
  const turns: boolean[] = [];
  const source = new VoiceSource((_, voice) => turns.push(voice));
  const settings = {
    ...defaults(),
    enabled: true,
    takeover: true,
    targetSession: 'first',
  };
  const agent = { session: { id: 'first' }, followup() {} };
  expect(
    source.hint(agent, [{ id: 'typed-1', source: { kind: 'user' } }], settings),
  ).toBeUndefined();
  source.mark(agent, { id: 'voice-1' });
  const hint = source.hint(
    agent,
    [{ id: 'voice-1', source: { kind: 'user' } }],
    settings,
  );
  expect(hint).toContain('优先使用语音输出');
  expect(hint).toContain('xiaoai-voice');
  expect(
    source.hint(agent, [{ id: 'voice-1', source: { kind: 'user' } }], settings),
  ).toBeUndefined();
  expect(turns).toEqual([false, true, false]);
});
