import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { phoneMessage } from './message.js';
import { execute, PhonePairing, type ConnectionEvent } from './pairing.js';

export const name = 'plutocrown-adb-connect';
export const inject = ['connection', 'sessionController'];

const API = '/api/adb-connect/';

interface ProfileFacts {
  dir?: string;
  home?: string;
  name?: string;
}

interface AgentHandle {
  followup(message: unknown): void;
}

interface CreateUserMessage {
  (input: {
    content: { type: 'text'; text: string }[];
    source: { kind: string; form: 'notice'; summary: string; rpcId: string; clientTimeZone: string };
  }): unknown;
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
  sessionController: {
    resolveAgent(sessionId: string): Promise<{ error?: unknown; agent?: AgentHandle }>;
  };
  get(name: 'profileContext'): ProfileFacts | undefined;
}

export function stateDirectory(profile?: ProfileFacts): string {
  if (process.env.ASSISTANT_ROOT) return resolve(process.env.ASSISTANT_ROOT, '.data/phone-plugin');
  return join(profile?.home ?? homedir(), 'data', 'plutocrown-adb-connect', profile?.name ?? 'standalone');
}

export async function loadCreateUserMessage(profileDir?: string): Promise<CreateUserMessage> {
  const bases = [profileDir, process.env.ASSISTANT_RUNTIME_MODULES].filter((value): value is string => Boolean(value));
  const errors: string[] = [];
  for (const base of bases) {
    try {
      const require = createRequire(resolve(base, 'package.json'));
      const loaded = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href) as { createUserMessage: CreateUserMessage };
      return loaded.createUserMessage;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new Error(`无法加载 @deepseek-ai/dsh-llm。${errors.join(' ')}`);
}

function profileOf(ctx: HostContext): ProfileFacts | undefined {
  try { return ctx.get('profileContext'); } catch { return undefined; }
}

async function resolveAgent(ctx: HostContext, id: unknown): Promise<AgentHandle> {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw new Error('无效的会话标识。');
  const result = await ctx.sessionController.resolveAgent(id);
  if (result.error || !result.agent) throw new Error('当前会话无法访问，请先打开一个已有会话。');
  return result.agent;
}

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export async function apply(ctx: HostContext): Promise<void> {
  const profile = profileOf(ctx);
  const createUserMessage = await loadCreateUserMessage(profile?.dir);
  const pairing = new PhonePairing({
    directory: stateDirectory(profile),
    notify: async (event: ConnectionEvent) => {
      const agent = await resolveAgent(ctx, event.session_id);
      agent.followup(createUserMessage({
        content: [{ type: 'text', text: JSON.stringify(phoneMessage(event)) }],
        source: {
          kind: 'phone-context',
          form: 'notice',
          summary: '手机已通过 ADB 连接',
          rpcId: event.id,
          clientTimeZone: 'Asia/Shanghai',
        },
      }));
    },
  });
  await pairing.loading;
  let picking = false;
  const lifetime = new AbortController();
  const route = (suffix: string, methods: readonly ('GET' | 'POST')[], handler: (data: Record<string, unknown>) => Promise<unknown> | unknown) => {
    ctx.effect(() => ctx.connection.fetch.register({
      path: API + suffix,
      methods,
      requestBody: 'buffered',
      async fetch(request) {
        try {
          const url = new URL(request.url);
          const data = fields(request.method === 'POST' ? await request.json() : Object.fromEntries(url.searchParams));
          if (JSON.stringify(data).length > 4096) throw new Error('请求过大。');
          await resolveAgent(ctx, data.session_id);
          const value = await handler(data);
          if (value instanceof Response) return value;
          return Response.json(value, { headers: { 'Cache-Control': 'no-store' } });
        } catch (error) {
          const message = error instanceof Error ? error.message : '手机连接服务暂时不可用';
          return Response.json({ error: message }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
        }
      },
    }));
  };
  route('status', ['GET'], (data) => pairing.status(text(data.session_id)));
  route('start', ['POST'], (data) => pairing.start(text(data.session_id)));
  route('cancel', ['POST'], (data) => pairing.cancel(text(data.session_id), text(data.id)));
  route('path', ['POST'], (data) => pairing.setPath(data.path));
  route('qr', ['GET'], async (data) => new Response(await pairing.qr(text(data.session_id), text(data.id)), {
    headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  }));
  route('pick', ['POST'], async () => {
    if (process.platform !== 'darwin') throw new Error('请在输入框填写此电脑上的 ADB 绝对路径。');
    if (picking) throw new Error('ADB 文件选择窗口已打开。');
    picking = true;
    try {
      const result = await execute('/usr/bin/osascript', ['-e', 'POSIX path of (choose file with prompt "选择 Android SDK platform-tools 中的 adb 文件")'], { timeout: 120_000, signal: lifetime.signal });
      if (result.code || !result.output) return { cancelled: true };
      return await pairing.setPath(result.output);
    } finally { picking = false; }
  });
  ctx.on('dispose', () => { lifetime.abort(); return pairing.close(); });
}
