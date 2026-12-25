import { readFileSync } from 'node:fs';
import { rejects } from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { afterEach, expect, test } from 'bun:test';
import { createServer } from 'node:net';
import { WebSocket } from 'ws';
import { Transport } from '../src/transport.js';
import { defaults } from '../src/store.js';
import { COMMANDS } from '../src/protocol.js';

const cleanup: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Mock speaker did not progress');
}
async function fixture(
  runTts?: (script: string) => { exit_code: number; stdout: string },
) {
  const events: unknown[] = [];
  const wake = { installed: true, mounted: false, flips: 0 };
  const transport = new Transport(
    async (event, connection) => {
      await connection.interrupt();
      events.push(event);
    },
    runTts ? 3000 : 100,
  );
  cleanup.push(() => transport.stop());
  const settings = {
    ...defaults(),
    enabled: true,
    bindHost: '127.0.0.1',
    advertiseHost: '127.0.0.1',
    peerAddress: '127.0.0.1',
    port: await freePort(),
  };
  await transport.configure(settings);
  const url = transport.connectionUrl(settings);
  const calls: string[] = [],
    frames: Buffer[] = [];
  async function speaker(reply = true) {
    const ws = new WebSocket(url);
    cleanup.push(() => ws.terminate());
    ws.on('message', (raw, binary) => {
      const dataIn: unknown = JSON.parse(raw.toString());
      if (binary) {
        const frame = z
          .object({
            id: z.uuid(),
            tag: z.literal('play'),
            bytes: z.array(z.int().min(0).max(255)),
          })
          .parse(dataIn);
        frames.push(Buffer.from(frame.bytes));
        return;
      }
      const { Request: request } = z
        .object({
          Request: z.object({
            id: z.string(),
            command: z.string(),
            payload: z.unknown().optional(),
          }),
        })
        .parse(dataIn);
      calls.push(
        request.command === 'run_shell'
          ? z.string().parse(request.payload)
          : request.command,
      );
      if (!reply) return;
      if (
        request.command === 'run_shell' &&
        (request.payload === COMMANDS.wake_on ||
          request.payload === COMMANDS.wake_off)
      ) {
        if (wake.installed) {
          wake.mounted = request.payload === COMMANDS.wake_on;
          wake.flips++;
        }
        const data = {
          exit_code: wake.installed ? 0 : 1,
          stdout: wake.mounted ? 'active\n' : 'original\n',
        };
        ws.send(
          JSON.stringify({ Response: { id: request.id, code: 0, data } }),
        );
        return;
      }
      const data =
        request.command === 'get_version'
          ? 'mock-client'
          : runTts &&
              request.command === 'run_shell' &&
              request.payload !== COMMANDS.refresh
            ? runTts(z.string().parse(request.payload))
            : {
                exit_code: 0,
                stdout:
                  request.payload === COMMANDS.refresh
                    ? 'model=LX06\nrom=fixture\nmic=on\n'
                    : '',
              };
      ws.send(JSON.stringify({ Response: { id: request.id, code: 0, data } }));
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    if (reply) await until(() => transport.status.ready);
    return ws;
  }
  return { transport, settings, url, speaker, events, calls, frames, wake };
}
test('speaker authentication rejects a wrong token and browser Origin; final text uses only fixed RPC commands', async () => {
  const f = await fixture();
  for (const options of [
    { url: f.url.replace(f.settings.token, 'wrong-token') },
    { url: f.url, origin: 'https://untrusted.test' },
  ]) {
    const ws = new WebSocket(
      options.url,
      options.origin ? { origin: options.origin } : {},
    );
    await new Promise<void>((resolve) => {
      ws.once('error', () => resolve());
    });
  }
  const ws = await f.speaker();
  expect(f.transport.status).toMatchObject({
    connected: true,
    ready: true,
    model: 'LX06',
    mic: 'on',
    clientVersion: 'mock-client',
  });
  for (const payload of [
    Buffer.from([0, 1, 2]),
    'not JSON',
    JSON.stringify({
      Event: { event: 'instruction', data: { NewLine: '{malformed' } },
    }),
  ])
    ws.send(payload);
  ws.send(
    JSON.stringify({
      Event: {
        event: 'instruction',
        data: {
          NewLine: JSON.stringify({
            header: {
              namespace: 'SpeechRecognizer',
              name: 'RecognizeResult',
              dialog_id: 'dialog',
            },
            payload: { is_final: true, results: [{ text: 'fixture voice' }] },
          }),
        },
      },
    }),
  );
  await until(() => f.events.length === 1);
  expect(f.calls).toContain(COMMANDS.abort_native);
  await expect(f.transport.action('run_shell')).rejects.toThrow();
  await f.transport.action('mic_off');
  expect(f.transport.status.mic).toBe('off');
});

test('disconnect cancels pending device RPC and a new connection cannot satisfy an old request; stopping releases the port', async () => {
  const f = await fixture(),
    first = await f.speaker();
  first.removeAllListeners('message');
  const action = f.transport.action('refresh');
  first.terminate();
  await expect(action).rejects.toThrow();
  await until(() => !f.transport.status.connected);
  await f.speaker();
  expect(f.transport.status.ready).toBe(true);
  await f.transport.stop();
  expect(f.transport.status.listening).toBe(false);
  const replacement = createServer();
  await new Promise<void>((resolve, reject) => {
    replacement.once('error', reject);
    replacement.listen(f.settings.port, '127.0.0.1', resolve);
  });
  await new Promise<void>((resolve) => replacement.close(() => resolve()));
});

test('a timeout leaves no ready peer or accepted text and a conflicting port fails visibly', async () => {
  const f = await fixture();
  await f.speaker(false);
  await until(() => !f.transport.status.connected);
  expect(f.transport.status.ready).toBe(false);
  expect(f.events).toEqual([]);
  expect(f.transport.status.error).not.toBe('');
  const other = new Transport(async () => {});
  cleanup.push(() => other.stop());
  await expect(other.configure(f.settings)).rejects.toThrow();
  expect(other.status.listening).toBe(false);
  expect(other.status.error).not.toBe('');
});

test('LX06 reports player result independently of music resume and keeps speech literal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lx06-player-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const script = join(dir, 'tts_play.sh');
  await writeFile(
    script,
    `[ "$SYNTH_FAIL" = 1 ] && exit 1
printf '{"code":%s}\\n' "$TTS_CODE"
miplayer -f "$1"
[ "$RESUME" = 1 ] && true
`,
  );
  await writeFile(
    join(dir, 'miplayer'),
    '#!/bin/sh\nprintf "%s" "$2"\nexit "$PLAYER_RC"\n',
    { mode: 0o700 },
  );
  let output = '';
  const env = {
    PATH: dir,
    RESUME: '0',
    PLAYER_RC: '0',
    TTS_CODE: '0',
    SYNTH_FAIL: '0',
  };
  const f = await fixture((command) => {
    const result = spawnSync(
      '/bin/sh',
      ['-c', command.replace('/usr/sbin/tts_play.sh', './tts_play.sh')],
      { cwd: dir, env, encoding: 'utf8' },
    );
    output = result.stdout;
    return { exit_code: result.status ?? -1, stdout: output };
  });
  await f.speaker();
  const text = "it's sunny; $(echo not-evaluated)";
  const say = () => f.transport.say(text, new AbortController().signal);
  for (const resume of ['0', '1']) {
    env.RESUME = resume;
    env.PLAYER_RC = '0';
    await say();
    expect(output.endsWith(text)).toBe(true);
    env.PLAYER_RC = '1';
    await rejects(say(), Error);
  }
  env.PLAYER_RC = '0';
  env.TTS_CODE = '5';
  await rejects(say(), Error);
  env.TTS_CODE = '0';
  env.SYNTH_FAIL = '1';
  await rejects(say(), Error);
});

test('PCM streams over the same socket and stops on cancel', async () => {
  const f = await fixture();
  await f.speaker();
  const controller = new AbortController();
  const bytes = Buffer.alloc(2704, 7);
  await f.transport.play(bytes, controller.signal, 80);
  expect(Buffer.concat(f.frames)).toEqual(bytes);
  expect(f.calls.filter((call) => call.endsWith('_play'))).toEqual([
    'start_play',
    'stop_play',
  ]);
  f.frames.length = 0;
  const playing = f.transport.play(Buffer.alloc(48000), controller.signal, 80);
  await until(() => f.frames.length > 0);
  controller.abort();
  await expect(playing).rejects.toThrow();
  expect(f.calls.filter((call) => call === 'stop_play')).toHaveLength(2);
  expect(Buffer.concat(f.frames).length).toBeLessThan(48000);
});

test('wake replies require takeover, track reconnects and release before disconnect or unload', async () => {
  const { transport, speaker, wake, settings } = await fixture();
  const selected = { ...settings, customWake: true, targetSession: 'voice' };
  await transport.configure(selected);
  const first = await speaker();
  expect(wake.mounted).toBe(false);
  const active = { ...selected, takeover: true };
  await transport.updateWake(active);
  expect(wake.mounted).toBe(true);
  await transport.updateWake(active);
  expect(wake.flips).toBe(1);
  await transport.updateWake({ ...active, customWake: false });
  expect(wake.mounted).toBe(false);
  await transport.updateWake(active);
  await transport.updateWake(selected);
  expect(wake.mounted).toBe(false);
  await transport.updateWake(active);
  first.terminate();
  await until(() => !transport.status.ready);
  wake.mounted = false;
  await speaker();
  await until(() => wake.mounted && transport.status.wakeState === 'active');
  await transport.stop();
  expect(wake.mounted).toBe(false);
});

test('missing wake pack never disables voice input and can be retried', async () => {
  const { transport, speaker, wake, settings } = await fixture();
  const policy = {
    ...settings,
    takeover: true,
    customWake: true,
    targetSession: 'voice',
  };
  wake.installed = false;
  await speaker();
  await transport.updateWake(policy);
  expect(transport.status.wakeState).toBe('error');
  expect(transport.status.ready).toBe(true);
  expect(wake.mounted).toBe(false);
  wake.installed = true;
  await transport.updateWake(policy);
  expect(transport.status.wakeState).toBe('active');
});

// Run the actual RPC scripts against a file-backed mixer. No device or model.
async function mixerFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'lx06-mixer-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const put = (value: string) => writeFile(join(dir, 'level'), value);
  const level = () => readFileSync(join(dir, 'level'), 'utf8').trim();
  await put('24');
  await writeFile(join(dir, 'tts_play.sh'), 'miplayer -f "$1"\n');
  await writeFile(
    join(dir, 'miplayer'),
    '#!/bin/sh\ncat "$HOME/level" >"$HOME/heard"\nexit 1\n',
    { mode: 0o700 },
  );
  const run = (command: string) => {
    const mocks = `
flock() { :; }
sleep() { /bin/sleep 0.08; }
mphelper() {
  case "$1" in
    volume_get) cat "$HOME/level" ;;
    volume_set) [ "$3" = 0 ] && echo "$2" >"$HOME/level" ;;
    *) exit 2 ;;
  esac
}
`;
    const result = spawnSync(
      '/bin/sh',
      [
        '-c',
        mocks +
          command
            .replace('/tmp/dsh-voice-volume', '"$HOME/state"')
            .replace('/usr/sbin/tts_play.sh', './tts_play.sh'),
      ],
      {
        cwd: dir,
        env: { PATH: dir + ':/usr/bin:/bin', HOME: dir },
        encoding: 'utf8',
      },
    );
    return { exit_code: result.status ?? -1, stdout: result.stdout };
  };
  const f = await fixture(run);
  const socket = await f.speaker();
  return { ...f, dir, socket, level, put };
}

test('fixed playback restores the actual level and keeps panel and hardware changes', async () => {
  const f = await mixerFixture();
  const { transport } = f;
  const signal = new AbortController().signal;
  await transport.play(Buffer.alloc(1920), signal, 80);
  expect(f.level()).toBe('24');
  expect(await transport.setVolume(0)).toBe(0);
  const controller = new AbortController();
  const clip = transport.play(Buffer.alloc(48000), controller.signal, 80);
  await until(() => f.level() === '80');
  expect(await transport.readVolume()).toBe(0);
  expect(await transport.setVolume(31)).toBe(31);
  expect(f.level()).toBe('80');
  controller.abort();
  await rejects(clip);
  expect(f.level()).toBe('31');
  const next = transport.play(Buffer.alloc(9600), signal, 96);
  await until(() => f.level() === '96');
  await f.put('18');
  await next;
  expect(f.level()).toBe('18');
  await rejects(transport.say('call', signal, 95));
  expect(readFileSync(join(f.dir, 'heard'), 'utf8').trim()).toBe('95');
  expect(f.level()).toBe('18');
});

test('unreadable volume prevents playback and a lost connection restores volume on the speaker', async () => {
  const f = await mixerFixture();
  const play = () =>
    f.transport.play(Buffer.alloc(24000), new AbortController().signal, 90);
  await f.put('unknown');
  expect(await f.transport.readVolume()).toBeNull();
  await rejects(play());
  expect(f.frames).toEqual([]);
  expect(f.level()).toBe('unknown');
  await f.put('16');
  const clip = play();
  await until(() => f.frames.length > 0);
  expect(f.level()).toBe('90');
  f.socket.terminate();
  await rejects(clip);
  await until(() => f.level() === '16');
});
