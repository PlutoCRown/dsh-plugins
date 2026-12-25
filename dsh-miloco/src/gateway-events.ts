import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { EventMapping } from './event-templates.js';
import type { Delivery, EventInput, Settings } from './types.js';

export interface GatewayReader {
  query(
    request:
      | { command: 'variables.get'; scope: 'global'; id: string }
      | { command: 'logs'; id: string; maxBlocks: 1; tail: 50 },
    signal: AbortSignal,
  ): Promise<unknown>;
}

const counterResponse = z.object({
  result: z.object({ value: z.int().nonnegative() }),
});
const logResponse = z.object({
  result: z.object({
    entries: z.array(
      z.object({
        graphId: z.string(),
        nodeId: z.string().optional(),
        timestamp: z.int().positive().max(8640000000000000),
        rawType: z.string(),
        info: z.string().optional(),
      }),
    ),
  }),
});

export function gatewaySource(mapping: EventMapping) {
  const binding = mapping.gateway;
  if (!binding) return undefined;
  return createHash('sha256')
    .update(
      JSON.stringify([
        mapping.key,
        binding.ruleId,
        binding.nodeId,
        binding.counter,
      ]),
    )
    .digest('hex');
}

interface Cursor {
  value: number;
  checkedAt: number;
  pendingSince?: number;
}
const maxAge = 120_000;
const interval = 15_000;

// A counter is a cheap change detector. Only a fresh log from the selected
// rule and node can attribute the change to the virtual event.
export class GatewayEvents {
  private cursors = new Map<string, Cursor>();
  private backoff = interval;
  readonly status = new Map<
    string,
    { state: 'ready' | 'waiting' | 'error'; checkedAt: number }
  >();
  constructor(
    private settings: () => Promise<Settings>,
    private deliver: (event: EventInput) => Promise<Delivery>,
    private now: () => number = Date.now,
  ) {}
  start(gateway: GatewayReader) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      try {
        await this.poll(gateway, controller.signal);
        this.backoff = interval;
      } catch {
        this.backoff = Math.min(this.backoff * 2, 300_000);
      }
      if (!controller.signal.aborted) {
        timer = setTimeout(loop, this.backoff);
        timer.unref();
      }
    };
    void loop();
    return () => {
      controller.abort();
      clearTimeout(timer);
      this.cursors.clear();
      this.status.clear();
    };
  }

  async poll(gateway: GatewayReader, signal: AbortSignal) {
    const settings = await this.settings();
    signal.throwIfAborted();
    const mappings = settings.pushEnabled
      ? settings.eventMappings.filter((m) => m.gateway)
      : [];
    const active = new Set(mappings.map(gatewaySource));
    for (const source of this.cursors.keys())
      if (!active.has(source)) this.cursors.delete(source);
    for (const key of this.status.keys())
      if (!mappings.some((m) => m.key === key)) this.status.delete(key);
    let failed = false;
    for (const mapping of mappings) {
      signal.throwIfAborted();
      try {
        const state = await this.read(gateway, mapping, signal);
        signal.throwIfAborted();
        this.status.set(mapping.key, { state, checkedAt: this.now() });
      } catch {
        signal.throwIfAborted();
        this.status.set(mapping.key, { state: 'error', checkedAt: this.now() });
        failed = true;
      }
    }
    if (failed) throw new Error('无法读取网关事件。');
  }

  private async read(
    gateway: GatewayReader,
    mapping: EventMapping,
    signal: AbortSignal,
  ) {
    const source = gatewaySource(mapping)!;
    const { counter, ruleId, nodeId } = mapping.gateway!;
    const {
      result: { value },
    } = counterResponse.parse(
      await gateway.query(
        {
          command: 'variables.get',
          scope: 'global',
          id: counter,
        },
        signal,
      ),
    );
    signal.throwIfAborted();
    const last = this.cursors.get(source);
    const now = this.now();
    // Start, reset and extended offline intervals establish a new baseline.
    if (!last || value <= last.value || now - last.checkedAt > maxAge) {
      this.cursors.set(source, { value, checkedAt: now });
      return 'ready';
    }
    const {
      result: { entries },
    } = logResponse.parse(
      await gateway.query(
        {
          command: 'logs',
          id: ruleId,
          maxBlocks: 1,
          tail: 50,
        },
        signal,
      ),
    );
    signal.throwIfAborted();
    const updates = entries.filter(
      (row) =>
        row.graphId === ruleId &&
        row.nodeId === nodeId &&
        row.rawType === 'i' &&
        row.info === String(value),
    );
    const match = updates.at(-1);
    if (!match) {
      // The value can become visible before the log block is flushed.
      last.pendingSince ??= now;
      if (now - last.pendingSince < maxAge) return 'waiting';
      this.cursors.set(source, { value, checkedAt: now });
      return 'ready';
    }
    if (now - match.timestamp <= maxAge && match.timestamp <= now + 5000) {
      await this.deliver({
        id: 'gateway-' + source + '-' + match.timestamp + '-' + value,
        gatewaySource: source,
        lane: 'xiaomi-gateway',
        text: JSON.stringify({
          eventKey: mapping.key,
          count: value,
          at: new Date(match.timestamp).toISOString(),
        }),
      });
      signal.throwIfAborted();
    }
    this.cursors.set(source, { value, checkedAt: now });
    return 'ready';
  }
}
