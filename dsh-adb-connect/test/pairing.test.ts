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
import { z } from 'zod';
import { PhonePairing, onlineDevices, type Runner } from '../src/pairing.js';
import { deliverConnection, type AgentHandle } from '../src/delivery.js';
import { messageModeSchema, type DeviceMessage } from '../src/schema.js';

const folders: string[] = [],
  instances: PhonePairing[] = [];
afterEach(async () => {
  await Promise.all(instances.splice(0).map((instance) => instance.close()));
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
  const calls: {
    mode: DeviceMessage['message_mode'];
    session: string;
    message: unknown;
  }[] = [];
  const device = {
    pairingVisible: true,
    state: 'device',
    listing: 'serial-1  device model:Fixture_Phone transport_id:1',
  };
  let pairing!: PhonePairing;
  const runner: Runner = async (_file, args) => {
    if (args[0] === 'version')
      return { code: 0, output: 'Android Debug Bridge version fixture' };
    if (args[0] === 'devices') return { code: 0, output: device.listing };
    if (args[0] === 'mdns') {
      if (!device.pairingVisible) return { code: 0, output: '' };
      const current = [...pairing.sessions.values()].at(-1)!;
      return {
        code: 0,
        output: `${current.name} _adb-tls-pairing._tcp 192.0.2.1:37000\nfixture _adb-tls-connect._tcp 192.0.2.1:38000`,
      };
    }
    if (args[0] === 'pair') return { code: 0, output: 'Successfully paired' };
    if (args.includes('get-state')) return { code: 0, output: device.state };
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
            const record =
              (mode: DeviceMessage['message_mode']) => (message: unknown) => {
                calls.push({ mode, session, message });
                if (fail) throw new Error('delivery rejected');
              };
            const agent: AgentHandle = {
              inject: record('inject'),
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
  return { directory, executable, pairing, calls, options, device };
}

test.each(['inject', 'followup', 'steer'] as const)(
  '%s is persisted with its verified connection and delivered only to the QR owner',
  async (mode) => {
    const f = await fixture();
    expect((await f.pairing.status('owner')).message_mode).toBe('followup');
    await Promise.all([
      f.pairing.setMessageMode(mode),
      f.pairing.setPath(f.executable),
    ]);
    const before = await readFile(join(f.directory, 'settings.json'), 'utf8');
    expect(messageModeSchema.safeParse('invalid').success).toBe(false);
    expect(await readFile(join(f.directory, 'settings.json'), 'utf8')).toBe(
      before,
    );
    await f.pairing.start('owner');
    await Promise.all([...f.pairing.workers]);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toMatchObject({ mode, session: 'owner' });
    const status = await f.pairing.status('owner');
    expect(status.connection).toMatchObject({
      notification: 'accepted',
      message_mode: mode,
    });
    expect((await f.pairing.status('another-session')).connection).toBeNull();
    const delivered = z
      .object({
        source: z.object({ rpcId: z.string() }),
        content: z.tuple([
          z.object({ type: z.literal('text'), text: z.string() }),
        ]),
      })
      .parse(f.calls[0]!.message);
    expect(delivered.source.rpcId).toBe(status.connection!.id);
    const payload = z
      .object({ authority: z.string(), note: z.string() })
      .parse(JSON.parse(delivered.content[0].text));
    expect(payload.authority).toBe('data_only');
    expect(payload.note).toContain('通过当前会话的 ADB 二维码连接了手机');
    if (mode === 'inject')
      expect(payload.note).not.toContain('请简短确认连接情况');
    else expect(payload.note).toContain('请简短确认连接情况');
    const nextMode = mode === 'steer' ? 'followup' : 'steer';
    await f.pairing.setMessageMode(nextMode);
    expect((await f.pairing.status('owner')).connection?.message_mode).toBe(
      mode,
    );
    await f.pairing.close();
    const restarted = new PhonePairing(f.options);
    instances.push(restarted);
    await restarted.loading;
    expect((await restarted.status('owner')).message_mode).toBe(nextMode);
    expect((await restarted.status('owner')).connection?.notification).toBe(
      'accepted',
    );
    expect(
      JSON.parse(await readFile(join(f.directory, 'settings.json'), 'utf8'))
        .adb_path,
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

test('only online devices are listed, including USB, wireless and emulator transports', () => {
  expect(
    onlineDevices(
      [
        '* daemon started successfully',
        'List of devices attached',
        'ABC123\tdevice product:p model:Pixel_8 device:p transport_id:1',
        '192.168.1.10:34567  device',
        'emulator-5554 device',
        'ABC123 device model:Pixel_8',
        'bad offline',
        'no unauthorized',
        'invalid deviceX',
        'missing',
        'recovery recovery',
        '',
      ].join('\r\n'),
    ),
  ).toEqual([
    { endpoint: 'ABC123', model: 'Pixel 8' },
    { endpoint: '192.168.1.10:34567' },
    { endpoint: 'emulator-5554' },
  ]);
});

test('silent pairing persists and explicit sharing injects only into the requesting session', async () => {
  const f = await fixture();
  await f.pairing.setMessageMode('none');
  await f.pairing.start('owner');
  await Promise.all([...f.pairing.workers]);
  expect(f.calls).toHaveLength(0);
  expect(await f.pairing.status('owner')).toMatchObject({
    session: { state: 'connected' },
    connection: { notification: 'skipped', message_mode: 'none' },
  });
  await f.pairing.close();
  const restarted = new PhonePairing(f.options);
  instances.push(restarted);
  expect((await restarted.status('owner')).message_mode).toBe('none');
  expect(await restarted.devices()).toEqual([
    { endpoint: 'serial-1', model: 'Fixture Phone' },
  ]);
  await restarted.injectDevice('another', 'serial-1');
  expect(f.calls).toHaveLength(1);
  expect(f.calls[0]).toMatchObject({
    mode: 'inject',
    session: 'another',
    message: {
      content: [
        {
          text: expect.stringMatching(
            /"endpoint":"serial-1".*分享了已连接的 ADB 设备/,
          ),
        },
      ],
    },
  });
  expect((await restarted.status('another')).connection).toBeNull();
  expect((await restarted.status('owner')).connection?.notification).toBe(
    'skipped',
  );
});
test('manual injection rejects unknown and disconnected devices without sending', async () => {
  const f = await fixture();
  await expect(f.pairing.injectDevice('owner', 'unknown')).rejects.toThrow();
  f.device.state = 'offline';
  await expect(f.pairing.injectDevice('owner', 'serial-1')).rejects.toThrow();
  expect(f.calls).toHaveLength(0);
});

test('regenerating after a connection creates a fresh QR and preserves the receipt', async () => {
  const f = await fixture();
  await f.pairing.start('owner');
  await Promise.all([...f.pairing.workers]);
  const first = await f.pairing.status('owner');
  expect(first.session?.state).toBe('connected');

  f.device.pairingVisible = false;
  const next = await f.pairing.start('owner', first.session!.id);
  expect(next.session?.state).toBe('waiting');
  expect(next.session?.id).not.toBe(first.session!.id);
  expect(await f.pairing.qr('owner', next.session!.id)).toContain('<svg');
  await expect(f.pairing.qr('owner', first.session!.id)).rejects.toThrow();
  expect(next.connection).toEqual(first.connection);
  expect(f.calls).toHaveLength(1);
});

test('expired QR can be replaced and only its owner can change the path during a wait', async () => {
  const f = await fixture();
  let now = Date.now();
  const phone = new PhonePairing({
    ...f.options,
    clock: () => now,
    runner: (file, args, extra) =>
      args[0] === 'mdns'
        ? Promise.resolve({ code: 0, output: '' })
        : f.options.runner(file, args, extra),
  });
  instances.push(phone);
  const first = (await phone.start('one')).session!;
  now += 120000;
  expect((await phone.status('one')).session?.state).toBe('expired');
  const second = (await phone.start('one', first.id)).session!;
  expect(second.id).not.toBe(first.id);
  await expect(phone.qr('one', first.id)).rejects.toThrow();
  await expect(
    phone.setPath(f.executable, 'other', second.id),
  ).rejects.toThrow();
  await expect(
    phone.setPath(f.executable, 'one', first.id),
  ).rejects.toThrow();
  await expect(phone.setPath('/invalid', 'one', second.id)).rejects.toThrow();
  expect(await phone.qr('one', second.id)).toContain('<svg');
  await phone.setPath(f.executable, 'one', second.id);
  expect((await phone.status('one')).session?.state).toBe('cancelled');
});
