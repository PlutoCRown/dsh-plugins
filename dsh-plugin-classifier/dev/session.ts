import { z } from 'zod';
import { sessionIdSchema, catalogSchema, reportSchema } from '../src/types.js';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

type Arguments = Record<string, unknown>;
interface RemoteSuccess<T> {
  ok: true;
  value: T;
}
interface RemoteFailure {
  ok: false;
  error: unknown;
}
type RemoteResult<T> = RemoteSuccess<T> | RemoteFailure;
interface RemoteEnvelope<T> {
  result: RemoteResult<T>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Authenticate only with a URL supplied explicitly or printed by this repo's own DSH process. */
export async function connect() {
  // Never inspect browser profiles, keychains or unrelated credentials.
  // Neither the launch URL nor its session cookie is printed or persisted here.
  const launch =
    process.env.DSH_LAUNCH_URL ??
    (
      await fs.readFile(
        new URL('../outputs/dsh-development.log', import.meta.url),
        'utf8',
      )
    ).match(/dsh web: (https?:\/\/[^\s]+)/)?.[1];
  if (!launch)
    throw new Error('Supply DSH_LAUNCH_URL from your own DSH process.');
  const base = process.env.DSH_URL ?? new URL('/', launch).href;
  const response = await fetch(launch, { redirect: 'manual' });
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  if (!cookie)
    throw new Error(
      `No authenticated session was issued (HTTP ${response.status}).`,
    );
  const headers = { cookie, origin: new URL(base).origin };
  async function call<T = unknown>(
    method: string,
    args: Arguments = {},
  ): Promise<T> {
    const res = await fetch(new URL(`api/${method}`, base), {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: randomUUID(),
        method,
        payload: { args },
      }),
    });
    if (!res.ok) throw new Error(`Remote HTTP ${res.status}`);
    const payload: unknown = await res.json();
    if (
      !isRecord(payload) ||
      !isRecord(payload.result) ||
      typeof payload.result.ok !== 'boolean'
    ) {
      throw new Error('Remote returned an invalid response envelope.');
    }
    // The caller owns the endpoint-specific public result contract; the transport validates its envelope.
    const result = (payload as unknown as RemoteEnvelope<T>).result;
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  }
  return { base, headers, call };
}

export async function connectClassifier() {
  const sessionId = sessionIdSchema.parse(process.env.DSH_SESSION_ID);
  const { base, headers } = await connect();
  function url(route: string) {
    const endpoint = new URL(`api/plutocrown-plugin-classifier/${route}`, base);
    endpoint.searchParams.set('sessionId', sessionId);
    return endpoint;
  }
  async function get<T>(route: string, schema: z.ZodType<T>) {
    const response = await fetch(url(route), { headers });
    if (!response.ok) throw new Error(`${route}: HTTP ${response.status}`);
    return schema.parse(await response.json());
  }
  const catalog = await get('catalog', catalogSchema);
  if (catalog.sessionId !== sessionId) throw new Error('Wrong session');
  const scan = (id: string) =>
    get(`scan?id=${encodeURIComponent(id)}`, reportSchema);
  return { base, headers, url, catalog, scan };
}
