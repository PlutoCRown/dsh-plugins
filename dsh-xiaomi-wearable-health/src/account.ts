import { validateSession } from './store.js';
// Account QR/STS protocol ported from mifit; see THIRD_PARTY_NOTICES.
import { createHash, randomBytes } from 'node:crypto';
import { toDataURL } from 'qrcode';
import { countries } from './regions.js';
import {
  HealthError,
  REGIONS,
  cancelled,
  object,
  type AuthView,
  type Region,
  type Session,
  type Transport,
} from './types.js';
const SID = 'miothealth';
export function officialUrl(value: string): URL {
  const url = new URL(value, 'https://account.xiaomi.com');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !['xiaomi.com', 'mi.com'].some(
      (domain) =>
        url.hostname === domain || url.hostname.endsWith('.' + domain),
    )
  )
    throw new HealthError(
      'invalid_response',
      '小米账号返回了无法识别的地址。',
    );
  return url;
}
export async function get(
  transport: Transport,
  url: URL,
  signal: AbortSignal,
  headers: Record<string, string> = {},
  timeout = 30_000,
): Promise<Response> {
  signal.throwIfAborted();
  try {
    return await transport(url.href, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
  } catch {
    if (signal.aborted) throw cancelled();
    throw new HealthError(
      'network_error',
      '运动健康连接失败，请检查网络后重试。',
    );
  }
}
export async function text(
  response: Response,
  max = 4 * 1024 * 1024,
): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      size += result.value.length;
      if (size > max)
        throw new HealthError('invalid_response', '运动健康响应过大。');
      chunks.push(result.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}
function parseAccountObject(source: string): Record<string, any> {
  return object(
    JSON.parse(
      source
        .trim()
        .replace(/^&&&START&&&/, '')
        .replace(/("nonce"\s*:\s*)(-?\d+)(?=\s*[,}])/g, '$1"$2"'),
    ),
  );
}
async function accountJson(
  response: Response,
): Promise<Record<string, any>> {
  if (!response.ok)
    throw new HealthError(
      'login_failed',
      '小米账号暂时无法登录，请重新获取二维码。',
    );
  try {
    // Account nonces may exceed Number.MAX_SAFE_INTEGER: preserve their exact decimal digits.
    return parseAccountObject(await text(response));
  } catch (error) {
    if (error instanceof HealthError) throw error;
    throw new HealthError('invalid_response', '小米账号响应无法解析。');
  }
}
function cookies(response: Response): Record<string, string> {
  return Object.fromEntries(
    response.headers
      .getSetCookie()
      .map((value) => {
        const first = value.split(';')[0]!,
          position = first.indexOf('=');
        return [
          first.slice(0, position),
          first.slice(position + 1).replace(/^"|"$/g, ''),
        ];
      })
      .filter(([name]) => name),
  );
}
interface Login {
  userId: string;
  cUserId: string;
  passToken: string;
  security: string;
  nonce: string;
  location: string;
  region: Region;
}
async function parseLogin(
  response: Response,
  region: Region,
  known: Record<string, string> = {},
): Promise<Login> {
  const data = await accountJson(response);
  if (Number(data.securityStatus ?? 0) !== 0) {
    const error = new HealthError(
      'confirmation_required',
      '请在小米账号页面完成安全验证后重新扫码。',
    );
    if (typeof data.notificationUrl === 'string')
      Object.assign(error, {
        confirmationUrl: officialUrl(data.notificationUrl).href,
      });
    throw error;
  }
  if (Number(data.code) !== 0)
    throw new HealthError(
      'login_failed',
      '二维码已失效或登录被拒绝，请重新获取。',
    );
  const jar = cookies(response);
  let pragma: Record<string, any> = {};
  try {
    pragma = parseAccountObject(
      response.headers.get('Extension-Pragma') ?? '{}',
    );
  } catch {
    /* Optional account header. */
  }
  const field = (key: string) =>
    String(data[key] ?? jar[key] ?? known[key] ?? '');
  const hint = String(
    data.userRegion ??
      data.user_region ??
      data.region ??
      data.countryCode ??
      data.country ??
      '',
  );
  const mapped = countries[hint.toUpperCase()] ?? hint.toLowerCase();
  const login: Login = {
    userId: field('userId'),
    cUserId: field('cUserId'),
    passToken: field('passToken'),
    security: String(data.ssecurity ?? pragma.ssecurity ?? ''),
    nonce: String(data.nonce ?? pragma.nonce ?? ''),
    location: field('location'),
    region: REGIONS.includes(mapped as Region)
      ? (mapped as Region)
      : region,
  };
  if (
    !login.userId ||
    !login.cUserId ||
    !login.passToken ||
    !login.security ||
    !/^-?\d+$/.test(login.nonce) ||
    !login.location
  )
    throw new HealthError(
      'invalid_response',
      '小米账号返回的授权信息不完整。',
    );
  return login;
}
async function exchange(
  login: Login,
  deviceId: string,
  transport: Transport,
  signal: AbortSignal,
): Promise<Session> {
  const url = officialUrl(login.location);
  url.searchParams.set(
    'clientSign',
    createHash('sha1')
      .update(`nonce=${login.nonce}&${login.security}`)
      .digest('base64'),
  );
  url.searchParams.set('_userIdNeedEncrypt', 'true');
  const response = await get(transport, url, signal);
  if (![200, 302].includes(response.status))
    throw new HealthError('login_failed', '运动健康账号授权交换失败。');
  const jar = cookies(response);
  await response.body?.cancel();
  const token = jar[`${SID}_serviceToken`] ?? jar.serviceToken;
  if (!token)
    throw new HealthError(
      'invalid_response',
      '未能获取运动健康授权，请重新登录。',
    );
  delete jar[`${SID}_serviceToken`];
  delete jar.serviceToken;
  return validateSession({
    user_id: login.userId,
    c_user_id: login.cUserId,
    service_token: token,
    ssecurity: login.security,
    region: login.region,
    created_at: new Date().toISOString(),
    extra_cookies: jar,
    pass_token: login.passToken,
    device_id: deviceId,
    renewed_at: null,
  });
}
export async function renew(
  session: Session,
  transport: Transport,
  signal: AbortSignal,
): Promise<Session> {
  if (!session.pass_token)
    throw new HealthError(
      'reauth_required',
      '当前授权无法续期，请在插件设置中重新扫码。',
    );
  const url = new URL(
    'https://account.xiaomi.com/pass/serviceLogin?sid=miothealth&_json=true',
  );
  const response = await get(transport, url, signal, {
    Cookie: `userId=${session.user_id}; passToken=${session.pass_token}${session.device_id ? `; deviceId=${session.device_id}` : ''}`,
  });
  const login = await parseLogin(response, session.region, {
    userId: session.user_id,
    cUserId: session.c_user_id,
    passToken: session.pass_token,
  });
  const next = await exchange(login, session.device_id, transport, signal);
  return {
    ...next,
    region: session.region,
    created_at: session.created_at,
    renewed_at: new Date().toISOString(),
  };
}
export class Account {
  private current?: { controller: AbortController; view: AuthView };
  private pending?: Promise<AuthView>;
  constructor(
    private transport: Transport,
    private lifetime: AbortSignal,
    private save: (session: Session, signal: AbortSignal) => Promise<void>,
  ) {}
  view(): AuthView {
    return { ...(this.current?.view ?? { phase: 'idle' }) };
  }
  cancel(): void {
    this.current?.controller.abort();
    this.current = undefined;
  }
  start(region: Region): Promise<AuthView> {
    // Repeated clicks share one challenge; credentials stay in the background task.
    if (this.pending) return this.pending;
    const pending = this.begin(region).finally(() => {
      if (this.pending === pending) this.pending = undefined;
    });
    this.pending = pending;
    return pending;
  }
  private async begin(region: Region): Promise<AuthView> {
    this.cancel();
    const controller = new AbortController(),
      signal = AbortSignal.any([controller.signal, this.lifetime]);
    const flow = { controller, view: { phase: 'idle' } as AuthView };
    this.current = flow;
    const deviceId = randomBytes(8).toString('hex').toUpperCase();
    try {
      const response = await get(
        this.transport,
        new URL(
          'https://account.xiaomi.com/longPolling/loginUrl?sid=miothealth&_json=true',
        ),
        signal,
        { Cookie: `deviceId=${deviceId}` },
      );
      const data = await accountJson(response);
      if (
        Number(data.code) !== 0 ||
        typeof data.loginUrl !== 'string' ||
        typeof data.qr !== 'string' ||
        typeof data.lp !== 'string'
      )
        throw new HealthError('login_failed', '无法获取小米登录二维码。');
      const loginUrl = officialUrl(data.loginUrl).href,
        poll = officialUrl(data.lp);
      const qrData = await toDataURL(data.qr, { width: 240, margin: 2 });
      if (signal.aborted || this.current !== flow) throw cancelled();
      flow.view = {
        phase: 'pending',
        loginUrl,
        qrData,
        expiresAt: Date.now() + 120_000,
      };
      void this.poll(flow, poll, deviceId, region, signal);
      return { ...flow.view };
    } catch (error) {
      if (this.current === flow) flow.view = { phase: 'failed' };
      if (error instanceof HealthError) throw error;
      throw signal.aborted
        ? cancelled()
        : new HealthError('login_failed', '获取登录二维码失败，请重试。');
    }
  }
  private async poll(
    flow: { controller: AbortController; view: AuthView },
    url: URL,
    deviceId: string,
    region: Region,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const response = await get(
        this.transport,
        url,
        signal,
        { Cookie: `deviceId=${deviceId}` },
        120_000,
      );
      const login = await parseLogin(response, region);
      const session = await exchange(
        login,
        deviceId,
        this.transport,
        signal,
      );
      if (signal.aborted || this.current !== flow) return;
      await this.save(session, signal);
      if (!signal.aborted && this.current === flow)
        flow.view = { phase: 'succeeded' };
    } catch (error) {
      if (signal.aborted || this.current !== flow) return;
      const confirmationUrl =
        error instanceof HealthError &&
        error.code === 'confirmation_required'
          ? (error as HealthError & { confirmationUrl?: string })
              .confirmationUrl
          : undefined;
      flow.view = confirmationUrl
        ? { phase: 'confirmation_required', confirmationUrl }
        : {
            phase:
              Date.now() >= (flow.view.expiresAt ?? 0)
                ? 'expired'
                : 'failed',
          };
    }
  }
}
