import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Profile } from './types.js';

export async function loadCreateUserMessage(
  profile?: Profile,
): Promise<(input: unknown) => unknown> {
  for (const base of [profile?.dir, profile?.installAnchor, import.meta.url]) {
    if (!base) continue;
    try {
      const require = createRequire(
        base.startsWith('file:') ? base : resolve(base, 'package.json'),
      );
      const sdk = (await import(
        pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href
      )) as {
        createUserMessage(input: unknown): unknown;
      };
      return sdk.createUserMessage;
    } catch {
      /* Resolve the SDK belonging to this DSH installation. */
    }
  }
  throw new Error(
    '无法解析 DSH 原生消息接口，请在 profile 中安装同版本的 @deepseek-ai/dsh-llm。',
  );
}
