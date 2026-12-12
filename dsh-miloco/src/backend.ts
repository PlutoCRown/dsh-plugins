import { logOptions, readLogs, readTasks } from './records.js';
import { z } from 'zod';
import { join } from 'node:path';
import { readJson } from './store.js';
import type { Settings } from './types.js';
export type Json = Record<string, any>;
export class Backend {
  constructor(
    private settings: () => Promise<Settings>,
    private transport: typeof fetch = fetch,
  ) {}
  async request(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    signal: AbortSignal,
    timeoutMs = 30_000,
  ): Promise<any> {
    const settings = await this.settings();
    const config = await readJson<{
      server?: { url?: string; token?: string };
    }>(join(settings.home, 'config.json'), {});
    if (!config.server?.url || !config.server.token)
      throw new Error('Miloco 尚未配置，请检查数据目录并完成授权。');
    const base = new URL(config.server.url);
    if (
      !['http:', 'https:'].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      throw new Error('Miloco 后端地址无效。');
    const url = new URL(path, base);
    if (url.origin !== base.origin || !url.pathname.startsWith('/api/'))
      throw new Error('无效的 Miloco 接口。');
    let response: Response;
    try {
      response = await this.transport(url, {
        method,
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${config.server.token}`,
          ...(body === undefined
            ? {}
            : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
    } catch {
      throw new Error(
        signal.aborted
          ? 'Miloco 调用已取消。'
          : '无法连接 Miloco 后端，请检查服务和网络。',
      );
    }
    if (!response.ok)
      throw new Error(
        `Miloco 请求失败（HTTP ${response.status}），请检查后端连接。`,
      );
    let value: unknown;
    try {
      value = await response.json();
    } catch {
      throw new Error('Miloco 返回了无效响应。');
    }
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      'code' in value
    ) {
      if (value.code !== 0)
        throw new Error('Miloco 未接受该操作，请检查设备状态与参数。');
      return (value as Json).data;
    }
    return value;
  }
}
const argumentsSchema = z
  .array(
    z
      .string()
      .max(8000)
      .refine((value) => !value.includes('\0')),
  )
  .min(2)
  .max(80);
export function validateArguments(
  args: unknown,
): asserts args is string[] {
  const result = argumentsSchema.safeParse(args);
  if (!result.success) throw new Error('需要有效的命令参数数组。');
  const [group, command] = result.data;
  const commands: Record<string, string[]> = {
    account: ['status'],
    task: ['list'],
    rule: ['logs'],
    device: [
      'list',
      'spec',
      'catalog',
      'props',
      'refresh',
      'control',
      'action',
    ],
    scene: ['list', 'trigger'],
  };
  if (!commands[group!]?.includes(command!))
    throw new Error('不支持此 Miloco 命令。');
}
const inferred = (value: string): unknown =>
  value.toLowerCase() === 'true'
    ? true
    : value.toLowerCase() === 'false'
      ? false
      : value.trim() && Number.isFinite(Number(value))
        ? Number(value)
        : value;
function iidFor(device: Json, raw: string, prefix?: string): string {
  const key = raw.replace(/\([^)]*\)\s*$/, ''),
    spec: Json = device.spec ?? {};
  const [name, desc] = key.split('@');
  const candidates = /^(prop|action)\.\d+\.\d+$/.test(key)
    ? [key]
    : Object.entries(spec)
        .filter(
          ([, entry]) =>
            (entry as Json).type_name === name &&
            (desc === undefined ||
              String((entry as Json).service_description ?? '').replace(
                /\s+/g,
                '_',
              ) === desc),
        )
        .map(([iid]) => iid);
  if (
    candidates.length !== 1 ||
    !Object.hasOwn(spec, candidates[0]) ||
    (prefix && !candidates[0].startsWith(prefix + '.'))
  )
    throw new Error(
      '属性或动作不明确，请读取 device spec 并使用真实 IID。',
    );
  return candidates[0];
}
export function propertyValue(spec: Json, raw: string): unknown {
  let value = inferred(raw);
  if (spec.format === 'bool') {
    if (['true', '1', 'on', 'yes'].includes(raw.toLowerCase()))
      value = true;
    else if (['false', '0', 'off', 'no'].includes(raw.toLowerCase()))
      value = false;
    else throw new Error('此属性需要布尔值。');
  } else if (/^(u?int\d*|float|double)$/.test(String(spec.format))) {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      (/int/.test(spec.format) && !Number.isInteger(value))
    )
      throw new Error('此属性需要有效数值。');
  }
  if (spec.access !== undefined) {
    const access = Array.isArray(spec.access)
      ? spec.access
      : String(spec.access);
    if (!access.includes('write') && !access.includes('w'))
      throw new Error('此属性不可写。');
  }
  if (
    Array.isArray(spec.value_list) &&
    spec.value_list.length &&
    !spec.value_list.some((entry: Json) => entry.value === value)
  )
    throw new Error('取值不在设备枚举中。');
  if (Array.isArray(spec.value_range) && spec.value_range.length >= 2) {
    const [min, max, step] = spec.value_range;
    if (
      typeof value !== 'number' ||
      value < min ||
      value > max ||
      (step > 0 &&
        Math.abs((value - min) / step - Math.round((value - min) / step)) >
          1e-6)
    )
      throw new Error('取值超出设备范围或步长。');
  }
  return value;
}
export async function runCommand(
  request: Backend['request'],
  args: string[],
  signal: AbortSignal,
): Promise<unknown> {
  const [group, command, ...raw] = args;
  const rest = raw.filter((value) => value !== '--pretty');
  const get = (path: string) => request('GET', path, undefined, signal),
    post = (path: string, body?: unknown) =>
      request('POST', path, body, signal);
  if (group === 'task' && command === 'list') {
    if (raw.length) throw new Error('任务列表不接受额外参数。');
    return readTasks({ request }, signal);
  }
  if (group === 'rule' && command === 'logs')
    return readLogs({ request }, logOptions(raw), signal);
  if (group === 'account') {
    if (rest.length) throw new Error('账号状态不接受额外参数。');
    return get('/api/miot/status');
  }
  if (group === 'scene') {
    if (command === 'list' && !rest.length)
      return { scenes: (await get('/api/miot/home')).scenes ?? [] };
    if (command !== 'trigger' || rest.length !== 1)
      throw new Error('需要真实的场景 ID。');
    return post(`/api/miot/scenes/${encodeURIComponent(rest[0])}/trigger`);
  }
  if (command === 'refresh') {
    if (rest.length) throw new Error('刷新不接受额外参数。');
    const info = await get('/api/miot/home?refresh=true');
    return { status: 'ok', devices: info.devices?.length ?? 0 };
  }
  const info = await get('/api/miot/home');
  if (!Array.isArray(info?.devices))
    throw new Error('Miloco 设备目录无效。');
  const devices: Json[] = info.devices;
  if (command === 'list' || command === 'catalog') {
    let filtered = devices;
    let cap = command === 'catalog' ? 50 : 500;
    for (let n = 0; n < rest.length; n++) {
      const option = rest[n];
      if (option === '--online')
        filtered = filtered.filter((device) => device.online);
      else if (['--room', '--category'].includes(option)) {
        const value = rest[++n];
        if (!value) throw new Error('过滤参数缺少取值。');
        filtered = filtered.filter(
          (device) => device[option.slice(2)] === value,
        );
      } else if (
        ['--cap', '--capacity', '--token-budget'].includes(option) &&
        command === 'catalog'
      ) {
        const value = Number(rest[++n]);
        if (!Number.isInteger(value) || value < 1 || value > 100_000)
          throw new Error('目录上限无效。');
        if (option === '--cap') cap = Math.min(value, 500);
      } else if (option !== '--no-whitelist' || command !== 'catalog')
        throw new Error('不支持此目录参数。');
    }
    return {
      devices: filtered.slice(0, cap).map((device) => ({
        did: device.did,
        name: device.name,
        room: device.room,
        category: device.category,
        online: device.online,
        ...(command === 'catalog' ? { spec: device.spec } : {}),
      })),
    };
  }
  const deviceFor = (did: string | undefined) => {
    const device = devices.find((device) => String(device.did) === did);
    if (!device) throw new Error('未找到设备，请先读取设备列表。');
    return device;
  };
  if (command === 'spec') {
    if (!rest.length) throw new Error('需要真实的 DID。');
    return rest.map((did) => {
      const device = deviceFor(did);
      return { did, name: device.name, spec: device.spec };
    });
  }
  const device = deviceFor(rest[0]),
    did = encodeURIComponent(rest[0]);
  if (command === 'props') {
    if (rest.length === 1) return get(`/api/miot/devices/${did}/status`);
    return Promise.all(
      rest
        .slice(1)
        .map((raw) =>
          get(
            `/api/miot/devices/${did}/status?iid=${encodeURIComponent(iidFor(device, raw, 'prop'))}`,
          ),
        ),
    );
  }
  if (command === 'control') {
    const pairs: [string, string][] = [];
    if (rest[1] === '--set') {
      for (let n = 1; n < rest.length; n += 3) {
        if (
          rest[n] !== '--set' ||
          !rest[n + 1] ||
          rest[n + 2] === undefined
        )
          throw new Error('批量设置参数无效。');
        pairs.push([rest[n + 1], rest[n + 2]]);
      }
    } else {
      if (rest.length !== 3) throw new Error('需要属性 IID 和目标值。');
      pairs.push([rest[1], rest[2]]);
    }
    const properties = pairs.map(([key, raw]) => {
      const iid = iidFor(device, key, 'prop');
      return { iid, value: propertyValue(device.spec[iid], raw) };
    });
    return post(
      `/api/miot/devices/${did}/control`,
      properties.length === 1
        ? { type: 'set_property', ...properties[0] }
        : { type: 'set_properties', properties },
    );
  }
  if (command === 'action') {
    if (!rest[1]) throw new Error('需要动作 IID。');
    return post(`/api/miot/devices/${did}/control`, {
      type: 'call_action',
      iid: iidFor(device, rest[1], 'action'),
      params: rest.slice(2).map(inferred),
    });
  }
  throw new Error('不支持此设备命令。');
}
