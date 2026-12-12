import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const build = fileURLToPath(new URL('../panel/build.mjs', import.meta.url));

// Cache code only. The device snapshot is fetched separately for each view.
export class DeviceView {
  private lifetime = new AbortController();
  private cached?: { web: string; script: Promise<string | null> };

  load(web: string) {
    if (this.cached?.web !== web) {
      const script = promisify(execFile)('node', [build], {
        cwd: web,
        signal: this.lifetime.signal,
        timeout: 20_000,
        maxBuffer: 2 * 1024 * 1024,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NODE_ENV: 'production',
        },
      }).then(
        ({ stdout }) => stdout || null,
        () => null,
      );
      this.cached = { web, script };
    }
    return this.cached.script;
  }

  dispose() {
    this.lifetime.abort();
    this.cached = undefined;
  }
}
