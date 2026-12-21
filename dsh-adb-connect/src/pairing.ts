import {
  devicesSchema,
  type DeviceInfo,
  type DeviceMessage,
  type ListedDevice,
  type MessageMode,
  settingsSchema,
  savedStateSchema,
  type SavedSettings,
  type ConnectionEvent,
  type PairingStatus,
} from './schema.js';
export type { ConnectionEvent, PairingStatus } from './schema.js';
import { spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import {
  access,
  mkdir,
  readFile,
  realpath,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises';
import { constants } from 'node:fs';
import { z } from 'zod';
import {
  HelperServer,
  lanAddresses,
  serviceName,
  type Report,
} from './helper.js';
import { homedir } from 'node:os';
import { basename, delimiter, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { toString as renderQr } from 'qrcode';

const activeStates = new Set(['waiting', 'pairing', 'connecting']);
const message: Record<string, string> = {
  waiting: '等待手机扫描二维码…',
  pairing: '已扫描，正在配对…',
  connecting: '已配对，正在连接…',
  connected: '手机已连接。',
  cancelled: '已取消配对。',
  expired: '二维码已过期，请重新生成。',
  error: '连接未完成，请检查无线调试后重试。',
};

export interface ExecuteResult {
  code: number | null;
  output: string;
}

export interface ExecuteOptions {
  input?: string;
  signal?: AbortSignal;
  timeout?: number;
}

export type Runner = (
  file: string,
  args: readonly string[],
  extra?: ExecuteOptions,
) => Promise<ExecuteResult>;

const serviceRecord = z
  .object({
    name: z.string().min(1),
    kind: z.enum(['_adb-tls-pairing._tcp', '_adb-tls-connect._tcp']),
    ip: z
      .union([z.ipv4(), z.ipv6()])
      .refine(
        (ip) =>
          !['0.0.0.0', '::'].includes(ip) &&
          !/^2(?:2[4-9]|3\d)\./.test(ip) &&
          !/^ff/i.test(ip),
      ),
    port: z
      .string()
      .regex(/^\d{1,5}$/)
      .transform(Number)
      .pipe(z.int().min(1).max(65535)),
    endpoint: z.string(),
  })
  .transform(({ port: _port, ...service }) => service);
export type MdnsService = z.infer<typeof serviceRecord>;

const deviceRow = z
  .string()
  .trim()
  .transform((line) => {
    const [endpoint, state, ...details] = line.split(/\s+/);
    const model = details
      .find((field) => field.startsWith('model:'))
      ?.slice(6);
    return {
      endpoint,
      state,
      ...(model ? { model: model.replaceAll('_', ' ') } : {}),
    };
  })
  .pipe(devicesSchema.element.extend({ state: z.literal('device') }));

export function onlineDevices(output: string): ListedDevice[] {
  const devices = new Map<string, ListedDevice>();
  for (const line of output.split(/\r?\n/)) {
    const row = deviceRow.safeParse(line);
    if (!row.success) continue;
    const { endpoint, model } = row.data;
    devices.set(endpoint, { endpoint, model });
  }
  return [...devices.values()];
}

export type PairingState =
  | 'waiting'
  | 'pairing'
  | 'connecting'
  | 'connected'
  | 'cancelled'
  | 'expired'
  | 'error';

export interface PairingSession {
  id: string;
  session_id: string;
  name: string;
  secret?: string;
  svg?: string;
  callback?: { address: string; port: number };
  mdns_unavailable?: boolean;
  state: PairingState;
  expires_at: number;
  adb_path: string;
}

export interface PhonePairingOptions {
  directory: string;
  notify: (event: DeviceMessage) => Promise<void>;
  runner?: Runner;
  apk?: URL;
  clock?: () => number;
  wait?: (
    ms: number,
    value: undefined,
    options: { signal?: AbortSignal },
  ) => Promise<unknown>;
  env?: NodeJS.ProcessEnv;
}

interface SavedState {
  events: ConnectionEvent[];
}

/** Never invoke a shell or put the pairing password in argv / logs. */
export function execute(
  file: string,
  args: readonly string[],
  options: ExecuteOptions = {},
): Promise<ExecuteResult> {
  const { input, signal, timeout = 5000 } = options;
  return new Promise((ok, fail) => {
    const child = spawn(file, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      signal,
      killSignal: 'SIGKILL',
      windowsHide: true,
    });
    if (!child.stdout || !child.stdin || !child.stderr) {
      child.kill('SIGKILL');
      fail(new Error('ADB 进程没有可用的输入输出。'));
      return;
    }
    let output = '';
    let size = 0;
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.stdout.on('data', (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString();
      size += text.length;
      if (size > 128 * 1024) child.kill('SIGKILL');
      else output += text;
    });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.once('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      ok({ code, output: output.trim() });
    });
    child.stdin.end(input ?? '');
  });
}

export function mdnsServices(text: string): MdnsService[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = /^(\S+)\s+(\S+)\s+((\[[^\]]+\]|[^\s\[\]]+):(\d+))$/.exec(
      line.trim(),
    );
    if (!match) return [];
    const parsed = serviceRecord.safeParse({
      name: match[1].replace(/\.$/, ''),
      kind: match[2].replace(/\.$/, ''),
      endpoint: match[3],
      ip: match[4].replace(/^\[|\]$/g, ''),
      port: match[5],
    });
    return parsed.success ? [parsed.data] : [];
  });
}

export class PhonePairing {
  readonly directory: string;
  private readonly notify: (event: DeviceMessage) => Promise<void>;
  private readonly runner: Runner;
  private readonly apk?: URL;
  private readonly clock: () => number;
  private readonly wait: (
    ms: number,
    value: undefined,
    options: { signal?: AbortSignal },
  ) => Promise<unknown>;
  private readonly env: NodeJS.ProcessEnv;
  readonly sessions = new Map<string, PairingSession>();
  private readonly controllers = new Map<string, AbortController>();
  readonly workers = new Set<Promise<void>>();
  private closed = false;
  private helper?: {
    owner: string;
    server: HelperServer;
    timer: ReturnType<typeof setTimeout>;
  };
  private readonly reports = new Map<
    string,
    { source: string; data: Report }
  >();
  private readonly writes = new Map<string, Promise<void>>();
  private mutations: Promise<unknown> = Promise.resolve();
  adb: string | null = null;
  readonly loading: Promise<void>;
  private saved: SavedState = { events: [] };
  private settings: SavedSettings = settingsSchema.parse({});

  constructor(options: PhonePairingOptions) {
    this.directory = options.directory;
    this.notify = options.notify;
    this.runner = options.runner ?? execute;
    this.apk = options.apk;
    this.clock = options.clock ?? Date.now;
    this.wait = options.wait ?? pause;
    this.env = options.env ?? process.env;
    this.loading = this.load();
  }

  private async load(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      this.saved = savedStateSchema.parse(
        JSON.parse(
          await readFile(join(this.directory, 'state.json'), 'utf8'),
        ),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error('连接回执无法读取，原文件未被覆盖。');
      this.saved = { events: [] };
    }
    // A crash between durable admission and the local receipt is ambiguous.
    // Surface it for inspection; never replay a potentially admitted message.
    for (const event of this.saved.events)
      if (event.notification === 'dispatching')
        event.notification = 'interrupted';
    try {
      this.settings = settingsSchema.parse(
        JSON.parse(
          await readFile(join(this.directory, 'settings.json'), 'utf8'),
        ),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error('ADB 设置无法读取，原文件未被覆盖。');
      this.settings = settingsSchema.parse({});
    }
    await this.detect();
  }

  private async persist(name: string, data: unknown): Promise<void> {
    const file = join(this.directory, `${name}.json`);
    const snapshot = JSON.stringify(data);
    const pending = (this.writes.get(name) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        await writeFile(`${file}.tmp`, snapshot, { mode: 0o600 });
        await rename(`${file}.tmp`, file);
      });
    this.writes.set(name, pending);
    await pending;
  }

  private mutate<T>(work: () => Promise<T>): Promise<T> {
    const pending = this.mutations.catch(() => {}).then(work);
    this.mutations = pending;
    return pending;
  }

  private async validate(path: string): Promise<string> {
    if (!isAbsolute(path) || !/^adb(?:\.exe)?$/i.test(basename(path)))
      throw new Error('请选择名为 adb（Windows 为 adb.exe）的绝对路径。');
    try {
      const canonical = await realpath(path);
      if (!(await stat(canonical)).isFile()) throw new Error('not a file');
      await access(
        canonical,
        process.platform === 'win32' ? constants.F_OK : constants.X_OK,
      );
      const result = await this.runner(canonical, ['version']);
      if (
        result.code !== 0 ||
        !/Android Debug Bridge version/.test(result.output)
      )
        throw new Error('not adb');
      return canonical;
    } catch {
      throw new Error(
        '此文件不是可运行的 Android SDK adb，请选择 platform-tools 中的 adb。',
      );
    }
  }

  private async detect(): Promise<void> {
    const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
    const sdk = [
      this.env.ANDROID_HOME,
      this.env.ANDROID_SDK_ROOT,
      join(homedir(), 'Library/Android/sdk'),
      join(homedir(), 'Android/Sdk'),
      this.env.LOCALAPPDATA && join(this.env.LOCALAPPDATA, 'Android/Sdk'),
    ];
    const candidates = [
      this.settings.adb_path,
      ...(this.env.PATH ?? '')
        .split(delimiter)
        .filter(Boolean)
        .map((dir) => resolve(dir, exe)),
      ...sdk
        .filter((dir): dir is string => Boolean(dir))
        .map((dir) => join(dir, 'platform-tools', exe)),
      '/opt/homebrew/bin/adb',
      '/usr/local/bin/adb',
    ];
    for (const path of new Set(
      candidates.filter((path): path is string => Boolean(path)),
    )) {
      try {
        this.adb = await this.validate(path);
        return;
      } catch {
        /* try the next candidate */
      }
    }
    this.adb = null;
  }

  setPath(path: string, owner?: string, replaceId?: string) {
    return this.mutate(async () => {
      await this.loading;
      const adb = await this.validate(path);
      const current = [...this.sessions.values()].find((item) =>
        activeStates.has(item.state),
      );
      this.expire(current);
      if (current && activeStates.has(current.state)) {
        if (
          current.state !== 'waiting' ||
          current.session_id !== owner ||
          current.id !== replaceId
        )
          throw new Error('请先取消正在进行的配对，再修改 ADB 路径。');
        this.finish(current, 'cancelled');
      }
      const next = { ...this.settings, adb_path: adb };
      await this.persist('settings', next);
      this.settings = next;
      this.adb = adb;
    });
  }

  async setMessageMode(mode: MessageMode): Promise<void> {
    return this.mutate(async () => {
      await this.loading;
      const next = { ...this.settings, message_mode: mode };
      await this.persist('settings', next);
      this.settings = next;
    });
  }

  private expire(session: PairingSession | undefined): void {
    if (
      session &&
      activeStates.has(session.state) &&
      this.clock() >= session.expires_at
    )
      this.finish(session, 'expired');
  }

  private finish(session: PairingSession, state: PairingState): void {
    this.reports.delete(session.id);
    session.state = state;
    session.secret = undefined;
    session.svg = undefined;
    this.controllers.get(session.id)?.abort();
    this.controllers.delete(session.id);
  }

  async status(sessionId: string): Promise<PairingStatus> {
    await this.loading;
    const session = [...this.sessions.values()].findLast(
      (item) => item.session_id === sessionId,
    );
    this.expire(session);
    const visible = session
      ? (({ secret: _secret, svg: _svg, callback: _callback, ...rest }) =>
          rest)(session)
      : undefined;
    return {
      helper:
        this.helper?.owner === sessionId
          ? this.helper.server.info
          : undefined,
      adb_available: !!this.adb,
      adb_path: this.adb,
      picker_available: process.platform === 'darwin',
      message_mode: this.settings.message_mode,
      session:
        session && visible
          ? { ...visible, detail: message[session.state] ?? '' }
          : null,
      connection:
        this.saved.events.findLast(
          (event) => event.session_id === sessionId,
        ) ?? null,
    };
  }

  private stopHelper(): void {
    const current = this.helper;
    if (!current) return;
    this.helper = undefined;
    clearTimeout(current.timer);
    current.server.close();
    // Discard pending callbacks without cancelling the shared QR or mDNS worker.
    for (const session of this.sessions.values()) {
      if (session.session_id === current.owner && session.state === 'waiting')
        this.reports.delete(session.id);
    }
  }

  closeHelper(owner: string, id: string) {
    return this.mutate(async () => {
      if (this.helper?.owner === owner && this.helper.server.info.id === id)
        this.stopHelper();
      return this.status(owner);
    });
  }

  openHelper(
    owner: string,
    id: string,
    address?: string,
    downloadOnly = false,
    pairingId?: string,
  ) {
    return this.mutate(async () => {
      await this.loading;
      if (this.closed) throw new Error('手机连接插件正在退出。');
      const current = [...this.sessions.values()].findLast((item) =>
        activeStates.has(item.state),
      );
      this.expire(current);
      if (
        (this.helper && this.helper.owner !== owner) ||
        (current &&
          activeStates.has(current.state) &&
          (current.session_id !== owner || current.state !== 'waiting'))
      )
        throw new Error('已有配对正在进行。');
      const waiting = current?.state === 'waiting' ? current : undefined;
      if (
        (!waiting && !downloadOnly) ||
        (pairingId && waiting?.id !== pairingId)
      )
        throw new Error('配对状态已变更，请重试。');
      const addresses = lanAddresses();
      const target = waiting?.callback;
      const bindAddress = address ?? target?.address ?? addresses[0];
      const changingNetwork =
        !!waiting && !!address && target?.address !== address;
      if (waiting && !changingNetwork && !target)
        throw new Error(
          '此二维码未包含局域网地址，请连接 Wi-Fi 后重新生成。',
        );
      const existing = this.helper?.server;
      if (
        existing &&
        existing.info.address === bindAddress &&
        (!target || existing.port === target.port)
      )
        return this.status(owner);
      const server = await HelperServer.open(
        id,
        bindAddress,
        addresses,
        (source, data) => {
          if (this.helper?.server !== server) return false;
          const session = [...this.sessions.values()].find(
            (item) => item.name === data.name && item.session_id === owner,
          );
          if (
            !session ||
            !this.live(session) ||
            session.callback?.port !== server.port ||
            session.callback.address !== server.info.address ||
            this.reports.has(session.id)
          )
            return false;
          this.reports.set(session.id, { source, data });
          return true;
        },
        this.apk,
        changingNetwork ? 0 : target?.port,
      );
      this.expire(waiting);
      if (this.closed || (waiting && waiting.state !== 'waiting')) {
        server.close();
        throw new Error('配对状态已变更。');
      }
      this.stopHelper();
      const timer = setTimeout(
        () => {
          if (this.helper?.server === server) this.stopHelper();
        },
        Math.max(0, server.info.expires_at - Date.now()),
      );
      timer.unref();
      this.helper = { owner, server, timer };
      // Only an explicit network change invalidates an existing callback address.
      if (changingNetwork && waiting) {
        this.finish(waiting, 'cancelled');
        return this.createPairing(owner);
      }
      return this.status(owner);
    });
  }

  start(sessionId: string, replaceId?: string): Promise<PairingStatus> {
    return this.mutate(() => {
      const previous = replaceId ? this.sessions.get(replaceId) : undefined;
      if (previous?.session_id === sessionId && previous.state === 'waiting')
        this.finish(previous, 'cancelled');
      return this.createPairing(sessionId);
    });
  }

  private async createPairing(sessionId: string): Promise<PairingStatus> {
    await this.loading;
    if (this.closed) throw new Error('手机连接插件正在退出。');
    if (!this.adb) {
      await this.detect();
      if (!this.adb) return this.status(sessionId);
    }
    for (const session of this.sessions.values()) {
      this.expire(session);
      if (activeStates.has(session.state)) {
        if (session.session_id === sessionId) return this.status(sessionId);
        throw new Error('另一个会话正在配对，请先完成或取消。');
      }
    }
    const adb = this.adb;
    const id = randomBytes(16).toString('hex');
    const secret = randomBytes(24).toString('base64url');
    const helper =
      this.helper?.owner === sessionId ? this.helper.server : undefined;
    // Plan the callback without opening a socket. The assistant tab binds it later.
    const address = helper?.info.address ?? lanAddresses()[0];
    const callback = address
      ? { address, port: helper?.port ?? randomInt(49152, 65536) }
      : undefined;
    const name = callback
      ? serviceName(callback.address, callback.port)
      : `studio-${randomBytes(8).toString('hex')}`;
    const svg = await renderQr(`WIFI:T:ADB;S:${name};P:${secret};;`, {
      type: 'svg',
      margin: 4,
      errorCorrectionLevel: 'M',
    });
    if (this.closed) throw new Error('手机连接插件正在退出。');
    const session: PairingSession = {
      id,
      session_id: sessionId,
      name,
      callback,
      secret,
      svg,
      state: 'waiting',
      expires_at: this.clock() + 120_000,
      adb_path: adb,
    };
    const controller = new AbortController();
    this.sessions.set(id, session);
    this.controllers.set(id, controller);
    // Bound retained finished sessions; durable receipts live separately.
    for (const [key, value] of this.sessions)
      if (this.sessions.size > 32 && !activeStates.has(value.state))
        this.sessions.delete(key);
    let worker!: Promise<void>;
    worker = this.pair(session, controller.signal).finally(() => {
      this.workers.delete(worker);
    });
    this.workers.add(worker);
    return this.status(sessionId);
  }

  async qr(sessionId: string, id: string): Promise<string> {
    await this.loading;
    const session = this.sessions.get(id);
    this.expire(session);
    if (
      !session ||
      session.session_id !== sessionId ||
      session.state !== 'waiting' ||
      !session.svg
    )
      throw new Error('二维码已失效，请重新生成。');
    return session.svg;
  }

  async cancel(sessionId: string, id: string): Promise<PairingStatus> {
    await this.loading;
    const session = this.sessions.get(id);
    if (session?.session_id === sessionId && activeStates.has(session.state))
      this.finish(session, 'cancelled');
    return this.status(sessionId);
  }

  private live(session: PairingSession): boolean {
    this.expire(session);
    return !this.closed && activeStates.has(session.state);
  }

  async devices(): Promise<ListedDevice[]> {
    await this.loading;
    if (!this.adb) return [];
    const result = await this.runner(this.adb, ['devices', '-l']);
    if (result.code !== 0) throw new Error('无法读取 ADB 设备列表。');
    return onlineDevices(result.output);
  }

  async injectDevice(sessionId: string, endpoint: string): Promise<void> {
    await this.loading;
    const adb = this.adb;
    if (
      !adb ||
      !(await this.devices()).some((item) => item.endpoint === endpoint)
    )
      throw new Error('设备已断开，请刷新设备列表。');
    const device = await this.readDevice(adb, endpoint);
    if (this.closed || adb !== this.adb)
      throw new Error('ADB 配置已变更，请重试。');
    await this.notify({
      id: 'phone-' + randomBytes(16).toString('hex'),
      session_id: sessionId,
      message_mode: 'inject',
      device,
      observed_at: new Date(this.clock()).toISOString(),
    });
  }

  private async readDevice(
    adb: string,
    endpoint: string,
    signal?: AbortSignal,
  ): Promise<DeviceInfo> {
    const device: DeviceInfo = {
      endpoint,
      adb_path: adb,
      transport_state: 'device',
    };
    for (const [label, prop] of [
      ['model', 'ro.product.model'],
      ['manufacturer', 'ro.product.manufacturer'],
      ['android', 'ro.build.version.release'],
    ] as const) {
      signal?.throwIfAborted();
      const result = await this.runner(
        adb,
        ['-s', endpoint, 'shell', 'getprop', prop],
        { signal },
      );
      if (result.code === 0) device[label] = result.output.slice(0, 120);
    }
    const verified = await this.runner(adb, ['-s', endpoint, 'get-state'], {
      signal,
    });
    if (verified.code !== 0 || verified.output !== 'device')
      throw new Error('设备已断开，请刷新设备列表。');
    return device;
  }

  private async pair(
    session: PairingSession,
    signal: AbortSignal,
  ): Promise<void> {
    const adb = (args: readonly string[], extra: ExecuteOptions = {}) =>
      this.runner(session.adb_path, args, { signal, ...extra });
    const services = async (pairedIp?: string): Promise<MdnsService[]> => {
      const reported = this.reports.get(session.id);
      if (reported && (!pairedIp || pairedIp === reported.source)) {
        const { source: ip, data } = reported;
        return [
          {
            name: data.name,
            ip,
            kind: '_adb-tls-pairing._tcp',
            endpoint: ip + ':' + data.pair,
          },
          {
            name: data.name,
            ip,
            kind: '_adb-tls-connect._tcp',
            endpoint: ip + ':' + data.connect,
          },
        ];
      }
      const result = await adb(['mdns', 'services']).catch((error) => {
        if (signal.aborted || !session.callback) throw error;
        return { code: 1, output: '' };
      });
      session.mdns_unavailable = result.code !== 0;
      if (session.mdns_unavailable) {
        if (session.callback) return [];
        throw new Error('mdns');
      }
      return mdnsServices(result.output);
    };
    try {
      let peer: MdnsService | undefined;
      while (this.live(session) && !peer) {
        peer = (await services()).find(
          (row) =>
            row.kind === '_adb-tls-pairing._tcp' && row.name === session.name,
        );
        if (!peer) await this.wait(1000, undefined, { signal });
      }
      if (!peer || !this.live(session)) return;
      session.state = 'pairing';
      session.svg = undefined;
      const paired = await adb(['pair', peer.endpoint], {
        input: `${session.secret}\n`,
        timeout: 15_000,
      });
      session.secret = undefined;
      if (!this.live(session)) return;
      if (paired.code || !paired.output.includes('Successfully paired'))
        throw new Error('pairing');
      session.state = 'connecting';
      while (this.live(session)) {
        const candidates = (await services(peer.ip)).filter(
          (row) => row.kind === '_adb-tls-connect._tcp' && row.ip === peer.ip,
        );
        for (const target of candidates) {
          if (!this.live(session)) return;
          await adb(['connect', target.endpoint]);
          const state = await adb(['-s', target.endpoint, 'get-state']);
          if (state.code !== 0 || state.output !== 'device') continue;
          const device = await this.readDevice(
            session.adb_path,
            target.endpoint,
            signal,
          );
          if (!this.live(session)) return;
          const event: ConnectionEvent = {
            id: `phone-${session.id}`,
            session_id: session.session_id,
            message_mode: this.settings.message_mode,
            device,
            observed_at: new Date(this.clock()).toISOString(),
            notification:
              this.settings.message_mode === 'none'
                ? 'skipped'
                : 'dispatching',
          };
          this.saved.events.push(event);
          this.saved.events = this.saved.events.slice(-32);
          await this.persist('state', this.saved);
          if (!this.live(session)) {
            event.notification = 'cancelled';
            await this.persist('state', this.saved);
            return;
          }
          // Capture the exact session at QR creation; changing Web focus never reroutes it.
          this.finish(session, 'connected');
          if (event.message_mode === 'none') return;
          try {
            await this.notify(structuredClone(event));
            event.notification = 'accepted';
          } catch {
            event.notification = 'failed';
          }
          await this.persist('state', this.saved);
          return;
        }
        await this.wait(1000, undefined, { signal });
      }
    } catch {
      if (activeStates.has(session.state)) this.finish(session, 'error');
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.stopHelper();
    await this.mutations.catch(() => {});
    for (const session of this.sessions.values())
      if (activeStates.has(session.state)) this.finish(session, 'cancelled');
    await Promise.allSettled([...this.workers]);
  }
}
