import { createHash, randomUUID } from 'node:crypto';
import { mkdir, chmod, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  VERSION,
  SessionStore,
  ConfigError,
  connectWs,
  toWsUrl,
  runPasscodeHandshake,
  resolveAgentInstanceEndpoint,
  runAgent,
  createIpcServer,
  type RunAgentMainHandle,
} from '@eyaeya/xgg-core';

export const READ_METHODS = new Set([
  '$ping',
  '/api/getGraphList',
  '/api/getGraph',
  '/api/getDevList',
  '/api/getVarScopeList',
  '/api/getVarList',
  '/api/getVarValue',
  '/api/getLog',
]);
export interface SessionOptions {
  directory: string;
  host: string;
  signal: AbortSignal;
  passcode(signal: AbortSignal): Promise<string>;
  connect?: typeof connectWs;
  rpcTimeoutMs?: number;
  idleMs?: number;
  socketBaseDir?: string;
  consumeWrite?: (method: string, leaseId: string) => boolean;
}
/** Embed the upstream session service in DSH; no CLI, child process or global session file. */
export async function startReadSession(
  options: SessionOptions,
): Promise<RunAgentMainHandle> {
  const { signal, host, directory } = options;
  signal.throwIfAborted();
  // Probe transport reachability before consuming a new single-use code.
  const transport = await (options.connect ?? connectWs)({
    url: toWsUrl(host),
    connectTimeoutMs: 8000,
  });
  const abort = () => {
    void Promise.resolve(transport.close()).catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  const store = new SessionStore({
    path: join(directory, 'agent-session.json'),
  });
  let running: Awaited<ReturnType<typeof runAgent>> | undefined;
  let done: Promise<void> | undefined;
  try {
    signal.throwIfAborted();
    const code = await options.passcode(signal);
    signal.throwIfAborted();
    const handshake = await runPasscodeHandshake({ transport, passcode: code });
    signal.throwIfAborted();
    // Short, private socket names also work with Darwin's sockaddr_un limit.
    const runtime = join(
      options.socketBaseDir ?? join(homedir(), '.dsh', 'run'),
      'gateway-' +
        createHash('sha256').update(directory).digest('hex').slice(0, 12),
    );
    await mkdir(runtime, { recursive: true, mode: 0o700 });
    const info = await lstat(runtime);
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      (process.getuid && info.uid !== process.getuid())
    )
      throw new Error('网关运行目录不是当前用户的私有目录。');
    await chmod(runtime, 0o700);
    const endpoint = resolveAgentInstanceEndpoint({
      host,
      baseDir: runtime,
      platform: process.platform,
      instanceId: randomUUID(),
    });
    const meta = {
      agentStartedAt: new Date().toISOString(),
      agentVersion: VERSION,
    };
    running = await runAgent({
      host,
      transport,
      handshake,
      socketPath: endpoint.path,
      mutationLockDir: runtime,
      idleMs: options.idleMs ?? 15 * 60_000,
      rpcTimeoutMs: options.rpcTimeoutMs ?? 10_000,
      meta,
      createServer: (config) =>
        createIpcServer({
          ...config,
          handler: (request, context) => {
            const allowed =
              request.kind === 'write'
                ? context.leaseId &&
                  options.consumeWrite?.(request.method, context.leaseId)
                : READ_METHODS.has(request.method);
            if (!allowed) throw new ConfigError('此网关请求未获得授权。');
            return config.handler(request, context);
          },
        }),
    });
    const entry = {
      host,
      pid: process.pid,
      socketPath: endpoint.path,
      ...meta,
      lastValidatedAt: meta.agentStartedAt,
    };
    signal.throwIfAborted();
    await store.write(entry);
    done = running.done.then(() => store.deleteIfMatch(entry)).then(() => {});
    // Observe rejection immediately; stop/done still report cleanup failures.
    void done.catch(() => {});
    const handle = running,
      completion = done;
    signal.throwIfAborted();
    return {
      socketPath: endpoint.path,
      done: completion,
      async stop() {
        await handle.stop();
        await completion;
      },
    };
  } catch (error) {
    if (running) await running.stop().catch(() => {});
    await done?.catch(() => {});
    await Promise.resolve(transport.close()).catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
