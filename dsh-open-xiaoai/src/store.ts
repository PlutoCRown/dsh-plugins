import { mkdir, readFile, rename, open, rm, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isIP } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Profile, Receipt, Settings } from './types.js';

export const stateDirectory = (profile?: Profile): string => join(profile?.dir ?? join(profile?.home ?? join(homedir(), '.dsh'), 'profiles', profile?.name ?? 'web'), 'data', 'plutocrown-open-xiaoai');
export async function readJson<T>(path: string, missing: T): Promise<T> {
  try { return JSON.parse(await readFile(path, 'utf8')) as T; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing; throw new Error('无法读取小爱音箱配置或去重记录，请修复文件后重试。'); }
}
export async function writePrivate(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(JSON.stringify(value, null, 2) + '\n'); await file.sync(); }
    finally { await file.close(); }
    await rename(temporary, path); await chmod(path, 0o600);
  } finally { await rm(temporary, { force: true }); }
}
export const defaults = (): Settings => ({ enabled: false, takeover: false, bindHost: '0.0.0.0', port: 4399, advertiseHost: '', peerAddress: '', targetSession: '', token: randomBytes(32).toString('hex') });
export const validSession = (value: unknown): value is string => typeof value === 'string' && (!value || /^[a-zA-Z0-9_-]{1,100}$/.test(value));
export function validate(value: Settings): Settings {
  if (typeof value.enabled !== 'boolean' || typeof value.takeover !== 'boolean') throw new Error('开关设置必须是布尔值。');
  if (!isIP(value.bindHost)) throw new Error('监听地址必须是 IP 地址。');
  if (!Number.isInteger(value.port) || value.port < 1024 || value.port > 65535) throw new Error('端口应为 1024–65535。');
  if (typeof value.peerAddress !== 'string' || value.peerAddress && !isIP(value.peerAddress)) throw new Error('设备地址必须是 IP 地址。');
  if (typeof value.advertiseHost !== 'string' || value.advertiseHost.length > 253 || value.advertiseHost && !isIP(value.advertiseHost) && !/^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(value.advertiseHost)) throw new Error('请填写音箱可访问的 DSH 主机 IP 或域名。');
  if (!validSession(value.targetSession)) throw new Error('无效的主会话。');
  if (typeof value.token !== 'string' || !/^[a-zA-Z0-9_-]{32,128}$/.test(value.token)) throw new Error('无效的音箱连接令牌。');
  if (value.enabled && (!value.peerAddress || !value.advertiseHost)) throw new Error('启用接入前，请填写设备 IP 和 DSH 主机地址。');
  if (value.takeover && (!value.enabled || !value.targetSession)) throw new Error('请先启用接入，并在对话右上角选择小爱主会话。');
  return { enabled: value.enabled, takeover: value.takeover, bindHost: value.bindHost, port: value.port, advertiseHost: value.advertiseHost, peerAddress: value.peerAddress, targetSession: value.targetSession, token: value.token };
}
export class Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly directory: string, private initial: Partial<Settings> = {}) {}
  private exclusive<T>(operation: () => Promise<T>): Promise<T> { const result = this.queue.then(operation); this.queue = result.catch(() => {}); return result; }
  async settings(): Promise<Settings> { return this.exclusive(async () => {
    const path = join(this.directory, 'settings.json'), current = await readJson<Settings | null>(path, null);
    if (current) return validate(current);
    const value = validate({ ...defaults(), ...this.initial }); await writePrivate(path, value); return value;
  }); }
  async update(patch: Partial<Omit<Settings, 'token'>>): Promise<Settings> {
    await this.settings();
    return this.exclusive(async () => {
      if (Object.keys(patch).some(key => !['enabled', 'takeover', 'bindHost', 'port', 'advertiseHost', 'peerAddress', 'targetSession'].includes(key))) throw new Error('包含不支持的设置。');
      const path = join(this.directory, 'settings.json'), current = await readJson<Settings>(path, defaults());
      const next = validate({ ...current, ...patch }); await writePrivate(path, next); return next;
    });
  }
  async receipts(): Promise<Receipt[]> {
    const rows = await readJson<Receipt[]>(join(this.directory, 'receipts.json'), []);
    if (!Array.isArray(rows) || rows.some(row => !row || !/^[a-f0-9]{64}$/.test(row.id) || !validSession(row.sessionId) || !['accepted', 'delivered', 'failed', 'skipped', 'legacy'].includes(row.status) || !Number.isFinite(row.at))) throw new Error('小爱去重记录格式错误。');
    return rows;
  }
  async claim(id: string, sessionId: string): Promise<boolean> { return this.exclusive(async () => {
    const rows = await this.receipts(); if (rows.some(row => row.id === id)) return false;
    rows.push({ id, sessionId, status: 'accepted', at: Date.now() });
    await writePrivate(join(this.directory, 'receipts.json'), rows.slice(-4096)); return true;
  }); }
  async finish(id: string, status: Receipt['status']): Promise<void> { return this.exclusive(async () => {
    const rows = await this.receipts(), row = rows.find(row => row.id === id);
    if (!row) throw new Error('事件尚未持久化。'); row.status = status;
    await writePrivate(join(this.directory, 'receipts.json'), rows);
  }); }
}
