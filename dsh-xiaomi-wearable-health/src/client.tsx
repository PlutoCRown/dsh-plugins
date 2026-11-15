import * as React from 'react';
import type { ClientContext } from './client-types.js';
import type { AuthView, Settings } from './types.js';
const API = 'api/plutocrown-xiaomi-wearable-health/';
const NS = 'plutocrown.xiaomiWearableHealth', SECTION = 'plutocrown-xiaomi-wearable-health';
const zh = {
  title: '小米穿戴健康', description: '连接小米运动健康，读取账号中已同步的心率和睡眠。',
  bound: '已连接', unbound: '未连接', reauth: '请重新登录', login: '获取登录二维码', cancel: '取消扫码', disconnect: '断开连接',
  pending: '请使用小米或小米运动健康 App 扫码确认，也可以打开官方登录页。', open: '打开小米账号登录页',
  idle: '尚未开始扫码', succeeded: '登录成功', expired: '二维码已过期，请重新获取', failed: '登录失败，请重试',
  confirmation_required: '小米账号要求安全验证。完成验证后，请重新获取二维码。', confirm: '打开官方验证页面',
  region: '账号服务区域', timezone: '数据日历时区', save: '保存设置', heart: '最近同步心率', sleep: '最近睡眠历史', days: '日历日数',
  loading: '正在读取…', noData: '没有同步记录', notBound: '请先扫码登录', stale: '记录较旧', synced: '同步样本',
  at: '测量时间', age: '距今秒数', date: '日期', duration: '睡眠分钟', sessions: '睡眠段数',
  policy: '云端记录按账号读取，尚未确认单设备归属。这里不主动测量心率，也不判断你当前是否睡着；不接收入睡或醒来的实时推送。',
  privacy: '扫码与令牌续期在 DSH 宿主完成，凭据保存在当前 profile。Agent 只获得只读查询结果。',
  details: '完整记录与数据说明', error: '读取失败，请重试。', readFailed: '读取未完成，请检查登录状态、网络或手机同步。',
};
const en: typeof zh = {
  title: 'Xiaomi Wearable Health', description: 'Connect Mi Fitness to read synced heart rate and sleep history.',
  bound: 'Connected', unbound: 'Not connected', reauth: 'Sign in again', login: 'Get sign-in QR code', cancel: 'Cancel sign-in', disconnect: 'Disconnect',
  pending: 'Scan with a Xiaomi or Mi Fitness app, or open the official sign-in page.', open: 'Open Xiaomi sign-in',
  idle: 'Sign-in not started', succeeded: 'Signed in', expired: 'QR code expired. Get a new one.', failed: 'Sign-in failed. Try again.',
  confirmation_required: 'Xiaomi requires security confirmation. Complete it and request a new QR code.', confirm: 'Open security confirmation',
  region: 'Account service region', timezone: 'Calendar time zone', save: 'Save settings', heart: 'Latest synced heart rate', sleep: 'Recent sleep history', days: 'Calendar days',
  loading: 'Loading…', noData: 'No synced records', notBound: 'Sign in first', stale: 'Older sample', synced: 'Synced sample',
  at: 'Measured at', age: 'Age in seconds', date: 'Date', duration: 'Minutes asleep', sessions: 'Sleep sessions',
  policy: 'Records belong to the account; attribution to one device is unverified. No active heart-rate measurement, current sleep-state detection, or live sleep/wake events.',
  privacy: 'Sign-in and renewal run in the DSH host. Credentials stay in this profile. Agents only receive read-only query results.',
  details: 'Full records and data notes', error: 'Read failed. Try again.', readFailed: 'Read incomplete. Check sign-in, network, or phone sync.',
};
interface View { bound: boolean; auth_state: string; settings: Settings; login: AuthView }
export const inject = ['slots', 'locale'];
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }));
  const t = ctx.locale.bind(NS);
  function Icon({ size }: { size: number }) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="M20.8 4.6c-2.4-2.4-6.3-1.5-8.8 1.3C9.5 3.1 5.6 2.2 3.2 4.6.6 7.2 2.1 11.6 5 14.5l7 6.2 7-6.2c2.9-2.9 4.4-7.3 1.8-9.9Z"/>
        <path d="M3 11h4l2-4 4 9 2-5h6"/>
      </svg>
    );
  }
  function Panel() {
    const [view, setView] = React.useState<View | null>(null), [settings, setSettings] = React.useState<Settings | null>(null);
    const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [days, setDays] = React.useState(3);
    const [result, setResult] = React.useState<Record<string, any> | null>(null);
    const alive = React.useRef(false), requests = React.useRef(new Set<AbortController>()), generation = React.useRef(0);
    async function call(path: string, body?: unknown): Promise<any> {
      const controller = new AbortController(); requests.current.add(controller);
      try {
        const response = await fetch(new URL(API + path, document.baseURI), { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
          headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal });
        const value = await response.json(); if (!response.ok) throw new Error(typeof value.error === 'string' ? value.error : t('error')); return value;
      } finally { requests.current.delete(controller); }
    }
    async function refresh() {
      const revision = generation.current;
      const value = await call('status') as View;
      if (alive.current && revision === generation.current) { setView(value); setSettings(saved => saved ?? value.settings); }
    }
    React.useEffect(() => {
      alive.current = true; void refresh().catch(error => { if (alive.current) setError(error instanceof Error ? error.message : t('error')); });
      return () => { alive.current = false; generation.current++; for (const controller of requests.current) controller.abort(); requests.current.clear(); };
    }, []);
    React.useEffect(() => {
      if (view?.login.phase !== 'pending') return;
      const timer = setInterval(() => { void refresh().catch(error => { if (alive.current) setError(error instanceof Error ? error.message : t('error')); }); }, 2500);
      return () => clearInterval(timer);
    }, [view?.login.phase]);
    async function act(action: string, body: unknown = {}) {
      if (busy) return; const id = ++generation.current; setBusy(true); setError('');
      try {
        const value = await call(action, body);
        if (!alive.current || id !== generation.current) return;
        if (action === 'query') setResult(value);
        else { if (action === 'disconnect') setResult(null); await refresh(); }
      } catch (error) { if (alive.current && id === generation.current) setError(error instanceof Error ? error.message : t('error')); }
      finally { if (alive.current && id === generation.current) setBusy(false); }
    }
    const phase = view?.login.phase ?? 'idle', sample = result?.sample;
    const card: React.CSSProperties = { border: '1px solid var(--dsw-alias-border-primary, #8885)', borderRadius: 12, padding: 18, display: 'grid', gap: 12 };
    const button: React.CSSProperties = { border: '1px solid var(--dsw-alias-border-primary, #8886)', borderRadius: 8, padding: '8px 13px', font: 'inherit', color: 'inherit', background: 'var(--dsw-alias-bg-module-platform, transparent)', cursor: 'pointer' };
    const input: React.CSSProperties = { ...button, cursor: 'text', minWidth: 100, maxWidth: '100%' };
    return <section style={{ maxWidth: 850, padding: '24px 20px', display: 'grid', gap: 20, color: 'inherit', lineHeight: 1.6 }}>
      <header><h2>{t('title')}</h2><p>{t('description')}</p></header>
      <section style={card}>
        <strong>{view ? t(view.auth_state === 'reauth_required' ? 'reauth' : view.bound ? 'bound' : 'unbound') : t('loading')}</strong>
        {settings && <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12 }}>
          <label>{t('region')}<br/><select style={input} value={settings.region} disabled={busy} onChange={event => setSettings({ ...settings, region: event.target.value as Settings['region'] })}>
            {['cn', 'sg', 'de', 'us', 'ru', 'i2'].map(region => <option key={region} value={region}>{region.toUpperCase()}</option>)}
          </select></label>
          <label>{t('timezone')}<br/><input style={input} value={settings.timezone} disabled={busy} onChange={event => setSettings({ ...settings, timezone: event.target.value })}/></label>
          <button style={button} disabled={busy} onClick={() => { void act('settings', settings); }}>{t('save')}</button>
        </div>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button style={button} disabled={busy || phase === 'pending'} onClick={() => { void act('login'); }}>{t('login')}</button>
          {phase === 'pending' && <button style={button} disabled={busy} onClick={() => { void act('cancel'); }}>{t('cancel')}</button>}
          {view?.bound && <button style={button} disabled={busy} onClick={() => { void act('disconnect'); }}>{t('disconnect')}</button>}
        </div>
        <p role="status">{t(phase)}</p>
        {phase === 'pending' && <div><p>{t('pending')}</p>{view?.login.qrData && <img src={view.login.qrData} width="240" height="240" alt={t('login')}/>}
          {view?.login.loginUrl && <p><a href={view.login.loginUrl} target="_blank" rel="noopener noreferrer">{t('open')}</a></p>}</div>}
        {phase === 'confirmation_required' && view?.login.confirmationUrl && <a href={view.login.confirmationUrl} target="_blank" rel="noopener noreferrer">{t('confirm')}</a>}
        <small>{t('privacy')}</small>
      </section>
      <section style={card}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <button style={button} disabled={busy || !view?.bound} onClick={() => { void act('query', { command: 'latest-heart-rate' }); }}>{t('heart')}</button>
          <label>{t('days')} <input style={{ ...input, width: 70 }} type="number" min="1" max="7" step="1" value={days} onChange={event => setDays(Number(event.target.value))}/></label>
          <button style={button} disabled={busy || !view?.bound || !Number.isInteger(days) || days < 1 || days > 7} onClick={() => { void act('query', { command: 'sleep', days }); }}>{t('sleep')}</button>
        </div>
        {busy && <p role="status">{t('loading')}</p>}
        {result?.status === 'no_data' && <p>{t('noData')}</p>}
        {result?.status === 'not_bound' && <p>{t('notBound')}</p>}
        {['read_failed', 'reauth_required'].includes(result?.status) && <p>{t('readFailed')}</p>}
        {sample && <div><strong style={{ fontSize: 30 }}>{sample.bpm} <small>bpm</small></strong><p>{t(sample.stale ? 'stale' : 'synced')}</p><dl>
          <dt>{t('at')}</dt><dd>{new Intl.DateTimeFormat(undefined, { timeZone: view?.settings.timezone, dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(sample.measured_at))}</dd>
          <dt>{t('age')}</dt><dd>{sample.age_seconds}</dd></dl></div>}
        {Array.isArray(result?.records) && result.records.length > 0 && <table><thead><tr><th>{t('date')}</th><th>{t('duration')}</th><th>{t('sessions')}</th></tr></thead><tbody>
          {result.records.map((record: Record<string, any>) => <tr key={record.date}><td>{record.date}</td><td>{record.asleep_min}</td><td>{record.sessions.length}</td></tr>)}
        </tbody></table>}
        {result && <details><summary>{t('details')}</summary><pre style={{ overflowX: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{JSON.stringify(result, null, 2)}</pre></details>}
      </section>
      {error && <p role="alert">{error}</p>}
      <small>{t('policy')}</small>
    </section>;
  }
  ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: SECTION, label: () => t('title'), order: 17 }, Panel));
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id: SECTION }, Icon));
}
