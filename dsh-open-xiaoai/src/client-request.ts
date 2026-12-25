import { z } from 'zod';

const failure = z.object({ error: z.string().min(1) });
const transient = new Set([404, 502, 503, 504]);

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function createRequest(
  base: string,
  lifetime: AbortSignal,
  t: (key: string) => string,
  send: (url: URL, init: RequestInit) => Promise<Response> = fetch,
  delays: readonly number[] = [300, 900, 1800],
) {
  return async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const active = signal ? AbortSignal.any([signal, lifetime]) : lifetime;
    const url = new URL(`api/plutocrown-open-xiaoai/${path}`, base);
    const read = body === undefined;
    const init: RequestInit = {
      method: read ? 'GET' : 'POST',
      cache: 'no-store',
      signal: active,
      ...(read
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    };
    // DSH can briefly fall back to its plain-text 404 during plugin reload.
    // A write may already have reached the device, so never replay it.
    for (let attempt = 0; ; attempt++) {
      active.throwIfAborted();
      const delay = read ? delays[attempt] : undefined;
      const response = await send(url, init).catch(() => null);
      active.throwIfAborted();
      if (
        delay !== undefined &&
        (!response || transient.has(response.status))
      ) {
        await response?.body?.cancel();
        await pause(delay, active);
        continue;
      }
      if (!response) throw new Error(t('apiUnavailable'));
      const json =
        response.headers
          .get('content-type')
          ?.split(';')[0]
          ?.trim()
          .toLowerCase() === 'application/json';
      const value: unknown = json
        ? await response.json().catch(() => undefined)
        : undefined;
      active.throwIfAborted();
      if (!response.ok) {
        const error = failure.safeParse(value);
        throw new Error(
          error.success
            ? error.data.error
            : `${t('apiUnavailable')} (HTTP ${response.status})`,
        );
      }
      const result = schema.safeParse(value);
      if (!result.success) throw new Error(t('apiInvalid'));
      return result.data;
    }
  };
}
