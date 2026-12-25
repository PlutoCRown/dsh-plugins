import { z } from 'zod';
import {
  mkdir,
  readFile,
  rename,
  writeFile,
  chmod,
  rm,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Profile, Settings } from './types.js';
export function stateDirectory(profile?: Profile): string {
  return join(
    profile?.dir ??
      join(profile?.home ?? homedir(), 'profiles', profile?.name ?? 'web'),
    'data',
    'plutocrown-xiaomi-gateway',
  );
}
export async function readJson<T>(file: string, missing: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing;
    throw new Error('插件配置或授权文件无法读取，请检查文件，原文件未被覆盖。');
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
    await rm(temporary, { force: true });
  }
}
export const defaultSettings = (): Settings => ({
  gatewayUrl: 'http://192.168.1.12/',
  gatewayDid: '',
  autoLogin: false,
  agentEnabled: false,
  agentEditRules: false,
  agentToggleRules: false,
  agentVariables: false,
  agentDeleteRules: false,
});
const settingsSchema = z.object({
  gatewayUrl: z
    .url({ protocol: /^https?$/ })
    .refine((value) => {
      const url = new URL(value);
      return (
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname === '/'
      );
    }, '网关地址必须是 http(s) 根地址，不能包含账号、查询参数或路径。')
    .transform((value) => new URL(value).href),
  gatewayDid: z
    .string()
    .regex(/^\d{0,24}$/, '网关 DID 必须是数字；留空时按米家设备列表识别。'),
  autoLogin: z.boolean(),
  agentEnabled: z.boolean().default(false),
  agentEditRules: z.boolean().default(false),
  agentToggleRules: z.boolean().default(false),
  agentVariables: z.boolean().default(false),
  agentDeleteRules: z.boolean().default(false),
});
const settingsPatch = settingsSchema
  .extend({
    agentEnabled: z.boolean(),
    agentEditRules: z.boolean(),
    agentToggleRules: z.boolean(),
    agentVariables: z.boolean(),
    agentDeleteRules: z.boolean(),
  })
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
  private async read(): Promise<Settings> {
    const saved = await readJson<Settings | null>(
      join(this.directory, 'settings.json'),
      null,
    );
    if (saved) return validateSettings(saved);
    const value = validateSettings({
      ...defaultSettings(),
      ...this.initial,
    });
    await writePrivate(join(this.directory, 'settings.json'), value);
    return value;
  }
  settings(): Promise<Settings> {
    return this.exclusive(() => this.read());
  }
  update(patch: unknown): Promise<Settings> {
    return this.exclusive(async () => {
      const current = await this.read();
      const next = validateSettings({
        ...current,
        ...settingsPatch.parse(patch),
      });
      // Never carry write grants to a different physical hub.
      if (
        current.gatewayUrl !== next.gatewayUrl ||
        current.gatewayDid !== next.gatewayDid
      ) {
        next.agentEditRules =
          next.agentToggleRules =
          next.agentDeleteRules =
          next.agentVariables =
            false;
      }
      await writePrivate(join(this.directory, 'settings.json'), next);
      return next;
    });
  }
}
