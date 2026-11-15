import MilocoSettingsGlyph from './icons/settings.svg?react';
import MilocoTargetGlyph from './icons/target.svg?react';
import css from './client.css' with { type: 'text' };
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
import * as React from 'react';
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import { ServerPanel } from './server-panel.js';
import type { ClientContext } from './client-types.js';
import type {
  AccountStatus,
  AuthorizationFlow,
  Settings,
  TargetSelection,
} from './types.js';
type PublicSettings = Omit<Settings, 'pushToken'> & {
  pushTokenSet: boolean;
};

const NS = 'plutocrown.miloco';

export const inject = ['slots', 'locale'];

function SettingsIcon({ size }: { size: number }) {
  return (
    <MilocoSettingsGlyph width={size} height={size} />
  );
}

export function apply(ctx: ClientContext) {
  ctx.effect(() => ctx.locale.register(NS, {
    zh: zh.ui,
    en: en.ui satisfies Record<keyof typeof zh.ui, string>,
  }));
  const t = ctx.locale.bind(NS);
  const request = async <T,>(
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> => {
    const response = await fetch(
      new URL(`api/plutocrown-miloco/${path}`, document.baseURI),
      {
        method: body === undefined ? 'GET' : 'POST',
        headers:
          body === undefined
            ? undefined
            : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
        cache: 'no-store',
      },
    );
    const value = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
    return value;
  };
  let selection: TargetSelection | null = null,
    revision = 0;
  const subscribers = new Set<() => void>();
  const publish = (value: TargetSelection) => {
    selection = {
      targetSession: value.targetSession,
      pushEnabled: value.pushEnabled,
    };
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
    const value = await request<TargetSelection>(
      'target',
      { sessionId },
      signal,
    );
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
            if (!abort.signal.aborted)
              setError(e instanceof Error ? e.message : String(e));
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
        if (!signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    };
    const label =
      error ||
      t(
        selected
          ? target?.pushEnabled
            ? 'selectedTarget'
            : 'targetOff'
          : 'setTarget',
      );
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
              <MilocoTargetGlyph />
            </Button>
          </span>
        </Tooltip>
        <span
          className="pcm-session-announcement"
          role={error ? 'alert' : 'status'}
        >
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
        if (!abort.signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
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
        const value = await request<PublicSettings>(
          'settings',
          undefined,
          signal,
        );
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
            setSettings(
              (value) => value && { ...value, [key]: event.target.value },
            );
            if (key === 'home') {
              setFlow(null);
              setPayload('');
              setAccount(null);
            }
          }}
        />
      </label>
    );
    const toggle = (
      key: 'readOnly' | 'pushEnabled',
      label: string,
      inverse = false,
    ) => (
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
        const result = await request<AccountStatus>(
          'auth/finish',
          submission,
          signal,
        );
        setAccount(result);
        setNotice(
          t(
            result.bound && result.authState !== 'degraded'
              ? 'authorized'
              : 'authSubmitted',
          ),
        );
      });
    return (
      <div className="pcm">
        <h2>{t('title')}</h2>
        <p>{t('subtitle')}</p>
        <ServerPanel request={request} t={t} />
        {!settings && (
          <p role="status">
            {busy ? t('loading') : <button onClick={load}>{t('retry')}</button>}
          </p>
        )}
        {settings && (
          <fieldset
            disabled={busy}
            className="pcm-fieldset"
          >
            <section className="pcm-card">
              <h3>{t('connection')}</h3>
              {textField('home', 'home')}
              <p className="pcm-hint">{t('homeHint')}</p>
              <p
                role="status"
                className={
                  account &&
                  (!account.connected || account.authState === 'degraded')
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
                      onChange={(
                        event: React.ChangeEvent<HTMLTextAreaElement>,
                      ) => setPayload(event.target.value)}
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
                <input
                  type="text"
                  readOnly
                  value={target?.targetSession || t('defaultTarget')}
                />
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
                    const {
                      pushTokenSet: _,
                      targetSession: _targetSession,
                      ...patch
                    } = settings;
                    const observed = revision;
                    const value = await request<PublicSettings>(
                      'settings',
                      patch,
                      signal,
                    );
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
      {
        name: 'conversation.session.header.utilities',
        id: 'plutocrown-miloco-target',
        order: 45,
      },
      SessionTargetButton,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register(
      { name: 'settings.section.icon', id: 'plutocrown-miloco' },
      SettingsIcon,
    ),
  );
}
