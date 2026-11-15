// Signed cloud GET transport ported from mifit; see THIRD_PARTY_NOTICES.
import { decrypt, encryptQuery, nonce } from './crypto.js';
import { get, renew, text } from './account.js';
import { HealthError, object, type Session, type Transport } from './types.js';
export class Cloud {
  private renewed = false;
  constructor(private session: Session, private transport: Transport, private save: (session: Session) => Promise<void>) {}
  async request(endpoint: string, data: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, any>> {
    let { response, value } = await this.send(endpoint, data, signal);
    if (response.status === 401) {
      await response.body?.cancel();
      if (this.renewed) throw new HealthError('reauth_required', '运动健康授权被拒绝，请在插件设置中重新登录。');
      this.renewed = true;
      const next = await renew(this.session, this.transport, signal);
      // Persist even an unchanged token's rotated renewal credentials, but never retry it.
      await this.save(next);
      if (next.service_token === this.session.service_token) throw new HealthError('reauth_required', '续期未改变被拒绝的授权，请重新登录。');
      this.session = next;
      ({ response, value } = await this.send(endpoint, data, signal));
    }
    if (response.status === 401) { await response.body?.cancel(); throw new HealthError('reauth_required', '运动健康授权仍被拒绝，请重新登录。'); }
    if (!response.ok) { await response.body?.cancel(); throw new HealthError('cloud_error', '运动健康云端读取失败。'); }
    let payload: Record<string, any>;
    try { payload = object(decrypt(await text(response), value, this.session.ssecurity)); }
    catch { throw new HealthError('invalid_response', '运动健康响应无法解密或解析。'); }
    if (payload.code !== 0) throw new HealthError('cloud_error', '运动健康云端拒绝了读取请求。');
    return object(payload.result ?? payload);
  }
  private async send(endpoint: string, data: Record<string, unknown>, signal: AbortSignal) {
    if (!['data/get_fitness_data_by_time', 'data/get_aggregated_fitness_data_by_time'].includes(endpoint)) throw new HealthError('invalid_command', '不支持的运动健康接口。');
    const prefix = this.session.region === 'cn' ? '' : `${this.session.region}.`;
    const url = new URL(`https://${prefix}hlth.io.mi.com/app/v1/${endpoint}`), value = nonce();
    url.search = new URLSearchParams(encryptQuery(url.pathname, data, value, this.session.ssecurity)).toString();
    const locale = this.session.extra_cookies.locale ?? this.session.extra_cookies.uLocale;
    const headers = { Cookie: `serviceToken=${this.session.service_token}; cUserId=${this.session.c_user_id}; userId=${this.session.user_id}${locale ? `; locale=${locale}` : ''}`, region_tag: this.session.region };
    return { response: await get(this.transport, url, signal, headers), value };
  }
  async pages(endpoint: string, data: Record<string, unknown>, signal: AbortSignal): Promise<{ rows: Record<string, any>[]; notes: string[] }> {
    const rows: Record<string, any>[] = [], notes: string[] = [], seen = new Set<string>();
    let cursor: unknown;
    for (let page = 0; page < 64; page++) {
      const result = await this.request(endpoint, cursor === undefined ? data : { ...data, next_key: cursor }, signal);
      if (result.data_list !== undefined && !Array.isArray(result.data_list)) throw new HealthError('invalid_response', '运动健康记录格式无效。');
      for (const row of result.data_list ?? []) { try { rows.push(object(row)); } catch { notes.push('跳过了一条无法解析的记录。'); } }
      if (!result.has_more) return { rows, notes };
      const key = result.next_key, fingerprint = JSON.stringify(key);
      if (key === undefined || key === null || key === '' || seen.has(fingerprint)) { notes.push('云端分页游标无效，部分记录可能缺失。'); return { rows, notes }; }
      seen.add(fingerprint); cursor = key;
    }
    notes.push('达到分页上限，较早记录可能缺失。'); return { rows, notes };
  }
}
