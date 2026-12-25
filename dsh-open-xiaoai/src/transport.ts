import { z } from 'zod';
import { Playback } from './playback.js';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer, type Server } from 'node:http';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import volumeScript from './volume.sh' with { type: 'text' };
import { volumeSchema } from './public.js';
import { COMMANDS, recognition } from './protocol.js';
import { lightCommand, type Effect } from './lights.js';
import type { Recognition, Settings, TransportStatus } from './types.js';

const incoming = z.union([
  z.object({
    Response: z.object({
      id: z.string(),
      code: z.number().nullish(),
      data: z.unknown().optional(),
    }),
  }),
  z.object({
    Event: z.object({ event: z.string(), data: z.unknown().optional() }),
  }),
]);
const shellResult = z.object({
  exit_code: z.literal(0),
  stdout: z.string().optional(),
});
const deviceVolume = z
  .string()
  .trim()
  .regex(/^\d{1,3}$/)
  .transform(Number)
  .pipe(volumeSchema);
const volumeCommand = (args: string) => `set -- ${args}\n${volumeScript}`;
const playing = z.enum(['Playing', 'Paused', 'Idle']);
const record = z.object({
  tag: z.literal('record'),
  bytes: z
    .array(z.int().min(0).max(255))
    .min(4)
    .max(32768)
    .refine((b) => b.length % 4 === 0),
});

interface Peer {
  socket: WebSocket;
  lifetime: AbortController;
  alive: boolean;
}
interface Pending {
  peer: Peer;
  finish(error?: Error, value?: unknown): void;
}
export class Transport {
  readonly status: TransportStatus = {
    wakeState: 'offline',
    listening: false,
    connected: false,
    ready: false,
    clientVersion: '',
    model: '',
    rom: '',
    mic: 'unknown',
    playing: 'Idle',
    lastSeen: null,
    error: '',
  };
  private server?: Server;
  private sockets?: WebSocketServer;
  private peer?: Peer;
  private heartbeat?: ReturnType<typeof setInterval>;
  private wakeQueue: Promise<void> = Promise.resolve();
  private recording: Promise<void> = Promise.resolve();
  private receive?: (data: Buffer) => void;
  private pending = new Map<string, Pending>();
  private settings?: Settings;
  constructor(
    private onText: (
      event: Recognition,
      connection: { signal: AbortSignal; interrupt(): Promise<void> },
    ) => Promise<void>,
    private rpcTimeout = 12_000,
    private onDisconnect?: () => void,
  ) {}
  async configure(settings: Settings): Promise<void> {
    const before = this.settings;
    this.settings = settings;
    if (
      before &&
      before.enabled === settings.enabled &&
      before.bindHost === settings.bindHost &&
      before.port === settings.port &&
      before.peerAddress === settings.peerAddress &&
      before.token === settings.token &&
      this.server
    )
      return this.updateWake(settings);
    await this.stop();
    this.settings = settings;
    if (!settings.enabled) return;
    const server = createServer((_request, response) => {
      response.writeHead(404).end();
    });
    const sockets = new WebSocketServer({
      noServer: true,
      maxPayload: 262_144,
      perMessageDeflate: false,
      clientTracking: true,
    });
    this.server = server;
    this.sockets = sockets;
    server.on('upgrade', (request, socket, head) => {
      const current = this.settings;
      const address = request.socket.remoteAddress?.replace(/^::ffff:/, '');
      const actual = Buffer.from(request.url ?? ''),
        expected = Buffer.from('/device/' + current?.token);
      if (
        !current?.enabled ||
        request.headers.origin !== undefined ||
        address !== current.peerAddress ||
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      ) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      sockets.handleUpgrade(request, socket, head, (ws) => this.connected(ws));
    });
    server.on('error', () => {
      this.status.error = '无法监听音箱端口，请检查监听地址或端口占用。';
      this.status.listening = false;
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const failed = () =>
          reject(new Error('无法监听音箱端口，请检查监听地址或端口占用。'));
        server.once('error', failed);
        server.listen(settings.port, settings.bindHost, () => {
          server.removeListener('error', failed);
          resolve();
        });
      });
      this.status.listening = true;
      this.status.error = '';
      this.heartbeat = setInterval(() => {
        const peer = this.peer;
        if (!peer) return;
        if (!peer.alive) {
          peer.socket.terminate();
          this.disconnected(peer);
          return;
        }
        peer.alive = false;
        peer.socket.ping();
        if (this.status.ready && this.status.wakeState !== 'original')
          void this.syncWake(peer, 'renew');
      }, 20_000);
      this.heartbeat.unref();
    } catch (error) {
      await this.stop();
      this.status.error = '无法监听音箱端口，请检查监听地址或端口占用。';
      throw error;
    }
  }
  private connected(socket: WebSocket): void {
    if (this.peer) {
      const old = this.peer;
      this.disconnected(old);
      old.socket.terminate();
    }
    const peer: Peer = { socket, lifetime: new AbortController(), alive: true };
    this.peer = peer;
    Object.assign(this.status, {
      connected: true,
      wakeState: 'offline',
      ready: false,
      clientVersion: '',
      model: '',
      rom: '',
      mic: 'unknown',
      playing: 'Idle',
      lastSeen: Date.now(),
      error: '',
    });
    socket.on('error', () => {
      this.disconnected(peer);
      socket.terminate();
    });
    socket.on('close', () => this.disconnected(peer));
    socket.on('pong', () => {
      peer.alive = true;
    });
    socket.on('message', (raw, binary) => {
      if (this.peer !== peer || (binary && !this.receive)) return;
      let data: unknown;
      try {
        data = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (binary) {
        const frame = record.safeParse(data);
        if (frame.success) this.receive?.(Buffer.from(frame.data.bytes));
        return;
      }
      const parsed = incoming.safeParse(data);
      if (!parsed.success) return;
      this.status.lastSeen = Date.now();
      const message = parsed.data;
      if ('Response' in message) {
        const response = message.Response;
        const operation = this.pending.get(response.id);
        if (operation?.peer === peer)
          operation.finish(
            response.code ? new Error('音箱执行请求失败。') : undefined,
            response.data,
          );
      } else if (this.status.ready) {
        const event = message.Event;
        if (event.event === 'playing') {
          const state = playing.safeParse(event.data);
          if (state.success) this.status.playing = state.data;
        }
        const input = recognition(event);
        if (input)
          void this.onText(input, {
            signal: peer.lifetime.signal,
            interrupt: () => this.shell('abort_native', peer).then(() => {}),
          }).catch(() => {
            this.status.error = '原生识别交接失败。';
          });
      }
    });
    void (async () => {
      const version = await this.rpc('get_version', undefined, peer);
      await this.refresh(peer);
      if (this.peer === peer && !peer.lifetime.signal.aborted) {
        this.status.clientVersion =
          typeof version === 'string' ? version.slice(0, 128) : '';
        this.status.ready = true;
        void this.syncWake(peer, 'sync');
      }
    })().catch(() => {
      if (this.peer === peer) {
        this.status.error = '音箱初始化失败，请检查客户端后重连。';
        this.disconnected(peer);
        socket.close(1011, 'Initialization failed');
      }
    });
  }
  private disconnected(peer: Peer): void {
    peer.lifetime.abort(new Error('音箱连接已断开。'));
    for (const operation of [...this.pending.values()])
      if (operation.peer === peer)
        operation.finish(new Error('音箱连接已断开。'));
    if (this.peer === peer) {
      this.peer = undefined;
      this.status.connected = false;
      this.status.wakeState = 'offline';
      this.status.ready = false;
      this.onDisconnect?.();
    }
  }
  private rpc(
    command: string,
    payload: unknown,
    peer = this.peer,
  ): Promise<unknown> {
    if (
      !peer ||
      this.peer !== peer ||
      peer.socket.readyState !== WebSocket.OPEN ||
      peer.lifetime.signal.aborted
    )
      return Promise.reject(new Error('音箱未连接。'));
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(
        () => finish(new Error('音箱响应超时。')),
        this.rpcTimeout,
      );
      const finish = (error?: Error, value?: unknown) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        error ? reject(error) : resolve(value);
      };
      this.pending.set(id, { peer, finish });
      peer.socket.send(
        JSON.stringify({ Request: { id, command, payload } }),
        (error) => {
          if (error) finish(new Error('音箱请求发送失败。'));
        },
      );
    });
  }
  private async shell(
    action: keyof typeof COMMANDS,
    peer = this.peer,
  ): Promise<string> {
    return this.run(COMMANDS[action], peer);
  }
  private async run(command: string, peer = this.peer): Promise<string> {
    const result = shellResult.safeParse(
      await this.rpc('run_shell', command, peer),
    );
    if (!result.success) throw new Error('音箱命令执行失败。');
    return result.data.stdout ?? '';
  }
  get speakerSignal(): AbortSignal {
    if (!this.peer || !this.status.ready) throw new Error('音箱未就绪。');
    return this.peer.lifetime.signal;
  }
  capture(signal: AbortSignal, receive: (data: Buffer) => void) {
    const peer = this.peer;
    const operation = this.recording.then(async () => {
      if (!peer || this.peer !== peer || signal.aborted) return;
      const active = AbortSignal.any([signal, peer.lifetime.signal]);
      const checkMic = async () => {
        const enabled = await this.run(
          '[ ! -f /tmp/mipns/mute ] && echo on || echo off',
          peer,
        );
        if (enabled.trim() !== 'on') throw new Error('麦克风未开启。');
      };
      await checkMic();
      if (active.aborted) return;
      let last = Date.now();
      this.receive = (data) => {
        if (active.aborted) return;
        last = Date.now();
        receive(data);
      };
      let stopping: Promise<void> | undefined;
      const stop = () => {
        this.receive = undefined;
        if (this.peer === peer && !peer.lifetime.signal.aborted) {
          // Never wait on an unrelated shell RPC before requesting a stop.
          stopping ??= this.rpc('stop_recording', undefined, peer)
            .then(() => {})
            .catch(() => peer.socket.terminate());
        }
      };
      active.addEventListener('abort', stop, { once: true });
      try {
        await this.rpc(
          'start_recording',
          {
            pcm: 'mico_record',
            channels: 1,
            bits_per_sample: 32,
            sample_rate: 16000,
            period_size: 256,
            buffer_size: 1024,
          },
          peer,
        );
        while (!active.aborted) {
          await delay(500, undefined, { signal: active }).catch(() => {});
          if (active.aborted) break;
          if (Date.now() - last > 1800) throw new Error('音箱未返回音频。');
          await checkMic();
        }
      } finally {
        active.removeEventListener('abort', stop);
        stop();
        await stopping;
      }
    });
    this.recording = operation.catch(() => {});
    return operation;
  }
  private async volume(args: string) {
    const peer = this.peer;
    if (!peer || !this.status.ready) throw new Error('音箱未就绪。');
    const output = await this.run(volumeCommand(args), peer);
    if (peer !== this.peer) throw new Error('音箱连接已变更。');
    return deviceVolume.parse(output);
  }
  async readVolume() {
    if (!this.status.ready) return null;
    return this.volume('read').catch(() => null);
  }
  async setVolume(level: number) {
    return this.volume(`set ${level}`);
  }
  async say(text: string, signal: AbortSignal, volume?: number) {
    signal.throwIfAborted();
    // POSIX single-quoted argument, including literal apostrophes. No model-provided command.
    const quoted = text.replaceAll("'", "'\\''");
    // LX06's last shell status belongs to the optional music resume, even
    // after miplayer succeeded. Capture the actual player status in this RPC's
    // shell, without patching the firmware or tolerating arbitrary exit 1s.
    // Only override the player itself, after music pauses and before it resumes.
    const id = randomUUID();
    const player =
      volume === undefined
        ? 'command miplayer "$@"; dsh_play_rc=$?'
        : [
            `dsh_volume begin ${id} ${volume} 125`,
            'dsh_play_rc=$?',
            'if [ "$dsh_play_rc" = 0 ]; then command miplayer "$@"; dsh_play_rc=$?; fi',
            `dsh_volume end ${id}`,
            'if [ "$?" != 0 ]; then dsh_play_rc=1; fi',
          ].join('\n');
    const command =
      this.status.model === 'LX06'
        ? [
            `set -- '${quoted}'`,
            ...(volume === undefined
              ? []
              : [`dsh_volume() (\n${volumeScript}\n)`]),
            `miplayer() {\n${player}\nreturn "$dsh_play_rc"\n}`,
            '. /usr/sbin/tts_play.sh',
            'dsh_script_rc=$?',
            'exit "${dsh_play_rc:-$dsh_script_rc}"',
          ].join('\n')
        : `/usr/sbin/tts_play.sh '${quoted}'`;
    if (volume !== undefined && this.status.model !== 'LX06')
      throw new Error('原声临时音量需要 LX06。');
    const response = await this.run(command);
    const status = response.match(/"code"\s*:\s*(-?\d+)/);
    if (status && status[1] !== '0') throw new Error('音箱拒绝播放。');
    signal.throwIfAborted();
  }
  private stream?: AbortController;
  private playback?: Playback;
  onReference?: (frame: Buffer) => void;
  duck() {
    this.playback?.voice();
  }
  async play(samples: Buffer, signal: AbortSignal, volume: number) {
    const peer = this.peer;
    if (!peer || !this.status.ready) throw new Error('音箱未就绪。');
    if (this.stream) throw new Error('正在播放其他语音。');
    const control = new AbortController();
    const active = AbortSignal.any([
      signal,
      peer.lifetime.signal,
      control.signal,
      // Bound microphone and mixer ownership even under continuous room noise.
      AbortSignal.timeout(Math.ceil(samples.length / 48) + 120_000),
    ]);
    active.throwIfAborted();
    this.stream = control;
    const id = randomUUID();
    const timeout = Math.ceil(samples.length / 48000) + 5;
    try {
      await this.run(volumeCommand(`begin ${id} ${volume} ${timeout}`), peer);
      active.throwIfAborted();
      await this.streamPcm(samples, active, peer, id, timeout);
    } finally {
      try {
        if (this.peer === peer)
          await this.run(volumeCommand(`end ${id}`), peer);
      } finally {
        this.stream = undefined;
      }
    }
  }
  private async streamPcm(
    samples: Buffer,
    active: AbortSignal,
    peer: Peer,
    id: string,
    timeout: number,
  ) {
    try {
      await this.rpc(
        'start_play',
        {
          pcm: 'noop',
          channels: 1,
          bits_per_sample: 16,
          sample_rate: 24000,
          period_size: 240,
          buffer_size: 960,
        },
        peer,
      );
      // The Open-XiaoAI client expects a binary JSON Stream, not an AppMessage envelope.
      // Pace 40 ms chunks so its aplay queue cannot overrun or time out on long clips.
      const playback = (this.playback = new Playback(samples));
      let due = performance.now();
      let renewAt = due + (timeout - 3) * 1000;
      for (;;) {
        active.throwIfAborted();
        const data = playback.next();
        if (!data) break;
        if (performance.now() >= renewAt) {
          // A pause can outlive the original volume watchdog.
          await this.run(volumeCommand(`extend ${id}`), peer);
          active.throwIfAborted();
          renewAt = performance.now() + 5000;
        }
        this.onReference?.(data);
        const frame = Buffer.from(
          JSON.stringify({
            id: randomUUID(),
            tag: 'play',
            bytes: [...data],
          }),
        );
        await new Promise<void>((resolve, reject) =>
          peer.socket.send(frame, { binary: true }, (error) =>
            error ? reject(error) : resolve(),
          ),
        );
        due = Math.max(due, performance.now() - 40) + data.length / 48;
        await delay(Math.max(0, due - performance.now()), undefined, {
          signal: active,
        });
      }
      await delay(120, undefined, { signal: active });
    } finally {
      this.playback = undefined;
      if (this.peer === peer) await this.rpc('stop_play', undefined, peer);
    }
  }
  async light(effect: Effect) {
    if (!this.status.ready || this.status.model !== 'LX06') {
      if (effect !== 'off') throw new Error('对话灯效需要已连接的 LX06。');
      return;
    }
    await this.run(lightCommand(effect));
  }
  async updateWake(settings: Settings) {
    this.settings = settings;
    if (this.peer && this.status.ready) await this.syncWake(this.peer, 'sync');
  }

  // Serialize lease renewal and release. A late response from a replaced
  // WebSocket must never update the new speaker's state.
  private syncWake(peer: Peer, mode: 'sync' | 'renew' | 'release') {
    this.wakeQueue = this.wakeQueue.then(async () => {
      if (peer !== this.peer || !this.status.ready) return;
      const enabled =
        mode !== 'release' &&
        this.settings?.enabled &&
        this.settings.takeover &&
        this.settings.targetSession &&
        this.settings.customWake;
      if (!enabled && this.status.wakeState === 'original') return;
      if (enabled && this.status.wakeState === 'active' && mode === 'sync')
        return;
      if (this.status.model !== 'LX06') {
        this.status.wakeState = enabled ? 'error' : 'original';
        return;
      }
      if (mode !== 'renew') this.status.wakeState = 'applying';
      try {
        const result = await this.shell(enabled ? 'wake_on' : 'wake_off', peer);
        if (this.peer !== peer) return;
        const expected = enabled ? 'active' : 'original';
        this.status.wakeState = result.trim() === expected ? expected : 'error';
      } catch {
        // Keep native speech recognition available if the optional pack is missing.
        if (this.peer === peer) this.status.wakeState = 'error';
      }
    });
    return this.wakeQueue;
  }

  private async refresh(peer = this.peer): Promise<void> {
    const output = await this.shell('refresh', peer);
    if (this.peer !== peer) throw new Error('音箱连接已变更。');
    const fields = Object.fromEntries(
      output.split('\n').map((line) => {
        const split = line.indexOf('=');
        return [line.slice(0, split), line.slice(split + 1, split + 129)];
      }),
    );
    if (!this.status.ready)
      this.status.wakeState =
        fields.wake === 'leased' ? 'applying' : 'original';
    for (const key of ['model', 'rom', 'mic'] as const)
      if (typeof fields[key] === 'string') this.status[key] = fields[key];
  }
  async action(value: unknown): Promise<void> {
    if (value === 'reconnect') {
      const settings = this.settings;
      await this.stop();
      if (settings) await this.configure(settings);
      return;
    }
    if (value === 'refresh') return this.refresh();
    if (value !== 'mic_on' && value !== 'mic_off' && value !== 'pause')
      throw new Error('不支持的音箱操作。');
    if (value === 'pause') this.stream?.abort();
    const peer = this.peer;
    await this.shell(value, peer);
    if (this.peer === peer && value !== 'pause')
      this.status.mic = value === 'mic_on' ? 'on' : 'off';
  }
  connectionUrl(settings: Settings): string {
    if (!settings.advertiseHost)
      throw new Error('请先保存音箱可访问的 DSH 主机地址。');
    const host = settings.advertiseHost.includes(':')
      ? `[${settings.advertiseHost}]`
      : settings.advertiseHost;
    return `ws://${host}:${settings.port}/device/${settings.token}`;
  }
  async stop(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    if (this.peer && this.status.ready)
      await this.syncWake(this.peer, 'release');
    if (this.peer) {
      const peer = this.peer;
      this.disconnected(peer);
      peer.socket.terminate();
    }
    this.status.listening = false;
    const server = this.server,
      sockets = this.sockets;
    this.server = undefined;
    this.sockets = undefined;
    if (sockets) {
      for (const client of sockets.clients) client.terminate();
      sockets.close();
    }
    if (server)
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
  }
}
