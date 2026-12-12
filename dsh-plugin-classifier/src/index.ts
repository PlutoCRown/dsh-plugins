import { scanPackage } from './scanner.js';
import { buildCatalog } from './catalog.js';
import { AuditCache } from './cache.js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { z } from 'zod';
import type { Catalog, HostContext, PluginRecord, Snapshot } from './types.js';
import type { ScanReport } from './scanner.js';
import { errorMessage, pluginIdSchema, sessionIdSchema } from './types.js';

export const name = 'plutocrown-plugin-classifier';
export const inject = [
  'agents',
  'connection',
  'loader',
  'pluginPackages',
  'sessionController',
];

const querySchema = z.object({
  id: z.undefined().optional(),
  sessionId: sessionIdSchema,
  refresh: z.enum(['0', '1']).optional(),
});
const scanQuerySchema = querySchema.extend({ id: pluginIdSchema });
function json(status: number, body: unknown) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

export function apply(ctx: HostContext) {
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
  const cachedSnapshot = async (catalog: Catalog): Promise<Snapshot> => {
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
  for (const route of ['catalog', 'snapshot', 'scan']) {
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: '/api/plutocrown-plugin-classifier/' + route,
        methods: ['GET'],
        requestBody: 'buffered',
        async fetch(request) {
          const schema = route === 'scan' ? scanQuerySchema : querySchema;
          const query = schema.safeParse(
            Object.fromEntries(new URL(request.url).searchParams),
          );
          if (!query.success)
            return json(400, { error: '无效的会话或插件参数。' });
          const { sessionId, refresh, id } = query.data;
          try {
            // Live subagents belong to their parent and cannot be resumed as ordinary sessions.
            const agent =
              ctx.agents.get(sessionId) ??
              (await ctx.sessionController.resolveAgent(sessionId)).agent;
            // An undefined context would inspect every session's retained compositions.
            if (!agent?.ctx || agent.session.id !== sessionId)
              return json(404, { error: '会话不存在或不可访问。' });
            const catalog = buildCatalog(ctx, sessionId, agent.ctx, id);
            if (id) {
              const item = catalog.plugins[0];
              if (!item)
                return json(404, {
                  error: '当前会话未启用此插件。请刷新清单。',
                });
              return json(200, { id, ...(await scan(item)) });
            }
            if (refresh === '1') {
              generation++;
              await cache.clear();
            }
            return json(
              200,
              route === 'snapshot' ? await cachedSnapshot(catalog) : catalog,
            );
          } catch (error) {
            ctx.logger?.warn?.('Plugin audit failed: %s', errorMessage(error));
            return json(500, { error: errorMessage(error).slice(0, 500) });
          }
        },
      }),
    );
  }
  ctx.effect(() => () => {
    disposed = true;
    for (const pending of queue.splice(0))
      pending.reject(new Error('审计插件已卸载。'));
  });
}
