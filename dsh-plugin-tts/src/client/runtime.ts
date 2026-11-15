// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { CLIENT_BUILD } from './build.js';
import type { ClientContext, Slots } from './types.js';

export let ctx: ClientContext;
export let slots: Slots;

export function bind(next: ClientContext): void {
  const resolved =
    next.slots ??
    (typeof next.get === 'function'
      ? (next.get('slots') as Slots | undefined)
      : undefined);
  if (!resolved) throw new Error('[dsh-plugin-tts] slots service unavailable');
  ctx = next;
  slots = resolved;
  try {
    console.info(`[tts] client build ${CLIENT_BUILD} loaded`);
  } catch {
    /* console can be unavailable */
  }
}
