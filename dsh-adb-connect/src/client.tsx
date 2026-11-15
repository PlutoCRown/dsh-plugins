import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PairingSession } from './client-session.js';
import { styles } from './client-style.js';
import type {
  AdbClientContext,
  AdbCommandContribution,
  AdbCommandSession,
  ClientEnvironment,
} from './client-types.js';

export type { AdbClientContext, AdbCommandSession, ClientEnvironment } from './client-types.js';

function browserEnvironment(): ClientEnvironment {
  return {
    document,
    fetch: (input, init) => globalThis.fetch(input, init),
    setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms) as unknown as number,
    clearTimeout: (handle) => globalThis.clearTimeout(handle),
    now: () => Date.now(),
    AbortController,
    URLSearchParams,
  };
}

interface DialogProps {
  pairing: PairingSession;
  env: ClientEnvironment;
  dialogRef: React.RefObject<HTMLDialogElement>;
  onClose(): void;
}

function PairingDialog({ pairing, env, dialogRef, onClose }: DialogProps) {
  const [snapshot, setSnapshot] = React.useState(pairing.snapshot);
  const [path, setPath] = React.useState('');
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const titleId = React.useId();
  React.useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, [dialogRef]);
  React.useEffect(() => {
    const unsubscribe = pairing.subscribe(setSnapshot);
    void pairing.action('start');
    return () => {
      unsubscribe();
      pairing.close();
    };
  }, [pairing]);
  React.useEffect(() => {
    if (snapshot.status && !snapshot.status.adb_available) setSettingsOpen(true);
  }, [snapshot.status?.adb_available]);

  const { status, busy, error, now } = snapshot;
  const current = status?.session;
  const active = Boolean(current && ['waiting', 'pairing', 'connecting'].includes(current.state));
  const notice: Record<string, string> = {
    accepted: '已将连接信息送入本会话的 AI 队列。',
    failed: '连接成功，但通知会话失败，请检查服务日志。',
    interrupted: '通知结果未确认，请检查当前会话。',
    dispatching: '正在通知当前会话…',
  };
  let message = !status
    ? '正在检测 ADB…'
    : current?.detail ||
      (status.adb_available
        ? 'ADB 已就绪，点击生成二维码。'
        : '没有找到 ADB，请先安装或选择文件。');
  if (current?.state === 'connected' && status?.connection) {
    message = `已连接 ${status.connection.device?.model || 'Android 手机'}。${notice[status.connection.notification ?? ''] ?? ''}`;
  }
  const qr =
    current?.state === 'waiting'
      ? `api/adb-connect/qr?${new env.URLSearchParams({ session_id: pairing.sessionId, id: current.id })}`
      : undefined;

  return (
    <dialog
      ref={dialogRef}
      className="assistant-adb-modal"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          event.currentTarget.close();
      }}
    >
      <style>{styles}</style>
      <header>
        <h2 id={titleId}>ADB 二维码</h2>
        <button
          type="button"
          data-close
          aria-label="关闭"
          onClick={() => dialogRef.current?.close()}
        >
          ✕
        </button>
      </header>
      <p>
        <small>手机与运行 DSH 的电脑连接同一 Wi-Fi。连接结果会通知打开此弹窗时的会话。</small>
      </p>
      <ol>
        <li>手机开启开发者选项 → 无线调试。</li>
        <li>选择“使用二维码配对设备”，扫描下方二维码。</li>
      </ol>
      {qr && <img key={current!.id} src={qr} alt="Android 无线调试配对二维码" />}
      <p className="adb-status" role="status" aria-live="polite">
        {message}
      </p>
      <small>
        {active && current
          ? `剩余 ${Math.max(0, Math.ceil((current.expires_at - now) / 1000))} 秒`
          : ''}
      </small>
      {error && (
        <p className="adb-error" role="alert">
          {error}
        </p>
      )}
      <div className="adb-actions">
        <button
          type="button"
          className="adb-primary"
          disabled={busy || active || (!status && !error)}
          onClick={() => void pairing.action('start')}
        >
          {!status ? '生成二维码' : status.adb_available ? '重新生成二维码' : '重新检测'}
        </button>
        {active && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void pairing.action('cancel', { id: current?.id })}
          >
            取消配对
          </button>
        )}
      </div>
      <details open={settingsOpen} onToggle={(event) => setSettingsOpen(event.currentTarget.open)}>
        <summary>ADB 路径与安装</summary>
        <p className="adb-path">
          <small>{status?.adb_path || '未找到 ADB：请下载安装，或选择已有 adb 文件。'}</small>
        </p>
        <label>
          ADB 绝对路径
          <input
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder="/opt/homebrew/bin/adb"
            autoComplete="off"
          />
        </label>
        <div className="adb-actions adb-path-actions">
          {status?.picker_available && (
            <button type="button" disabled={busy} onClick={() => void pairing.action('pick')}>
              选择 ADB 文件…
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void pairing.action('path', { path })}
          >
            验证并保存
          </button>
        </div>
        <p>
          <a
            href="https://developer.android.com/tools/releases/platform-tools"
            target="_blank"
            rel="noopener noreferrer"
          >
            下载官方 Android SDK Platform-Tools ↗
          </a>
        </p>
        <small>
          Mac 已安装 Homebrew 时可运行：<code>brew install --cask android-platform-tools</code>
          。安装后点击“重新检测”。iPhone 不支持 ADB。
        </small>
      </details>
    </dialog>
  );
}

export function createAdbConnectClient(
  icon: NonNullable<AdbCommandContribution['icon']>,
  env: ClientEnvironment = browserEnvironment(),
  mount: typeof createRoot = createRoot,
) {
  return {
    inject: ['commandUi'],
    apply(ctx: AdbClientContext) {
      let modal: { dialog: React.RefObject<HTMLDialogElement>; close(): void } | undefined;
      function open(session: AdbCommandSession) {
        if (modal) {
          modal.dialog.current?.focus();
          return;
        }
        const opener = env.document.activeElement;
        const container = env.document.createElement('div');
        env.document.body.append(container);
        const dialog = React.createRef<HTMLDialogElement>();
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
        const owned = { dialog, close };
        modal = owned;
        try {
          root = mount(container);
          root.render(
            <PairingDialog pairing={pairing} env={env} dialogRef={dialog} onClose={close} />,
          );
        } catch (error) {
          close();
          throw error;
        }
      }
      ctx.effect(() =>
        ctx.commandUi.register({
          name: 'adb-qr',
          label: () => 'ADB 二维码',
          description: () => '扫码连接 Android 手机，并通知此会话',
          icon,
          available: (session) => !!session.sessionId,
          ui: { kind: 'action', run: open },
        }),
      );
      ctx.on('dispose', () => modal?.close());
    },
  };
}
