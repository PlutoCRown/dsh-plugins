import { scanPackage } from './scanner.js';
import { buildCatalog } from './catalog.js';
import { AuditCache } from './cache.js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import type { ServerResponse } from 'node:http';
import type { Catalog, HostContext, PluginRecord, Snapshot } from './types.js';
import type { ScanReport } from './scanner.js';
import { errorMessage } from './types.js';

export const name = 'plutocrown-plugin-classifier';
export const inject = ['webServer', 'connection', 'pluginPackages'];

const PREFIX = '/plugin-classifier';
function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

export function apply(ctx: HostContext) {
  let snapshot: Catalog | undefined;
  let catalogPending: Promise<Catalog> | undefined;
  const profile = ctx.get('profileContext');
  const cache = new AuditCache({
    directory: path.join(
      profile?.home ?? os.tmpdir(),
      'cache',
      'plutocrown-plugin-classifier',
      profile?.name ?? 'standalone',
    ),
    scannerVersion: createHash('sha256')
      .update(
        readFileSync(
          new URL(
            import.meta.url.endsWith('.ts') ? './scanner.ts' : './scanner.js',
            import.meta.url,
          ),
        ),
      )
      .digest('hex'),
  });
  let scansPerformed = 0;
  const inflight = new Map<string, Promise<ScanReport>>();
  let running = 0;
  const queue: {
    run: () => Promise<ScanReport>;
    resolve: (report: ScanReport) => void;
    reject: (error: Error) => void;
  }[] = [];
  let disposed = false;
  let generation = 0;
  const getCatalog = async (refresh = false) => {
    if (refresh) {
      generation++;
      snapshot = undefined;
      await cache.clear();
    }
    if (snapshot) return snapshot;
    if (!catalogPending)
      catalogPending = buildCatalog(ctx)
        .then((result) => (snapshot = result))
        .finally(() => {
          catalogPending = undefined;
        });
    return catalogPending;
  };
  const pump = () => {
    while (!disposed && running < 2 && queue.length) {
      const { run, resolve, reject } = queue.shift()!;
      running++;
      Promise.resolve()
        .then(run)
        .then(resolve, reject)
        .finally(() => {
          running--;
          pump();
        });
    }
  };
  const scheduled = (run: () => Promise<ScanReport>) =>
    new Promise<ScanReport>((resolve, reject) => {
      queue.push({ run, resolve, reject });
      pump();
    });
  const scan = async (item: PluginRecord): Promise<ScanReport> => {
    const cached = await cache.get(item);
    if (cached) return cached;
    const scanKey = `${generation}:${item.id}`;
    const startedGeneration = generation;
    if (!inflight.has(scanKey))
      inflight.set(
        scanKey,
        scheduled(async () => {
          const report = await scanPackage(item.packageDir, {
            specifier: item.specifier,
          });
          scansPerformed++;
          if (startedGeneration === generation) await cache.set(item, report);
          return report;
        }).finally(() => inflight.delete(scanKey)),
      );
    return inflight.get(scanKey)!;
  };
  const cachedSnapshot = async (refresh: boolean): Promise<Snapshot> => {
    const catalog = await getCatalog(refresh);
    const reports: Record<string, ScanReport> = {};
    let index = 0;
    const restore = async () => {
      while (index < catalog.plugins.length) {
        const item = catalog.plugins[index++];
        const report = await cache.get(item);
        if (report) reports[item.id] = report;
      }
    };
    await Promise.all([restore(), restore(), restore(), restore()]);
    return {
      catalog,
      reports,
      cache: {
        restored: Object.keys(reports).length,
        total: catalog.plugins.length,
        scansPerformed,
      },
    };
  };
  ctx.on('internal/plugin', () => {
    snapshot = undefined;
  });
  ctx.effect(() => {
    const stop = ctx.webServer.register({
      kind: 'prefix',
      path: PREFIX,
      handler: async (req, res) => {
        if (ctx.connection.requestRejection(req) !== undefined) {
          json(res, 403, { error: '需要已认证的 DSH 页面。' });
          return;
        }
        if (req.method !== 'GET') {
          json(res, 405, { error: '只支持只读 GET 请求。' });
          return;
        }
        const url = new URL(req.url ?? '/', 'http://dsh.internal');
        try {
          if (url.pathname === `${PREFIX}/snapshot`) {
            json(
              res,
              200,
              await cachedSnapshot(url.searchParams.get('refresh') === '1'),
            );
          } else if (url.pathname === `${PREFIX}/catalog`) {
            json(
              res,
              200,
              await getCatalog(url.searchParams.get('refresh') === '1'),
            );
          } else if (url.pathname === `${PREFIX}/scan`) {
            const catalog = await getCatalog();
            const item = catalog.plugins.find(
              (x) => x.id === url.searchParams.get('id'),
            );
            if (!item) {
              json(res, 404, { error: '清单中没有此插件。请刷新清单。' });
              return;
            }
            json(res, 200, { id: item.id, ...(await scan(item)) });
          } else json(res, 404, { error: '未知审计接口。' });
        } catch (error) {
          ctx.logger?.warn?.('Plugin audit failed: %s', errorMessage(error));
          if (!res.writableEnded)
            json(res, 500, {
              error: String(errorMessage(error)).slice(0, 500),
            });
        }
      },
    });
    return () => {
      disposed = true;
      stop();
      for (const pending of queue.splice(0))
        pending.reject(new Error('审计插件已卸载。'));
    };
  }, 'plugin-classifier: authenticated read-only routes');
}
