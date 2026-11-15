import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, chmod } from 'node:fs/promises';
import { dirname } from 'node:path';
import { connect } from 'node:net';

export interface CommandOptions {
  cwd: string;
  signal: AbortSignal;
  logPath: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}
export type RunCommand = (
  command: string,
  args: string[],
  options: CommandOptions,
) => Promise<string>;
export function signalProcess(
  child: ChildProcess,
  signal: NodeJS.Signals,
): void {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid)
    return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}
export async function privateLog(path: string): Promise<WriteStream> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const log = createWriteStream(path, { flags: 'a', mode: 0o600 });
  await new Promise<void>((resolve, reject) => {
    log.once('open', () => resolve());
    log.once('error', reject);
  });
  await chmod(path, 0o600);
  return log;
}
export const runCommand: RunCommand = async (command, args, options) => {
  options.signal.throwIfAborted();
  const log = await privateLog(options.logPath);
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '',
      written = 0,
      stopped = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      signalProcess(child, 'SIGTERM');
      killTimer = setTimeout(() => signalProcess(child, 'SIGKILL'), 1500);
      killTimer.unref();
    };
    const timer = setTimeout(stop, options.timeoutMs ?? 15 * 60_000);
    timer.unref();
    const append = (chunk: Buffer) => {
      if (written < 8 * 1024 * 1024) {
        log.write(chunk);
        written += chunk.length;
      }
    };
    child.stdout!.on('data', (chunk: Buffer) => {
      if (output.length < 65_536) output += chunk.toString();
      append(chunk);
    });
    child.stderr!.on('data', append);
    options.signal.addEventListener('abort', stop, { once: true });
    if (options.signal.aborted) stop();
    let failure: Error | undefined;
    log.on('error', () => {
      failure = new Error('无法写入安装日志，请检查磁盘空间和权限。');
      stop();
    });
    child.once('error', () => {
      failure = new Error(`无法执行 ${command}，请检查是否已安装并加入 PATH。`);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      options.signal.removeEventListener('abort', stop);
      log.end();
      if (options.signal.aborted || stopped)
        reject(new Error('操作已取消或超时。'));
      else if (failure) reject(failure);
      else if (code !== 0)
        reject(new Error(`${command} 执行失败，请查看本机安装日志。`));
      else resolve(output.trim());
    });
  });
};
export async function portOccupied(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    const finish = (value: boolean) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(500, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}
