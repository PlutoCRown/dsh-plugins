import { test, expect } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lanAddresses, serviceName } from '../src/helper.js';
import { mdnsServices, PhonePairing } from '../src/pairing.js';
import { pairingStatusSchema } from '../src/schema.js';

// Use a direct socket even on hosts configured with a system HTTP proxy.
function localRequest(url: string, data?: object) {
  return new Promise<{ status?: number; mime?: string; body: string }>(
    (resolve, reject) => {
      const req = request(
        url,
        {
          agent: false,
          method: data ? 'POST' : 'GET',
          headers: data ? { 'Content-Type': 'application/json' } : {},
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              mime: res.headers['content-type'],
              body,
            }),
          );
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify(data));
    },
  );
}

test('the Android callback hint fits an SSID and uses network byte order', () => {
  expect(serviceName('192.168.1.2', 50000)).toMatch(
    /^studio-c0a80102c350[0-9a-f]{12}$/,
  );
  expect(
    mdnsServices(
      [
        'studio-x. _adb-tls-pairing._tcp. 10.10.0.1:31822',
        'abc _adb-tls-connect._tcp [fd00::2]:32822',
        'abc _adb-tls-connect._tcp 224.0.0.2:1234',
        'abc _adb-tls-connect._tcp 10.0.0.1:99999',
        'wrong type 10.0.0.1:3333',
      ].join('\n'),
    ).map((item) => item.ip),
  ).toEqual(['10.10.0.1', 'fd00::2']);
});

test.skipIf(!lanAddresses().length)(
  'LAN download is scoped and a phone report works through failed mDNS',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'adb-companion-'));
    const bin = join(root, 'bin');
    await mkdir(bin);
    const apk = pathToFileURL(join(root, 'fixture.apk'));
    await writeFile(apk, 'fixture APK');
    await writeFile(join(bin, 'adb'), 'fixture', { mode: 0o700 });
    const calls: string[][] = [];
    const events: string[] = [];
    const phone = new PhonePairing({
      directory: root,
      apk,
      env: { PATH: bin },
      runner: async (_file, args, options) => {
        calls.push([...args]);
        if (args[0] === 'mdns') return { code: 1, output: '' };
        if (args[0] === 'version')
          return { code: 0, output: 'Android Debug Bridge version test' };
        if (args[0] === 'pair') {
          expect(options?.input?.trim().length).toBe(32);
          return { code: 0, output: 'Successfully paired' };
        }
        return {
          code: 0,
          output: args.includes('get-state') ? 'device' : '',
        };
      },
      notify: async (event) => {
        events.push(event.session_id);
      },
    });
    try {
      const initial = await phone.start('one');
      const firstCode = initial.session;
      if (!firstCode) throw new Error('Missing QR');
      const svg = await phone.qr('one', firstCode.id);
      const callback = phone.sessions.get(firstCode.id)?.callback;
      if (!callback) throw new Error('Missing callback');
      const probe =
        'http://' + callback.address + ':' + callback.port + '/ports';
      expect(initial.helper).toBeUndefined();
      await expect(localRequest(probe)).rejects.toThrow();
      await expect(
        phone.openHelper('one', randomUUID(), undefined, false, 'stale'),
      ).rejects.toThrow();
      const occupied = createServer();
      await new Promise<void>((resolve, reject) => {
        occupied.once('error', reject);
        occupied.listen(callback.port, callback.address, resolve);
      });
      try {
        await expect(phone.openHelper('one', randomUUID())).rejects.toThrow(
          '端口已被占用',
        );
        expect(await phone.qr('one', firstCode.id)).toBe(svg);
        expect((await phone.status('one')).helper).toBeUndefined();
      } finally {
        await new Promise<void>((resolve) => occupied.close(() => resolve()));
      }
      const assisted = await phone.openHelper(
        'one',
        randomUUID(),
        undefined,
        false,
        firstCode.id,
      );
      expect(assisted.session?.id).toBe(firstCode.id);
      expect(assisted.session?.expires_at).toBe(firstCode.expires_at);
      expect(await phone.qr('one', firstCode.id)).toBe(svg);
      expect(
        assisted.helper?.url.startsWith(new URL(probe).origin + '/'),
      ).toBe(true);
      expect((await localRequest(probe)).status).toBe(404);
      const normal = await phone.closeHelper('one', assisted.helper!.id);
      expect(normal.helper).toBeUndefined();
      expect(normal.session?.id).toBe(firstCode.id);
      expect(normal.session?.expires_at).toBe(firstCode.expires_at);
      expect(await phone.qr('one', firstCode.id)).toBe(svg);
      await expect(localRequest(probe)).rejects.toThrow();
      const status = pairingStatusSchema.parse(
        await phone.openHelper('one', randomUUID()),
      );
      expect(status.session?.name).toBe(firstCode.name);
      expect(status.session?.id).toBe(firstCode.id);
      expect(await phone.qr('one', firstCode.id)).toBe(svg);
      expect(phone.workers.size).toBe(1);
      const { helper, session } = status;
      if (!helper || !session) throw new Error('Missing assisted session');
      const origin = new URL(helper.url).origin;
      expect((await phone.status('two')).helper).toBeUndefined();
      await expect(phone.openHelper('two', randomUUID())).rejects.toThrow();
      await phone.closeHelper('two', helper.id);
      expect((await localRequest(origin + '/adb-connect.apk')).status).toBe(
        404,
      );
      const res = await localRequest(helper.url);
      expect(res.mime).toBe('application/vnd.android.package-archive');
      expect(res.body).toBe('fixture APK');
      const report = (data: object) =>
        localRequest(origin + '/ports', data).then((r) => r.status);
      const payload = { name: session.name, pair: 37010, connect: 37333 };
      expect(await report({ ...payload, ip: '127.0.0.1' })).toBe(400);
      expect(await report({ ...payload, pair: -1 })).toBe(400);
      expect(await report({ ...payload, pair: payload.connect })).toBe(400);
      await phone.cancel('one', session.id);
      const fresh = await phone.start('one');
      expect(await report(payload)).toBe(409);
      const current = { ...payload, name: fresh.session?.name };
      expect(await report(current)).toBe(204);
      expect(await report(current)).toBe(409);
      await Promise.all([...phone.workers]);
      expect(
        calls.filter((call) => ['pair', 'connect'].includes(call[0])),
      ).toEqual([
        ['pair', helper.address + ':37010'],
        ['connect', helper.address + ':37333'],
      ]);
      expect(events).toEqual(['one']);
      await phone.closeHelper('one', helper.id);
      expect((await phone.status('one')).helper).toBeUndefined();
      await expect(localRequest(helper.url)).rejects.toThrow();
      const download = await phone.openHelper(
        'one',
        randomUUID(),
        undefined,
        true,
      );
      expect(download.helper).toBeDefined();
      expect(download.session?.state).not.toBe('waiting');
      const first = await phone.start('one');
      expect(first.session?.state).toBe('waiting');
      const next = await phone.start('one', first.session?.id);
      expect(next.session?.id).not.toBe(first.session?.id);
      expect(next.helper?.id).toBe(download.helper?.id);
      await expect(phone.qr('one', first.session!.id)).rejects.toThrow();
      if (!next.session || !next.helper) throw new Error('No new helper');
      const previousId = next.session.id;
      await phone.closeHelper('one', helper.id);
      expect((await phone.status('one')).session?.state).toBe('waiting');
      await phone.closeHelper('one', next.helper.id);
      expect((await phone.status('one')).session?.state).toBe('waiting');
      expect(await phone.qr('one', previousId)).toContain('<svg');
      await expect(localRequest(next.helper.url)).rejects.toThrow();
      const reopened = await phone.openHelper('one', randomUUID());
      expect(reopened.session?.id).toBe(previousId);
      await phone.close();
      await expect(localRequest(reopened.helper!.url)).rejects.toThrow();
    } finally {
      await phone.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
