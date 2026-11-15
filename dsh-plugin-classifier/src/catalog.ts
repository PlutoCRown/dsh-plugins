import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseDocument } from 'yaml';
import { errorMessage } from './types.js';
import type {
  Catalog,
  HostContext,
  LocalizedText,
  Occurrence,
  PluginRecord,
  ResolvedPackage,
  PackageManifest,
} from './types.js';

const translate = (value: LocalizedText | undefined) =>
  typeof value === 'string'
    ? value
    : (value?.zh ?? value?.['zh-CN'] ?? value?.en ?? '');

/** Collect declarations, including disabled rows, without activating audited modules. */
export async function buildCatalog(ctx: HostContext): Promise<Catalog> {
  const service = ctx.get('pluginPackages');
  const profile = ctx.get('profileContext');
  if (!service)
    throw new Error('当前 DSH 未提供 pluginPackages，无法可靠解析插件。');
  const packages = service;
  const fallbackBase =
    ctx.baseUrl ??
    (profile?.installAnchor
      ? pathToFileURL(profile.installAnchor).href
      : undefined);
  const records = new Map<string, PluginRecord>();
  const diagnostics: Catalog['diagnostics'] = [];
  const bundlePatches = new Map<string, ResolvedPackage>();
  function add(
    specifier: unknown,
    base: string | undefined,
    occurrence: Occurrence,
  ) {
    if (
      typeof specifier !== 'string' ||
      !specifier ||
      specifier.startsWith('cordis:')
    )
      return;
    try {
      const pkg = packages.packageOf(specifier, base ?? fallbackBase);
      if (!pkg) {
        diagnostics.push({
          specifier,
          message: '未解析到所属 npm 包，未扫描。',
        });
        return;
      }
      if (pkg.manifest.dsh?.bundle?.patch) bundlePatches.set(pkg.dir, pkg);
      const id = createHash('sha256')
        .update(`${pkg.dir}\0${specifier}`)
        .digest('hex')
        .slice(0, 20);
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
  for (const entry of ctx.loader.entries()) {
    if (entry.options.group) continue;
    add(entry.options.name, entry.parent?.tree?.ctx?.baseUrl, {
      scope: 'global',
      id: entry.id,
      enabled: !entry.disabled,
    });
  }
  const presets = ctx.get('agentPresets');
  if (presets) {
    try {
      for (const composition of await presets.compositionInventory()) {
        for (const row of composition.rows ?? [])
          add(row.moduleName, fallbackBase, {
            scope: 'preset',
            preset: composition.id,
            id: row.entryId ?? row.id ?? null,
            enabled: row.enabled,
          });
      }
    } catch (error) {
      diagnostics.push({ message: `预设清单读取失败：${errorMessage(error)}` });
    }
  }
  // An installed, disabled bundle need not have live rows; still audit its available code.
  if (profile?.dir) {
    try {
      const manifest = JSON.parse(
        await fs.readFile(path.join(profile.dir, 'package.json'), 'utf8'),
      ) as PackageManifest;
      const selected = new Set(manifest.dsh?.profile?.bundles ?? []);
      for (const specifier of new Set([
        ...selected,
        ...Object.keys(manifest.dependencies ?? {}),
      ]))
        add(
          specifier,
          pathToFileURL(path.join(profile.dir, 'package.json')).href,
          {
            scope: 'bundle',
            id: specifier,
            enabled: selected.has(specifier),
          },
        );
    } catch (error) {
      diagnostics.push({
        message: `已安装组合包读取失败：${errorMessage(error)}`,
      });
    }
  }
  // Shipped optional bundles remain auditable even when not selected in this profile.
  if (profile?.installAnchor) {
    try {
      const installation = JSON.parse(
        await fs.readFile(profile.installAnchor, 'utf8'),
      ) as PackageManifest;
      for (const specifier of Object.keys(installation.dependencies ?? {})) {
        const pkg = packages.packageOf(
          specifier,
          pathToFileURL(profile.installAnchor).href,
        );
        if (pkg?.manifest.dsh?.bundle)
          add(specifier, pathToFileURL(profile.installAnchor).href, {
            scope: 'bundle',
            id: specifier,
            enabled: profile.startedBundles?.includes(specifier) ?? false,
          });
      }
    } catch (error) {
      diagnostics.push({
        message: `内置可选组合包读取失败：${errorMessage(error)}`,
      });
    }
  }
  // Disabled bundles can declare modules which do not exist in the live Loader.
  // Read their patches as data; never evaluate !!js or activate those modules.
  const inspected = new Set();
  for (const [dir, pkg] of bundlePatches) {
    if (inspected.has(dir)) continue;
    inspected.add(dir);
    const declared = pkg.manifest.dsh?.bundle?.patch;
    for (const relative of Array.isArray(declared)
      ? declared
      : declared
        ? [declared]
        : []) {
      try {
        const file = path.resolve(dir, relative);
        const real = await fs.realpath(file);
        const within = path.relative(await fs.realpath(dir), real);
        if (
          within.startsWith('..') ||
          path.isAbsolute(within) ||
          (await fs.stat(real)).size > 2 * 1024 * 1024
        )
          continue;
        const document = parseDocument(await fs.readFile(real, 'utf8'), {
          customTags: [
            {
              tag: 'tag:yaml.org,2002:js',
              resolve: (expression: string) => ({ expression }),
            },
          ],
        });
        if (document.errors.length) throw document.errors[0];
        const pending: unknown[] = [document.toJS({ maxAliasCount: 100 })];
        const seen = new Set<object>();
        while (pending.length) {
          const value = pending.pop();
          if (!value || typeof value !== 'object' || seen.has(value)) continue;
          seen.add(value);
          if (Array.isArray(value)) {
            pending.push(...value);
            continue;
          }
          const row = value as {
            name?: unknown;
            id?: string;
            disabled?: boolean;
            insert?: unknown;
            group?: unknown;
            config?: { plugins?: unknown } | unknown[];
          };
          if (typeof row.name === 'string')
            add(row.name, pathToFileURL(pkg.manifestPath).href, {
              scope: 'bundle-declaration',
              bundle: pkg.name,
              id: row.id ?? null,
              enabled: row.disabled === true ? false : undefined,
            });
          if (Array.isArray(row.insert)) pending.push(row.insert);
          if (row.group && Array.isArray(row.config)) pending.push(row.config);
          if (
            row.config &&
            !Array.isArray(row.config) &&
            Array.isArray(row.config.plugins)
          )
            pending.push(row.config.plugins);
        }
      } catch (error) {
        diagnostics.push({
          specifier: pkg.name,
          message: `组合包声明读取失败：${errorMessage(error)}`,
        });
      }
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    profile: profile?.name ?? null,
    plugins: [...records.values()].sort(
      (a, b) =>
        Number(b.thirdParty) - Number(a.thirdParty) ||
        a.packageName.localeCompare(b.packageName) ||
        a.specifier.localeCompare(b.specifier),
    ),
    diagnostics,
    policy:
      '静态扫描声明与代码，包含停用分支；未导入或执行受审计插件。数量为静态已识别值，动态能力单独报告。',
  };
}
