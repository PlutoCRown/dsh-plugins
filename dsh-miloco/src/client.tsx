import MilocoSettingsGlyph from './icons/settings.svg?react';
import MilocoTargetGlyph from './icons/target.svg?react';
import css from './client.css' with { type: 'text' };
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
import * as React from 'react';
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import { SettingsPanel } from './settings-panel.js';
import type { ClientContext } from './client-types.js';
import type { TargetSelection } from './types.js';

const NS = 'plutocrown.miloco';

export const inject = ['slots', 'locale'];

function SettingsIcon({ size }: { size: number }) {
  return <MilocoSettingsGlyph width={size} height={size} />;
}

export function apply(ctx: ClientContext) {
  ctx.effect(() =>
    ctx.locale.register(NS, {
      zh: zh.ui,
      en: en.ui satisfies Record<keyof typeof zh.ui, string>,
    }),
  );
  const t = ctx.locale.bind(NS);
  const request = async <T,>(
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> => {
    const response = await fetch(
      new URL(`api/plutocrown-miloco/${path}`, document.baseURI),
      {
        method: body === undefined ? 'GET' : 'POST',
        headers:
          body === undefined
            ? undefined
            : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
        cache: 'no-store',
      },
    );
    const value = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
    return value;
  };
  let selection: TargetSelection | null = null,
    revision = 0;
  const subscribers = new Set<() => void>();
  const publish = (value: TargetSelection) => {
    selection = {
      targetSession: value.targetSession,
      pushEnabled: value.pushEnabled,
    };
    revision++;
    for (const listener of subscribers) listener();
  };
  const subscribe = (listener: () => void) => {
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  };
  const snapshot = () => selection;
  const refreshTarget = async (signal: AbortSignal) => {
    const observed = revision;
    const value = await request<TargetSelection>('target', undefined, signal);
    if (!signal.aborted && observed === revision) publish(value);
  };
  const setTarget = async (sessionId: string, signal: AbortSignal) => {
    revision++;
    const value = await request<TargetSelection>(
      'target',
      { sessionId },
      signal,
    );
    publish(value);
    return value;
  };
  function SessionTargetButton({ sessionId }: { sessionId: string }) {
    const target = React.useSyncExternalStore(subscribe, snapshot);
    const [busy, setBusy] = React.useState(false),
      [error, setError] = React.useState('');
    const lifetime = React.useRef<AbortController | null>(null);
    const selected = target?.targetSession === sessionId;
    React.useEffect(() => {
      const abort = new AbortController();
      lifetime.current = abort;
      setBusy(false);
      setError('');
      const refresh = () => {
        void refreshTarget(abort.signal)
          .then(() => {
            if (!abort.signal.aborted) setError('');
          })
          .catch((e) => {
            if (!abort.signal.aborted)
              setError(e instanceof Error ? e.message : String(e));
          });
      };
      refresh();
      window.addEventListener('focus', refresh);
      return () => {
        abort.abort();
        window.removeEventListener('focus', refresh);
      };
    }, [sessionId]);
    const choose = async () => {
      if (busy || selected || !lifetime.current) return;
      const signal = lifetime.current.signal;
      setBusy(true);
      setError('');
      try {
        await setTarget(sessionId, signal);
      } catch (e) {
        if (!signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    };
    const label =
      error ||
      t(
        selected
          ? target?.pushEnabled
            ? 'selectedTarget'
            : 'targetOff'
          : 'setTarget',
      );
    return (
      <span className="pcm-session-control">
        <Tooltip label={label} side="bottom" align="end" portal>
          <span className="pcm-session-control">
            <Button
              type="button"
              size="sm"
              className="pcm-session-target"
              aria-label={label}
              aria-pressed={selected}
              aria-busy={busy}
              disabled={busy || !sessionId}
              data-error={Boolean(error)}
              onClick={() => void choose()}
            >
              <MilocoTargetGlyph />
            </Button>
          </span>
        </Tooltip>
        <span
          className="pcm-session-announcement"
          role={error ? 'alert' : 'status'}
        >
          {error || (selected ? t('targetSaved') : '')}
        </span>
      </span>
    );
  }
  function Panel() {
    const target = React.useSyncExternalStore(subscribe, snapshot);
    return (
      <SettingsPanel
        t={t}
        request={request}
        target={target}
        clearTarget={(signal) => setTarget('', signal)}
        selectionRevision={() => revision}
        publish={publish}
      />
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
        id: 'plutocrown-miloco',
        order: 35,
        label: () => t('title'),
        locale: NS,
      },
      Panel,
    ),
  );
  ctx.slots.inject('conversation.session.header.utilities', () =>
    ctx.slots.register(
      {
        name: 'conversation.session.header.utilities',
        id: 'plutocrown-miloco-target',
        order: 45,
      },
      SessionTargetButton,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register(
      { name: 'settings.section.icon', id: 'plutocrown-miloco' },
      SettingsIcon,
    ),
  );
}
