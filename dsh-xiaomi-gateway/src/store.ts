import { mkdir, readFile, rename, writeFile, chmod, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Profile, Settings } from './types.js';
export function stateDirectory(profile?: Profile): string { return join(profile?.dir ?? join(profile?.home ?? homedir(), 'profiles', profile?.name ?? 'web'), 'data', 'plutocrown-xiaomi-gateway'); }
export async function readJson<T>(file: string, missing: T): Promise<T> {
  try { return JSON.parse(await readFile(file, 'utf8')) as T; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing; throw new Error('插件配置或授权文件无法读取，请检查文件，原文件未被覆盖。'); }
}
export async function writePrivate(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' }); await rename(temporary, file); await chmod(file, 0o600); }
  finally { await rm(temporary, { force: true }); }
}
export const defaultSettings = (): Settings => ({ gatewayUrl: 'http://192.168.1.12/', gatewayDid: '', autoLogin: false });
export function validateSettings(value: Settings): Settings {
  if (typeof value.gatewayUrl !== 'string') throw new Error('网关地址无效。');
  const url = new URL(value.gatewayUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('网关地址必须是 http(s) 根地址，不能包含账号、查询参数或路径。');
  if (typeof value.gatewayDid !== 'string' || value.gatewayDid && !/^\d{1,24}$/.test(value.gatewayDid)) throw new Error('网关 DID 必须是数字；留空时按米家设备列表识别。');
  if (typeof value.autoLogin !== 'boolean') throw new Error('自动登录设置必须是开关。');
  return { gatewayUrl: url.href, gatewayDid: value.gatewayDid, autoLogin: value.autoLogin };
}
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly directory: string, private initial: Partial<Settings> = {}) {}
  private exclusive<T>(run: () => Promise<T>): Promise<T> { const result = this.queue.then(run); this.queue = result.catch(() => {}); return result; }
  private async read(): Promise<Settings> {
    const saved = await readJson<Settings | null>(join(this.directory, 'settings.json'), null);
    if (saved) { const clean = validateSettings(saved); if (Object.hasOwn(saved, 'python')) await writePrivate(join(this.directory, 'settings.json'), clean); return clean; }
    const value = validateSettings({ ...defaultSettings(), ...this.initial });
    await writePrivate(join(this.directory, 'settings.json'), value); return value;
  }
  settings(): Promise<Settings> { return this.exclusive(() => this.read()); }
  update(patch: Partial<Settings>): Promise<Settings> { return this.exclusive(async () => {
    if (Object.keys(patch).some(key => !['gatewayUrl', 'gatewayDid', 'autoLogin'].includes(key))) throw new Error('包含不支持的设置。');
    const next = validateSettings({ ...await this.read(), ...patch }); await writePrivate(join(this.directory, 'settings.json'), next); return next;
  }); }
}
