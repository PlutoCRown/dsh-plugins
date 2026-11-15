import { z } from 'zod';
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  REGIONS,
  HealthError,
  type Profile,
  type Session,
  type Settings,
} from './types.js';
export function stateDirectory(profile?: Profile): string {
  return join(
    profile?.dir ??
      join(
        profile?.home ?? join(homedir(), '.dsh'),
        'profiles',
        profile?.name ?? 'web',
      ),
    'data',
    'plutocrown-xiaomi-wearable-health',
  );
}
export async function readJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new HealthError(
      'storage_error',
      '插件数据无法读取，原文件未被覆盖。',
    );
  }
}
export async function writePrivate(
  file: string,
  value: unknown,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await chmod(dirname(file), 0o700);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}
const cookieValue = z.string().regex(/^[^\r\n;]*$/);
const sessionSchema = z.object({
  user_id: cookieValue.min(1),
  c_user_id: cookieValue.min(1),
  service_token: cookieValue.min(1),
  ssecurity: cookieValue.min(1),
  created_at: cookieValue.min(1),
  region: z.enum(REGIONS),
  extra_cookies: z
    .record(z.string(), z.unknown())
    .catch({})
    .transform((values) =>
      Object.fromEntries(
        Object.entries(values).flatMap(([key, value]) => {
          const parsed = cookieValue.safeParse(value);
          return parsed.success ? [[key, parsed.data]] : [];
        }),
      ),
    ),
  pass_token: cookieValue.catch(''),
  device_id: cookieValue.catch(''),
  renewed_at: z.string().nullable().catch(null),
});
const settingsSchema = z.strictObject({
  region: z.enum(REGIONS),
  timezone: z.string().refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, '请输入有效的 IANA 时区。'),
});
export function validateSession(value: unknown): Session {
  const result = sessionSchema.safeParse(value);
  if (!result.success)
    throw new HealthError('invalid_session', '运动健康授权文件无效。');
  return result.data;
}
export function validateSettings(value: unknown): Settings {
  const result = settingsSchema.safeParse(value);
  if (!result.success)
    throw new HealthError(
      'invalid_settings',
      '区域或时区设置无效，请输入有效的 IANA 时区。',
    );
  return result.data;
}
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly directory: string) {}
  exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run);
    this.queue = result.catch(() => {});
    return result;
  }
  async session(): Promise<Session | null> {
    const value = await readJson(join(this.directory, 'session.json'));
    return value === null ? null : validateSession(value);
  }
  saveSession(value: Session): Promise<void> {
    return writePrivate(join(this.directory, 'session.json'), value);
  }
  clearSession(): Promise<void> {
    return rm(join(this.directory, 'session.json'), { force: true });
  }
  async settings(): Promise<Settings> {
    return validateSettings(
      (await readJson(join(this.directory, 'settings.json'))) ?? {
        region: 'cn',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    );
  }
  updateSettings(value: unknown): Promise<Settings> {
    return this.exclusive(async () => {
      const next = validateSettings(value);
      await writePrivate(join(this.directory, 'settings.json'), next);
      return next;
    });
  }
}
