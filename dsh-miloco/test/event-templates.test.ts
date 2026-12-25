import { expect, test } from 'bun:test';
import { mapEvents } from '../src/events.js';
import { renderTemplate } from '../src/event-templates.js';

test('event parameters use literal keys and never expand nested values or inherited fields', () => {
  const params = { 房间: '{{device}} $&', device: 'A', 'sensor.code': 'B' };
  expect(
    renderTemplate(
      '{{房间}} / {{sensor.code}} / {{device}}{{missing}}{{toString}}{{constructor}}{{__proto__}}',
      params,
    ),
  ).toBe('{{device}} $& / B / A');
});

test('only a known duration keeps its minute unit', () => {
  const template = '{{duration}} min / {{duration}}min';
  expect(renderTemplate(template, { duration: '0' })).toBe('0 min / 0min');
  expect(renderTemplate(template, { duration: '未知' })).toBe('未知 / 未知');
  expect(renderTemplate(template, {})).toBe(' / ');
});

test('context timestamps use the reported instant or receipt time, independent of the notification clock', async () => {
  const received = Date.parse('2026-11-08T16:00:05Z');
  const reported = '2026-11-08T23:59:58+08:00';
  for (const at of [reported, 'invalid', undefined]) {
    const text = [
      '时间：00:00:01',
      '**意图**：',
      JSON.stringify({
        eventKey: 'occupancy.exited',
        at,
        timestamp: 'ignored',
      }),
    ].join('\n');
    const { messages, transitions } = await mapEvents(
      text,
      [
        {
          key: 'occupancy.exited',
          mode: 'context-only',
          template: '{{timestamp}}|{{time}}',
        },
      ],
      {},
      undefined,
      received,
    );
    const [stamp, clock] = messages[0].text.split('|');
    const instant = at === reported ? Date.parse(reported) : received;
    expect(Date.parse(stamp.replace(' ', 'T'))).toBe(instant);
    expect(transitions[0].at).toBe(instant);
    expect(clock).toBe('00:00:01');
  }
});
