import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { readJson, writePrivate, type Store } from './store.js';
import { MiHome, gatewayDid, fetchCode, type AuthData } from './cloud.js';
import type { AuthStatus, Settings } from './types.js';
export class Auth {
  private login?: { controller: AbortController; task: Promise<void> };
  private closed = false;
  private lifetime = new AbortController();
  private pending = new Map<string, Promise<string>>();
  private operations: Promise<unknown> = Promise.resolve();
  constructor(
    readonly store: Store,
    private client: (auth?: AuthData) => MiHome = (data) => new MiHome(data),
  ) {}
  async status(): Promise<AuthStatus> {
    const auth = await readJson<AuthData>(
      join(this.store.directory, 'mihome-auth.json'),
      {},
    );
    const state = await readJson<Partial<AuthStatus>>(
      join(this.store.directory, 'login-state.json'),
      {},
    );
    const authorized = ['ssecurity', 'serviceToken', 'cUserId'].every((key) =>
      Boolean(auth[key]),
    );
    return {
      authorized,
      state:
        state.expires_at &&
        state.expires_at < Date.now() / 1000 &&
        ['starting', 'waiting'].includes(state.state ?? '')
          ? 'expired'
          : (state.state ?? 'idle'),
      id: state.id,
      expires_at: state.expires_at,
      error: state.error,
    };
  }
  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.operations.then(run);
    this.operations = result.catch(() => {});
    return result;
  }
  start(): Promise<AuthStatus> {
    return this.exclusive(async () => {
      if (this.closed) throw new Error('插件已卸载。');
      if (
        this.login &&
        ['starting', 'waiting'].includes((await this.status()).state)
      )
        return this.status();
      await this.stopLogin();
      const id = randomBytes(16).toString('hex'),
        controller = new AbortController();
      const signal = AbortSignal.any([
        controller.signal,
        this.lifetime.signal,
        AbortSignal.timeout(150_000),
      ]);
      await writePrivate(join(this.store.directory, 'login-state.json'), {
        id,
        state: 'starting',
        expires_at: Date.now() / 1000 + 150,
      });
      const work = async () => {
        try {
          const api = this.client(),
            login = await api.begin(signal);
          signal.throwIfAborted();
          await writePrivate(join(this.store.directory, 'login-state.json'), {
            id,
            state: 'waiting',
            qr: login.qr,
            expires_at: Date.now() / 1000 + 120,
          });
          const auth = await api.complete(login.poll, signal);
          signal.throwIfAborted();
          await writePrivate(
            join(this.store.directory, 'mihome-auth.json'),
            auth,
          );
          await writePrivate(join(this.store.directory, 'login-state.json'), {
            id,
            state: 'ready',
          });
        } catch {
          if (!controller.signal.aborted && !this.closed)
            await writePrivate(join(this.store.directory, 'login-state.json'), {
              id,
              state: 'error',
              error:
                '米家登录未完成，请重新生成二维码；如需额外验证，请在米家 App 中完成。',
            });
        }
      };
      const task = work().catch(() => {});
      this.login = { controller, task };
      return this.status();
    });
  }
  passcode(view: string): Promise<string> {
    const existing = this.pending.get(view);
    if (existing) return existing;
    const task = this.exclusive(() => this.fetchCode('web')).finally(() =>
      this.pending.delete(view),
    );
    this.pending.set(view, task);
    return task;
  }
  agentPasscode(signal: AbortSignal): Promise<string> {
    return this.exclusive(() => this.fetchCode('agent', signal));
  }
  private async fetchCode(
    purpose: 'web' | 'agent',
    caller?: AbortSignal,
  ): Promise<string> {
    caller?.throwIfAborted();
    if (this.closed) throw new Error('插件已卸载。');
    const settings = await this.store.settings();
    const allowed = (value: Settings) =>
      purpose === 'web' ? value.autoLogin : value.agentEnabled;
    if (!allowed(settings))
      throw new Error(
        purpose === 'web'
          ? '自动登录已关闭，请在官方页面手动输入登录码。'
          : '请先开启 Agent 查询网关。',
      );
    const status = await this.status();
    if (!status.authorized)
      throw new Error('请先到小米网关设置中连接米家账号。');
    if (['starting', 'waiting'].includes(status.state))
      throw new Error('请先完成当前的米家扫码登录。');
    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(25_000),
      ...(caller ? [caller] : []),
    ]);
    try {
      const api = this.client(
        await readJson<AuthData>(
          join(this.store.directory, 'mihome-auth.json'),
          {},
        ),
      );
      await api.refresh(signal);
      signal.throwIfAborted();
      await writePrivate(
        join(this.store.directory, 'mihome-auth.json'),
        api.auth,
      );
      const did =
        settings.gatewayDid ||
        gatewayDid(await api.devices(signal), settings.gatewayUrl);
      const code = await fetchCode(api, did, signal);
      const current = await this.store.settings();
      if (
        this.closed ||
        !allowed(current) ||
        current.gatewayUrl !== settings.gatewayUrl ||
        current.gatewayDid !== settings.gatewayDid
      )
        throw new Error();
      return code;
    } catch {
      throw new Error('自动取码失败，请检查米家授权、网关 DID 和网络后重试。');
    }
  }
  async qr(id: string): Promise<string> {
    const state = await readJson<{
      id?: string;
      qr?: string;
      state?: string;
      expires_at?: number;
    }>(join(this.store.directory, 'login-state.json'), {});
    if (
      state.id !== id ||
      state.state !== 'waiting' ||
      !state.qr ||
      (state.expires_at ?? 0) < Date.now() / 1000
    )
      throw new Error('二维码已失效，请重新获取。');
    return state.qr;
  }
  forget(): Promise<void> {
    this.lifetime.abort();
    this.login?.controller.abort();
    return this.exclusive(async () => {
      await this.stopLogin();
      await Promise.all(
        [
          'mihome-auth.json',
          'pending-mihome-auth.json',
          'login-state.json',
        ].map((name) => rm(join(this.store.directory, name), { force: true })),
      );
      if (!this.closed) this.lifetime = new AbortController();
    });
  }
  private async stopLogin(): Promise<void> {
    const login = this.login;
    if (!login) return;
    login.controller.abort();
    await login.task;
    if (this.login === login) this.login = undefined;
  }
  async close(): Promise<void> {
    this.closed = true;
    this.lifetime.abort();
    await this.stopLogin();
    await this.operations;
  }
}
