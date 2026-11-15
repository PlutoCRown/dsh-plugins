import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Rc4, encryptQuery, signedNonce } from '../src/crypto.js';
import { Account } from '../src/account.js';
import { Cloud } from '../src/cloud.js';
import { Store } from '../src/store.js';
import { HealthService } from '../src/service.js';
import {
  dayAt,
  heartRate,
  latestSample,
  midnight,
  sleepHistory,
} from '../src/health.js';
import type { Session, Transport } from '../src/types.js';
const folders: string[] = [],
  services: HealthService[] = [];
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});
async function store() {
  const directory = await mkdtemp(join(tmpdir(), 'wearable-health-test-'));
  folders.push(directory);
  return new Store(directory);
}
const session = (token = 'fixture-old-token'): Session => ({
  user_id: 'fixture-user',
  c_user_id: 'fixture-cuser',
  service_token: token,
  ssecurity: 'AAECAwQFBgcICQoLDA0ODw==',
  region: 'cn',
  created_at: '2026-11-01T00:00:00Z',
  extra_cookies: {},
  pass_token: 'fixture-pass',
  device_id: 'fixture-device',
  renewed_at: null,
});
function response(
  url: string,
  data: unknown,
  security = session().ssecurity,
) {
  const value = new URL(url).searchParams.get('_nonce')!;
  return new Response(
    new Rc4(Buffer.from(signedNonce(security, value), 'base64'))
      .apply(Buffer.from(JSON.stringify(data)))
      .toString('base64'),
  );
}
const loginBody =
  '{"code":0,"userId":"fixture-user","cUserId":"fixture-cuser","passToken":"fixture-next-pass","ssecurity":"AAECAwQFBgcICQoLDA0ODw==","nonce":9007199254740993,"location":"https://hlth.io.mi.com/sts"}';
test.each([
  [
    {},
    'JIk=',
    'uj7OPdQ5cto0Yd9yLM0Km196V70rWnzxGSWnbQ==',
    'gZqrYajW49IewkFgVNCLrkdHeww=',
  ],
  [
    { key: 'heart_rate', start_time: 1, end_time: 2 },
    'JNbpDfhqoS9Q8TRB73kM6RC6LmQwlBRTP/x+foM9crV+W+RaET9RAo0FHKJtKHo0',
    'xbc6kZEzkKLoaJ6cbsaNn1xsSD4gjh+5Kzd5Bg==',
    'kXIza1GUipdZ4CCRF2ZrEWeDREc=',
  ],
])(
  'signing matches independent Java ARCFOUR vectors: %j',
  (data, encrypted, hash, signature) => {
    const result = encryptQuery(
      '/app/v1/data/get_fitness_data_by_time',
      data,
      Buffer.from(Array.from({ length: 12 }, (_, i) => i + 16)).toString(
        'base64',
      ),
      session().ssecurity,
    );
    expect(result.data).toBe(encrypted);
    expect(result.rc4_hash__).toBe(hash);
    expect(result.signature).toBe(signature);
  },
);
test('freshness excludes future samples and keeps stale/no-data distinct', () => {
  const now = 1_800_000_000;
  expect(
    latestSample(
      [
        { epoch_s: now - 30, bpm: 70 },
        { epoch_s: now + 3600, bpm: 90 },
      ],
      now,
      'Asia/Shanghai',
    ).sample,
  ).toMatchObject({ bpm: 70, age_seconds: 30, stale: false });
  expect(
    latestSample([{ epoch_s: now - 301, bpm: 72 }], now, 'Asia/Shanghai')
      .sample?.stale,
  ).toBe(true);
  expect(latestSample([], now, 'Asia/Shanghai')).toMatchObject({
    status: 'no_data',
    sample: null,
    realtime: false,
  });
  expect(
    midnight('2026-03-09', 'America/New_York') -
      midnight('2026-03-08', 'America/New_York'),
  ).toBe(23 * 3600);
  expect(
    dayAt(Date.parse('2026-11-08T16:01:00Z') / 1000, 'Asia/Shanghai'),
  ).toBe('2026-11-09');
});
test('sessions are isolated/private; corrupt storage survives a failed read', async () => {
  const a = await store(),
    b = await store();
  await a.saveSession(session());
  expect(await b.session()).toBeNull();
  expect(
    (await stat(join(a.directory, 'session.json'))).mode & 0o777,
  ).toBe(0o600);
  expect((await stat(a.directory)).mode & 0o777).toBe(0o700);
  const corrupt = join(b.directory, 'session.json');
  await writeFile(corrupt, '{broken');
  await expect(b.session()).rejects.toThrow('原文件未被覆盖');
  expect(await readFile(corrupt, 'utf8')).toBe('{broken');
  expect((await a.session())?.service_token).toBe('fixture-old-token');
});
test.each(['body', 'header'])(
  '401 renewal preserves large nonce precision in %s and saves private credentials',
  async (source) => {
    const saved = await store();
    await saved.saveSession(session());
    let calls = 0;
    const transport: Transport = async (url, init) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/pass/serviceLogin')
        return source === 'body'
          ? new Response(loginBody)
          : new Response(
              loginBody.replace(',"nonce":9007199254740993', ''),
              {
                headers: {
                  'Extension-Pragma': '{"nonce":9007199254740993}',
                },
              },
            );
      if (parsed.pathname === '/sts') {
        expect(parsed.searchParams.get('clientSign')).toBe(
          createHash('sha1')
            .update('nonce=9007199254740993&' + session().ssecurity)
            .digest('base64'),
        );
        expect(init.headers).toEqual({});
        expect(init.redirect).toBe('manual');
        return new Response(null, {
          status: 302,
          headers: {
            'Set-Cookie':
              'miothealth_serviceToken=fixture-new-token; Path=/',
          },
        });
      }
      calls++;
      if (calls === 1) return new Response(null, { status: 401 });
      expect((init.headers as Record<string, string>).Cookie).toContain(
        'fixture-new-token',
      );
      return response(url, {
        code: 0,
        result: { data_list: [], has_more: false },
      });
    };
    const service = new HealthService(saved, transport);
    services.push(service);
    const result = await service.query('latest-heart-rate');
    expect(result.status).toBe('no_data');
    expect(calls).toBe(2);
    expect((await saved.session())?.pass_token).toBe('fixture-next-pass');
    expect((await saved.session())?.created_at).toBe(session().created_at);
    expect(JSON.stringify([result, await service.status()])).not.toMatch(
      /fixture-(new-token|next-pass|user|cuser)|ssecurity/,
    );
  },
);
test('only valid read commands proceed, and disposed services cannot start new reads', async () => {
  const saved = await store();
  let requests = 0;
  const service = new HealthService(saved, async () => {
    requests++;
    throw new Error('No network permitted');
  });
  services.push(service);
  for (const [command, days] of [
    [['status'], 3],
    ['unknown', 3],
    ['sleep', 0],
    ['sleep', 1.5],
    ['sleep', 8],
  ]) {
    await expect(service.query(command, days)).rejects.toThrow('仅支持');
  }
  await service.close();
  await expect(service.query('status')).rejects.toThrow('取消');
  expect(requests).toBe(0);
});
test('unchanged refused token is not retried and later reads wait for a new login', async () => {
  const saved = await store();
  await saved.saveSession(session());
  let reads = 0;
  const service = new HealthService(saved, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/pass/serviceLogin')
      return new Response(loginBody);
    if (parsed.pathname === '/sts')
      return new Response(null, {
        status: 302,
        headers: { 'Set-Cookie': 'serviceToken=fixture-old-token' },
      });
    reads++;
    return new Response(null, { status: 401 });
  });
  services.push(service);
  expect((await service.query('latest-heart-rate')).status).toBe(
    'reauth_required',
  );
  expect((await service.query('sleep')).status).toBe('reauth_required');
  expect(reads).toBe(1);
});
test('repeated cursors stop instead of looping; malformed responses are not no-data', async () => {
  let calls = 0;
  const cloud = new Cloud(
    session(),
    async (url) => {
      calls++;
      return response(url, {
        code: 0,
        result: { data_list: [], has_more: true, next_key: 'same' },
      });
    },
    async () => {},
  );
  const paged = await cloud.heartRateRows(
    0,
    1,
    new AbortController().signal,
  );
  expect(calls).toBe(2);
  expect(paged.notes.join()).toContain('游标');
  const saved = await store();
  await saved.saveSession(session());
  const service = new HealthService(
    saved,
    async () => new Response('invalid encrypted body'),
  );
  services.push(service);
  expect((await service.query('latest-heart-rate')).status).toBe(
    'read_failed',
  );
});
test('sleep retains calendar totals and unknown nap stages; deleted timelines cannot overwrite valid stages', async () => {
  const day = Date.parse('2026-11-08T00:00:00Z') / 1000,
    start = day - 7200,
    end = day;
  const cloud = new Cloud(
    session(),
    async (url) => {
      const daily = new URL(url).pathname.includes('aggregated');
      return response(url, {
        code: 0,
        result: {
          data_list: daily
            ? [
                {
                  time: day,
                  value: JSON.stringify({
                    total_duration: 120,
                    avg_hr: 0,
                    segment_details: [
                      {
                        bedtime: start,
                        wake_up_time: end,
                        duration: 120,
                        timezone: 32,
                      },
                    ],
                  }),
                },
              ]
            : [
                {
                  deleted: true,
                  value: JSON.stringify({
                    bedtime: start,
                    wake_up_time: end,
                    items: [
                      { start_time: start, end_time: end, state: 2 },
                    ],
                  }),
                },
                {
                  value: JSON.stringify({
                    bedtime: start,
                    wake_up_time: end,
                    items: [
                      { start_time: start, end_time: end, state: 3 },
                    ],
                  }),
                },
              ],
          has_more: false,
        },
      });
    },
    async () => {},
  );
  const result = await sleepHistory(
    cloud,
    3,
    day + 3600,
    'Asia/Shanghai',
    new AbortController().signal,
  );
  expect(result.current_sleep_state).toBe('unknown');
  expect(result.records[0]).toMatchObject({
    date: '2026-11-08',
    asleep_min: 120,
    deep_min: null,
    avg_hr_bpm: null,
  });
  expect(result.records[0]!.sessions[0]).toMatchObject({
    utc_offset_s: 28800,
    stages: [{ stage: 'light' }],
  });
});
test('cancelling a QR flow prevents a late completion from persisting credentials', async () => {
  let finish!: (response: Response) => void,
    saved = 0;
  const transport: Transport = async (url) => {
    if (url.includes('/longPolling/loginUrl'))
      return Response.json({
        code: 0,
        loginUrl: 'https://account.xiaomi.com/login',
        qr: 'fixture-qr',
        lp: 'https://account.xiaomi.com/poll',
      });
    if (url.includes('/poll'))
      return new Promise((resolve) => {
        finish = resolve;
      });
    throw new Error('Unexpected STS request after cancellation');
  };
  const account = new Account(
    transport,
    new AbortController().signal,
    async () => {
      saved++;
    },
  );
  expect((await account.start('cn')).phase).toBe('pending');
  account.cancel();
  finish(new Response(loginBody));
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(saved).toBe(0);
  expect(account.view().phase).toBe('idle');
});
test('disconnect cancels an in-flight read and leaves no session; unrelated profiles remain connected', async () => {
  const a = await store(),
    b = await store();
  await a.saveSession(session());
  await b.saveSession(session('other-profile-token'));
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const service = new HealthService(
    a,
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        started();
        init.signal!.addEventListener(
          'abort',
          () => reject(new Error('cancelled')),
          {
            once: true,
          },
        );
      }),
  );
  services.push(service);
  const outcome = service.query('latest-heart-rate').then(
    () => null,
    (error) => error as Error,
  );
  await ready;
  await service.disconnect();
  expect((await outcome)?.message).toContain('取消');
  expect(await a.session()).toBeNull();
  expect((await b.session())?.service_token).toBe('other-profile-token');
});

test('cloud input is cleaned once: numeric strings become samples, malformed fields never become zero or overwrite valid data', async () => {
  const now = 1_800_000_000;
  const invalid = [
    true,
    false,
    null,
    '',
    '   ',
    [],
    [72],
    {},
    'invalid',
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
  ];
  const cloud = new Cloud(
    session(),
    async (url) =>
      response(url, {
        code: 0,
        result: {
          data_list: [
            ...invalid.map((bpm) => ({
              time: now,
              value: { time: now, bpm },
            })),
            { time: now, value: JSON.stringify({ time: now, bpm: 0 }) },
            {
              time: String(now),
              value: JSON.stringify({ time: String(now - 30), bpm: '72' }),
            },
          ],
          has_more: 0,
        },
      }),
    async () => {},
  );
  const cleaned = await cloud.heartRateRows(
    now - 100,
    now,
    new AbortController().signal,
  );
  expect(cleaned.rows).toEqual([
    { recorded_at: now, epoch_s: now - 30, bpm: 72 },
  ]);
  const result = await heartRate(
    cloud,
    now,
    'Asia/Shanghai',
    new AbortController().signal,
  );
  expect(result.sample).toMatchObject({
    bpm: 72,
    epoch_s: now - 30,
    stale: false,
  });
  expect(result.notes.length).toBeGreaterThan(0);
});
