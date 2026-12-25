import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GatewayTool, HostContext } from './types.js';
import { writeMethods } from './automation.js';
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
export function createAutomationTool(
  service: GatewayAgent,
  lifetime: AbortSignal,
): GatewayTool {
  return {
    name: 'xiaomi_gateway_automation',
    description:
      '预览和提交米家中枢极客版自动化与变量变更。先加载 xiaomi-gateway-automation。除 apply 外均只读预览，提交使用同会话的 planId，自动备份并回读。',
    timeoutMs: 95000,
    parameters: {
      type: 'object',
      required: ['command'],
      additionalProperties: false,
      properties: {
        command: {
          type: 'string',
          enum: [...Object.keys(writeMethods), 'apply'],
        },
        planId: {
          type: 'string',
          description: '仅 apply 需要，使用最近一次预览返回的一次性 ID。',
        },
        id: {
          type: 'string',
          description: '已有规则或变量的 ID。创建规则时可省略。',
        },
        name: { type: 'string', description: '创建或重命名时填写。' },
        scope: {
          type: 'string',
          description: '变量所属的 global 或 R 加规则 ID。',
        },
        value: {
          anyOf: [{ type: 'number' }, { type: 'string' }],
          description: '变量初始值或新值。',
        },
        autoLayout: {
          type: 'boolean',
          description: '仅更新规则时可指定。默认自动排列。',
        },
        nodes: {
          type: 'array',
          description:
            '创建或更新时提供完整规则图。节点用 outputs 连接到目标节点的输入端口。',
          items: {
            type: 'object',
            required: ['id', 'type', 'cfg'],
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              type: { type: 'string' },
              cfg: {
                type: 'object',
                properties: { name: { type: 'string' } },
                required: ['name'],
                additionalProperties: true,
              },
              props: { type: 'object', additionalProperties: true },
              inputs: { type: 'object', additionalProperties: true },
              outputs: {
                type: 'object',
                additionalProperties: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: async (args, execution) =>
      JSON.stringify(
        await service.automate(
          args,
          AbortSignal.any([lifetime, execution.signal]),
          execution.agent?.session.id ?? '',
        ),
      ),
  };
}
export async function apply(ctx: HostContext): Promise<void> {
  const service = ctx.get('plutocrownGateway');
  if (!service) throw new Error('请先启用小米网关主插件。');
  const lifetime = new AbortController();
  ctx.on('dispose', () => lifetime.abort());
  const skills = await Promise.all(
    Object.entries({
      'xiaomi-gateway':
        '只读查询、解释、排查和导出小米中枢极客版规则，区分米家 App 与 Miloco 自动化。',
      'xiaomi-gateway-automation':
        '用自然语言创建、编辑、启停或删除米家中枢网关极客版自动化，管理全局和局部变量，校验、预览、备份和回读。',
    }).map(async ([skill, description]) => {
      const path = fileURLToPath(
        new URL(`../skills/${skill}/SKILL.md`, import.meta.url),
      );
      return {
        name: skill,
        description,
        source: '@plutocrown/dsh-xiaomi-gateway',
        path,
        content: await readFile(path, 'utf8'),
        resourceBase: { kind: 'directory' as const, path: dirname(path) },
      };
    }),
  );
  if (lifetime.signal.aborted) return;
  for (const skill of skills) ctx.effect(() => ctx.skills.register(skill));
  ctx.effect(() => ctx.tools.register(createTool(service, lifetime.signal)));
  ctx.effect(() =>
    ctx.tools.register(createAutomationTool(service, lifetime.signal)),
  );
}
