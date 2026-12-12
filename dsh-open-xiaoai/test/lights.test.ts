import { expect, test } from 'bun:test';
import { setTimeout as delay } from 'node:timers/promises';
import { DialogueLights, type Effect } from '../src/lights.js';
import { defaults } from '../src/store.js';

function fixture(send?: (effect: Effect) => Promise<void>, renew?: number) {
  const settings = {
    ...defaults(),
    enabled: true,
    takeover: true,
    targetSession: 'main',
    dialogueLights: true,
    continuous: true,
  };
  const agent = { session: { id: 'main' }, followup() {} };
  const effects: Effect[] = [];
  const lights = new DialogueLights(
    () => settings,
    async (effect) => {
      effects.push(effect);
      await send?.(effect);
    },
    renew,
  );
  return { settings, agent, effects, lights };
}

test('voice thinking spans synthesis, playback wins, and the listening light ends with capture', async () => {
  const { lights, agent, effects } = fixture();
  lights.turn(agent, false);
  await lights.sync();
  expect(effects).toEqual([]);
  lights.turn(agent, true);
  await lights.sync();
  lights.synthesis(true);
  await lights.sync();
  lights.playback(true);
  await lights.sync();
  lights.synthesis(false);
  lights.playback(false);
  lights.listening(true);
  lights.idle(agent);
  await lights.sync();
  lights.listening(false);
  await lights.sync();
  expect(effects).toEqual(['thinking', 'speaking', 'listening', 'off']);
});

test('disabling lights prevents queued playback and cancels renewal even with a slow speaker', async () => {
  const wait = Promise.withResolvers<void>();
  const { lights, agent, effects, settings } = fixture(() => wait.promise, 15);
  lights.turn(agent, true);
  await Promise.resolve();
  lights.playback(true);
  settings.dialogueLights = false;
  const closing = lights.sync();
  wait.resolve();
  await closing;
  await delay(45);
  expect(effects).toEqual(['thinking', 'off']);
});

test('a temporary light failure recovers on renewal and takeover off releases the effect', async () => {
  let broken = true;
  const { lights, effects, settings } = fixture(async () => {
    if (broken) throw Error('fixture');
  }, 15);
  lights.synthesis(true);
  await lights.sync();
  expect(lights.failed).toBe(true);
  broken = false;
  await delay(50);
  expect(lights.failed).toBe(false);
  expect(effects.at(-1)).toBe('thinking');
  settings.takeover = false;
  await lights.sync();
  expect(effects.at(-1)).toBe('off');
});
