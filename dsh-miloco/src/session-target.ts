import type { HostContext, TargetSelection } from './types.js';
import type { Store } from './store.js';

export async function selectTarget(
  ctx: Pick<HostContext, 'sessionController'>,
  store: Store,
  value: unknown,
  signal?: AbortSignal,
): Promise<TargetSelection> {
  signal?.throwIfAborted();
  if (
    typeof value !== 'string' ||
    (value && !/^[a-zA-Z0-9_-]{1,100}$/.test(value))
  )
    throw new Error('无效的目标会话。');
  if (value) {
    const found = await ctx.sessionController.resolveAgent(value);
    if (found.error || !found.agent || String(found.agent.session.id) !== value)
      throw new Error('目标会话不存在或不可访问，请先打开一个已有会话。');
  }
  signal?.throwIfAborted();
  const settings = await store.update({ targetSession: value });
  return {
    targetSession: settings.targetSession,
    pushEnabled: settings.pushEnabled,
  };
}
