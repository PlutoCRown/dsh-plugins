import frameCss from './frame.css' with { type: 'text' };
import { installFrameTheme } from './theme.js';

/** Serialized into the isolated gateway document; no DSH host services. */
export function installFrame(autoLogin = false, css = ''): void {
  const NativeSocket = window.WebSocket;
  let active: WebSocket | undefined,
    pending = false,
    requested = false,
    submitted = false,
    disconnected = false;
  let phase = 'idle',
    submittedAt = 0,
    disposed = false,
    dismiss: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const report = (event: string, code?: number) => {
    void fetch('/diagnostic', {
      method: 'POST',
      keepalive: true,
      headers: {
        'X-DSH-Gateway': '1',
        'X-DSH-Gateway-Event': event,
        ...(code === undefined ? {} : { 'X-DSH-Gateway-Code': String(code) }),
      },
    }).catch(() => {});
  };
  const notice = document.createElement('div'),
    style = document.createElement('style');
  notice.className = 'dsh-gateway-toast';
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-live', 'polite');
  notice.setAttribute('aria-atomic', 'true');
  notice.hidden = true;
  style.textContent = css;
  document.head.append(style);
  function show(next: string, text = '', tone = 'progress', duration = 0) {
    if (disposed) return;
    if (next !== phase && next !== 'idle') report(next);
    if (dismiss !== undefined) clearTimeout(dismiss);
    dismiss = undefined;
    phase = next;
    notice.textContent = text;
    notice.dataset.phase = next;
    notice.dataset.tone = tone;
    notice.hidden = !text;
    notice.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    if (!notice.isConnected) document.body?.append(notice);
    if (duration)
      dismiss = setTimeout(() => {
        notice.hidden = true;
        dismiss = undefined;
      }, duration);
  }
  // The asset proxy rewrites the vendor's hash assignments to this helper.
  const setHash = (value: string) => {
    const before = location.href,
      next = new URL(before);
    next.hash = value;
    if (next.href === before) return;
    history.pushState(history.state, '', next.href);
    dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    dispatchEvent(
      new HashChangeEvent('hashchange', { oldURL: before, newURL: next.href }),
    );
  };
  (
    window as unknown as { __dshGatewaySetHash: typeof setHash }
  ).__dshGatewaySetHash = setHash;
  window.WebSocket = new Proxy(NativeSocket, {
    construct(Target, args: [string, string[]?]) {
      const url = new URL(args[0], location.href);
      if (url.pathname !== '/centrallinkws/')
        return Reflect.construct(Target, args) as WebSocket;
      const previous = active;
      active = undefined;
      previous?.close();
      report(previous ? 'socket-replaced' : 'socket-created');
      const socket = Reflect.construct(Target, args) as WebSocket;
      active = socket;
      for (const kind of ['open', 'message', 'error', 'close'])
        socket.addEventListener(
          kind,
          (event) => {
            if (active !== socket) {
              event.stopImmediatePropagation();
              return;
            }
            if (kind !== 'message')
              report(
                'socket-' + kind,
                kind === 'close' ? (event as CloseEvent).code : undefined,
              );
            if (kind === 'close' && autoLogin) {
              disconnected = true;
              submitted = false;
              controller.abort();
              show(
                'disconnected',
                '网关连接已断开，自动登录已停止。请通过左下角设置重新连接。',
                'error',
              );
            }
          },
          true,
        );
      return socket;
    },
  });
  const inspect = async () => {
    if (disposed) return;
    // A transport failure is terminal for this document. The vendor can briefly
    // remove/remount its form while rejecting a login; that must not re-arm it.
    if (disconnected) return;
    const input = document.querySelector<HTMLInputElement>(
        'input.pin-code-input',
      ),
      keypad = document.querySelector('.pin-keyboard');
    if (!input && !keypad) {
      requested = false;
      if (submitted) {
        submitted = false;
        show('connected', '已自动登录网关', 'success', 3000);
      } else if (phase !== 'connected') show('idle');
      return;
    }
    if (!autoLogin) return;
    if (submitted && Date.now() - submittedAt > 30_000 && phase === 'verifying')
      show('unconfirmed', '连接尚未确认，可通过左下角设置重新连接。', 'error');
    if (requested || pending || submitted) return;
    requested = true;
    pending = true;
    show('fetching', '正在自动获取登录码，无需手动输入…');
    try {
      const response = await fetch('/passcode', {
        method: 'POST',
        headers: { 'X-DSH-Gateway': '1' },
        signal: controller.signal,
      });
      const data = (await response.json()) as {
        passcode?: string;
        error?: string;
        manual?: boolean;
      };
      if (controller.signal.aborted) return;
      if (data.manual) {
        show('idle');
        return;
      }
      if (!response.ok || !data.passcode || !/^\d{6}$/.test(data.passcode))
        throw new Error(data.error ?? '请检查米家授权后重新连接。');
      const current = document.querySelector<HTMLInputElement>(
        'input.pin-code-input',
      );
      if (!current && !document.querySelector('.pin-keyboard')) {
        show('idle');
        return;
      }
      if (current?.disabled)
        throw new Error('登录表单正在验证，请稍后重新连接。');
      submitted = true;
      submittedAt = Date.now();
      show('verifying', '登录码已自动提交，正在连接网关…');
      if (current) {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set?.call(current, data.passcode);
        current.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        const clipboard = new DataTransfer();
        clipboard.setData('text/plain', data.passcode);
        document.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData: clipboard,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    } catch (error) {
      submitted = false;
      if (!controller.signal.aborted)
        show(
          'failed',
          `自动登录未完成：${error instanceof Error ? error.message : '请检查设置后重新连接。'}`,
          'error',
        );
    } finally {
      pending = false;
    }
  };
  const timer = setInterval(() => void inspect(), 1000);
  window.addEventListener(
    'pagehide',
    () => {
      report('pagehide');
      disposed = true;
      clearInterval(timer);
      if (dismiss !== undefined) clearTimeout(dismiss);
      controller.abort();
      active?.close();
      notice.remove();
      style.remove();
    },
    { once: true },
  );
  void inspect();
}
export const frameScript = (autoLogin: boolean, parentOrigin = ''): string =>
  `(${installFrameTheme.toString()})(${JSON.stringify(parentOrigin)});\n(${installFrame.toString()})(${JSON.stringify(autoLogin)}, ${JSON.stringify(frameCss)});`;
export function rewriteAsset(source: string): string {
  return source.replace(
    /\bwindow\.location\.hash\s*=\s*([A-Za-z_$][\w$]*)(?=[\s),;}])/g,
    'window.__dshGatewaySetHash($1)',
  );
}
