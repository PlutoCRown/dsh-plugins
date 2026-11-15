import { expect, test } from 'bun:test';
import { Script } from 'node:vm';
import * as zod from 'zod';
import { fakeSpeech, FakeUtterance, voice } from './browser-fixture.js';

const bundle = await Bun.build({
  entrypoints: [new URL('./browser-entry.ts', import.meta.url).pathname],
  target: 'browser', format: 'cjs', packages: 'external',
});
if (!bundle.success) throw new AggregateError(bundle.logs);
const source = await bundle.outputs[0]!.text();

function fixture(supported = true) {
  const f = fakeSpeech();
  f.engine.voices = [voice];
  const requests: string[] = [];
  const module = { exports: {} as typeof import('./browser-entry.js') };
  new Script(source).runInNewContext({
    module, exports: module.exports,
    window: {}, document: { querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} },
    setTimeout, clearTimeout, console,
    ...(supported ? { speechSynthesis: f.engine, SpeechSynthesisUtterance: FakeUtterance } : {}),
    require(name: string) {
      if (name === 'react') return {};
      if (name === 'react/jsx-runtime') return {};
      if (name === 'zod') return zod;
      throw new Error(`Unexpected import: ${name}`);
    },
    fetch: async (url: string) => { requests.push(url); throw new Error('Browser speech must not request Host synthesis'); },
  });
  const api = module.exports;
  api.shared.provider = 'browser';
  api.shared.browser = { voiceURI: voice.voiceURI, lang: voice.lang, rate: 1.2, pitch: 0.9, volume: 0.8 };
  return { ...f, api, requests };
}

test.each(['manual', 'auto'])('%s browser reads need no Host synthesis or audio element and clear state on completion', async (origin) => {
  const f = fixture();
  const errors: unknown[] = [];
  const result = await f.api.speakText('浏览器直接朗读。', origin, (error) => errors.push(error), { sessionId: 'one' });
  expect(result).toMatchObject({ ok: true, browser: true });
  expect(f.api.shared.speaking).toBe(true);
  expect(f.api.shared).toMatchObject({ readSessionId: 'one' });
  expect(f.spoken[0]).toMatchObject({ text: '浏览器直接朗读。', voice, rate: 1.2, pitch: 0.9, volume: 0.8 });
  f.api.togglePause();
  expect(f.api.shared.paused).toBe(true);
  expect(f.engine.pauses).toBe(1);
  f.api.togglePause();
  expect(f.api.shared.paused).toBe(false);
  expect(f.engine.resumes).toBe(1);
  f.api.cycleSpeed();
  expect(f.api.shared.rate).toBe(1);
  f.spoken[0]!.onend?.();
  expect(f.api.shared.speaking).toBe(false);
  expect(f.api.shared.browserPlayback).toBeNull();
  expect(errors).toEqual([]);
  expect(f.requests).toEqual([]);
});

test('archiving a different session keeps speech; archiving its owner cancels the queue and prevents a restart', async () => {
  const f = fixture();
  await f.api.speakText('待归档。'.repeat(100), 'auto', undefined, { sessionId: 'owner' });
  const staleEnd = f.spoken[0]!.onend;
  expect(f.api.syncArchivedSessions(['other'])).toBe(false);
  expect(f.api.shared.speaking).toBe(true);
  expect(f.api.syncArchivedSessions(['owner', 'other'])).toBe(true);
  expect(f.engine.cancelled).toBe(1);
  staleEnd?.();
  expect(f.spoken).toHaveLength(1);
  const result = await f.api.speakText('归档后。', 'manual', undefined, { sessionId: 'owner' });
  expect(result.ok).toBe(false);
  expect(f.spoken).toHaveLength(1);
  expect(f.requests).toEqual([]);
});

test('replaced reads and disposal stop browser speech without stale callbacks clearing the new read', async () => {
  const f = fixture();
  const disposers: (() => void)[] = [];
  f.api.bind({
    effect(setup) { const dispose = setup(); if (dispose) disposers.push(dispose); },
    slots: { inject() {}, register() { return () => {}; } },
    locale: { register: () => () => {}, bind: () => (key) => key, subscribe: () => () => {} },
  });
  f.api.mount();
  await f.api.speakText('旧内容。'.repeat(100));
  const staleEnd = f.spoken[0]!.onend;
  const staleError = f.spoken[0]!.onerror;
  await f.api.speakText('新内容。');
  staleEnd?.(); staleError?.({ error: 'interrupted' });
  expect(f.api.shared).toMatchObject({ currentText: '新内容。' });
  expect(f.api.shared.speaking).toBe(true);
  for (const dispose of disposers.reverse()) dispose();
  expect(f.engine.cancelled).toBe(2);
  expect(f.api.shared.speaking).toBe(false);
  expect(f.api.shared.browserPlayback).toBeNull();
  expect(f.requests).toEqual([]);
});

test.each(['unsupported', 'not-allowed', 'voice-unavailable'])('%s surfaces a failure and releases speech state without Host fallback', async (scenario) => {
  const f = fixture(scenario !== 'unsupported');
  if (scenario === 'voice-unavailable') f.api.shared.browser.voiceURI = 'missing';
  const errors: unknown[] = [];
  const result = await f.api.speakText('错误提示。', 'manual', (error) => errors.push(error));
  if (scenario === 'not-allowed') f.spoken[0]!.onerror?.({ error: scenario });
  else expect(result.ok).toBe(false);
  expect(f.api.shared.speaking).toBe(false);
  expect(f.api.shared.browserPlayback).toBeNull();
  expect(errors).toHaveLength(1);
  expect(f.requests).toEqual([]);
});

test('download rejects browser speech before making any Host request', async () => {
  const f = fixture();
  const errors: unknown[] = [];
  await f.api.downloadText('不支持下载。', (error: unknown) => errors.push(error));
  expect(errors).toHaveLength(1);
  expect(f.requests).toEqual([]);
});
