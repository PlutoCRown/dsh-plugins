import GatewayGlyph from './icons/gateway.svg?react';
import css from './client.css' with { type: 'text' };
import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  Button,
  Input,
  Switch,
  Modal,
  IconPersonalizationOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives';
import type { ClientContext } from './client-types.js';
import type { Settings, AuthStatus } from './types.js';
import type { AgentStatus } from './agent.js';
import { readHostTheme } from './theme.js';
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
const API = 'api/plutocrown-xiaomi-gateway/';
const PANEL = 'plutocrown-xiaomi-gateway';

export const inject = ['slots', 'locale', 'theme'];

export function apply(ctx: ClientContext) {
  ctx.effect(() => ctx.locale.register(PANEL, { zh, en }));
  const t = ctx.locale.bind(PANEL);
  const lifetime = new AbortController();
  async function api<T>(
    path: string,
    data?: unknown,
    signal = lifetime.signal,
  ): Promise<T> {
    const response = await fetch(new URL(API + path, document.baseURI), {
      cache: 'no-store',
      signal,
      method: data === undefined ? 'GET' : 'POST',
      headers:
        data === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const value = (await response.json()) as T & {
      error?: string;
    };
    if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
    return value;
  }
  // Keep one surface attached for this plugin lifetime. Moving its iframe
  // between panel mounts would reload the gateway and discard its secure session.
  const surface = document.createElement('div');
  surface.className = 'pcg pcg-surface';
  document.body.append(surface);
  let frame: HTMLIFrameElement | undefined,
    session:
      | {
          url: string;
          token: string;
        }
      | undefined;
  let generation = 0,
    activeAnchor: HTMLElement | null = null;
  let themeFrame: number | undefined;
  const sendTheme = () => {
    if (!frame || !session) return;
    frame.contentWindow?.postMessage(
      {
        type: 'dsh-gateway-theme',
        theme: readHostTheme(
          ctx.theme.getTheme().active.colorScheme,
          getComputedStyle(document.body),
        ),
      },
      new URL(session.url).origin,
    );
  };
  // Read computed tokens after the native presenter has applied the theme event.
  const scheduleTheme = () => {
    if (themeFrame !== undefined) cancelAnimationFrame(themeFrame);
    themeFrame = requestAnimationFrame(() => {
      themeFrame = undefined;
      sendTheme();
    });
  };
  ctx.effect(() => ctx.on('theme/change', scheduleTheme));
  const position = () => {
    if (!activeAnchor) return;
    const rect = activeAnchor.getBoundingClientRect();
    Object.assign(surface.style, {
      display: rect.width > 0 && rect.height > 0 ? 'block' : 'none',
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  };
  async function resetFrame(): Promise<void> {
    generation++;
    frame?.remove();
    frame = undefined;
    const old = session;
    session = undefined;
    if (old) await api('release', { token: old.token }).catch(() => {});
  }
  async function ensureFrame(): Promise<void> {
    if (frame) {
      position();
      return;
    }
    const version = ++generation,
      next = await api<{
        url: string;
        token: string;
      }>('session', {});
    if (lifetime.signal.aborted || version !== generation) {
      void api('release', { token: next.token }).catch(() => {});
      return;
    }
    session = next;
    frame = document.createElement('iframe');
    frame.className = 'pcg-embedded';
    frame.title = t('title');
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-forms allow-downloads',
    );
    frame.src = next.url;
    surface.append(frame);
    position();
  }
  const receive = (event: MessageEvent) => {
    if (
      event.source !== frame?.contentWindow ||
      !session ||
      event.origin !== new URL(session.url).origin
    )
      return;
    if (event.data?.type === 'dsh-gateway-theme-ready') {
      sendTheme();
      return;
    }
    if (event.data?.type !== 'dsh-gateway-ready') return;
    frame.contentWindow?.postMessage(
      { type: 'dsh-gateway-activate', token: session.token },
      event.origin,
    );
  };
  window.addEventListener('message', receive);
  const saved = () => {
    void resetFrame()
      .then(() => {
        if (activeAnchor) return ensureFrame();
      })
      .catch(() => {});
  };
  window.addEventListener('plutocrown-gateway-settings', saved);
  function Icon(props: { size?: number; strokeWidth?: number }) {
    return (
      <GatewayGlyph
        width={props.size ?? 20}
        height={props.size ?? 20}
        strokeWidth={props.strokeWidth ?? 1}
      />
    );
  }
  function SettingsIcon({ size }: { size: number }) {
    return <Icon size={size} strokeWidth={1.3} />;
  }
  function Panel() {
    const anchor = React.useRef<HTMLDivElement>(null);
    const [error, setError] = React.useState(''),
      [settingsOpen, setSettingsOpen] = React.useState(false);
    React.useEffect(() => {
      activeAnchor = anchor.current;
      position();
      const observer = new ResizeObserver(position);
      if (activeAnchor) observer.observe(activeAnchor);
      window.addEventListener('resize', position);
      window.addEventListener('scroll', position, true);
      void ensureFrame().catch((e) =>
        setError(e instanceof Error ? e.message : String(e)),
      );
      return () => {
        activeAnchor = null;
        surface.style.display = 'none';
        observer.disconnect();
        window.removeEventListener('resize', position);
        window.removeEventListener('scroll', position, true);
      };
    }, []);
    return (
      <div className="pcg pcg-panel">
        <div className="pcg-anchor" ref={anchor} />
        {createPortal(
          <>
            <Button
              variant="outline"
              type="button"
              className="pcg-fab"
              title={t('openSettings')}
              aria-label={t('openSettings')}
              onClick={() => setSettingsOpen(true)}
            >
              <IconPersonalizationOutlineMedium size={20} />
            </Button>
            {error && (
              <p className="pcg-error pcg-panel-error" role="alert">
                {error}
              </p>
            )}
            <Modal
              open={settingsOpen}
              title={t('openSettings')}
              closeLabel={t('closeSettings')}
              onClose={() => setSettingsOpen(false)}
            >
              {settingsOpen && <SettingsPanel />}
            </Modal>
          </>,
          surface,
        )}
      </div>
    );
  }
  function SettingsPanel() {
    const [settings, setSettings] = React.useState<Settings | null>(null),
      [status, setStatus] = React.useState<AuthStatus | null>(null),
      [agent, setAgent] = React.useState<AgentStatus | null>(null);
    const [busy, setBusy] = React.useState(false),
      [error, setError] = React.useState(''),
      [notice, setNotice] = React.useState('');
    const controller = React.useRef<AbortController | null>(null);
    const run = async (action: (signal: AbortSignal) => Promise<void>) => {
      controller.current?.abort();
      const next = new AbortController();
      controller.current = next;
      setBusy(true);
      setError('');
      setNotice('');
      try {
        await action(next.signal);
      } catch (e) {
        if (!next.signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!next.signal.aborted) setBusy(false);
      }
    };
    React.useEffect(() => {
      void run(async (signal) => {
        const [value, auth, gatewayAgent] = await Promise.all([
          api<Settings>('settings', undefined, signal),
          api<AuthStatus>('status', undefined, signal),
          api<AgentStatus>('agent/status', undefined, signal),
        ]);
        setSettings(value);
        setStatus(auth);
        setAgent(gatewayAgent);
      });
      return () => controller.current?.abort();
    }, []);
    React.useEffect(() => {
      if (!status || !['starting', 'waiting'].includes(status.state)) return;
      const poll = new AbortController();
      const timer = setInterval(() => {
        void api<AuthStatus>('status', undefined, poll.signal)
          .then(setStatus)
          .catch(() => {});
      }, 1000);
      return () => {
        poll.abort();
        clearInterval(timer);
      };
    }, [status?.state, status?.id]);
    const fieldPrefix = React.useId();
    const field = (key: 'gatewayUrl' | 'gatewayDid') => (
      <div className="pcg-row">
        <div className="pcg-row-text">
          <label htmlFor={`${fieldPrefix}-${key}`}>{t(key)}</label>
          {key === 'gatewayDid' && <p className="pcg-hint">{t('didHint')}</p>}
        </div>
        <div className="pcg-control">
          <Input
            id={`${fieldPrefix}-${key}`}
            type="text"
            value={settings?.[key] ?? ''}
            disabled={busy}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) =>
              setSettings(
                (value) => value && { ...value, [key]: event.target.value },
              )
            }
          />
        </div>
      </div>
    );
    return (
      <div className="pcg pcg-settings">
        <p className="pcg-intro">{t('description')}</p>
        {!settings && (
          <p className="pcg-feedback" role="status">
            {t('loading')}
          </p>
        )}
        {settings && (
          <>
            <section className="pcg-group" aria-label={t('gateway')}>
              <div className="pcg-heading">
                <h3>{t('gateway')}</h3>
              </div>
              {field('gatewayUrl')}
              {field('gatewayDid')}
              <div className="pcg-row">
                <div className="pcg-row-text">
                  <span>{t('autoLogin')}</span>
                  <p className="pcg-hint">{t('autoHint')}</p>
                </div>
                <Switch
                  checked={settings.autoLogin}
                  label={t('autoLogin')}
                  disabled={busy}
                  onChange={(autoLogin) =>
                    setSettings((value) => value && { ...value, autoLogin })
                  }
                />
              </div>
              <div className="pcg-actions pcg-actions-end">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await resetFrame();
                      if (activeAnchor) await ensureFrame();
                      setNotice(t('reconnected'));
                    })
                  }
                >
                  {t('reload')}
                </Button>
              </div>
            </section>
            <section className="pcg-group" aria-label={t('agent')}>
              <div className="pcg-heading">
                <h3>{t('agent')}</h3>
                <span className="pcg-status" role="status">
                  {t(
                    agent?.connecting
                      ? 'agentConnecting'
                      : agent?.connected
                        ? agent.readOnly
                          ? 'agentConnected'
                          : 'agentWritable'
                        : 'agentDisconnected',
                  )}
                </span>
              </div>
              <div className="pcg-row">
                <div className="pcg-row-text">
                  <span>{t('agentEnabled')}</span>
                  <p className="pcg-hint">{t('agentHint')}</p>
                </div>
                <Switch
                  checked={settings.agentEnabled}
                  label={t('agentEnabled')}
                  disabled={busy}
                  onChange={(agentEnabled) =>
                    setSettings((value) => value && { ...value, agentEnabled })
                  }
                />
              </div>
              {(
                [
                  'agentEditRules',
                  'agentToggleRules',
                  'agentVariables',
                  'agentDeleteRules',
                ] as const
              ).map((key) => (
                <div className="pcg-row" key={key}>
                  <div className="pcg-row-text">
                    <span>{t(key)}</span>
                    <p className="pcg-hint">{t(key + 'Hint')}</p>
                  </div>
                  <Switch
                    checked={settings[key]}
                    label={t(key)}
                    disabled={busy || !settings.agentEnabled}
                    onChange={(allowed) =>
                      setSettings(
                        (value) => value && { ...value, [key]: allowed },
                      )
                    }
                  />
                </div>
              ))}
              <p className="pcg-hint">{t('agentSaveHint')}</p>
              <div className="pcg-actions">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async (signal) => {
                      const saved = await api<Settings>(
                        'settings',
                        settings,
                        signal,
                      );
                      setSettings(saved);
                      setAgent(await api('agent/status', undefined, signal));
                      const reset =
                        (settings.agentEditRules && !saved.agentEditRules) ||
                        (settings.agentToggleRules &&
                          !saved.agentToggleRules) ||
                        (settings.agentVariables && !saved.agentVariables) ||
                        (settings.agentDeleteRules && !saved.agentDeleteRules);
                      setNotice(t(reset ? 'permissionsReset' : 'saved'));
                      window.dispatchEvent(
                        new Event('plutocrown-gateway-settings'),
                      );
                    })
                  }
                >
                  {t('save')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !agent?.enabled || !status?.authorized}
                  onClick={() =>
                    void run(async (signal) =>
                      setAgent(await api('agent/connect', {}, signal)),
                    )
                  }
                >
                  {t('agentConnect')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || !agent?.connected}
                  onClick={() =>
                    void run(async (signal) =>
                      setAgent(await api('agent/disconnect', {}, signal)),
                    )
                  }
                >
                  {t('agentDisconnect')}
                </Button>
              </div>
            </section>
            <section className="pcg-group" aria-label={t('account')}>
              <div className="pcg-heading">
                <h3>{t('account')}</h3>
                <span className="pcg-status" role="status">
                  {status?.authorized ? t('authorized') : t('notAuthorized')}
                </span>
              </div>
              <div className="pcg-actions">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async (signal) => {
                      setStatus(await api('login', {}, signal));
                      setAgent(await api('agent/status', undefined, signal));
                    })
                  }
                >
                  {t('connect')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="pcg-danger"
                  disabled={busy || !status?.authorized}
                  onClick={() =>
                    void run(async (signal) => {
                      setStatus(await api('forget', {}, signal));
                      setAgent(await api('agent/status', undefined, signal));
                      window.dispatchEvent(
                        new Event('plutocrown-gateway-settings'),
                      );
                    })
                  }
                >
                  {t('forget')}
                </Button>
              </div>
              {status?.state === 'waiting' && status.id && (
                <div className="pcg-login">
                  <p className="pcg-hint">{t('scan')}</p>
                  <img
                    className="pcg-qr"
                    src={
                      new URL(
                        API + 'qr?session=' + encodeURIComponent(status.id),
                        document.baseURI,
                      ).href
                    }
                    alt={t('scan')}
                  />
                </div>
              )}
              {status?.state === 'starting' && (
                <p className="pcg-feedback" role="status">
                  {t('starting')}
                </p>
              )}
              {status?.state === 'expired' && (
                <p className="pcg-feedback">{t('expired')}</p>
              )}
              {status?.error && (
                <p className="pcg-feedback pcg-error" role="alert">
                  {status.error}
                </p>
              )}
            </section>
          </>
        )}
        {error && (
          <p className="pcg-feedback pcg-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="pcg-feedback" role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  ctx.slots.inject('main', () =>
    ctx.slots.register({ name: 'main', key: PANEL }, Panel),
  );
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL,
        order: 1100,
        label: () => t('title'),
      },
      Icon,
    ),
  );
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: PANEL,
        order: 36,
        label: () => t('title'),
        locale: PANEL,
      },
      SettingsPanel,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register(
      { name: 'settings.section.icon', id: PANEL },
      SettingsIcon,
    ),
  );
  ctx.effect(() => () => {
    lifetime.abort();
    if (themeFrame !== undefined) cancelAnimationFrame(themeFrame);
    surface.remove();
    activeAnchor = null;
    window.removeEventListener('message', receive);
    window.removeEventListener('plutocrown-gateway-settings', saved);
  });
}
