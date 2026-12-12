import { z } from 'zod';
import { join } from 'node:path';
import { readJson, writePrivate, type Store } from './store.js';
import type { Delivery, EventInput, Settings } from './types.js';

export const WEBHOOK = '/plutocrown-miloco/webhook';
const configurations = new Map<string, Promise<unknown>>();
const configSchema = z.looseObject({
  agent: z.record(z.string(), z.unknown()).default({}),
});
const keySchema = z
  .string()
  .regex(/^[a-zA-Z0-9_.:-]{1,153}$/, '需要稳定的事件幂等键。');
const webhookSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('get_trace') }),
  z.object({
    action: z.literal('agent'),
    payload: z.object({
      message: z
        .string()
        .max(20_000)
        .refine((value) => Boolean(value.trim()), '无效的事件内容。'),
      idempotencyKey: z.unknown().optional(),
      traceId: z.unknown().optional(),
      lane: z.string().max(100).optional(),
      sessionKey: z.string().max(200).optional(),
      timeoutMs: z.int().positive().optional(),
      deliver: z
        .unknown()
        .refine((value) => value !== true, '当前接入不支持 IM 通道投递。')
        .optional(),
      resolveTarget: z
        .unknown()
        .refine((value) => !value, '当前接入不支持 IM 通道投递。')
        .optional(),
    }),
  }),
]);

const endpoint = z
  .url({ protocol: /^https?$/ })
  .transform((value) => new URL(value))
  .refine(
    (url) =>
      url.pathname === WEBHOOK &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    `地址必须使用 http(s) 并以 ${WEBHOOK} 结尾。`,
  );
const webhookConfig = z.object({
  agent: z.object({
    platform: z.literal(''),
    webhook_url: endpoint,
    auth_bearer: z.string(),
  }),
});

/** Only report a local configuration that points back to this profile. */
export async function configuredWebhook(
  settings: Settings,
): Promise<string | null> {
  const config = await readJson<unknown>(
    join(settings.home, 'config.json'),
    null,
  ).catch(() => null);
  const result = webhookConfig.safeParse(config);
  return result.success && result.data.agent.auth_bearer === settings.pushToken
    ? result.data.agent.webhook_url.href
    : null;
}

/** Configure Miloco's built-in WebhookAdapter; never install executable code. */
export async function configureWebhook(store: Store, webhookUrl: unknown) {
  const url = endpoint.parse(webhookUrl);
  const settings = await store.settings();
  if (!settings.pushEnabled) throw new Error('请先保存并开启事件推送。');
  const previous = configurations.get(settings.home) ?? Promise.resolve();
  const operation = previous
    .catch(() => {})
    .then(async () => {
      const file = join(settings.home, 'config.json');
      const parsed = configSchema.safeParse(await readJson(file, null));
      if (!parsed.success) throw new Error('指定目录没有有效的 Miloco 配置。');
      const config = parsed.data,
        agent = config.agent;
      const changed =
        agent.platform !== '' ||
        agent.webhook_url !== url.href ||
        agent.auth_bearer !== settings.pushToken;
      if (changed) {
        const backup = join(
          settings.home,
          'dsh-webhook',
          'previous-config.json',
        );
        if (!(await readJson(backup, null))) await writePrivate(backup, config);
        await writePrivate(file, {
          ...config,
          agent: {
            ...agent,
            platform: '',
            webhook_url: url.href,
            auth_bearer: settings.pushToken,
          },
        });
      }
      return {
        installed: true,
        restartRequired: changed,
        message: changed
          ? '原生事件推送已配置，请重启 Miloco 后生效。'
          : '原生事件推送配置已是最新。',
      };
    });
  configurations.set(settings.home, operation);
  try {
    return await operation;
  } finally {
    if (configurations.get(settings.home) === operation)
      configurations.delete(settings.home);
  }
}

export interface NativeResult {
  code: number;
  message: string;
  data?: unknown;
}
export type WebhookRequest =
  { kind: 'agent'; event: EventInput } | { kind: 'trace' };
export function parseWebhook(value: unknown): WebhookRequest {
  const request = webhookSchema.parse(value);
  if (request.action === 'get_trace') return { kind: 'trace' };
  const p = request.payload;
  // Source sessions record provenance; only DSH settings choose the delivery target.
  const key = keySchema.parse(p.idempotencyKey ?? p.traceId);
  return {
    kind: 'agent',
    event: {
      id: 'miloco-' + key,
      text: p.message,
      lane: p.lane,
      sourceSession: p.sessionKey,
      timeoutMs: p.timeoutMs,
    },
  };
}
export function nativeResult(result: Delivery): NativeResult {
  return {
    code: 0,
    message: '',
    data: {
      runId: result.id,
      status:
        result.status === 'completed'
          ? 'ok'
          : result.status === 'failed'
            ? 'error'
            : 'timeout',
      ...(result.reply ? { reply: result.reply } : {}),
    },
  };
}
