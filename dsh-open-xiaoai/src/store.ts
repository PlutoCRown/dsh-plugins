import { z } from 'zod';
import { mkdir, readFile, rename, open, rm, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isIP } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { volumeSchema } from './public.js';
import type { Profile, Receipt, Settings } from './types.js';

export const stateDirectory = (profile?: Profile): string =>
  join(
    profile?.dir ??
      join(
        profile?.home ?? join(homedir(), '.dsh'),
        'profiles',
        profile?.name ?? 'web',
      ),
    'data',
    'plutocrown-open-xiaoai',
  );
async function readJson(path: string, missing: unknown): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return missing;
    throw new Error('无法读取小爱音箱配置或去重记录，请修复文件后重试。');
  }
}
export async function writePrivate(
  path: string,
  value: unknown,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify(value, null, 2) + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
    await chmod(path, 0o600);
  } finally {
    await rm(temporary, { force: true });
  }
}
const defaultBreezeVolume = 50;
export const defaults = (): Settings => ({
  enabled: false,
  takeover: false,
  customWake: false,
  continuous: false,
  bargeIn: false,
  dialogueLights: false,
  breezeAutoStart: true,
  breezeVolume: defaultBreezeVolume,
  bindHost: '0.0.0.0',
  port: 4399,
  advertiseHost: '',
  peerAddress: '',
  targetSession: '',
  token: randomBytes(32).toString('hex'),
});
const sessionSchema = z.string().regex(/^[a-zA-Z0-9_-]{0,100}$/);
export const validSession = (value: unknown): value is string =>
  sessionSchema.safeParse(value).success;
const settingsFields = z.object({
  enabled: z.boolean(),
  takeover: z.boolean(),
  customWake: z.boolean(),
  continuous: z.boolean(),
  bargeIn: z.boolean(),
  dialogueLights: z.boolean(),
  breezeAutoStart: z.boolean(),
  breezeVolume: volumeSchema,
  bindHost: z
    .string()
    .refine((value) => Boolean(isIP(value)), '监听地址必须是 IP 地址。'),
  port: z.int().min(1024).max(65535),
  advertiseHost: z
    .string()
    .max(253)
    .refine(
      (value) =>
        !value ||
        Boolean(isIP(value)) ||
        /^[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(value),
      '请填写音箱可访问的 DSH 主机 IP 或域名。',
    ),
  peerAddress: z
    .string()
    .refine(
      (value) => !value || Boolean(isIP(value)),
      '设备地址必须是 IP 地址。',
    ),
  targetSession: sessionSchema,
  token: z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/),
});
// Apply defaults only to persisted records. Zod also fills defaults on a partial
// object, which would silently undo a disabled switch on an unrelated update.
const storedFields = settingsFields.extend({
  breezeAutoStart: z.boolean().default(true),
  breezeVolume: volumeSchema.default(defaultBreezeVolume),
  customWake: z.boolean().default(false),
  continuous: z.boolean().default(false),
  bargeIn: z.boolean().default(false),
  dialogueLights: z.boolean().default(false),
});
const settingsSchema = storedFields
  .refine(
    (value) =>
      !value.enabled || Boolean(value.peerAddress && value.advertiseHost),
    '启用接入前，请填写设备 IP 和 DSH 主机地址。',
  )
  .refine(
    (value) => !value.takeover || Boolean(value.enabled && value.targetSession),
    '请先启用接入，并在对话右上角选择小爱主会话。',
  );
const settingsPatch = settingsFields.omit({ token: true }).partial().strict();
const receiptsSchema = z.array(
  z.object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    sessionId: sessionSchema,
    status: z.enum(['accepted', 'delivered', 'failed', 'skipped']),
    at: z.number(),
  }),
);
export function validate(value: unknown): Settings {
  return settingsSchema.parse(value);
}
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    readonly directory: string,
    private initial: Partial<Settings> = {},
  ) {}
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }
  async settings(): Promise<Settings> {
    return this.exclusive(async () => {
      const path = join(this.directory, 'settings.json'),
        current = await readJson(path, undefined);
      if (current !== undefined) return validate(current);
      const value = validate({ ...defaults(), ...this.initial });
      await writePrivate(path, value);
      return value;
    });
  }
  async update(patch: unknown): Promise<Settings> {
    await this.settings();
    return this.exclusive(async () => {
      const parsed = settingsPatch.parse(patch);
      const path = join(this.directory, 'settings.json'),
        current = storedFields.parse(await readJson(path, undefined));
      const next = validate({ ...current, ...parsed });
      await writePrivate(path, next);
      return next;
    });
  }
  async receipts(): Promise<Receipt[]> {
    const rows = await readJson(join(this.directory, 'receipts.json'), []);
    const result = receiptsSchema.safeParse(rows);
    if (!result.success) throw new Error('小爱去重记录格式错误。');
    return result.data;
  }
  async claim(id: string, sessionId: string): Promise<boolean> {
    return this.exclusive(async () => {
      const rows = await this.receipts();
      if (rows.some((row) => row.id === id)) return false;
      rows.push({ id, sessionId, status: 'accepted', at: Date.now() });
      await writePrivate(
        join(this.directory, 'receipts.json'),
        rows.slice(-4096),
      );
      return true;
    });
  }
  async finish(id: string, status: Receipt['status']): Promise<void> {
    return this.exclusive(async () => {
      const rows = await this.receipts(),
        row = rows.find((row) => row.id === id);
      if (!row) throw new Error('事件尚未持久化。');
      row.status = status;
      await writePrivate(join(this.directory, 'receipts.json'), rows);
    });
  }
}
