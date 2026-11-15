import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
  type Server,
} from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import type { Socket } from 'node:net';
import type { Store } from './store.js';
import type { Auth } from './auth.js';
import { frameScript, rewriteAsset } from './frame.js';
const CDN = 'cdn.cnbj1.fds.api.mi-img.com';
interface View {
  token: string;
  parent: string;
  expires: number;
  diagnosticId: string;
}
const FRAME_EVENTS = new Set([
  'fetching',
  'verifying',
  'connected',
  'disconnected',
  'unconfirmed',
  'failed',
  'socket-created',
  'socket-replaced',
  'socket-open',
  'socket-error',
  'socket-close',
  'pagehide',
]);
export class GatewayProxy {
  private servers: Server[] = [];
  private sockets = new Set<Socket>();
  private connections = new Set<WebSocket>();
  private viewConnections = new Map<string, Set<WebSocket>>();
  private views = new Map<string, View>();
  private assets = new Map<string, string>();
  private cachedAssets = new Map<string, Promise<string>>();
  private cookie = 'dsh_gateway_' + randomBytes(8).toString('hex');
  private websocket = new WebSocketServer({
    noServer: true,
    maxPayload: 8 * 1024 * 1024,
  });
  private loading?: Promise<void>;
  private lifetime = new AbortController();
  private port = 0;
  constructor(
    readonly store: Store,
    readonly auth: Pick<Auth, 'passcode'>,
    readonly host = '127.0.0.1',
    readonly fetcher: typeof fetch = fetch,
  ) {}
  private async listen(): Promise<void> {
    if (this.lifetime.signal.aborted) throw new Error('网关插件已卸载。');
    const hosts =
      this.host === '127.0.0.1' || this.host === '::1'
        ? [this.host]
        : [this.host, '127.0.0.1'];
    for (const host of hosts) {
      const server = createServer((req, res) => {
        void this.handle(req, res).catch(() => {
          if (!res.headersSent)
            this.reply(res, 502, {
              error: '网关页面加载失败，请检查网关地址与网络。',
            });
          else res.destroy();
        });
      });
      server.on('connection', (socket) => {
        this.sockets.add(socket);
        socket.on('close', () => this.sockets.delete(socket));
      });
      server.on('upgrade', (req, socket, head) => {
        void this.upgrade(req, socket as Socket, head).catch(() =>
          socket.destroy(),
        );
      });
      this.servers.push(server);
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(this.port, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      this.port = (server.address() as { port: number }).port;
    }
  }
  async session(parentOrigin: string): Promise<{ url: string; token: string }> {
    this.loading ??= this.listen();
    await this.loading;
    if (this.lifetime.signal.aborted) throw new Error('网关插件已卸载。');
    const parent = new URL(parentOrigin);
    if (parent.protocol !== 'http:')
      throw new Error(
        '当前内嵌入口需要 HTTP Web host；HTTPS 部署请为隔离的网关入口配置 HTTPS 反向代理。',
      );
    const hostname = parent.hostname.replace(/^\[|\]$/g, '');
    if (![this.host, 'localhost', '127.0.0.1', '::1'].includes(hostname))
      throw new Error('DSH 访问地址与网关监听地址不一致。');
    const token = randomBytes(32).toString('hex');
    for (const [key, view] of this.views)
      if (view.expires < Date.now()) this.views.delete(key);
    if (this.views.size >= 32)
      throw new Error('打开的网关页面过多，请关闭旧页面或重载插件。');
    this.views.set(token, {
      token,
      parent: parent.origin,
      expires: Date.now() + 24 * 60 * 60 * 1000,
      diagnosticId: randomBytes(6).toString('hex'),
    });
    parent.port = String(this.port);
    return { url: parent.origin + '/', token };
  }
  release(token: string): void {
    this.views.delete(token);
    for (const socket of this.viewConnections.get(token) ?? [])
      socket.terminate();
    this.viewConnections.delete(token);
  }
  private origin(req: IncomingMessage): string {
    return 'http://' + req.headers.host;
  }
  private allowedHost(req: IncomingMessage): boolean {
    try {
      const url = new URL(this.origin(req));
      return (
        url.port === String(this.port) &&
        [this.host, 'localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      );
    } catch {
      return false;
    }
  }
  private view(req: IncomingMessage): View | undefined {
    const token = req.headers.cookie
      ?.split(';')
      .map((item) => item.trim())
      .find((item) => item.startsWith(this.cookie + '='))
      ?.slice(this.cookie.length + 1);
    const view = token && this.views.get(token);
    return view && view.expires > Date.now() ? view : undefined;
  }
  private reply(res: ServerResponse, status: number, value: unknown): void {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(JSON.stringify(value));
  }
  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    if (!this.allowedHost(req)) {
      this.reply(res, 403, { error: 'Host rejected' });
      return;
    }
    const path = new URL(req.url ?? '/', this.origin(req)).pathname;
    if (path === '/activate' && req.method === 'POST') {
      const token = String(req.headers.authorization ?? '').replace(
        /^Bearer /,
        '',
      );
      const view = this.views.get(token);
      if (
        !view ||
        view.expires < Date.now() ||
        req.headers.origin !== this.origin(req)
      ) {
        this.reply(res, 403, {});
        return;
      }
      res.setHeader(
        'Set-Cookie',
        `${this.cookie}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`,
      );
      this.reply(res, 200, {});
      return;
    }
    const view = this.view(req);
    if (path === '/' && req.method === 'GET') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (!view) {
        res.end(
          `<!doctype html><meta charset="utf-8"><title>小米网关</title><script>addEventListener('message',async e=>{if(e.source!==parent||e.data?.type!=='dsh-gateway-activate'||!e.data.token)return;const r=await fetch('/activate',{method:'POST',headers:{Authorization:'Bearer '+e.data.token}});if(r.ok)location.reload();});parent.postMessage({type:'dsh-gateway-ready'},'*');</script>`,
        );
        return;
      }
      const settings = await this.store.settings();
      const response = await this.fetcher(settings.gatewayUrl, {
        redirect: 'error',
        signal: AbortSignal.any([
          this.lifetime.signal,
          AbortSignal.timeout(10_000),
        ]),
      });
      if (!response.ok) throw new Error('Gateway unavailable');
      let html = await response.text();
      if (html.length > 2_000_000)
        throw new Error('Gateway document too large');
      // Only vendor script URLs declared by this gateway may be fetched. No open proxy.
      html = html.replace(
        /(<script\b[^>]*\bsrc=["'])([^"']+)(["'])/gi,
        (all, before: string, source: string, after: string) => {
          const url = new URL(source, settings.gatewayUrl);
          if (
            url.hostname !== CDN ||
            !url.pathname.startsWith('/mijia-tob/prod/ai-config/') ||
            url.search ||
            url.hash ||
            !url.pathname.endsWith('.js')
          )
            return all;
          url.protocol = 'https:';
          const key = Buffer.from(url.href).toString('base64url');
          this.assets.set(key, url.href);
          return before + '/asset/' + key + after;
        },
      );
      html = html.replace(
        '<head>',
        `<head><script>${frameScript(settings.autoLogin, view.parent).replace(/<\/script/gi, '<\\/script')}</script>`,
      );
      res.end(html);
      return;
    }
    if (!view) {
      this.reply(res, 401, { error: '请从 DSH 侧边栏打开网关。' });
      return;
    }
    if (path === '/diagnostic' && req.method === 'POST') {
      const event = String(req.headers['x-dsh-gateway-event'] ?? ''),
        rawCode = String(req.headers['x-dsh-gateway-code'] ?? '');
      if (
        req.headers.origin !== this.origin(req) ||
        req.headers['x-dsh-gateway'] !== '1'
      ) {
        this.reply(res, 403, {});
        return;
      }
      if (!FRAME_EVENTS.has(event) || (rawCode && !/^\d{4}$/.test(rawCode))) {
        this.reply(res, 400, {});
        return;
      }
      console.info(
        '[xiaomi-gateway] frame',
        JSON.stringify({
          view: view.diagnosticId,
          event,
          ...(rawCode ? { code: Number(rawCode) } : {}),
        }),
      );
      this.reply(res, 200, {});
      return;
    }
    if (req.method === 'GET' && path.startsWith('/asset/')) {
      const source = this.assets.get(path.slice('/asset/'.length));
      if (!source) {
        this.reply(res, 404, {});
        return;
      }
      let pending = this.cachedAssets.get(source);
      if (!pending) {
        pending = this.fetcher(source, {
          redirect: 'error',
          signal: AbortSignal.any([
            this.lifetime.signal,
            AbortSignal.timeout(20_000),
          ]),
        })
          .then(async (result) => {
            if (!result.ok) throw new Error('Asset unavailable');
            const code = await result.text();
            if (code.length > 8_000_000) throw new Error('Asset too large');
            return rewriteAsset(code);
          })
          .catch((error) => {
            this.cachedAssets.delete(source);
            throw error;
          });
        this.cachedAssets.set(source, pending);
      }
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'private, max-age=3600',
      });
      res.end(await pending);
      return;
    }
    if (path === '/passcode' && req.method === 'POST') {
      if (
        req.headers.origin !== this.origin(req) ||
        req.headers['x-dsh-gateway'] !== '1'
      ) {
        this.reply(res, 403, {});
        return;
      }
      if (!(await this.store.settings()).autoLogin) {
        this.reply(res, 200, { manual: true });
        return;
      }
      try {
        const passcode = await this.auth.passcode(view.token);
        if (this.view(req) !== view) {
          this.reply(res, 401, {});
          return;
        }
        this.reply(res, 200, { passcode });
      } catch {
        this.reply(res, 400, {
          error:
            '自动登录未完成，请检查 DSH 设置中的米家授权、网络和网关 DID。',
        });
      }
      return;
    }
    this.reply(res, 404, {});
  }
  private async upgrade(
    req: IncomingMessage,
    socket: Socket,
    head: Buffer,
  ): Promise<void> {
    const view = this.view(req);
    if (
      !this.allowedHost(req) ||
      new URL(req.url ?? '/', this.origin(req)).pathname !==
        '/centrallinkws/' ||
      req.headers.origin !== this.origin(req) ||
      !view
    ) {
      socket.destroy();
      return;
    }
    const settings = await this.store.settings();
    const target = new URL('/centrallinkws/', settings.gatewayUrl);
    target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:';
    // Record transport metadata only: never the view capability, code, payload,
    // account credentials, or the gateway's free-form close reason.
    const connection = randomBytes(6).toString('hex'),
      started = Date.now();
    let established = false,
      sent = 0,
      received = 0;
    const report = (side: string, code: number | string) =>
      console.info(
        '[xiaomi-gateway] transport',
        JSON.stringify({
          view: view.diagnosticId,
          connection,
          side,
          code,
          established,
          sent,
          received,
          elapsedMs: Date.now() - started,
        }),
      );
    const upstream = new WebSocket(target, {
      handshakeTimeout: 8000,
      maxPayload: 8 * 1024 * 1024,
    });
    this.connections.add(upstream);
    const group = this.viewConnections.get(view.token) ?? new Set<WebSocket>();
    this.viewConnections.set(view.token, group);
    group.add(upstream);
    upstream.once('error', (error: NodeJS.ErrnoException) => {
      report(
        'upstream-error',
        /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code! : 'WS_ERROR',
      );
      this.connections.delete(upstream);
      socket.destroy();
    });
    upstream.once('close', (code) => {
      report('upstream-close', code);
      this.connections.delete(upstream);
      group.delete(upstream);
      if (!established) socket.destroy();
    });
    socket.once('close', () => {
      this.connections.delete(upstream);
      upstream.terminate();
    });
    upstream.once('open', () => {
      if (socket.destroyed || this.lifetime.signal.aborted) {
        upstream.terminate();
        return;
      }
      this.websocket.handleUpgrade(req, socket, head, (downstream) => {
        established = true;
        this.connections.add(downstream);
        group.add(downstream);
        downstream.once('close', (code) => report('downstream-close', code));
        const pipe = (from: WebSocket, to: WebSocket) => {
          from.on('message', (data, binary) => {
            if (from === downstream) sent++;
            else received++;
            if (to.readyState === WebSocket.OPEN) to.send(data, { binary });
          });
          from.once('error', () => to.terminate());
          from.once('close', () => {
            this.connections.delete(from);
            group.delete(from);
            to.close();
          });
        };
        pipe(downstream, upstream);
        pipe(upstream, downstream);
      });
    });
  }
  invalidate(): void {
    this.views.clear();
    this.assets.clear();
    this.cachedAssets.clear();
    for (const socket of this.connections) socket.terminate();
    this.connections.clear();
    this.viewConnections.clear();
  }
  async close(): Promise<void> {
    this.lifetime.abort();
    this.invalidate();
    await this.loading?.catch(() => {});
    for (const socket of this.sockets) socket.destroy();
    await Promise.all(
      this.servers.map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
    );
    this.websocket.close();
  }
}
