import { expect, test } from 'bun:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { LocalVoiceOrigin } from '../src/types.js';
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
  const agent = { session: { id: 'a' }, steer() {} };
  const peer = new AbortController();
  const audio: Buffer[] = [];
  const turns: string[] = [];
  const origins: LocalVoiceOrigin[] = [];
  const captures: AbortSignal[] = [];
  let closed = 0;
  let activity = () => {};
  let frame: (data: Buffer) => void = () => {};
  let result: (text: string, origin?: LocalVoiceOrigin) => void = () => {};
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
    async (_, text, _signal, origin) => {
      origins.push(origin);
      turns.push(text);
    },
    (_home, accept, _fail, done, active) => {
      activity = active;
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
    origins,
    captures,
    closed: () => closed,
    frame: () => frame(Buffer.alloc(4)),
    result: (text = 'fixture', origin?: LocalVoiceOrigin) =>
      result(text, origin),
    activity: () => activity(),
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
  expect(f.origins).toEqual(['continuous']);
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

test('playback-only capture feeds reference frames, ignores its own words and immediately releases the mic', async () => {
  const f = fixture();
  f.settings.continuous = false;
  f.settings.bargeIn = true;
  let dips = 0;
  f.service.onActivity = () => dips++;
  f.service.playback(true, f.agent, '一只小猫在窗边');
  f.frame();
  f.service.reference(Buffer.alloc(1920));
  f.frame();
  f.activity();
  f.result('小猫在窗边。');
  f.result('等等');
  f.service.idle(f.agent);
  await delay(65);
  expect(f.audio.map((x) => x.length)).toEqual([0, 1920, 4]);
  expect(f.turns).toEqual(['等等']);
  expect(f.origins).toEqual(['playback']);
  expect(dips).toBe(1);
  expect(f.captures[0].aborted).toBe(false);
  f.service.playback(false);
  f.frame();
  f.result('late');
  f.activity();
  expect(f.captures[0].aborted).toBe(true);
  expect(f.turns).toEqual(['等等']);
  expect(f.origins).toEqual(['playback']);
  expect(dips).toBe(1);
});
test('async completion of a voice turn defers the grace timer until playback ends', async () => {
  const f = fixture();
  f.settings.bargeIn = true;
  f.service.turn(f.agent, true);
  f.service.synthesis(true);
  f.service.idle(f.agent);
  await delay(65);
  f.service.playback(true, f.agent, 'hello');
  f.service.reference(Buffer.alloc(1920));
  expect(f.captures[0].aborted).toBe(false);
  f.service.playback(false);
  f.service.synthesis(false);
  await delay(65);
  expect(f.captures[0].aborted).toBe(true);
});
test('disabled playback mic and native TTS never initiate proactive capture', () => {
  const f = fixture();
  f.service.playback(true, f.agent, 'hello');
  f.service.playback(false);
  f.settings.bargeIn = true;
  f.service.playback(true);
  expect(f.captures).toHaveLength(0);
});

test('a delayed transcript retains the capture mode across a playback boundary', () => {
  const f = fixture();
  f.settings.bargeIn = true;
  f.service.turn(f.agent, true);
  f.service.playback(true, f.agent, '一个故事');
  f.service.reference(Buffer.alloc(1920));
  f.result('继续', 'continuous');
  f.service.playback(false);
  f.result('停一下', 'playback');
  f.result('接着讲', 'continuous');
  expect(f.origins).toEqual(['continuous', 'playback', 'continuous']);
  f.service.stop();
});
