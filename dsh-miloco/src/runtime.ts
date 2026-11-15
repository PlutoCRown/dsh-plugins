import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { MilocoService } from './types.js';
import { Backend } from './backend.js';
import { runAutomation } from './automation.js';
import type { Store } from './store.js';

export function createService(store: Store): MilocoService {
  const backend = new Backend(() => store.settings());
  return {
    directory: store.directory,
    settings: () => store.settings(),
    request: backend.request.bind(backend),
    async automation(args, signal) {
      return runAutomation(
        (await store.settings()).home,
        store.directory,
        args,
        signal,
      );
    },
  };
}

export async function loadCreateUserMessage(
  profileDir?: string,
  installAnchor?: string,
): Promise<(input: unknown) => unknown> {
  const bases = [profileDir, installAnchor, import.meta.url].filter(
    (value): value is string => Boolean(value),
  );
  for (const base of bases)
    try {
      const require = createRequire(
        base.startsWith('file:') || base.endsWith('.json')
          ? base
          : resolve(base, 'package.json'),
      );
      const module = (await import(
        pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href
      )) as { createUserMessage(input: unknown): unknown };
      return module.createUserMessage;
    } catch {
      /* Try the installation anchor when this profile has no direct SDK dependency. */
    }
  throw new Error(
    '无法解析 DSH 的 dsh-llm，请在 profile 中安装同版本的 @deepseek-ai/dsh-llm。',
  );
}
