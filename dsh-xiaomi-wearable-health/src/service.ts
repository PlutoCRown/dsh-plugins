import { z } from 'zod';
import { Account } from './account.js';
import { Cloud } from './cloud.js';
import { heartRate, sleepHistory } from './health.js';
import { Store } from './store.js';
import { HealthError, cancelled, type Transport } from './types.js';
const querySchema = z.object({
  command: z.enum(['status', 'latest-heart-rate', 'sleep']),
  days: z.int().min(1).max(7).default(3),
});
export class HealthService {
  private lifetime = new AbortController();
  private reads = new AbortController();
  private reauth = false;
  readonly account: Account;
  constructor(
    readonly store: Store,
    private transport: Transport = (url, init) => fetch(url, init),
    private now = () => Date.now(),
  ) {
    this.account = new Account(
      transport,
      this.lifetime.signal,
      (session, signal) =>
        this.store.exclusive(async () => {
          if (signal.aborted || this.lifetime.signal.aborted)
            throw cancelled();
          this.reads.abort();
          this.reads = new AbortController();
          await this.store.saveSession(session);
          this.reauth = false;
        }),
    );
  }
  async status() {
    const session = await this.store.session();
    return {
      bound: Boolean(session),
      source: 'mi_fitness_cloud',
      device_attribution: 'account_level_unverified',
      capabilities: {
        latest_synced_heart_rate: Boolean(session) && !this.reauth,
        sleep_history: Boolean(session) && !this.reauth,
        realtime_measurement: false,
        sleep_wake_push: false,
      },
      auth_state: this.reauth
        ? 'reauth_required'
        : session
          ? 'bound'
          : 'not_bound',
      setup: 'DSH 设置 → 小米穿戴健康',
      note: '按账号读取云端同步记录；未验证单设备归属，也未接入实时睡眠事件。',
    };
  }
  async view() {
    return {
      ...(await this.status()),
      settings: await this.store.settings(),
      login: this.account.view(),
    };
  }
  async login() {
    const settings = await this.store.settings();
    return this.account.start(settings.region);
  }
  async disconnect(): Promise<void> {
    this.account.cancel();
    this.reads.abort();
    this.reads = new AbortController();
    await this.store.exclusive(() => this.store.clearSession());
    this.reauth = false;
  }
  async close(): Promise<void> {
    this.lifetime.abort();
    this.reads.abort();
    this.account.cancel();
    await this.store.exclusive(async () => {});
  }
  async query(
    command: unknown,
    days: unknown = 3,
    caller = new AbortController().signal,
  ): Promise<Record<string, unknown>> {
    const parsed = querySchema.safeParse({ command, days });
    if (!parsed.success)
      throw new HealthError(
        'invalid_command',
        '仅支持 status、latest-heart-rate、sleep；days 必须是 1–7 的整数。',
      );
    const signal = AbortSignal.any([
      caller,
      this.lifetime.signal,
      this.reads.signal,
      AbortSignal.timeout(90_000),
    ]);
    if (signal.aborted) throw cancelled();
    if (command === 'status') return this.status();
    return this.store.exclusive(async () => {
      if (signal.aborted) throw cancelled();
      const session = await this.store.session();
      if (!session)
        return {
          status: 'not_bound',
          setup: 'DSH 设置 → 小米穿戴健康',
          note: '请在设置中扫码连接小米运动健康，米家授权不能替代此授权。',
        };
      if (this.reauth)
        return {
          status: 'reauth_required',
          note: '请在小米穿戴健康设置中重新扫码登录。',
        };
      try {
        const cloud = new Cloud(session, this.transport, async (next) => {
          if (signal.aborted) throw cancelled();
          await this.store.saveSession(next);
        });
        const settings = await this.store.settings(),
          now = Math.floor(this.now() / 1000);
        const result =
          command === 'latest-heart-rate'
            ? await heartRate(cloud, now, settings.timezone, signal)
            : await sleepHistory(
                cloud,
                parsed.data.days,
                now,
                settings.timezone,
                signal,
              );
        return {
          ...result,
          source: 'mi_fitness_cloud',
          device_attribution: 'account_level_unverified',
          queried_at: new Date(now * 1000).toISOString(),
          timezone: settings.timezone,
        };
      } catch (error) {
        if (signal.aborted) throw cancelled();
        if (
          error instanceof HealthError &&
          [
            'reauth_required',
            'login_failed',
            'confirmation_required',
          ].includes(error.code)
        ) {
          this.reauth = true;
          return {
            status: 'reauth_required',
            note: '运动健康授权无法使用，请在设置中重新扫码。',
          };
        }
        return {
          status: 'read_failed',
          note: '运动健康读取失败，请检查同步、网络或登录状态。',
        };
      }
    });
  }
}
