import * as React from 'react';
import { createPortal } from 'react-dom';
import { IconPersonalizationOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ClientContext } from './client-types.js';
import type { Settings, AuthStatus } from './types.js';
import { readHostTheme } from './theme.js';
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
const API = 'api/plutocrown-xiaomi-gateway/';
const PANEL = 'plutocrown-xiaomi-gateway';
const css = `
.pcg { color: var(--dsw-alias-label-primary); font: 14px var(--dsw-font-family); }
.pcg-settings { max-width: 760px; padding-bottom: 32px; }
.pcg h2 { font-size: 24px; margin: 0 0 8px; }
.pcg p { line-height: 1.65; color: var(--dsw-alias-label-secondary); }
.pcg-card {
  border: 1px solid var(--dsw-alias-settings-card-stroke);
  border-radius: var(--dsw-radius-xl); padding: 20px; margin: 16px 0;
  background: var(--dsw-alias-settings-card-fill);
}
.pcg-field { display: grid; gap: 8px; margin: 14px 0; }
.pcg input[type=text], .pcg input[type=url] {
  font: inherit; color: inherit; background: var(--dsw-alias-bg-module-platform);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm);
  padding: 10px; width: 100%; box-sizing: border-box;
}
.pcg button {
  font: inherit; color: inherit; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-module-platform); border-radius: var(--dsw-radius-sm);
  padding: 8px 14px; cursor: pointer;
}
.pcg button:disabled { opacity: .5; cursor: default; }
.pcg-actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 16px; }
.pcg input:focus-visible, .pcg button:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 3px;
}
.pcg-toggle { display: flex; align-items: center; gap: 10px; }
.pcg .pcg-error { color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; overflow-wrap: anywhere; }
.pcg-panel { height: 100%; min-height: 0; box-sizing: border-box; position: relative; padding: 0; margin: 0; }
.pcg-anchor { position: absolute; inset: 0; }
.pcg-surface { position: fixed; display: none; z-index: 1; }
.pcg .pcg-fab {
  position: absolute; left: max(14px, env(safe-area-inset-left));
  bottom: max(14px, env(safe-area-inset-bottom)); z-index: 2;
  width: 40px; height: 40px; display: grid; place-items: center; padding: 0; border-radius: 50%;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary);
  box-shadow: 0 3px 14px var(--dsw-alias-bg-mask-2);
}
.pcg .pcg-fab:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover-solid); }
.pcg-dialog {
  width: min(760px, calc(100vw - 32px)); max-height: 85dvh; box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-xl); padding: 24px;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  box-shadow: 0 16px 60px var(--dsw-alias-bg-mask-1);
}
.pcg-dialog::backdrop { background: var(--dsw-alias-bg-mask-1); }
.pcg-dialog-bar { display: flex; justify-content: flex-end; position: sticky; top: 0; z-index: 1; }
.pcg-dialog .pcg-settings { padding-bottom: 0; }
.pcg-panel-error {
  position: absolute; top: 14px; left: 14px; right: 14px; z-index: 3; padding: 12px 16px;
  border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2);
  box-shadow: 0 3px 14px var(--dsw-alias-bg-mask-2);
}
.pcg-embedded {
  position: absolute; inset: 0; width: 100%; height: 100%; border: 0;
  background: var(--dsw-alias-bg-base); color-scheme: inherit;
}
.pcg-qr { width: 240px; max-width: 100%; background: white; padding: 8px; border-radius: var(--dsw-radius-sm); }
.pcg-hint { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
@media (max-width: 600px) { .pcg-card { padding: 14px; } .pcg input { font-size: 16px; } }
`;

export const inject = ['slots', 'locale', 'theme'];

export function apply(ctx: ClientContext) {
  ctx.effect(() => ctx.locale.register(PANEL, { zh, en }));
  const t = ctx.locale.bind(PANEL);
  const lifetime = new AbortController();
  async function api<T>(path: string, data?: unknown, signal = lifetime.signal): Promise<T> {
    const response = await fetch(new URL(API + path, document.baseURI), {
      cache: 'no-store',
      signal,
      method: data === undefined ? 'GET' : 'POST',
      headers: data === undefined ? undefined : { 'Content-Type': 'application/json' },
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
    frame.contentWindow?.postMessage({
      type: 'dsh-gateway-theme', theme: readHostTheme(
        ctx.theme.getTheme().active.colorScheme, getComputedStyle(document.body),
      )
    }, new URL(session.url).origin);
  };
  // Read computed tokens after the native presenter has applied the theme event.
  const scheduleTheme = () => {
    if (themeFrame !== undefined) cancelAnimationFrame(themeFrame);
    themeFrame = requestAnimationFrame(() => { themeFrame = undefined; sendTheme(); });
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
    if (old) await api('release', { token: old.token }).catch(() => { });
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
      void api('release', { token: next.token }).catch(() => { });
      return;
    }
    session = next;
    frame = document.createElement('iframe');
    frame.className = 'pcg-embedded';
    frame.title = t('title');
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-downloads');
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
    if (event.data?.type === 'dsh-gateway-theme-ready') { sendTheme(); return; }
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
      .catch(() => { });
  };
  window.addEventListener('plutocrown-gateway-settings', saved);
  function Icon(props: { size?: number; strokeWidth?: number }) {
    return (
      <svg
        width={props.size ?? 20}
        height={props.size ?? 20}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={props.strokeWidth ?? 1}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={true}
      >
        <rect x={2.5} y={4.5} width={11} height={9} rx={2} />
        <path d="M5.5 4.5v-2m5 2v-2M5.5 8h5m-5 2.5h1m3 0h1" />
      </svg>
    );
  }
  function SettingsIcon({ size }: { size: number }) {
    return <Icon size={size} strokeWidth={1.3} />;
  }
  function Panel() {
    const anchor = React.useRef<HTMLDivElement>(null),
      dialog = React.useRef<HTMLDialogElement>(null);
    const [error, setError] = React.useState(''),
      [settingsOpen, setSettingsOpen] = React.useState(false);
    React.useEffect(() => {
      activeAnchor = anchor.current;
      position();
      const observer = new ResizeObserver(position);
      if (activeAnchor) observer.observe(activeAnchor);
      window.addEventListener('resize', position);
      window.addEventListener('scroll', position, true);
      void ensureFrame().catch((e) => setError(e instanceof Error ? e.message : String(e)));
      return () => {
        activeAnchor = null;
        surface.style.display = 'none';
        observer.disconnect();
        window.removeEventListener('resize', position);
        window.removeEventListener('scroll', position, true);
      };
    }, []);
    React.useEffect(() => {
      const element = dialog.current;
      if (settingsOpen && element && !element.open) element.showModal();
      return () => {
        if (element?.open) element.close();
      };
    }, [settingsOpen]);
    return (
      <div className="pcg pcg-panel">
        <div className="pcg-anchor" ref={anchor} />
        {createPortal(
          <>
            <button
              type="button"
              className="pcg-fab"
              title={t('openSettings')}
              aria-label={t('openSettings')}
              onClick={() => setSettingsOpen(true)}
            >
              <IconPersonalizationOutlineMedium size={20} />
            </button>
            {error && (
              <p className="pcg-error pcg-panel-error" role="alert">
                {error}
              </p>
            )}
            <dialog
              ref={dialog}
              className="pcg pcg-dialog"
              aria-label={t('openSettings')}
              onClose={() => setSettingsOpen(false)}
            >
              <div className="pcg-dialog-bar">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label={t('closeSettings')}
                >
                  {t('closeSettings')}
                </button>
              </div>
              {settingsOpen && <SettingsPanel />}
            </dialog>
          </>,
          surface,
        )}
      </div>
    );
  }
  function SettingsPanel() {
    const [settings, setSettings] = React.useState<Settings | null>(null),
      [status, setStatus] = React.useState<AuthStatus | null>(null);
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
        if (!next.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!next.signal.aborted) setBusy(false);
      }
    };
    React.useEffect(() => {
      void run(async (signal) => {
        const [value, auth] = await Promise.all([
          api<Settings>('settings', undefined, signal),
          api<AuthStatus>('status', undefined, signal),
        ]);
        setSettings(value);
        setStatus(auth);
      });
      return () => controller.current?.abort();
    }, []);
    React.useEffect(() => {
      if (!status || !['starting', 'waiting'].includes(status.state)) return;
      const poll = new AbortController();
      const timer = setInterval(() => {
        void api<AuthStatus>('status', undefined, poll.signal)
          .then(setStatus)
          .catch(() => { });
      }, 1000);
      return () => {
        poll.abort();
        clearInterval(timer);
      };
    }, [status?.state, status?.id]);
    const field = (key: 'gatewayUrl' | 'gatewayDid') => (
      <label className="pcg-field">
        {t(key)}
        <input
          type="text"
          value={settings?.[key] ?? ''}
          spellCheck={false}
          autoComplete="off"
          onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
            setSettings((value) => value && { ...value, [key]: event.target.value })
          }
        />
      </label>
    );
    return (
      <div className="pcg pcg-settings">
        <h2>{t('title')}</h2>
        <p>{t('description')}</p>
        {!settings && <p role="status">{t('loading')}</p>}
        {settings && (
          <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <section className="pcg-card">
              <h3>{t('gateway')}</h3>
              {field('gatewayUrl')}
              {field('gatewayDid')}
              <p className="pcg-hint">{t('didHint')}</p>
              <label className="pcg-toggle">
                <input
                  type="checkbox"
                  checked={settings.autoLogin}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    setSettings((value) => value && { ...value, autoLogin: event.target.checked })
                  }
                />
                {t('autoLogin')}
              </label>
              <p className="pcg-hint">{t('autoHint')}</p>
              <button
                onClick={() =>
                  void run(async (signal) => {
                    setSettings(await api('settings', settings, signal));
                    setNotice(t('saved'));
                    window.dispatchEvent(new Event('plutocrown-gateway-settings'));
                  })
                }
              >
                {t('save')}
              </button>
              <button
                type="button"
                onClick={() =>
                  void run(async () => {
                    await resetFrame();
                    if (activeAnchor) await ensureFrame();
                    setNotice(t('reconnected'));
                  })
                }
              >
                {t('reload')}
              </button>
            </section>
            <section className="pcg-card">
              <h3>{t('account')}</h3>
              <p role="status">{status?.authorized ? t('authorized') : t('notAuthorized')}</p>
              <div className="pcg-actions">
                <button
                  onClick={() =>
                    void run(async (signal) => setStatus(await api('login', {}, signal)))
                  }
                >
                  {t('connect')}
                </button>
                <button
                  disabled={!status?.authorized}
                  onClick={() =>
                    void run(async (signal) => {
                      setStatus(await api('forget', {}, signal));
                      window.dispatchEvent(new Event('plutocrown-gateway-settings'));
                    })
                  }
                >
                  {t('forget')}
                </button>
              </div>
              {status?.state === 'waiting' && status.id && (
                <div>
                  <p>{t('scan')}</p>
                  <img
                    className="pcg-qr"
                    src={
                      new URL(API + 'qr?session=' + encodeURIComponent(status.id), document.baseURI)
                        .href
                    }
                    alt={t('scan')}
                  />
                </div>
              )}
              {status?.state === 'starting' && <p role="status">{t('starting')}</p>}
              {status?.state === 'expired' && <p>{t('expired')}</p>}
              {status?.error && (
                <p className="pcg-error" role="alert">
                  {status.error}
                </p>
              )}
            </section>
          </fieldset>
        )}
        {error && (
          <p className="pcg-error" role="alert">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </div>
    );
  }
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL }, Panel));
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      { name: 'sidebar.panellist', id: PANEL, order: 1100, label: () => t('title') },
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
    ctx.slots.register({ name: 'settings.section.icon', id: PANEL }, SettingsIcon),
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
