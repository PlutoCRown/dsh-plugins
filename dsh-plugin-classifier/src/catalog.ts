import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { errorMessage } from './types.js';
import type {
  Catalog,
  HostContext,
  LocalizedText,
  Occurrence,
  PluginRecord,
} from './types.js';

const translate = (value: LocalizedText | undefined) =>
  typeof value === 'string'
    ? value
    : (value?.zh ?? value?.['zh-CN'] ?? value?.en ?? '');

// Cordis FiberState.ACTIVE, also used by DSH's native plugin inventory.
const ACTIVE = 2;

/** Always inspect the revision joined by this session, even when another revision is retained. */
export function buildCatalog(
  ctx: HostContext,
  sessionId: string,
  agentContext: object,
  onlyId?: string,
): Catalog {
  const packages = ctx.get('pluginPackages');
  const profile = ctx.get('profileContext');
  const compositions =
    ctx.get('agentPresets')?.inspectCompositions(agentContext) ?? [];
  const fallbackBase =
    ctx.baseUrl ??
    (profile?.installAnchor
      ? pathToFileURL(profile.installAnchor).href
      : undefined);
  const records = new Map<string, PluginRecord>();
  const diagnostics: Catalog['diagnostics'] = [];
  function add(
    specifier: string,
    base: string | undefined,
    occurrence: Occurrence,
  ) {
    if (!specifier || specifier.startsWith('cordis:')) return;
    try {
      const pkg = packages.packageOf(specifier, base ?? fallbackBase);
      if (!pkg) {
        diagnostics.push({
          specifier,
          message: '未解析到所属 npm 包，未扫描。',
        });
        return;
      }
      const id = createHash('sha256')
        .update(`${pkg.dir}\0${specifier}`)
        .digest('hex')
        .slice(0, 20);
      if (onlyId && onlyId !== id) return;
      let item = records.get(id);
      if (!item) {
        const meta = packages.metaOf(specifier, base ?? fallbackBase);
        item = {
          id,
          specifier,
          packageName: pkg.name,
          version: pkg.version ?? '',
          packageDir: pkg.dir,
          title: translate(meta?.title) || pkg.name,
          description:
            translate(meta?.description) || pkg.manifest.description || '',
          thirdParty: !pkg.name.startsWith('@deepseek-ai/'),
          client: Boolean(pkg.manifest.dsh?.client),
          bundle: Boolean(pkg.manifest.dsh?.bundle),
          occurrences: [],
          metadataError: meta?.error,
        };
        records.set(id, item);
      }
      const occurrenceKey = JSON.stringify(occurrence);
      if (!item.occurrences.some((x) => JSON.stringify(x) === occurrenceKey))
        item.occurrences.push(occurrence);
    } catch (error) {
      diagnostics.push({
        specifier,
        message: String(errorMessage(error)).slice(0, 300),
      });
    }
  }
  for (const composition of compositions) {
    for (const row of composition.modules) {
      add(row.moduleName, row.useHostBase ? fallbackBase : row.baseUrl, {
        scope: 'preset',
        preset: composition.id,
      });
    }
  }
  for (const entry of ctx.loader.entries()) {
    if (entry.options.group || entry.disabled || entry.fiber?.state !== ACTIVE)
      continue;
    add(entry.options.name, entry.parent?.tree?.ctx?.baseUrl, {
      scope: 'global',
      id: entry.id,
    });
  }
  return {
    sessionId,
    preset: compositions[0]?.id ?? null,
    generatedAt: new Date().toISOString(),
    profile: profile?.name ?? null,
    plugins: [...records.values()].sort(
      (a, b) =>
        Number(b.occurrences[0].scope === 'preset') -
          Number(a.occurrences[0].scope === 'preset') ||
        Number(b.thirdParty) - Number(a.thirdParty) ||
        a.packageName.localeCompare(b.packageName) ||
        a.specifier.localeCompare(b.specifier),
    ),
    diagnostics,
    policy:
      '仅列出当前会话预设及全局已启用的模块。静态分析包含模块内部的条件分支，不能证明每项能力均已启用。',
  };
}
