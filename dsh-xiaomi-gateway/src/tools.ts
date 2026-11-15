import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GatewayTool, HostContext } from './types.js';
import type { GatewayAgent } from './agent.js';

export const name = 'plutocrown-xiaomi-gateway-tools';
export const inject = ['tools', 'skills', 'plutocrownGateway'];
export function createTool(
  service: GatewayAgent,
  lifetime: AbortSignal,
): GatewayTool {
  return {
    name: 'xiaomi_gateway',
    timeoutMs: 95_000,
    description:
      '只读查询小米中枢极客版设备、规则图、变量和日志，校验或导出已有规则与本地备份。先加载 xiaomi-gateway；不修改、启停规则或控制设备。',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          enum: [
            'status',
            'connect',
            'rules.list',
            'rules.get',
            'rules.validate',
            'rules.export',
            'devices.list',
            'devices.spec',
            'variables.scopes',
            'variables.list',
            'variables.get',
            'logs',
            'backup.export',
          ],
        },
        id: {
          type: 'string',
          description: '规则 ID；variables.get 时为变量 ID。',
        },
        scope: {
          type: 'string',
          description: '从 variables.scopes 取得的真实作用域。',
        },
        urn: {
          type: 'string',
          description: 'devices.spec 使用设备清单返回的真实 URN。',
        },
        maxBlocks: {
          type: 'integer',
          minimum: 1,
          maximum: 5,
          description: 'logs 的扫描块上限，默认 2。',
        },
        tail: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'logs 返回的最新记录数上限，默认 50。',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: async (args, execution) =>
      JSON.stringify(
        await service.query(
          args,
          AbortSignal.any([lifetime, execution.signal]),
        ),
      ),
  };
}
export async function apply(ctx: HostContext): Promise<void> {
  const service = ctx.get('plutocrownGateway');
  if (!service) throw new Error('请先启用小米网关主插件。');
  const lifetime = new AbortController();
  ctx.on('dispose', () => lifetime.abort());
  const path = fileURLToPath(
    new URL('../skills/xiaomi-gateway/SKILL.md', import.meta.url),
  );
  const content = await readFile(path, 'utf8');
  if (lifetime.signal.aborted) return;
  ctx.effect(() =>
    ctx.skills.register({
      name: 'xiaomi-gateway',
      description:
        '只读查询、解释、排查和导出小米中枢极客版规则，区分米家 App 与 Miloco 自动化。',
      source: '@plutocrown/dsh-xiaomi-gateway',
      path,
      content,
      resourceBase: { kind: 'directory', path: dirname(path) },
    }),
  );
  ctx.effect(() => ctx.tools.register(createTool(service, lifetime.signal)));
}
