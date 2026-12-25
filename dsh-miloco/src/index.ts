import { z } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import { Store, stateDirectory } from './store.js';
import { readDevices, readLogs, readTasks } from './records.js';
import { createService, loadCreateUserMessage } from './runtime.js';
import { GatewayEvents } from './gateway-events.js';
import { PushService } from './push.js';
import {
  WEBHOOK,
  configureWebhook,
  configuredWebhook,
  parseWebhook,
  nativeResult,
} from './webhook.js';
import { Authorization } from './auth.js';
import { selectTarget } from './session-target.js';
import { OfficialServer } from './server.js';
import { join } from 'node:path';
import type { HostContext, Settings } from './types.js';
import { errorMessage } from './types.js';

export const name = 'plutocrown-miloco';
export const inject = ['connection', 'webServer', 'sessionController'];
export const API = '/api/plutocrown-miloco/';
export { WEBHOOK };
async function publicSettings(settings: Settings, events: GatewayEvents) {
  const { pushToken, ...publicValue } = settings;
  return {
    ...publicValue,
    gatewayStatus: Object.fromEntries(events.status),
    pushTokenSet: Boolean(pushToken),
    webhookUrl: await configuredWebhook(settings),
  };
}
export function apply(ctx: HostContext, initial: Partial<Settings> = {}): void {
  const profile = ctx.get('profileContext');
  const directory = stateDirectory(profile);
  const store = new Store(directory, {
    home: process.env.MILOCO_HOME ?? join(directory, 'server-data'),
    ...initial,
  });
  const server = new OfficialServer(store);
  const lifetime = new AbortController();
  const authorization = new Authorization(() => store.settings());
  let push: PushService | undefined;
  let loading: Promise<PushService> | undefined;
  const service = createService(store);
  ctx.provide('plutocrownMiloco', service);
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) =>
    push?.claimed(agent, message.source?.rpcId, turn),
  );
  ctx.on('session/event', (session, event) =>
    push?.event(String(session.id), event),
  );
  const pushService = () =>
    (loading ??= loadCreateUserMessage(profile?.dir, profile?.installAnchor)
      .then((createMessage) => {
        if (lifetime.signal.aborted) throw new Error('Miloco 插件已卸载。');
        return (push = new PushService(
          ctx,
          store,
          createMessage,
          undefined,
          service,
        ));
      })
      .catch((error) => {
        loading = undefined;
        throw error;
      }));
  const gatewayEvents = new GatewayEvents(
    () => store.settings(),
    async (event) => (await pushService()).deliver(event),
  );
  ctx.inject(['plutocrownGateway'], (scope) => {
    scope.effect(() => gatewayEvents.start(scope.plutocrownGateway));
  });
  const route = (
    suffix: string,
    methods: readonly ('GET' | 'POST')[],
    handler: (request: Request) => Promise<unknown>,
  ) =>
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: API + suffix,
        methods,
        requestBody: 'buffered',
        async fetch(request) {
          try {
            lifetime.signal.throwIfAborted();
            const value = await handler(request);
            return Response.json(value, {
              headers: { 'Cache-Control': 'no-store' },
            });
          } catch (error) {
            return Response.json(
              { error: errorMessage(error) },
              { status: 400, headers: { 'Cache-Control': 'no-store' } },
            );
          }
        },
      }),
    );
  route('settings', ['GET', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const text = await request.text();
      if (text.length > 256_000) throw new Error('设置内容过大。');
      const value = z.record(z.string(), z.unknown()).parse(JSON.parse(text));
      if (Object.hasOwn(value, 'targetSession'))
        throw new Error('请使用对话右上角的米家按钮设置主会话。');
      return publicSettings(await server.updateSettings(value), gatewayEvents);
    }
    return publicSettings(await store.settings(), gatewayEvents);
  });
  route('target', ['GET', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const text = await request.text();
      if (text.length > 1024) throw new Error('目标会话请求过大。');
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        throw new Error('无效的目标会话请求。');
      }
      value = z.object({ sessionId: z.unknown() }).parse(value);
      return selectTarget(
        ctx,
        store,
        value.sessionId,
        AbortSignal.any([request.signal, lifetime.signal]),
      );
    }
    const settings = await store.settings();
    return {
      targetSession: settings.targetSession,
      pushEnabled: settings.pushEnabled,
    };
  });
  const accountSignal = (request: Request) =>
    AbortSignal.any([request.signal, lifetime.signal]);
  route('devices', ['GET'], async (request) => {
    const signal = accountSignal(request);
    const devices = await readDevices(service, signal);
    return { devices, view: await server.deviceView() };
  });
  route('tasks', ['GET'], (request) =>
    readTasks(service, accountSignal(request)),
  );
  route('logs', ['GET'], (request) => {
    const params = new URL(request.url).searchParams;
    if (params.size !== new Set(params.keys()).size)
      throw new Error('日志参数重复。');
    return readLogs(
      service,
      Object.fromEntries(params),
      accountSignal(request),
    );
  });
  route('status', ['GET'], (request) =>
    authorization.status(accountSignal(request)),
  );
  route('server', ['GET', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const text = await request.text();
      if (text.length > 4096) throw new Error('服务端设置过大。');
      return server.configure(JSON.parse(text));
    }
    return server.status();
  });
  route('server/action', ['POST'], async (request) => {
    const text = await request.text();
    if (text.length > 1024) throw new Error('服务端请求过大。');
    const value = z
      .strictObject({ action: z.unknown() })
      .parse(JSON.parse(text));
    return server.action(value.action);
  });
  route('auth/start', ['POST'], (request) =>
    authorization.start(accountSignal(request)),
  );
  route('auth/finish', ['POST'], async (request) => {
    const text = await request.text();
    if (text.length > 20_000) throw new Error('授权内容过大。');
    let input;
    try {
      input = JSON.parse(text);
    } catch {
      throw new Error('无效的授权请求。');
    }
    input = z
      .object({
        flowId: z.unknown().optional(),
        payload: z.unknown().optional(),
      })
      .parse(input);
    return authorization.finish(input, accountSignal(request));
  });
  const configure = async (request: Request) => {
    const text = await request.text();
    if (text.length > 16_384) throw new Error('配置内容过大。');
    const input = z.object({ webhookUrl: z.unknown() }).parse(JSON.parse(text));
    return configureWebhook(store, input.webhookUrl);
  };
  route('webhook', ['POST'], configure);
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: WEBHOOK,
      // Miloco authenticates with its profile-specific bearer below, without
      // a DSH browser session. All settings and data reads stay on connection.fetch.
      auth: 'anonymous',
      async handler(req, res) {
        const reply = (status: number, value: unknown) => {
          if (res.destroyed) return;
          res.writeHead(status, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          });
          res.end(JSON.stringify(value));
        };
        const reject = (status: number, message: string) =>
          reply(status, { code: status, message });
        if (req.method !== 'POST') {
          reject(405, '只支持 POST。');
          return;
        }
        try {
          const settings = await store.settings();
          const bearer = /^Bearer ([a-f0-9]{64})$/i.exec(
            req.headers.authorization ?? '',
          );
          const presented = Buffer.from(bearer?.[1] ?? '');
          const expected = Buffer.from(settings.pushToken);
          if (!settings.pushEnabled) {
            reject(503, '推送已关闭。');
            return;
          }
          if (
            presented.length !== expected.length ||
            !timingSafeEqual(presented, expected)
          ) {
            reject(401, '推送令牌错误。');
            return;
          }
          let size = 0;
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 65_536) {
              reject(413, '事件内容过大。');
              return;
            }
            chunks.push(Buffer.from(chunk));
          }
          const input = parseWebhook(
            JSON.parse(Buffer.concat(chunks).toString()),
          );
          if (input.kind === 'trace') {
            reply(200, {
              code: 0,
              message: '',
              data: { status: 'unavailable' },
            });
            return;
          }
          const result = await (await pushService()).deliver(input.event);
          reply(200, nativeResult(result));
        } catch {
          reject(400, '事件接收失败，请检查请求、目标会话和 Miloco 设置。');
        }
      },
    }),
  );
  ctx.on('dispose', async () => {
    lifetime.abort();
    authorization.dispose();
    push?.dispose();
    await server.dispose();
  });
  // Installing the plugin never downloads or installs Miloco. Only a previously
  // installed, explicitly managed runtime may auto-start here.
  void server.initialize().catch(() => {});
}
