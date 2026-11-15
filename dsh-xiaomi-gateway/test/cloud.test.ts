import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { MiHome, encryptedForm, fetchCode, gatewayDid, type AuthData } from '../src/cloud.js';
import { Auth } from '../src/auth.js';
import { Store, writePrivate } from '../src/store.js';

test('RC4-drop1024 request encoding matches a fixed offline protocol vector', () => {
  const form = encryptedForm('/home/rpc/123', { method: 'miIO.get_central_link_passcode', params: [] }, 'MDEyMzQ1Njc4OWFiY2RlZg==', 'AAECAwQFBgcBAgME');
  expect(form.get('data')).toBe('cG5qb19fO69gSxhXYzbg73MM6EDGWTj2IoxrvbwYEnZhKPmxGbO5qJzDgAru4DeDdBAMLYtrCg==');
  expect(form.get('rc4_hash__')).toBe('aA4/TWcFE707CWpuYBbbjScsq3SOcTTMZKIz3w==');
  expect(form.get('signature')).toBe('UjGd9WkUSF6eQfD5NGGCEiUNl7s=');
});

test('gateway lookup uses model and IP, rejects ambiguity and exposes only the fixed RPC', async () => {
  const devices = [{ did: '1', model: 'xiaomi.gateway.hub1', localip: '192.168.1.12' }, { did: '2', model: 'xiaomi.gateway.hub1', localip: '192.168.1.13' }, { did: '3', model: 'other', localip: '192.168.1.12' }];
  expect(gatewayDid(devices, 'http://192.168.1.12/')).toBe('1'); expect(() => gatewayDid(devices, 'http://192.168.1.99/')).toThrow();
  const calls: unknown[][] = [];
  class Mock extends MiHome { async call(...args: Parameters<MiHome['call']>) { calls.push(args); return [{ passcode: '001234' }]; } }
  const client = new Mock(); const signal = new AbortController().signal;
  expect(await fetchCode(client, '123', signal)).toBe('001234'); expect(calls[0]).toEqual(['/home/rpc/123', { method: 'miIO.get_central_link_passcode', params: [] }, signal, true]);
  await expect(fetchCode(client, '../other', signal)).rejects.toThrow(); expect(calls.length).toBe(1);
});

test('native QR login persists compatible credentials privately and failed account replacement preserves the old account', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'native-mihome-'));
  const requests: string[] = [];
  const transport = (async (input: URL | RequestInfo) => {
    const url = String(input); requests.push(url);
    if (url.includes('/pass/serviceLogin')) return Response.json({ code: 1, location: 'https://account.xiaomi.com/pass/login?_sign=fixture' });
    if (url.includes('/longPolling/loginUrl')) return Response.json({ code: 0, loginUrl: 'https://account.xiaomi.com/qr/fixture', lp: 'https://account.xiaomi.com/poll/fixture' });
    if (url.includes('/poll/')) return Response.json({ code: 0, psecurity: 'fixture', nonce: 'fixture', ssecurity: 'MDEyMzQ1Njc4OWFiY2RlZg==', passToken: 'fixture-pass', userId: '123', cUserId: 'fixture-user', location: 'https://sts.api.io.mi.com/complete' });
    if (url.includes('/complete')) return new Response('ok', { headers: { 'Set-Cookie': 'serviceToken=fixture-service; Path=/; Secure' } });
    throw new Error('Unexpected mock endpoint');
  }) as unknown as typeof fetch;
  let fail = false;
  const auth = new Auth(new Store(folder), data => fail ? new MiHome(data, (async () => { throw new Error('secret-remote-detail'); }) as unknown as typeof fetch) : new MiHome(data, transport));
  try {
    await auth.start();
    for (let n = 0; n < 100 && (await auth.status()).state !== 'ready'; n++) await new Promise(resolve => setTimeout(resolve, 2));
    expect((await auth.status()).authorized).toBe(true);
    const original = await readFile(join(folder, 'mihome-auth.json'), 'utf8');
    expect(JSON.parse(original).serviceToken).toBe('fixture-service'); expect(requests.length).toBe(4);
    fail = true; await auth.start();
    for (let n = 0; n < 100 && (await auth.status()).state !== 'error'; n++) await new Promise(resolve => setTimeout(resolve, 2));
    expect((await auth.status()).authorized).toBe(true); expect(await readFile(join(folder, 'mihome-auth.json'), 'utf8')).toBe(original);
    expect(JSON.stringify(await auth.status())).not.toContain('secret-remote-detail');
  } finally { await auth.close(); await rm(folder, { recursive: true, force: true }); }
});

test('legacy Python setting migrates without losing account files or gateway selection', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mihome-migrate-'));
  try {
    await writePrivate(join(folder, 'settings.json'), { gatewayUrl: 'http://192.168.1.12/', gatewayDid: '123', python: '/old/python', autoLogin: true });
    await writePrivate(join(folder, 'mihome-auth.json'), { serviceToken: 'fixture' });
    expect(await new Store(folder).settings()).toEqual({ gatewayUrl: 'http://192.168.1.12/', gatewayDid: '123', autoLogin: true });
    expect(await readFile(join(folder, 'settings.json'), 'utf8')).not.toContain('python');
    expect(JSON.parse(await readFile(join(folder, 'mihome-auth.json'), 'utf8')).serviceToken).toBe('fixture');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('login continuation cannot redirect account credentials to an unrelated host', async () => {
  let calls = 0;
  const client = new MiHome({}, (async () => { calls++; return Response.json({ code: 1, location: 'https://evil.test/collect' }); }) as unknown as typeof fetch);
  await expect(client.begin(new AbortController().signal)).rejects.toThrow(); expect(calls).toBe(1);
});
