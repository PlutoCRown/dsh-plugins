import type {
  Agent,
  HostContext,
  InputStatus,
  Recognition,
  Settings,
  VoiceOrigin,
  LocalVoiceOrigin,
} from './types.js';
import type { Store } from './store.js';

export class InputService {
  readonly status: InputStatus = {
    busy: false,
    lastText: '',
    lastSession: '',
    lastResult: '',
    received: 0,
    delivered: 0,
  };
  private disposed = false;
  private admissionEpoch = 0;
  constructor(
    private ctx: Pick<HostContext, 'sessionController'>,
    private store: Store,
    private settings: () => Settings,
    private createMessage: (input: unknown) => unknown,
    private onDelivery?: (
      agent: Agent,
      message: unknown,
      origin: VoiceOrigin,
    ) => void,
  ) {}
  async accept(
    event: Recognition,
    connection: { signal: AbortSignal; interrupt(): Promise<void> },
    continuation?: { agent: Agent; origin: LocalVoiceOrigin },
  ): Promise<void> {
    const selected = this.settings();
    const epoch = this.admissionEpoch;
    if (
      this.disposed ||
      !selected.enabled ||
      !selected.takeover ||
      !selected.targetSession ||
      connection.signal.aborted
    )
      return;
    let ownsAdmission = false;
    try {
      if (!(await this.store.claim(event.id, selected.targetSession))) return;
      // Duplicate callbacks never reserve the handoff slot. New busy events are
      // persisted as skipped so a reconnect cannot execute stale instructions.
      if (this.status.busy) {
        await this.store.finish(event.id, 'skipped');
        return;
      }
      this.status.busy = true;
      ownsAdmission = true;
      this.status.received++;
      this.status.lastText = event.text;
      this.status.lastSession = selected.targetSession;
      this.status.lastResult = '正在交接';
      const found = await this.ctx.sessionController.resolveAgent(
        selected.targetSession,
      );
      if (
        found.error ||
        !found.agent ||
        String(found.agent.session.id) !== selected.targetSession
      )
        throw new Error('目标会话不可访问，请重新选择主会话。');
      const canContinue = () =>
        continuation !== undefined &&
        continuation.agent === found.agent &&
        (continuation.origin === 'playback'
          ? this.settings().bargeIn
          : this.settings().continuous) &&
        this.settings().targetSession === selected.targetSession;
      if (continuation && !canContinue()) {
        await this.store.finish(event.id, 'skipped');
        this.status.lastResult = '语音窗口已失效，本条未接管';
        return;
      }
      const admitted = () => {
        connection.signal.throwIfAborted();
        if (
          this.disposed ||
          epoch !== this.admissionEpoch ||
          !this.settings().takeover ||
          !this.settings().enabled
        )
          throw new Error('输入接管已关闭。');
      };
      admitted();
      const message = this.createMessage({
        content: [{ type: 'text', text: event.text }],
        source: {
          kind: 'user',
          rpcId: `open-xiaoai-${event.id}`,
          clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      });
      // The durable claim precedes both stopping the native answer and enqueueing physical instructions.
      await connection.interrupt();
      admitted();
      if (continuation && !canContinue()) throw new Error('连续对话已停止。');
      // Native steer wakes an idle agent and joins the next step of a running one.
      this.onDelivery?.(found.agent, message, continuation?.origin ?? 'native');
      found.agent.steer(message);
      await this.store.finish(event.id, 'delivered');
      this.status.delivered++;
      this.status.lastResult = '已送入 DSH 主会话';
    } catch {
      // Never replay an uncertain steer after a crash, cancellation or storage failure.
      await this.store.finish(event.id, 'failed').catch(() => {});
      this.status.lastResult =
        '本条未确认送达：会话不可访问、接管关闭或音箱连接中断';
    } finally {
      if (ownsAdmission) this.status.busy = false;
    }
  }
  pause(): void {
    this.admissionEpoch++;
  }
  dispose(): void {
    this.disposed = true;
    this.pause();
  }
}
