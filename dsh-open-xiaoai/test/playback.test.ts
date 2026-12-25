import { expect, test } from 'bun:test';
import { Playback } from '../src/playback.js';

function source(count: number) {
  const data = Buffer.alloc(count * 1920);
  for (let i = 0; i < count; i++)
    data.fill(Buffer.from([i, 40]), i * 1920, (i + 1) * 1920);
  return data;
}
test('duck for one second, hold through new speech, replay the ducked second without altering the source', () => {
  const data = source(100);
  const stream = new Playback(data);
  for (let i = 0; i < 12; i++) stream.next();
  stream.voice();
  const lead = Array.from({ length: 25 }, () => stream.next()!);
  expect(lead[0].readInt16LE()).toBe(data.readInt16LE(12 * 1920));
  expect(lead[10].readInt16LE()).toBeCloseTo((10240 + 22) * 0.2, 0);
  expect(lead.at(-1)!.readInt16LE(1918)).toBeLessThan(5);
  for (let i = 0; i < 40; i++) expect(stream.next()!.some(Boolean)).toBe(false);
  stream.voice();
  for (let i = 0; i < 50; i++) expect(stream.next()!.some(Boolean)).toBe(false);
  const resumed = Buffer.concat(
    Array.from({ length: 88 }, () => stream.next()!),
  );
  expect(resumed.readInt16LE()).toBe(0);
  expect(resumed.subarray(7680)).toEqual(data.subarray(16 * 1920));
  expect(stream.next()).toBeUndefined();
  expect(data).toEqual(source(100));
});
test('speech near the end of a short clip rewinds no earlier than the first sample', () => {
  const data = source(9);
  const stream = new Playback(data);
  stream.next();
  stream.voice();
  for (let i = 0; i < 75; i++) stream.next();
  const tail = Buffer.concat(Array.from({ length: 9 }, () => stream.next()!));
  expect(tail.subarray(7680)).toEqual(data.subarray(7680));
  expect(stream.next()).toBeUndefined();
});
