import { z } from 'zod';
/** Persistent static reports. Cache validation never imports or executes an audited package. */
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

import type { Stats } from 'node:fs';
import type { ScanReport } from './scanner.js';

export interface CacheItem {
  id: string;
  packageDir: string;
  specifier?: string;
  packageName?: string;
  version?: string;
}
export interface AuditCacheOptions {
  directory: string;
  scannerVersion?: string;
}
interface ArtifactStamp {
  mtimeMs: number;
  ctimeMs: number;
  size: number;
}
interface SavedArtifact extends ArtifactStamp {
  path: string;
}
interface SavedMetadata {
  artifacts: SavedArtifact[];
  directories: SavedArtifact[];
}
interface CacheIdentity {
  id: string;
  packageDir: string;
  specifier: string;
  version: string;
  scannerVersion: string;
}
interface CacheRecord extends SavedMetadata {
  schema: number;
  identity: CacheIdentity;
  root: string;
  savedAt: string;
  report: ScanReport;
  validation: string;
}
const locationSchema = z.object({
  file: z.string(),
  line: z.int().positive(),
  column: z.number().optional(),
  side: z.enum(['host', 'client', 'configuration', 'resource']).optional(),
});
const evidenceSchema = z.looseObject({
  location: locationSchema.optional(),
  name: z.string().nullable().optional(),
  confidence: z.enum(['static', 'possible', 'declaration']).optional(),
  api: z.string().optional(),
  kind: z.string().optional(),
  note: z.string().optional(),
  message: z.string().optional(),
});
const skillSchema = evidenceSchema.extend({
  path: z.string().optional(),
  expression: z.string().optional(),
  moduleName: z.string().optional(),
  field: z.string().optional(),
  enabled: z
    .union([z.literal(false), z.literal('conditional-or-enabled')])
    .optional(),
  mounted: z.literal('unknown').optional(),
});
const reportSchema: z.ZodType<ScanReport> = z.object({
  toolDefinitions: z.array(
    evidenceSchema.extend({
      name: z.string(),
      description: z.string().optional(),
      location: locationSchema,
      confidence: z.literal('static'),
      conditional: z.boolean(),
      evidence: z.array(
        z.object({
          location: locationSchema,
          registration: locationSchema,
          conditional: z.boolean(),
        }),
      ),
    }),
  ),
  promptOperations: z.array(
    evidenceSchema.extend({
      api: z.string(),
      kind: z.enum(['registration', 'hook', 'context-operation']),
      confidence: z.enum(['static', 'possible', 'declaration']),
      location: locationSchema,
      event: z.string().optional(),
    }),
  ),
  uiSlots: z.array(
    evidenceSchema.extend({
      slot: z.string(),
      location: locationSchema,
      confidence: z.literal('static'),
      conditional: z.boolean(),
      registrationId: z
        .union([z.string(), z.number(), z.boolean(), z.null()])
        .optional(),
    }),
  ),
  skillDefinitions: z.array(skillSchema),
  skillProviders: z.array(skillSchema),
  packagedSkills: z.array(skillSchema),
  skillRoots: z.array(skillSchema),
  otherEffects: z.array(
    evidenceSchema.extend({
      kind: z.string(),
      api: z.string(),
      location: locationSchema,
      event: z.string().optional(),
      path: z.string().optional(),
      method: z.string().optional(),
      routeKind: z.string().optional(),
      service: z.string().optional(),
      action: z.string().optional(),
      keyName: z.string().optional(),
      detail: z.string().optional(),
      targets: z.array(z.string()).optional(),
    }),
  ),
  unresolved: z.array(
    evidenceSchema.extend({
      kind: z.string(),
      message: z.string(),
      location: locationSchema,
    }),
  ),
  scannedFiles: z.array(
    z.object({
      file: z.string(),
      side: z.enum(['host', 'client']),
      bytes: z.number(),
    }),
  ),
  errors: z.array(z.object({ file: z.string(), message: z.string() })),
  coverage: z.object({
    mode: z.literal('static'),
    executesPlugin: z.literal(false),
    includesDisabledCode: z.literal(true),
    completeness: z.literal('partial'),
    limitations: z.array(z.string()),
    knownToolCount: z.number(),
    unknownToolRegistrations: z.number(),
    scannedBytes: z.number(),
    note: z.string().optional(),
  }),
});
const artifactSchema = z.object({
  path: z.string(),
  mtimeMs: z.number(),
  ctimeMs: z.number(),
  size: z.number(),
});
const cacheSchema = z.object({
  schema: z.number(),
  root: z.string(),
  savedAt: z.string(),
  validation: z.string(),
  identity: z.object({
    id: z.string(),
    packageDir: z.string(),
    specifier: z.string(),
    version: z.string(),
    scannerVersion: z.string(),
  }),
  artifacts: z.array(artifactSchema),
  directories: z.array(artifactSchema),
  report: reportSchema,
});

const SCHEMA = 1;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_DIRECTORIES = 2048;
const MAX_ARTIFACTS = 4096;
const SKIP_DIRECTORIES = new Set(['node_modules', '.git', '.cache']);
const CACHE_NAME = /^[a-f0-9]{64}\.json$/;
const TEMP_NAME = /^[a-f0-9]{64}\.[a-f0-9-]+\.tmp$/;
const within = (root: string, target: string): boolean => {
  const relative = path.relative(root, target);
  return (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
};
const stamp = (stat: Stats): ArtifactStamp => ({
  mtimeMs: stat.mtimeMs,
  ctimeMs: stat.ctimeMs,
  size: stat.size,
});
const sameStamp = (left: ArtifactStamp, right: ArtifactStamp): boolean =>
  left.mtimeMs === right.mtimeMs &&
  left.ctimeMs === right.ctimeMs &&
  left.size === right.size;

async function mapLimited<T, R>(
  items: T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const current = index++;
        results[current] = await task(items[current], current);
      }
    }),
  );
  return results;
}

function reportArtifacts(report: ScanReport): string[] {
  const files = new Set<string | undefined>(['package.json']);
  for (const item of report?.scannedFiles ?? []) files.add(item.file);
  for (const item of report?.packagedSkills ?? [])
    files.add(item.path ?? item.location?.file);
  for (const item of report?.skillRoots ?? [])
    files.add(item.location?.file);
  return [...files].filter(
    (value): value is string =>
      typeof value === 'string' && value.length > 0,
  );
}

async function snapshot(
  root: string,
  report: ScanReport,
): Promise<SavedMetadata | undefined> {
  const names = reportArtifacts(report);
  if (names.length > MAX_ARTIFACTS) return undefined;
  const artifacts: SavedArtifact[] = [];
  for (const file of names) {
    const absolute = path.resolve(root, file);
    if (!within(root, absolute)) return undefined;
    const real = await fs.realpath(absolute);
    if (!within(root, real)) return undefined;
    const stat = await fs.stat(absolute);
    if (!stat.isFile()) return undefined;
    artifacts.push({
      path: path.relative(root, absolute),
      ...stamp(stat),
    });
  }
  // Directory metadata notices additions/removals without reading code again.
  // Dependencies are outside the scanner's traversal and are deliberately omitted.
  const directories: SavedArtifact[] = [];
  const pending = [root];
  while (pending.length) {
    if (directories.length >= MAX_DIRECTORIES) return undefined;
    const directory = pending.shift()!;
    const stat = await fs.stat(directory);
    if (!stat.isDirectory()) return undefined;
    directories.push({
      path: path.relative(root, directory) || '.',
      ...stamp(stat),
    });
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && !SKIP_DIRECTORIES.has(entry.name))
        pending.push(path.join(directory, entry.name));
    }
  }
  return { artifacts, directories };
}

function validSavedPath(root: string, value: string): boolean {
  return (
    value.length > 0 &&
    !value.includes('\0') &&
    !path.isAbsolute(value) &&
    within(root, path.resolve(root, value))
  );
}

/**
 * Warm reads are memory-only. A new process checks saved file/directory metadata once.
 * Explicit clear() is required to observe same-process source changes.
 * Large or incompletely readable trees retain only their warm memory entry.
 */
export class AuditCache {
  readonly directory: string;
  readonly scannerVersion: string;
  readonly memory = new Map<string, ScanReport>();
  private generation = 0;
  private diskQueue: Promise<void> = Promise.resolve();
  constructor({ directory, scannerVersion = '1' }: AuditCacheOptions) {
    if (!directory)
      throw new TypeError('AuditCache needs a cache directory.');
    this.directory = path.resolve(directory);
    this.scannerVersion = scannerVersion;
  }

  identity(item: CacheItem): CacheIdentity {
    return {
      id: item.id,
      packageDir: path.resolve(item.packageDir),
      specifier: item.specifier ?? item.packageName ?? '',
      version: item.version ?? '',
      scannerVersion: this.scannerVersion,
    };
  }

  key(item: CacheItem): string {
    return createHash('sha256')
      .update(JSON.stringify(this.identity(item)))
      .digest('hex');
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    const next = this.diskQueue
      .then(action, action)
      .catch(() => undefined);
    this.diskQueue = next;
    return next;
  }

  async get(item: CacheItem): Promise<ScanReport | undefined> {
    let key: string, expected: CacheIdentity;
    try {
      key = this.key(item);
      expected = this.identity(item);
    } catch {
      return undefined;
    }
    if (this.memory.has(key)) return this.memory.get(key);
    const generation = this.generation;
    try {
      const handle = await fs.open(
        path.join(this.directory, `${key}.json`),
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      let raw: unknown;
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > MAX_BYTES || stat.size < 2)
          return undefined;
        raw = JSON.parse(await handle.readFile('utf8'));
      } finally {
        await handle.close();
      }
      const parsed = cacheSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const record = parsed.data;
      if (
        record.schema !== SCHEMA ||
        JSON.stringify(record.identity) !== JSON.stringify(expected)
      )
        return undefined;
      if (!record.directories.length) return undefined;
      if (
        record.artifacts.length > MAX_ARTIFACTS ||
        record.directories.length > MAX_DIRECTORIES
      )
        return undefined;
      const root = await fs.realpath(expected.packageDir);
      if (root !== record.root) return undefined;
      const records = [
        ...record.artifacts.map((value) => ({
          ...value,
          directory: false,
        })),
        ...record.directories.map((value) => ({
          ...value,
          directory: true,
        })),
      ];
      const valid = await mapLimited(records, 16, async (saved) => {
        if (!validSavedPath(root, saved.path)) return false;
        const stat = await fs.stat(path.resolve(root, saved.path));
        return (
          (saved.directory ? stat.isDirectory() : stat.isFile()) &&
          sameStamp(saved, stamp(stat))
        );
      });
      if (!valid.every(Boolean) || generation !== this.generation)
        return undefined;
      this.memory.set(key, record.report);
      return record.report;
    } catch {
      return undefined;
    }
  }

  async set(item: CacheItem, report: ScanReport): Promise<void> {
    let key: string, identity: CacheIdentity;
    try {
      key = this.key(item);
      identity = this.identity(item);
    } catch {
      return;
    }
    const generation = this.generation;
    this.memory.set(key, report);
    try {
      const root = await fs.realpath(identity.packageDir);
      const metadata = await snapshot(root, report);
      if (!metadata || generation !== this.generation) return;
      const record: CacheRecord = {
        schema: SCHEMA,
        identity,
        root,
        savedAt: new Date().toISOString(),
        ...metadata,
        report,
        validation:
          'Known artifacts plus bounded package-directory metadata; external dependencies are excluded.',
      };
      const content = JSON.stringify(record);
      if (Buffer.byteLength(content) > MAX_BYTES) return;
      await this.enqueue(async () => {
        if (generation !== this.generation) return;
        await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
        const temporary = path.join(
          this.directory,
          `${key}.${randomUUID()}.tmp`,
        );
        try {
          await fs.writeFile(temporary, content, {
            mode: 0o600,
            flag: 'wx',
          });
          if (generation !== this.generation) return;
          await fs.rename(
            temporary,
            path.join(this.directory, `${key}.json`),
          );
        } finally {
          await fs.unlink(temporary).catch(() => undefined);
        }
      });
    } catch {
      /* Cache I/O must never turn an audit into a failure. */
    }
  }

  async clear(): Promise<void> {
    this.generation++;
    this.memory.clear();
    await this.enqueue(async () => {
      let entries;
      try {
        entries = await fs.readdir(this.directory, {
          withFileTypes: true,
        });
      } catch {
        return;
      }
      await Promise.all(
        entries
          .filter(
            (entry) =>
              CACHE_NAME.test(entry.name) || TEMP_NAME.test(entry.name),
          )
          .map((entry) =>
            fs
              .unlink(path.join(this.directory, entry.name))
              .catch(() => undefined),
          ),
      );
    });
  }
}
