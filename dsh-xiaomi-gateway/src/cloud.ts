import { createHash, randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

export type AuthData = Record<string, string | number>;
type Json = Record<string, any>;
const ACCOUNT = 'https://account.xiaomi.com';
const API = 'https://api.mijia.tech/app';
const safeError = () =>
  new Error(
    '米家请求未完成，请重新扫码授权；如需额外验证，请在米家 App 中完成。',
  );
function trusted(raw: string): URL {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !['xiaomi.com', 'mi.com', 'mijia.tech'].some(
      (domain) =>
        url.hostname === domain || url.hostname.endsWith('.' + domain),
    )
  )
    throw safeError();
  return url;
}
function json(text: string): Json {
  try {
    const value = JSON.parse(text.replace(/^&&&START&&&/, ''));
    if (!value || typeof value !== 'object' || (value.code && value.code !== 0))
      throw safeError();
    return value;
  } catch {
    throw safeError();
  }
}
const hash = (kind: string, value: string | Buffer) =>
  createHash(kind).update(value).digest('base64');
export function rc4(key: Buffer, input: Buffer): Buffer {
  if (!key.length) throw safeError();
  const state = Uint8Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
  }
  let i = 0;
  j = 0;
  const result = Buffer.alloc(input.length);
  for (let n = 0; n < input.length + 1024; n++) {
    i = (i + 1) & 255;
    j = (j + state[i]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
    const byte = state[(state[i] + state[j]) & 255];
    if (n >= 1024) result[n - 1024] = input[n - 1024] ^ byte;
  }
  return result;
}
export function encryptedForm(
  path: string,
  data: unknown,
  secret: string,
  nonce: string,
): URLSearchParams {
  const signed = hash(
    'sha256',
    Buffer.concat([
      Buffer.from(secret, 'base64'),
      Buffer.from(nonce, 'base64'),
    ]),
  );
  const signature = (params: Record<string, string>) =>
    hash(
      'sha1',
      [
        'POST',
        path,
        ...Object.entries(params).map(([key, value]) => `${key}=${value}`),
        signed,
      ].join('&'),
    );
  const params: Record<string, string> = { data: JSON.stringify(data) };
  params.rc4_hash__ = signature(params);
  for (const key of Object.keys(params))
    params[key] = rc4(
      Buffer.from(signed, 'base64'),
      Buffer.from(params[key]),
    ).toString('base64');
  return new URLSearchParams({
    ...params,
    signature: signature(params),
    ssecurity: secret,
    _nonce: nonce,
  });
}
export function decryptResponse(
  text: string,
  secret: string,
  nonce: string,
): Json {
  try {
    return json(text);
  } catch {
    /* Encrypted cloud responses are RC4, optionally gzip compressed. */
  }
  try {
    const key = createHash('sha256')
      .update(Buffer.from(secret, 'base64'))
      .update(Buffer.from(nonce, 'base64'))
      .digest();
    let bytes = rc4(key, Buffer.from(text, 'base64'));
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
    return json(bytes.toString('utf8'));
  } catch {
    throw safeError();
  }
}
export class MiHome {
  private cookies: {
    name: string;
    value: string;
    domain: string;
    path: string;
    secure: boolean;
  }[] = [];
  constructor(
    readonly auth: AuthData = {},
    private transport: typeof fetch = fetch,
  ) {
    auth.pass_o ||= randomBytes(8).toString('hex');
    auth.deviceId ||= randomBytes(12).toString('base64url').slice(0, 16);
    if (!auth.ua) {
      const a = randomBytes(20).toString('hex').toUpperCase(),
        b = randomBytes(16).toString('hex').toUpperCase(),
        c = randomBytes(16).toString('hex').toUpperCase(),
        d = randomBytes(20).toString('hex').toUpperCase();
      auth.ua = `Android-15-11.0.701-Xiaomi-23046RP50C-OS2.0.212.0.VMYCNXM-${a}-CN-${c}-${b}-SmartHome-MI_APP_STORE-${a}|${d}|${auth.pass_o}-64`;
    }
  }
  private async request(
    raw: string,
    init: RequestInit,
    signal: AbortSignal,
    account = false,
  ): Promise<Response> {
    let url = trusted(raw);
    for (let redirects = 0; redirects < 8; redirects++) {
      const cookie = this.cookies
        .filter(
          (row) =>
            (url.hostname === row.domain ||
              url.hostname.endsWith('.' + row.domain)) &&
            url.pathname.startsWith(row.path),
        )
        .map((row) => `${row.name}=${row.value}`)
        .join('; ');
      const response = await this.transport(url, {
        ...init,
        headers: {
          'User-Agent': String(this.auth.ua),
          ...(account
            ? {
                Cookie: `deviceId=${this.auth.deviceId};pass_o=${this.auth.pass_o};passToken=${this.auth.passToken ?? ''};userId=${this.auth.userId ?? ''};cUserId=${this.auth.cUserId ?? ''};uLocale=zh_CN`,
              }
            : cookie
              ? { Cookie: cookie }
              : {}),
          ...init.headers,
        },
        redirect: 'manual',
        signal,
      });
      for (const entry of response.headers.getSetCookie()) {
        const [pair, ...attrs] = entry.split(';');
        const at = pair.indexOf('=');
        if (at < 1) continue;
        const row = {
          name: pair.slice(0, at).trim(),
          value: pair.slice(at + 1),
          domain: url.hostname,
          path: '/',
          secure: false,
        };
        for (const attr of attrs) {
          const [key, ...rest] = attr.trim().split('=');
          if (key.toLowerCase() === 'domain')
            row.domain = rest.join('=').replace(/^\./, '').toLowerCase();
          if (key.toLowerCase() === 'path') row.path = rest.join('=');
        }
        if (!(
          url.hostname === row.domain || url.hostname.endsWith('.' + row.domain)
        ))
          continue;
        this.cookies = this.cookies.filter(
          (old) =>
            !(
              old.name === row.name &&
              old.domain === row.domain &&
              old.path === row.path
            ),
        );
        this.cookies.push(row);
      }
      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.has('location')
      ) {
        if (init.method === 'POST') throw safeError();
        url = trusted(new URL(response.headers.get('location')!, url).href);
        account = false;
        continue;
      }
      if (!response.ok) throw safeError();
      return response;
    }
    throw safeError();
  }
  private async service(signal: AbortSignal): Promise<Json> {
    return json(
      await (
        await this.request(
          `${ACCOUNT}/pass/serviceLogin?_json=true&sid=mijia&_locale=zh_CN`,
          {},
          signal,
          true,
        )
      ).text(),
    );
  }
  async begin(signal: AbortSignal): Promise<{ qr: string; poll: string }> {
    // Fresh account changes deliberately do not reuse the old account's passToken.
    const response = await this.request(
      `${ACCOUNT}/pass/serviceLogin?_json=true&sid=mijia&_locale=zh_CN`,
      {},
      signal,
      true,
    );
    let data: Json;
    try {
      data = JSON.parse((await response.text()).replace(/^&&&START&&&/, ''));
    } catch {
      throw safeError();
    }
    if (typeof data.location !== 'string') throw safeError();
    const location = trusted(new URL(data.location, ACCOUNT).href);
    const query = new URLSearchParams(location.search);
    query.set('theme', '');
    query.set('bizDeviceType', '');
    query.set('_hasLogo', 'false');
    query.set('_qrsize', '240');
    query.set('_dc', String(Date.now()));
    const login = json(
      await (
        await this.request(
          `${ACCOUNT}/longPolling/loginUrl?${query}`,
          {},
          signal,
        )
      ).text(),
    );
    if (typeof login.loginUrl !== 'string' || typeof login.lp !== 'string')
      throw safeError();
    trusted(login.loginUrl);
    trusted(login.lp);
    return { qr: login.loginUrl, poll: login.lp };
  }
  async complete(poll: string, signal: AbortSignal): Promise<AuthData> {
    const result = json(await (await this.request(poll, {}, signal)).text());
    for (const key of [
      'psecurity',
      'nonce',
      'ssecurity',
      'passToken',
      'userId',
      'cUserId',
    ]) {
      if (typeof result[key] !== 'string' && typeof result[key] !== 'number')
        throw safeError();
      this.auth[key] = result[key];
    }
    if (typeof result.location !== 'string') throw safeError();
    await this.request(result.location, {}, signal);
    this.captureTokens();
    return this.auth;
  }
  private captureTokens() {
    for (const row of this.cookies)
      if (['serviceToken', 'cUserId', 'userId'].includes(row.name))
        this.auth[row.name] = row.value;
    if (!this.auth.ssecurity || !this.auth.serviceToken || !this.auth.cUserId)
      throw safeError();
    this.auth.saveTime = Math.floor(Date.now() / 1000);
  }
  async refresh(signal: AbortSignal): Promise<AuthData> {
    if (!this.auth.passToken) return this.auth; // Existing short-lived sessions can still make an authenticated call.
    const result = await this.service(signal);
    if (
      typeof result.location !== 'string' ||
      typeof result.ssecurity !== 'string'
    )
      throw safeError();
    await this.request(result.location, {}, signal);
    this.auth.ssecurity = result.ssecurity;
    this.captureTokens();
    return this.auth;
  }
  async call(
    path: string,
    payload: unknown,
    signal: AbortSignal,
    central = false,
  ): Promise<any> {
    const bytes = Buffer.alloc(12);
    randomBytes(8).copy(bytes);
    bytes.writeUInt32BE(Math.floor(Date.now() / 60_000), 8);
    const nonce = bytes.toString('base64');
    if (!this.auth.ssecurity || !this.auth.serviceToken || !this.auth.cUserId)
      throw safeError();
    const response = await this.request(
      (central ? 'https://core.api.mijia.tech/app' : API) + path,
      {
        method: 'POST',
        body: encryptedForm(path, payload, String(this.auth.ssecurity), nonce),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'miot-encrypt-algorithm': 'ENCRYPT-RC4',
          'miot-accept-encoding': 'GZIP',
          'x-xiaomi-protocal-flag-cli': 'PROTOCAL-HTTP2',
          Cookie: `cUserId=${this.auth.cUserId};serviceToken=${this.auth.serviceToken};yetAnotherServiceToken=${this.auth.serviceToken};locale=zh_CN;countryCode=CN;PassportDeviceId=${this.auth.deviceId};timezone_id=${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
          ...(central ? { 'MIOT-REQUEST-MODEL': 'xiaomi.gateway.hub1' } : {}),
        },
      },
      signal,
    );
    const value = decryptResponse(
      await response.text(),
      String(this.auth.ssecurity),
      nonce,
    );
    if (!Object.hasOwn(value, 'result')) throw safeError();
    return value.result;
  }
  async devices(signal: AbortSignal): Promise<Json[]> {
    const homes = await this.call(
      '/v2/homeroom/gethome_merged',
      {
        fg: true,
        fetch_share: true,
        fetch_share_dev: true,
        fetch_cariot: true,
        limit: 300,
        app_ver: 7,
        plat_form: 0,
      },
      signal,
    );
    if (!Array.isArray(homes?.homelist)) throw safeError();
    const devices: Json[] = [];
    for (const home of homes.homelist) {
      if (!/^\d+$/.test(String(home.id)) || !/^\d+$/.test(String(home.uid)))
        throw safeError();
      let cursor = '';
      const seen = new Set<string>();
      for (let page = 0; page < 100; page++) {
        const result = await this.call(
          '/home/home_device_list',
          {
            home_owner: Number(home.uid),
            home_id: Number(home.id),
            limit: 200,
            start_did: cursor,
            get_split_device: true,
            support_smart_home: true,
            get_cariot_device: true,
            get_third_device: true,
          },
          signal,
        );
        if (!Array.isArray(result?.device_info)) throw safeError();
        devices.push(...result.device_info);
        if (!result.has_more) break;
        cursor = String(result.max_did ?? '');
        if (!cursor || seen.has(cursor) || page === 99) throw safeError();
        seen.add(cursor);
      }
    }
    return devices;
  }
}
export function gatewayDid(devices: Json[], url: string): string {
  const gateways = devices.filter((row) => row.model === 'xiaomi.gateway.hub1');
  const matched = gateways.filter(
    (row) => row.localip === new URL(url).hostname,
  );
  const candidates = matched.length ? matched : gateways;
  if (candidates.length !== 1)
    throw new Error('无法唯一识别网关，请在设置中填写网关 DID。');
  return String(candidates[0].did);
}
export async function fetchCode(
  client: MiHome,
  did: string,
  signal: AbortSignal,
): Promise<string> {
  if (!/^\d{1,24}$/.test(did)) throw new Error('网关 DID 无效。');
  let result = await client.call(
    '/home/rpc/' + did,
    { method: 'miIO.get_central_link_passcode', params: [] },
    signal,
    true,
  );
  if (Array.isArray(result) && result.length === 1) result = result[0];
  const code = String(result?.passcode ?? '');
  if (!/^\d{6}$/.test(code))
    throw new Error('未取得有效网关登录码，请重新连接米家账号。');
  return code;
}
