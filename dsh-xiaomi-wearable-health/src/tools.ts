import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { PACKAGE, type HostContext, type Tool } from './types.js';
import type { HealthService } from './service.js';
export const name = 'plutocrown-xiaomi-wearable-health-tools';
export const inject = ['tools', 'skills', 'plutocrownWearableHealth'];
export function createTool(service: HealthService): Tool {
  return {
    name: 'wearable_health',
    timeoutMs: 95_000,
    description:
      '只读查询小米运动健康连接状态、最近同步心率或睡眠历史。先加载 wearable-health；不是实时测量，不返回账号凭据。',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          enum: ['status', 'latest-heart-rate', 'sleep'],
        },
        days: {
          type: 'integer',
          minimum: 1,
          maximum: 7,
          description: '仅 sleep 使用，默认最近 3 个日历日。',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: async ({ command, days }, execution) =>
      JSON.stringify(await service.query(command, days, execution.signal)),
  };
}
export async function apply(ctx: HostContext): Promise<void> {
  const service = ctx.get('plutocrownWearableHealth');
  if (!service) throw new Error('请先启用小米穿戴健康主插件。');
  let disposed = false;
  ctx.on('dispose', () => {
    disposed = true;
  });
  const path = fileURLToPath(
    new URL('../skills/wearable-health/SKILL.md', import.meta.url),
  );
  const content = await readFile(path, 'utf8');
  if (disposed) return;
  ctx.effect(() =>
    ctx.skills.register({
      name: 'wearable-health',
      description:
        '查询小米运动健康同步心率和睡眠，辨别时间、新旧数据和未连接状态。',
      source: PACKAGE,
      path,
      content,
      resourceBase: { kind: 'directory', path: dirname(path) },
    }),
  );
  ctx.effect(() => ctx.tools.register(createTool(service)));
}
