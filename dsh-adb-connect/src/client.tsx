import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import WifiIcon from './icons/wifi.svg?react';
import PhoneIcon from './icons/phone.svg?react';
import SettingsIcon from './icons/settings.svg?react';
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
function PairingDialog({ pairing, env, panelRef, onClose, t }: DialogProps) {
  const [snapshot, setSnapshot] = React.useState(pairing.snapshot);
  const [path, setPath] = React.useState('');
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  type Mode = 'normal' | 'assisted' | 'download';
  const [mode, setMode] = React.useState<Mode>('normal');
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
  const helper = status?.helper;
  const download = mode === 'download';
  const assisted = mode === 'assisted';
  const working =
    current?.state === 'pairing' || current?.state === 'connecting';
  const connected = current?.state === 'connected' && !download && !busy;
  const needsHelper = mode !== 'normal' && !helper && !connected;
  const switching = busy || working || (!status && !error);
  async function selectMode(next: Mode, address = helper?.address) {
    if (switching) return;
    setMode(next);
    if (next === 'normal') {
      if (helper) await pairing.action('helper-close', { id: helper.id });
      if (!pairing.snapshot.status?.helper)
        await pairing.action('start', { id: current?.id });
    } else {
      await pairing.action('helper', {
        address,
        download_only: next === 'download',
      });
    }
  }
  function restart() {
    if (
      needsHelper ||
      download ||
      (assisted && helper && helper.expires_at - now < 120_000)
    ) {
      void selectMode(mode);
    } else {
      void pairing.action('start', { id: current?.id });
    }
  }
  const active = Boolean(
    current && ['waiting', 'pairing', 'connecting'].includes(current.state),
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
  const changing = busy || (mode === 'normal' && !!helper);
  const qr =
    changing || needsHelper
      ? undefined
      : download
        ? helper?.qr
        : current?.state === 'waiting'
          ? `api/adb-connect/qr?${new env.URLSearchParams({ session_id: pairing.sessionId, id: current.id })}`
          : undefined;
  const expiry = download ? helper?.expires_at : current?.expires_at;
  const seconds = Math.max(0, Math.ceil(((expiry ?? now) - now) / 1000));
  const timer = [Math.floor(seconds / 60), seconds % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
  const subtitle = busy
    ? t('loading')
    : needsHelper
      ? t('helpFailed')
      : download
        ? t('downloadLive')
        : assisted && current?.state === 'waiting'
          ? t('waitingReport')
          : message;
  const steps = download
    ? ['installScan', 'installTile', 'installNext']
    : assisted
      ? ['assistTile', 'stepEnable', 'stepScan']
      : ['stepWifi', 'stepEnable', 'stepScan'];
  const downloadReady = download && !!helper;
  function primaryLabel() {
    if (connected) return t('done');
    if (downloadReady) return t('returnPair');
    if (needsHelper) return t('helpRetry');
    if (!status) return t('generate');
    if (!status.adb_available) return t('redetect');
    return t(working ? 'inProgress' : 'regenerate');
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t('dialogTitle')}
      closeLabel={t('close')}
      description={t('description')}
      className="dsh-adb-modal"
      contentClassName="adb-scroll"
      footer={
        <>
          {active && !download && (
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
            disabled={connected ? false : switching}
            onClick={
              connected
                ? onClose
                : downloadReady
                  ? () => void selectMode('assisted')
                  : restart
            }
          >
            {primaryLabel()}
          </Button>
        </>
      }
    >
      <style>{styles}</style>
      <div className="adb-content" ref={panelRef} tabIndex={-1}>
        <div role="group" className="adb-modes" aria-label={t('chooseMode')}>
          <button
            type="button"
            aria-pressed={mode === 'normal'}
            disabled={switching}
            onClick={() => {
              if (mode !== 'normal') void selectMode('normal');
            }}
          >
            <WifiIcon aria-hidden="true" />
            {t('normalPair')}
          </button>
          <button
            type="button"
            aria-pressed={mode !== 'normal'}
            disabled={switching}
            onClick={() => {
              if (!assisted) void selectMode('assisted');
            }}
          >
            <PhoneIcon aria-hidden="true" />
            {t('assistPair')}
          </button>
        </div>
        <section className="adb-main" data-mode={mode}>
          <div className="adb-scan">
            <div className="adb-code-frame">
              {qr ? (
                <img
                  className="adb-qr"
                  src={qr}
                  key={qr}
                  alt={t(
                    download ? 'helpAlt' : assisted ? 'assistAlt' : 'qrAlt',
                  )}
                />
              ) : (
                <div className="adb-result" data-connected={connected}>
                  {connected && (
                    <PhoneIcon width={34} height={34} aria-hidden="true" />
                  )}
                  <span role="status">{subtitle}</span>
                </div>
              )}
            </div>
            {qr && (
              <div className="adb-feedback">
                <span role="status">{subtitle}</span>
                <time
                  aria-label={t('remaining', { seconds })}
                  dateTime={`PT${seconds}S`}
                  data-urgent={seconds <= 20}
                >
                  {timer}
                </time>
              </div>
            )}
          </div>
          <div className="adb-guide">
            <h3>
              {t(
                download
                  ? 'downloadTitle'
                  : assisted
                    ? 'helpPair'
                    : 'normalTitle',
              )}
            </h3>
            <ol className="adb-steps">
              {steps.map((step, index) => (
                <li key={step}>
                  <span aria-hidden="true">{index + 1}</span>
                  <div>{t(step)}</div>
                </li>
              ))}
            </ol>
            {download && helper && (
              <a
                className="adb-direct"
                href={helper.url}
                download="adb-connect.apk"
                rel="noreferrer"
              >
                {t('helpLink')}
              </a>
            )}
            {!download && !connected && (
              <button
                type="button"
                className="adb-help-toggle"
                disabled={switching}
                onClick={() => void selectMode('download')}
              >
                {t(assisted ? 'helpInstall' : 'helpTitle')}
              </button>
            )}
          </div>
        </section>
        {error && (
          <p className="adb-error" role="alert">
            {error}
          </p>
        )}
        {mode !== 'normal' && helper && (
          <div className="adb-network">
            <label className="adb-setting-row">
              <span>{t('helpNetwork')}</span>
              {helper.addresses.length > 1 ? (
                <select
                  disabled={switching}
                  value={helper.address}
                  onChange={(event) =>
                    void selectMode(mode, event.currentTarget.value)
                  }
                >
                  {helper.addresses.map((address) => (
                    <option key={address}>{address}</option>
                  ))}
                </select>
              ) : (
                <code>{helper.address}</code>
              )}
            </label>
            {download && (
              <details>
                <summary>{t('helpHash')}</summary>
                <code className="adb-path">{helper.sha256}</code>
              </details>
            )}
          </div>
        )}
        <details
          className="adb-options"
          open={settingsOpen}
          onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
        >
          <summary>
            <SettingsIcon aria-hidden="true" />
            <span>{t('options')}</span>
            <span className="adb-hint">
              {t(
                status?.message_mode === 'steer'
                  ? 'modeSteer'
                  : 'modeFollowup',
              )}
            </span>
          </summary>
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
                      status?.message_mode === 'steer' ? 'followup' : 'steer',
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
          <section className="adb-path-settings">
            <strong>{t('pathTitle')}</strong>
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
          </section>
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
        { panel: React.RefObject<HTMLDivElement>; close(): void } | undefined;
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
