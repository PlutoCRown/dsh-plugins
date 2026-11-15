import { z } from 'zod';
import { access, mkdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { Store, readJson, writePrivate } from './store.js';
import {
  DEFAULT_REVISION,
  OFFICIAL_LICENSE,
  OFFICIAL_REPOSITORY,
  type ServerInstallation,
  type ServerPolicy,
  type ServerRelease,
  type ServerStatus,
} from './server-types.js';
import {
  privateLog,
  portOccupied,
  runCommand,
  signalProcess,
  type RunCommand,
} from './server-process.js';
import { errorMessage, type Settings } from './types.js';
import { backupDatabase, lease } from './server-data.js';

export interface ServerDependencies {
  run?: RunCommand;
  spawn?: typeof spawn;
  occupied?: (port: number) => Promise<boolean>;
  fetch?: typeof fetch;
  platform?: NodeJS.Platform;
  startupTimeoutMs?: number;
}
const refSchema = z
  .string()
  .regex(/^(?:[a-f0-9]{40}|v?\d[A-Za-z0-9._-]{0,79})$/);
const policySchema = z.object({
  mode: z.enum(['managed', 'external']),
  autoStart: z.boolean(),
  port: z.int().min(1024).max(65535),
  ref: refSchema,
});
const policyPatch = policySchema.exactPartial().strict();
const releaseSchema = z.object({
  id: z.string().regex(/^[a-f0-9-]{36}$/),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  ref: refSchema,
  installedAt: z
    .string()
    .refine((value) => Number.isFinite(Date.parse(value))),
});
const installationSchema = z.object({
  active: releaseSchema.optional(),
  previous: releaseSchema.optional(),
});
const configSchema = z.looseObject({
  server: z
    .looseObject({
      url: z.string().optional(),
      token: z
        .string()
        .regex(/^[^\r\n]*$/)
        .optional(),
    })
    .optional(),
  directories: z.record(z.string(), z.unknown()).optional(),
});
function validatePolicy(value: unknown): ServerPolicy {
  const result = policySchema.safeParse(value);
  if (!result.success)
    throw new Error(
      '无效的服务端设置；版本应为官方 tag 或完整 commit SHA。',
    );
  return result.data;
}
export class OfficialServer {
  readonly root: string;
  private ready?: Promise<void>;
  private policy!: ServerPolicy;
  private installation: ServerInstallation = {};
  private phase: ServerStatus['phase'] = 'idle';
  private message = '';
  private logPath = '';
  private operation?: Promise<void>;
  private cancel?: AbortController;
  private child?: ChildProcess;
  private alive = false;
  private disposed = false;
  private editing = false;
  private releaseHome?: () => Promise<void>;
  private homeReleased: Promise<void> = Promise.resolve();
  private run: RunCommand;
  constructor(
    private store: Store,
    private dependencies: ServerDependencies = {},
  ) {
    this.root = join(store.directory, 'runtime');
    this.run = dependencies.run ?? runCommand;
  }
  initialize(): Promise<void> {
    return (this.ready ??= this.load());
  }
  private async load(): Promise<void> {
    const settings = await this.store.settings();
    const hasExisting =
      (await readJson<unknown>(
        join(settings.home, 'config.json'),
        null,
      )) !== null;
    const saved = await readJson<ServerPolicy | null>(
      join(this.root, 'policy.json'),
      null,
    );
    this.policy = validatePolicy(
      saved ?? {
        mode: hasExisting ? 'external' : 'managed',
        autoStart: true,
        port: 1810,
        ref: DEFAULT_REVISION,
      },
    );
    if (!saved)
      await writePrivate(join(this.root, 'policy.json'), this.policy);
    const installation = installationSchema.safeParse(
      await readJson(join(this.root, 'installation.json'), {}),
    );
    if (!installation.success)
      throw new Error('服务端版本记录损坏，请修复后重试。');
    this.installation = installation.data;
    if (
      this.policy.mode === 'managed' &&
      this.policy.autoStart &&
      this.installation.active &&
      !this.disposed
    )
      this.begin(() => this.startInternal());
  }
  async status(): Promise<ServerStatus> {
    await this.initialize();
    return {
      policy: { ...this.policy },
      installed: Boolean(this.installation.active),
      ...(this.installation.active
        ? { release: { ...this.installation.active } }
        : {}),
      phase: this.phase,
      busy: Boolean(this.operation),
      running: this.alive,
      message: this.message,
      logPath: this.logPath,
      repository: OFFICIAL_REPOSITORY,
      license: OFFICIAL_LICENSE,
      ...(this.alive
        ? { dashboardUrl: `http://127.0.0.1:${this.policy.port}/` }
        : {}),
    };
  }
  private begin(action: () => Promise<void>): void {
    if (this.disposed) throw new Error('Miloco 插件已卸载。');
    if (this.operation) throw new Error('已有服务端操作正在执行。');
    this.cancel = new AbortController();
    const operation = Promise.resolve()
      .then(() => {
        this.cancel!.signal.throwIfAborted();
        return action();
      })
      .catch((error) => {
        this.phase =
          this.cancel?.signal.aborted || this.disposed
            ? 'cancelled'
            : 'failed';
        this.message = errorMessage(error);
      })
      .finally(() => {
        if (this.operation === operation) this.operation = undefined;
        this.cancel = undefined;
      });
    this.operation = operation;
  }
  async configure(value: unknown): Promise<ServerStatus> {
    await this.initialize();
    if (this.disposed) throw new Error('Miloco 插件已卸载。');
    if (this.editing || this.operation || this.alive)
      throw new Error('请先停止托管服务和当前操作，再修改服务端设置。');
    const next = { ...this.policy, ...policyPatch.parse(value) };
    this.editing = true;
    try {
      await writePrivate(join(this.root, 'policy.json'), next);
      this.policy = next;
    } finally {
      this.editing = false;
    }
    return this.status();
  }
  async action(action: unknown): Promise<ServerStatus> {
    await this.initialize();
    if (this.disposed) throw new Error('Miloco 插件已卸载。');
    if (this.editing) throw new Error('正在保存服务端设置，请稍后重试。');
    if (action === 'cancel') {
      this.cancel?.abort();
      return this.status();
    }
    if (action === 'install') {
      if (this.alive) throw new Error('请先停止托管服务，再安装或更新。');
      if (!this.operation) this.begin(() => this.install());
    } else if (action === 'start') {
      if (!this.alive && !this.operation)
        this.begin(() => this.startInternal());
    } else if (action === 'stop') {
      if (this.operation)
        throw new Error('请先等待当前操作结束，或取消安装。');
      if (this.child) this.begin(() => this.stopInternal());
    } else throw new Error('不支持的服务端操作。');
    return this.status();
  }
  async updateSettings(
    value: Partial<Omit<Settings, 'pushToken'>>,
  ): Promise<Settings> {
    await this.initialize();
    if (
      !Object.hasOwn(value, 'home') ||
      value.home === (await this.store.settings()).home
    )
      return this.store.update(value);
    if (this.disposed || this.editing || this.operation || this.alive)
      throw new Error('请先停止托管服务和当前操作，再更改数据目录。');
    this.editing = true;
    try {
      return await this.store.update(value);
    } finally {
      this.editing = false;
    }
  }
  private directory(release: ServerRelease): string {
    return join(this.root, 'releases', release.id);
  }
  private step(phase: ServerStatus['phase'], message: string): void {
    this.phase = phase;
    this.message = message;
  }
  private async install(): Promise<void> {
    if ((this.dependencies.platform ?? process.platform) === 'win32')
      throw new Error('官方 Miloco 请在 macOS、Linux 或 WSL 中运行。');
    const releaseInstall = await lease(join(this.root, 'install.lock'));
    const controller = this.cancel!;
    const id = randomUUID(),
      folder = join(this.root, 'releases', id),
      source = join(folder, 'source');
    this.logPath = join(this.root, 'logs', `install-${id}.log`);
    const ref = this.policy.ref;
    const options = {
      signal: controller.signal,
      logPath: this.logPath,
      env: {
        CI: 'true',
        GIT_TERMINAL_PROMPT: '0',
        GIT_DIR: undefined,
        GIT_WORK_TREE: undefined,
        GIT_INDEX_FILE: undefined,
        PYTHONNOUSERSITE: '1',
        UV_PROJECT_ENVIRONMENT: join(source, 'backend/.venv'),
        MILOCO_HOME: join(folder, 'probe-home'),
      },
    };
    let committed = false;
    try {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      this.step('checking', '检查 Git、uv 和 pnpm。');
      for (const command of ['git', 'uv', 'pnpm']) {
        const version = await this.run(command, ['--version'], {
          ...options,
          cwd: folder,
          timeoutMs: 10_000,
        });
        if (command === 'pnpm') {
          const match = /^(\d+)\.(\d+)\./.exec(version.trim());
          if (
            !match ||
            Number(match[1]) < 12 ||
            (Number(match[1]) === 12 && Number(match[2]) < 7)
          )
            throw new Error(
              '完整源码安装需要 pnpm 12.7 或更新版本，请先升级 pnpm。',
            );
        }
      }
      this.step('downloading', '正在从小米官方仓库下载完整源码。');
      await this.run('git', ['init', source], { ...options, cwd: folder });
      await this.run(
        'git',
        ['remote', 'add', 'origin', OFFICIAL_REPOSITORY],
        {
          ...options,
          cwd: source,
        },
      );
      await this.run('git', ['fetch', '--depth', '1', 'origin', ref], {
        ...options,
        cwd: source,
      });
      await this.run('git', ['checkout', '--detach', 'FETCH_HEAD'], {
        ...options,
        cwd: source,
      });
      const revision = (
        await this.run('git', ['rev-parse', 'HEAD'], {
          ...options,
          cwd: source,
        })
      ).trim();
      if (
        !/^[a-f0-9]{40}$/.test(revision) ||
        (/^[a-f0-9]{40}$/.test(ref) && revision !== ref)
      )
        throw new Error('官方源码版本校验失败。');
      for (const file of [
        'LICENSE.md',
        'backend/uv.lock',
        'backend/miloco/src/miloco/main.py',
        'web/pnpm-lock.yaml',
      ])
        await access(join(source, file));
      this.step('python', '正在准备完整官方 Python 环境。');
      await this.run(
        'uv',
        [
          'sync',
          '--locked',
          '--no-dev',
          '--python',
          '3.11',
          '--project',
          join(source, 'backend'),
        ],
        { ...options, cwd: join(source, 'backend') },
      );
      this.step('web', '正在安装依赖并构建官方 Web 面板。');
      await this.run(
        'pnpm',
        [
          '--ignore-workspace',
          'install',
          '--frozen-lockfile',
          '--allow-build=esbuild',
        ],
        { ...options, cwd: join(source, 'web') },
      );
      await this.run('pnpm', ['--ignore-workspace', 'run', 'build'], {
        ...options,
        cwd: join(source, 'web'),
      });
      this.step('verifying', '正在检查完整服务端入口和面板资源。');
      for (const file of [
        'web/dist/index.html',
        'web/dist/watch.html',
        'web/dist/assets',
        'web/dist/fonts',
        'backend/miloco/src/miloco/perception/models/det_4C.onnx',
      ])
        await access(join(source, file));
      const modelHeader = await readFile(
        join(
          source,
          'backend/miloco/src/miloco/perception/models/det_4C.onnx',
        ),
      );
      if (
        modelHeader
          .subarray(0, 80)
          .toString()
          .startsWith('version https://git-lfs.github.com/spec/')
      )
        throw new Error(
          '官方模型仍为 Git LFS 指针，请安装 Git LFS 后重新安装。',
        );
      await this.run(
        join(source, 'backend/.venv/bin/python'),
        [
          '-c',
          'from miloco.main import start_server; assert callable(start_server)',
        ],
        { ...options, cwd: join(source, 'backend') },
      );
      await this.run('git', ['diff', '--exit-code', 'HEAD', '--'], {
        ...options,
        cwd: source,
      });
      controller.signal.throwIfAborted();
      if (this.disposed) throw new Error('插件已卸载。');
      const release: ServerRelease = {
        id,
        revision,
        ref,
        installedAt: new Date().toISOString(),
      };
      const next = {
        active: release,
        ...(this.installation.active
          ? { previous: this.installation.active }
          : {}),
      };
      await writePrivate(join(this.root, 'installation.json'), next);
      this.installation = next;
      committed = true;
      this.step('idle', '完整官方服务端已安装。');
      if (
        this.policy.mode === 'managed' &&
        this.policy.autoStart &&
        !this.disposed
      )
        await this.startInternal();
    } finally {
      try {
        if (!committed) await rm(folder, { recursive: true, force: true });
      } finally {
        await releaseInstall();
      }
    }
  }
  private async startInternal(): Promise<void> {
    if (this.disposed) throw new Error('插件已卸载。');
    if (this.policy.mode !== 'managed')
      throw new Error('请先选择由插件管理服务端。');
    if (this.child || this.alive) return;
    const release = this.installation.active;
    if (!release) throw new Error('请先点击安装 Miloco 服务端。');
    if (
      await (this.dependencies.occupied ?? portOccupied)(this.policy.port)
    )
      throw new Error(
        '后端端口已被其他服务占用；请修改端口或自行停止原服务。插件不会停止外部进程。',
      );
    const controller = this.cancel!;
    const source = join(this.directory(release), 'source'),
      python = join(source, 'backend/.venv/bin/python');
    await access(python);
    const settings = await this.store.settings(),
      configPath = join(settings.home, 'config.json');
    const parsed = configSchema.safeParse(await readJson(configPath, {}));
    if (!parsed.success)
      throw new Error('Miloco 配置格式无效，未覆盖现有配置。');
    const config = parsed.data;
    if (config.server?.url) {
      const previousUrl = new URL(config.server.url);
      const previousPort = Number(
        previousUrl.port || (previousUrl.protocol === 'https:' ? 443 : 80),
      );
      if (
        ['127.0.0.1', 'localhost', '[::1]'].includes(
          previousUrl.hostname,
        ) &&
        previousPort !== this.policy.port &&
        (await (this.dependencies.occupied ?? portOccupied)(previousPort))
      )
        throw new Error(
          '该数据目录的原服务仍在运行，请先停止原服务，或使用独立的数据目录。',
        );
    }
    await this.homeReleased;
    const releaseHome = await lease(
      join(settings.home, '.dsh-miloco-runtime.lock'),
    );
    this.releaseHome = releaseHome;
    try {
      // Configure documented runtime paths only; keep every official feature and user preference.
      const next = {
        ...config,
        server: {
          ...config.server,
          host: '127.0.0.1',
          port: this.policy.port,
          url: `http://127.0.0.1:${this.policy.port}`,
          python_bin: python,
          token: config.server?.token || randomBytes(32).toString('hex'),
        },
        directories: {
          ...config.directories,
          static: join(source, 'web/dist'),
          models: join(
            source,
            'backend/miloco/src/miloco/perception/models',
          ),
        },
      };
      const backup = join(
        this.root,
        'backups',
        `${Date.now()}-${randomUUID()}`,
      );
      if ((await readJson<unknown>(configPath, null)) !== null)
        await writePrivate(join(backup, 'config.json'), config);
      await backupDatabase(settings.home, backup, config);
      await writePrivate(configPath, next);
      this.logPath = join(this.root, 'logs', `server-${release.id}.log`);
      const log = await privateLog(this.logPath);
      this.step('starting', '正在启动完整官方 Miloco 服务端。');
      const child = (this.dependencies.spawn ?? spawn)(
        python,
        ['-m', 'miloco.main'],
        {
          cwd: join(source, 'backend'),
          env: {
            ...process.env,
            MILOCO_HOME: settings.home,
            MILOCO_SUPERVISED: '1',
            PYTHONNOUSERSITE: '1',
          },
          detached: process.platform !== 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      this.child = child;
      log.on('error', () => {
        this.step(
          'failed',
          '无法写入 Miloco 日志，请检查磁盘空间和权限。',
        );
        signalProcess(child, 'SIGTERM');
      });
      let logBytes = 0;
      const append = (chunk: Buffer) => {
        if (logBytes < 8 * 1024 * 1024) {
          logBytes += chunk.length;
          log.write(chunk);
        }
      };
      child.stdout?.on('data', append);
      child.stderr?.on('data', append);
      let exitError = '';
      child.once('error', () => {
        exitError = '无法启动官方 Python 入口，请检查安装环境。';
      });
      child.once('close', () => {
        log.end();
        if (this.child !== child) return;
        this.child = undefined;
        this.alive = false;
        if (this.releaseHome === releaseHome) {
          this.releaseHome = undefined;
          this.homeReleased = releaseHome().catch(() => {});
        }
        if (this.phase !== 'stopping' && !this.disposed)
          this.step(
            'failed',
            exitError || 'Miloco 服务端已退出，请查看本机日志。',
          );
      });
      const deadline =
        Date.now() + (this.dependencies.startupTimeoutMs ?? 90_000);
      try {
        while (Date.now() < deadline) {
          controller.signal.throwIfAborted();
          if (this.disposed) throw new Error('插件已卸载。');
          if (
            exitError ||
            child.exitCode !== null ||
            child.signalCode !== null
          )
            throw new Error(
              exitError || 'Miloco 服务端启动失败，请查看本机日志。',
            );
          try {
            const response = await (this.dependencies.fetch ?? fetch)(
              `${next.server.url}/api/miot/status`,
              {
                redirect: 'error',
                headers: { Authorization: `Bearer ${next.server.token}` },
                signal: AbortSignal.any([
                  controller.signal,
                  AbortSignal.timeout(1500),
                ]),
              },
            );
            const value = (await response.json()) as {
              code?: unknown;
              data?: unknown;
            };
            if (response.ok && value.code === 0 && value.data) {
              this.alive = true;
              this.step('running', '完整官方 Miloco 服务端正在运行。');
              return;
            }
          } catch {
            /* Startup may still be initializing the official SDK. */
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        throw new Error('Miloco 启动超时，请查看本机日志。');
      } catch (error) {
        await this.stopInternal();
        throw error;
      }
    } catch (error) {
      if (this.releaseHome === releaseHome) {
        this.releaseHome = undefined;
        await releaseHome();
      }
      throw error;
    }
  }
  private async stopInternal(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.step('stopping', '正在停止插件启动的 Miloco 进程。');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(
        () => signalProcess(child, 'SIGKILL'),
        20_000,
      );
      timer.unref();
      child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
      signalProcess(child, 'SIGTERM');
      if (child.exitCode !== null || child.signalCode !== null) {
        clearTimeout(timer);
        resolve();
      }
    });
    if (this.child === child) this.child = undefined;
    if (this.releaseHome) {
      const release = this.releaseHome;
      this.releaseHome = undefined;
      await release();
    }
    await this.homeReleased;
    this.alive = false;
    this.step('idle', '托管服务已停止，账号和数据保留。');
  }
  async dispose(): Promise<void> {
    this.disposed = true;
    this.cancel?.abort();
    await this.operation;
    await this.stopInternal();
  }
}
