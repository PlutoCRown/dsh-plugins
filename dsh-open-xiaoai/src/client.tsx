import * as React from 'react';
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ClientContext } from './client-types.js';
import type { PublicSettings, Selection, InputStatus, TransportStatus } from './types.js';

type Status = TransportStatus & InputStatus & Selection;
const zh = {
  title: '小爱音箱', subtitle: '将小爱原生识别文字送入 DSH 主会话，回答在对话中查看。',
  connection: '音箱连接', enabled: '启用 Open-XiaoAI 接入', peerAddress: '音箱 IP 地址',
  advertiseHost: '音箱可访问的 DSH 主机地址', bindHost: '监听 IP 地址', port: '连接端口',
  connectionHint: '音箱需要已部署 Open-XiaoAI 客户端。保存后，将专用连接地址写入音箱客户端的 server.txt；已有设备迁移可沿用原地址和令牌。',
  reveal: '显示音箱专用连接地址', secretHint: '该地址包含连接令牌，仅用于配置你的音箱。',
  takeover: '输入接管', takeoverSwitch: '将原生识别交给 DSH 回答',
  takeoverHint: '先选择主会话再开启。每次只接收最终识别文字，交接前中断小爱原生回答。主会话忙碌或连接失败时不排队补执行。',
  target: '小爱主会话', none: '尚未选择', targetHint: '打开目标对话，点击右上角的小爱音箱图标即可选择。选择会话不会自动开启接管。',
  choose: '设为小爱主会话', chosen: '当前是小爱主会话', chosenOff: '当前是小爱主会话；输入接管已关闭', clear: '清除主会话并暂停接管',
  state: '连接状态', listening: '正在监听', stopped: '未监听', connected: '音箱已就绪', initializing: '音箱初始化中', disconnected: '音箱未连接',
  model: '音箱型号', firmware: '固件', client: '客户端', mic: '麦克风', playing: '播放状态',
  refresh: '刷新设备状态', reconnect: '重新建立连接', micOn: '打开麦克风', micOff: '关闭麦克风', pause: '暂停音箱播放',
  last: '最近一次识别', lastTarget: '投递会话', lastResult: '交接结果',
  save: '保存设置', saved: '设置已保存。', loading: '正在读取…', reload: '重新读取', busy: '正在处理…',
};
const en: Record<keyof typeof zh, string> = {
  title: 'Open-XiaoAI', subtitle: 'Send native XiaoAI recognition to a DSH conversation. Read replies in DSH.',
  connection: 'Speaker connection', enabled: 'Enable Open-XiaoAI input', peerAddress: 'Speaker IP address',
  advertiseHost: 'DSH host reachable from the speaker', bindHost: 'Listening IP address', port: 'Connection port',
  connectionHint: 'The speaker needs an installed Open-XiaoAI client. Save and put the dedicated connection URL in its server.txt. Migration can retain the existing address and token.',
  reveal: 'Show the dedicated speaker connection URL', secretHint: 'This URL contains a connection token. Use it only to configure your speaker.',
  takeover: 'Input takeover', takeoverSwitch: 'Send native recognition to DSH',
  takeoverHint: 'Choose a conversation first. Only final recognition is accepted, after interrupting the native answer. Busy or failed deliveries are not queued for later execution.',
  target: 'XiaoAI main conversation', none: 'Not selected', targetHint: 'Open a conversation and use its speaker icon in the upper-right corner. Choosing a conversation does not enable takeover.',
  choose: 'Use as the XiaoAI main conversation', chosen: 'This is the XiaoAI main conversation', chosenOff: 'This is the XiaoAI main conversation; input takeover is off', clear: 'Clear the conversation and pause takeover',
  state: 'Connection status', listening: 'Listening', stopped: 'Not listening', connected: 'Speaker ready', initializing: 'Speaker initializing', disconnected: 'Speaker disconnected',
  model: 'Model', firmware: 'Firmware', client: 'Client', mic: 'Microphone', playing: 'Playback',
  refresh: 'Refresh speaker status', reconnect: 'Reconnect', micOn: 'Enable microphone', micOff: 'Mute microphone', pause: 'Pause speaker playback',
  last: 'Last recognition', lastTarget: 'Destination conversation', lastResult: 'Delivery result',
  save: 'Save settings', saved: 'Settings saved.', loading: 'Loading…', reload: 'Reload', busy: 'Working…',
};
const css = `
.pox{max-width:760px;color:var(--dsw-alias-label-primary);padding-bottom:32px}.pox *{box-sizing:border-box}.pox h2{font-size:24px;margin:0 0 8px}.pox p{color:var(--dsw-alias-label-secondary);line-height:1.65;font-size:14px}.pox-card{border:1px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-settings-card-fill);border-radius:var(--dsw-radius-xl,12px);padding:20px;margin:16px 0}.pox h3{font-size:16px;margin:0 0 16px}.pox label{display:grid;gap:7px;margin:14px 0;font-size:14px}.pox label.pox-toggle{display:flex;align-items:center;gap:10px}.pox input:not([type=checkbox]),.pox textarea{width:100%;font:inherit;color:inherit;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,6px);padding:10px}.pox input[type=checkbox]{accent-color:var(--dsw-alias-state-business-primary)}.pox-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}.pox button{font:inherit;color:inherit;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,6px);padding:8px 12px;cursor:pointer}.pox button:disabled{opacity:.5;cursor:default}.pox-error{color:var(--dsw-alias-state-error-primary)}.pox dl{display:grid;grid-template-columns:auto 1fr;gap:8px 16px;font-size:14px}.pox dd{margin:0;overflow-wrap:anywhere}.pox textarea{resize:vertical}.pox input:focus-visible,.pox button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.pox-target-anchor{display:inline-flex;align-items:center}.pox-target{width:28px;padding:0;flex:none;color:var(--dsw-alias-label-secondary)}.pox-target[aria-pressed=true]{color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-bg-module-platform)}.pox-target[data-error=true]{color:var(--dsw-alias-state-error-primary)}.pox-announcement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
`;
const NS = 'plutocrown.open-xiaoai';
export const inject = ['slots', 'locale'];
function SettingsIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="1.5" width="8" height="13" rx="2.5" />
      <path d="M6.5 4h3" />
      <circle cx="8" cy="10" r="2" />
    </svg>
  );
}
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }));
  const t = ctx.locale.bind(NS);
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await fetch(new URL(`api/plutocrown-open-xiaoai/${path}`, document.baseURI), {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal,
    });
    const value = await response.json() as T & { error?: string };
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`); return value;
  }
  let selected: Selection | null = null, revision = 0;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const snapshot = () => selected;
  const publish = (value: Selection) => { selected = { targetSession: value.targetSession, takeover: value.takeover }; revision++; for (const listener of listeners) listener(); };
  async function refresh(signal: AbortSignal) { const version = revision, value = await request<Selection>('target', undefined, signal); if (version === revision && !signal.aborted) publish(value); }
  async function choose(sessionId: string, signal: AbortSignal) { revision++; const value = await request<Selection>('target', { sessionId }, signal); if (!signal.aborted) publish(value); }
  function TargetButton({ sessionId }: { sessionId: string }) {
    const selection = React.useSyncExternalStore(subscribe, snapshot);
    const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
    const controller = React.useRef<AbortController | null>(null);
    const active = selection?.targetSession === sessionId;
    React.useEffect(() => {
      const abort = new AbortController(); controller.current = abort; setBusy(false); setError('');
      const load = () => { void refresh(abort.signal).catch(e => { if (!abort.signal.aborted) setError(String(e instanceof Error ? e.message : e)); }); };
      load(); window.addEventListener('focus', load);
      return () => { abort.abort(); window.removeEventListener('focus', load); };
    }, [sessionId]);
    const select = async () => {
      if (busy || active || !controller.current) return;
      const signal = controller.current.signal; setBusy(true); setError('');
      try { await choose(sessionId, signal); }
      catch (e) { if (!signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
      finally { if (!signal.aborted) setBusy(false); }
    };
    const label = error || t(active ? selection?.takeover ? 'chosen' : 'chosenOff' : 'choose');
    return <span className="pox-target-anchor">
      <Tooltip label={label} side="bottom" align="end" portal>
        <span className="pox-target-anchor">
          <Button type="button" size="sm" className="pox-target" aria-label={label} aria-pressed={active} aria-busy={busy} disabled={busy || !sessionId} data-error={Boolean(error)} onClick={() => void select()}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="4"/><path d="M10 6h4" strokeLinecap="round"/><circle cx="12" cy="14" r="3" fill={active ? 'currentColor' : 'none'}/></svg>
          </Button>
        </span>
      </Tooltip>
      <span className="pox-announcement" role={error ? 'alert' : 'status'}>{error || (active ? t('chosen') : '')}</span>
    </span>;
  }
  function Panel() {
    const selection = React.useSyncExternalStore(subscribe, snapshot);
    const [settings, setSettings] = React.useState<PublicSettings | null>(null), [status, setStatus] = React.useState<Status | null>(null);
    const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [notice, setNotice] = React.useState(''), [url, setUrl] = React.useState('');
    const controller = React.useRef<AbortController | null>(null);
    const run = async (action: (signal: AbortSignal) => Promise<void>) => {
      controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
      setBusy(true); setError(''); setNotice('');
      try { await action(abort.signal); }
      catch (e) { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
      finally { if (!abort.signal.aborted) setBusy(false); }
    };
    const load = () => run(async signal => {
      const version = revision, value = await request<PublicSettings>('settings', undefined, signal);
      if (signal.aborted) return; setSettings(value); setUrl(''); if (version === revision) publish(value);
    });
    React.useEffect(() => {
      const abort = new AbortController(); void load();
      let timer: ReturnType<typeof setTimeout>;
      const poll = async () => {
        const version = revision;
        try {
          const value = await request<Status>('status', undefined, abort.signal);
          if (!abort.signal.aborted) { setStatus(value); if (version === revision) publish(value); }
        } catch (e) { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
        if (!abort.signal.aborted) timer = setTimeout(() => void poll(), 2500);
      };
      void poll();
      return () => { abort.abort(); controller.current?.abort(); clearTimeout(timer); };
    }, []);
    const field = (key: 'peerAddress' | 'advertiseHost' | 'bindHost' | 'port') => <label>{t(key)}<input type={key === 'port' ? 'number' : 'text'} min={key === 'port' ? 1024 : undefined} max={key === 'port' ? 65535 : undefined} value={settings?.[key] ?? ''} spellCheck={false} autoComplete="off" onChange={event => { const value = event.target.value; setUrl(''); setSettings(current => current && { ...current, [key]: key === 'port' ? Number(value) : value }); }}/></label>;
    const act = (action: string) => run(async signal => { await request('action', { action }, signal); });
    return <div className="pox">
      <h2>{t('title')}</h2><p>{t('subtitle')}</p>
      {!settings && <p role="status">{busy ? t('loading') : <button onClick={() => void load()}>{t('reload')}</button>}</p>}
      {settings && <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <section className="pox-card"><h3>{t('connection')}</h3>
          <label className="pox-toggle"><input type="checkbox" checked={settings.enabled} onChange={event => { const enabled = event.target.checked; setSettings(current => current && { ...current, enabled, ...(!enabled ? { takeover: false } : {}) }); }}/>{t('enabled')}</label>
          {field('peerAddress')}{field('advertiseHost')}{field('bindHost')}{field('port')}
          <p>{t('connectionHint')}</p>
          <button type="button" onClick={() => void run(async signal => { const value = await request<{ url: string }>('connection', {}, signal); if (!signal.aborted) setUrl(value.url); })}>{t('reveal')}</button>
          {url && <label>{t('secretHint')}<textarea readOnly rows={3} value={url} spellCheck={false} autoComplete="off"/></label>}
        </section>
        <section className="pox-card"><h3>{t('takeover')}</h3>
          <label>{t('target')}<input type="text" readOnly value={selection?.targetSession || t('none')}/></label><p>{t('targetHint')}</p>
          <button type="button" disabled={!selection?.targetSession} onClick={() => void run(async signal => { await choose('', signal); setSettings(current => current && { ...current, takeover: false }); })}>{t('clear')}</button>
          <label className="pox-toggle"><input type="checkbox" checked={settings.takeover} disabled={!settings.enabled || !selection?.targetSession} onChange={event => { const takeover = event.target.checked; setSettings(current => current && { ...current, takeover }); }}/>{t('takeoverSwitch')}</label>
          <p>{t('takeoverHint')}</p>
        </section>
        <div className="pox-actions"><button type="button" onClick={() => void run(async signal => {
          const { tokenSet: _, targetSession: _target, ...patch } = settings;
          const version = revision, value = await request<PublicSettings>('settings', patch, signal);
          if (signal.aborted) return; setSettings(value); setUrl(''); if (version === revision) publish(value); else await refresh(signal); setNotice(t('saved'));
        })}>{t('save')}</button><button type="button" onClick={() => void load()}>{t('reload')}</button></div>
        <section className="pox-card"><h3>{t('state')}</h3>
          <p role="status">{t(status?.listening ? 'listening' : 'stopped')} · {t(status?.ready ? 'connected' : status?.connected ? 'initializing' : 'disconnected')}</p>
          <dl>{([['model', status?.model], ['firmware', status?.rom], ['client', status?.clientVersion], ['mic', status?.mic], ['playing', status?.playing]] as const).map(([key, value]) => <React.Fragment key={key}><dt>{t(key)}</dt><dd>{value || '—'}</dd></React.Fragment>)}</dl>
          {status?.error && <p className="pox-error" role="alert">{status.error}</p>}
          <div className="pox-actions"><button type="button" onClick={() => void act('reconnect')}>{t('reconnect')}</button>{(['refresh', 'mic_on', 'mic_off', 'pause'] as const).map(action => <button type="button" key={action} disabled={!status?.ready} onClick={() => void act(action)}>{t(({ refresh: 'refresh', mic_on: 'micOn', mic_off: 'micOff', pause: 'pause' } as const)[action])}</button>)}</div>
        </section>
      </fieldset>}
      {status?.lastText && <section className="pox-card"><h3>{t('last')}</h3><p>{status.lastText}</p><dl><dt>{t('lastTarget')}</dt><dd>{status.lastSession}</dd><dt>{t('lastResult')}</dt><dd>{status.lastResult}</dd></dl></section>}
      {busy && <p role="status">{t('busy')}</p>}{error && <p className="pox-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    </div>;
  }
  ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); return () => style.remove(); });
  ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'plutocrown-open-xiaoai', order: 36, label: () => t('title'), locale: NS }, Panel));
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id: 'plutocrown-open-xiaoai' }, SettingsIcon));
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'plutocrown-open-xiaoai-target', order: 46 }, TargetButton));
}
