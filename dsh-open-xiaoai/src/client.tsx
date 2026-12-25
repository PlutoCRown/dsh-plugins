import { z } from 'zod';
import { createRequest } from './client-request.js';
import {
  selectionSchema,
  publicSettingsSchema,
  transportSchema,
  statusSchema,
  volumeSchema,
} from './public.js';
import SpeakerSettingsGlyph from './icons/settings.svg?react';
import SpeakerTargetGlyph from './icons/target.svg?react';
import css from './client.css' with { type: 'text' };
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
import * as React from 'react';
import {
  Button,
  Input,
  Switch,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives';
import type { ClientContext } from './client-types.js';
import type { PublicSettings, Selection } from './types.js';

type Status = z.infer<typeof statusSchema>;

const NS = 'plutocrown.open-xiaoai';
export const inject = ['slots', 'locale'];
function SettingsIcon({ size }: { size: number }) {
  return <SpeakerSettingsGlyph width={size} height={size} />;
}
export function apply(ctx: ClientContext): void {
  ctx.effect(() =>
    ctx.locale.register(NS, {
      zh: zh.ui,
      en: en.ui satisfies Record<keyof typeof zh.ui, string>,
    }),
  );
  const t = ctx.locale.bind(NS);
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  const request = createRequest(document.baseURI, lifetime.signal, t);
  let selected: Selection | null = null,
    revision = 0;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const snapshot = () => selected;
  const publish = (value: Selection) => {
    selected = {
      targetSession: value.targetSession,
      takeover: value.takeover,
      breezeAutoStart: value.breezeAutoStart,
      breezeVolume: value.breezeVolume,
      customWake: value.customWake,
      continuous: value.continuous,
      bargeIn: value.bargeIn,
      dialogueLights: value.dialogueLights,
    };
    revision++;
    for (const listener of listeners) listener();
  };
  async function refresh(signal: AbortSignal) {
    const version = revision,
      value = await request('target', selectionSchema, undefined, signal);
    if (version === revision && !signal.aborted) publish(value);
  }
  async function choose(sessionId: string, signal: AbortSignal) {
    revision++;
    const value = await request(
      'target',
      selectionSchema,
      { sessionId },
      signal,
    );
    if (!signal.aborted) publish(value);
  }
  function SpeakerView({ sessionId }: { sessionId: string }) {
    const selection = React.useSyncExternalStore(subscribe, snapshot);
    if (!sessionId || selection?.targetSession !== sessionId) return null;
    return (
      <div className="pox-view" data-conversation-composer-overlay="">
        <div className="pox-scroll">
          <Panel key={sessionId} />
        </div>
      </div>
    );
  }

  // DSH shares the view roster across headers. Register only while a target
  // header is mounted, including when the same conversation has multiple panes.
  let panes = 0;
  let unregister: (() => void) | undefined;
  function mountView() {
    if (!panes) {
      unregister = ctx.slots.inject('conversation.view', () =>
        ctx.slots.register(
          {
            name: 'conversation.view',
            id: 'plutocrown-open-xiaoai',
            order: 26,
            label: () => t('title'),
            locale: NS,
          },
          SpeakerView,
        ),
      );
    }
    panes++;
    return () => {
      if (--panes === 0) {
        unregister?.();
        unregister = undefined;
      }
    };
  }

  function TargetButton({ sessionId }: { sessionId: string }) {
    const selection = React.useSyncExternalStore(subscribe, snapshot);
    const [busy, setBusy] = React.useState(false),
      [error, setError] = React.useState('');
    const controller = React.useRef<AbortController | null>(null);
    const active = Boolean(sessionId) && selection?.targetSession === sessionId;
    const anchor = React.useRef<HTMLSpanElement>(null);
    React.useLayoutEffect(() => {
      if (active) return mountView();
      // Only split layouts can have a registered speaker view in a non-target pane.
      const header = anchor.current?.closest('header');
      if (!header) return;
      const hide = () => {
        for (const tab of header.querySelectorAll(
          '[data-conversation-tabs] [role="tab"]',
        )) {
          tab.classList.toggle(
            'pox-hidden-tab',
            tab.textContent === t('title'),
          );
        }
      };
      hide();
      const observer = new MutationObserver(hide);
      observer.observe(header, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      return () => {
        observer.disconnect();
        header
          .querySelectorAll('.pox-hidden-tab')
          .forEach((tab) => tab.classList.remove('pox-hidden-tab'));
      };
    }, [active]);
    React.useEffect(() => {
      const abort = new AbortController();
      controller.current = abort;
      setBusy(false);
      setError('');
      let timer: ReturnType<typeof setTimeout>;
      let reading = false;
      const load = async () => {
        if (reading) return;
        clearTimeout(timer);
        reading = true;
        const version = revision;
        try {
          await refresh(abort.signal);
          if (!abort.signal.aborted) setError('');
        } catch (e) {
          if (!abort.signal.aborted && version === revision) {
            setError(e instanceof Error ? e.message : String(e));
            timer = setTimeout(load, 10000);
          }
        } finally {
          reading = false;
        }
      };
      void load();
      window.addEventListener('focus', load);
      return () => {
        abort.abort();
        clearTimeout(timer);
        window.removeEventListener('focus', load);
      };
    }, [sessionId]);
    const select = async () => {
      if (busy || !controller.current || active) return;
      const signal = controller.current.signal;
      setBusy(true);
      setError('');
      try {
        await choose(sessionId, signal);
      } catch (e) {
        if (!signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
        if (!signal.aborted) await refresh(signal).catch(() => {});
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    };
    const label =
      error ||
      t(active ? (selection?.takeover ? 'chosen' : 'chosenOff') : 'choose');
    return (
      <span ref={anchor} className="pox-target-anchor">
        <Tooltip label={label} side="bottom" align="end" portal>
          <span className="pox-target-anchor">
            <Button
              type="button"
              size="sm"
              className="pox-target"
              aria-label={label}
              aria-pressed={active}
              aria-busy={busy}
              disabled={busy || !sessionId}
              data-error={Boolean(error)}
              onClick={() => void select()}
            >
              <SpeakerTargetGlyph />
            </Button>
          </span>
        </Tooltip>
        <span className="pox-announcement" role={error ? 'alert' : 'status'}>
          {active ? label : error}
        </span>
      </span>
    );
  }
  function VolumeRow({
    name,
    value,
    save,
  }: {
    name: 'speakerVolume' | 'breezeVolume';
    value: number | null;
    save: (level: number, signal: AbortSignal) => Promise<void>;
  }) {
    const id = React.useId();
    const [draft, setDraft] = React.useState<number | null>(null);
    const [error, setError] = React.useState('');
    const controller = React.useRef<AbortController | null>(null);
    const pending = React.useRef<Promise<void> | null>(null);
    const dirty = React.useRef(false);
    const shown = draft ?? value;
    React.useEffect(() => {
      const abort = new AbortController();
      controller.current = abort;
      return () => abort.abort();
    }, []);
    // Save each slider independently. Disabling the panel would drop keyboard
    // focus and a slower response could overwrite the next drag.
    const commit = () => {
      const signal = controller.current?.signal;
      if (!dirty.current || draft === null || !signal) return;
      dirty.current = false;
      if (value === null || (!pending.current && draft === value)) {
        setDraft(null);
        return;
      }
      const write = (pending.current ?? Promise.resolve()).then(async () => {
        if (signal.aborted) return;
        setError('');
        try {
          await save(draft, signal);
        } catch (e) {
          if (!signal.aborted)
            setError(e instanceof Error ? e.message : String(e));
        } finally {
          if (pending.current === write) {
            pending.current = null;
            if (!dirty.current && !signal.aborted) setDraft(null);
          }
        }
      });
      pending.current = write;
    };
    return (
      <div className="pox-row">
        <div className="pox-row-text">
          <label htmlFor={id}>{t(name)}</label>
          <p className="pox-hint">
            {t(value === null ? 'volumeUnavailable' : name + 'Hint')}
          </p>
          {error && (
            <p className="pox-hint pox-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="pox-control pox-volume">
          <input
            id={id}
            type="range"
            min={0}
            max={100}
            step={1}
            disabled={value === null}
            value={shown ?? 0}
            onChange={(event) => {
              dirty.current = true;
              setDraft(event.currentTarget.valueAsNumber);
            }}
            onPointerUp={commit}
            onPointerCancel={() => {
              dirty.current = false;
              setDraft(null);
            }}
            onKeyUp={commit}
            onBlur={commit}
          />
          <output htmlFor={id}>{shown ?? '—'}</output>
        </div>
      </div>
    );
  }
  function Panel() {
    const selection = React.useSyncExternalStore(subscribe, snapshot);
    const [settings, setSettings] = React.useState<PublicSettings | null>(null),
      [status, setStatus] = React.useState<Status | null>(null);
    const [busy, setBusy] = React.useState(false),
      [error, setError] = React.useState(''),
      [pollError, setPollError] = React.useState(''),
      [notice, setNotice] = React.useState(''),
      [url, setUrl] = React.useState('');
    const volumeRevision = React.useRef(0);
    const retryInitial = React.useRef(false);
    const controller = React.useRef<AbortController | null>(null);
    const run = async (action: (signal: AbortSignal) => Promise<void>) => {
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      setBusy(true);
      setError('');
      setNotice('');
      try {
        await action(abort.signal);
      } catch (e) {
        if (!abort.signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!abort.signal.aborted) setBusy(false);
      }
    };
    const load = () =>
      run(async (signal) => {
        retryInitial.current = false;
        const version = revision;
        const value = await request(
          'settings',
          publicSettingsSchema,
          undefined,
          signal,
        ).catch((e) => {
          // Recover the initial form after the status route comes back.
          // A manual reload must never overwrite a draft in the background.
          if (!signal.aborted && !settings) retryInitial.current = true;
          throw e;
        });
        if (signal.aborted) return;
        setSettings(value);
        setUrl('');
        if (version === revision) publish(value);
      });
    React.useEffect(() => {
      const abort = new AbortController();
      void load();
      let timer: ReturnType<typeof setTimeout>;
      const poll = async () => {
        const version = revision,
          levelVersion = volumeRevision.current;
        try {
          const value = await request(
            'status',
            statusSchema,
            undefined,
            abort.signal,
          );
          if (!abort.signal.aborted) {
            setPollError('');
            if (retryInitial.current) void load();
            if (levelVersion === volumeRevision.current) setStatus(value);
            if (version === revision) publish(value);
          }
        } catch (e) {
          if (!abort.signal.aborted)
            setPollError(e instanceof Error ? e.message : String(e));
        }
        if (!abort.signal.aborted) timer = setTimeout(() => void poll(), 2500);
      };
      void poll();
      return () => {
        abort.abort();
        controller.current?.abort();
        clearTimeout(timer);
      };
    }, []);
    const toggle = (
      key:
        | 'takeover'
        | 'breezeAutoStart'
        | 'customWake'
        | 'continuous'
        | 'bargeIn'
        | 'dialogueLights',
      checked: boolean,
    ) =>
      run(async (signal) => {
        const sessionId = selection?.targetSession;
        revision++;
        try {
          const value =
            key === 'takeover'
              ? await request(
                  'takeover',
                  selectionSchema,
                  { sessionId, takeover: checked },
                  signal,
                )
              : await request(
                  'settings',
                  publicSettingsSchema,
                  { [key]: checked },
                  signal,
                );
          if (!signal.aborted) publish(value);
        } catch (error) {
          if (!signal.aborted) await refresh(signal).catch(() => {});
          throw error;
        }
      });
    const saveBreezeVolume = async (
      breezeVolume: number,
      signal: AbortSignal,
    ) => {
      revision++;
      const value = await request(
        'settings',
        publicSettingsSchema,
        { breezeVolume },
        signal,
      );
      if (!signal.aborted) publish(value);
    };
    const saveSpeakerVolume = async (volume: number, signal: AbortSignal) => {
      const { speakerVolume } = await request(
        'volume',
        z.object({ speakerVolume: volumeSchema }),
        { volume },
        signal,
      );
      if (signal.aborted) return;
      volumeRevision.current++;
      setStatus((previous) => previous && { ...previous, speakerVolume });
    };
    const fieldPrefix = React.useId();
    const field = (
      key: 'peerAddress' | 'advertiseHost' | 'bindHost' | 'port',
    ) => (
      <div className="pox-row">
        <div className="pox-row-text">
          <label htmlFor={`${fieldPrefix}-${key}`}>{t(key)}</label>
        </div>
        <div className="pox-control">
          <Input
            id={`${fieldPrefix}-${key}`}
            type={key === 'port' ? 'number' : 'text'}
            min={key === 'port' ? 1024 : undefined}
            max={key === 'port' ? 65535 : undefined}
            value={settings?.[key] ?? ''}
            disabled={busy}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              const value = event.target.value;
              setUrl('');
              setSettings(
                (current) =>
                  current && {
                    ...current,
                    [key]: key === 'port' ? Number(value) : value,
                  },
              );
            }}
          />
        </div>
      </div>
    );
    const act = (action: string) =>
      run(async (signal) => {
        await request('action', transportSchema, { action }, signal);
      });
    return (
      <div className="pox">
        <p className="pox-intro">{t('subtitle')}</p>
        {!settings && (
          <p role="status">
            {busy ? (
              t('loading')
            ) : (
              <Button variant="outline" size="sm" onClick={() => void load()}>
                {t('reload')}
              </Button>
            )}
          </p>
        )}
        {settings && (
          <fieldset disabled={busy} className="pox-fieldset">
            <section className="pox-group">
              <h3>{t('voice')}</h3>
              <div className="pox-row">
                <div className="pox-row-text">
                  <span>{t('takeover')}</span>
                  <p className="pox-hint">{t('takeoverHint')}</p>
                </div>
                <Switch
                  checked={selection?.takeover ?? settings.takeover}
                  label={t('takeover')}
                  disabled={
                    busy ||
                    !selection?.targetSession ||
                    (!settings.enabled && !selection.takeover)
                  }
                  onChange={(checked) => void toggle('takeover', checked)}
                />
              </div>
              <VolumeRow
                name="breezeVolume"
                value={selection?.breezeVolume ?? settings.breezeVolume}
                save={saveBreezeVolume}
              />
              <VolumeRow
                name="speakerVolume"
                value={status?.ready ? status.speakerVolume : null}
                save={saveSpeakerVolume}
              />
              <div className="pox-row">
                <div className="pox-row-text">
                  <span>{t('continuous')}</span>
                  <p className="pox-hint">{t('continuousHint')}</p>
                  {status && status.followupState !== 'off' && (
                    <p
                      className={
                        status.followupState === 'error'
                          ? 'pox-hint pox-error'
                          : 'pox-hint'
                      }
                      role="status"
                    >
                      {t('followup_' + status.followupState)}
                    </p>
                  )}
                </div>
                <Switch
                  checked={selection?.continuous ?? settings.continuous}
                  label={t('continuous')}
                  disabled={busy}
                  onChange={(checked) => void toggle('continuous', checked)}
                />
              </div>
              <div className="pox-row">
                <div className="pox-row-text">
                  <span>{t('bargeIn')}</span>
                  <p className="pox-hint">{t('bargeInHint')}</p>
                </div>
                <Switch
                  checked={selection?.bargeIn ?? settings.bargeIn}
                  label={t('bargeIn')}
                  disabled={busy}
                  onChange={(checked) => void toggle('bargeIn', checked)}
                />
              </div>
              <div className="pox-row">
                <div className="pox-row-text">
                  <span>{t('dialogueLights')}</span>
                  <p className="pox-hint">{t('dialogueLightsHint')}</p>
                  {status?.lightsError && (
                    <p className="pox-hint pox-error" role="status">
                      {t('lightsError')}
                    </p>
                  )}
                </div>
                <Switch
                  checked={selection?.dialogueLights ?? settings.dialogueLights}
                  label={t('dialogueLights')}
                  disabled={busy}
                  onChange={(checked) => void toggle('dialogueLights', checked)}
                />
              </div>
              <div className="pox-row">
                <div className="pox-row-text">
                  <span>{t('breeze')}</span>
                  <p className="pox-hint">{t('breezeHint')}</p>
                  {status && (
                    <p className="pox-hint" role="status">
                      {t(
                        status.breezeState === 'starting'
                          ? 'breezeStarting'
                          : status.breezeState === 'running'
                            ? 'breezeRunning'
                            : 'breezeIdle',
                      )}
                    </p>
                  )}
                </div>
                <Switch
                  checked={
                    selection?.breezeAutoStart ?? settings.breezeAutoStart
                  }
                  label={t('breeze')}
                  disabled={busy}
                  onChange={(checked) =>
                    void toggle('breezeAutoStart', checked)
                  }
                />
              </div>
              <div className="pox-row">
                <div className="pox-row-text">
                  <span>{t('wake')}</span>
                  <p className="pox-hint">{t('wakeClips')}</p>
                  <p
                    className={
                      status?.wakeState === 'error'
                        ? 'pox-hint pox-error'
                        : 'pox-hint'
                    }
                    role="status"
                  >
                    {t(
                      !status
                        ? 'loading'
                        : status.wakeState === 'error'
                          ? 'wakeError'
                          : !status.ready
                            ? 'wakeOffline'
                            : status.wakeState === 'active'
                              ? 'wakeActive'
                              : status.wakeState === 'applying'
                                ? 'wakeApplying'
                                : selection?.customWake && !selection.takeover
                                  ? 'wakeWaiting'
                                  : 'wakeOriginal',
                    )}
                  </p>
                </div>
                <Switch
                  checked={selection?.customWake ?? settings.customWake}
                  label={t('wake')}
                  disabled={busy}
                  onChange={(checked) => void toggle('customWake', checked)}
                />
              </div>
              <div className="pox-row">
                <div className="pox-row-text">
                  <label htmlFor={`${fieldPrefix}-target`}>{t('target')}</label>
                  <p className="pox-hint">{t('targetHint')}</p>
                </div>
                <div className="pox-control">
                  <Input
                    id={`${fieldPrefix}-target`}
                    readOnly
                    value={selection?.targetSession || t('none')}
                  />
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={!selection?.targetSession}
                onClick={() =>
                  void run(async (signal) => {
                    await choose('', signal);
                  })
                }
              >
                {t('clear')}
              </Button>
            </section>
            <section className="pox-group">
              <h3>{t('connection')}</h3>
              <div className="pox-row">
                <span className="pox-row-text">{t('enabled')}</span>
                <Switch
                  checked={settings.enabled}
                  label={t('enabled')}
                  disabled={busy}
                  onChange={(enabled) => {
                    setSettings(
                      (current) =>
                        current && {
                          ...current,
                          enabled,
                        },
                    );
                  }}
                />
              </div>
              {field('peerAddress')}
              {field('advertiseHost')}
              {field('bindHost')}
              {field('port')}
              <p className="pox-hint">{t('connectionHint')}</p>
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() =>
                  void run(async (signal) => {
                    const value = await request(
                      'connection',
                      z.object({ url: z.string() }),
                      {},
                      signal,
                    );
                    if (!signal.aborted) setUrl(value.url);
                  })
                }
              >
                {t('reveal')}
              </Button>
              {url && (
                <label className="pox-secret-field">
                  <span className="pox-hint">{t('secretHint')}</span>
                  <textarea
                    readOnly
                    rows={3}
                    value={url}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
              )}
            </section>
            <div className="pox-actions pox-actions-end">
              <Button
                variant="primary"
                size="sm"
                type="button"
                onClick={() =>
                  void run(async (signal) => {
                    const {
                      tokenSet: _,
                      targetSession: _target,
                      takeover: _takeover,
                      breezeAutoStart: _breeze,
                      breezeVolume: _volume,
                      customWake: _wake,
                      continuous: _continuous,
                      bargeIn: _bargeIn,
                      dialogueLights: _lights,
                      ...patch
                    } = settings;
                    const version = revision,
                      value = await request(
                        'settings',
                        publicSettingsSchema,
                        patch.enabled ? patch : { ...patch, takeover: false },
                        signal,
                      );
                    if (signal.aborted) return;
                    setSettings(value);
                    setUrl('');
                    if (version === revision) publish(value);
                    else await refresh(signal);
                    setNotice(t('saved'));
                  })
                }
              >
                {t('save')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => void load()}
              >
                {t('reload')}
              </Button>
            </div>
            <section className="pox-group">
              <h3>{t('state')}</h3>
              <p role="status">
                {pollError ||
                  (status
                    ? [
                        t(status.listening ? 'listening' : 'stopped'),
                        t(
                          status.ready
                            ? 'connected'
                            : status.connected
                              ? 'initializing'
                              : 'disconnected',
                        ),
                      ].join(' · ')
                    : t('loading'))}
              </p>
              <dl>
                {(
                  [
                    ['model', status?.model],
                    ['firmware', status?.rom],
                    ['client', status?.clientVersion],
                    ['mic', status?.mic],
                    ['playing', status?.playing],
                  ] as const
                ).map(([key, value]) => (
                  <React.Fragment key={key}>
                    <dt>{t(key)}</dt>
                    <dd>{value || '—'}</dd>
                  </React.Fragment>
                ))}
              </dl>
              {status?.error && (
                <p className="pox-error" role="alert">
                  {status.error}
                </p>
              )}
              <div className="pox-actions">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => void act('reconnect')}
                >
                  {t('reconnect')}
                </Button>
                {(['refresh', 'mic_on', 'mic_off', 'pause'] as const).map(
                  (action) => (
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      key={action}
                      disabled={!status?.ready}
                      onClick={() => void act(action)}
                    >
                      {t(
                        (
                          {
                            refresh: 'refresh',
                            mic_on: 'micOn',
                            mic_off: 'micOff',
                            pause: 'pause',
                          } as const
                        )[action],
                      )}
                    </Button>
                  ),
                )}
              </div>
            </section>
          </fieldset>
        )}
        {status?.lastText && (
          <section className="pox-group">
            <h3>{t('last')}</h3>
            <p className="pox-recognition">{status.lastText}</p>
            <dl>
              <dt>{t('lastTarget')}</dt>
              <dd>{status.lastSession}</dd>
              <dt>{t('lastResult')}</dt>
              <dd>{status.lastResult}</dd>
            </dl>
          </section>
        )}
        {busy && (
          <p className="pox-feedback" role="status">
            {t('busy')}
          </p>
        )}
        {error && (
          <p className="pox-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="pox-feedback" role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'plutocrown-open-xiaoai',
        order: 36,
        label: () => t('title'),
        locale: NS,
      },
      Panel,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register(
      { name: 'settings.section.icon', id: 'plutocrown-open-xiaoai' },
      SettingsIcon,
    ),
  );
  ctx.slots.inject('conversation.session.header.utilities', () =>
    ctx.slots.register(
      {
        name: 'conversation.session.header.utilities',
        id: 'plutocrown-open-xiaoai-target',
        order: 46,
      },
      TargetButton,
    ),
  );
}
