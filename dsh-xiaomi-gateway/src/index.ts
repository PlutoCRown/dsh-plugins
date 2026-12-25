import { z } from 'zod';
import { toString as qrSvg } from 'qrcode';
import { Store, stateDirectory } from './store.js';
import { Auth } from './auth.js';
import { GatewayProxy } from './proxy.js';
import { GatewayAgent } from './agent.js';
import type { HostContext, Settings } from './types.js';
export const name = 'plutocrown-xiaomi-gateway';
export const inject = ['connection', 'webServer'];
export const API = '/api/plutocrown-xiaomi-gateway/';
export function apply(ctx: HostContext, initial: Partial<Settings> = {}): void {
  const store = new Store(stateDirectory(ctx.get('profileContext')), initial);
  const auth = new Auth(store),
    proxy = new GatewayProxy(store, auth, ctx.webServer.host),
    agent = new GatewayAgent(store, auth);
  ctx.provide('plutocrownGateway', agent);
  const route = (
    suffix: string,
    methods: readonly ('GET' | 'POST')[],
    handler: (
      request: Request,
      data: Record<string, unknown>,
    ) => Promise<unknown>,
  ) =>
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: API + suffix,
        methods,
        requestBody: 'buffered',
        async fetch(request) {
          try {
            let data: Record<string, unknown> = {};
            if (request.method === 'POST') {
              const text = await request.text();
              if (text.length > 16_384) throw new Error('请求内容过大。');
              data = z
                .record(z.string(), z.unknown())
                .parse(text ? JSON.parse(text) : {});
            }
            const result = await handler(request, data);
            return result instanceof Response
              ? result
              : Response.json(result, {
                  headers: { 'Cache-Control': 'no-store' },
                });
          } catch (error) {
            return Response.json(
              {
                error:
                  error instanceof Error
                    ? error.message
                    : '小米网关服务暂时不可用。',
              },
              { status: 400, headers: { 'Cache-Control': 'no-store' } },
            );
          }
        },
      }),
    );
  route('settings', ['GET', 'POST'], async (request, data) => {
    if (request.method === 'POST') {
      const previous = await store.settings();
      const result = await store.update(data);
      proxy.invalidate();
      if (
        previous.gatewayUrl !== result.gatewayUrl ||
        previous.gatewayDid !== result.gatewayDid ||
        previous.agentEnabled !== result.agentEnabled ||
        previous.agentEditRules !== result.agentEditRules ||
        previous.agentToggleRules !== result.agentToggleRules ||
        previous.agentVariables !== result.agentVariables ||
        previous.agentDeleteRules !== result.agentDeleteRules
      )
        await agent.invalidate();
      return result;
    }
    return store.settings();
  });
  route('status', ['GET'], async () => ({
    ...(await auth.status()),
    dataDirectory: store.directory,
  }));
  route('agent/status', ['GET'], () => agent.status());
  route('agent/connect', ['POST'], async (request) => {
    await agent.query({ command: 'connect' }, request.signal);
    return agent.status();
  });
  route('agent/disconnect', ['POST'], async () => {
    await agent.invalidate();
    return agent.status();
  });
  route('login', ['POST'], async () => {
    await agent.invalidate();
    return auth.start();
  });
  route('forget', ['POST'], async () => {
    proxy.invalidate();
    await agent.invalidate();
    await auth.forget();
    return auth.status();
  });
  route('qr', ['GET'], async (request) => {
    const id = new URL(request.url).searchParams.get('session') ?? '';
    const raw = await auth.qr(id);
    return new Response(await qrSvg(raw, { type: 'svg', margin: 3 }), {
      headers: {
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });
  });
  route('session', ['POST'], (request) => {
    // DSH's Fetch bridge uses http://dsh.internal for request.url; the
    // authenticated carrier preserves the real Host and Origin headers.
    const authority = request.headers.get('host');
    if (!authority) throw new Error('无法识别当前 DSH 访问地址。');
    const origin = new URL(`${ctx.webServer.protocol}//${authority}`).origin;
    if (
      request.headers.get('origin') &&
      request.headers.get('origin') !== origin
    )
      throw new Error('请求来源与 DSH 地址不一致。');
    return proxy.session(origin);
  });
  route('release', ['POST'], async (_, data) => {
    if (typeof data.token === 'string') proxy.release(data.token);
    return {};
  });
  ctx.on('dispose', async () => {
    await Promise.all([agent.close(), auth.close(), proxy.close()]);
  });
}
