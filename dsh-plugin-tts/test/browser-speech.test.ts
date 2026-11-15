import { expect, test } from 'bun:test';
import { BROWSER_SPEECH_DEFAULTS, BrowserSpeechPlayer, browserSpeechSettings, splitBrowserSpeech } from '../src/client/browser-speech.js';
import { fakeSpeech, speechCallbacks, voice } from './browser-fixture.js';

const preferences = { ...BROWSER_SPEECH_DEFAULTS, voiceURI: voice.voiceURI, lang: voice.lang, rate: 1.3, pitch: 0.8, volume: 0.6 };

test('long Unicode reads keep text and voice parameters in order and release on completion', async () => {
  const f = fakeSpeech();
  f.engine.voices = [voice];
  const events = speechCallbacks();
  const player = new BrowserSpeechPlayer(f.environment);
  const text = '保留中文、空格 和 emoji 👩🏽‍💻。'.repeat(50);
  await player.start(text, preferences, events.callbacks);
  let index = 0;
  while (index < f.spoken.length) {
    const utterance = f.spoken[index++]!;
    expect(f.spoken).toHaveLength(index);
    expect(Array.from(utterance.text).length).toBeLessThanOrEqual(240);
    expect(utterance).toMatchObject({ voice, lang: 'zh-CN', rate: 1.3, pitch: 0.8, volume: 0.6 });
    utterance.onend?.();
    expect(utterance.onend).toBeNull();
  }
  expect(f.spoken.map((part) => part.text).join('')).toBe(text);
  expect(events.progress).toEqual(f.spoken.map((_, index) => [index + 1, f.spoken.length]));
  expect(events.ended).toBe(1);
  expect(events.errors).toEqual([]);
  player.cancel();
  expect(f.engine.cancelled).toBe(0);
  expect(splitBrowserSpeech('😀'.repeat(500)).join('')).toBe('😀'.repeat(500));
});

test('pause at a chunk boundary holds the queue until resume; completion while paused still finishes', async () => {
  const f = fakeSpeech();
  const events = speechCallbacks();
  const player = new BrowserSpeechPlayer(f.environment);
  await player.start('段落。'.repeat(100), BROWSER_SPEECH_DEFAULTS, events.callbacks);
  player.pause();
  expect(f.engine.pauses).toBe(1);
  f.spoken[0]!.onend?.();
  expect(f.spoken).toHaveLength(1);
  player.resume();
  expect(f.engine.resumes).toBe(1);
  expect(f.spoken).toHaveLength(2);
  player.pause();
  f.spoken[1]!.onend?.();
  expect(events.ended).toBe(1);
  player.resume();
  expect(f.spoken).toHaveLength(2);
});

test('replaced or cancelled reads ignore saved stale callbacks and native errors terminate only once', async () => {
  const f = fakeSpeech();
  const events = speechCallbacks();
  const player = new BrowserSpeechPlayer(f.environment);
  await player.start('旧文本。'.repeat(100), BROWSER_SPEECH_DEFAULTS, events.callbacks);
  const staleEnd = f.spoken[0]!.onend;
  const staleError = f.spoken[0]!.onerror;
  await player.start('新文本。', BROWSER_SPEECH_DEFAULTS, events.callbacks);
  staleEnd?.();
  staleError?.({ error: 'interrupted' });
  expect(f.spoken).toHaveLength(2);
  expect(events.errors).toEqual([]);
  const error = f.spoken[1]!.onerror;
  error?.({ error: 'not-allowed' });
  error?.({ error: 'synthesis-failed' });
  expect(events.errors).toEqual(['not-allowed']);
  expect(events.ended).toBe(0);
  expect(f.engine.cancelled).toBe(2);
  player.cancel();
  expect(f.engine.cancelled).toBe(2);
});

test('late voice discovery starts once and all discovery listeners are released', async () => {
  const f = fakeSpeech();
  const events = speechCallbacks();
  const player = new BrowserSpeechPlayer(f.environment);
  const pending = player.start('等待音色。', preferences, events.callbacks);
  expect(f.listeners.size).toBe(1);
  expect(f.spoken).toHaveLength(0);
  player.pause();
  player.resume();
  expect(f.spoken).toHaveLength(0);
  f.engine.voices = [voice];
  f.voicesChanged();
  await pending;
  expect(f.listeners.size).toBe(0);
  expect(f.spoken).toHaveLength(1);
  player.cancel();
});

test.each(['cancel', 'timeout', 'missing'] as const)('voice %s never falls back to an unselected voice or leaks listeners', async (scenario) => {
  const f = fakeSpeech();
  if (scenario === 'missing') f.engine.voices = [{ ...voice, voiceURI: 'other-online-voice', localService: false }];
  const player = new BrowserSpeechPlayer(f.environment, 5);
  const pending = player.start('不会偷偷更换音色。', preferences, speechCallbacks().callbacks);
  if (scenario === 'cancel') player.cancel();
  await expect(pending).rejects.toMatchObject({ code: scenario === 'cancel' ? 'interrupted' : 'voice-unavailable' });
  expect(f.spoken).toHaveLength(0);
  expect(f.listeners.size).toBe(0);
  expect(f.engine.cancelled).toBe(0);
});

test('browser storage boundary strips unknown settings and bounds valid numeric values', () => {
  expect(browserSpeechSettings({ voiceURI: 42, lang: null, rate: 9, pitch: -1, volume: Infinity, baseUrl: 'invalid' })).toEqual({ voiceURI: '', lang: '', rate: 2, pitch: 0, volume: 1 });
  expect(browserSpeechSettings(null)).toEqual(BROWSER_SPEECH_DEFAULTS);
});
