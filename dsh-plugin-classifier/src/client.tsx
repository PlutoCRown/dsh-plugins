import css from './client.css' with { type: 'text' };
import zh from '../locale/zh.json' with { type: 'json' };
import en from '../locale/en.json' with { type: 'json' };
import {
  IconRefreshOutlineRegular,
  IconPlayOutlineRegular,
  IconPauseOutlineRegular,
  IconDownloadOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives';
import * as React from 'react';
import { z } from 'zod';
import {
  snapshotSchema,
  reportSchema,
  errorMessage,
  type Catalog,
  type PluginRecord,
} from './types.js';
import type { ScanReport } from './scanner.js';
import type {
  ClientContext,
  ViewProps,
  CapabilityKey,
  FilterKey,
  EvidenceRow,
  Translator,
  RevealDirectory,
  TooltipProps,
} from './client-types.js';
const CAPABILITY_KEYS = [
  'third',
  'context',
  'tool',
  'skill',
  'ui',
  'client',
] as const;
const FILTER_KEYS = [
  'all',
  'preset',
  'global',
  'official',
  ...CAPABILITY_KEYS,
] as const;
const NS = 'plutocrown.pluginClassifier';
const SLOT_ID = 'plutocrown-plugin-classifier';

const dynamicTools = (r: ScanReport | undefined) =>
  (r?.unresolved ?? []).filter((x) =>
    /tool-registration|dynamic-tool-name|unconnected-tool-definition/.test(
      x.kind,
    ),
  );
const unique = <T,>(items: readonly T[], key: (item: T) => unknown): T[] => [
  ...new Map(items.map((x) => [key(x), x])).values(),
];
function matchesFilter(
  p: PluginRecord,
  report: ScanReport | undefined,
  filter: FilterKey,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'preset' || filter === 'global')
    return p.occurrences.some((o) => o.scope === filter);
  if (filter === 'official') return !p.thirdParty;
  return capabilities(p, report)[filter];
}
function capabilities(
  p: PluginRecord,
  r: ScanReport | undefined,
): Record<CapabilityKey, boolean> {
  const tools = r?.toolDefinitions ?? [];
  const skills = [
    ...(r?.skillDefinitions ?? []),
    ...(r?.skillProviders ?? []),
    ...(r?.packagedSkills ?? []),
    ...(r?.skillRoots ?? []),
  ];
  const ui = r?.uiSlots ?? [];
  return {
    third: p.thirdParty,
    context: Boolean(
      (r?.promptOperations?.length ?? 0) ||
      tools.length ||
      dynamicTools(r).length ||
      r?.otherEffects?.some((effect) =>
        /tool-policy|context-policy/.test(effect.kind),
      ),
    ),
    tool: Boolean(tools.length || dynamicTools(r).length),
    skill: Boolean(skills.length),
    ui: Boolean(
      ui.length ||
      r?.unresolved?.some((x) => x.kind === 'dynamic-ui-slot') ||
      r?.otherEffects?.some((x) => x.kind === 'browser-api'),
    ),
    client: p.client,
  };
}
function Tooltip({
  text,
  children,
  className,
  onClick,
  ...props
}: TooltipProps) {
  const id = `fpa-tip-${React.useId().replace(/[^a-z0-9_-]/gi, '')}`;
  const trigger = React.useRef<HTMLButtonElement>(null);
  const popup = React.useRef<HTMLDivElement>(null);
  const timer = React.useRef<number | null>(null);
  const cleanup = React.useRef<(() => void) | null>(null);
  const intent = React.useRef({ trigger: false, popup: false, focus: false });
  const cancelHide = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const hide = React.useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    cleanup.current?.();
    cleanup.current = null;
    const element = popup.current;
    if (element?.isConnected && element.matches(':popover-open'))
      element.hidePopover();
  }, []);
  const show = () => {
    cancelHide();
    const element = popup.current;
    if (!element?.isConnected || !trigger.current) return;
    if (!element.matches(':popover-open'))
      element.showPopover({ source: trigger.current });
    const anchor = trigger.current.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    const x = Math.max(
      left + 12,
      Math.min(anchor.left, left + width - bounds.width - 12),
    );
    const below = anchor.bottom + 8;
    const y =
      below + bounds.height <= top + height - 12
        ? below
        : Math.max(top + 12, anchor.top - bounds.height - 8);
    element.style.left = `${x}px`;
    element.style.top = `${y}px`;
    if (!cleanup.current) {
      const dismiss = (event: Event) => {
        if (!(event.target instanceof Node) || !element.contains(event.target))
          hide();
      };
      window.addEventListener('scroll', dismiss, true);
      window.addEventListener('resize', hide);
      // A top-layer popover cannot chain wheel events to the panel beneath it.
      // Leave long hints to their own native scroller.
      const scrollPanel = (event: WheelEvent) => {
        if (
          event.ctrlKey ||
          !event.deltaY ||
          element.scrollHeight > element.clientHeight
        )
          return;
        const panel = element.closest('.fpa-scroll');
        if (!panel) return;
        const unit =
          event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? panel.clientHeight
            : event.deltaMode === WheelEvent.DOM_DELTA_LINE
              ? parseFloat(getComputedStyle(element).lineHeight)
              : 1;
        event.preventDefault();
        panel.scrollTop += event.deltaY * unit;
      };
      element.addEventListener('wheel', scrollPanel, { passive: false });
      const closed = (event: Event) => {
        if ((event as ToggleEvent).newState === 'closed') {
          cleanup.current?.();
          cleanup.current = null;
        }
      };
      element.addEventListener('toggle', closed);
      cleanup.current = () => {
        window.removeEventListener('scroll', dismiss, true);
        window.removeEventListener('resize', hide);
        element.removeEventListener('wheel', scrollPanel);
        element.removeEventListener('toggle', closed);
      };
    }
  };
  const scheduleHide = () => {
    cancelHide();
    timer.current = window.setTimeout(() => {
      if (
        !intent.current.trigger &&
        !intent.current.popup &&
        !intent.current.focus
      )
        hide();
    }, 100);
  };
  React.useEffect(
    () => () => {
      hide();
    },
    [hide],
  );
  return (
    <React.Fragment>
      <button
        {...props}
        ref={trigger}
        type="button"
        className={className}
        popoverTarget={id}
        popoverTargetAction="show"
        aria-describedby={id}
        onPointerEnter={(event: React.PointerEvent<HTMLButtonElement>) => {
          if (event.pointerType !== 'touch') {
            intent.current.trigger = true;
            show();
          }
        }}
        onPointerLeave={() => {
          intent.current.trigger = false;
          scheduleHide();
        }}
        onFocus={() => {
          intent.current.focus = true;
          show();
        }}
        onBlur={() => {
          intent.current.focus = false;
          scheduleHide();
        }}
        onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
          event.stopPropagation();
          show();
          onClick?.(event);
        }}
      >
        {children}
      </button>
      <div
        ref={popup}
        id={id}
        popover="hint"
        role="tooltip"
        className="fpa-tooltip"
        onPointerEnter={() => {
          intent.current.popup = true;
          cancelHide();
        }}
        onPointerLeave={() => {
          intent.current.popup = false;
          scheduleHide();
        }}
        onClick={(event: React.MouseEvent<HTMLDivElement>) =>
          event.stopPropagation()
        }
      >
        {text}
      </div>
    </React.Fragment>
  );
}
const apiError = z.object({ error: z.string() });
async function api<T>(
  route: string,
  sessionId: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
): Promise<T> {
  const url = new URL(
    `api/plutocrown-plugin-classifier/${route}`,
    document.baseURI,
  );
  url.searchParams.set('sessionId', sessionId);
  const response = await fetch(url, { credentials: 'same-origin', signal });
  const result: unknown = await response.json();
  if (!response.ok) {
    const detail = apiError.safeParse(result);
    throw new Error(
      detail.success ? detail.data.error : `HTTP ${response.status}`,
    );
  }
  return schema.parse(result);
}
const fieldName = (row: EvidenceRow) =>
  row.name ??
  row.slot ??
  row.path ??
  row.expression ??
  row.api ??
  row.kind ??
  'dynamic';
const effectDetails = (row: EvidenceRow): string => {
  if (row.kind === 'service') return ''; // The service name is already the row title.
  if (row.kind === 'host-route')
    return [row.routeKind, row.method].filter(Boolean).join(' · ');
  if (row.kind === 'credentials') return row.keyName ?? '';
  if (row.kind === 'tool-policy') return row.targets?.join(', ') ?? '';
  return row.detail ?? '';
};
function failedReport(error: unknown): ScanReport {
  return {
    errors: [{ file: '<request>', message: errorMessage(error) }],
    scannedFiles: [],
    unresolved: [],
    toolDefinitions: [],
    promptOperations: [],
    uiSlots: [],
    otherEffects: [],
    skillDefinitions: [],
    skillProviders: [],
    packagedSkills: [],
    skillRoots: [],
    coverage: {
      mode: 'static',
      includesDisabledCode: true,
      executesPlugin: false,
      completeness: 'partial',
      limitations: ['Scan request failed.'],
      knownToolCount: 0,
      unknownToolRegistrations: 0,
      scannedBytes: 0,
    },
  };
}
function skillScopeLabel(
  occurrences: PluginRecord['occurrences'],
  t: Translator,
): string {
  const labels: string[] = [];
  if (occurrences.some((occurrence) => occurrence.scope === 'global'))
    labels.push(t('hostScope'));
  const presets = [
    ...new Set(
      occurrences.flatMap((occurrence) =>
        occurrence.scope === 'preset' && occurrence.preset
          ? [occurrence.preset]
          : [],
      ),
    ),
  ].sort();
  if (presets.length)
    labels.push(...presets.map((id) => `${t('presetScope')} ${id}`));
  else if (occurrences.some((occurrence) => occurrence.scope === 'preset'))
    labels.push(t('presetScope'));
  return labels.join(' · ');
}
function Evidence({
  title,
  rows,
  t,
  kind,
  className,
  scopeLabel,
}: {
  title?: string;
  rows: readonly EvidenceRow[];
  t: Translator;
  kind?: 'skill';
  className?: string;
  scopeLabel?: string;
}) {
  if (!rows?.length) return null;
  return (
    <section className={className}>
      {title && <h4>{`${title} · ${rows.length}`}</h4>}
      <ul className="fpa-evidence">
        {rows.map((row, i) => (
          <li key={`${fieldName(row)}-${i}`}>
            <div className="fpa-evidence-line">
              <code>
                {row.event ?? fieldName(row)}
                {kind === 'skill' && scopeLabel ? ` · ${scopeLabel}` : ''}
              </code>
              {row.api && row.api !== (row.event ?? fieldName(row)) && (
                <span className="fpa-evidence-desc">{row.api}</span>
              )}
              {kind === 'skill' && (
                <span className="fpa-evidence-desc">
                  {t(
                    row.kind === 'packaged-file'
                      ? 'resource'
                      : row.kind === 'provider-registration'
                        ? 'provider'
                        : row.field
                          ? 'root'
                          : 'directSkill',
                  )}
                </span>
              )}
            </div>
            {effectDetails(row) && (
              <span className="fpa-evidence-note">{effectDetails(row)}</span>
            )}
            {row.message && (
              <span className="fpa-evidence-note">{row.message}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
function PluginCard({
  plugin: p,
  report: r,
  open,
  onToggle,
  revealDirectory,
  t,
}: {
  plugin: PluginRecord;
  report?: ScanReport;
  open: boolean;
  onToggle(): void;
  revealDirectory: RevealDirectory;
  t: Translator;
}) {
  const [hasOpened, setHasOpened] = React.useState(open);
  const [revealing, setRevealing] = React.useState(false);
  const [revealError, setRevealError] = React.useState('');
  React.useEffect(() => {
    if (open) setHasOpened(true);
  }, [open]);
  const reveal = async () => {
    if (revealing) return;
    setRevealing(true);
    setRevealError('');
    try {
      await revealDirectory(p.packageDir);
    } catch (error) {
      setRevealError(errorMessage(error) || t('revealFailed'));
    } finally {
      setRevealing(false);
    }
  };
  const cap = capabilities(p, r);
  const slots = unique(r?.uiSlots ?? [], (x) => x.slot).map(
    (x) => x.slot ?? '<dynamic>',
  );
  const tools = r?.toolDefinitions ?? [];
  const skills = [
    ...(r?.skillDefinitions ?? []),
    ...(r?.skillProviders ?? []),
    ...(r?.packagedSkills ?? []),
    ...(r?.skillRoots ?? []),
  ];
  const prompts = unique(
    r?.promptOperations ?? [],
    (x) => `${x.api}\0${x.event ?? ''}`,
  );
  const ui = unique(r?.uiSlots ?? [], (x) => x.slot);
  const other = unique(r?.otherEffects ?? [], (x) =>
    JSON.stringify([
      x.kind,
      x.api,
      x.event,
      x.name,
      x.path,
      x.routeKind,
      x.method,
      x.service,
      x.action,
      x.keyName,
      x.targets,
      x.detail,
    ]),
  );
  const unresolved = unique(
    [...(r?.unresolved ?? []), ...(r?.errors ?? [])],
    (x) => `${'kind' in x ? x.kind : ''}\0${x.message ?? ''}`,
  );
  const hasDetails = Boolean(
    tools.length ||
    prompts.length ||
    ui.length ||
    skills.length ||
    other.length ||
    unresolved.length,
  );
  const expanded = open && hasDetails;
  const tags = CAPABILITY_KEYS.filter((key) => cap[key]);
  const scopes = [
    ...new Set(
      p.occurrences.map((o) =>
        o.scope === 'global' ? t('global') : `${t('preset')} ${o.preset}`,
      ),
    ),
  ];
  const tip = (key: CapabilityKey) =>
    t(`${key}Tip`) +
    (key === 'ui' && slots.length
      ? `\n${slots.map((x) => `- ${x}`).join('\n')}`
      : '');
  const evidenceId = `fpa-evidence-${p.id}`;
  const toggleCard = (event: React.MouseEvent<HTMLElement>) => {
    if (
      !hasDetails ||
      (event.target instanceof Element &&
        event.target.closest(
          'button,a,input,select,textarea,summary,[popover]',
        ))
    )
      return;
    if (window.getSelection()?.toString()) return;
    onToggle();
  };
  return (
    <article className="fpa-card" data-open={expanded} data-ready={hasDetails}>
      <div className="fpa-card-body" onClick={toggleCard}>
        <div className="fpa-card-meta">
          <span className="fpa-scope">{scopes.join(' · ')}</span>
          <Tooltip
            className="fpa-version fpa-version-action"
            text={t(revealing ? 'revealingPlugin' : 'revealPlugin')}
            aria-label={`${p.version} · ${t('revealPlugin')}`}
            aria-busy={revealing}
            disabled={revealing}
            onClick={reveal}
          >
            {p.version || '—'}
          </Tooltip>
        </div>
        <div
          className="fpa-card-heading"
          role={hasDetails ? 'button' : undefined}
          tabIndex={hasDetails ? 0 : undefined}
          aria-label={p.title}
          aria-expanded={hasDetails ? expanded : undefined}
          aria-controls={hasDetails ? evidenceId : undefined}
          onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
            if (
              hasDetails &&
              event.target === event.currentTarget &&
              (event.key === 'Enter' || event.key === ' ')
            ) {
              event.preventDefault();
              onToggle();
            }
          }}
        >
          <h3 className="fpa-card-title">{p.title}</h3>
          <span className="fpa-module">{p.specifier}</span>
        </div>
        {p.description && <p className="fpa-desc">{p.description}</p>}
        <div className="fpa-tags">
          {tags.map((key) => (
            <Tooltip
              key={key}
              className="fpa-tag"
              data-kind={key}
              text={tip(key)}
            >
              {t(key)}
              {key === 'tool' && r && (
                <small>{`${tools.length}${dynamicTools(r).length ? '+' : ''}`}</small>
              )}
              {key === 'ui' && slots.length > 0 && (
                <small>{slots.length}</small>
              )}
            </Tooltip>
          ))}
        </div>
        {!r && <p className="fpa-status">{t('notScanned')}</p>}
        {revealError && (
          <p className="fpa-reveal-error" role="alert">
            {revealError}
          </p>
        )}
      </div>
      {hasDetails && (
        <div
          className="fpa-detail-wrap"
          data-open={expanded}
          aria-hidden={!expanded}
          inert={!expanded}
        >
          <div className="fpa-detail-clip">
            {(expanded || hasOpened) && (
              <div className="fpa-detail" id={evidenceId}>
                <div className="fpa-detail-grid">
                  <Evidence title={t('toolHeading')} rows={tools} t={t} />
                  <Evidence title={t('promptHeading')} rows={prompts} t={t} />
                  <Evidence title={t('uiHeading')} rows={ui} t={t} />
                  <Evidence
                    title={t('skillHeading')}
                    rows={skills}
                    t={t}
                    kind="skill"
                    scopeLabel={skillScopeLabel(p.occurrences, t)}
                  />
                </div>
                <Evidence
                  rows={other}
                  t={t}
                  title={t('otherHeading')}
                  className="fpa-extra-evidence"
                />
                <Evidence
                  rows={unresolved}
                  t={t}
                  title={t('unknownHeading')}
                  className="fpa-extra-evidence"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
function Panel({
  t,
  revealDirectory,
  sessionId,
}: Pick<ViewProps, 't' | 'revealDirectory' | 'sessionId'>) {
  const [catalog, setCatalog] = React.useState<Catalog | null>(null);
  const [reports, setReports] = React.useState<Record<string, ScanReport>>({});
  const [error, setError] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState<FilterKey>('all');
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(true);
  const controller = React.useRef<AbortController | null>(null);
  const generation = React.useRef(0);
  const run = React.useCallback(
    async (refresh = false) => {
      controller.current?.abort();
      const current = ++generation.current;
      const abort = new AbortController();
      controller.current = abort;
      setBusy(true);
      setCatalog(null);
      setReports({});
      setExpanded(null);
      setError('');
      try {
        const saved = await api(
          `snapshot${refresh ? '?refresh=1' : ''}`,
          sessionId,
          snapshotSchema,
          abort.signal,
        );
        const next = saved.catalog;
        if (current !== generation.current || abort.signal.aborted) return;
        if (next.sessionId !== sessionId) throw new Error(t('sessionMismatch'));
        setCatalog(next);
        setReports(saved.reports);
        const pending = next.plugins.filter((p) => !saved.reports[p.id]);
        setBusy(pending.length > 0);
        let index = 0;
        const worker = async () => {
          while (index < pending.length && !abort.signal.aborted) {
            const p = pending[index++];
            let report: ScanReport;
            try {
              report = await api(
                `scan?id=${encodeURIComponent(p.id)}`,
                sessionId,
                reportSchema,
                abort.signal,
              );
            } catch (e) {
              if (abort.signal.aborted) throw e;
              report = failedReport(e);
            }
            if (current !== generation.current || abort.signal.aborted) return;
            setReports((previous) => ({ ...previous, [p.id]: report }));
          }
        };
        await Promise.all([worker(), worker()]);
      } catch (e) {
        if (!abort.signal.aborted && current === generation.current)
          setError(errorMessage(e));
      } finally {
        if (current === generation.current) setBusy(false);
      }
    },
    [sessionId, t],
  );
  React.useEffect(() => {
    run();
    return () => {
      generation.current++;
      controller.current?.abort();
    };
  }, [run]);
  const plugins = catalog?.plugins ?? [];
  const count = Object.keys(reports).length;
  const counts = Object.fromEntries(
    FILTER_KEYS.filter((key) => key !== 'all').map((key) => [
      key,
      plugins.filter((p) => matchesFilter(p, reports[p.id], key)).length,
    ]),
  );
  const normalized = query.trim().toLowerCase();
  const visible = plugins.filter(
    (p) =>
      matchesFilter(p, reports[p.id], filter) &&
      (!normalized ||
        JSON.stringify([
          p.title,
          p.specifier,
          p.description,
          reports[p.id]?.toolDefinitions,
          reports[p.id]?.uiSlots,
          reports[p.id]?.packagedSkills,
        ])
          .toLowerCase()
          .includes(normalized)),
  );
  const incomplete = Boolean(catalog && count < plugins.length);
  const scanAction = busy ? 'pause' : incomplete ? 'resume' : 'refresh';
  const ScanIcon = busy
    ? IconPauseOutlineRegular
    : incomplete
      ? IconPlayOutlineRegular
      : IconRefreshOutlineRegular;
  const exportReport = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          { catalog, reports, exportedAt: new Date().toISOString() },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `dsh-plugin-classifier-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="fpa" data-plugin-classifier={true}>
      <div className="fpa-head">
        <div>
          <strong>
            {catalog?.preset
              ? t('sessionPreset', { preset: catalog.preset })
              : t('sessionPlugins')}
          </strong>
          <p className="fpa-sub">
            {t('moduleSummary', { total: plugins.length, analyzed: count })}
          </p>
        </div>
        <div className="fpa-actions">
          <Tooltip
            className="fpa-btn fpa-icon-btn"
            text={t(scanAction)}
            aria-label={t(scanAction)}
            onClick={() =>
              busy
                ? (controller.current?.abort(), setBusy(false))
                : run(!incomplete)
            }
          >
            <ScanIcon size={16} />
          </Tooltip>
          <Tooltip
            className="fpa-btn"
            text={t('export')}
            onClick={exportReport}
            disabled={!catalog}
          >
            <IconDownloadOutlineRegular size={15} />
            <span>{t('exportLabel')}</span>
          </Tooltip>
        </div>
      </div>
      <input
        className="fpa-search"
        type="search"
        placeholder={t('search')}
        aria-label={t('search')}
        value={query}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
          setQuery(e.target.value)
        }
      />
      <div className="fpa-filters" role="group" aria-label={t('summary')}>
        {FILTER_KEYS.map((key) => (
          <Tooltip
            key={key}
            className="fpa-filter"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            text={key === 'all' ? t('available') : t(`${key}Tip`)}
          >
            {t(key)}
            <small>{key === 'all' ? plugins.length : counts[key]}</small>
          </Tooltip>
        ))}
      </div>
      {busy && (
        <div className="fpa-progress" role="status">
          <div className="fpa-progress-top">
            <span>{t(catalog ? 'scanning' : 'loading')}</span>
            <span>{`${count} / ${plugins.length}`}</span>
          </div>
          <progress
            value={count}
            max={plugins.length || 1}
            aria-label={t('scanning')}
          />
        </div>
      )}
      {error && (
        <div
          className="fpa-error"
          role="alert"
        >{`${t('error')}：${error}`}</div>
      )}
      {catalog && catalog.diagnostics.length > 0 && (
        <details className="fpa-note">
          <summary>{`${t('unknownHeading')} · ${catalog.diagnostics.length}`}</summary>
          {catalog.diagnostics.map((d, i) => (
            <p key={i}>{`${d.specifier ?? ''} ${d.message}`}</p>
          ))}
        </details>
      )}
      <div className="fpa-grid">
        {visible.map((p) => (
          <PluginCard
            key={p.id}
            plugin={p}
            report={reports[p.id]}
            open={expanded === p.id}
            onToggle={() => setExpanded(expanded === p.id ? null : p.id)}
            revealDirectory={revealDirectory}
            t={t}
          />
        ))}
      </div>
      {catalog && !visible.length && (
        <div className="fpa-empty">{t('noResults')}</div>
      )}
    </div>
  );
}

function ClassifierView({
  sessionId,
  useSessions,
  t,
  revealDirectory,
}: ViewProps) {
  const preset = useSessions(
    (state) => state.byId[sessionId]?.projectionValues?.agentPreset,
  );
  if (!sessionId) return null;
  return (
    <div
      className="fpa-view"
      role="region"
      aria-label={t('title')}
      data-conversation-composer-overlay=""
    >
      <div className="fpa-scroll">
        <Panel
          key={JSON.stringify([sessionId, preset])}
          sessionId={sessionId}
          t={t}
          revealDirectory={revealDirectory}
        />
      </div>
    </div>
  );
}

export const inject = [
  'slots',
  'locale',
  'remote',
  'remoteAccess',
  'remote.desktopFiles',
];

export function apply(ctx: ClientContext) {
  ctx.effect(
    () =>
      ctx.locale.register(NS, {
        zh: zh.ui,
        en: en.ui satisfies Record<keyof typeof zh.ui, string>,
      }),
    'plugin-classifier: locale',
  );
  const t = ctx.locale.bind(NS);
  let availability:
    ReturnType<ClientContext['remote']['desktopFiles']['canOpen']> | undefined;
  ctx.on('connection/reset', () => {
    availability = undefined;
  });
  const revealDirectory: RevealDirectory = async (directory) => {
    availability ??= ctx.remote.desktopFiles.canOpen();
    const available = await availability;
    if (!available.ok || !available.value)
      throw new Error(t('revealUnavailable'));
    const result = await ctx.remote.desktopFiles.open({
      path: directory,
      action: 'reveal',
    });
    if (!result.ok) throw new Error(result.error?.message || t('revealFailed'));
    return result.value;
  };
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    return () => style.remove();
  }, 'plugin-classifier: scoped styles');
  ctx.remoteAccess.whenAccess('pluginInventory/list', () =>
    ctx.slots.inject('conversation.view', () =>
      ctx.slots.register(
        {
          name: 'conversation.view',
          id: SLOT_ID,
          order: 25,
          label: () => t('title'),
          locale: NS,
          inject: () => ({ revealDirectory }),
        },
        ClassifierView,
      ),
    ),
  );
}
