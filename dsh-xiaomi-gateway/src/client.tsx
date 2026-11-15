import * as React from 'react';
import type { ClientContext } from './client-types.js';
import type { Settings, AuthStatus } from './types.js';
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
const API = 'api/plutocrown-xiaomi-gateway/';
const PANEL = 'plutocrown-xiaomi-gateway';
const css = `.pcg{color:var(--dsw-alias-label-primary);font-size:14px}.pcg-settings{max-width:760px;padding-bottom:32px}.pcg h2{font-size:24px;margin:0 0 8px}.pcg p{line-height:1.65;color:var(--dsw-alias-label-secondary)}.pcg-card{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xl,12px);padding:20px;margin:16px 0;background:var(--dsw-alias-settings-card-fill)}.pcg-field{display:grid;gap:8px;margin:14px 0}.pcg input[type=text],.pcg input[type=url]{font:inherit;color:inherit;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:10px;width:100%;box-sizing:border-box}.pcg button{font:inherit;color:inherit;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);border-radius:8px;padding:8px 14px;cursor:pointer}.pcg button:disabled{opacity:.5;cursor:default}.pcg-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}.pcg input:focus-visible,.pcg button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:3px}.pcg-toggle{display:flex;align-items:center;gap:10px}.pcg-error{color:var(--dsw-alias-state-error-primary);white-space:pre-wrap;overflow-wrap:anywhere}.pcg-panel{height:100%;min-height:0;box-sizing:border-box;position:relative;padding:0;margin:0}.pcg-anchor{position:absolute;inset:0}.pcg-fab{position:fixed;left:max(14px,env(safe-area-inset-left));bottom:max(14px,env(safe-area-inset-bottom));z-index:2;font:inherit;cursor:pointer;border:1px solid var(--dsw-alias-border-l2);width:40px;height:40px;display:grid;place-items:center;padding:0;border-radius:50%;background:var(--dsw-alias-bg-layer-2,#fff);box-shadow:0 3px 14px #0002;color:var(--dsw-alias-label-secondary)}.pcg-fab:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:3px}.pcg-fab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}.pcg-dialog{width:min(760px,calc(100vw - 32px));max-height:85dvh;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xl,12px);padding:24px;background:var(--dsw-alias-bg-layer-2,#fff);color:var(--dsw-alias-label-primary);box-shadow:0 16px 60px #0003}.pcg-dialog::backdrop{background:var(--dsw-alias-bg-mask-1,#0005)}.pcg-dialog-bar{display:flex;justify-content:flex-end;position:sticky;top:0;z-index:1}.pcg-dialog .pcg-settings{padding-bottom:0}.pcg-panel-error{position:absolute;top:14px;left:14px;right:14px;z-index:3;padding:12px 16px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#fff);box-shadow:0 3px 14px #0002}.pcg-embedded{position:fixed;border:0;background:white;z-index:1;display:none}.pcg-qr{width:240px;max-width:100%;background:white;padding:8px;border-radius:8px}.pcg-hint{font-size:12px;color:var(--dsw-alias-label-tertiary)}@media(max-width:600px){.pcg-card{padding:14px}.pcg input{font-size:16px}}`;

export const inject = ['slots', 'locale'];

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
  // The iframe stays attached to body for this plugin lifetime. Moving an
  // iframe between panel mounts would reload it and discard its secure session.
  let frame: HTMLIFrameElement | undefined,
    session:
      | {
          url: string;
          token: string;
        }
      | undefined;
  let generation = 0,
    activeAnchor: HTMLElement | null = null;
  let openSettings: (() => void) | undefined;
  // Keep the floating control beside the retained iframe at the body level;
  // host layout stacking contexts must not put it behind the embedded page.
  const settingsButton = document.createElement('button');
  settingsButton.type = 'button';
  settingsButton.className = 'pcg-fab';
  settingsButton.title = t('openSettings');
  settingsButton.setAttribute('aria-label', t('openSettings'));
  settingsButton.style.display = 'none';
  settingsButton.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3l-.6 2-1.8 1-2-.4-2 3.5L4 10.6v2.8l-1.4 1.5 2 3.5 2-.4 1.8 1L9 21h6l.6-2 1.8-1 2 .4 2-3.5-1.4-1.5v-2.8l1.4-1.5-2-3.5-2 .4-1.8-1L15 3Z"/></svg>';
  settingsButton.addEventListener('click', () => openSettings?.());
  document.body.append(settingsButton);
  const position = () => {
    if (!activeAnchor) return;
    const rect = activeAnchor.getBoundingClientRect();
    Object.assign(settingsButton.style, {
      display: rect.width > 0 && rect.height > 0 ? 'grid' : 'none',
      top: `${rect.bottom - 54}px`,
      left: `${rect.left + 14}px`,
      bottom: 'auto',
    });
    if (frame)
      Object.assign(frame.style, {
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
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-downloads');
    frame.src = next.url;
    document.body.append(frame);
    position();
  }
  const receive = (event: MessageEvent) => {
    if (
      event.source !== frame?.contentWindow ||
      !session ||
      event.origin !== new URL(session.url).origin ||
      event.data?.type !== 'dsh-gateway-ready'
    )
      return;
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
  function Icon(props: { size?: number }) {
    return (
      <svg
        width={props.size ?? 20}
        height={props.size ?? 20}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        aria-hidden={true}
      >
        <rect x={5} y={7} width={14} height={13} rx={3} />
        <path d="M9 7V4m6 3V4M9 12h6m-6 4h2m3 0h1" />
      </svg>
    );
  }
  function Panel() {
    const anchor = React.useRef<HTMLDivElement>(null),
      dialog = React.useRef<HTMLDialogElement>(null);
    const [error, setError] = React.useState(''),
      [settingsOpen, setSettingsOpen] = React.useState(false);
    React.useEffect(() => {
      activeAnchor = anchor.current;
      openSettings = () => setSettingsOpen(true);
      position();
      const observer = new ResizeObserver(position);
      if (activeAnchor) observer.observe(activeAnchor);
      window.addEventListener('resize', position);
      window.addEventListener('scroll', position, true);
      void ensureFrame().catch((e) => setError(e instanceof Error ? e.message : String(e)));
      return () => {
        activeAnchor = null;
        openSettings = undefined;
        settingsButton.style.display = 'none';
        if (frame) frame.style.display = 'none';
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
          .catch(() => {});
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
              <p className="pcg-hint">{t('accountHint')}</p>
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
    ctx.slots.register({ name: 'settings.section.icon', id: PANEL }, Icon),
  );
  ctx.effect(() => () => {
    lifetime.abort();
    frame?.remove();
    settingsButton.remove();
    openSettings = undefined;
    activeAnchor = null;
    window.removeEventListener('message', receive);
    window.removeEventListener('plutocrown-gateway-settings', saved);
  });
}
