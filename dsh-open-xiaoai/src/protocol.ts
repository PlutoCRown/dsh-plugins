import { createHash } from 'node:crypto';
import type { Recognition } from './types.js';

export const COMMANDS = {
  refresh: "printf 'model='; micocfg_model; printf '\\nrom='; uci -c /usr/share/mico get version.version.ROM; printf '\\nmic='; [ ! -f /tmp/mipns/mute ] && echo on || echo off",
  mic_on: "ubus -t1 -S call pnshelper event_notify '{\"src\":3,\"event\":7}'",
  mic_off: "ubus -t1 -S call pnshelper event_notify '{\"src\":3,\"event\":8}'",
  pause: 'mphelper pause',
  abort_native: '/etc/init.d/mico_aivs_lab restart >/dev/null 2>&1',
} as const;
export function recognition(event: unknown): Recognition | null {
  if (!event || typeof event !== 'object') return null;
  const value = event as { event?: unknown; data?: { NewLine?: unknown } };
  if (value.event !== 'instruction' || typeof value.data?.NewLine !== 'string') return null;
  let line;
  try { line = JSON.parse(value.data.NewLine); } catch { return null; }
  const header = line?.header, payload = line?.payload;
  if (header?.namespace !== 'SpeechRecognizer' || header?.name !== 'RecognizeResult' || payload?.is_final !== true) return null;
  const text = payload.results?.[0]?.text, id = header.dialog_id || header.id;
  if (typeof text !== 'string' || !text.trim() || text.length > 4000 || typeof id !== 'string' || !id || id.length > 1024) return null;
  return { id: createHash('sha256').update(id).digest('hex'), text: text.trim() };
}
