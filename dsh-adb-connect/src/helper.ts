import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { toString as renderQr } from 'qrcode';
import { z } from 'zod';
import { lanAddress, type HelperInfo } from './schema.js';

const port = z.number().int().min(1024).max(65535);
const reportSchema = z
  .strictObject({
    name: z.string().regex(/^studio-[0-9a-f]{24}$/),
    pair: port,
    connect: port,
  })
  .refine((v) => v.pair !== v.connect);
export type Report = z.infer<typeof reportSchema>;
type Receiver = (source: string, report: Report) => boolean;

export function lanAddresses(): string[] {
  return [
    ...new Set(
      Object.entries(networkInterfaces())
        .sort(
          ([a], [b]) =>
            Number(/^(en|eth|wl|wi-fi)/i.test(b)) -
            Number(/^(en|eth|wl|wi-fi)/i.test(a)),
        )
        .flatMap(([, entries]) =>
          (entries ?? []).flatMap((entry) => {
            const address = lanAddress.safeParse(entry.address);
            return !entry.internal && address.success ? [address.data] : [];
          }),
        ),
    ),
  ];
}

// A public discovery hint, never an authentication credential. 31 ASCII bytes fit the QR SSID field.
export function serviceName(address: string, listenPort: number): string {
  const bytes = randomBytes(12);
  bytes.set(address.split('.').map(Number));
  bytes.writeUInt16BE(listenPort, 4);
  return 'studio-' + bytes.toString('hex');
}

export class HelperServer {
  private constructor(
    readonly info: HelperInfo,
    readonly port: number,
    private readonly server: Server,
  ) {}

  static async open(
    id: string,
    address: string,
    addresses: string[],
    receive: Receiver,
    apk = new URL('../dist/adb-connect.apk', import.meta.url),
    listenPort = 0,
  ): Promise<HelperServer> {
    if (!addresses.includes(address))
      throw new Error('没有可用的局域网 IPv4 地址。');
    const bytes = await readFile(apk);
    const path = '/' + randomBytes(24).toString('hex') + '/adb-connect.apk';
    const server = createServer(
      { maxHeaderSize: 4096, requestTimeout: 5000, headersTimeout: 5000 },
      async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Connection', 'close');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const source = lanAddress.safeParse(req.socket.remoteAddress);
        if (!source.success) return res.writeHead(403).end();
        if (
          (req.method === 'GET' || req.method === 'HEAD') &&
          req.url === path
        ) {
          res.writeHead(200, {
            'Content-Type': 'application/vnd.android.package-archive',
            'Content-Disposition': 'attachment; filename="adb-connect.apk"',
            'Content-Length': bytes.length,
          });
          return res.end(req.method === 'GET' ? bytes : undefined);
        }
        if (req.method !== 'POST' || req.url !== '/ports')
          return res.writeHead(404).end();
        if (
          req.headers.origin ||
          req.headers['content-type'] !== 'application/json'
        )
          return res.writeHead(415).end();
        try {
          let body = '';
          req.setEncoding('utf8');
          for await (const chunk of req) {
            body += chunk;
            if (body.length > 512) return res.writeHead(413).end();
          }
          const report = reportSchema.parse(JSON.parse(body));
          res.writeHead(receive(source.data, report) ? 204 : 409).end();
        } catch {
          res.writeHead(400).end();
        }
      },
    );
    server.maxConnections = 12;
    server.setTimeout(10000, (socket) => socket.destroy());
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(listenPort, address, resolve);
      });
      const bound = server.address();
      if (!bound || typeof bound === 'string')
        throw new Error('无法启动局域网服务。');
      const url = 'http://' + address + ':' + bound.port + path;
      const svg = await renderQr(url, { type: 'svg', margin: 4 });
      return new HelperServer(
        {
          id,
          address,
          addresses,
          url,
          qr:
            'data:image/svg+xml;base64,' +
            Buffer.from(svg).toString('base64'),
          sha256: createHash('sha256').update(bytes).digest('hex'),
          expires_at: Date.now() + 600_000,
        },
        bound.port,
        server,
      );
    } catch (error) {
      server.close();
      if (
        z.object({ code: z.literal('EADDRINUSE') }).safeParse(error).success
      )
        throw new Error('助手回传端口已被占用，请重新生成二维码。');
      throw error;
    }
  }

  close() {
    this.server.close();
    this.server.closeAllConnections();
  }
}
