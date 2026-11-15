import * as React from 'react';
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import { ServerPanel, serverZh, serverEn } from './server-panel.js';
import type { ClientContext } from './client-types.js';
import type { AccountStatus, AuthorizationFlow, Settings, TargetSelection } from './types.js';
type PublicSettings = Omit<Settings, 'pushToken'> & {
  pushTokenSet: boolean;
};
const zh = {
  ...serverZh,
  title: 'Miloco 米家',
  subtitle: '将米家设备和自动化接入当前 DSH，供各会话使用。',
  connection: '本机 Miloco 与米家账号',
  home: 'Miloco 数据目录',
  homeHint: '填写含 config.json 和 miloco.db 的目录。修改目录后先保存设置，再进行授权。',
  account: '账号状态',
  accountUnknown: '尚未检查账号状态',
  authorize: '获取小米授权链接',
  reauthorize: '重新授权',
  openAuthorization: '打开小米官方授权页 ↗',
  authHint:
    '在小米官方页面登录并授权，将回调页面显示的完整授权码粘贴到下方。授权码只用于本次绑定。',
  authPayload: '授权码',
  authPlaceholder: '粘贴小米回调页面显示的完整授权码',
  finishAuthorization: '完成绑定',
  authorized: '米家授权已完成。',
  authSubmitted: '授权已提交，请检查账号状态确认结果。',
  authReady: '授权入口已准备好，请打开小米官方授权页。',
  mode: '设备控制',
  allowWrites: '允许修改设备和米家自动化',
  modeHint: '默认只读。开启后，Agent 可执行已获用户授权的设备动作和既有自动化修改。',
  push: '设备事件',
  enablePush: '接收 Miloco 事件',
  target: 'Miloco 主会话',
  targetHint:
    '打开目标对话，点击右上角的米家图标即可设为主会话。事件保留 Miloco 来源；推送总开关仍在此处管理。',
  setTarget: '设为 Miloco 主会话',
  selectedTarget: '当前是 Miloco 主会话',
  targetSaved: '已设为 Miloco 主会话',
  targetOff: '当前是 Miloco 主会话；事件推送已关闭',
  defaultTarget: '独立米家事件会话',
  clearTarget: '使用独立事件会话',
  webhook: 'DSH 推送地址',
  adapterHint:
    '配置后由 Miloco 直接向 DSH 推送事件，关闭页面后仍能工作。保留原配置备份，重启 Miloco 后生效；远程部署见 README。',
  adapter: '配置本机事件推送',
  check: '检查连接',
  save: '保存设置',
  saved: '设置已保存。',
  loading: '正在读取设置…',
  retry: '重新读取',
  busy: '正在处理…',
  guide: '使用方式',
  guideText:
    '在普通会话中加载 miloco-devices 或 mihome-automation 技能，即可查询米家设备或自动化。米家 App 自动化与 Miloco 内部规则分别管理。',
};
const en = {
  ...serverEn,
  title: 'Miloco · Mi Home',
  subtitle: 'Connect Mi Home devices and automations for use across DSH conversations.',
  connection: 'Local Miloco and Mi Home account',
  home: 'Miloco data directory',
  homeHint:
    'The directory containing config.json and miloco.db. Save directory changes before authorizing.',
  account: 'Account status',
  accountUnknown: 'Account status has not been checked',
  authorize: 'Get Xiaomi authorization link',
  reauthorize: 'Authorize again',
  openAuthorization: 'Open official Xiaomi authorization page ↗',
  authHint:
    'Sign in and authorize on the official Xiaomi page, then paste the complete code from the redirect page below. The code is used only for this binding.',
  authPayload: 'Authorization code',
  authPlaceholder: 'Paste the complete code from the Xiaomi redirect page',
  finishAuthorization: 'Complete binding',
  authorized: 'Mi Home authorization completed.',
  authSubmitted: 'Authorization submitted. Check the account status to confirm the result.',
  authReady: 'The link is ready. Open the official Xiaomi authorization page.',
  mode: 'Device control',
  allowWrites: 'Allow device and automation changes',
  modeHint:
    'Read-only by default. Enable to perform device actions and existing automation changes authorized by the user.',
  push: 'Device events',
  enablePush: 'Receive Miloco events',
  target: 'Miloco main conversation',
  targetHint:
    'Open a conversation and use its Mi Home icon in the upper-right corner to select it. Events retain their source. The push switch remains here.',
  setTarget: 'Use as the Miloco main conversation',
  selectedTarget: 'This is the Miloco main conversation',
  targetSaved: 'Miloco main conversation saved',
  targetOff: 'This is the Miloco main conversation; event push is off',
  defaultTarget: 'Separate Mi Home event conversation',
  clearTarget: 'Use a separate event conversation',
  webhook: 'DSH webhook URL',
  adapterHint:
    'Miloco sends events directly to DSH, even when this page is closed. The original configuration is backed up. Restart Miloco afterwards; see the README for remote deployment.',
  adapter: 'Configure local event push',
  check: 'Check connection',
  save: 'Save settings',
  saved: 'Settings saved.',
  loading: 'Loading settings…',
  retry: 'Reload',
  busy: 'Working…',
  guide: 'Getting started',
  guideText:
    'Load miloco-devices or mihome-automation in a regular conversation to query Mi Home devices or automations. Mi Home App automations are separate from Miloco internal rules.',
};
const css = `
.pcm-session-control{display:inline-flex;align-items:center}.pcm-session-target{width:28px;padding:0;flex:none;color:var(--dsw-alias-label-secondary)}.pcm-session-target[aria-pressed=true]{color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-bg-module-platform)}.pcm-session-target[data-error=true]{color:var(--dsw-alias-state-error-primary)}.pcm-session-announcement{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.pcm{max-width:760px;color:var(--dsw-alias-label-primary);padding-bottom:32px}.pcm *{box-sizing:border-box}.pcm h2{font-size:24px;margin:0 0 8px}.pcm p{color:var(--dsw-alias-label-secondary);line-height:1.65;margin:8px 0;font-size:14px}.pcm-card{border:.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-settings-card-fill);border-radius:var(--dsw-radius-xl);padding:20px;margin-top:16px}.pcm h3{font-size:16px;margin:0 0 16px}.pcm-field{display:grid;gap:7px;margin:14px 0;font-size:14px}.pcm input[type=text],.pcm input[type=url],.pcm input[type=number],.pcm select,.pcm textarea{width:100%;font:inherit;color:inherit;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:10px 12px}.pcm-toggle{display:flex;align-items:center;gap:10px;font-size:14px;line-height:1.5}.pcm input[type=checkbox]{accent-color:var(--dsw-alias-state-business-primary);width:17px;height:17px}.pcm-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}.pcm button{font:inherit;font-size:14px;cursor:pointer;color:inherit;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:9px 15px}.pcm button:disabled{opacity:.5;cursor:default}.pcm button:hover:enabled{background:var(--dsw-alias-interactive-bg-hover)}.pcm .pcm-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:transparent}.pcm input:focus-visible,.pcm textarea:focus-visible,.pcm a:focus-visible,.pcm button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:3px}.pcm-notice{padding:12px 14px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);white-space:pre-wrap;overflow-wrap:anywhere;margin-top:16px}.pcm-error{color:var(--dsw-alias-state-error-primary)}.pcm textarea{resize:vertical;min-height:100px}.pcm a{color:var(--dsw-alias-state-business-primary);text-decoration:underline;text-underline-offset:3px;overflow-wrap:anywhere}.pcm-authorization{margin-top:16px;padding-top:12px;border-top:.5px solid var(--dsw-alias-settings-card-stroke)}.pcm .pcm-hint{font-size:12px;color:var(--dsw-alias-label-tertiary)}@media(max-width:600px){.pcm-card{padding:16px}.pcm input[type=text],.pcm input[type=url],.pcm input[type=number],.pcm select,.pcm textarea{font-size:16px}.pcm h2{font-size:21px}}
`;
const NS = 'plutocrown.miloco';

export const inject = ['slots', 'locale'];

function SettingsIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 7.25 8 2l6 5.25V14H2Z" />
      <circle cx="8" cy="10" r="1" />
      <path d="M5.5 8.25a3.5 3.5 0 0 0 0 3.5m5-3.5a3.5 3.5 0 0 1 0 3.5" />
    </svg>
  );
}

export function apply(ctx: ClientContext) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }));
  const t = ctx.locale.bind(NS);
  const request = async <T,>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> => {
    const response = await fetch(new URL(`api/plutocrown-miloco/${path}`, document.baseURI), {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      cache: 'no-store',
    });
    const value = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
    return value;
  };
  let selection: TargetSelection | null = null,
    revision = 0;
  const subscribers = new Set<() => void>();
  const publish = (value: TargetSelection) => {
    selection = { targetSession: value.targetSession, pushEnabled: value.pushEnabled };
    revision++;
    for (const listener of subscribers) listener();
  };
  const subscribe = (listener: () => void) => {
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  };
  const snapshot = () => selection;
  const refreshTarget = async (signal: AbortSignal) => {
    const observed = revision;
    const value = await request<TargetSelection>('target', undefined, signal);
    if (!signal.aborted && observed === revision) publish(value);
  };
  const setTarget = async (sessionId: string, signal: AbortSignal) => {
    revision++;
    const value = await request<TargetSelection>('target', { sessionId }, signal);
    publish(value);
    return value;
  };
  function SessionTargetButton({ sessionId }: { sessionId: string }) {
    const target = React.useSyncExternalStore(subscribe, snapshot);
    const [busy, setBusy] = React.useState(false),
      [error, setError] = React.useState('');
    const lifetime = React.useRef<AbortController | null>(null);
    const selected = target?.targetSession === sessionId;
    React.useEffect(() => {
      const abort = new AbortController();
      lifetime.current = abort;
      setBusy(false);
      setError('');
      const refresh = () => {
        void refreshTarget(abort.signal)
          .then(() => {
            if (!abort.signal.aborted) setError('');
          })
          .catch((e) => {
            if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e));
          });
      };
      refresh();
      window.addEventListener('focus', refresh);
      return () => {
        abort.abort();
        window.removeEventListener('focus', refresh);
      };
    }, [sessionId]);
    const choose = async () => {
      if (busy || selected || !lifetime.current) return;
      const signal = lifetime.current.signal;
      setBusy(true);
      setError('');
      try {
        await setTarget(sessionId, signal);
      } catch (e) {
        if (!signal.aborted) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    };
    const label =
      error || t(selected ? (target?.pushEnabled ? 'selectedTarget' : 'targetOff') : 'setTarget');
    return (
      <span className="pcm-session-control">
        <Tooltip label={label} side="bottom" align="end" portal>
          <span className="pcm-session-control">
            <Button
              type="button"
              size="sm"
              className="pcm-session-target"
              aria-label={label}
              aria-pressed={selected}
              aria-busy={busy}
              disabled={busy || !sessionId}
              data-error={Boolean(error)}
              onClick={() => void choose()}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <path d="m3 10 9-7 9 7v10H3Z" strokeLinejoin="round" />
                <circle cx="12" cy="13" r="2" fill={selected ? 'currentColor' : 'none'} />
                <path d="M8 17a5.7 5.7 0 0 1 0-8m8 0a5.7 5.7 0 0 1 0 8" strokeLinecap="round" />
              </svg>
            </Button>
          </span>
        </Tooltip>
        <span className="pcm-session-announcement" role={error ? 'alert' : 'status'}>
          {error || (selected ? t('targetSaved') : '')}
        </span>
      </span>
    );
  }
  function Panel() {
    const target = React.useSyncExternalStore(subscribe, snapshot);
    const [settings, setSettings] = React.useState<PublicSettings | null>(null);
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState('');
    const [error, setError] = React.useState('');
    const [account, setAccount] = React.useState<AccountStatus | null>(null);
    const [flow, setFlow] = React.useState<AuthorizationFlow | null>(null);
    const [payload, setPayload] = React.useState('');
    const savedHome = React.useRef('');
    const [webhook, setWebhook] = React.useState(
      `${window.location.origin}/plutocrown-miloco/webhook`,
    );
    const controller = React.useRef<AbortController | null>(null);
    const run = async (action: (signal: AbortSignal) => Promise<void>) => {
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      setBusy(true);
      setError('');
      setNotice('');
      try {
        await action(abort.signal);
      } catch (e) {
        if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!abort.signal.aborted) setBusy(false);
      }
    };
    const checkAccount = async (signal: AbortSignal) => {
      const status = await request<AccountStatus>('status', undefined, signal);
      setAccount(status);
      return status;
    };
    const load = () =>
      run(async (signal) => {
        const observed = revision;
        const value = await request<PublicSettings>('settings', undefined, signal);
        savedHome.current = value.home;
        setSettings(value);
        if (observed === revision) publish(value);
        await checkAccount(signal);
      });
    React.useEffect(() => {
      void load();
      return () => controller.current?.abort();
    }, []);
    const textField = (key: 'home', label: string) => (
      <label className="pcm-field">
        {t(label)}
        <input
          type="text"
          value={settings?.[key] ?? ''}
          spellCheck={false}
          autoComplete="off"
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
            setSettings((value) => value && { ...value, [key]: event.target.value });
            if (key === 'home') {
              setFlow(null);
              setPayload('');
              setAccount(null);
            }
          }}
        />
      </label>
    );
    const toggle = (key: 'readOnly' | 'pushEnabled', label: string, inverse = false) => (
      <label className="pcm-toggle">
        <input
          type="checkbox"
          checked={inverse ? !settings?.[key] : Boolean(settings?.[key])}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
            setSettings(
              (value) =>
                value && {
                  ...value,
                  [key]: inverse ? !event.target.checked : event.target.checked,
                },
            )
          }
        />
        {t(label)}
      </label>
    );
    const homeChanged = settings?.home !== savedHome.current;
    const startAuthorization = () =>
      run(async (signal) => {
        setFlow(null);
        setPayload('');
        setFlow(await request<AuthorizationFlow>('auth/start', {}, signal));
        setNotice(t('authReady'));
      });
    const finishAuthorization = () =>
      run(async (signal) => {
        if (!flow) return;
        const submission = { flowId: flow.id, payload };
        setPayload('');
        setFlow(null);
        const result = await request<AccountStatus>('auth/finish', submission, signal);
        setAccount(result);
        setNotice(
          t(result.bound && result.authState !== 'degraded' ? 'authorized' : 'authSubmitted'),
        );
      });
    return (
      <div className="pcm">
        <h2>{t('title')}</h2>
        <p>{t('subtitle')}</p>
        <ServerPanel request={request} t={t} />
        {!settings && (
          <p role="status">{busy ? t('loading') : <button onClick={load}>{t('retry')}</button>}</p>
        )}
        {settings && (
          <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <section className="pcm-card">
              <h3>{t('connection')}</h3>
              {textField('home', 'home')}
              <p className="pcm-hint">{t('homeHint')}</p>
              <p
                role="status"
                className={
                  account && (!account.connected || account.authState === 'degraded')
                    ? 'pcm-error'
                    : undefined
                }
              >{`${t('account')}：${account?.message ?? t('accountUnknown')}`}</p>
              <div className="pcm-actions">
                <button
                  type="button"
                  disabled={homeChanged}
                  onClick={() =>
                    void run(async (signal) => {
                      await checkAccount(signal);
                    })
                  }
                >
                  {t('check')}
                </button>
                <button
                  type="button"
                  disabled={homeChanged}
                  onClick={() => void startAuthorization()}
                >
                  {t(account?.bound ? 'reauthorize' : 'authorize')}
                </button>
              </div>
              {flow && (
                <div className="pcm-authorization">
                  <p>
                    <a
                      href={flow.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      referrerPolicy="no-referrer"
                    >
                      {t('openAuthorization')}
                    </a>
                  </p>
                  <p className="pcm-hint">{t('authHint')}</p>
                  <label className="pcm-field">
                    {t('authPayload')}
                    <textarea
                      value={payload}
                      rows={4}
                      maxLength={16384}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={t('authPlaceholder')}
                      onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) =>
                        setPayload(event.target.value)
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="pcm-primary"
                    disabled={!payload.trim() || homeChanged}
                    onClick={() => void finishAuthorization()}
                  >
                    {t('finishAuthorization')}
                  </button>
                </div>
              )}
            </section>
            <section className="pcm-card">
              <h3>{t('mode')}</h3>
              {toggle('readOnly', 'allowWrites', true)}
              <p className="pcm-hint">{t('modeHint')}</p>
            </section>
            <section className="pcm-card">
              <h3>{t('push')}</h3>
              {toggle('pushEnabled', 'enablePush')}
              <label className="pcm-field">
                {t('target')}
                <input type="text" readOnly value={target?.targetSession || t('defaultTarget')} />
              </label>
              <p className="pcm-hint">{t('targetHint')}</p>
              <button
                type="button"
                disabled={!target?.targetSession}
                onClick={() =>
                  void run(async (signal) => {
                    await setTarget('', signal);
                  })
                }
              >
                {t('clearTarget')}
              </button>
              <label className="pcm-field">
                {t('webhook')}
                <input
                  type="url"
                  value={webhook}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    setWebhook(event.target.value)
                  }
                />
              </label>
              <p className="pcm-hint">{t('adapterHint')}</p>
              <button
                type="button"
                onClick={() =>
                  void run(async (signal) => {
                    const result = await request<{
                      message?: string;
                    }>('webhook', { webhookUrl: webhook }, signal);
                    setNotice(result.message ?? '');
                  })
                }
              >
                {t('adapter')}
              </button>
            </section>
            <div className="pcm-actions">
              <button
                type="button"
                className="pcm-primary"
                onClick={() =>
                  void run(async (signal) => {
                    const { pushTokenSet: _, targetSession: _targetSession, ...patch } = settings;
                    const observed = revision;
                    const value = await request<PublicSettings>('settings', patch, signal);
                    if (savedHome.current !== value.home) {
                      setFlow(null);
                      setPayload('');
                    }
                    savedHome.current = value.home;
                    setSettings(value);
                    if (observed === revision) publish(value);
                    else await refreshTarget(signal);
                    setNotice(t('saved'));
                    await checkAccount(signal);
                  })
                }
              >
                {t('save')}
              </button>
            </div>
          </fieldset>
        )}
        {busy && settings && <p role="status">{t('busy')}</p>}
        {error && (
          <div className="pcm-notice pcm-error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="pcm-notice" role="status">
            {notice}
          </div>
        )}
        <section className="pcm-card">
          <h3>{t('guide')}</h3>
          <p>{t('guideText')}</p>
        </section>
      </div>
    );
  }
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'plutocrown-miloco',
        order: 35,
        label: () => t('title'),
        locale: NS,
      },
      Panel,
    ),
  );
  ctx.slots.inject('conversation.session.header.utilities', () =>
    ctx.slots.register(
      { name: 'conversation.session.header.utilities', id: 'plutocrown-miloco-target', order: 45 },
      SessionTargetButton,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: 'plutocrown-miloco' }, SettingsIcon),
  );
}
