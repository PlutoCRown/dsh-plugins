import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { Recognition } from './types.js';

export const COMMANDS = {
  wake_on: 'sh /data/open-xiaoai/wake-v1/control.sh on',
  wake_off: 'sh /data/open-xiaoai/wake-v1/control.sh off',
  refresh:
    "printf 'model='; micocfg_model; printf '\\nrom='; uci -c /usr/share/mico get version.version.ROM; printf '\\nmic='; [ ! -f /tmp/mipns/mute ] && echo on || echo off; if [ -f /tmp/dsh-wake-v1/until ]; then echo wake=leased; fi",
  mic_on: 'ubus -t1 -S call pnshelper event_notify \'{"src":3,"event":7}\'',
  mic_off: 'ubus -t1 -S call pnshelper event_notify \'{"src":3,"event":8}\'',
  pause: 'mphelper pause',
  abort_native: '/etc/init.d/mico_aivs_lab restart >/dev/null 2>&1',
} as const;
const instructionSchema = z.object({
  event: z.literal('instruction'),
  data: z.object({ NewLine: z.string() }),
});
const resultSchema = z.object({
  header: z.object({
    namespace: z.literal('SpeechRecognizer'),
    name: z.literal('RecognizeResult'),
    dialog_id: z.unknown().optional(),
    id: z.unknown().optional(),
  }),
  payload: z.object({
    is_final: z.literal(true),
    results: z
      .tuple([
        z.object({
          text: z
            .string()
            .max(4000)
            .refine((value) => Boolean(value.trim())),
        }),
      ])
      .rest(z.unknown()),
  }),
});
const recognitionId = z.string().min(1).max(1024);
export function recognition(event: unknown): Recognition | null {
  const envelope = instructionSchema.safeParse(event);
  if (!envelope.success) return null;
  try {
    const parsed = resultSchema.safeParse(
      JSON.parse(envelope.data.data.NewLine),
    );
    if (!parsed.success) return null;
    const { header, payload } = parsed.data;
    const id = recognitionId.safeParse(header.dialog_id || header.id);
    if (!id.success) return null;
    return {
      id: createHash('sha256').update(id.data).digest('hex'),
      text: payload.results[0]!.text.trim(),
    };
  } catch {
    return null;
  }
}
