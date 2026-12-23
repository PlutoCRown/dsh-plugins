import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import WifiIcon from './icons/wifi.svg?react';
import PhoneIcon from './icons/phone.svg?react';
import SettingsIcon from './icons/settings.svg?react';
import { messageModeSchema, type ListedDevice } from './schema.js';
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
function ConnectedDevices({
  pairing,
  t,
}: Pick<DialogProps, 'pairing' | 't'>) {
  const [devices, setDevices] = React.useState<ListedDevice[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [sending, setSending] = React.useState('');
  const [sent, setSent] = React.useState('');
  const [error, setError] = React.useState('');
  async function refresh() {
    setLoading(true);
    setError('');
    setSent('');
    try {
      setDevices(await pairing.devices());
    } catch {
      setDevices([]);
      setError(t('devicesFailed'));
    } finally {
      setLoading(false);
    }
  }
  React.useEffect(() => {
    void refresh();
  }, [pairing]);
  async function send(endpoint: string) {
    setSending(endpoint);
    setSent('');
    setError('');
    try {
      await pairing.injectDevice(endpoint);
      setSent(endpoint);
    } catch {
      setError(t('sendFailed'));
    } finally {
      setSending('');
    }
  }
  return (
    <section className="adb-devices" aria-label={t('devices')}>
      <div className="adb-setting-row">
        <strong>{t('devices')}</strong>
        <Button
          variant="ghost"
          size="sm"
          disabled={loading || !!sending}
          onClick={() => void refresh()}
        >
          {t(loading ? 'refreshing' : 'refresh')}
        </Button>
      </div>
      {!loading && !error && !devices.length && (
        <p className="adb-hint">{t('noDevices')}</p>
      )}
      {devices.map(({ endpoint, model }) => (
        <div className="adb-device" key={endpoint}>
          <div>
            {model && <strong>{model}</strong>}
            <code className="adb-path">{endpoint}</code>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={loading || !!sending}
            title={t('injectHint')}
            onClick={() => void send(endpoint)}
          >
            {t(sending === endpoint ? 'sending' : 'send')}
          </Button>
        </div>
      ))}
      {sent && (
        <p role="status" className="adb-hint">
          {t('sent', { endpoint: sent })}
        </p>
      )}
      {error && (
        <p role="alert" className="adb-error">
          {error}
        </p>
      )}
    </section>
  );
}

const guides = [
  {
    mode: 'normal',
    title: 'normalTitle',
    steps: ['stepWifi', 'stepEnable', 'stepScan'],
  },
  {
    mode: 'assisted',
    title: 'helpPair',
    steps: ['assistTile', 'stepEnable', 'stepScan'],
  },
  {
    mode: 'download',
    title: 'downloadTitle',
    steps: ['installScan', 'installTile', 'installNext'],
  },
];

function PairingDialog({ pairing, env, panelRef, onClose, t }: DialogProps) {
  const [snapshot, setSnapshot] = React.useState(pairing.snapshot);
  const [draftPath, setDraftPath] = React.useState<string>();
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
  const { status, pending, error, now } = snapshot;
  const busy = !!pending;
  const preparing =
    busy &&
    pending !== 'settings' &&
    pending !== 'helper' &&
    pending !== 'helper-close';
  const path = draftPath ?? status?.adb_path ?? '';
  const current = status?.session;
  const helper = status?.helper;
  const download = mode === 'download';
  const assisted = mode === 'assisted';
  const working =
    current?.state === 'pairing' || current?.state === 'connecting';
  const connected = current?.state === 'connected' && !download && !preparing;
  const needsHelper = download && !helper;
  const switching = busy || working || (!status && !error);
  async function selectMode(next: Mode, address = helper?.address) {
    if (switching) return;
    if (next === 'normal') {
      if (helper) await pairing.action('helper-close', { id: helper.id });
      if (!pairing.snapshot.status?.helper) setMode('normal');
      return;
    }
    const waitingId = current?.state === 'waiting' ? current.id : undefined;
    if (
      (next === 'download' || waitingId) &&
      (!helper || address !== helper.address)
    ) {
      await pairing.action('helper', {
        id: waitingId,
        address,
        download_only: next === 'download',
      });
      if (!pairing.snapshot.status?.helper) return;
    }
    setMode(next);
  }
  async function restart() {
    if (download) return selectMode('download');
    await pairing.action('start', { id: current?.id });
    const result = pairing.snapshot;
    if (
      assisted &&
      !result.error &&
      !result.status?.helper &&
      result.status?.session?.state === 'waiting'
    )
      await pairing.action('helper', { id: result.status.session.id });
  }
  async function savePath(action: 'path' | 'pick') {
    await pairing.action(action, { id: current?.id, path });
    const result = pairing.snapshot;
    if (result.error || !result.status?.adb_available) return;
    if (action === 'pick' && result.status.session?.state === 'waiting')
      return;
    setDraftPath(undefined);
    if (
      !download &&
      (!current || current.state === 'waiting' || !status?.adb_available)
    )
      void restart();
  }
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
  const expired =
    !preparing &&
    (needsHelper ||
      (!download &&
        (current?.state === 'expired' ||
          (current?.state === 'waiting' && now >= current.expires_at))) ||
      (download && helper && now >= helper.expires_at));
  const qr =
    preparing || expired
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
  const subtitle = preparing
    ? t('loading')
    : needsHelper
      ? t('helpFailed')
      : download
        ? t('downloadLive')
        : assisted && helper && current?.state === 'waiting'
          ? t('waitingReport')
          : current?.state === 'waiting' && current.mdns_unavailable
            ? t('mdnsUnavailable')
            : message;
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
        <Button
          variant="primary"
          disabled={switching}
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
              if (!assisted || !helper) void selectMode('assisted');
            }}
          >
            <PhoneIcon aria-hidden="true" />
            {t('assistPair')}
          </button>
        </div>
        <section className="adb-main" data-mode={mode}>
          <div className="adb-scan">
            <div className="adb-code-frame">
              {connected || expired ? (
                <button
                  type="button"
                  className="adb-result adb-regenerate"
                  disabled={switching}
                  onClick={restart}
                >
                  {connected && (
                    <PhoneIcon width={34} height={34} aria-hidden="true" />
                  )}
                  <span role="status">
                    {connected
                      ? subtitle
                      : t(needsHelper ? 'helpFailed' : 'state.expired')}
                  </span>
                  <strong>{t('regenerate')}</strong>
                </button>
              ) : qr ? (
                <img
                  className="adb-qr"
                  src={qr}
                  key={qr}
                  alt={t(download ? 'helpAlt' : 'qrAlt')}
                />
              ) : (
                <div className="adb-result">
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
          <div className="adb-guides">
            {guides.map((guide) => (
              <div
                className="adb-guide"
                key={guide.mode}
                aria-hidden={guide.mode !== mode}
              >
                <h3>{t(guide.title)}</h3>
                <ol className="adb-steps">
                  {guide.steps.map((step, index) => (
                    <li key={step}>
                      <span aria-hidden="true">{index + 1}</span>
                      <div>{t(step)}</div>
                    </li>
                  ))}
                </ol>
                {guide.mode === 'download' ? (
                  <a
                    className="adb-direct"
                    href={download && !preparing ? helper?.url : undefined}
                    download="adb-connect.apk"
                    rel="noreferrer"
                  >
                    {t('helpLink')}
                  </a>
                ) : (
                  !connected && (
                    <button
                      type="button"
                      className="adb-help-toggle"
                      disabled={switching || guide.mode !== mode}
                      onClick={() =>
                        void selectMode(
                          guide.mode === 'normal' ? 'assisted' : 'download',
                        )
                      }
                    >
                      {t(
                        guide.mode === 'assisted'
                          ? 'helpInstall'
                          : 'helpTitle',
                      )}
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
        </section>
        {assisted &&
          !helper &&
          !busy &&
          !error &&
          current?.state === 'waiting' && (
            <button
              type="button"
              className="adb-help-toggle"
              onClick={() => void selectMode('assisted')}
            >
              {t('helpRetry')}
            </button>
          )}
        {error && (
          <p className="adb-error" role="alert">
            {error}
          </p>
        )}
        <div className="adb-setting-row">
          <strong>{t('messageTitle')}</strong>
          <div
            className="adb-modes adb-notify"
            role="group"
            aria-label={t('messageTitle')}
          >
            {messageModeSchema.options.map((value) => (
              <button
                key={value}
                type="button"
                disabled={!status || busy}
                aria-pressed={status?.message_mode === value}
                title={t('modeHint.' + value)}
                onClick={() => {
                  if (status?.message_mode !== value)
                    void pairing.action('settings', { message_mode: value });
                }}
              >
                {t('mode.' + value)}
              </button>
            ))}
          </div>
        </div>
        {status?.adb_available && (
          <ConnectedDevices
            pairing={pairing}
            t={t}
            key={
              status.adb_path +
              ':' +
              (current?.state === 'connected' ? current.id : '')
            }
          />
        )}
        <details
          className="adb-options"
          open={settingsOpen}
          onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
        >
          <summary>
            <SettingsIcon aria-hidden="true" />
            <span>{t('options')}</span>
          </summary>
          <section className="adb-path-content">
            {mode !== 'normal' && helper && helper.addresses.length > 1 && (
              <label className="adb-setting-row">
                <span>{t('helpNetwork')}</span>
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
              </label>
            )}
            {download && helper && (
              <details>
                <summary>{t('helpHash')}</summary>
                <code className="adb-path">{helper.sha256}</code>
              </details>
            )}
            {status && !status.adb_available && (
              <p className="adb-hint">{t('pathMissing')}</p>
            )}
            <div className="adb-field">
              <label htmlFor={pathId}>{t('pathLabel')}</label>
              <Input
                id={pathId}
                value={path}
                disabled={switching}
                onChange={(event) => setDraftPath(event.target.value)}
                placeholder="/opt/homebrew/bin/adb"
                autoComplete="off"
              />
            </div>
            <div className="adb-path-actions">
              {status?.picker_available && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={switching}
                  onClick={() => void savePath('pick')}
                >
                  {t('pickPath')}
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                disabled={switching || !path.trim()}
                onClick={() => void savePath('path')}
              >
                {t('savePath')}
              </Button>
            </div>
            {status && !status.adb_available && (
              <>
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
              </>
            )}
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
      const dictionaries = {
        zh: zh.ui,
        en: en.ui satisfies Record<keyof typeof zh.ui, string>,
      };
      ctx.effect(() => ctx.locale.register(NS, dictionaries));
      const translate = ctx.locale.bind(NS);
      function localized(key: string) {
        const text = translate(key);
        if (text !== key) return text;
        // An open dialog can outlive the host locale registry during hot reload.
        const language = env.document.documentElement.lang.startsWith('zh')
          ? 'zh'
          : 'en';
        const dictionary: Record<string, string> = dictionaries[language];
        return dictionary[key] ?? key;
      }
      const t: Translate = (key, values) =>
        Object.entries(values ?? {}).reduce(
          (text, [name, value]) =>
            text.replaceAll(`{${name}}`, String(value)),
          localized(key),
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
        const pairing = new PairingSession(session.sessionId ?? '', env, t);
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
