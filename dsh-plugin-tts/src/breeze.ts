import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { registerProvider } from './providers.js';
import {
  hostErr,
  readRequestText,
  writeJson,
  writeRouteError,
} from './http.js';
import {
  loadHostServiceSettings,
  saveHostServiceSettings,
} from './store.js';

export const BREEZE_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:7891',
  refAudio: '',
  refText: '',
  instruction: '',
  cfgScale: null as number | null,
  seed: null as number | null,
  maxTokens: null as number | null,
};
const configSchema = z
  .object({
    baseUrl: z.url({ protocol: /^https?$/ }).refine((value) => {
      const url = new URL(value);
      return !url.username && !url.password && !url.search && !url.hash;
    }, 'Breeze 服务地址不能包含账号、查询参数或片段。'),
    refAudio: z.string(),
    refText: z.string(),
    instruction: z.string(),
    cfgScale: z.number().nullable(),
    seed: z.int().nullable(),
    maxTokens: z.int().positive().nullable(),
  })
  .refine(
    (value) =>
      Boolean(value.refAudio.trim()) === Boolean(value.refText.trim()),
    '自定义参考音频和对应文本需要一起填写。',
  );
export type BreezeConfig = z.infer<typeof configSchema>;
const healthSchema = z.object({
  ready: z.boolean(),
  busy: z.boolean(),
  engine: z.literal('breeze-mlx'),
  model: z.string(),
  profile_id: z.string(),
  defaults: z.object({
    has_reference: z.boolean(),
    cfg_scale: z.number(),
    seed: z.int(),
    max_tokens: z.int().positive(),
  }),
});
export type BreezeStatus = z.infer<typeof healthSchema>;
export function breezeConfig(custom: unknown = {}): BreezeConfig {
  const overrides = z.record(z.string(), z.unknown()).parse(custom ?? {});
  return configSchema.parse({
    ...BREEZE_DEFAULTS,
    ...loadHostServiceSettings('breeze'),
    ...overrides,
  });
}
const endpoint = (base: string, path: string) =>
  base.replace(/\/+$/, '') + path;
export async function breezeHealth(
  config: BreezeConfig,
  transport: typeof fetch = fetch,
) {
  try {
    const response = await transport(endpoint(config.baseUrl, '/health'), {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const health = healthSchema.parse(await response.json());
    if (!health.ready) throw new Error('Breeze model is not ready');
    return health;
  } catch {
    throw hostErr(
      '无法连接 Breeze；请先启动独立服务并确认模型已加载。',
      'host.breezeUnreachable',
      {},
    );
  }
}
export async function synthesizeBreeze(
  text: string,
  _voice: string,
  _prosody: unknown,
  custom: unknown,
  transport: typeof fetch = fetch,
): Promise<string> {
  const config = breezeConfig(custom);
  const payload = {
    input: text,
    response_format: 'wav',
    stream: false,
    ...(config.refAudio
      ? { ref_audio: config.refAudio, ref_text: config.refText }
      : {}),
    ...(config.instruction ? { instruct: config.instruction } : {}),
    ...(config.cfgScale === null ? {} : { cfg_scale: config.cfgScale }),
    ...(config.seed === null ? {} : { seed: config.seed }),
    ...(config.maxTokens === null ? {} : { max_tokens: config.maxTokens }),
  };
  let response: Response;
  try {
    response = await transport(
      endpoint(config.baseUrl, '/v1/audio/speech'),
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(300_000),
      },
    );
  } catch {
    throw hostErr(
      'Breeze 请求失败，请检查独立服务和网络。',
      'host.breezeUnreachable',
      {},
    );
  }
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as {
      detail?: unknown;
    } | null;
    const detail =
      typeof error?.detail === 'string'
        ? error.detail.slice(0, 300)
        : `HTTP ${response.status}`;
    throw hostErr(`Breeze 合成失败：${detail}`, 'host.breezeFailed', {});
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (
    audio.length <= 44 ||
    audio.toString('ascii', 0, 4) !== 'RIFF' ||
    audio.toString('ascii', 8, 12) !== 'WAVE'
  )
    throw hostErr(
      'Breeze 未返回有效的 WAV 音频。',
      'host.breezeNoAudio',
      {},
    );
  const path = join(tmpdir(), `dsh-tts-breeze-${randomUUID()}.wav`);
  await writeFile(path, audio, { mode: 0o600, flag: 'wx' });
  return path;
}
interface Context {
  get(name: 'webServer'): {
    register(route: {
      kind: 'exact';
      path: string;
      handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
    }): () => void;
  };
  effect(setup: () => () => void, name?: string): unknown;
}
export function registerBreezeRoutes(ctx: Context): void {
  const web = ctx.get('webServer');
  const addressSchema = z.object({
    baseUrl: z.url({ protocol: /^https?$/ }),
  });
  for (const [path, handler] of [
    [
      '/breeze-config',
      async () => ({
        breeze: {
          baseUrl:
            loadHostServiceSettings('breeze').baseUrl ||
            BREEZE_DEFAULTS.baseUrl,
        },
      }),
    ],
    [
      '/breeze-config-save',
      async (req: IncomingMessage) => {
        const body = await readRequestText(req, 8192);
        const input = z
          .strictObject({ breeze: addressSchema })
          .parse(JSON.parse(body));
        breezeConfig(input.breeze);
        return { breeze: saveHostServiceSettings('breeze', input.breeze) };
      },
    ],
    ['/breeze-status', async () => breezeHealth(breezeConfig())],
  ] as const) {
    ctx.effect(
      () =>
        web.register({
          kind: 'exact',
          path: '/dsh-tts-api' + path,
          async handler(req, res) {
            if (req.method !== (path.endsWith('-save') ? 'POST' : 'GET')) {
              writeJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            try {
              writeJson(res, 200, await handler(req));
            } catch (error) {
              writeRouteError(res, error);
            }
          },
        }),
      `dsh-plugin-tts: ${path}`,
    );
  }
}
registerProvider('breeze', { synthesizeShort: synthesizeBreeze });
