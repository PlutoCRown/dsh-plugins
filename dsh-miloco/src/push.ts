import { randomUUID } from 'node:crypto';
import type {
  Agent,
  Delivery,
  EventInput,
  HostContext,
  MilocoService,
  SessionEvent,
} from './types.js';
import { gatewaySource } from './gateway-events.js';
import type { DeliveryMode } from './event-templates.js';
import { mapEvents } from './events.js';
import { Store } from './store.js';

interface Pending {
  id: string;
  sessionId: string;
  turn?: number;
  reply?: string;
  finish(value: Delivery): void;
}
export class PushService {
  private inflight = new Map<string, Promise<Delivery>>();
  private admission: Promise<unknown> = Promise.resolve();
  private pending = new Map<string, Pending>();
  private disposed = false;
  constructor(
    private ctx: Pick<HostContext, 'sessionController'>,
    private store: Store,
    private createMessage: (input: unknown) => unknown,
    private timeout = 90_000,
    private service?: Pick<MilocoService, 'request'>,
  ) {}
  claimed(agent: Agent, rpcId: string | undefined, turn: number): void {
    if (!rpcId) return;
    const item = this.pending.get(rpcId);
    if (item && item.sessionId === String(agent.session.id)) item.turn = turn;
  }
  event(sessionId: string, event: SessionEvent): void {
    for (const item of this.pending.values()) {
      if (
        item.sessionId !== sessionId ||
        item.turn === undefined ||
        item.turn !== event.data.turn
      )
        continue;
      if (item.reply !== undefined && event.type === 'assistant/message')
        item.reply = (event.data.message?.content ?? [])
          .filter((block) => block.type === 'text')
          .map((block) => block.text ?? '')
          .join('');
      if (event.type === 'turn/end')
        item.finish({
          id: item.id,
          sessionId,
          status:
            event.data.reason?.kind === 'completed' ? 'completed' : 'failed',
          ...(item.reply ? { reply: item.reply } : {}),
        });
    }
  }
  deliver(input: EventInput): Promise<Delivery> {
    if (this.inflight.has(input.id)) return this.inflight.get(input.id)!;
    // Claim before the first asynchronous read so concurrent retries share one operation.
    const operation = this.prepare(input).finally(() =>
      this.inflight.delete(input.id),
    );
    this.inflight.set(input.id, operation);
    return operation;
  }
  private async prepare(input: EventInput): Promise<Delivery> {
    if (this.disposed) throw new Error('Miloco 插件已卸载。');
    const settings = await this.store.settings();
    if (!settings.pushEnabled) throw new Error('请先开启 Miloco 事件推送。');
    // Use an ordinary session with the host default preset.
    const sessionId = settings.targetSession || 'plutocrown-miloco-inbox';
    // Serialize only through durable acceptance. Steer must be able to join
    // an active turn, including one started by a previous Miloco event.
    const current = this.admission.then(() =>
      this.run(input, sessionId, Boolean(settings.targetSession)),
    );
    this.admission = current.catch(() => {});
    return (await current).outcome;
  }
  private async run(
    input: EventInput,
    sessionId: string,
    explicit: boolean,
  ): Promise<{ outcome: Delivery | Promise<Delivery> }> {
    if (this.disposed) throw new Error('Miloco 插件已卸载。');
    const settings = await this.store.settings();
    if (!settings.pushEnabled) throw new Error('Miloco 事件推送已关闭。');
    const records = await this.store.records();
    const saved = Object.hasOwn(records, input.id)
      ? records[input.id]
      : undefined;
    if (saved)
      return {
        outcome:
          saved.status === 'accepted'
            ? { ...saved, status: 'unconfirmed' }
            : saved,
      };
    const { messages, transitions, history } = await mapEvents(
      input.text,
      settings.eventMappings.filter(
        (m) => gatewaySource(m) === input.gatewaySource,
      ),
      records,
      this.service,
    );
    // Record the observation even if no template matches or the target is offline.
    await this.store.recordEvents(
      input.id,
      input.gatewaySource ? 'gateway' : 'miloco',
      history,
    );
    if (history.some((event) => event.disposition === 'too-long'))
      throw new Error('事件模板展开后过长。');
    const base = { id: input.id, sessionId, transitions };
    if (!messages.length) {
      const skipped: Delivery = { ...base, status: 'completed' };
      await this.store.record(skipped);
      return { outcome: skipped };
    }
    let found = await this.ctx.sessionController.resolveAgent(sessionId);
    if (!found.agent && !explicit) {
      const error = found.error as { code?: string } | undefined;
      if (error && !String(error.code).includes('not-found'))
        throw new Error('无法读取推送会话。');
      await this.ctx.sessionController.create({
        sessionId,
        cwd: this.store.directory,
      });
      found = await this.ctx.sessionController.resolveAgent(sessionId);
    }
    if (
      found.error ||
      !found.agent ||
      String(found.agent.session.id) !== sessionId
    )
      throw new Error('目标会话不存在或不可访问，请在设置中选择已有会话。');
    const agent = found.agent;
    // Write ahead: a crash after acceptance must not automatically replay physical work.
    if (this.disposed || !(await this.store.settings()).pushEnabled)
      throw new Error('Miloco 事件推送已关闭。');
    await this.store.record({ ...base, status: 'accepted' });
    const outcomes = messages.map((message) =>
      this.enqueue(agent, sessionId, input, message),
    );
    return {
      outcome: Promise.all(outcomes).then(async (results) => {
        const result: Delivery = {
          ...base,
          status: results.some((r) => r.status === 'unconfirmed')
            ? 'unconfirmed'
            : results.some((r) => r.status === 'failed')
              ? 'failed'
              : 'completed',
          ...(results.length === 1 && results[0].reply
            ? { reply: results[0].reply }
            : {}),
        };
        await this.store.record(result);
        return result;
      }),
    };
  }
  private async enqueue(
    agent: Agent,
    sessionId: string,
    input: EventInput,
    message: { text: string; eventKey: string; mode: DeliveryMode },
  ): Promise<Delivery> {
    const base = { id: input.id, sessionId };
    if (this.disposed) return { ...base, status: 'unconfirmed' };
    const rpcId = `miloco-${randomUUID()}`;
    try {
      const notice = this.createMessage({
        content: [{ type: 'text', text: message.text }],
        source: {
          kind: 'miloco-event',
          form: 'notice',
          summary: 'Miloco 设备事件',
          authority: 'data_only',
          eventKey: message.eventKey,
          event_id: input.id,
          source_session: input.sourceSession ?? '',
          lane: input.lane ?? '',
          rpcId,
          clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      });
      // Native injection never wakes the driver. Its next turn may be
      // unrelated, so never await it or forward its reply to the device.
      if (message.mode === 'context-only') {
        if (!agent.inject) return { ...base, status: 'failed' };
        agent.inject(notice);
        return { ...base, status: 'completed' };
      }
      const outcome = new Promise<Delivery>((resolve) => {
        const finish = (result: Delivery) => {
          clearTimeout(timer);
          this.pending.delete(rpcId);
          resolve(result);
        };
        const timer = setTimeout(
          () => finish({ id: input.id, status: 'unconfirmed', sessionId }),
          Math.min(this.timeout, input.timeoutMs ?? this.timeout),
        );
        this.pending.set(rpcId, {
          id: input.id,
          sessionId,
          // A steered turn may be answering an unrelated user request.
          reply: message.mode === 'steer' ? undefined : '',
          finish,
        });
      });
      if (message.mode === 'steer' && agent.status === 'running' && agent.steer)
        agent.steer(notice);
      else agent.followup(notice);
      return outcome;
    } catch {
      const failure: Delivery = { ...base, status: 'failed' };
      this.pending.get(rpcId)?.finish(failure);
      return failure;
    }
  }
  dispose(): void {
    this.disposed = true;
    for (const item of [...this.pending.values()])
      item.finish({
        id: item.id,
        status: 'unconfirmed',
        sessionId: item.sessionId,
      });
  }
}
