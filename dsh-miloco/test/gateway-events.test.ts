import { expect, test } from 'bun:test';
import { GatewayEvents, type GatewayReader } from '../src/gateway-events.js';
import { defaultSettings } from '../src/store.js';
import type { EventInput } from '../src/types.js';

function fixture() {
  const settings = defaultSettings();
  settings.pushEnabled = true;
  settings.eventMappings = [
    {
      key: 'wearable.wake',
      template: 'wake',
      mode: 'context-only',
      gateway: { ruleId: 'r', nodeId: 'bump', counter: 'wakeCount' },
    },
  ];
  const sent: EventInput[] = [];
  const data = {
    now: 1_800_000_000_000,
    count: 7,
    queries: 0,
    entries: [] as {
      graphId: string;
      nodeId: string;
      rawType: string;
      timestamp: number;
      info: string;
    }[],
  };
  const gateway: GatewayReader = {
    async query(input) {
      data.queries++;
      return {
        result:
          input.command === 'variables.get'
            ? { value: data.count }
            : { entries: data.entries },
      };
    },
  };
  const service = new GatewayEvents(
    async () => settings,
    async (event) => {
      sent.push(event);
      return { id: event.id, sessionId: 'session', status: 'completed' };
    },
    () => data.now,
  );
  const poll = () => service.poll(gateway, new AbortController().signal);
  const entry = () => ({
    graphId: 'r',
    nodeId: 'bump',
    rawType: 'i',
    info: String(data.count),
    timestamp: data.now,
  });
  return { settings, data, poll, entry, sent };
}

test('bind counter changes to a fresh gateway rule log, even if the log is delayed', async () => {
  const { data, poll, entry, sent } = fixture();
  await poll();
  data.count++;
  data.entries = [
    { ...entry(), graphId: 'other' },
    { ...entry(), nodeId: 'other' },
    { ...entry(), info: '1' },
  ];
  await poll();
  expect(sent).toHaveLength(0);
  data.entries.push(entry());
  data.now += 15000;
  await poll();
  await poll();
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0].text)).toEqual({
    eventKey: 'wearable.wake',
    count: 8,
    at: new Date(data.now - 15000).toISOString(),
  });
  data.count = 0;
  await poll();
  data.count++;
  data.entries.push({ ...entry(), timestamp: data.now - 300000 });
  await poll();
  expect(sent).toHaveLength(1);
});

test('disabled push makes no gateway queries and never replays offline increments', async () => {
  const { settings, data, poll, entry, sent } = fixture();
  await poll();
  settings.pushEnabled = false;
  data.count++;
  data.entries = [entry()];
  const before = data.queries;
  await poll();
  expect(data.queries).toBe(before);
  settings.pushEnabled = true;
  await poll();
  data.now += 300000;
  data.count++;
  await poll();
  expect(sent).toHaveLength(0);
});
