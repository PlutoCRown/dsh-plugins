import { createServer, type Server } from 'node:http';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { COMMANDS, recognition } from './protocol.js';
import type { Recognition, Settings, TransportStatus } from './types.js';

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
  private pending = new Map<string, Pending>();
  private settings?: Settings;
  constructor(
    private onText: (
      event: Recognition,
      connection: { signal: AbortSignal; interrupt(): Promise<void> },
    ) => Promise<void>,
    private rpcTimeout = 12_000,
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
      return;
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
      if (binary || this.peer !== peer) return;
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!message || typeof message !== 'object') return;
      this.status.lastSeen = Date.now();
      const response = message.Response;
      if (
        response &&
        typeof response === 'object' &&
        typeof response.id === 'string'
      ) {
        const operation = this.pending.get(response.id);
        if (operation?.peer === peer)
          operation.finish(
            typeof response.code === 'number' && response.code < 0
              ? new Error('音箱执行请求失败。')
              : undefined,
            response.data,
          );
      } else if (message.Event && this.status.ready) {
        const event = message.Event;
        if (
          event.event === 'playing' &&
          ['Playing', 'Paused', 'Idle'].includes(event.data)
        )
          this.status.playing = event.data;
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
      this.status.ready = false;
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
    const result = (await this.rpc('run_shell', COMMANDS[action], peer)) as {
      exit_code?: unknown;
      stdout?: unknown;
    } | null;
    if (!result || result.exit_code !== 0)
      throw new Error('音箱命令执行失败。');
    return typeof result.stdout === 'string' ? result.stdout : '';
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
