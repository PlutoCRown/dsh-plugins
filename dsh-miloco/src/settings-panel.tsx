import * as React from 'react';
import { EventMappingsPanel } from './event-mappings-panel.js';
import { DevicesPanel, HistoryPanel } from './records-panel.js';
import House from './icons/settings.svg?react';
import Refresh from './icons/refresh.svg?react';
import Check from './icons/check.svg?react';
import Controls from './icons/controls.svg?react';
import Bell from './icons/bell.svg?react';
import { ServerPanel, type Connection } from './server-panel.js';
import type {
  AccountStatus,
  AuthorizationFlow,
  Settings,
  TargetSelection,
} from './types.js';
import type { ServerStatus } from './server-types.js';

type PublicSettings = Omit<Settings, 'pushToken'> & {
  webhookUrl: string | null;
  gatewayStatus?: Record<string, { state: string; checkedAt: number }>;
};
type Step = 'server' | 'account';
interface Props {
  t(key: string): string;
  request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T>;
  target: TargetSelection | null;
  clearTarget(signal: AbortSignal): Promise<TargetSelection>;
  selectionRevision(): number;
  publish(value: TargetSelection): void;
}

function StepRow({
  number,
  done,
  title,
  summary,
  open,
  toggle,
  children,
}: {
  number: number;
  done: boolean;
  title: string;
  summary: string;
  open: boolean;
  toggle(): void;
  children: React.ReactNode;
}) {
  return (
    <section className="pcm-row">
      <h3>
        <button
          type="button"
          className="pcm-fold"
          aria-expanded={open}
          onClick={toggle}
        >
          <span className="pcm-index" data-done={done}>
            {done ? <Check /> : number}
          </span>
          <span>{title}</span>
          <span className="pcm-summary">{summary}</span>
        </button>
      </h3>
      <div className="pcm-content" hidden={!open}>
        {children}
      </div>
    </section>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'good' | 'warn' | 'on';
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-tone={tone}>{value}</dd>
    </div>
  );
}

function serviceState(server: ServerStatus, connected: boolean) {
  if (server.busy) return 'working';
  if (connected) return 'online';
  if (server.policy.mode === 'external') return 'offline';
  if (server.phase === 'failed') return 'failed';
  if (!server.installed) return 'missing';
  return server.running ? 'offline' : 'stopped';
}

function connectionHint(
  server: ServerStatus,
  connected: boolean,
  ready: boolean,
  expired: boolean,
) {
  if (server.busy) return 'working';
  if (connected) return expired ? 'renew' : ready ? 'ready' : 'bind';
  if (server.policy.mode === 'external') return 'external';
  if (server.running) return 'unreachable';
  return server.installed ? 'start' : 'connect';
}

export function SettingsPanel({
  request,
  t,
  target,
  clearTarget,
  selectionRevision,
  publish,
}: Props) {
  const [page, setPage] = React.useState<
    'setup' | 'devices' | 'history' | 'events'
  >('setup');
  const pushId = React.useId();
  const [settings, setSettings] = React.useState<PublicSettings | null>(null);
  const [server, setServer] = React.useState<ServerStatus | null>(null);
  const [account, setAccount] = React.useState<AccountStatus | null>(null);
  const [draft, edit] = React.useState<Connection | null>(null);
  const [step, setStep] = React.useState<Step | null | 'auto'>('auto');
  const [flow, setFlow] = React.useState<AuthorizationFlow | null>(null);
  const [payload, setPayload] = React.useState('');
  const [endpoint, setEndpoint] = React.useState<string | null>(null);
  const [restart, setRestart] = React.useState(false);
  const [showPush, setShowPush] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const serverGroup = React.useRef<HTMLDivElement>(null);
  const openServer = () => {
    setStep('server');
    serverGroup.current?.scrollIntoView({ block: 'start' });
  };
  const [checked, setChecked] = React.useState('');
  const controller = React.useRef<AbortController | null>(null);
  const polling = React.useRef<AbortController | null>(null);

  const run = async (
    action: (signal: AbortSignal) => Promise<void>,
    report: (message: string) => void = setError,
  ) => {
    if (controller.current) return;
    polling.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    report('');
    setNotice('');
    try {
      await action(abort.signal);
    } catch (e) {
      if (!abort.signal.aborted)
        report(e instanceof Error ? e.message : String(e));
    } finally {
      if (controller.current === abort) {
        controller.current = null;
        setBusy(false);
      }
    }
  };
  const resetAuth = () => {
    setFlow(null);
    setPayload('');
  };
  const readSettings = async (
    signal: AbortSignal,
    patch?: Partial<
      Pick<Settings, 'home' | 'pushEnabled' | 'readOnly' | 'eventMappings'>
    >,
  ) => {
    const observed = selectionRevision();
    const next = await request<PublicSettings>('settings', patch, signal);
    if (signal.aborted) return;
    if (settings && settings.home !== next.home) {
      resetAuth();
      setAccount(null);
      setEndpoint(null);
      setRestart(false);
    }
    setSettings(next);
    if (observed === selectionRevision()) publish(next);
  };
  const showAccount = (result: AccountStatus) => {
    setAccount(result);
    setChecked(
      new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    );
  };
  const checkAccount = async (signal: AbortSignal) => {
    const result = await request<AccountStatus>('status', undefined, signal);
    if (!signal.aborted) showAccount(result);
  };
  const refresh = async (signal: AbortSignal) => {
    const [next] = await Promise.all([
      request<ServerStatus>('server', undefined, signal),
      readSettings(signal),
    ]);
    if (signal.aborted) return;
    setServer(next);
    if (!next.busy) {
      if (next.running && (!server?.running || server.busy)) setRestart(false);
      await checkAccount(signal);
    }
  };
  React.useEffect(() => {
    void run(refresh);
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, []);
  React.useEffect(() => {
    if (busy || !server) return;
    const focus = () => {
      if (!flow && !draft && endpoint === null) void run(refresh);
    };
    const poll = async () => {
      if (document.hidden || controller.current || polling.current) return;
      const abort = new AbortController();
      polling.current = abort;
      try {
        const next = await request<ServerStatus>(
          'server',
          undefined,
          abort.signal,
        );
        if (abort.signal.aborted) return;
        if (!next.busy && (server.busy || next.running !== server.running)) {
          if (next.running) setRestart(false);
          await checkAccount(abort.signal);
          if (!abort.signal.aborted) setStep('auto');
        }
        if (!abort.signal.aborted) setServer(next);
      } catch (e) {
        if (!abort.signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (polling.current === abort) polling.current = null;
      }
    };
    const timer = window.setInterval(poll, server.busy ? 1500 : 15000);
    window.addEventListener('focus', focus);
    return () => {
      polling.current?.abort();
      clearInterval(timer);
      window.removeEventListener('focus', focus);
    };
  }, [server, busy, settings, flow, draft, endpoint]);

  const header = (
    <div className="pcm-heading">
      <h2>{t('title')}</h2>
      <div className="pcm-actions" hidden={page !== 'setup'}>
        {checked && (
          <span className="pcm-hint">
            {t('checked')} {checked}
          </span>
        )}
        <button type="button" onClick={() => void run(refresh)} disabled={busy}>
          <Refresh />
          {t(busy ? 'busy' : 'refresh')}
        </button>
      </div>
    </div>
  );
  const alert = error && (
    <p role="alert" className="pcm-error">
      {error}
    </p>
  );
  if (!server || !settings)
    return (
      <div className="pcm">
        {header}
        {alert || <p role="status">{t('loading')}</p>}
      </div>
    );

  const connection = draft ?? { policy: server.policy, home: settings.home };
  const { policy, home } = connection;
  const managed = server.policy.mode === 'managed';
  const policyChanged =
    policy.mode !== server.policy.mode ||
    policy.port !== server.policy.port ||
    policy.autoStart !== server.policy.autoStart;
  const changed = home !== settings.home || policyChanged;
  const connected = Boolean(account?.connected && (!managed || server.running));
  const expired = connected && account?.authState === 'degraded';
  const ready = Boolean(connected && account?.bound && !expired);
  const active =
    step === 'auto'
      ? !connected || server.busy
        ? 'server'
        : !ready
          ? 'account'
          : null
      : step;
  const toggle = (key: Step) => setStep(active === key ? null : key);
  const webhook =
    endpoint ??
    settings.webhookUrl ??
    `${window.location.origin}/plutocrown-miloco/webhook`;
  const pushing = target?.pushEnabled ?? settings.pushEnabled;
  const currentTarget = target?.targetSession ?? settings.targetSession;
  const serviceKey = serviceState(server, connected);
  const accountKey = !connected
    ? 'unknown'
    : expired
      ? 'expired'
      : ready
        ? 'bound'
        : 'unbound';
  const progress = connectionHint(server, connected, ready, expired);
  const pushKey = !pushing
    ? 'off'
    : restart
      ? 'restart'
      : settings.webhookUrl
        ? 'configured'
        : 'pending';
  const pushOpen = showPush || (pushing && (!settings.webhookUrl || restart));
  const saveConnection = () =>
    run(async (signal) => {
      if (home !== settings.home) await readSettings(signal, { home });
      if (policyChanged)
        setServer(await request<ServerStatus>('server', policy, signal));
      edit(null);
      resetAuth();
      setStep('auto');
      await checkAccount(signal);
    });
  const authorize = () =>
    run(async (signal) => {
      resetAuth();
      setStep('account');
      setFlow(await request<AuthorizationFlow>('auth/start', {}, signal));
    });
  const finish = () =>
    run(async (signal) => {
      if (!flow) return;
      const submission = { flowId: flow.id, payload };
      resetAuth();
      const result = await request<AccountStatus>(
        'auth/finish',
        submission,
        signal,
      );
      showAccount(result);
      if (result.bound && result.authState !== 'degraded') setStep('auto');
      else setNotice(t('authSubmitted'));
    });
  const configure = () =>
    run(async (signal) => {
      const result = await request<{ restartRequired: boolean }>(
        'webhook',
        { webhookUrl: webhook },
        signal,
      );
      if (result.restartRequired) {
        if (managed && server.running) setRestart(true);
        else setNotice(t(managed ? 'restartStopped' : 'restartExternal'));
      }
      await readSettings(signal);
      setEndpoint(null);
    });
  return (
    <div className="pcm">
      {header}
      <div className="pcm-modes pcm-pages" role="group" aria-label={t('title')}>
        {(['setup', 'devices', 'history', 'events'] as const).map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={page === item}
            onClick={() => setPage(item)}
          >
            {t(item)}
          </button>
        ))}
      </div>
      {(page === 'devices' || page === 'history') &&
        (!connected ? (
          <p role="status">{t('firstConnect')}</p>
        ) : page === 'devices' ? (
          <DevicesPanel key={settings.home} t={t} request={request} />
        ) : (
          <HistoryPanel key={settings.home} t={t} request={request} />
        ))}
      <div hidden={page !== 'events'}>
        <EventMappingsPanel
          t={t}
          mappings={settings.eventMappings}
          gatewayStatus={settings.gatewayStatus}
          busy={busy}
          save={(eventMappings, done, report) =>
            void run(async (signal) => {
              await readSettings(signal, { eventMappings });
              if (!signal.aborted) done();
            }, report)
          }
        />
      </div>
      <div hidden={page !== 'setup'}>
        <section
          className="pcm-overview"
          data-ready={ready}
          aria-label={t('overview')}
        >
          <div className="pcm-lead">
            <span className="pcm-home">
              <House width={26} height={26} />
            </span>
            <div role="status">
              <h3>{t(progress)}</h3>
              <p>
                {server.busy
                  ? server.message || t('busy')
                  : t(progress + 'Hint')}
              </p>
            </div>
          </div>
          <dl className="pcm-metrics">
            <Metric
              label={t('serverTitle')}
              value={t(serviceKey)}
              tone={
                connected
                  ? 'good'
                  : ['offline', 'failed'].includes(serviceKey)
                    ? 'warn'
                    : undefined
              }
            />
            <Metric
              label={t('account')}
              value={t(accountKey)}
              tone={expired ? 'warn' : ready ? 'good' : undefined}
            />
            <Metric
              label={t('mode')}
              value={t(settings.readOnly ? 'readOnly' : 'write')}
              tone={settings.readOnly ? undefined : 'on'}
            />
            <Metric
              label={t('push')}
              value={t(pushKey)}
              tone={
                pushing
                  ? restart || !settings.webhookUrl
                    ? 'warn'
                    : 'on'
                  : undefined
              }
            />
          </dl>
        </section>
        {alert}
        {notice && <p role="status">{notice}</p>}
        <fieldset disabled={busy} className="pcm-fieldset">
          <h3 className="pcm-group">{t('setup')}</h3>
          <div className="pcm-card" ref={serverGroup}>
            <StepRow
              number={1}
              title={t('serverStep')}
              done={connected}
              summary={
                changed
                  ? t('unsaved')
                  : managed
                    ? t('managed') + ' · ' + server.policy.port
                    : t('serverExternal')
              }
              open={active === 'server'}
              toggle={() => toggle('server')}
            >
              <ServerPanel
                server={server}
                t={t}
                value={connection}
                edit={edit}
                changed={changed}
                connected={connected}
                save={saveConnection}
                check={() =>
                  void run(async (signal) => {
                    await checkAccount(signal);
                    setStep('auto');
                  })
                }
                act={(action) =>
                  void run(async (signal) => {
                    const next = await request<ServerStatus>(
                      'server/action',
                      { action },
                      signal,
                    );
                    setServer(next);
                    setStep('auto');
                    resetAuth();
                    setAccount(null);
                    if (!next.busy) {
                      if (next.running) setRestart(false);
                      await checkAccount(signal);
                    }
                  })
                }
              />
            </StepRow>
            <StepRow
              number={2}
              title={t('accountStep')}
              done={ready}
              summary={t(connected ? accountKey : 'firstConnect')}
              open={active === 'account'}
              toggle={() => toggle('account')}
            >
              {!connected || changed ? (
                <button type="button" onClick={openServer}>
                  {t(changed ? 'firstSave' : 'firstConnect')}
                </button>
              ) : flow ? (
                <div className="pcm-auth">
                  <a
                    className="pcm-primary"
                    href={flow.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                  >
                    {t('openAuthorization')}
                  </a>
                  <p>{t('authHint')}</p>
                  <label className="pcm-field">
                    {t('authPayload')}
                    <textarea
                      value={payload}
                      rows={3}
                      maxLength={16384}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={t('authPlaceholder')}
                      onChange={(e) => setPayload(e.target.value)}
                    />
                  </label>
                  <div className="pcm-actions">
                    <button
                      type="button"
                      className="pcm-primary"
                      disabled={!payload.trim()}
                      onClick={finish}
                    >
                      {t('finishAuthorization')}
                    </button>
                    <button type="button" onClick={authorize}>
                      {t('newLink')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p>{t(ready ? 'boundHint' : 'authIntro')}</p>
                  <button
                    type="button"
                    className="pcm-primary"
                    onClick={authorize}
                  >
                    {t(account?.bound ? 'reauthorize' : 'authorize')}
                  </button>
                </>
              )}
            </StepRow>
          </div>
          <h3 className="pcm-group">{t('optional')}</h3>
          <div className="pcm-card">
            <label className="pcm-option pcm-row">
              <Controls />
              <span>
                {t('allowWrites')}
                <small>{t('modeHint')}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={!settings.readOnly}
                onChange={(e) => {
                  const readOnly = !e.target.checked;
                  void run((signal) => readSettings(signal, { readOnly }));
                }}
              />
            </label>
            <section className="pcm-row">
              <div className="pcm-option">
                <Bell />
                <span>
                  <label htmlFor={pushId}>{t('enablePush')}</label>
                  <small>
                    {t('target')} · {currentTarget || t('defaultTarget')}
                  </small>
                </span>
                {(!pushing || (settings.webhookUrl && !restart)) && (
                  <button
                    type="button"
                    className="pcm-link"
                    aria-expanded={pushOpen}
                    onClick={() => setShowPush(!showPush)}
                  >
                    {t(pushOpen ? 'collapse' : 'pushSettings')}
                  </button>
                )}
                <input
                  id={pushId}
                  type="checkbox"
                  role="switch"
                  checked={pushing}
                  onChange={(e) => {
                    const pushEnabled = e.target.checked;
                    setShowPush(false);
                    void run((signal) => readSettings(signal, { pushEnabled }));
                  }}
                />
              </div>
              {pushOpen && (
                <div className="pcm-content">
                  <p>{t('targetHint')}</p>
                  <button type="button" onClick={() => setPage('events')}>
                    {t('events')}
                  </button>
                  {currentTarget && (
                    <button
                      type="button"
                      onClick={() =>
                        void run(async (signal) => {
                          await clearTarget(signal);
                        })
                      }
                    >
                      {t('clearTarget')}
                    </button>
                  )}
                  {pushing && (
                    <>
                      <label className="pcm-field">
                        {t('webhook')}
                        <input
                          type="url"
                          value={webhook}
                          autoComplete="off"
                          spellCheck={false}
                          onChange={(e) => setEndpoint(e.target.value)}
                        />
                        <span className="pcm-hint">{t('adapterHint')}</span>
                      </label>
                      {webhook !== settings.webhookUrl &&
                        (changed || (managed && !server.installed) ? (
                          <button type="button" onClick={openServer}>
                            {t(changed ? 'firstSave' : 'firstConnect')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="pcm-primary"
                            disabled={!webhook.trim() || server.busy}
                            onClick={configure}
                          >
                            {t('adapter')}
                          </button>
                        ))}
                      {restart && <p role="status">{t('restartManaged')}</p>}
                      {restart && (
                        <button type="button" onClick={openServer}>
                          {t('manage')}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </section>
          </div>
        </fieldset>
      </div>
    </div>
  );
}
