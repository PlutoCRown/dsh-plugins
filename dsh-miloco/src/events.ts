import { z } from 'zod';
import {
  eventKeyPattern,
  renderTemplate,
  type DeliveryMode,
  type EventMapping,
} from './event-templates.js';
import type { Delivery, MilocoService } from './types.js';

const value = z
  .union([z.string().max(1000), z.number(), z.boolean()])
  .transform((v) =>
    String(v)
      .replace(/[\r\n\0]+/g, ' ')
      .trim(),
  );
const fields = z.record(z.string().regex(/^[\p{L}\p{N}_.:-]{1,100}$/u), value);
const key = z.string().regex(eventKeyPattern);
const directory = z.object({
  devices: z.array(
    z.object({
      did: z.string(),
      room: z.string().nullish(),
      name: z.string(),
    }),
  ),
});
const eventInstant = z.iso
  .datetime({ offset: true })
  .transform(Date.parse)
  .pipe(z.int().nonnegative());

// Keep the local calendar date and UTC offset together, even across midnight.
export function formatEventTimestamp(at: number): string {
  const offset = -new Date(at).getTimezoneOffset();
  const local = new Date(at + offset * 60_000).toISOString().slice(0, 19);
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
  return `${local.replace('T', ' ')}${offset < 0 ? '-' : '+'}${hours}:${minutes}`;
}

export const transitionSchema = z.object({
  source: z.string(),
  occupied: z.boolean(),
  at: z.int().nonnegative(),
});
export type Transition = z.output<typeof transitionSchema>;

function parameters(raw: string): Record<string, string> {
  if (!raw.startsWith('{')) return {};
  try {
    return fields.parse(JSON.parse(raw));
  } catch {
    return {};
  }
}

// Native rule notifications contain one or more callbacks. Only a dedicated
// intent line may select a mapping, never a caption or a condition.
function parseBlock(block: string, now: number) {
  const marker = /^\*\*意图\*\*：\s*$/m.exec(block);
  const head = marker ? block.slice(0, marker.index) : '';
  const intent = marker
    ? block
        .slice(marker.index + marker[0].length)
        .trim()
        .split('\n\n---\n\n')[0]
    : block.trim();
  const params = parameters(intent);
  const extra = parameters(
    block.match(/^\*\*额外信息\*\*：\n(\{.*\})$/m)?.[1] ?? '',
  );
  const legacy =
    marker &&
    /^这是 Miloco 原生 IoT 规则提供的外部观察：设备 .+?，occupancy-status（2\.1078）现在为(有人|无人)（[01]）/.exec(
      intent,
    );
  const parsed = key.safeParse(
    legacy
      ? legacy[1] === '有人'
        ? 'occupancy.entered'
        : 'occupancy.exited'
      : (params.eventKey ?? intent),
  );
  if (!parsed.success) return [];
  const eventKey = parsed.data;
  const source = head.match(/^来源：(.+)$/m)?.[1] ?? '';
  const did = source.match(/\(did=([^)]+)\)$/)?.[1] ?? params.did ?? '';
  const display = source.replace(/\(did=[^)]+\)$/, '');
  const separator = display.lastIndexOf('的');
  const room =
    params.room || (separator > 0 ? display.slice(0, separator) : '');
  const device = params.device || display.slice(separator + 1);
  const time = head.match(/^时间：(\d\d:\d\d:\d\d)$/m)?.[1];
  // The callback header has only the notification clock, which can be
  // later than the physical transition (for example, a debounced exit).
  const occurred =
    eventInstant.safeParse(extra.actual_exited_at).data ??
    eventInstant.safeParse(extra.actual_started_at).data ??
    eventInstant.safeParse(params.at).data;
  const at = occurred ?? now;
  return [
    {
      eventKey,
      room,
      device,
      did,
      at,
      reported: occurred !== undefined,
      time: time ?? new Date(at).toTimeString().slice(0, 8),
      params: { ...extra, ...params },
    },
  ];
}

export interface HistoryEvent {
  timestamp: string;
  timeSource: 'event' | 'received';
  eventKey: string;
  room?: string;
  device?: string;
  mode?: DeliveryMode;
  state?: string;
  previousMinutes?: number;
  message?: string;
  disposition:
    'mapped' | 'unmapped' | 'unchanged' | 'stale' | 'empty' | 'too-long';
}

export async function mapEvents(
  text: string,
  mappings: EventMapping[],
  records: Record<string, Delivery>,
  service?: Pick<MilocoService, 'request'>,
  now = Date.now(),
) {
  const events = text
    .replaceAll('\r\n', '\n')
    .split('\n\n═══\n\n')
    .flatMap((block) => parseBlock(block, now));
  const devices =
    service && events.some((e) => e.did && !e.room)
      ? await service
          .request(
            'GET',
            '/api/miot/home',
            undefined,
            AbortSignal.timeout(2500),
          )
          .then((data) => directory.parse(data).devices)
          .catch(() => [])
      : [];
  const last = new Map<string, Transition>();
  for (const item of Object.values(records)) {
    for (const edge of item.transitions ?? []) {
      if ((last.get(edge.source)?.at ?? -1) < edge.at)
        last.set(edge.source, edge);
    }
  }
  const transitions: Transition[] = [];
  const history: HistoryEvent[] = [];
  const messages: { eventKey: string; text: string; mode: DeliveryMode }[] = [];
  for (const event of events) {
    const { eventKey, did, time, at } = event;
    const found = devices.find((d) => d.did === did);
    const room =
      event.room ||
      (found?.room && !/^\d+$/.test(found.room) ? found.room : '');
    const occupied = eventKey === 'occupancy.entered';
    const occupancy = occupied || eventKey === 'occupancy.exited';
    const device =
      event.params.device ||
      (occupancy ? '人在传感器' : event.device || found?.name || '');
    const params: Record<string, string> = {
      ...event.params,
      room: room || '房间',
      device,
      eventKey,
      time,
      timestamp: formatEventTimestamp(at),
      did,
    };
    const mapping = mappings.find((m) => m.key === eventKey);
    const observation: HistoryEvent = {
      timestamp: params.timestamp,
      timeSource: event.reported ? 'event' : 'received',
      eventKey,
      room: room || undefined,
      device: device || undefined,
      mode: mapping?.mode,
      disposition: 'unmapped',
    };
    history.push(observation);
    if (occupancy) {
      const source = did || JSON.stringify([params.room, device]);
      const previous = last.get(source);
      params.state = occupied ? '有人' : '无人';
      observation.state = params.state;
      if (previous && (at <= previous.at || previous.occupied === occupied)) {
        observation.disposition = at <= previous.at ? 'stale' : 'unchanged';
        continue;
      }
      const edge = { source, occupied, at };
      transitions.push(edge);
      last.set(source, edge);
      params.previousState = occupied ? '无人' : '有人';
      if (previous)
        observation.previousMinutes =
          Math.round((at - previous.at) / 6000) / 10;
      params.duration = observation.previousMinutes?.toString() ?? '未知';
    }
    if (!mapping) continue;
    const message = renderTemplate(mapping.template, params).trim();
    if (!message || message.length > 20_000) {
      observation.disposition = message ? 'too-long' : 'empty';
      continue;
    }
    observation.disposition = 'mapped';
    observation.message = message;
    messages.push({ eventKey, text: message, mode: mapping.mode });
  }
  return { messages, transitions, history };
}
