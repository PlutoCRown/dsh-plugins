import { z } from 'zod';
import type { MilocoService } from './types.js';

type Read = Pick<MilocoService, 'request'>;
const ruleId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const integer = z
  .union([z.int(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.int().nonnegative());
const stamp = integer.pipe(z.number().max(8_640_000_000_000_000));
const query = z
  .strictObject({
    rule: ruleId.optional(),
    since: z
      .string()
      .regex(/^[1-9]\d{0,3}[mhd]$/)
      .optional(),
    after: z.iso.datetime({ offset: true }).optional(),
    before: z.iso.datetime({ offset: true }).optional(),
    limit: integer.pipe(z.number().min(1).max(500)).default(50),
  })
  .refine(
    (q) =>
      !(q.after && q.since) &&
      (!q.after || !q.before || Date.parse(q.after) < Date.parse(q.before)),
  );
const logs = z.object({
  total_items: integer,
  rule_logs: z.array(
    z
      .object({
        timestamp: stamp,
        rule_id: ruleId,
        rule_name: z.string(),
        rule_query: z.string(),
        kind: z.enum(['RULE_TRIGGER_SUCCESS', 'RULE_TRIGGER_FAILURE']),
        trigger_context: z.string().default(''),
        execute_result: z.object({ event: z.string() }).nullish(),
      })
      .transform(({ timestamp, execute_result, ...row }) => ({
        ...row,
        time: new Date(timestamp).toISOString(),
        event: execute_result?.event ?? null,
      })),
  ),
});
const tasks = z.array(
  z.object({
    task_id: z.string(),
    description: z.string(),
    status: z.string(),
    rule_briefs: z
      .array(
        z.object({
          rule_id: ruleId,
          query: z.string(),
          source_type: z.string().optional(),
        }),
      )
      .default([]),
  }),
);
const home = z.object({
  devices: z.array(
    z.object({
      name: z.string(),
      room: z
        .string()
        .nullish()
        .transform((room) => (room && !/^\d+$/.test(room) ? room : '')),
      category: z
        .string()
        .nullish()
        .transform((category) => category ?? 'other'),
      online: z.boolean().nullable(),
    }),
  ),
});
export type Devices = z.output<typeof home>['devices'];
export type Tasks = z.output<typeof tasks>;
export type Logs = z.output<typeof logs>;

export async function readDevices(service: Read, signal: AbortSignal) {
  const data = home.safeParse(
    await service.request('GET', '/api/miot/home', undefined, signal),
  );
  if (!data.success) throw new Error('Miloco 设备目录格式异常。');
  return data.data.devices;
}
export async function readTasks(service: Read, signal: AbortSignal) {
  const data = tasks.safeParse(
    await service.request(
      'GET',
      '/api/tasks/summary?window=day',
      undefined,
      signal,
    ),
  );
  if (!data.success) throw new Error('Miloco 任务摘要格式异常。');
  return data.data;
}
export async function readLogs(
  service: Read,
  input: unknown,
  signal: AbortSignal,
) {
  const parsed = query.safeParse(input);
  if (!parsed.success) throw new Error('规则 ID、时间范围或条数无效。');
  const { rule, limit, ...filters } = parsed.data;
  const params = new URLSearchParams({ limit: String(limit) });
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const path = '/api/rules' + (rule ? '/' + rule : '') + '/logs?' + params;
  const data = logs.safeParse(
    await service.request('GET', path, undefined, signal),
  );
  if (!data.success)
    throw new Error('Miloco 规则日志格式异常，无法确认历史记录。');
  return data.data;
}

export function logOptions(args: string[]) {
  const params = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].slice(2);
    if (!args[i].startsWith('--') || params.has(key) || !args[i + 1])
      throw new Error('需要成对且不重复的日志查询选项。');
    params.set(key, args[i + 1]);
  }
  return Object.fromEntries(params);
}
