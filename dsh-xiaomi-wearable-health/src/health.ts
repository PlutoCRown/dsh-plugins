// Heart-rate and sleep mappings ported from mifit; see THIRD_PARTY_NOTICES.
import type { Cloud } from './cloud.js';
import { HealthError } from './types.js';
import type { SleepSession } from './data.js';
export type { SleepSession } from './data.js';
const DAY = 86_400;
export function dayAt(epoch: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(epoch * 1000);
  const field = (type: string) =>
    parts.find((part) => part.type === type)!.value;
  return `${field('year')}-${field('month')}-${field('day')}`;
}
export function shiftDay(day: string, offset: number): string {
  return new Date(Date.parse(day + 'T00:00:00Z') + offset * DAY * 1000)
    .toISOString()
    .slice(0, 10);
}
export function midnight(day: string, timezone: string): number {
  const target = Date.parse(day + 'T00:00:00Z');
  let guess = target;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  for (let n = 0; n < 4; n++) {
    const parts = Object.fromEntries(
      formatter
        .formatToParts(guess)
        .map((part) => [part.type, part.value]),
    );
    const represented = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const correction = target - represented;
    if (!correction) return Math.floor(guess / 1000);
    guess += correction;
  }
  throw new HealthError(
    'invalid_settings',
    '该日期的本地午夜无法解析，请检查时区。',
  );
}
export function latestSample(
  points: { epoch_s: number; bpm: number }[],
  now: number,
  timezone: string,
) {
  const point = points
    .filter((point) => point.epoch_s <= now + 60)
    .sort((a, b) => b.epoch_s - a.epoch_s)[0];
  if (!point) return { status: 'no_data', sample: null, realtime: false };
  const age = Math.max(0, now - point.epoch_s);
  return {
    status: 'ok',
    realtime: false,
    sample: {
      bpm: point.bpm,
      epoch_s: point.epoch_s,
      measured_at: new Date(point.epoch_s * 1000).toISOString(),
      timezone,
      age_seconds: age,
      stale: age > 300,
    },
    note: '这是最新已同步样本，不是此刻主动测量的实时心率；回答时必须说明测量时间。',
  };
}
export async function heartRate(
  cloud: Cloud,
  now: number,
  timezone: string,
  signal: AbortSignal,
) {
  const start = now - 3 * DAY;
  const result = await cloud.heartRateRows(start - DAY, now, signal);
  const points = result.rows.filter(
    (row) =>
      row.recorded_at >= start &&
      row.recorded_at <= now &&
      row.epoch_s >= start,
  );
  return {
    ...latestSample(points, now, timezone),
    window_hours: 72,
    notes: result.notes,
  };
}
export async function sleepHistory(
  cloud: Cloud,
  days: number,
  now: number,
  timezone: string,
  signal: AbortSignal,
) {
  const last = dayAt(now, timezone),
    first = shiftDay(last, 1 - days);
  const daily = await cloud.dailySleepRows(
    Date.parse(shiftDay(first, -1) + 'T00:00:00Z') / 1000,
    Date.parse(last + 'T00:00:00Z') / 1000,
    signal,
  );
  const records = daily.rows.flatMap((row) => {
    const date = new Date(row.epoch_s * 1000).toISOString().slice(0, 10);
    return date < first || date > last
      ? []
      : [{ ...row, date, epoch_s: midnight(date, timezone) }];
  });
  if (records.some((record) => record.sessions.length)) {
    try {
      const raw = await cloud.sleepTimelines(
        midnight(first, timezone) - DAY,
        midnight(shiftDay(last, 1), timezone) + DAY,
        signal,
      );
      daily.notes.push(...raw.notes);
      const timelines = new Map<string, SleepSession['stages']>();
      for (const row of raw.rows) {
        const key = `${row.start_epoch_s}/${row.end_epoch_s}`,
          timeline = row.stages;
        if (
          !timelines.has(key) ||
          (!timelines.get(key)!.length && timeline.length)
        )
          timelines.set(key, timeline);
      }
      for (const record of records)
        for (const session of record.sessions) {
          const timeline = timelines.get(
            `${session.start_epoch_s}/${session.end_epoch_s}`,
          );
          if (timeline)
            session.stages = timeline.map((stage) => ({ ...stage }));
          else daily.notes.push('一段睡眠未找到匹配的分期记录。');
        }
    } catch (error) {
      if (!(error instanceof HealthError) || error.code !== 'cloud_error')
        throw error;
      daily.notes.push('分期读取失败，保留睡眠日报，未补造分期。');
    }
  }
  return {
    status: records.length ? 'ok' : 'no_data',
    current_sleep_state: 'unknown',
    sleep_wake_push: false,
    records,
    notes: daily.notes,
    note: '这是已同步的睡眠历史，不能据此断定用户现在睡着或醒着。',
  };
}
