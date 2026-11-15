import * as React from 'react';
import type { ServerPolicy, ServerStatus } from './server-types.js';
export type ServerRequest = <T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) => Promise<T>;
export function ServerPanel({
  request,
  t,
}: {
  request: ServerRequest;
  t(key: string): string;
}) {
  const [status, setStatus] = React.useState<ServerStatus | null>(null),
    [draft, setDraft] = React.useState<ServerPolicy | null>(null);
  const [error, setError] = React.useState(''),
    [sending, setSending] = React.useState(false);
  const lifetime = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    const abort = new AbortController();
    lifetime.current = abort;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const value = await request<ServerStatus>(
          'server',
          undefined,
          abort.signal,
        );
        if (!abort.signal.aborted) {
          setStatus(value);
          setDraft((current) => current ?? value.policy);
        }
      } catch (e) {
        if (!abort.signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      }
      if (!abort.signal.aborted) timer = setTimeout(() => void load(), 2000);
    };
    void load();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [request]);
  const changed = Boolean(
    draft && status && JSON.stringify(draft) !== JSON.stringify(status.policy),
  );
  const run = async (action: () => Promise<ServerStatus>, save = false) => {
    const signal = lifetime.current?.signal;
    if (sending || !signal || signal.aborted) return;
    setSending(true);
    setError('');
    try {
      const value = await action();
      if (!signal.aborted) {
        setStatus(value);
        if (save) setDraft(value.policy);
      }
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!signal.aborted) setSending(false);
    }
  };
  const act = (action: string) =>
    run(() =>
      request<ServerStatus>(
        'server/action',
        { action },
        lifetime.current!.signal,
      ),
    );
  const locked = sending || status?.busy || status?.running;
  return (
    <section className="pcm-card">
      <h3>{t('serverTitle')}</h3>
      <p>{t('serverHint')}</p>
      <p className="pcm-hint">{t('serverRequirements')}</p>
      {draft && (
        <>
          <fieldset
            disabled={Boolean(locked)}
            className="pcm-fieldset"
          >
            <label className="pcm-field">
              {t('serverMode')}
              <select
                value={draft.mode}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    mode: event.target.value as ServerPolicy['mode'],
                  })
                }
              >
                <option value="managed">{t('serverManaged')}</option>
                <option value="external">{t('serverExternal')}</option>
              </select>
            </label>
            {draft.mode === 'external' && (
              <p className="pcm-hint">{t('serverExternalHint')}</p>
            )}
            {draft.mode === 'managed' && (
              <p className="pcm-hint">{t('serverDataHint')}</p>
            )}
            <label className="pcm-field">
              {t('serverRef')}
              <input
                type="text"
                value={draft.ref}
                spellCheck={false}
                onChange={(event) =>
                  setDraft({ ...draft, ref: event.target.value })
                }
              />
            </label>
            <label className="pcm-field">
              {t('serverPort')}
              <input
                type="number"
                min="1024"
                max="65535"
                value={draft.port}
                onChange={(event) =>
                  setDraft({ ...draft, port: Number(event.target.value) })
                }
              />
            </label>
            <label className="pcm-toggle">
              <input
                type="checkbox"
                checked={draft.autoStart}
                onChange={(event) =>
                  setDraft({ ...draft, autoStart: event.target.checked })
                }
              />
              {t('serverAuto')}
            </label>
            <p className="pcm-hint">{t('serverModeHint')}</p>
            <button
              type="button"
              disabled={!changed}
              onClick={() =>
                void run(
                  () =>
                    request<ServerStatus>(
                      'server',
                      draft,
                      lifetime.current!.signal,
                    ),
                  true,
                )
              }
            >
              {t('serverSave')}
            </button>
          </fieldset>
          <p role="status">
            {status?.installed
              ? `${t('serverInstalled')}：${status.release?.revision}`
              : t('serverMissing')}
          </p>
          {status?.message && (
            <p
              role="status"
              className={status.phase === 'failed' ? 'pcm-error' : undefined}
            >
              {status.message}
            </p>
          )}
          <div className="pcm-actions">
            <button
              type="button"
              disabled={Boolean(locked || changed)}
              onClick={() => void act('install')}
            >
              {t(status?.installed ? 'serverUpdate' : 'serverInstall')}
            </button>
            <button
              type="button"
              disabled={Boolean(
                sending ||
                status?.busy ||
                status?.running ||
                !status?.installed ||
                status.policy.mode !== 'managed' ||
                changed,
              )}
              onClick={() => void act('start')}
            >
              {t('serverStart')}
            </button>
            <button
              type="button"
              disabled={Boolean(sending || status?.busy || !status?.running)}
              onClick={() => void act('stop')}
            >
              {t('serverStop')}
            </button>
            {status?.busy && status.phase !== 'stopping' && (
              <button
                type="button"
                disabled={sending}
                onClick={() => void act('cancel')}
              >
                {t('serverCancel')}
              </button>
            )}
          </div>
          <p className="pcm-hint">{t('serverStopHint')}</p>
          {status?.dashboardUrl && (
            <p>
              <a
                href={status.dashboardUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('serverDashboard')}
              </a>
            </p>
          )}
          {status?.logPath && (
            <p className="pcm-hint">
              {t('serverLog')}：<code>{status.logPath}</code>
            </p>
          )}
        </>
      )}
      {error && (
        <p className="pcm-error" role="alert">
          {error}
        </p>
      )}
      <p>
        <a
          href="https://github.com/XiaoMi/xiaomi-miloco/blob/main/LICENSE.md"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('serverLicense')}
        </a>
      </p>
    </section>
  );
}
