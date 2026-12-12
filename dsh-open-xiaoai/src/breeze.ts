import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { synthesize } from './voice.js';

const health = z.object({
  engine: z.literal('breeze-mlx'),
  ready: z.literal(true),
});
const idleMs = 60_000;
type Owned = { child: ChildProcess; exited: Promise<void> };

// One worker per plugin. The MLX engine also serializes generation. Keep startup,
// synthesis and shutdown on the same queue so a new call cannot race an idle exit.
export class Breeze {
  private worker?: Owned;
  private idle?: ReturnType<typeof setTimeout>;
  private queue: Promise<void> = Promise.resolve();
  private epoch = new AbortController();
  private disposed = false;
  private starting = false;

  constructor(
    private readonly home: string,
    private readonly autoStart: () => boolean,
    private readonly port = 7891,
    private readonly idleDelay = idleMs,
  ) {}

  get state() {
    return this.starting ? 'starting' : this.worker ? 'running' : 'idle';
  }
  private get endpoint() {
    return 'http://127.0.0.1:' + this.port;
  }

  private async ready(signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(1500);
    const response = await fetch(this.endpoint + '/health', {
      redirect: 'error',
      proxy: false,
      signal: AbortSignal.any([signal, timeout]),
    }).catch((error: unknown) => {
      signal.throwIfAborted();
      if (
        error instanceof Error &&
        'cause' in error &&
        error.cause instanceof Error &&
        'code' in error.cause &&
        error.cause.code === 'ECONNREFUSED'
      )
        return null;
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'ECONNREFUSED'
      )
        return null;
      throw new Error('无法检查本机 Breeze 服务，请检查端口。');
    });
    if (!response) return false;
    if (
      !response.ok ||
      !health.safeParse(await response.json().catch(() => null)).success
    )
      throw new Error('本机端口未提供就绪的 Breeze 服务。');
    return true;
  }

  private async start(signal: AbortSignal) {
    signal.throwIfAborted();
    const child = spawn(
      join(this.home, 'run.sh'),
      [
        '--host',
        '127.0.0.1',
        '--port',
        String(this.port),
        '--parent-pid',
        String(process.pid),
      ],
      { stdio: 'ignore' },
    );
    const owned = {
      child,
      exited: new Promise<void>((resolve) => {
        child.once('error', () => resolve());
        child.once('exit', () => resolve());
      }),
    };
    this.worker = owned;
    this.starting = true;
    void owned.exited.then(() => {
      if (this.worker === owned) this.worker = undefined;
    });
    try {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
      while (this.worker === owned) {
        await delay(200, undefined, { signal: deadline });
        if (await this.ready(deadline)) return;
      }
      throw new Error('Breeze 启动失败，请检查本机 Breeze 目录、环境和模型。');
    } catch (error) {
      await this.stop();
      signal.throwIfAborted();
      throw error;
    } finally {
      this.starting = false;
    }
  }
  private async stop() {
    clearTimeout(this.idle);
    const owned = this.worker;
    if (!owned) return;
    owned.child.kill('SIGTERM');
    const force = setTimeout(() => {
      if (this.worker === owned) owned.child.kill('SIGKILL');
    }, 5000);
    await owned.exited;
    clearTimeout(force);
  }
  private exclusive<T>(task: () => Promise<T>) {
    const result = this.queue.then(task);
    this.queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  generate(text: string, caller: AbortSignal) {
    const signal = AbortSignal.any([caller, this.epoch.signal]);
    return this.exclusive(async () => {
      signal.throwIfAborted();
      clearTimeout(this.idle);
      try {
        if (!(await this.ready(signal))) {
          if (!this.autoStart())
            throw new Error(
              'Breeze 按需启动已关闭，且未检测到手动运行的服务。',
            );
          if (this.worker) throw new Error('Breeze 暂时不可用。');
          await this.start(signal);
        }
        signal.throwIfAborted();
        return await synthesize(text, signal, this.endpoint);
      } finally {
        if (this.worker && !this.disposed) {
          this.idle = setTimeout(() => {
            void this.exclusive(() => this.stop());
          }, this.idleDelay);
          this.idle.unref();
        }
      }
    });
  }
  reset(dispose = false) {
    this.disposed ||= dispose;
    this.epoch.abort();
    if (!this.disposed) this.epoch = new AbortController();
    return this.exclusive(() => this.stop());
  }
}
