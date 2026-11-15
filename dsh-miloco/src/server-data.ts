import { chmod, mkdir, open, readFile, rm, access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

/** A conservative cross-instance lease: never remove another live or unknown owner's file. */
export async function lease(path: string): Promise<() => Promise<void>> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  let file;
  try {
    file = await open(path, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new Error(
        `该目录已有运行锁。请确认其他 DSH / Miloco 实例已退出后再处理：${path}`,
      );
    throw error;
  }
  const identity = JSON.stringify({ pid: process.pid, nonce: randomUUID() });
  try {
    await file.writeFile(identity);
    await file.sync();
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  } finally {
    await file.close();
  }
  return async () => {
    if ((await readFile(path, 'utf8').catch(() => '')) === identity)
      await rm(path, { force: true });
  };
}
/** SQLite itself creates a consistent read-only snapshot, including committed WAL content. */
export async function backupDatabase(
  home: string,
  directory: string,
  config: Record<string, any> = {},
): Promise<void> {
  const storage = config.directories?.storage ?? '.',
    databasePath = config.database?.path ?? 'miloco.db';
  if (
    typeof storage !== 'string' ||
    typeof databasePath !== 'string' ||
    !databasePath
  )
    throw new Error('Miloco 数据库路径配置无效。');
  const source = resolve(home, storage, databasePath);
  try {
    await access(source);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const destination = join(directory, 'miloco.db'),
    database = new DatabaseSync(source, { readOnly: true });
  try {
    database.prepare('VACUUM INTO ?').run(destination);
  } finally {
    database.close();
  }
  await chmod(destination, 0o600);
}
