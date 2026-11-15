import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { Backend } from './backend.js';
import type {
  AccountStatus,
  AuthorizationFlow,
  Settings,
} from './types.js';

interface Pending extends AuthorizationFlow {
  home: string;
  state: string;
}
const invalidCode = () =>
  new Error('授权码格式不正确，请复制小米回调页面显示的完整授权码。');

const encodedCode = z
  .string()
  .max(16_384)
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .refine((value) => value.length % 4 !== 1),
  );
const codePart = z
  .string()
  .regex(/^[^\x00-\x1f\x7f]+$/)
  .trim()
  .min(1);
const codeSchema = z.object({ code: codePart, state: codePart });
function decode(payload: unknown): { code: string; state: string } {
  try {
    return codeSchema.parse(
      JSON.parse(
        Buffer.from(encodedCode.parse(payload), 'base64').toString(),
      ),
    );
  } catch {
    throw invalidCode();
  }
}

/** Interactive account operations belong to the authenticated settings API, never model tools. */
export class Authorization {
  private pending?: Pending;
  private busy = false;
  private disposed = false;
  constructor(
    private settings: () => Promise<Settings>,
    private transport: typeof fetch = fetch,
    private now = Date.now,
  ) {}
  private backend(settings: Settings) {
    return new Backend(async () => settings, this.transport);
  }
  async status(signal: AbortSignal): Promise<AccountStatus> {
    try {
      const value = await this.backend(await this.settings()).request(
        'GET',
        '/api/miot/status',
        undefined,
        signal,
      );
      if (typeof value?.is_bound !== 'boolean')
        throw new Error('Invalid account status');
      const bound = value.is_bound,
        degraded = value.auth_state === 'degraded';
      return {
        connected: true,
        bound,
        authState: degraded
          ? 'degraded'
          : value.auth_state === 'ok'
            ? 'ok'
            : 'unknown',
        message: degraded
          ? '米家授权已失效，请重新授权。'
          : bound
            ? '已连接，米家账号已绑定。'
            : '已连接，尚未绑定米家账号。请在下方完成授权。',
      };
    } catch {
      return {
        connected: false,
        bound: false,
        authState: 'unknown',
        message:
          '无法检查米家账号，请确认已保存的 Miloco 数据目录正确且后端已启动。',
      };
    }
  }
  async start(signal: AbortSignal): Promise<AuthorizationFlow> {
    if (this.disposed) throw new Error('Miloco 插件已卸载。');
    if (this.busy) throw new Error('授权操作正在处理，请稍后再试。');
    this.busy = true;
    this.pending = undefined;
    try {
      const settings = await this.settings();
      const value = await this.backend(settings).request(
        'POST',
        '/api/miot/bind',
        undefined,
        signal,
      );
      const url = new URL(value?.oauth_url);
      if (
        url.origin !== 'https://account.xiaomi.com' ||
        url.pathname !== '/oauth2/authorize' ||
        url.username ||
        url.password ||
        url.hash
      )
        throw new Error('Invalid OAuth URL');
      const state = url.searchParams.get('state');
      if (!state) throw new Error('Missing OAuth state');
      const flow = {
        id: randomUUID(),
        url: url.href,
        expiresAt: this.now() + 10 * 60_000,
      };
      signal.throwIfAborted();
      if (this.disposed) throw new Error('Miloco plugin disposed');
      this.pending = { ...flow, home: settings.home, state };
      return flow;
    } catch {
      throw new Error(
        '无法获取小米授权链接，请确认 Miloco 后端已启动，然后重试。',
      );
    } finally {
      this.busy = false;
    }
  }
  async finish(
    input: { flowId?: unknown; payload?: unknown },
    signal: AbortSignal,
  ): Promise<AccountStatus & { authorized: true }> {
    if (this.disposed) throw new Error('Miloco 插件已卸载。');
    if (this.busy) throw new Error('授权操作正在处理，请稍后再试。');
    const code = decode(input.payload),
      pending = this.pending;
    if (
      !pending ||
      input.flowId !== pending.id ||
      pending.expiresAt <= this.now() ||
      code.state !== pending.state
    )
      throw new Error(
        '授权入口已失效或授权码不匹配，请重新获取链接并完成授权。',
      );
    // Consume before any await: concurrent retries and uncertain failures must never exchange a code twice.
    this.pending = undefined;
    this.busy = true;
    try {
      const settings = await this.settings();
      signal.throwIfAborted();
      if (this.disposed) throw new Error('Miloco 插件已卸载。');
      if (settings.home !== pending.home)
        throw new Error('Miloco 数据目录已更改，请重新获取授权链接。');
      try {
        await this.backend(settings).request(
          'POST',
          '/api/miot/authorize',
          code,
          signal,
          60_000,
        );
      } catch {
        throw new Error(
          '授权结果未确认，请先检查账号状态；仍未绑定时重新获取链接，不要重复提交旧授权码。',
        );
      }
      return { ...(await this.status(signal)), authorized: true };
    } finally {
      this.busy = false;
    }
  }
  dispose(): void {
    this.disposed = true;
    this.pending = undefined;
  }
}
