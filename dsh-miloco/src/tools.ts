import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { runCommand, validateArguments } from './backend.js';
export { validateArguments } from './backend.js';
import { dirname } from 'node:path';
import type { HostContext, MilocoService, Tool } from './types.js';

export const name = 'plutocrown-miloco-tools';
export const inject = ['tools', 'skills', 'plutocrownMiloco'];
export function createTools(service: MilocoService): Tool[] {
  const output: Tool['output'] = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] };
  return [{ name: 'miloco_cli', description: '查询或控制米家设备，先加载 miloco-devices。使用真实 DID 和 spec，保留 args 数组兼容入口，直接调用 HTTP 后端，不启动 CLI。',
    parameters: { type: 'object', properties: { args: { type: 'array', items: { type: 'string' } } }, required: ['args'], additionalProperties: false }, output,
    async execute({ args }, execution) {
      validateArguments(args);
      const settings = await service.settings();
      if (settings.readOnly && ['control', 'action', 'trigger'].includes(args[1])) throw new Error('当前为只读模式，请在 Miloco 设置中开启设备控制。');
      return JSON.stringify(await runCommand(service.request.bind(service), args, execution.signal));
    } },
  { name: 'mihome_automation', timeoutMs: 180_000, description: '读取米家 App 的真实自动化与条件目录，或给既有规则补灯开启前提。先加载 mihome-automation；写后回读验证。',
    parameters: { type: 'object', properties: { command: { type: 'string', enum: ['list', 'catalog', 'ensure-lamp-condition'] }, scene_id: { type: 'string' }, lamp_did: { type: 'string' }, dry_run: { type: 'boolean' } }, required: ['command'], additionalProperties: false }, output,
    async execute({ command, scene_id, lamp_did, dry_run }, execution) {
      if (!['list', 'catalog', 'ensure-lamp-condition'].includes(String(command))) throw new Error('未知的自动化命令。');
      if (dry_run !== undefined && typeof dry_run !== 'boolean') throw new Error('dry_run 必须是布尔值。');
      const settings = await service.settings();
      if (settings.readOnly && command === 'ensure-lamp-condition' && dry_run !== true) throw new Error('当前为只读模式；可用 dry_run 预览。');
      const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
      if (command === 'ensure-lamp-condition' && (!identifier(scene_id) || !identifier(lamp_did))) throw new Error('需要真实的 scene_id 和 lamp_did。');
      if (lamp_did !== undefined && !identifier(lamp_did)) throw new Error('无效的 lamp_did。');
      return JSON.stringify(await service.automation({ command: String(command), scene_id: scene_id as string | undefined, lamp_did: lamp_did as string | undefined, dry_run: dry_run as boolean | undefined }, execution.signal));
    } }];
}
export async function apply(ctx: HostContext): Promise<void> {
  const service = ctx.get('plutocrownMiloco');
  if (!service) throw new Error('请先启用 @plutocrown/dsh-miloco bundle。');
  let disposed = false;
  const lifetime = new AbortController();
  ctx.on('dispose', () => { disposed = true; lifetime.abort(); });
  const skills = await Promise.all(['miloco-devices', 'mihome-automation'].map(async skill => {
    const path = fileURLToPath(new URL(`../skills/${skill}/SKILL.md`, import.meta.url));
    return { name: skill, description: skill === 'miloco-devices' ? '米家设备查询、属性与动作、手动场景。' : '米家真实自动化读取与既有规则受控更新。', source: '@plutocrown/dsh-miloco', path, content: await readFile(path, 'utf8'), resourceBase: { kind: 'directory' as const, path: dirname(path) } };
  }));
  if (disposed) return;
  const scoped: MilocoService = { directory: service.directory, settings: service.settings.bind(service),
    request: (method, path, body, signal) => service.request(method, path, body, AbortSignal.any([lifetime.signal, signal])),
    automation: (args, signal) => service.automation(args, AbortSignal.any([lifetime.signal, signal])) };
  for (const tool of createTools(scoped)) ctx.effect(() => ctx.tools.register(tool));
  for (const skill of skills) ctx.effect(() => ctx.skills.register(skill));
}
