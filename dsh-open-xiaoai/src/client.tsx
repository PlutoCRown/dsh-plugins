import SpeakerSettingsGlyph from './icons/settings.svg?react';
import SpeakerTargetGlyph from './icons/target.svg?react';
import css from './client.css' with { type: 'text' };
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
import * as React from 'react';
import { Button, Input, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ClientContext } from './client-types.js';
import type {
  PublicSettings,
  Selection,
  InputStatus,
  TransportStatus,
} from './types.js';

type Status = TransportStatus & InputStatus & Selection;

const NS = 'plutocrown.open-xiaoai';
export const inject = ['slots', 'locale'];
function SettingsIcon({ size }: { size: number }) {
  return (
    <SpeakerSettingsGlyph width={size} height={size} />
  );
}
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, {
    zh: zh.ui,
    en: en.ui satisfies Record<keyof typeof zh.ui, string>,
  }));
  const t = ctx.locale.bind(NS);
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  async function request<T>(
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetch(
      new URL(`api/plutocrown-open-xiaoai/${path}`, document.baseURI),
      {
        method: body === undefined ? 'GET' : 'POST',
        cache: 'no-store',
        headers:
          body === undefined
            ? undefined
            : { 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: signal
          ? AbortSignal.any([signal, lifetime.signal])
          : lifetime.signal,
      },
    );
    const value = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    return value;
  }
  let selected: Selection | null = null,
    revision = 0;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const snapshot = () => selected;
  const publish = (value: Selection) => {
    selected = { targetSession: value.targetSession, takeover: value.takeover };
    revision++;
    for (const listener of listeners) listener();
  };
  async function refresh(signal: AbortSignal) {
    const version = revision,
      value = await request<Selection>('target', undefined, signal);
    if (version === revision && !signal.aborted) publish(value);
  }
  async function choose(sessionId: string, signal: AbortSignal) {
    revision++;
    const value = await request<Selection>('target', { sessionId }, signal);
    if (!signal.aborted) publish(value);
  }
  function TargetButton({ sessionId }: { sessionId: string }) {
    const selection = React.useSyncExternalStore(subscribe, snapshot);
    const [busy, setBusy] = React.useState(false),
      [error, setError] = React.useState('');
    const controller = React.useRef<AbortController | null>(null);
    const active = selection?.targetSession === sessionId;
    React.useEffect(() => {
      const abort = new AbortController();
      controller.current = abort;
      setBusy(false);
      setError('');
      const load = () => {
        void refresh(abort.signal).catch((e) => {
          if (!abort.signal.aborted)
            setError(String(e instanceof Error ? e.message : e));
        });
      };
      load();
      window.addEventListener('focus', load);
      return () => {
        abort.abort();
        window.removeEventListener('focus', load);
      };
    }, [sessionId]);
    const select = async () => {
      if (busy || active || !controller.current) return;
      const signal = controller.current.signal;
      setBusy(true);
      setError('');
      try {
        await choose(sessionId, signal);
      } catch (e) {
        if (!signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    };
    const label =
      error ||
      t(active ? (selection?.takeover ? 'chosen' : 'chosenOff') : 'choose');
    return (
      <span className="pox-target-anchor">
        <Tooltip label={label} side="bottom" align="end" portal>
          <span className="pox-target-anchor">
            <Button
              type="button"
              size="sm"
              className="pox-target"
              aria-label={label}
              aria-pressed={active}
              aria-busy={busy}
              disabled={busy || !sessionId}
              data-error={Boolean(error)}
              onClick={() => void select()}
            >
              <SpeakerTargetGlyph />
            </Button>
          </span>
        </Tooltip>
        <span className="pox-announcement" role={error ? 'alert' : 'status'}>
          {error || (active ? t('chosen') : '')}
        </span>
      </span>
    );
  }
  function Panel() {
    const selection = React.useSyncExternalStore(subscribe, snapshot);
    const [settings, setSettings] = React.useState<PublicSettings | null>(null),
      [status, setStatus] = React.useState<Status | null>(null);
    const [busy, setBusy] = React.useState(false),
      [error, setError] = React.useState(''),
      [notice, setNotice] = React.useState(''),
      [url, setUrl] = React.useState('');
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
    const load = () =>
      run(async (signal) => {
        const version = revision,
          value = await request<PublicSettings>('settings', undefined, signal);
        if (signal.aborted) return;
        setSettings(value);
        setUrl('');
        if (version === revision) publish(value);
      });
    React.useEffect(() => {
      const abort = new AbortController();
      void load();
      let timer: ReturnType<typeof setTimeout>;
      const poll = async () => {
        const version = revision;
        try {
          const value = await request<Status>(
            'status',
            undefined,
            abort.signal,
          );
          if (!abort.signal.aborted) {
            setStatus(value);
            if (version === revision) publish(value);
          }
        } catch (e) {
          if (!abort.signal.aborted)
            setError(e instanceof Error ? e.message : String(e));
        }
        if (!abort.signal.aborted) timer = setTimeout(() => void poll(), 2500);
      };
      void poll();
      return () => {
        abort.abort();
        controller.current?.abort();
        clearTimeout(timer);
      };
    }, []);
    const fieldPrefix = React.useId();
    const field = (
      key: 'peerAddress' | 'advertiseHost' | 'bindHost' | 'port',
    ) => (
      <div className="pox-row">
        <div className="pox-row-text">
          <label htmlFor={`${fieldPrefix}-${key}`}>{t(key)}</label>
        </div>
        <div className="pox-control">
          <Input
            id={`${fieldPrefix}-${key}`}
            type={key === 'port' ? 'number' : 'text'}
            min={key === 'port' ? 1024 : undefined}
            max={key === 'port' ? 65535 : undefined}
            value={settings?.[key] ?? ''}
            disabled={busy}
            spellCheck={false}
            autoComplete="off"
            onChange={event => {
              const value = event.target.value;
              setUrl('');
              setSettings(current => current && {
                ...current,
                [key]: key === 'port' ? Number(value) : value,
              });
            }}
          />
        </div>
      </div>
    );
    const act = (action: string) =>
      run(async (signal) => {
        await request('action', { action }, signal);
      });
    return (
      <div className="pox">
        <p className="pox-intro">{t('subtitle')}</p>
        {!settings && (
          <p role="status">
            {busy ? (
              t('loading')
            ) : (
              <Button variant="outline" size="sm" onClick={() => void load()}>{t('reload')}</Button>
            )}
          </p>
        )}
        {settings && (
          <fieldset
            disabled={busy}
            className="pox-fieldset"
          >
            <section className="pox-group">
              <h3>{t('connection')}</h3>
              <div className="pox-row">
                <span className="pox-row-text">{t('enabled')}</span>
                <Switch
                  checked={settings.enabled}
                  label={t('enabled')}
                  disabled={busy}
                  onChange={(enabled) => {
                    setSettings(
                      (current) =>
                        current && {
                          ...current,
                          enabled,
                          ...(!enabled ? { takeover: false } : {}),
                        },
                    );
                  }}
                />
              </div>
              {field('peerAddress')}
              {field('advertiseHost')}
              {field('bindHost')}
              {field('port')}
              <p className="pox-hint">{t('connectionHint')}</p>
              <Button variant="outline" size="sm"
                type="button"
                onClick={() =>
                  void run(async (signal) => {
                    const value = await request<{ url: string }>(
                      'connection',
                      {},
                      signal,
                    );
                    if (!signal.aborted) setUrl(value.url);
                  })
                }
              >
                {t('reveal')}
              </Button>
              {url && (
                <label className="pox-secret-field">
                  <span className="pox-hint">{t('secretHint')}</span>
                  <textarea
                    readOnly
                    rows={3}
                    value={url}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
              )}
            </section>
            <section className="pox-group">
              <h3>{t('takeover')}</h3>
              <div className="pox-row">
                <div className="pox-row-text">
                  <label htmlFor={`${fieldPrefix}-target`}>{t('target')}</label>
                  <p className="pox-hint">{t('targetHint')}</p>
                </div>
                <div className="pox-control">
                  <Input id={`${fieldPrefix}-target`} readOnly value={selection?.targetSession || t('none')} />
                </div>
              </div>
              <Button variant="outline" size="sm"
                type="button"
                disabled={!selection?.targetSession}
                onClick={() =>
                  void run(async (signal) => {
                    await choose('', signal);
                    setSettings(
                      (current) => current && { ...current, takeover: false },
                    );
                  })
                }
              >
                {t('clear')}
              </Button>
              <div className="pox-row">
                <div className="pox-row-text">
                  <span>{t('takeoverSwitch')}</span>
                  <p className="pox-hint">{t('takeoverHint')}</p>
                </div>
                <Switch
                  checked={settings.takeover}
                  label={t('takeoverSwitch')}
                  disabled={busy || !settings.enabled || !selection?.targetSession}
                  onChange={(takeover) => {
                    setSettings(
                      (current) => current && { ...current, takeover },
                    );
                  }}
                />
              </div>
            </section>
            <div className="pox-actions pox-actions-end">
              <Button variant="primary" size="sm"
                type="button"
                onClick={() =>
                  void run(async (signal) => {
                    const {
                      tokenSet: _,
                      targetSession: _target,
                      ...patch
                    } = settings;
                    const version = revision,
                      value = await request<PublicSettings>(
                        'settings',
                        patch,
                        signal,
                      );
                    if (signal.aborted) return;
                    setSettings(value);
                    setUrl('');
                    if (version === revision) publish(value);
                    else await refresh(signal);
                    setNotice(t('saved'));
                  })
                }
              >
                {t('save')}
              </Button>
              <Button variant="outline" size="sm" type="button" onClick={() => void load()}>
                {t('reload')}
              </Button>
            </div>
            <section className="pox-group">
              <h3>{t('state')}</h3>
              <p role="status">
                {t(status?.listening ? 'listening' : 'stopped')} ·{' '}
                {t(
                  status?.ready
                    ? 'connected'
                    : status?.connected
                      ? 'initializing'
                      : 'disconnected',
                )}
              </p>
              <dl>
                {(
                  [
                    ['model', status?.model],
                    ['firmware', status?.rom],
                    ['client', status?.clientVersion],
                    ['mic', status?.mic],
                    ['playing', status?.playing],
                  ] as const
                ).map(([key, value]) => (
                  <React.Fragment key={key}>
                    <dt>{t(key)}</dt>
                    <dd>{value || '—'}</dd>
                  </React.Fragment>
                ))}
              </dl>
              {status?.error && (
                <p className="pox-error" role="alert">
                  {status.error}
                </p>
              )}
              <div className="pox-actions">
                <Button variant="outline" size="sm" type="button" onClick={() => void act('reconnect')}>
                  {t('reconnect')}
                </Button>
                {(['refresh', 'mic_on', 'mic_off', 'pause'] as const).map(
                  (action) => (
                    <Button variant="outline" size="sm"
                      type="button"
                      key={action}
                      disabled={!status?.ready}
                      onClick={() => void act(action)}
                    >
                      {t(
                        (
                          {
                            refresh: 'refresh',
                            mic_on: 'micOn',
                            mic_off: 'micOff',
                            pause: 'pause',
                          } as const
                        )[action],
                      )}
                    </Button>
                  ),
                )}
              </div>
            </section>
          </fieldset>
        )}
        {status?.lastText && (
          <section className="pox-group">
            <h3>{t('last')}</h3>
            <p className="pox-recognition">{status.lastText}</p>
            <dl>
              <dt>{t('lastTarget')}</dt>
              <dd>{status.lastSession}</dd>
              <dt>{t('lastResult')}</dt>
              <dd>{status.lastResult}</dd>
            </dl>
          </section>
        )}
        {busy && <p className="pox-feedback" role="status">{t('busy')}</p>}
        {error && (
          <p className="pox-error" role="alert">
            {error}
          </p>
        )}
        {notice && <p className="pox-feedback" role="status">{notice}</p>}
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
        id: 'plutocrown-open-xiaoai',
        order: 36,
        label: () => t('title'),
        locale: NS,
      },
      Panel,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register(
      { name: 'settings.section.icon', id: 'plutocrown-open-xiaoai' },
      SettingsIcon,
    ),
  );
  ctx.slots.inject('conversation.session.header.utilities', () =>
    ctx.slots.register(
      {
        name: 'conversation.session.header.utilities',
        id: 'plutocrown-open-xiaoai-target',
        order: 46,
      },
      TargetButton,
    ),
  );
}
