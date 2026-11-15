import HealthGlyph from './icons/health.svg?react';
import ChevronDownGlyph from './icons/chevron-down.svg?react';
import css from './client.css' with { type: 'text' };
import * as React from 'react';
import { Button, Input, Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ClientContext } from './client-types.js';
import type { AuthView, Settings } from './types.js';
import zh from '../locale/zh-CN.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
const API = 'api/plutocrown-xiaomi-wearable-health/';
const NS = 'plutocrown.xiaomiWearableHealth',
  SECTION = 'plutocrown-xiaomi-wearable-health';

interface View {
  bound: boolean;
  auth_state: string;
  settings: Settings;
  login: AuthView;
}
export const inject = ['slots', 'locale'];
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, {
    zh: zh.ui,
    en: en.ui satisfies Record<keyof typeof zh.ui, string>,
  }));
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  const t = ctx.locale.bind(NS);
  function Icon({ size }: { size: number }) {
    return (
      <HealthGlyph width={size} height={size} />
    );
  }
  function Panel() {
    const [view, setView] = React.useState<View | null>(null),
      [settings, setSettings] = React.useState<Settings | null>(null);
    const [busy, setBusy] = React.useState(false),
      [error, setError] = React.useState(''),
      [days, setDays] = React.useState(3);
    const [regionOpen, setRegionOpen] = React.useState(false);
    const timezoneId = React.useId(), daysId = React.useId();
    const [result, setResult] = React.useState<Record<string, any> | null>(
      null,
    );
    const alive = React.useRef(false),
      requests = React.useRef(new Set<AbortController>()),
      generation = React.useRef(0);
    async function call(path: string, body?: unknown): Promise<any> {
      const controller = new AbortController();
      requests.current.add(controller);
      try {
        const response = await fetch(new URL(API + path, document.baseURI), {
          method: body === undefined ? 'GET' : 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers:
            body === undefined
              ? undefined
              : { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        });
        const value = await response.json();
        if (!response.ok)
          throw new Error(
            typeof value.error === 'string' ? value.error : t('error'),
          );
        return value;
      } finally {
        requests.current.delete(controller);
      }
    }
    async function refresh() {
      const revision = generation.current;
      const value = (await call('status')) as View;
      if (alive.current && revision === generation.current) {
        setView(value);
        setSettings((saved) => saved ?? value.settings);
      }
    }
    React.useEffect(() => {
      alive.current = true;
      void refresh().catch((error) => {
        if (alive.current)
          setError(error instanceof Error ? error.message : t('error'));
      });
      return () => {
        alive.current = false;
        generation.current++;
        for (const controller of requests.current) controller.abort();
        requests.current.clear();
      };
    }, []);
    React.useEffect(() => {
      if (view?.login.phase !== 'pending') return;
      const timer = setInterval(() => {
        void refresh().catch((error) => {
          if (alive.current)
            setError(error instanceof Error ? error.message : t('error'));
        });
      }, 2500);
      return () => clearInterval(timer);
    }, [view?.login.phase]);
    async function act(action: string, body: unknown = {}) {
      if (busy) return;
      const id = ++generation.current;
      setBusy(true);
      setError('');
      try {
        const value = await call(action, body);
        if (!alive.current || id !== generation.current) return;
        if (action === 'query') setResult(value);
        else {
          if (action === 'disconnect') setResult(null);
          await refresh();
        }
      } catch (error) {
        if (alive.current && id === generation.current)
          setError(error instanceof Error ? error.message : t('error'));
      } finally {
        if (alive.current && id === generation.current) setBusy(false);
      }
    }
    const phase = view?.login.phase ?? 'idle',
      sample = result?.sample;
    return (
      <div className="pwh">
        <p className="pwh-intro">{t('description')}</p>
        <section className="pwh-group" aria-label={t('account')}>
          <div className="pwh-heading">
            <h3>{t('account')}</h3>
            <span className="pwh-status" role="status">
              {view
                ? t(view.auth_state === 'reauth_required' ? 'reauth' : view.bound ? 'bound' : 'unbound')
                : t('loading')}
            </span>
          </div>
          <p className="pwh-description">{t('privacy')}</p>
          <div className="pwh-actions">
            <Button
              variant="primary"
              size="sm"
              disabled={busy || phase === 'pending'}
              onClick={() => { void act('login'); }}
            >
              {t('login')}
            </Button>
            {phase === 'pending' && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void act('cancel'); }}>
                {t('cancel')}
              </Button>
            )}
            {view?.bound && (
              <Button variant="ghost" size="sm" className="pwh-danger" disabled={busy} onClick={() => { void act('disconnect'); }}>
                {t('disconnect')}
              </Button>
            )}
          </div>
          {phase !== 'idle' && <p className="pwh-feedback" role="status">{t(phase)}</p>}
          {phase === 'pending' && (
            <div className="pwh-login">
              <p className="pwh-description">{t('pending')}</p>
              {view?.login.qrData && (
                <img className="pwh-qr" src={view.login.qrData} width="208" height="208" alt={t('login')} />
              )}
              {view?.login.loginUrl && (
                <a href={view.login.loginUrl} target="_blank" rel="noopener noreferrer">{t('open')}</a>
              )}
            </div>
          )}
          {phase === 'confirmation_required' && view?.login.confirmationUrl && (
            <p className="pwh-feedback">
              <a href={view.login.confirmationUrl} target="_blank" rel="noopener noreferrer">{t('confirm')}</a>
            </p>
          )}
        </section>
        <section className="pwh-group" aria-label={t('preferences')}>
          <div className="pwh-heading"><h3>{t('preferences')}</h3></div>
          {settings ? (
            <>
              <div className="pwh-row">
                <div className="pwh-row-text">
                  <span>{t('region')}</span>
                  <p className="pwh-description">{t('regionHint')}</p>
                </div>
                <div className="pwh-control">
                  <Menu
                    open={regionOpen}
                    onClose={() => setRegionOpen(false)}
                    portal
                    align="end"
                    selectedId={settings.region}
                    items={(['cn', 'sg', 'de', 'us', 'ru', 'i2'] as const).map(region => ({ id: region, label: t('region_' + region), disabled: busy }))}
                    onSelect={region => {
                      setRegionOpen(false);
                      setSettings({ ...settings, region: region as Settings['region'] });
                    }}
                    anchor={
                      <Button
                        variant="outline"
                        size="sm"
                        className="pwh-selector"
                        disabled={busy}
                        aria-label={t('region')}
                        aria-haspopup="menu"
                        aria-expanded={regionOpen}
                        onClick={() => setRegionOpen(!regionOpen)}
                      >
                        {t('region_' + settings.region)}
                        <ChevronDownGlyph />
                      </Button>
                    }
                  />
                </div>
              </div>
              <div className="pwh-row">
                <div className="pwh-row-text">
                  <label htmlFor={timezoneId}>{t('timezone')}</label>
                  <p className="pwh-description">{t('timezoneHint')}</p>
                </div>
                <div className="pwh-control">
                  <Input
                    id={timezoneId}
                    value={settings.timezone}
                    disabled={busy}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={event => setSettings({ ...settings, timezone: event.target.value })}
                  />
                </div>
              </div>
              <div className="pwh-actions pwh-actions-end">
                <Button variant="primary" size="sm" disabled={busy} onClick={() => { void act('settings', settings); }}>
                  {t('save')}
                </Button>
              </div>
            </>
          ) : <p className="pwh-feedback" role="status">{t('loading')}</p>}
        </section>
        <section className="pwh-group" aria-label={t('records')}>
          <div className="pwh-heading"><h3>{t('records')}</h3></div>
          <p className="pwh-description">{t('policy')}</p>
          <div className="pwh-query-row">
            <span>{t('heart')}</span>
            <Button variant="outline" size="sm" disabled={busy || !view?.bound} onClick={() => { void act('query', { command: 'latest-heart-rate' }); }}>
              {t('query')}
            </Button>
          </div>
          <div className="pwh-query-row">
            <div className="pwh-row-text">
              <span>{t('sleep')}</span>
              <label className="pwh-description" htmlFor={daysId}>{t('days')}</label>
            </div>
            <div className="pwh-days">
              <div className="pwh-days-input">
                <Input id={daysId} type="number" min="1" max="7" step="1" value={days} onChange={event => setDays(Number(event.target.value))} />
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !view?.bound || !Number.isInteger(days) || days < 1 || days > 7}
                onClick={() => { void act('query', { command: 'sleep', days }); }}
              >
                {t('query')}
              </Button>
            </div>
          </div>
          {busy && <p className="pwh-feedback" role="status">{t('loading')}</p>}
          {result?.status === 'no_data' && <p className="pwh-feedback">{t('noData')}</p>}
          {result?.status === 'not_bound' && <p className="pwh-feedback">{t('notBound')}</p>}
          {['read_failed', 'reauth_required'].includes(result?.status) && <p className="pwh-feedback pwh-error">{t('readFailed')}</p>}
          {sample && (
            <div className="pwh-result">
              <div className="pwh-bpm">{sample.bpm} <small>bpm</small></div>
              <p className="pwh-description">{t(sample.stale ? 'stale' : 'synced')}</p>
              <dl>
                <dt>{t('at')}</dt>
                <dd>{new Intl.DateTimeFormat(undefined, {
                  timeZone: view?.settings.timezone, dateStyle: 'medium', timeStyle: 'medium',
                }).format(new Date(sample.measured_at))}</dd>
                <dt>{t('age')}</dt><dd>{sample.age_seconds}</dd>
              </dl>
            </div>
          )}
          {Array.isArray(result?.records) && result.records.length > 0 && (
            <div className="pwh-table">
              <table>
                <thead><tr><th>{t('date')}</th><th>{t('duration')}</th><th>{t('sessions')}</th></tr></thead>
                <tbody>
                  {result.records.map((record: Record<string, any>) => (
                    <tr key={record.date}><td>{record.date}</td><td>{record.asleep_min}</td><td>{record.sessions.length}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result && (
            <details><summary>{t('details')}</summary><pre>{JSON.stringify(result, null, 2)}</pre></details>
          )}
        </section>
        {error && <p className="pwh-feedback pwh-error" role="alert">{error}</p>}
      </div>
    );
  }
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: SECTION,
        label: () => t('title'),
        order: 17,
      },
      Panel,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: SECTION }, Icon),
  );
}
