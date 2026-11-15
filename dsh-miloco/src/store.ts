import { z } from 'zod';
import {
  mkdir,
  readFile,
  rename,
  writeFile,
  chmod,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Delivery, Profile, Settings } from './types.js';

export function expandHome(path: string): string {
  return path === '~'
    ? homedir()
    : path.startsWith('~/')
      ? join(homedir(), path.slice(2))
      : resolve(path);
}
export function stateDirectory(profile?: Profile): string {
  return join(
    profile?.dir ??
      join(profile?.home ?? homedir(), 'profiles', profile?.name ?? 'web'),
    'data',
    'plutocrown-miloco',
  );
}
export async function readJson<T>(file: string, missing: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing;
    throw new Error(`无法读取配置文件：${file}`);
  }
}
export async function writePrivate(
  file: string,
  value: unknown,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    await rename(temporary, file);
    await chmod(file, 0o600);
  } finally {
    await import('node:fs/promises').then(({ rm }) =>
      rm(temporary, { force: true }),
    );
  }
}
export const defaultSettings = (): Settings => ({
  home: process.env.MILOCO_HOME ?? join(homedir(), '.miloco'),
  readOnly: true,
  pushEnabled: false,
  targetSession: '',
  pushToken: randomBytes(32).toString('hex'),
});
const settingsSchema = z.object({
  home: z
    .string()
    .max(4096)
    .refine(
      (value) => Boolean(value.trim()) && !/[\x00\r\n]/.test(value),
      '无效的 home',
    )
    .transform(expandHome),
  readOnly: z.boolean(),
  pushEnabled: z.boolean(),
  targetSession: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{0,100}$/, '无效的推送会话。'),
  pushToken: z.string().regex(/^[a-f0-9]{64}$/, '推送令牌无效。'),
});
const settingsPatch = settingsSchema
  .omit({ pushToken: true })
  .partial()
  .strict();
export function validateSettings(value: unknown): Settings {
  return settingsSchema.parse(value);
}
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    readonly directory: string,
    private initial: Partial<Settings> = {},
  ) {}
  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run);
    this.queue = result.catch(() => {});
    return result;
  }
  async settings(): Promise<Settings> {
    return this.exclusive(async () => {
      const file = join(this.directory, 'settings.json');
      const saved = await readJson<Settings | null>(file, null);
      if (saved) return validateSettings(saved);
      const settings = validateSettings({
        ...defaultSettings(),
        ...this.initial,
      });
      await writePrivate(file, settings);
      return settings;
    });
  }
  async update(patch: unknown): Promise<Settings> {
    await this.settings();
    return this.exclusive(async () => {
      const file = join(this.directory, 'settings.json');
      const current = await readJson<Settings>(file, defaultSettings());
      const next = validateSettings({
        ...current,
        ...settingsPatch.parse(patch),
      });
      await writePrivate(file, next);
      return next;
    });
  }
  async records(): Promise<Record<string, Delivery>> {
    return readJson(join(this.directory, 'deliveries.json'), {});
  }
  async record(value: Delivery): Promise<void> {
    return this.exclusive(async () => {
      const records = await this.records();
      await writePrivate(join(this.directory, 'deliveries.json'), {
        ...records,
        [value.id]: value,
      });
    });
  }
}
