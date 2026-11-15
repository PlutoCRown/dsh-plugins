import { z } from 'zod';
import { Store, stateDirectory } from './store.js';
import { HealthService } from './service.js';
import { API, HealthError, type HostContext } from './types.js';
export const name = 'plutocrown-xiaomi-wearable-health';
export const inject = ['connection'];
export function apply(ctx: HostContext): void {
  const service = new HealthService(
    new Store(stateDirectory(ctx.get('profileContext'))),
  );
  ctx.provide('plutocrownWearableHealth', service);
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
            return Response.json(await handler(request), {
              headers: { 'Cache-Control': 'no-store' },
            });
          } catch (error) {
            return Response.json(
              {
                error:
                  error instanceof HealthError
                    ? error.message
                    : '操作失败，请检查插件设置或重新登录。',
              },
              { status: 400, headers: { 'Cache-Control': 'no-store' } },
            );
          }
        },
      }),
    );
  async function body(request: Request) {
    if (Number(request.headers.get('content-length') ?? 0) > 8192)
      throw new HealthError('invalid_request', '请求过大。');
    const text = await request.text();
    if (text.length > 8192)
      throw new HealthError('invalid_request', '请求过大。');
    try {
      return z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(text || '{}'));
    } catch {
      throw new HealthError('invalid_request', '请求格式无效。');
    }
  }
  route('status', ['GET'], () => service.view());
  route('settings', ['POST'], async (request) => {
    service.account.cancel();
    await service.store.updateSettings(await body(request));
    return service.view();
  });
  route('login', ['POST'], () => service.login());
  route('cancel', ['POST'], async () => {
    service.account.cancel();
    return service.view();
  });
  route('disconnect', ['POST'], async () => {
    await service.disconnect();
    return service.view();
  });
  route('query', ['POST'], async (request) => {
    const args = await body(request);
    return service.query(args.command, args.days, request.signal);
  });
  ctx.on('dispose', () => service.close());
}
