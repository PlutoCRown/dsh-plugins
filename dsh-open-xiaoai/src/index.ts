import { z } from 'zod';
import { Store, stateDirectory, validSession } from './store.js';
import { loadCreateUserMessage } from './runtime.js';
import { InputService } from './input.js';
import { Transport } from './transport.js';
import { messageOf, type HostContext } from './types.js';

export const name = 'plutocrown-open-xiaoai';
export const inject = ['connection', 'sessionController'];
export const API = '/api/plutocrown-open-xiaoai/';
export async function apply(ctx: HostContext): Promise<void> {
  const lifetime = new AbortController();
  ctx.on('dispose', () => lifetime.abort());
  const store = new Store(stateDirectory(ctx.get('profileContext')));
  let settings = await store.settings(),
    disposed = false;
  const createMessage = await loadCreateUserMessage(
    ctx.get('profileContext'),
  );
  if (lifetime.signal.aborted) return;
  const input = new InputService(
    ctx,
    store,
    () => settings,
    createMessage,
  );
  const transport = new Transport((event, connection) =>
    input.accept(event, connection),
  );
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(action: () => Promise<T>): Promise<T> => {
    const next = queue.then(async () => {
      lifetime.signal.throwIfAborted();
      return action();
    });
    queue = next.catch(() => {});
    return next;
  };
  ctx.on('dispose', async () => {
    disposed = true;
    lifetime.abort();
    input.dispose();
    await queue;
    await transport.stop();
  });
  const publicSettings = () => {
    const { token, ...value } = settings;
    return { ...value, tokenSet: Boolean(token) };
  };
  const selection = () => ({
    targetSession: settings.targetSession,
    takeover: settings.takeover,
  });
  const route = (
    path: string,
    methods: readonly ('GET' | 'POST')[],
    handler: (request: Request) => Promise<unknown>,
  ) =>
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: API + path,
        methods,
        requestBody: 'buffered',
        async fetch(request) {
          try {
            lifetime.signal.throwIfAborted();
            return Response.json(await handler(request), {
              headers: { 'Cache-Control': 'no-store' },
            });
          } catch (error) {
            return Response.json(
              { error: messageOf(error) },
              { status: 400, headers: { 'Cache-Control': 'no-store' } },
            );
          }
        },
      }),
    );
  async function body(request: Request): Promise<Record<string, unknown>> {
    const text = await request.text();
    if (text.length > 8192) throw new Error('请求内容过大。');
    return z.record(z.string(), z.unknown()).parse(JSON.parse(text));
  }
  async function existingSession(
    value: unknown,
    signal?: AbortSignal,
  ): Promise<string> {
    if (!validSession(value)) throw new Error('无效的主会话。');
    if (value) {
      const found = await ctx.sessionController.resolveAgent(value);
      if (
        found.error ||
        !found.agent ||
        String(found.agent.session.id) !== value
      )
        throw new Error('目标会话不存在或不可访问，请打开一个已有会话。');
    }
    signal?.throwIfAborted();
    lifetime.signal.throwIfAborted();
    return value;
  }
  route('settings', ['GET', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const value = await body(request);
      if (Object.hasOwn(value, 'targetSession'))
        throw new Error('请使用对话右上角的小爱按钮选择主会话。');
      await exclusive(async () => {
        if (value.takeover === true)
          await existingSession(settings.targetSession, request.signal);
        request.signal.throwIfAborted();
        settings = await store.update(value);
        if (!settings.takeover || !settings.enabled) input.pause();
        await transport.configure(settings);
      });
    }
    return publicSettings();
  });
  route('target', ['GET', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const value = z
        .strictObject({ sessionId: z.unknown() })
        .parse(await body(request));
      await exclusive(async () => {
        const targetSession = await existingSession(
          value.sessionId,
          request.signal,
        );
        settings = await store.update({
          targetSession,
          ...(!targetSession ? { takeover: false } : {}),
        });
        if (!targetSession) input.pause();
      });
    }
    return selection();
  });
  route('status', ['GET'], async () => ({
    ...transport.status,
    ...input.status,
    ...selection(),
  }));
  route('connection', ['POST'], async (request) => {
    z.strictObject({}).parse(await body(request));
    return { url: transport.connectionUrl(settings) };
  });
  route('action', ['POST'], async (request) => {
    const value = z
      .strictObject({ action: z.unknown() })
      .parse(await body(request));
    await exclusive(() => transport.action(value.action));
    return { ...transport.status };
  });
  if (!disposed)
    await exclusive(() => transport.configure(settings)).catch(() => {});
}
