import * as React from 'react';
import type { ServerPolicy, ServerStatus } from './server-types.js';

export interface Connection {
  policy: ServerPolicy;
  home: string;
}

export function ServerPanel({
  t,
  server,
  value,
  edit,
  changed,
  save,
  act,
  check,
  connected,
}: {
  t(key: string): string;
  server: ServerStatus;
  value: Connection;
  edit(change: Connection | null): void;
  changed: boolean;
  save(): void;
  act(action: 'install' | 'start' | 'stop' | 'cancel'): void;
  check(): void;
  connected: boolean;
}) {
  const { policy, home } = value;
  const managed = policy.mode === 'managed';
  const locked = server.running || server.busy;
  const update = (patch: Partial<ServerPolicy>) =>
    edit({ home, policy: { ...policy, ...patch } });
  const directory = (
    <label className="pcm-field">
      {t('home')}
      <input
        type="text"
        value={home}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => edit({ policy, home: e.target.value })}
      />
      <span className="pcm-hint">
        {t(managed ? 'managedHome' : 'homeHint')}
      </span>
    </label>
  );
  return (
    <>
      <fieldset className="pcm-fieldset" disabled={locked}>
        <div className="pcm-modes" role="group" aria-label={t('serverMode')}>
          {(['managed', 'external'] as const).map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={policy.mode === mode}
              onClick={() => edit({ home, policy: { ...server.policy, mode } })}
            >
              {t(mode === 'managed' ? 'serverManaged' : 'serverExternal')}
            </button>
          ))}
        </div>
        {managed ? (
          <>
            {!server.installed && <p>{t('serverRequirements')}</p>}
            <details className="pcm-advanced">
              <summary>{t('advanced')}</summary>
              {directory}
              <label className="pcm-field">
                {t('serverPort')}
                <input
                  type="number"
                  min="1024"
                  max="65535"
                  value={policy.port || ''}
                  onChange={(e) => update({ port: Number(e.target.value) })}
                />
              </label>
              <label className="pcm-toggle">
                <input
                  type="checkbox"
                  checked={policy.autoStart}
                  onChange={(e) => update({ autoStart: e.target.checked })}
                />
                {t('serverAuto')}
              </label>
            </details>
          </>
        ) : (
          directory
        )}
      </fieldset>
      {changed ? (
        <div className="pcm-actions">
          <button
            type="button"
            className="pcm-primary"
            onClick={save}
            disabled={
              locked ||
              !home.trim() ||
              (managed &&
                (!Number.isInteger(policy.port) ||
                  policy.port < 1024 ||
                  policy.port > 65535))
            }
          >
            {t(managed ? 'serverSave' : 'saveAndCheck')}
          </button>
          <button type="button" onClick={() => edit(null)}>
            {t('discard')}
          </button>
        </div>
      ) : !managed ? (
        <div className="pcm-actions">
          <button type="button" className="pcm-primary" onClick={check}>
            {t('check')}
          </button>
        </div>
      ) : (
        <>
          {server.phase === 'failed' && (
            <p role="alert" className="pcm-error">
              {server.message}
            </p>
          )}
          {server.running && <p className="pcm-hint">{t('serverStopHint')}</p>}
          <div className="pcm-actions">
            {server.busy ? (
              server.phase !== 'stopping' && (
                <button type="button" onClick={() => act('cancel')}>
                  {t('serverCancel')}
                </button>
              )
            ) : server.running ? (
              <>
                {!connected && (
                  <button type="button" onClick={check}>
                    {t('check')}
                  </button>
                )}
                <button type="button" onClick={() => act('stop')}>
                  {t('serverStop')}
                </button>
              </>
            ) : (
              <>
                {server.installed && (
                  <button
                    type="button"
                    className="pcm-primary"
                    onClick={() => act('start')}
                  >
                    {t('serverStart')}
                  </button>
                )}
                <button
                  type="button"
                  className={server.installed ? undefined : 'pcm-primary'}
                  onClick={() => act('install')}
                >
                  {t(server.installed ? 'serverUpdate' : 'serverInstall')}
                </button>
              </>
            )}
            <a
              className="pcm-hint"
              href={server.license}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('serverLicense')}
            </a>
          </div>
          {server.logPath && (
            <details className="pcm-log">
              <summary>{t('serverLog')}</summary>
              <code>{server.logPath}</code>
            </details>
          )}
        </>
      )}
    </>
  );
}
