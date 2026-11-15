/** Cloud payloads are decoded and normalized here; consumers use the inferred types. */
import { z } from 'zod';

const numeric = z
  .union([z.number(), z.string().trim().min(1)])
  .pipe(z.coerce.number());
const integer = numeric.pipe(z.int());
const epoch = numeric.pipe(z.int().nonnegative().max(8_640_000_000_000));
const minutes = numeric.pipe(z.int().nonnegative());
const measurement = numeric
  .pipe(z.int().positive())
  .nullable()
  .catch(null);
const durationFields = {
  sleep_deep_duration: minutes.nullable().catch(null),
  sleep_light_duration: minutes.nullable().catch(null),
  sleep_rem_duration: minutes.nullable().catch(null),
  sleep_awake_duration: minutes.nullable().catch(null),
};
function totals(
  value: {
    sleep_deep_duration: number | null;
    sleep_light_duration: number | null;
    sleep_rem_duration: number | null;
    sleep_awake_duration: number | null;
  },
  duration: number,
) {
  const result = {
    deep_min: value.sleep_deep_duration,
    light_min: value.sleep_light_duration,
    rem_min: value.sleep_rem_duration,
    awake_min: value.sleep_awake_duration,
  };
  return duration > 0 && !Object.values(result).some(Boolean)
    ? { deep_min: null, light_min: null, rem_min: null, awake_min: null }
    : result;
}
const jsonText = z.string().transform((text, ctx): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    ctx.addIssue({ code: 'custom', message: '记录不是有效 JSON。' });
    return z.NEVER;
  }
});
const value = z.union([z.record(z.string(), z.unknown()), jsonText]);
const stageNames: Record<string, string> = {
  2: 'deep',
  3: 'light',
  4: 'rem',
  5: 'awake',
};
const stage = z
  .object({
    start_time: z.unknown().optional(),
    start: z.unknown().optional(),
    end_time: z.unknown().optional(),
    end: z.unknown().optional(),
    state: z.unknown().optional(),
  })
  .transform((raw) => ({
    start_epoch_s: raw.start_time ?? raw.start,
    end_epoch_s: raw.end_time ?? raw.end,
    stage: stageNames[String(raw.state)] ?? 'unknown',
  }))
  .pipe(
    z.object({
      start_epoch_s: epoch,
      end_epoch_s: epoch,
      stage: z.string(),
    }),
  )
  .refine((value) => value.end_epoch_s >= value.start_epoch_s);
const sleepSession = z
  .object({
    bedtime: epoch,
    wake_up_time: epoch,
    duration: minutes,
    timezone: integer.nullable().catch(null),
    ...durationFields,
  })
  .refine((value) => value.wake_up_time >= value.bedtime)
  .transform((value) => ({
    start_epoch_s: value.bedtime,
    end_epoch_s: value.wake_up_time,
    utc_offset_s: value.timezone === null ? null : value.timezone * 900,
    asleep_min: value.duration,
    ...totals(value, value.duration),
    stages: [] as z.infer<typeof stage>[],
  }));
export type SleepSession = z.infer<typeof sleepSession>;
export const heartRateRow = z
  .object({
    time: epoch,
    value: value.pipe(
      z.object({
        time: epoch,
        bpm: numeric.pipe(z.int().positive().max(300)),
      }),
    ),
  })
  .transform(({ time, value }) => ({
    recorded_at: time,
    epoch_s: value.time,
    bpm: value.bpm,
  }));
export const dailySleepRow = z
  .object({
    time: epoch,
    value: value.pipe(
      z.object({
        total_duration: minutes,
        ...durationFields,
        avg_hr: measurement,
        min_hr: measurement,
        max_hr: measurement,
        avg_spo2: measurement,
        min_spo2: measurement,
        max_spo2: measurement,
        segment_details: z
          .array(sleepSession.nullable().catch(null))
          .catch([])
          .transform((rows) => rows.filter((row) => row !== null)),
      }),
    ),
  })
  .transform(({ time, value }) => ({
    epoch_s: time,
    asleep_min: value.total_duration,
    ...totals(value, value.total_duration),
    avg_hr_bpm: value.avg_hr,
    min_hr_bpm: value.min_hr,
    max_hr_bpm: value.max_hr,
    avg_spo2_pct: value.avg_spo2,
    min_spo2_pct: value.min_spo2,
    max_spo2_pct: value.max_spo2,
    sessions: value.segment_details,
  }));
const timelineValue = value
  .pipe(
    z.object({
      bedtime: epoch,
      wake_up_time: epoch,
      items: z
        .array(stage.nullable().catch(null))
        .catch([])
        .transform((rows) => rows.filter((row) => row !== null)),
    }),
  )
  .refine((value) => value.wake_up_time >= value.bedtime)
  .transform((value) => ({
    start_epoch_s: value.bedtime,
    end_epoch_s: value.wake_up_time,
    stages: value.items,
  }));
export const sleepTimelineRow = z.union([
  z.object({ deleted: z.literal(true) }).transform(() => null),
  z
    .object({ deleted: z.literal(false).optional(), value: timelineValue })
    .transform((row) => row.value),
]);
export const responseEnvelope = z.looseObject({
  code: z.number(),
  result: z.unknown().optional(),
});
export const pageEnvelope = z.object({
  data_list: z.array(z.unknown()).default([]),
  has_more: z
    .union([z.boolean(), z.literal(0), z.literal(1)])
    .transform(Boolean)
    .default(false),
  next_key: z.unknown().optional(),
});
