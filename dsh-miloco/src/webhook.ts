import { join } from 'node:path';
import { readJson, writePrivate, type Store } from './store.js';
import type { Delivery, EventInput } from './types.js';

export const WEBHOOK = '/plutocrown-miloco/webhook';
const configurations = new Map<string, Promise<unknown>>();
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Configure Miloco's built-in WebhookAdapter; never install executable code. */
export async function configureWebhook(store: Store, webhookUrl: unknown) {
  if (typeof webhookUrl !== 'string') throw new Error('需要 Miloco 可访问的 DSH webhook 地址。');
  const url = new URL(webhookUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== WEBHOOK || url.username || url.password || url.search || url.hash) throw new Error(`地址必须使用 http(s) 并以 ${WEBHOOK} 结尾。`);
  const settings = await store.settings();
  if (!settings.pushEnabled) throw new Error('请先保存并开启事件推送。');
  const previous = configurations.get(settings.home) ?? Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const file = join(settings.home, 'config.json');
    const config = await readJson<Record<string, unknown> | null>(file, null);
    if (!object(config) || config.agent !== undefined && !object(config.agent)) throw new Error('指定目录没有有效的 Miloco 配置。');
    const agent = object(config.agent) ? config.agent : {};
    const changed = agent.platform !== '' || agent.webhook_url !== url.href || agent.auth_bearer !== settings.pushToken;
    if (changed) {
      const backup = join(settings.home, 'dsh-webhook', 'previous-config.json');
      if (!await readJson(backup, null)) await writePrivate(backup, config);
      await writePrivate(file, { ...config, agent: { ...agent, platform: '', webhook_url: url.href, auth_bearer: settings.pushToken } });
    }
    return { installed: true, restartRequired: changed, message: changed ? '原生事件推送已配置，请重启 Miloco 后生效。' : '原生事件推送配置已是最新。' };
  });
  configurations.set(settings.home, operation);
  try { return await operation; } finally { if (configurations.get(settings.home) === operation) configurations.delete(settings.home); }
}

export interface NativeResult { code: number; message: string; data?: unknown }
export type WebhookRequest = { kind: 'agent'; event: EventInput } | { kind: 'trace' };
export function parseWebhook(value: unknown): WebhookRequest {
  if (!object(value)) throw new Error('无效的事件请求。');
  if (value.action === 'get_trace') return { kind: 'trace' };
  if (value.action !== 'agent' || !object(value.payload)) throw new Error('不支持的 Miloco webhook 操作。');
  const p = value.payload;
  // A source session is provenance, never permission to choose a DSH session or IM channel.
  if (p.deliver === true || p.resolveTarget) throw new Error('当前接入不支持 IM 通道投递。');
  const key = p.idempotencyKey ?? p.traceId;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_.:-]{1,153}$/.test(key)) throw new Error('需要稳定的事件幂等键。');
  if (p.timeoutMs !== undefined && (!Number.isSafeInteger(p.timeoutMs) || Number(p.timeoutMs) <= 0)) throw new Error('无效的事件等待时间。');
  if (p.sessionKey !== undefined && (typeof p.sessionKey !== 'string' || p.sessionKey.length > 200)) throw new Error('无效的来源会话。');
  return { kind: 'agent', event: validateEvent({ id: 'miloco-' + key, text: p.message, lane: p.lane, sourceSession: p.sessionKey, timeoutMs: p.timeoutMs }) };
}
function validateEvent(input: Record<string, unknown>): EventInput {
  if (typeof input.id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,160}$/.test(input.id) || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 20_000) throw new Error('无效的事件 ID 或内容。');
  if (input.lane !== undefined && (typeof input.lane !== 'string' || input.lane.length > 100)) throw new Error('无效的事件通道。');
  return input as unknown as EventInput;
}
export function nativeResult(result: Delivery): NativeResult {
  return { code: 0, message: '', data: { runId: result.id,
    status: result.status === 'completed' ? 'ok' : result.status === 'failed' ? 'error' : 'timeout',
    ...(result.reply ? { reply: result.reply } : {}),
  } };
}
