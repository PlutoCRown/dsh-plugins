// Heart-rate and sleep mappings ported from mifit; see THIRD_PARTY_NOTICES.
import type { Cloud } from './cloud.js';
import { HealthError, object } from './types.js';
const DAY = 86_400;
export const integer = (value: unknown): number | null => {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') return null;
  const number = Number(value); return Number.isSafeInteger(number) ? number : null;
};
function decode(row: Record<string, any>): Record<string, any> | null {
  try { return object(typeof row.value === 'string' ? JSON.parse(row.value) : row.value); } catch { return null; }
}
export function dayAt(epoch: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(epoch * 1000);
  const field = (type: string) => parts.find(part => part.type === type)!.value;
  return `${field('year')}-${field('month')}-${field('day')}`;
}
export function shiftDay(day: string, offset: number): string { return new Date(Date.parse(day + 'T00:00:00Z') + offset * DAY * 1000).toISOString().slice(0, 10); }
export function midnight(day: string, timezone: string): number {
  const target = Date.parse(day + 'T00:00:00Z'); let guess = target;
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  for (let n = 0; n < 4; n++) {
    const parts = Object.fromEntries(formatter.formatToParts(guess).map(part => [part.type, part.value]));
    const represented = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    const correction = target - represented; if (!correction) return Math.floor(guess / 1000); guess += correction;
  }
  throw new HealthError('invalid_settings', '该日期的本地午夜无法解析，请检查时区。');
}
export function latestSample(points: { epoch_s: number; bpm: number }[], now: number, timezone: string) {
  const point = points.filter(point => Number.isFinite(point.bpm) && point.bpm > 0 && point.bpm <= 300 && Number.isSafeInteger(point.epoch_s) && point.epoch_s > 0 && point.epoch_s <= now + 60).sort((a, b) => b.epoch_s - a.epoch_s)[0];
  if (!point) return { status: 'no_data', sample: null, realtime: false };
  const age = Math.max(0, now - point.epoch_s);
  return { status: 'ok', realtime: false, sample: { bpm: point.bpm, epoch_s: point.epoch_s, measured_at: new Date(point.epoch_s * 1000).toISOString(), timezone, age_seconds: age, stale: age > 300 },
    note: '这是最新已同步样本，不是此刻主动测量的实时心率；回答时必须说明测量时间。' };
}
export async function heartRate(cloud: Cloud, now: number, timezone: string, signal: AbortSignal) {
  const start = now - 3 * DAY;
  const result = await cloud.pages('data/get_fitness_data_by_time', { key: 'heart_rate', start_time: start - DAY, end_time: now, reverse: true }, signal);
  const points: { epoch_s: number; bpm: number }[] = [];
  for (const row of result.rows) {
    const outer = integer(row.time), value = decode(row);
    if (outer === null || !value) { result.notes.push('跳过了一条时间或内容无效的心率记录。'); continue; }
    if (outer < start || outer > now) continue;
    const epoch_s = integer(value.time), bpm = integer(value.bpm);
    if (epoch_s !== null && bpm !== null && epoch_s >= start) points.push({ epoch_s, bpm });
    else result.notes.push('跳过了一条无法解析的心率样本。');
  }
  return { ...latestSample(points, now, timezone), window_hours: 72, notes: result.notes };
}
const measured = (value: unknown) => { const number = integer(value); return number === 0 ? null : number; };
function stageMinutes(value: Record<string, any>, duration: number) {
  const result = { deep_min: integer(value.sleep_deep_duration), light_min: integer(value.sleep_light_duration), rem_min: integer(value.sleep_rem_duration), awake_min: integer(value.sleep_awake_duration) };
  if (duration > 0 && !Object.values(result).some(Boolean)) return { deep_min: null, light_min: null, rem_min: null, awake_min: null };
  return result;
}
interface Stage { start_epoch_s: number; end_epoch_s: number; stage: string }
export interface SleepSession {
  start_epoch_s: number; end_epoch_s: number; utc_offset_s: number | null; asleep_min: number;
  deep_min: number | null; light_min: number | null; rem_min: number | null; awake_min: number | null; stages: Stage[];
}
function sleepSession(raw: unknown): SleepSession | null {
  let value; try { value = object(raw); } catch { return null; }
  const start = integer(value.bedtime), end = integer(value.wake_up_time), duration = integer(value.duration), zone = integer(value.timezone);
  if (start === null || end === null || duration === null || start < 0 || end < start || duration < 0) return null;
  return { start_epoch_s: start, end_epoch_s: end, utc_offset_s: zone === null ? null : zone * 900, asleep_min: duration, ...stageMinutes(value, duration), stages: [] };
}
function stages(value: unknown): Stage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(raw => {
    if (!raw || typeof raw !== 'object') return [];
    const start = integer(raw.start_time ?? raw.start), end = integer(raw.end_time ?? raw.end);
    if (start === null || end === null || end < start) return [];
    return [{ start_epoch_s: start, end_epoch_s: end, stage: ({ 2: 'deep', 3: 'light', 4: 'rem', 5: 'awake' } as Record<string, string>)[String(raw.state)] ?? 'unknown' }];
  });
}
export async function sleepHistory(cloud: Cloud, days: number, now: number, timezone: string, signal: AbortSignal) {
  if (!Number.isInteger(days) || days < 1 || days > 7) throw new HealthError('invalid_command', 'days 必须是 1–7 的整数。');
  const last = dayAt(now, timezone), first = shiftDay(last, 1 - days);
  const daily = await cloud.pages('data/get_aggregated_fitness_data_by_time', { tag: 'daily_report', key: 'sleep', reverse: true, limit: 50,
    start_time: Date.parse(shiftDay(first, -1) + 'T00:00:00Z') / 1000, end_time: Date.parse(last + 'T00:00:00Z') / 1000 }, signal);
  const records = daily.rows.flatMap(row => {
    const value = decode(row), stamp = integer(row.time), duration = value && integer(value.total_duration);
    if (!value || stamp === null || duration === null || duration < 0) { daily.notes.push('跳过了一条无法解析的睡眠日报。'); return []; }
    const date = new Date(stamp * 1000).toISOString().slice(0, 10);
    if (date < first || date > last) return [];
    const segments = Array.isArray(value.segment_details) ? value.segment_details : [];
    const sessions = segments.map(sleepSession).filter((value: SleepSession | null): value is SleepSession => value !== null);
    return [{ date, epoch_s: midnight(date, timezone), asleep_min: duration, ...stageMinutes(value, duration),
      avg_hr_bpm: measured(value.avg_hr), min_hr_bpm: measured(value.min_hr), max_hr_bpm: measured(value.max_hr),
      avg_spo2_pct: measured(value.avg_spo2), min_spo2_pct: measured(value.min_spo2), max_spo2_pct: measured(value.max_spo2), sessions }];
  });
  if (records.some(record => record.sessions.length)) {
    try {
      const raw = await cloud.pages('data/get_fitness_data_by_time', { key: 'sleep', start_time: midnight(first, timezone) - DAY,
        end_time: midnight(shiftDay(last, 1), timezone) + DAY, reverse: true }, signal);
      daily.notes.push(...raw.notes);
      const timelines = new Map<string, Stage[]>();
      for (const row of raw.rows) {
        const value = decode(row); if (!value || row.deleted) continue;
        const start = integer(value.bedtime), end = integer(value.wake_up_time); if (start === null || end === null) continue;
        const key = `${start}/${end}`, timeline = stages(value.items);
        if (!timelines.has(key) || !timelines.get(key)!.length && timeline.length) timelines.set(key, timeline);
      }
      for (const record of records) for (const session of record.sessions) {
        const timeline = timelines.get(`${session.start_epoch_s}/${session.end_epoch_s}`);
        if (timeline) session.stages = timeline.map(stage => ({ ...stage }));
        else daily.notes.push('一段睡眠未找到匹配的分期记录。');
      }
    } catch (error) { if (!(error instanceof HealthError) || error.code !== 'cloud_error') throw error; daily.notes.push('分期读取失败，保留睡眠日报，未补造分期。'); }
  }
  return { status: records.length ? 'ok' : 'no_data', current_sleep_state: 'unknown', sleep_wake_push: false, records, notes: daily.notes,
    note: '这是已同步的睡眠历史，不能据此断定用户现在睡着或醒着。' };
}
