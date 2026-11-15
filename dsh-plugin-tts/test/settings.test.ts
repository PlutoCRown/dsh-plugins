import { expect, test } from 'bun:test';
import { Script } from 'node:vm';
import * as zod from 'zod';
import { BROWSER_SPEECH_DEFAULTS } from '../src/client/browser-speech.js';

async function settings(saved: object, host: object = {}) {
  const bundle = await Bun.build({
    entrypoints: [
      new URL('../src/client/settings.ts', import.meta.url).pathname,
    ],
    target: 'browser',
    format: 'cjs',
    packages: 'external',
  });
  if (!bundle.success) throw new AggregateError(bundle.logs);
  const storage = new Map([['dsh-tts-settings', JSON.stringify(saved)]]);
  const requests: { url: string; method: string }[] = [];
  const module = { exports: {} as any };
  const window = {} as any;
  new Script(await bundle.outputs[0]!.text()).runInNewContext({
    module,
    exports: module.exports,
    window,
    require(name: string) {
      if (name === 'react') return {};
      if (name === 'zod') return zod;
      throw new Error(`Unexpected import: ${name}`);
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    fetch: async (url: string, init?: RequestInit) => {
      requests.push({ url, method: init?.method ?? 'GET' });
      return { ok: true, json: async () => host };
    },
  });
  module.exports.mount();
  return {
    get: window.__dshTtsSettings.get,
    api: module.exports,
    storage,
    requests,
  };
}

test('speech preferences survive saving and reloading without persisting Host service addresses', async () => {
  const f = await settings({
    provider: 'index-tts2',
    voice: 'saved-voice',
    prosody: { rate: 5, pitch: 2, volume: 3 },
    index: { voice: 'reference.wav' },
    cosy: { voice: 'prompt.wav', speed: 1.25 },
    breeze: {
      refAudio: '/server/reference.wav',
      refText: 'exact transcript',
      cfgScale: 2,
      seed: 7,
      maxTokens: 150,
    },
    rawMarkdown: true,
  });
  f.api.saveSettings();
  const persisted = JSON.parse(f.storage.get('dsh-tts-settings')!);
  const reloaded = await settings(persisted);
  expect(reloaded.get()).toMatchObject({
    provider: 'index-tts2',
    voice: 'saved-voice',
    prosody: { rate: 5, pitch: 2, volume: 3 },
    index: { voice: 'reference.wav' },
    cosy: { voice: 'prompt.wav', speed: 1.25 },
    breeze: {
      refAudio: '/server/reference.wav',
      refText: 'exact transcript',
      cfgScale: 2,
      seed: 7,
      maxTokens: 150,
    },
    rawMarkdown: true,
  });
  for (const service of ['breeze', 'index', 'cosy', 'gsv'])
    expect(persisted[service].baseUrl).toBeUndefined();
});

test.each([
  ['Breeze', 'breeze', 'http://127.0.0.1:7891'],
  ['Index', 'index', 'http://127.0.0.1:7880'],
  ['Cosy', 'cosy', 'http://127.0.0.1:7890'],
  ['Gsv', 'gsv', 'http://127.0.0.1:9880'],
])(
  '%s service addresses come from Host settings and loading performs no writes',
  async (name, service, defaultUrl) => {
    for (const baseUrl of [undefined, 'http://localhost:9000']) {
      const f = await settings(
        { [service]: { baseUrl: 'http://browser.invalid:1234' } },
        { [service]: { baseUrl } },
      );
      expect(f.get()[service].baseUrl).toBe(defaultUrl);
      f.api[`pullHost${name}`]();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(f.get()[service].baseUrl).toBe(baseUrl ?? defaultUrl);
      expect(f.requests).toEqual([
        { url: `/dsh-tts-api/${service}-config`, method: 'GET' },
      ]);
    }
  },
);

test('reset clears optional Breeze overrides and restores the default Host address', async () => {
  const f = await settings({
    provider: 'breeze',
    breeze: {
      refAudio: '/server/reference.wav',
      refText: 'exact transcript',
      cfgScale: 2,
      seed: 7,
      maxTokens: 150,
    },
  });
  f.api.resetSettings();
  expect(f.get().breeze).toMatchObject({
    baseUrl: 'http://127.0.0.1:7891',
    refAudio: '',
    refText: '',
    cfgScale: null,
    seed: null,
    maxTokens: null,
  });
  expect(f.storage.has('dsh-tts-settings')).toBe(false);
  expect(
    f.requests.some(
      (request) =>
        request.url === '/dsh-tts-api/breeze-config-save' &&
        request.method === 'POST',
    ),
  ).toBe(true);
});


test('browser provider and device voice preferences survive reload and reset independently of Host configuration', async () => {
  const browser = { voiceURI: 'device-voice', lang: 'zh-CN', rate: 1.4, pitch: 0.7, volume: 0.5 };
  const f = await settings({ provider: 'browser', browser });
  f.api.saveSettings();
  const reloaded = await settings(JSON.parse(f.storage.get('dsh-tts-settings')!));
  expect(reloaded.get()).toMatchObject({ provider: 'browser', browser });
  expect(reloaded.requests).toEqual([]);
  reloaded.api.resetSettings();
  expect(reloaded.get().browser).toEqual(BROWSER_SPEECH_DEFAULTS);
  expect(reloaded.get().provider).toBe('edge-tts');
});
