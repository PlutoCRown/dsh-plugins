import * as React from 'react';
import type { Devices, Logs, Tasks } from './records.js';
import Refresh from './icons/refresh.svg?react';

interface Props {
  t(key: string): string;
  request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T>;
}

function useRead<T>(
  request: Props['request'],
  path: string,
  refresh: number,
): { data?: T; error?: string } {
  const [state, set] = React.useState<{
    path: string;
    refresh: number;
    data?: T;
    error?: string;
  }>();
  React.useEffect(() => {
    const abort = new AbortController();
    void request<T>(path, undefined, abort.signal).then(
      (data) => {
        if (!abort.signal.aborted) set({ path, refresh, data });
      },
      (error) => {
        if (!abort.signal.aborted)
          set({
            path,
            refresh,
            error: error instanceof Error ? error.message : String(error),
          });
      },
    );
    return () => abort.abort();
  }, [request, path, refresh]);
  return state?.path === path && state.refresh === refresh ? state : {};
}

interface Snapshot {
  devices: Devices;
  view: string | null;
}

function DeviceList({ snapshot, t }: { snapshot: Snapshot; t: Props['t'] }) {
  const { devices, view } = snapshot;
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [fallback, fail] = React.useState(false);
  React.useEffect(() => {
    if (!view) return;
    const timer = window.setTimeout(() => fail(true), 5000);
    const ready = (event: MessageEvent) => {
      if (
        event.source === frame.current?.contentWindow &&
        event.data === 'miloco-devices-ready'
      )
        clearTimeout(timer);
    };
    window.addEventListener('message', ready);
    return () => {
      window.removeEventListener('message', ready);
      clearTimeout(timer);
    };
  }, [view]);
  const rows = devices.map((device, index) => ({
    ...device,
    did: String(index),
    statusText: t(
      device.online === null
        ? 'unknown'
        : device.online
          ? 'deviceOnline'
          : 'deviceOffline',
    ),
  }));
  if (!view || fallback)
    return (
      <div className="pcm-card">
        <p className="pcm-read-note">{t('basicView')}</p>
        {rows.map((d) => (
          <div className="pcm-entry" key={d.did}>
            <span>
              {d.name}
              <small>{d.room}</small>
            </span>
            <span>{d.statusText}</span>
          </div>
        ))}
      </div>
    );
  // The opaque frame only receives display fields. It cannot call either host.
  const data = JSON.stringify({
    devices: rows,
    lang: t('viewLanguage'),
  }).replaceAll('<', '\\u003c');
  const script = view.replace(/<[/]script/gi, '<\\/script');
  const srcDoc = `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <div id="root"></div>
    <script type="application/json" id="data">${data}</script>
    <script>${script}</script>`;
  return (
    <iframe
      ref={frame}
      className="pcm-device-view"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      title={t('devices')}
      srcDoc={srcDoc}
    />
  );
}

function Reload({ t, reload }: { t: Props['t']; reload(): void }) {
  return (
    <button type="button" onClick={reload}>
      <Refresh />
      {t('reloadData')}
    </button>
  );
}
export function DevicesPanel({ request, t }: Props) {
  const [revision, refresh] = React.useReducer((n) => n + 1, 0);
  const { data, error } = useRead<Snapshot>(request, 'devices', revision);
  return (
    <section className="pcm-read">
      <div className="pcm-heading">
        <p>{t('deviceNote')}</p>
        <Reload t={t} reload={refresh} />
      </div>
      {error ? (
        <p className="pcm-error" role="alert">
          {error}
        </p>
      ) : !data ? (
        <p role="status">{t('loading')}</p>
      ) : !data.devices.length ? (
        <p>{t('noDevices')}</p>
      ) : (
        <DeviceList key={revision} snapshot={data} t={t} />
      )}
    </section>
  );
}

export function HistoryPanel({ request, t }: Props) {
  const [revision, refresh] = React.useReducer((n) => n + 1, 0);
  const [rule, selectRule] = React.useState('');
  const [since, selectTime] = React.useState('');
  const [cursors, setCursors] = React.useState<string[]>([]);
  const tasks = useRead<Tasks>(request, 'tasks', revision);
  const params = new URLSearchParams({ limit: '50' });
  if (rule) params.set('rule', rule);
  if (since) params.set('since', since);
  if (cursors.length) params.set('before', cursors[cursors.length - 1]);
  const { data, error } = useRead<Logs>(request, 'logs?' + params, revision);
  const rules =
    tasks.data?.flatMap((task) =>
      task.rule_briefs.map((r) => ({ ...r, status: task.status })),
    ) ?? [];
  const selected = rules.find((r) => r.rule_id === rule);
  const stamp = new Intl.DateTimeFormat(t('viewLanguage'), {
    dateStyle: 'medium',
    timeStyle: 'medium',
    hour12: false,
  });
  const last = data?.rule_logs.at(-1);
  const pageStart = cursors.length * 50;
  return (
    <section className="pcm-read">
      <div className="pcm-filters">
        <select
          aria-label={t('ruleFilter')}
          value={rule}
          onChange={(e) => {
            selectRule(e.target.value);
            setCursors([]);
          }}
        >
          <option value="">{t('allRules')}</option>
          {rule && !selected && <option value={rule}>{rule}</option>}
          {rules.map((r) => (
            <option key={r.rule_id} value={r.rule_id}>
              {r.query}
              {r.status === 'paused' ? ' · ' + t('paused') : ''}
            </option>
          ))}
        </select>
        <select
          aria-label={t('timeFilter')}
          value={since}
          onChange={(e) => {
            selectTime(e.target.value);
            setCursors([]);
          }}
        >
          {['', '24h', '7d', '30d'].map((value) => (
            <option key={value} value={value}>
              {t('range' + value)}
            </option>
          ))}
        </select>
        <Reload
          t={t}
          reload={() => {
            setCursors([]);
            refresh();
          }}
        />
      </div>
      {tasks.error && (
        <p role="alert">
          {t('taskUnavailable')} {tasks.error}
        </p>
      )}
      <p>{t('historyNote')}</p>
      {selected?.status === 'paused' && (
        <p className="pcm-paused">{t('pausedHint')}</p>
      )}
      {error ? (
        <p className="pcm-error" role="alert">
          {error}
        </p>
      ) : !data ? (
        <p role="status">{t('loading')}</p>
      ) : !last ? (
        <p role="status">{t('noLogs')}</p>
      ) : (
        <div className="pcm-card">
          <p className="pcm-read-note">
            {t('rangeCount')} {pageStart + data.total_items} · {t('pageCount')}{' '}
            {pageStart + 1}–{pageStart + data.rule_logs.length}
          </p>
          {data.rule_logs.map((row, i) => {
            const failed = row.kind === 'RULE_TRIGGER_FAILURE';
            const event =
              row.event === 'ENTERED'
                ? t('entered')
                : row.event === 'EXITED'
                  ? t('exited')
                  : row.event || t('triggered');
            return (
              <div key={i} className="pcm-entry">
                <div>
                  <strong>{row.rule_query || row.rule_name}</strong>
                  <small>
                    {row.rule_name} ·{' '}
                    <time dateTime={row.time}>
                      {stamp.format(new Date(row.time))}
                    </time>
                  </small>
                </div>
                <span data-event={failed ? 'failed' : row.event}>
                  {event}
                  {failed && ' · ' + t('failed')}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <div className="pcm-actions">
        {cursors.length > 0 && (
          <button
            type="button"
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            {t('newer')}
          </button>
        )}
        {data && last && data.total_items > data.rule_logs.length && (
          <button
            type="button"
            onClick={() => setCursors([...cursors, last.time])}
          >
            {t('older')}
          </button>
        )}
      </div>
    </section>
  );
}
