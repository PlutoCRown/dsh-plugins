import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { runCommand, validateArguments } from './backend.js';
import { automationSchema } from './automation.js';
export { validateArguments } from './backend.js';
import { historyDirectory } from './store.js';
import { dirname } from 'node:path';
import type { HostContext, MilocoService, Tool } from './types.js';

export const name = 'plutocrown-miloco-tools';
export const inject = ['tools', 'skills', 'plutocrownMiloco'];
export function createTools(service: MilocoService): Tool[] {
  const output: Tool['output'] = {
    schema: { type: 'string' },
    render: (_args, value) => [{ type: 'text', text: value }],
  };
  return [
    {
      name: 'miloco_cli',
      description:
        '查询或控制米家设备、只读查询 Miloco 任务和规则触发历史，先加载 miloco-devices。使用真实 DID、spec 和规则 ID。',
      parameters: {
        type: 'object',
        properties: { args: { type: 'array', items: { type: 'string' } } },
        required: ['args'],
        additionalProperties: false,
      },
      output,
      async execute({ args }, execution) {
        validateArguments(args);
        const settings = await service.settings();
        if (
          settings.readOnly &&
          ['control', 'action', 'trigger'].includes(args[1])
        )
          throw new Error('当前为只读模式，请在 Miloco 设置中开启设备控制。');
        return JSON.stringify(
          await runCommand(
            service.request.bind(service),
            args,
            execution.signal,
          ),
        );
      },
    },
    {
      name: 'mihome_automation',
      timeoutMs: 180_000,
      description:
        '读取米家 App 的真实自动化与条件目录，或给既有规则补灯开启前提。先加载 mihome-automation；写后回读验证。',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            enum: ['list', 'catalog', 'ensure-lamp-condition'],
          },
          scene_id: { type: 'string' },
          lamp_did: { type: 'string' },
          dry_run: { type: 'boolean' },
        },
        required: ['command'],
        additionalProperties: false,
      },
      output,
      async execute(input, execution) {
        const args = automationSchema.parse(input);
        const settings = await service.settings();
        if (
          settings.readOnly &&
          args.command === 'ensure-lamp-condition' &&
          args.dry_run !== true
        )
          throw new Error('当前为只读模式；可用 dry_run 预览。');
        return JSON.stringify(await service.automation(args, execution.signal));
      },
    },
  ];
}
export async function apply(ctx: HostContext): Promise<void> {
  const service = ctx.get('plutocrownMiloco');
  if (!service) throw new Error('请先启用 @plutocrown/dsh-miloco bundle。');
  let disposed = false;
  const lifetime = new AbortController();
  ctx.on('dispose', () => {
    disposed = true;
    lifetime.abort();
  });
  const descriptions = {
    'miloco-devices':
      '米家设备查询、属性与动作、手动场景、Miloco 任务状态和规则触发历史。',
    'mihome-automation': '米家真实自动化读取与既有规则受控更新。',
    'miloco-event-history':
      '查询智能家居历史事件、房间有人无人变化、在场时长、手环醒来时间和网关事件，按日期或房间搜索本地日志。',
  };
  const directory = historyDirectory(service.directory);
  const skills = await Promise.all(
    Object.entries(descriptions).map(async ([skill, description]) => {
      const path = fileURLToPath(
        new URL(`../skills/${skill}/SKILL.md`, import.meta.url),
      );
      const content = await readFile(path, 'utf8');
      return {
        name: skill,
        description,
        source: '@plutocrown/dsh-miloco',
        path,
        content: content.replace(
          '{{EVENT_HISTORY_DIR}}',
          () => `'${directory.replaceAll("'", "'\\''")}'`,
        ),
        resourceBase: { kind: 'directory' as const, path: dirname(path) },
      };
    }),
  );
  if (disposed) return;
  const scoped: MilocoService = {
    directory: service.directory,
    settings: service.settings.bind(service),
    request: (method, path, body, signal) =>
      service.request(
        method,
        path,
        body,
        AbortSignal.any([lifetime.signal, signal]),
      ),
    automation: (args, signal) =>
      service.automation(args, AbortSignal.any([lifetime.signal, signal])),
  };
  for (const tool of createTools(scoped))
    ctx.effect(() => ctx.tools.register(tool));
  for (const skill of skills) ctx.effect(() => ctx.skills.register(skill));
}
