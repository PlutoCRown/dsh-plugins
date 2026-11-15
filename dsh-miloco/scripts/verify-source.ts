/** Explicit network/build acceptance: prepare upstream in a disposable home; never start it. */
import { mkdtemp, rm, readFile, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfficialServer } from '../src/server.js';
import { Store, writePrivate } from '../src/store.js';

const sandbox = await mkdtemp(join(tmpdir(), 'dsh-miloco-official-source-'));
// A DSH profile may itself be a pnpm workspace. Source setup must never install into it.
await writeFile(join(sandbox, 'pnpm-workspace.yaml'), 'packages:\n  - .\n');
await writeFile(
  join(sandbox, 'package.json'),
  JSON.stringify({ private: true, name: 'must-not-install-here' }),
);
process.env.UV_PROJECT_ENVIRONMENT = join(sandbox, 'must-not-use');
const home = join(sandbox, 'account');
await writePrivate(join(home, 'config.json'), {
  server: {
    url: 'http://127.0.0.1:1810',
    token: 'offline-install-verification',
  },
});
const manager = new OfficialServer(
  new Store(join(sandbox, 'profile'), { home }),
);
let success = false;
process.once('SIGINT', () => {
  void manager.dispose().then(() => process.exit(130));
});
try {
  if ((await manager.status()).policy.mode !== 'external')
    throw new Error('Verification must not start the backend');
  await manager.action('install');
  let phase = '';
  for (;;) {
    const status = await manager.status();
    if (status.phase !== phase) {
      phase = status.phase;
      console.log(status.phase + ': ' + status.message);
    }
    if (!status.busy) {
      if (!status.installed || status.phase !== 'idle' || status.running)
        throw new Error(
          `Source verification failed: ${status.message}; local log: ${status.logPath}`,
        );
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const config = JSON.parse(await readFile(join(home, 'config.json'), 'utf8'));
  if (config.server.token !== 'offline-install-verification')
    throw new Error('Source preparation changed account configuration');
  for (const file of ['pnpm-lock.yaml', 'node_modules', 'must-not-use']) {
    try {
      await access(join(sandbox, file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    throw new Error('Source setup escaped its component directory: ' + file);
  }
  console.log(
    'Verified real official Git download, locked Python dependencies, full web build and official entrypoint import. No backend, model or device was started.',
  );
  success = true;
} finally {
  await manager.dispose();
  if (success) await rm(sandbox, { recursive: true, force: true });
  else console.log('Retained temporary diagnostics: ' + sandbox);
}
