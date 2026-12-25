import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { FollowUp } from './followup.js';
import { DialogueLights } from './lights.js';
import { Breeze } from './breeze.js';
import { takeoverSchema, volumeSchema } from './public.js';
import { Speech, VoiceSource, registerVoice } from './tools.js';
import { z } from 'zod';
import { Store, stateDirectory, validSession } from './store.js';
import { loadCreateUserMessage } from './runtime.js';
import { InputService } from './input.js';
import { Transport } from './transport.js';
import { messageOf, type HostContext } from './types.js';

export const name = 'plutocrown-open-xiaoai';
export const inject = [
  'connection',
  'sessionController',
  'tools',
  'skills',
  'jobs',
];
export const API = '/api/plutocrown-open-xiaoai/';
export async function apply(ctx: HostContext): Promise<void> {
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  const store = new Store(stateDirectory(ctx.get('profileContext')));
  let settings = await store.settings(),
    disposed = false;
  const createMessage = await loadCreateUserMessage(ctx.get('profileContext'));
  if (lifetime.signal.aborted) return;
  const home = process.env.BREEZE_HOME || join(store.directory, 'breeze');
  const origin = new VoiceSource((agent, voice) => {
    lights.turn(agent, voice);
    followup.turn(agent, voice);
  });
  const input = new InputService(
    ctx,
    store,
    () => settings,
    createMessage,
    (agent, message, source) => {
      origin.mark(agent, message, source);
      if (settings.bargeIn) transport.duck();
    },
  );
  const transport: Transport = new Transport(
    (event, connection) => input.accept(event, connection),
    undefined,
    () => void lights.reset(),
  );
  const lights = new DialogueLights(
    () => settings,
    (effect) => transport.light(effect),
  );
  const followup: FollowUp = new FollowUp(
    transport,
    home,
    () => settings,
    (agent, text, signal, source) =>
      input.accept(
        { text, id: randomBytes(32).toString('hex') },
        { signal, async interrupt() {} },
        { agent, origin: source },
      ),
  );
  transport.onReference = (frame) => followup.reference(frame);
  followup.onActivity = () => transport.duck();
  followup.onWaiting = (active) => lights.listening(active);
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') {
      followup.idle(agent);
      lights.idle(agent);
    }
  });
  const breeze = new Breeze(home, () => settings.breezeAutoStart);
  const speech = new Speech(
    store.directory,
    () => settings,
    transport,
    (text, signal) => breeze.generate(text, signal),
    (active, agent, text) => {
      followup.playback(active, agent, text);
      lights.playback(active);
    },
    (active) => {
      followup.synthesis(active);
      lights.synthesis(active);
    },
    ctx.jobs,
  );
  registerVoice(ctx, speech, origin, () => settings, createMessage);
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(action: () => Promise<T>): Promise<T> => {
    const next = queue.then(async () => {
      lifetime.signal.throwIfAborted();
      return action();
    });
    queue = next.catch(() => {});
    return next;
  };
  ctx.effect(() => async () => {
    disposed = true;
    lifetime.abort();
    followup.stop();
    speech.reset();
    input.dispose();
    await queue;
    await lights.reset();
    await Promise.all([transport.stop(), breeze.reset(true)]);
  });
  const publicSettings = () => {
    const { token, ...value } = settings;
    return { ...value, tokenSet: Boolean(token) };
  };
  const selection = () => ({
    targetSession: settings.targetSession,
    takeover: settings.takeover,
    continuous: settings.continuous,
    bargeIn: settings.bargeIn,
    dialogueLights: settings.dialogueLights,
    customWake: settings.customWake,
    breezeAutoStart: settings.breezeAutoStart,
    breezeVolume: settings.breezeVolume,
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
        const auto = settings.breezeAutoStart;
        settings = await store.update(value);
        if (
          Object.keys(value).length === 1 &&
          Object.hasOwn(value, 'breezeVolume')
        )
          return;
        if (
          (!settings.continuous && Object.hasOwn(value, 'continuous')) ||
          (!settings.bargeIn && Object.hasOwn(value, 'bargeIn')) ||
          !settings.enabled ||
          !settings.takeover
        )
          followup.stop();
        await lights.sync();
        if (auto && !settings.breezeAutoStart) await breeze.reset();
        if (
          Object.keys(value).length === 1 &&
          Object.hasOwn(value, 'breezeAutoStart')
        )
          return;
        if (
          Object.keys(value).length === 1 &&
          Object.hasOwn(value, 'customWake')
        ) {
          await transport.updateWake(settings);
          return;
        }
        if (!settings.takeover || !settings.enabled) {
          input.pause();
          speech.reset();
        }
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
        const previous = settings.targetSession;
        settings = await store.update({
          targetSession,
          ...(!targetSession ? { takeover: false } : {}),
        });
        if (previous !== targetSession) {
          followup.stop();
          speech.reset();
          await lights.reset();
        }
        if (!targetSession) input.pause();
        await transport.updateWake(settings);
      });
    }
    return selection();
  });
  route('takeover', ['POST'], async (request) => {
    const { sessionId, takeover } = takeoverSchema.parse(await body(request));
    return exclusive(async () => {
      if (sessionId !== settings.targetSession)
        throw new Error('主会话已改变，请刷新后重试。');
      if (takeover) {
        if (!settings.enabled) throw new Error('请先在设置中启用音箱连接。');
        await existingSession(sessionId, request.signal);
      }
      request.signal.throwIfAborted();
      settings = await store.update({ takeover });
      if (!takeover) {
        followup.stop();
        input.pause();
        speech.reset();
        await lights.reset();
      }
      await transport.updateWake(settings);
      return selection();
    });
  });
  route('status', ['GET'], async () => ({
    speakerVolume: await transport.readVolume(),
    ...transport.status,
    ...input.status,
    breezeState: breeze.state,
    followupState: followup.state,
    lightsError: lights.failed,
    ...selection(),
  }));
  route('connection', ['POST'], async (request) => {
    z.strictObject({}).parse(await body(request));
    return { url: transport.connectionUrl(settings) };
  });
  route('volume', ['POST'], async (request) => {
    const { volume } = z
      .strictObject({ volume: volumeSchema })
      .parse(await body(request));
    return exclusive(async () => {
      request.signal.throwIfAborted();
      return { speakerVolume: await transport.setVolume(volume) };
    });
  });
  route('action', ['POST'], async (request) => {
    const value = z
      .strictObject({ action: z.unknown() })
      .parse(await body(request));
    await exclusive(async () => {
      if (value.action === 'pause') speech.reset();
      if (value.action === 'mic_off' || value.action === 'reconnect') {
        followup.stop();
        await lights.reset();
      }
      return transport.action(value.action);
    });
    return { ...transport.status };
  });
  if (!disposed)
    await exclusive(() => transport.configure(settings)).catch(() => {});
}
