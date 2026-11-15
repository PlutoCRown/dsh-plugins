import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  Button,
  Input,
  Modal,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { PairingSession } from './client-session.js';
import styles from './client.css' with { type: 'text' };
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
import type {
  AdbClientContext,
  AdbCommandContribution,
  AdbCommandSession,
  ClientEnvironment,
} from './client-types.js';
export type {
  AdbClientContext,
  AdbCommandSession,
  ClientEnvironment,
} from './client-types.js';
const NS = 'plutocrown.adb-connect';
type Translate = (
  key: string,
  values?: Record<string, string | number>,
) => string;

function browserEnvironment(): ClientEnvironment {
  return {
    document,
    fetch: (input, init) => globalThis.fetch(input, init),
    setTimeout: (callback, ms) =>
      globalThis.setTimeout(callback, ms) as unknown as number,
    clearTimeout: (handle) => globalThis.clearTimeout(handle),
    now: () => Date.now(),
    AbortController,
    URLSearchParams,
  };
}
interface DialogProps {
  pairing: PairingSession;
  env: ClientEnvironment;
  panelRef: React.RefObject<HTMLDivElement>;
  onClose(): void;
  t: Translate;
}
function PairingDialog({
  pairing,
  env,
  panelRef,
  onClose,
  t,
}: DialogProps) {
  const [snapshot, setSnapshot] = React.useState(pairing.snapshot);
  const [path, setPath] = React.useState('');
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const pathId = React.useId();
  React.useLayoutEffect(() => {
    panelRef.current?.focus();
  }, [panelRef]);
  React.useEffect(() => {
    const unsubscribe = pairing.subscribe(setSnapshot);
    void pairing.action('start');
    return () => {
      unsubscribe();
      pairing.close();
    };
  }, [pairing]);
  React.useEffect(() => {
    if (snapshot.status && !snapshot.status.adb_available)
      setSettingsOpen(true);
  }, [snapshot.status?.adb_available]);
  const { status, busy, error, now } = snapshot;
  const current = status?.session;
  const active = Boolean(
    current &&
    ['waiting', 'pairing', 'connecting'].includes(current.state),
  );
  let message = !status
    ? t('detecting')
    : current
      ? t('state.' + current.state)
      : t(status.adb_available ? 'ready' : 'missing');
  if (current?.state === 'connected' && status?.connection) {
    const connection = status.connection;
    const notice =
      connection.notification === 'accepted'
        ? t('notification.accepted.' + connection.message_mode)
        : t('notification.' + connection.notification);
    message = t('connected', {
      device: connection.device.model || t('android'),
      notice,
    });
  }
  const qr =
    current?.state === 'waiting'
      ? `api/adb-connect/qr?${new env.URLSearchParams({ session_id: pairing.sessionId, id: current.id })}`
      : undefined;
  return (
    <Modal
      open
      onClose={onClose}
      title={t('title')}
      closeLabel={t('close')}
      description={t('description')}
      className="dsh-adb-modal"
      footer={
        <>
          {active && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void pairing.action('cancel', { id: current?.id })
              }
            >
              {t('cancelPairing')}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={busy || active || (!status && !error)}
            onClick={() => void pairing.action('start')}
          >
            {t(
              !status
                ? 'generate'
                : status.adb_available
                  ? 'regenerate'
                  : 'redetect',
            )}
          </Button>
        </>
      }
    >
      <style>{styles}</style>
      <div className="adb-content" ref={panelRef} tabIndex={-1}>
        <ol className="adb-steps">
          <li>{t('stepEnable')}</li>
          <li>{t('stepScan')}</li>
        </ol>
        {qr && (
          <img
            className="adb-qr"
            key={current!.id}
            src={qr}
            alt={t('qrAlt')}
          />
        )}
        <div className="adb-feedback" role="status" aria-live="polite">
          <p>{message}</p>
          {active && current && (
            <p className="adb-hint">
              {t('remaining', {
                seconds: Math.max(
                  0,
                  Math.ceil((current.expires_at - now) / 1000),
                ),
              })}
            </p>
          )}
        </div>
        {error && (
          <p className="adb-error" role="alert">
            {error}
          </p>
        )}
        <section className="adb-settings" aria-label={t('messageTitle')}>
          <div className="adb-setting-row">
            <span>{t('messageTitle')}</span>
            <Button
              variant={
                status?.message_mode === 'steer' ? 'primary' : 'outline'
              }
              size="sm"
              role="switch"
              aria-checked={status?.message_mode === 'steer'}
              aria-label={t('steerLabel')}
              disabled={busy || !status}
              onClick={() =>
                void pairing.action('settings', {
                  message_mode:
                    status?.message_mode === 'steer'
                      ? 'followup'
                      : 'steer',
                })
              }
            >
              {t(
                status?.message_mode === 'steer'
                  ? 'modeSteer'
                  : 'modeFollowup',
              )}
            </Button>
          </div>
          <p className="adb-hint">{t('modeHint')}</p>
          <p className="adb-hint">{t('modeScope')}</p>
        </section>
        <details
          className="adb-path-settings"
          open={settingsOpen}
          onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
        >
          <summary>{t('pathTitle')}</summary>
          <div className="adb-path-content">
            <p className="adb-hint adb-path">
              {status?.adb_path || t('pathMissing')}
            </p>
            <div className="adb-field">
              <label htmlFor={pathId}>{t('pathLabel')}</label>
              <Input
                id={pathId}
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="/opt/homebrew/bin/adb"
                autoComplete="off"
              />
            </div>
            <div className="adb-path-actions">
              {status?.picker_available && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void pairing.action('pick')}
                >
                  {t('pickPath')}
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void pairing.action('path', { path })}
              >
                {t('savePath')}
              </Button>
            </div>
            <a
              href="https://developer.android.com/tools/releases/platform-tools"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('download')}
            </a>
            <p className="adb-hint">
              {t('brewHint')}{' '}
              <code>brew install --cask android-platform-tools</code>{' '}
              {t('installHint')}
            </p>
          </div>
        </details>
      </div>
    </Modal>
  );
}

export function createAdbConnectClient(
  icon: NonNullable<AdbCommandContribution['icon']>,
  env: ClientEnvironment = browserEnvironment(),
  mount: typeof createRoot = createRoot,
) {
  return {
    inject: ['commandUi', 'locale'],
    apply(ctx: AdbClientContext) {
      ctx.effect(() =>
        ctx.locale.register(NS, {
          zh: zh.ui,
          en: en.ui satisfies Record<keyof typeof zh.ui, string>,
        }),
      );
      const translate = ctx.locale.bind(NS);
      const t: Translate = (key, values) =>
        Object.entries(values ?? {}).reduce(
          (text, [name, value]) =>
            text.replaceAll(`{${name}}`, String(value)),
          translate(key),
        );
      let modal:
        | { panel: React.RefObject<HTMLDivElement>; close(): void }
        | undefined;
      function open(session: AdbCommandSession) {
        if (modal) {
          modal.panel.current?.focus();
          return;
        }
        const opener = env.document.activeElement;
        const container = env.document.createElement('div');
        env.document.body.append(container);
        const panel = React.createRef<HTMLDivElement>();
        const pairing = new PairingSession(session.sessionId ?? '', env);
        let root: Root | undefined,
          closed = false;
        function close() {
          if (closed) return;
          closed = true;
          pairing.close();
          if (modal === owned) modal = undefined;
          try {
            root?.unmount();
          } finally {
            container.remove();
            (opener as HTMLElement | null)?.focus?.();
          }
        }
        const owned = { panel, close };
        modal = owned;
        try {
          root = mount(container);
          root.render(
            <PairingDialog
              pairing={pairing}
              env={env}
              panelRef={panel}
              onClose={close}
              t={t}
            />,
          );
        } catch (error) {
          close();
          throw error;
        }
      }
      ctx.effect(() =>
        ctx.commandUi.register({
          name: 'adb-qr',
          label: () => t('title'),
          description: () => t('commandDescription'),
          icon,
          available: (session) => !!session.sessionId,
          ui: { kind: 'action', run: open },
        }),
      );
      ctx.on('dispose', () => modal?.close());
    },
  };
}
