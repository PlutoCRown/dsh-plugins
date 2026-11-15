#!/usr/bin/env node
/** Explicit, one-time import; the running plugin never reads the old project. */
import { access, readFile, mkdir, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { defaults, validate, writePrivate } from './store.js';
import type { Receipt } from './types.js';

export async function migrate(from: string, profileDirectory: string): Promise<{ imported: boolean; deduplicatedEvents: number }> {
  const directory = join(resolve(profileDirectory), 'data/plutocrown-open-xiaoai');
  const destination = join(directory, 'settings.json');
  try { await access(destination); return { imported: false, deduplicatedEvents: 0 }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const source = resolve(from), legacy = JSON.parse(await readFile(join(source, 'bridge.json'), 'utf8'));
  const settings = validate({ ...defaults(), enabled: true, takeover: false, bindHost: '0.0.0.0', port: legacy.port,
    advertiseHost: legacy.server_host, peerAddress: legacy.peer_ip, token: legacy.token });
  let receipts: Receipt[] = [];
  try {
    await access(join(source, 'events.sqlite'));
    const db = new DatabaseSync(join(source, 'events.sqlite'), { readOnly: true });
    try {
      const rows = db.prepare('SELECT identity, created FROM seen ORDER BY created DESC LIMIT 4096').all() as { identity: string; created: number }[];
      receipts = rows.reverse().map(row => {
        if (!/^[a-f0-9]{64}$/.test(row.identity) || !Number.isFinite(row.created)) throw new Error('旧去重记录格式无效，迁移已停止。');
        return { id: row.identity, at: row.created * 1000, sessionId: '', status: 'legacy' };
      });
    } finally { db.close(); }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  // Stage a complete directory and rename it once; never leave settings without imported deduplication.
  await mkdir(join(resolve(profileDirectory), 'data'), { recursive: true, mode: 0o700 });
  const staging = `${directory}.import-${process.pid}`;
  await mkdir(staging, { mode: 0o700 });
  try {
    await writePrivate(join(staging, 'receipts.json'), receipts);
    await writePrivate(join(staging, 'settings.json'), settings);
    await rename(staging, directory);
  } finally { await import('node:fs/promises').then(({ rm }) => rm(staging, { recursive: true, force: true })); }
  return { imported: true, deduplicatedEvents: receipts.length };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [from, profileDirectory] = process.argv.slice(2);
  if (!from || !profileDirectory || process.argv.length !== 4) throw new Error('Usage: node dist/migrate.js /path/to/legacy/.data/xiaoai /path/to/dsh/profiles/web');
  console.log(JSON.stringify(await migrate(from, profileDirectory)));
}
