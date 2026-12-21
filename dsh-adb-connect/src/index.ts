import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { lanAddress } from './schema.js';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  deliverConnection,
  resolveAgent,
  type CreateUserMessage,
  type SessionController,
} from './delivery.js';
import { execute, PhonePairing, type ConnectionEvent } from './pairing.js';

export const name = 'plutocrown-adb-connect';
export const inject = ['connection', 'sessionController'];

const API = '/api/adb-connect/';

interface ProfileFacts {
  installAnchor?: string;
  dir?: string;
  home?: string;
  name?: string;
}

export interface HostContext {
  effect(run: () => void | (() => void | Promise<void>)): void;
  on(event: 'dispose', listener: () => void | Promise<void>): void;
  connection: {
    fetch: {
      register(route: {
        path: string;
        methods: readonly ('GET' | 'POST')[];
        requestBody: 'buffered';
        fetch(request: Request): Promise<Response>;
      }): () => void | Promise<void>;
    };
  };
  sessionController: SessionController;
  get(name: 'profileContext'): ProfileFacts | undefined;
}

export function stateDirectory(profile?: ProfileFacts): string {
  if (process.env.ASSISTANT_ROOT)
    return resolve(process.env.ASSISTANT_ROOT, '.data/phone-plugin');
  return join(
    profile?.home ?? homedir(),
    'data',
    'plutocrown-adb-connect',
    profile?.name ?? 'standalone',
  );
}

export async function loadCreateUserMessage(
  profileDir?: string,
  installAnchor?: string,
): Promise<CreateUserMessage> {
  const bases = [
    installAnchor,
    ...[profileDir, process.env.ASSISTANT_RUNTIME_MODULES]
      .filter((value): value is string => Boolean(value))
      .map((dir) => resolve(dir, 'package.json')),
  ];
  const sdk = z.object({
    createUserMessage: z.function({ input: [z.unknown()] }),
  });
  const errors: string[] = [];
  for (const base of bases) {
    if (!base) continue;
    try {
      const require = createRequire(base);
      const loaded = await import(
        pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href
      );
      return sdk.parse(loaded).createUserMessage;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new Error(`无法加载 @deepseek-ai/dsh-llm。${errors.join(' ')}`);
}

function profileOf(ctx: HostContext): ProfileFacts | undefined {
  try {
    return ctx.get('profileContext');
  } catch {
    return undefined;
  }
}

const requestSchema = z.object({
  session_id: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/, '无效的会话标识。'),
  id: z.string().default(''),
  address: lanAddress.optional(),
  download_only: z.boolean().default(false),
  path: z.unknown().optional(),
  message_mode: z.unknown().optional(),
});
export async function apply(ctx: HostContext): Promise<void> {
  const profile = profileOf(ctx);
  const createUserMessage = await loadCreateUserMessage(
    profile?.dir,
    profile?.installAnchor,
  );
  const pairing = new PhonePairing({
    directory: stateDirectory(profile),
    notify: (event: ConnectionEvent) =>
      deliverConnection(ctx.sessionController, event, createUserMessage),
  });
  await pairing.loading;
  let picking = false;
  const lifetime = new AbortController();
  const route = (
    suffix: string,
    methods: readonly ('GET' | 'POST')[],
    handler: (
      data: z.infer<typeof requestSchema>,
    ) => Promise<unknown> | unknown,
  ) => {
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: API + suffix,
        methods,
        requestBody: 'buffered',
        async fetch(request) {
          try {
            const url = new URL(request.url);
            const data = requestSchema.parse(
              request.method === 'POST'
                ? await request.json()
                : Object.fromEntries(url.searchParams),
            );
            if (JSON.stringify(data).length > 4096)
              throw new Error('请求过大。');
            await resolveAgent(ctx.sessionController, data.session_id);
            const value = await handler(data);
            if (value instanceof Response) return value;
            return Response.json(value, {
              headers: { 'Cache-Control': 'no-store' },
            });
          } catch (error) {
            const message =
              error instanceof Error
                ? error.message
                : '手机连接服务暂时不可用';
            return Response.json(
              { error: message },
              { status: 400, headers: { 'Cache-Control': 'no-store' } },
            );
          }
        },
      }),
    );
  };
  route('status', ['GET'], (data) => pairing.status(data.session_id));
  route('start', ['POST'], (data) => pairing.start(data.session_id, data.id));
  route('helper', ['POST'], (data) =>
    pairing.openHelper(
      data.session_id,
      randomUUID(),
      data.address,
      data.download_only,
    ),
  );
  route('helper-close', ['POST'], (data) =>
    pairing.closeHelper(data.session_id, data.id),
  );
  route('cancel', ['POST'], (data) =>
    pairing.cancel(data.session_id, data.id),
  );
  route('path', ['POST'], async (data) => {
    await pairing.setPath(data.path);
    return pairing.status(data.session_id);
  });
  route('settings', ['POST'], async (data) => {
    await pairing.setMessageMode(data.message_mode);
    return pairing.status(data.session_id);
  });
  route(
    'qr',
    ['GET'],
    async (data) =>
      new Response(await pairing.qr(data.session_id, data.id), {
        headers: {
          'Content-Type': 'image/svg+xml',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        },
      }),
  );
  route('pick', ['POST'], async (data) => {
    if (process.platform !== 'darwin')
      throw new Error('请在输入框填写此电脑上的 ADB 绝对路径。');
    if (picking) throw new Error('ADB 文件选择窗口已打开。');
    picking = true;
    try {
      const result = await execute(
        '/usr/bin/osascript',
        [
          '-e',
          'POSIX path of (choose file with prompt "选择 Android SDK platform-tools 中的 adb 文件")',
        ],
        { timeout: 120_000, signal: lifetime.signal },
      );
      if (result.code === 0 && result.output)
        await pairing.setPath(result.output);
      return pairing.status(data.session_id);
    } finally {
      picking = false;
    }
  });
  ctx.on('dispose', () => {
    lifetime.abort();
    return pairing.close();
  });
}
