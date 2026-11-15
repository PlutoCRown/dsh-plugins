/** Persistent static reports. Cache validation never imports or executes an audited package. */
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';


import type { Stats } from 'node:fs';
import type { ScanReport } from './scanner.js';

export interface CacheItem { id: string; packageDir: string; specifier?: string; packageName?: string; version?: string }
export interface AuditCacheOptions { directory: string; scannerVersion?: string }
interface ArtifactStamp { mtimeMs: number; ctimeMs: number; size: number }
interface SavedArtifact extends ArtifactStamp { path: string }
interface SavedMetadata { artifacts: SavedArtifact[]; directories: SavedArtifact[] }
interface CacheIdentity { id: string; packageDir: string; specifier: string; version: string; scannerVersion: string }
interface CacheRecord extends SavedMetadata { schema: number; identity: CacheIdentity; root: string; savedAt: string; report: ScanReport; validation: string }
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function isSavedArtifact(value: unknown): value is SavedArtifact { return isRecord(value) && typeof value.path === 'string' && typeof value.mtimeMs === 'number' && Number.isFinite(value.mtimeMs) && typeof value.ctimeMs === 'number' && Number.isFinite(value.ctimeMs) && typeof value.size === 'number' && Number.isFinite(value.size); }
function isLocation(value: unknown): boolean {
  return isRecord(value) && typeof value.file === 'string' && typeof value.line === 'number' && Number.isInteger(value.line) && value.line > 0;
}
function optionalStrings(value: Record<string, unknown>, fields: string[]): boolean {
  return fields.every(field => value[field] === undefined || typeof value[field] === 'string');
}
function isEvidence(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && (value.location === undefined || isLocation(value.location)) &&
    (value.name === undefined || value.name === null || typeof value.name === 'string') &&
    optionalStrings(value, ['api', 'kind', 'note', 'message', 'confidence']);
}
function isScanReport(value: unknown): value is ScanReport {
  if (!isRecord(value)) return false;
  const every = (field: string, guard: (entry: unknown) => boolean): boolean => Array.isArray(value[field]) && value[field].every(guard);
  if (!every('toolDefinitions', entry => isEvidence(entry) && typeof entry.name === 'string' && isLocation(entry.location) && entry.confidence === 'static' && typeof entry.conditional === 'boolean' && optionalStrings(entry, ['description']) && Array.isArray(entry.evidence) && entry.evidence.every(proof => isRecord(proof) && isLocation(proof.location) && isLocation(proof.registration) && typeof proof.conditional === 'boolean'))) return false;
  if (!every('promptOperations', entry => isEvidence(entry) && typeof entry.api === 'string' && typeof entry.kind === 'string' && isLocation(entry.location))) return false;
  if (!every('uiSlots', entry => isEvidence(entry) && typeof entry.slot === 'string' && isLocation(entry.location) && typeof entry.conditional === 'boolean')) return false;
  if (!['skillDefinitions', 'skillProviders', 'packagedSkills', 'skillRoots'].every(field => every(field, entry => isEvidence(entry) && optionalStrings(entry, ['path', 'expression', 'moduleName', 'field'])))) return false;
  if (!every('otherEffects', entry => isEvidence(entry) && typeof entry.kind === 'string' && typeof entry.api === 'string' && isLocation(entry.location) && optionalStrings(entry, ['event', 'path', 'method', 'routeKind', 'service', 'action', 'keyName', 'detail']) && (entry.targets === undefined || (Array.isArray(entry.targets) && entry.targets.every(target => typeof target === 'string'))))) return false;
  if (!every('unresolved', entry => isEvidence(entry) && typeof entry.kind === 'string' && typeof entry.message === 'string' && isLocation(entry.location))) return false;
  if (!every('scannedFiles', entry => isRecord(entry) && typeof entry.file === 'string' && (entry.side === 'host' || entry.side === 'client') && typeof entry.bytes === 'number')) return false;
  if (!every('errors', entry => isRecord(entry) && typeof entry.file === 'string' && typeof entry.message === 'string')) return false;
  const coverage = value.coverage;
  return isRecord(coverage) && coverage.mode === 'static' && coverage.executesPlugin === false && coverage.includesDisabledCode === true && coverage.completeness === 'partial' &&
    ['knownToolCount', 'unknownToolRegistrations', 'scannedBytes'].every(field => typeof coverage[field] === 'number') && Array.isArray(coverage.limitations) && coverage.limitations.every(entry => typeof entry === 'string');
}
function isCacheRecord(value: unknown): value is CacheRecord {
  if (!isRecord(value) || typeof value.schema !== 'number' || typeof value.root !== 'string' || typeof value.savedAt !== 'string' || typeof value.validation !== 'string' || !isRecord(value.identity) || !isScanReport(value.report)) return false;
  const identity = value.identity;
  if (!['id', 'packageDir', 'specifier', 'version', 'scannerVersion'].every(key => typeof identity[key] === 'string')) return false;
  return Array.isArray(value.artifacts) && value.artifacts.every(isSavedArtifact) && Array.isArray(value.directories) && value.directories.every(isSavedArtifact);
}

const SCHEMA = 1;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_DIRECTORIES = 2048;
const MAX_ARTIFACTS = 4096;
const SKIP_DIRECTORIES = new Set(['node_modules', '.git', '.cache']);
const CACHE_NAME = /^[a-f0-9]{64}\.json$/;
const TEMP_NAME = /^[a-f0-9]{64}\.[a-f0-9-]+\.tmp$/;
const within = (root: string, target: string): boolean => {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const stamp = (stat: Stats): ArtifactStamp => ({ mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size });
const sameStamp = (left: ArtifactStamp, right: ArtifactStamp): boolean => left?.mtimeMs === right?.mtimeMs && left?.ctimeMs === right?.ctimeMs && left?.size === right?.size;

async function mapLimited<T, R>(items: T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await task(items[current], current);
    }
  }));
  return results;
}

function reportArtifacts(report: ScanReport): string[] {
  const files = new Set<string | undefined>(['package.json']);
  for (const item of report?.scannedFiles ?? []) files.add(item.file);
  for (const item of report?.packagedSkills ?? []) files.add(item.path ?? item.location?.file);
  for (const item of report?.skillRoots ?? []) files.add(item.location?.file);
  return [...files].filter((value): value is string => typeof value === 'string' && value.length > 0);
}

async function snapshot(root: string, report: ScanReport): Promise<SavedMetadata | undefined> {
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
    artifacts.push({ path: path.relative(root, absolute), ...stamp(stat) });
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
    directories.push({ path: path.relative(root, directory) || '.', ...stamp(stat) });
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && !SKIP_DIRECTORIES.has(entry.name)) pending.push(path.join(directory, entry.name));
    }
  }
  return { artifacts, directories };
}

function validSavedPath(root: string, value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes('\0') && !path.isAbsolute(value) && within(root, path.resolve(root, value));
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
    if (typeof directory !== 'string' || !directory) throw new TypeError('AuditCache needs a cache directory.');
    this.directory = path.resolve(directory);
    this.scannerVersion = String(scannerVersion);

  }

  identity(item: CacheItem): CacheIdentity {
    return {
      id: String(item.id ?? ''),
      packageDir: path.resolve(item.packageDir),
      specifier: String(item.specifier ?? item.packageName ?? ''),
      version: String(item.version ?? ''),
      scannerVersion: this.scannerVersion,
    };
  }

  key(item: CacheItem): string {
    return createHash('sha256').update(JSON.stringify(this.identity(item))).digest('hex');
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    const next = this.diskQueue.then(action, action).catch(() => undefined);
    this.diskQueue = next;
    return next;
  }

  async get(item: CacheItem): Promise<ScanReport | undefined> {
    let key: string, expected: CacheIdentity;
    try { key = this.key(item); expected = this.identity(item); } catch { return undefined; }
    if (this.memory.has(key)) return this.memory.get(key);
    const generation = this.generation;
    try {
      const handle = await fs.open(path.join(this.directory, `${key}.json`), constants.O_RDONLY | constants.O_NOFOLLOW);
      let record: unknown;
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > MAX_BYTES || stat.size < 2) return undefined;
        record = JSON.parse(await handle.readFile('utf8'));
      } finally { await handle.close(); }
      if (!isCacheRecord(record)) return undefined;
      if (record.schema !== SCHEMA || JSON.stringify(record.identity) !== JSON.stringify(expected)) return undefined;
      if (!record.report || typeof record.report !== 'object' || Array.isArray(record.report)) return undefined;
      if (!Array.isArray(record.artifacts) || !Array.isArray(record.directories) || !record.directories.length) return undefined;
      if (record.artifacts.length > MAX_ARTIFACTS || record.directories.length > MAX_DIRECTORIES) return undefined;
      const root = await fs.realpath(expected.packageDir);
      if (root !== record.root) return undefined;
      const records = [
        ...record.artifacts.map(value => ({ ...value, directory: false })),
        ...record.directories.map(value => ({ ...value, directory: true })),
      ];
      const valid = await mapLimited(records, 16, async saved => {
        if (!validSavedPath(root, saved.path)) return false;
        const stat = await fs.stat(path.resolve(root, saved.path));
        return (saved.directory ? stat.isDirectory() : stat.isFile()) && sameStamp(saved, stamp(stat));
      });
      if (!valid.every(Boolean) || generation !== this.generation) return undefined;
      this.memory.set(key, record.report);
      return record.report;
    } catch { return undefined; }
  }

  async set(item: CacheItem, report: ScanReport): Promise<void> {
    let key: string, identity: CacheIdentity;
    try { key = this.key(item); identity = this.identity(item); } catch { return; }
    const generation = this.generation;
    this.memory.set(key, report);
    try {
      const root = await fs.realpath(identity.packageDir);
      const metadata = await snapshot(root, report);
      if (!metadata || generation !== this.generation) return;
      const record: CacheRecord = { schema: SCHEMA, identity, root, savedAt: new Date().toISOString(), ...metadata, report,
        validation: 'Known artifacts plus bounded package-directory metadata; external dependencies are excluded.' };
      const content = JSON.stringify(record);
      if (Buffer.byteLength(content) > MAX_BYTES) return;
      await this.enqueue(async () => {
        if (generation !== this.generation) return;
        await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
        const temporary = path.join(this.directory, `${key}.${randomUUID()}.tmp`);
        try {
          await fs.writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
          if (generation !== this.generation) return;
          await fs.rename(temporary, path.join(this.directory, `${key}.json`));
        } finally { await fs.unlink(temporary).catch(() => undefined); }
      });
    } catch { /* Cache I/O must never turn an audit into a failure. */ }
  }

  async clear(): Promise<void> {
    this.generation++;
    this.memory.clear();
    await this.enqueue(async () => {
      let entries;
      try { entries = await fs.readdir(this.directory, { withFileTypes: true }); } catch { return; }
      await Promise.all(entries.filter(entry => CACHE_NAME.test(entry.name) || TEMP_NAME.test(entry.name))
        .map(entry => fs.unlink(path.join(this.directory, entry.name)).catch(() => undefined)));
    });
  }
}
