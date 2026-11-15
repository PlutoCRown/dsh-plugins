import { directory as testDirectory } from './environment.js';
import { CAL_DIR } from '../src/paths.js';
import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../src/index.js';
import { providers } from '../src/providers.js';

if (CAL_DIR !== testDirectory)
  throw new Error(
    'TTS tests must use the temporary configuration directory',
  );

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'tts-playback-'));
  const original = { ...providers };
  const synthesized: { provider: string; text: string }[] = [];
  for (const name of Object.keys(providers)) {
    providers[name] = {
      async synthesizeShort(text: string) {
        synthesized.push({ provider: name, text });
        const file = join(directory, `${synthesized.length}.wav`);
        await writeFile(file, text);
        return file;
      },
    };
  }
  const routes = new Set<any>();
  const disposers: (() => void)[] = [];
  apply({
    get: () => ({
      register(route: unknown) {
        routes.add(route);
        return () => routes.delete(route);
      },
    }),
    effect(setup: () => () => void) {
      disposers.push(setup());
    },
  });
  const server = createServer(async (request, response) => {
    const path = new URL(request.url!, 'http://localhost').pathname;
    const route = [...routes].find((route) =>
      route.kind === 'prefix'
        ? path.startsWith(route.path)
        : path === route.path,
    );
    if (route) await route.handler(request, response);
    else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', resolve),
  );
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('No test listener');
  const base = `http://127.0.0.1:${address.port}`;
  cleanup.push(async () => {
    for (const dispose of disposers.splice(0).reverse()) dispose();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    Object.assign(providers, original);
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path: string, body?: unknown) =>
    fetch(
      base + path,
      body === undefined
        ? undefined
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          },
    );
  return {
    base,
    request,
    synthesized,
    dispose() {
      for (const dispose of disposers.splice(0).reverse()) dispose();
    },
  };
}

test.each([
  'edge-tts',
  'index-tts2',
  'cosyvoice',
  'gpt-sovits',
  'google-cloud-tts',
])(
  '%s retains short audio and ordered progressive playback',
  async (provider) => {
    const f = await fixture();
    const short = await f.request('/dsh-tts-api/speak', {
      provider,
      text: '短句。',
    });
    expect(short.status).toBe(200);
    const single = await short.json();
    expect(await (await f.request(single.url)).text()).toBe('短句。');

    const text = '这是一段用于检查分段播放顺序的长文本。'.repeat(100);
    const response = await f.request('/dsh-tts-api/speak', {
      provider,
      text,
    });
    expect(response.status).toBe(200);
    const job = await response.json();
    const urls: string[] = [...job.chunks];
    expect(job.jobId).toBeTruthy();
    while (urls.length < job.total) {
      const next = await (
        await f.request(`/dsh-tts-api/chunks?job=${job.jobId}`)
      ).json();
      expect(next.index).toBe(urls.length);
      urls.push(next.url);
    }
    const audio = await Promise.all(
      urls.map(async (url) =>
        Buffer.from(await (await f.request(url)).arrayBuffer()).toString(
          'utf8',
        ),
      ),
    );
    expect(audio.join('')).toBe(text);
    expect(f.synthesized.every((call) => call.provider === provider)).toBe(
      true,
    );
  },
);

test('removed or unknown providers cannot synthesize through the default engine, including long texts', async () => {
  const f = await fixture();
  for (const provider of ['rvc', 'unknown-provider']) {
    for (const text of ['短句。', '长文本。'.repeat(100)]) {
      const response = await f.request('/dsh-tts-api/speak', {
        provider,
        text,
      });
      expect(response.status).toBe(400);
    }
  }
  expect(f.synthesized).toEqual([]);
  for (const path of [
    '/rvc-files',
    '/rvc-config',
    '/rvc-packs-installed',
    '/rvc-next?job=missing',
  ]) {
    expect((await f.request('/dsh-tts-api' + path)).status).toBe(404);
  }
});

test('cancelling a long read drops its job, and disposal unregisters the playback routes', async () => {
  const f = await fixture();
  const response = await f.request('/dsh-tts-api/speak', {
    provider: 'edge-tts',
    text: '取消后不应继续处理更多段落。'.repeat(100),
  });
  const job = await response.json();
  const cancel = await (
    await f.request(`/dsh-tts-api/chunks?job=${job.jobId}&cancel=1`)
  ).json();
  expect(cancel.cancelled).toBe(true);
  const after = f.synthesized.length;
  expect(
    await (await f.request(`/dsh-tts-api/chunks?job=${job.jobId}`)).json(),
  ).toMatchObject({ done: true, gone: true });
  expect(f.synthesized.length).toBe(after);
  f.dispose();
  expect(
    (await f.request('/dsh-tts-api/speak', { text: '已卸载。' })).status,
  ).toBe(404);
});
