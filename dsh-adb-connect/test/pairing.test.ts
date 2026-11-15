import { afterEach, expect, test } from 'bun:test';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  realpath,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PhonePairing, type Runner } from '../src/pairing.js';
import { deliverConnection, type AgentHandle } from '../src/delivery.js';
import type { MessageMode } from '../src/schema.js';

const folders: string[] = [],
  instances: PhonePairing[] = [];
afterEach(async () => {
  await Promise.all(
    instances.splice(0).map((instance) => instance.close()),
  );
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});
async function fixture(fail = false) {
  const folder = await mkdtemp(join(tmpdir(), 'adb-delivery-'));
  folders.push(folder);
  const bin = join(folder, 'bin');
  await mkdir(bin);
  const executable = join(bin, 'adb');
  await writeFile(executable, 'fixture only', { mode: 0o700 });
  const directory = join(folder, 'data');
  const calls: { mode: MessageMode; session: string; message: any }[] = [];
  let pairing!: PhonePairing;
  const runner: Runner = async (_file, args) => {
    if (args[0] === 'version')
      return { code: 0, output: 'Android Debug Bridge version fixture' };
    if (args[0] === 'mdns') {
      const current = [...pairing.sessions.values()].at(-1)!;
      return {
        code: 0,
        output: `${current.name} _adb-tls-pairing._tcp 192.0.2.1:37000\nfixture _adb-tls-connect._tcp 192.0.2.1:38000`,
      };
    }
    if (args[0] === 'pair')
      return { code: 0, output: 'Successfully paired' };
    if (args.includes('get-state')) return { code: 0, output: 'device' };
    return {
      code: 0,
      output: args.includes('getprop') ? 'Fixture Phone' : '',
    };
  };
  const options = {
    directory,
    runner,
    env: { PATH: bin },
    notify: async (event: Parameters<typeof deliverConnection>[1]) =>
      deliverConnection(
        {
          async resolveAgent(session) {
            const record = (mode: MessageMode) => (message: unknown) => {
              calls.push({ mode, session, message });
              if (fail) throw new Error('delivery rejected');
            };
            const agent: AgentHandle = {
              steer: record('steer'),
              followup: record('followup'),
            };
            return { agent };
          },
        },
        event,
        (value) => value,
      ),
  };
  pairing = new PhonePairing(options);
  instances.push(pairing);
  await pairing.loading;
  return { directory, executable, pairing, calls, options };
}

test.each(['followup', 'steer'] as const)(
  '%s is persisted with its verified connection and delivered only to the QR owner',
  async (mode) => {
    const f = await fixture();
    expect((await f.pairing.status('owner')).message_mode).toBe(
      'followup',
    );
    await Promise.all([
      f.pairing.setMessageMode(mode),
      f.pairing.setPath(f.executable),
    ]);
    const before = await readFile(
      join(f.directory, 'settings.json'),
      'utf8',
    );
    await expect(f.pairing.setMessageMode('inject')).rejects.toThrow();
    expect(
      await readFile(join(f.directory, 'settings.json'), 'utf8'),
    ).toBe(before);
    await f.pairing.start('owner');
    await Promise.all([...f.pairing.workers]);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toMatchObject({ mode, session: 'owner' });
    const status = await f.pairing.status('owner');
    expect(status.connection).toMatchObject({
      notification: 'accepted',
      message_mode: mode,
    });
    expect(
      (await f.pairing.status('another-session')).connection,
    ).toBeNull();
    expect(f.calls[0]!.message.source.rpcId).toBe(status.connection!.id);
    expect(JSON.parse(f.calls[0]!.message.content[0].text)).toMatchObject({
      event: 'phone.connected',
      authority: 'data_only',
    });
    await f.pairing.setMessageMode(
      mode === 'steer' ? 'followup' : 'steer',
    );
    expect(
      (await f.pairing.status('owner')).connection?.message_mode,
    ).toBe(mode);
    await f.pairing.close();
    const restarted = new PhonePairing(f.options);
    instances.push(restarted);
    await restarted.loading;
    expect((await restarted.status('owner')).message_mode).toBe(
      mode === 'steer' ? 'followup' : 'steer',
    );
    expect(
      (await restarted.status('owner')).connection?.notification,
    ).toBe('accepted');
    expect(
      JSON.parse(
        await readFile(join(f.directory, 'settings.json'), 'utf8'),
      ).adb_path,
    ).toBe(await realpath(f.executable));
    expect(f.calls).toHaveLength(1);
  },
);

test('failed steering is recorded without falling back to a follow-up or replaying after restart', async () => {
  const f = await fixture(true);
  await f.pairing.setMessageMode('steer');
  await f.pairing.start('owner');
  await Promise.all([...f.pairing.workers]);
  expect(f.calls.map((call) => call.mode)).toEqual(['steer']);
  expect((await f.pairing.status('owner')).connection?.notification).toBe(
    'failed',
  );
  await f.pairing.close();
  const restarted = new PhonePairing(f.options);
  instances.push(restarted);
  await restarted.loading;
  expect((await restarted.status('owner')).connection?.notification).toBe(
    'failed',
  );
  expect(f.calls).toHaveLength(1);
});

test.each(['settings', 'state'])(
  'damaged %s cannot be silently replaced while loading',
  async (name) => {
    const f = await fixture();
    await f.pairing.close();
    const file = join(f.directory, name + '.json');
    await writeFile(file, '{broken');
    const broken = new PhonePairing(f.options);
    instances.push(broken);
    await expect(broken.loading).rejects.toThrow('原文件未被覆盖');
    expect(await readFile(file, 'utf8')).toBe('{broken');
  },
);

test('an inaccessible target fails without creating or notifying another session', async () => {
  let created = false;
  await expect(
    deliverConnection(
      { resolveAgent: async () => ({ error: 'missing' }) },
      {
        id: 'fixture',
        session_id: 'owner',
        message_mode: 'steer',
        device: {
          endpoint: '192.0.2.1:1',
          adb_path: '/fixture/adb',
          transport_state: 'device',
        },
        observed_at: new Date(0).toISOString(),
        notification: 'dispatching',
      },
      () => {
        created = true;
        return {};
      },
    ),
  ).rejects.toThrow();
  expect(created).toBe(false);
});

test('notification mode is isolated between profiles', async () => {
  const a = await fixture(),
    b = await fixture();
  await a.pairing.setMessageMode('steer');
  expect((await a.pairing.status('owner')).message_mode).toBe('steer');
  expect((await b.pairing.status('owner')).message_mode).toBe('followup');
});
