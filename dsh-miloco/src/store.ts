import { mkdir, readFile, rename, writeFile, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Delivery, Profile, Settings } from './types.js';

export function expandHome(path: string): string { return path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : resolve(path); }
export function stateDirectory(profile?: Profile): string { return join(profile?.dir ?? join(profile?.home ?? homedir(), 'profiles', profile?.name ?? 'web'), 'data', 'plutocrown-miloco'); }
export async function readJson<T>(file: string, missing: T): Promise<T> {
  try { return JSON.parse(await readFile(file, 'utf8')) as T; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing; throw new Error(`无法读取配置文件：${file}`); }
}
export async function writePrivate(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' }); await rename(temporary, file); await chmod(file, 0o600); }
  finally { await import('node:fs/promises').then(({ rm }) => rm(temporary, { force: true })); }
}
export const defaultSettings = (): Settings => ({ home: process.env.MILOCO_HOME ?? join(homedir(), '.miloco'), readOnly: true, pushEnabled: false, targetSession: '', pushToken: randomBytes(32).toString('hex') });
export function validateSettings(value: Settings): Settings {
  for (const key of ['home'] as const) if (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > 4096 || /[\x00\r\n]/.test(value[key])) throw new Error(`无效的 ${key}`);
  if (typeof value.readOnly !== 'boolean' || typeof value.pushEnabled !== 'boolean') throw new Error('模式设置必须是布尔值。');
  if (typeof value.targetSession !== 'string' || value.targetSession && !/^[a-zA-Z0-9_-]{1,100}$/.test(value.targetSession)) throw new Error('无效的推送会话。');
  if (typeof value.pushToken !== 'string' || !/^[a-f0-9]{64}$/.test(value.pushToken)) throw new Error('推送令牌无效。');
  return { home: expandHome(value.home), readOnly: value.readOnly, pushEnabled: value.pushEnabled, targetSession: value.targetSession, pushToken: value.pushToken };
}
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly directory: string, private initial: Partial<Settings> = {}) {}
  private exclusive<T>(run: () => Promise<T>): Promise<T> { const result = this.queue.then(run); this.queue = result.catch(() => {}); return result; }
  async settings(): Promise<Settings> { return this.exclusive(async () => {
    const file = join(this.directory, 'settings.json');
    const saved = await readJson<Settings | null>(file, null);
    if (saved) { const clean = validateSettings(saved); if (Object.hasOwn(saved, 'python') || Object.hasOwn(saved, 'cli')) await writePrivate(file, clean); return clean; }
    const settings = validateSettings({ ...defaultSettings(), ...this.initial }); await writePrivate(file, settings); return settings;
  }); }
  async update(patch: Partial<Omit<Settings, 'pushToken'>>): Promise<Settings> {
    await this.settings();
    return this.exclusive(async () => {
      const file = join(this.directory, 'settings.json');
      const current = await readJson<Settings>(file, defaultSettings());
      const allowed = ['home', 'readOnly', 'pushEnabled', 'targetSession'];
      if (Object.keys(patch).some(key => !allowed.includes(key))) throw new Error('包含不支持的设置。');
      const next = validateSettings({ ...current, ...patch }); await writePrivate(file, next); return next;
    });
  }
  async records(): Promise<Record<string, Delivery>> { return readJson(join(this.directory, 'deliveries.json'), {}); }
  async record(value: Delivery): Promise<void> { return this.exclusive(async () => { const records = await this.records(); await writePrivate(join(this.directory, 'deliveries.json'), { ...records, [value.id]: value }); }); }
}
