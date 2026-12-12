import { expect, test } from 'bun:test';
import { setTimeout as delay } from 'node:timers/promises';
import { FollowUp } from '../src/followup.js';
import { defaults } from '../src/store.js';

function fixture() {
  const settings = {
    ...defaults(),
    continuous: true,
    enabled: true,
    takeover: true,
    targetSession: 'a',
  };
  const agent = { session: { id: 'a' }, followup() {} };
  const peer = new AbortController();
  const audio: Buffer[] = [];
  const turns: string[] = [];
  const captures: AbortSignal[] = [];
  let closed = 0;
  let frame: (data: Buffer) => void = () => {};
  let result: (text: string) => void = () => {};
  const service = new FollowUp(
    {
      speakerSignal: peer.signal,
      async capture(signal, receive) {
        captures.push(signal);
        frame = receive;
      },
    },
    '',
    () => settings,
    async (_, text) => {
      turns.push(text);
    },
    (_home, accept, _fail, done) => {
      result = accept;
      return {
        send(data) {
          audio.push(data);
        },
        end() {
          done();
        },
        stop() {
          closed++;
        },
      };
    },
    45,
  );
  return {
    service,
    settings,
    agent,
    peer,
    audio,
    turns,
    captures,
    closed: () => closed,
    frame: () => frame(Buffer.alloc(4)),
    result: () => result('fixture'),
  };
}
test('only a selected speaker turn can hold capture, and a follow-up renews the grace period', async () => {
  const f = fixture();
  f.service.turn(f.agent, false);
  f.service.turn({ ...f.agent, session: { id: 'b' } }, true);
  expect(f.captures).toHaveLength(0);
  f.service.turn(f.agent, true);
  await delay(60);
  f.frame();
  expect(f.audio.map((x) => x.length)).toEqual([4]);
  f.service.playback(true);
  f.frame();
  expect(f.audio.map((x) => x.length)).toEqual([4, 0]);
  f.service.playback(false);
  f.service.idle(f.agent);
  f.result();
  f.service.turn(f.agent, true);
  await delay(60);
  expect(f.turns).toEqual(['fixture']);
  expect(f.captures).toHaveLength(1);
  expect(f.captures[0]?.aborted).toBe(false);
  f.service.idle(f.agent);
  await delay(70);
  expect(f.captures[0]?.aborted).toBe(true);
  expect(f.closed()).toBe(1);
  f.result();
  expect(f.turns).toHaveLength(1);
});
test('playback opens the follow-up indication immediately, independent of slow post-speech tool calls', async () => {
  const f = fixture();
  const waiting: boolean[] = [];
  f.service.onWaiting = (active) => waiting.push(active);
  f.service.turn(f.agent, true);
  f.frame();
  f.service.playback(true);
  f.service.playback(false);
  expect(waiting).toEqual([true]);
  await delay(70);
  expect(f.captures[0]?.aborted).toBe(false);
  f.service.idle(f.agent);
  expect(waiting).toEqual([true]);
  await delay(70);
  expect(waiting).toEqual([true, false]);
  expect(f.captures[0]?.aborted).toBe(true);
});
test('typed input, disconnection and manual stop discard stale transcripts and close capture', () => {
  for (const reason of ['typed', 'disconnect', 'off']) {
    const f = fixture();
    f.service.turn(f.agent, true);
    if (reason === 'typed') f.service.turn(f.agent, false);
    if (reason === 'disconnect') f.peer.abort();
    if (reason === 'off') f.service.stop();
    f.frame();
    f.result();
    expect(f.captures[0]?.aborted).toBe(true);
    expect(f.closed()).toBe(1);
    expect(f.turns).toEqual([]);
    expect(f.audio).toEqual([]);
  }
});
