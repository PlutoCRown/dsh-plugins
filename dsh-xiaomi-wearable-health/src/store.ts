import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { REGIONS, HealthError, object, type Profile, type Session, type Settings } from './types.js';
export function stateDirectory(profile?: Profile): string {
  return join(profile?.dir ?? join(profile?.home ?? join(homedir(), '.dsh'), 'profiles', profile?.name ?? 'web'), 'data', 'plutocrown-xiaomi-wearable-health');
}
export async function readJson(file: string): Promise<unknown | null> {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw new HealthError('storage_error', '插件数据无法读取，原文件未被覆盖。'); }
}
export async function writePrivate(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 }); await chmod(dirname(file), 0o700);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); await rename(temporary, file); }
  finally { await rm(temporary, { force: true }); }
}
export function validateSession(value: unknown): Session {
  const data = object(value);
  for (const key of ['user_id', 'c_user_id', 'service_token', 'ssecurity', 'created_at']) {
    if (typeof data[key] !== 'string' || !data[key] || /[\r\n;]/.test(data[key])) throw new HealthError('invalid_session', '运动健康授权文件无效。');
  }
  if (!REGIONS.includes(data.region)) throw new HealthError('invalid_session', '运动健康区域无效。');
  return { user_id: data.user_id, c_user_id: data.c_user_id, service_token: data.service_token, ssecurity: data.ssecurity,
    created_at: data.created_at, region: data.region, extra_cookies: Object.fromEntries(Object.entries(object(data.extra_cookies ?? {})).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !/[\r\n;]/.test(entry[1]))),
    pass_token: typeof data.pass_token === 'string' && !/[\r\n;]/.test(data.pass_token) ? data.pass_token : '',
    device_id: typeof data.device_id === 'string' && !/[\r\n;]/.test(data.device_id) ? data.device_id : '', renewed_at: typeof data.renewed_at === 'string' ? data.renewed_at : null };
}
export function validateSettings(value: unknown): Settings {
  const data = object(value);
  if (Object.keys(data).some(key => !['region', 'timezone'].includes(key)) || !REGIONS.includes(data.region) || typeof data.timezone !== 'string') throw new HealthError('invalid_settings', '区域或时区设置无效。');
  try { new Intl.DateTimeFormat('en', { timeZone: data.timezone }); }
  catch { throw new HealthError('invalid_settings', '请输入有效的 IANA 时区。'); }
  return { region: data.region, timezone: data.timezone };
}
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly directory: string) {}
  exclusive<T>(run: () => Promise<T>): Promise<T> { const result = this.queue.then(run); this.queue = result.catch(() => {}); return result; }
  async session(): Promise<Session | null> { const value = await readJson(join(this.directory, 'session.json')); return value === null ? null : validateSession(value); }
  saveSession(value: Session): Promise<void> { return writePrivate(join(this.directory, 'session.json'), validateSession(value)); }
  clearSession(): Promise<void> { return rm(join(this.directory, 'session.json'), { force: true }); }
  async settings(): Promise<Settings> { return validateSettings(await readJson(join(this.directory, 'settings.json')) ?? { region: 'cn', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }); }
  updateSettings(value: unknown): Promise<Settings> { return this.exclusive(async () => { const next = validateSettings(value); await writePrivate(join(this.directory, 'settings.json'), next); return next; }); }
  async importSession(file: string): Promise<boolean> { return this.exclusive(async () => { if (await this.session()) return false; const data = await readJson(file); if (!data) return false; await this.saveSession(validateSession(data)); return true; }); }
}
