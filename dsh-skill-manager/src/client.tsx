import ChevronDownGlyph from './icons/chevron-down.svg?react';
import SkillSettingsGlyph from './icons/settings.svg?react';
import css from './client.css' with { type: 'text' };
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
import * as React from 'react';
import {
  Button,
  Input,
  Menu,
  Switch,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives';

type Treatment = 'on' | 'user' | 'agent' | 'off';
interface Mode {
  id: string;
  name?: string;
  isDefault?: boolean;
  editable: boolean;
  hasSkillTool: boolean | null;
  tokens?: number;
}
interface Skill {
  name: string;
  description?: string;
  whenToUse?: string;
  source?: string;
  display?: string;
  tokens?: number;
  editable: boolean;
  modes: Record<string, Treatment>;
}
interface Listing {
  modes: Mode[];
  skills: Skill[];
  errors: Record<string, string>;
  skipped: { path: string; name: string; reason: string }[];
  registry: boolean;
}


const NS = 'plutocrown.skill-manager';
const STATES: Treatment[] = ['on', 'user', 'agent', 'off'];

interface ClientContext {
  effect(setup: () => (() => void) | void): unknown;
  locale: {
    register(
      namespace: string,
      dictionaries: Record<string, Record<string, string>>,
    ): () => void;
    bind(namespace: string): (key: string) => string;
  };
  slots: {
    inject(slot: string, setup: () => (() => void) | void): unknown;
    register<P extends object>(
      options: {
        name: string;
        id: string;
        order?: number;
        label?: () => string;
        locale?: string;
      },
      component: React.ComponentType<P>,
    ): () => void;
  };
}

export const inject = ['slots', 'locale'];

function sourceLabel(
  source: string | undefined,
  text: (key: keyof typeof zh.ui) => string,
): string {
  if (source === 'user-dsh') return text('sourceUser');
  if (source === 'user-agents') return text('sourceShared');
  if (source === 'project-dsh' || source === 'project-agents')
    return text('sourceProject');
  if (source === 'bundled') return text('sourceBundled');
  if (source === 'custom') return text('sourceCustom');
  return source || '—';
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, {
    zh: zh.ui,
    en: en.ui satisfies Record<keyof typeof zh.ui, string>,
  }));
  const translate = ctx.locale.bind(NS);
  const text = (
    key: keyof typeof zh.ui,
    vars?: Record<string, string | number>,
  ) => {
    const template = translate(key);
    return vars === undefined
      ? template
      : Object.entries(vars).reduce(
        (value, [name, replacement]) =>
          value.replaceAll(`{${name}}`, String(replacement)),
        template,
      );
  };
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  async function call<T>(
    action: string,
    body: Record<string, unknown> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetch(
      new URL('api/plutocrown-skill-manager', document.baseURI),
      {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...body }),
        signal:
          signal === undefined
            ? lifetime.signal
            : AbortSignal.any([signal, lifetime.signal]),
      },
    );
    const payload = (await response.json()) as {
      ok?: boolean;
      value?: T;
      error?: string;
    };
    if (!response.ok || payload.ok === false)
      throw new Error(payload.error || `HTTP ${response.status}`);
    return payload.value as T;
  }

  function Choice({
    label,
    value,
    options,
    disabled,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string }[];
    disabled?: boolean;
    onChange: (id: string) => void;
  }) {
    const [open, setOpen] = React.useState(false);
    const current = options.find((item) => item.id === value)?.label ?? label;
    return (
      <Menu
        open={open}
        portal
        align="end"
        selectedId={value}
        items={options}
        onClose={() => setOpen(false)}
        onSelect={(id) => {
          setOpen(false);
          onChange(id);
        }}
        anchor={
          <button
            type="button"
            className="psm-choice"
            disabled={disabled}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={label}
            onClick={() => setOpen((currentOpen) => !currentOpen)}
          >
            <span>{current}</span>
            <ChevronDownGlyph />
          </button>
        }
      />
    );
  }

  function SegmentedChoice({
    label,
    value,
    options,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string }[];
    onChange: (id: string) => void;
  }) {
    const name = React.useId();
    return (
      <div className="psm-segments" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <label key={option.id} className="psm-segment">
            <input
              type="radio"
              name={name}
              value={option.id}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    );
  }

  function Panel() {
    const [data, setData] = React.useState<Listing | null>(null);
    const [query, setQuery] = React.useState('');
    const [modeId, setModeId] = React.useState('');
    const [openName, setOpenName] = React.useState<string | null>(null);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [notice, setNotice] = React.useState('');
    const [skippedOpen, setSkippedOpen] = React.useState(false);
    const load = React.useCallback(async (refresh = false) => {
      setBusy(true);
      setError('');
      try {
        setData(await call<Listing>('list', { refresh }));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(false);
      }
    }, []);
    React.useEffect(() => {
      const abort = new AbortController();
      void load();
      return () => abort.abort();
    }, [load]);
    const modes = data?.modes ?? [];
    const modeName = (id: string) =>
      modes.find((mode) => mode.id === id)?.name || id;
    const chosen =
      modeId === '' ? undefined : modes.find((mode) => mode.id === modeId);
    const shownModes = chosen === undefined ? modes : [chosen];
    const filtered = (data?.skills ?? []).filter((skill) => {
      if (chosen !== undefined && skill.modes[chosen.id] === undefined)
        return false;
      const haystack =
        `${skill.name} ${skill.description ?? ''} ${skill.whenToUse ?? ''} ${skill.source ?? ''}`.toLowerCase();
      return haystack.includes(query.trim().toLowerCase());
    });
    const change = async (preset: string, skill: string, state: Treatment) => {
      setError('');
      setNotice('');
      try {
        const result = await call<{ mounted: boolean; failed?: string }>(
          'setMode',
          {
            preset,
            skill,
            state,
          },
        );
        if (result.failed)
          setError(
            text('failed', { mode: modeName(preset), error: result.failed }),
          );
        else if (result.mounted)
          setNotice(text('mounted', { mode: modeName(preset) }));
        await load(false);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    const reason = (mode: Mode, skill: Skill) => {
      if (mode.hasSkillTool === false)
        return text('noTool', { mode: modeName(mode.id) });
      if (skill.modes[mode.id] === undefined)
        return text('missing', { mode: modeName(mode.id) });
      if (!mode.editable) return text('locked', { mode: modeName(mode.id) });
      return '';
    };
    const fullOptions = STATES.map((id) => ({
      id,
      label: text(id === 'on' ? 'open' : id === 'off' ? 'off' : id),
    }));
    const shortOptions = STATES.map((id) => ({
      id,
      label: text(
        id === 'on'
          ? 'open'
          : id === 'off'
            ? 'off'
            : id === 'user'
              ? 'userShort'
              : 'agentShort',
      ),
    }));
    return (
      <div className="psm">
        <div>
          <h2>{text('title')}</h2>
          {data && <p>{text('skillCount', { count: data.skills.length })}</p>}
        </div>
        <div className="psm-bar">
          <Input
            className="psm-search"
            value={query}
            placeholder={text('search')}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Choice
            label={text('allModes')}
            value={modeId}
            options={[
              { id: '', label: text('allModes') },
              ...modes.map((mode) => ({
                id: mode.id,
                label: modeName(mode.id),
              })),
            ]}
            onChange={setModeId}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void load(true)}
          >
            {text('refresh')}
          </Button>
        </div>
        {!data && (
          <p role="status">
            {busy ? (
              text('loading')
            ) : (
              <Button type="button" size="sm" onClick={() => void load(true)}>
                {text('reload')}
              </Button>
            )}
          </p>
        )}
        {data && !data.registry && (
          <p className="psm-error" role="alert">
            {text('noRegistry')}
          </p>
        )}
        {data && chosen !== undefined && chosen.hasSkillTool === false && (
          <p>{text('noTool', { mode: modeName(chosen.id) })}</p>
        )}
        {data && chosen?.hasSkillTool !== false && (
          <div className="psm-scroll">
            <table>
              <thead>
                <tr>
                  <th>{text('name')}</th>
                  {shownModes.map((mode) => (
                    <th key={mode.id}>
                      {mode.tokens !== undefined ? (
                        <Tooltip
                          label={text('tokens', { count: mode.tokens })}
                          side="top"
                        >
                          <span className="psm-col" tabIndex={0}>
                            {modeName(mode.id)}
                          </span>
                        </Tooltip>
                      ) : (
                        <span className="psm-col">{modeName(mode.id)}</span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={shownModes.length + 1}>{text('empty')}</td>
                  </tr>
                )}
                {filtered.map((skill) => (
                  <React.Fragment key={skill.name}>
                    <tr>
                      <td className="psm-identity">
                        <button
                          type="button"
                          className="psm-skill"
                          aria-expanded={openName === skill.name}
                          onClick={() =>
                            setOpenName((current) =>
                              current === skill.name ? null : skill.name,
                            )
                          }
                        >
                          <span className="psm-caret" aria-hidden="true">
                            ›
                          </span>
                          <span className="psm-name">{skill.name}</span>
                          <span className="psm-summary">
                            <span
                              className="psm-chip"
                              title={sourceLabel(skill.source, text)}
                            >
                              {sourceLabel(skill.source, text)}
                            </span>
                          </span>
                          {skill.tokens !== undefined && (
                            <span className="psm-meta">
                              {text('skillTokens', { count: skill.tokens })}
                            </span>
                          )}
                        </button>
                      </td>
                      {shownModes.map((mode) => {
                        const why = reason(mode, skill);
                        const treatment = skill.modes[mode.id];
                        return (
                          <td key={mode.id}>
                            {why || treatment === undefined ? (
                              <Tooltip label={why} side="top">
                                <span className="psm-mode">—</span>
                              </Tooltip>
                            ) : treatment === 'on' || treatment === 'off' ? (
                              <Switch
                                checked={treatment === 'on'}
                                label={`${skill.name} ${modeName(mode.id)}`}
                                onChange={(next) =>
                                  void change(
                                    mode.id,
                                    skill.name,
                                    next ? 'on' : 'off',
                                  )
                                }
                              />
                            ) : (
                              <Choice
                                label={`${skill.name} ${modeName(mode.id)}`}
                                value={treatment}
                                options={shortOptions}
                                onChange={(id) =>
                                  void change(
                                    mode.id,
                                    skill.name,
                                    id as Treatment,
                                  )
                                }
                              />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                    {openName === skill.name && (
                      <tr>
                        <td colSpan={shownModes.length + 1}>
                          <Detail
                            skill={skill}
                            modes={modes}
                            text={text}
                            reason={reason}
                            options={fullOptions}
                            onChange={change}
                            onReload={() => load(true)}
                          />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.skipped.length > 0 && (
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSkippedOpen((current) => !current)}
            >
              {text('skipped')} ({data.skipped.length})
            </Button>
            {skippedOpen && (
              <div className="psm-list">
                {data.skipped.map((item) => (
                  <p key={item.path}>
                    {item.name}：{item.reason}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
        {Object.entries(data?.errors ?? {}).map(([id, message]) => (
          <p key={id} className="psm-error" role="alert">
            {modeName(id)}：{message}
          </p>
        ))}
        {notice && <p role="status">{notice}</p>}
        {error && (
          <p className="psm-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  function Detail({
    skill,
    modes,
    text,
    reason,
    options,
    onChange,
    onReload,
  }: {
    skill: Skill;
    modes: Mode[];
    text: (
      key: keyof typeof zh.ui,
      vars?: Record<string, string | number>,
    ) => string;
    reason: (mode: Mode, skill: Skill) => string;
    options: { id: string; label: string }[];
    onChange: (
      preset: string,
      skill: string,
      state: Treatment,
    ) => Promise<void>;
    onReload: () => Promise<void>;
  }) {
    const [draft, setDraft] = React.useState('');
    const [base, setBase] = React.useState('');
    const [localError, setLocalError] = React.useState('');
    React.useEffect(() => {
      if (!skill.editable) return undefined;
      const abort = new AbortController();
      void call<{ text: string }>('read', { skill: skill.name }, abort.signal)
        .then((value) => {
          if (!abort.signal.aborted) {
            setDraft(value.text);
            setBase(value.text);
          }
        })
        .catch((cause) => {
          if (!abort.signal.aborted)
            setLocalError(
              cause instanceof Error ? cause.message : String(cause),
            );
        });
      return () => abort.abort();
    }, [skill.editable, skill.name]);
    return (
      <div className="psm-expand">
        <dl className="psm-detail">
          {skill.description && (
            <>
              <dt>{text('description')}</dt>
              <dd>{skill.description}</dd>
            </>
          )}
          <dt>{text('source')}</dt>
          <dd>{sourceLabel(skill.source, text)}</dd>
          {skill.display && (
            <>
              <dt>{text('path')}</dt>
              <dd className="psm-path">{skill.display}</dd>
            </>
          )}
          {skill.whenToUse && (
            <>
              <dt>{text('when')}</dt>
              <dd>{skill.whenToUse}</dd>
            </>
          )}
          {skill.tokens !== undefined && (
            <>
              <dt>{text('cost')}</dt>
              <dd>{text('skillTokens', { count: skill.tokens })}</dd>
            </>
          )}
        </dl>
        <div className="psm-list">
          {modes.map((mode) => {
            const why = reason(mode, skill);
            const treatment = skill.modes[mode.id];
            return (
              <div key={mode.id} className="psm-mode-row">
                <span>{mode.name || mode.id}</span>
                {why || treatment === undefined ? (
                  <span className="psm-help">{why}</span>
                ) : (
                  <SegmentedChoice
                    label={`${skill.name} ${mode.name || mode.id}`}
                    value={treatment}
                    options={options}
                    onChange={(id) =>
                      void onChange(mode.id, skill.name, id as Treatment)
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
        {skill.editable && (
          <label className="psm-list">
            {text('edit')}
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
        )}
        {localError && (
          <p className="psm-error" role="alert">
            {localError}
          </p>
        )}
        {skill.editable && (
          <div className="psm-actions">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() =>
                void call('write', { skill: skill.name, text: draft, base })
                  .then(() => onReload())
                  .catch((cause) =>
                    setLocalError(
                      cause instanceof Error && cause.message.includes('改过')
                        ? text('conflict')
                        : cause instanceof Error
                          ? cause.message
                          : String(cause),
                    ),
                  )
              }
            >
              {text('save')}
            </Button>
            {localError === text('conflict') && (
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  void call('write', {
                    skill: skill.name,
                    text: draft,
                    overwrite: true,
                  })
                    .then(() => onReload())
                    .catch((cause) =>
                      setLocalError(
                        cause instanceof Error ? cause.message : String(cause),
                      ),
                    )
                }
              >
                {text('overwrite')}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }

  function SettingsIcon({ size = 16 }: { size?: number }) {
    return (
      <SkillSettingsGlyph width={size} height={size} />
    );
  }
  class Guard extends React.Component<
    { children: React.ReactNode },
    { error?: string }
  > {
    state: { error?: string } = {};
    static getDerivedStateFromError(error: unknown) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
    render() {
      return this.state.error ? (
        <p role="alert">{this.state.error}</p>
      ) : (
        this.props.children
      );
    }
  }
  function Guarded() {
    return (
      <Guard>
        <Panel />
      </Guard>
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
        id: 'plutocrown-skill-manager',
        order: 42,
        label: () => translate('title'),
        locale: NS,
      },
      Guarded,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register(
      { name: 'settings.section.icon', id: 'plutocrown-skill-manager' },
      SettingsIcon,
    ),
  );
}
