import {
  IconPersonalizationOutlineMedium,
  IconRefreshOutlineRegular,
  IconPlayOutlineRegular,
  IconPauseOutlineRegular,
  IconDownloadOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives';
import * as React from 'react';
import type { Catalog, PluginRecord, Snapshot } from './types.js';
import type { ScanReport } from './scanner.js';
import type {
  ClientContext,
  CapabilityKey,
  FilterKey,
  EvidenceRow,
  IconProps,
  Translator,
  RevealDirectory,
  TooltipProps,
} from './client-types.js';
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const CAPABILITY_KEYS = ['third', 'context', 'tool', 'skill', 'ui', 'client'] as const;
const FILTER_KEYS = ['all', 'official', ...CAPABILITY_KEYS] as const;
const NS = 'plutocrown.pluginAudit';
const SECTION = 'plutocrown-plugin-audit';
const zh = {
  title: '插件',
  subtitle: '看清插件可能做什么，包括当前未启用的能力。',
  summary: '静态能力清单',
  policy: '仅检查已安装文件，不执行受审计插件；结果包含停用分支。',
  search: '搜索名称、工具、Skill 或 slot',
  all: '全部',
  official: '官方',
  third: '第三方',
  context: '上下文',
  tool: 'Tool',
  skill: 'Skill',
  ui: 'UI',
  client: '自定义',
  officialTip: '这个插件由官方提供',
  thirdTip: '这个插件由第三方提供',
  contextTip: '该插件会修改 Agent 运行的上下文',
  toolTip: '该插件为 Agent 提供tool',
  skillTip: '该插件为 Agent 提供tool',
  uiTip: '该插件调整了用户界面',
  clientTip: '该插件会在你的浏览器运行自定义内容',
  refresh: '重新扫描',
  pause: '暂停扫描',
  resume: '继续扫描',
  export: '导出报告',
  loading: '正在读取插件清单…',
  scanning: '正在分析',
  analyzed: '已分析',
  plugins: '个模块',
  matched: '项符合筛选',
  tools: '静态识别工具',
  unknown: '存在动态项',
  notScanned: '等待静态分析',
  none: '未检出所选类型的能力',
  global: '全局',
  preset: '预设',
  hostScope: 'Host',
  presetScope: 'Preset',
  bundle: '扩展包',
  disabled: '含停用声明',
  details: '查看证据',
  collapse: '收起证据',
  toolHeading: 'Agent 工具',
  promptHeading: '上下文操作',
  uiHeading: 'UI 注入位置',
  skillHeading: 'Skill 能力',
  otherHeading: '其他静态操作',
  unknownHeading: '无法静态确定',
  filesHeading: '扫描范围',
  path: '安装位置',
  files: '个文件',
  bytes: '字节',
  resource: '随包提供的 Skill 文件',
  provider: '动态 Skill 提供方',
  root: 'Skill 目录声明',
  directSkill: 'Skill 注册',
  partial: '静态识别结果，不保证穷举',
  countHelp: '包含停用分支中的潜在工具。',
  error: '读取失败',
  retry: '重试',
  noResults: '没有符合条件的插件',
  coverage: '来源证据',
  direct: '直接注册/操作',
  noConfig: '仅审计，不修改启停或配置',
  available: '能力来自代码和资源，不以当前启用状态过滤',
  exportLabel: '导出',
  moduleSummary: '{total} 个模块，已分析 {analyzed} 个。',
  revealPlugin: '在文件管理器中显示插件目录',
  revealingPlugin: '正在打开文件管理器…',
  revealUnavailable: '当前 DSH 宿主无法打开文件管理器',
  revealFailed: '无法打开插件目录',
};
const en = {
  title: 'Plugins',
  subtitle: 'Inspect potential capabilities, including disabled code paths.',
  summary: 'Static capability inventory',
  policy: 'Reads installed files without executing audited plugins. Includes disabled branches.',
  search: 'Search plugins, tools, skills or slots',
  all: 'All',
  official: 'Official',
  third: 'Third party',
  context: 'Context',
  tool: 'Tool',
  skill: 'Skill',
  ui: 'UI',
  client: 'Custom',
  officialTip: 'This plugin is provided by DeepSeek',
  thirdTip: 'This plugin is provided by a third party',
  contextTip: 'This plugin may change the context used by the Agent',
  toolTip: 'This plugin provides tools to the Agent',
  skillTip: 'This plugin provides skills or a skill catalog',
  uiTip: 'This plugin changes the user interface',
  clientTip: 'This plugin runs custom content in your browser',
  refresh: 'Rescan',
  pause: 'Pause',
  resume: 'Continue',
  export: 'Export report',
  loading: 'Reading installed plugin declarations…',
  scanning: 'Analyzing',
  analyzed: 'Analyzed',
  plugins: 'modules',
  matched: 'matching',
  tools: 'Identified tools',
  unknown: 'Dynamic items',
  notScanned: 'Awaiting static analysis',
  none: 'No selected capability detected',
  global: 'Global',
  preset: 'Preset',
  hostScope: 'Host',
  presetScope: 'Preset',
  bundle: 'Bundle',
  disabled: 'Includes disabled declarations',
  details: 'Show evidence',
  collapse: 'Hide evidence',
  toolHeading: 'Agent tools',
  promptHeading: 'Context operations',
  uiHeading: 'UI slots',
  skillHeading: 'Skills',
  otherHeading: 'Other operations',
  unknownHeading: 'Unresolved static evidence',
  filesHeading: 'Scan coverage',
  path: 'Installed directory',
  files: 'files',
  bytes: 'bytes',
  resource: 'Packaged Skill file',
  provider: 'Dynamic Skill provider',
  root: 'Skill root declaration',
  directSkill: 'Skill registration',
  partial: 'Static evidence; completeness is not guaranteed',
  countHelp: 'Includes potential tools in disabled branches.',
  error: 'Request failed',
  retry: 'Retry',
  noResults: 'No matching plugins',
  coverage: 'Evidence',
  direct: 'Direct registration or operation',
  noConfig: 'Read-only audit; does not change configuration',
  available: 'Capabilities reflect code and resources, regardless of enablement',
  exportLabel: 'Export',
  moduleSummary: '{total} modules, {analyzed} analyzed.',
  revealPlugin: 'Reveal the plugin directory in the file manager',
  revealingPlugin: 'Opening the file manager…',
  revealUnavailable: 'This DSH host cannot open a file manager',
  revealFailed: 'Could not reveal the plugin directory',
};
const css = `
  .fpa{color:var(--dsw-alias-label-primary);font:inherit;min-width:0;padding-bottom:32px;--fpa-border:var(--dsw-alias-border-l3);--fpa-muted:var(--dsw-alias-label-tertiary);--fpa-soft:var(--dsw-alias-bg-module-platform);}
  .fpa *{box-sizing:border-box}.fpa-head{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px 16px;margin-bottom:20px}.fpa h2{font-size:24px;line-height:1.35;margin:0;font-weight:600}.fpa p{margin:0}.fpa-sub{grid-column:1/-1;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:1.6;max-width:700px}.fpa-actions{display:flex;gap:6px;flex-wrap:nowrap;justify-content:flex-end}
  .fpa :where(button,input){font:inherit;color:inherit}.fpa-btn{background:var(--dsw-alias-bg-module-platform);border:0;border-radius:var(--dsw-radius-md);padding:6px 10px;font-size:12px;line-height:20px;white-space:nowrap;cursor:pointer}.fpa-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}.fpa-btn:disabled{opacity:.45;cursor:default}.fpa button:focus-visible,.fpa input:focus-visible,.fpa-tag:focus-visible,.fpa-card-body:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:3px}
  .fpa-search{width:100%;border:1px solid var(--fpa-border);background:var(--dsw-alias-settings-card-fill);border-radius:11px;padding:11px 14px;font-size:14px;margin:0 0 12px;line-height:20px}.fpa-search::placeholder{color:var(--fpa-muted)}.fpa-filters{display:flex;flex-wrap:nowrap;gap:5px;margin-bottom:13px;overflow-x:auto;overscroll-behavior-x:contain}.fpa-filter{flex:none;white-space:nowrap;border:1px solid var(--fpa-border);border-radius:20px;padding:4px 8px;background:transparent;cursor:pointer;font-size:11px;line-height:16px}.fpa-filter[aria-pressed=true]{background:var(--dsw-alias-interactive-bg-active);border-color:var(--dsw-alias-label-secondary)}.fpa-filter small{margin-left:5px;opacity:.6;font-size:10px;font-variant-numeric:tabular-nums}
  .fpa-progress{margin-bottom:16px}.fpa-progress-top{display:flex;justify-content:space-between;gap:12px;font-size:12px;color:var(--fpa-muted);margin-bottom:7px}.fpa progress{display:block;width:100%;height:4px;accent-color:var(--dsw-alias-state-business-primary)}.fpa-note{color:var(--fpa-muted);font-size:12px;line-height:1.65;margin-bottom:18px!important}.fpa-error{padding:13px 15px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:10px;font-size:13px;margin-bottom:15px;white-space:pre-wrap}.fpa-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:12px;align-items:start}.fpa-card{border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);min-width:0;background:var(--dsw-alias-settings-card-fill)}.fpa-card[data-open=true]{grid-column:1/-1}.fpa-card-body{padding:12px 14px}.fpa-card-title{font-size:14px;font-weight:500;line-height:1.5;overflow-wrap:anywhere;margin:0}.fpa-version{font-size:11px;font-weight:400;color:var(--fpa-muted);margin-left:9px}.fpa-module{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--fpa-muted);overflow-wrap:anywhere;margin-top:5px}.fpa-desc{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.6;margin-top:9px!important;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.fpa-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}.fpa-tag{display:inline-flex;align-items:center;gap:5px;font-size:11px;line-height:18px;padding:2px 7px;background:var(--fpa-soft);border:1px solid var(--fpa-border);border-radius:5px;cursor:help;white-space:nowrap}.fpa-tag[data-kind=tool],.fpa-tag[data-kind=context]{color:var(--dsw-alias-state-business-primary)}.fpa-tag small{opacity:.7;font-size:10px}.fpa-foot{display:flex;gap:10px;justify-content:space-between;align-items:center;margin-top:13px;padding-top:11px;border-top:1px solid var(--fpa-border)}.fpa-scope{font-size:11px;color:var(--fpa-muted);line-height:1.6}.fpa-link{padding:2px 0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11px;cursor:pointer;white-space:nowrap}.fpa-link:hover{text-decoration:underline}.fpa-status{color:var(--fpa-muted);font-size:11px;margin-top:12px}
  .fpa-detail{border-top:.5px solid var(--dsw-alias-border-l2);padding:12px 14px;background:var(--dsw-alias-bg-module-platform);border-radius:0 0 var(--dsw-radius-xl) var(--dsw-radius-xl)}.fpa-detail-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:20px}.fpa-detail h4{font-size:12px;font-weight:600;margin:0 0 9px}.fpa-evidence{list-style:none;padding:0;margin:0}.fpa-evidence li{margin:0 0 9px;min-width:0}.fpa-evidence code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;overflow-wrap:anywhere}.fpa-location{display:block;color:var(--fpa-muted);font-size:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;line-height:1.6;overflow-wrap:anywhere;margin-top:2px}.fpa-evidence-note{display:block;color:var(--fpa-muted);font-size:11px;line-height:1.5;margin-top:2px}.fpa-detail details{margin-top:16px;font-size:12px}.fpa-detail summary{cursor:pointer;color:var(--dsw-alias-label-secondary);margin-bottom:9px}.fpa-path{font-size:11px;color:var(--fpa-muted);overflow-wrap:anywhere;margin-top:14px}.fpa-empty{padding:36px 16px;text-align:center;color:var(--fpa-muted);border:1px dashed var(--fpa-border);border-radius:12px;font-size:13px}
  .fpa{container-type:inline-size;container-name:fpa}.fpa-card[data-ready=true]>.fpa-card-body{cursor:pointer}.fpa-card-meta{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:8px}.fpa-card-heading{display:flex;align-items:baseline;flex-wrap:wrap;gap:3px 9px}.fpa-card-heading .fpa-module{margin-top:0}.fpa-card-meta .fpa-scope{min-width:0;overflow-wrap:anywhere}.fpa-card-meta .fpa-version{margin-left:auto;flex:none;font-variant-numeric:tabular-nums}.fpa-card-body{border-radius:var(--dsw-radius-xl)}.fpa-card[data-open=true]{border-color:var(--dsw-alias-border-l3)}.fpa-card[data-ready=true][data-open=false]>.fpa-card-body:active{background:var(--dsw-alias-interactive-bg-active)}@media(hover:hover){.fpa-card[data-ready=true][data-open=false]>.fpa-card-body:hover{background:var(--dsw-alias-interactive-bg-hover)}}
  .fpa-tooltip{position:fixed;inset:auto;margin:0;width:max-content;max-width:min(360px,calc(100vw - 24px));max-height:min(320px,calc(100vh - 24px));overflow:auto;padding:3px 7px;border:0;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-tooltip-bg);color:var(--dsw-static-neutral-bluish-00);font-family:inherit;font-size:13px;line-height:20px;text-align:left;white-space:pre-line;overflow-wrap:anywhere;cursor:text}.fpa-tooltip::backdrop{background:transparent;pointer-events:none}.fpa .fpa-stat-tip{border:0;background:transparent;text-align:left;cursor:help}.fpa .fpa-stat-tip{border-left:1px solid var(--fpa-border)}.fpa .fpa-status-tip{display:block;border:0;background:transparent;padding:0;text-align:left;cursor:help}.fpa-card-heading[role=button]:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:4px;border-radius:3px}
  .fpa-detail-wrap{display:grid;grid-template-rows:0fr;transition:grid-template-rows 200ms var(--ds-ease-in-out,ease)}.fpa-detail-wrap[data-open=true]{grid-template-rows:1fr}.fpa-detail-clip{min-height:0;overflow:hidden}@media(prefers-reduced-motion:reduce){.fpa-detail-wrap{transition:none}}
  .fpa-evidence-line{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px}.fpa-evidence-desc{color:var(--fpa-muted);font-size:11px;line-height:1.5;overflow-wrap:anywhere}.fpa-extra-evidence{margin-top:16px}
  .fpa .fpa-version-action{border:0;background:transparent;padding:2px 4px;margin-top:-2px;margin-right:-4px;cursor:pointer}.fpa .fpa-version-action:hover{color:var(--dsw-alias-label-primary);text-decoration:underline}.fpa .fpa-version-action:disabled{cursor:progress;opacity:.5}.fpa-reveal-error{margin-top:8px!important;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:1.5}
  .fpa-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px}.fpa-icon-btn{width:32px;height:32px;padding:0}.fpa-btn svg{flex:none}
  @container fpa(max-width:420px){.fpa-head{grid-template-columns:1fr}.fpa-actions{justify-content:flex-start}.fpa-sub{grid-row:2}.fpa-actions{grid-row:3}}
  @media(max-width:600px){.fpa-head{gap:10px}.fpa h2{font-size:21px}.fpa-btn{padding:5px 9px}.fpa-grid{grid-template-columns:1fr}.fpa-search{font-size:16px}}
`;
const dynamicTools = (r: ScanReport | undefined) =>
  (r?.unresolved ?? []).filter((x) =>
    /tool-registration|dynamic-tool-name|unconnected-tool-definition/.test(x.kind),
  );
const unique = <T,>(items: readonly T[], key: (item: T) => unknown): T[] => [
  ...new Map(items.map((x) => [key(x), x])).values(),
];
function matchesFilter(p: PluginRecord, report: ScanReport | undefined, filter: FilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'official') return !p.thirdParty;
  return capabilities(p, report)[filter];
}
function capabilities(p: PluginRecord, r: ScanReport | undefined): Record<CapabilityKey, boolean> {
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
      r?.otherEffects?.some((effect) => /tool-policy|context-policy/.test(effect.kind)),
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
function Icon({ size = 18 }: IconProps) {
  return <IconPersonalizationOutlineMedium size={size} />;
}
function Tooltip({ text, children, className, onClick, ...props }: TooltipProps) {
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
    if (element?.isConnected && element.matches(':popover-open')) element.hidePopover();
  }, []);
  const show = () => {
    cancelHide();
    const element = popup.current;
    if (!element?.isConnected || !trigger.current) return;
    if (!element.matches(':popover-open')) element.showPopover({ source: trigger.current });
    const anchor = trigger.current.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    const x = Math.max(left + 12, Math.min(anchor.left, left + width - bounds.width - 12));
    const below = anchor.bottom + 8;
    const y =
      below + bounds.height <= top + height - 12
        ? below
        : Math.max(top + 12, anchor.top - bounds.height - 8);
    element.style.left = `${x}px`;
    element.style.top = `${y}px`;
    if (!cleanup.current) {
      const dismiss = (event: Event) => {
        if (!(event.target instanceof Node) || !element.contains(event.target)) hide();
      };
      window.addEventListener('scroll', dismiss, true);
      window.addEventListener('resize', hide);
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
        element.removeEventListener('toggle', closed);
      };
    }
  };
  const scheduleHide = () => {
    cancelHide();
    timer.current = window.setTimeout(() => {
      if (!intent.current.trigger && !intent.current.popup && !intent.current.focus) hide();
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
        popovertarget={id}
        popovertargetaction="show"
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
        onClick={(event: React.MouseEvent<HTMLDivElement>) => event.stopPropagation()}
      >
        {text}
      </div>
    </React.Fragment>
  );
}
async function api<T>(route: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(new URL(`plugin-capability-audit/${route}`, document.baseURI), {
    credentials: 'same-origin',
    signal,
  });
  const result: unknown = await response.json();
  if (!response.ok) {
    const detail =
      result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
        ? result.error
        : `HTTP ${response.status}`;
    throw new Error(detail);
  }
  return result as T;
}
const fieldName = (row: EvidenceRow) =>
  row.name ?? row.slot ?? row.path ?? row.expression ?? row.api ?? row.kind ?? 'dynamic';
const effectDetails = (row: EvidenceRow): string => {
  if (row.kind === 'service') return ''; // The service name is already the row title.
  if (row.kind === 'host-route') return [row.routeKind, row.method].filter(Boolean).join(' · ');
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
function skillScopeLabel(occurrences: PluginRecord['occurrences'], t: Translator): string {
  const labels: string[] = [];
  if (occurrences.some((occurrence) => occurrence.scope === 'global')) labels.push(t('hostScope'));
  const presets = [
    ...new Set(
      occurrences.flatMap((occurrence) =>
        occurrence.scope === 'preset' && occurrence.preset ? [occurrence.preset] : [],
      ),
    ),
  ].sort();
  if (presets.length) labels.push(...presets.map((id) => `${t('presetScope')} ${id}`));
  else if (occurrences.some((occurrence) => occurrence.scope === 'preset')) labels.push(t('presetScope'));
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
            {effectDetails(row) && <span className="fpa-evidence-note">{effectDetails(row)}</span>}
            {row.message && <span className="fpa-evidence-note">{row.message}</span>}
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
  const slots = unique(r?.uiSlots ?? [], (x) => x.slot).map((x) => x.slot ?? '<dynamic>');
  const tools = r?.toolDefinitions ?? [];
  const skills = [
    ...(r?.skillDefinitions ?? []),
    ...(r?.skillProviders ?? []),
    ...(r?.packagedSkills ?? []),
    ...(r?.skillRoots ?? []),
  ];
  const prompts = unique(r?.promptOperations ?? [], (x) => `${x.api}\0${x.event ?? ''}`);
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
        o.scope === 'global'
          ? t('global')
          : o.scope.startsWith('bundle')
            ? t('bundle')
            : `${t('preset')} ${o.preset ?? ''}`,
      ),
    ),
  ];
  const tip = (key: CapabilityKey) =>
    t(`${key}Tip`) +
    (key === 'ui' && slots.length ? `\n${slots.map((x) => `- ${x}`).join('\n')}` : '');
  const evidenceId = `fpa-evidence-${p.id}`;
  const toggleCard = (event: React.MouseEvent<HTMLElement>) => {
    if (
      !hasDetails ||
      (event.target instanceof Element &&
        event.target.closest('button,a,input,select,textarea,summary,[popover]'))
    )
      return;
    if (window.getSelection()?.toString()) return;
    onToggle();
  };
  return (
    <article className="fpa-card" data-open={expanded} data-ready={hasDetails}>
      <div className="fpa-card-body" onClick={toggleCard}>
        <div className="fpa-card-meta">
          <span className="fpa-scope">
            {scopes.join(' · ')}
            {p.occurrences.some((x) => x.enabled === false) ? ` · ${t('disabled')}` : ''}
          </span>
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
            <Tooltip key={key} className="fpa-tag" data-kind={key} text={tip(key)}>
              {t(key)}
              {key === 'tool' && r && (
                <small>{`${tools.length}${dynamicTools(r).length ? '+' : ''}`}</small>
              )}
              {key === 'ui' && slots.length > 0 && <small>{slots.length}</small>}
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
          inert={expanded ? undefined : ''}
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
let sharedView: {
  catalog: Catalog | null;
  reports: Record<string, ScanReport>;
} = { catalog: null, reports: {} };
function Panel({ t, revealDirectory }: { t: Translator; revealDirectory: RevealDirectory }) {
  const [catalog, setCatalog] = React.useState(sharedView.catalog);
  const [reports, setReports] = React.useState(sharedView.reports);
  const [error, setError] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState<FilterKey>('all');
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const controller = React.useRef<AbortController | null>(null);
  const reportsRef = React.useRef(sharedView.reports);
  const generation = React.useRef(0);
  const run = React.useCallback(
    async (refresh = false) => {
      controller.current?.abort();
      const current = ++generation.current;
      const abort = new AbortController();
      controller.current = abort;
      setBusy(refresh || !sharedView.catalog);
      setError('');
      try {
        const saved = await api<Snapshot>(`snapshot${refresh ? '?refresh=1' : ''}`, abort.signal);
        const next = saved.catalog;
        if (current !== generation.current) return;
        setCatalog(next);
        reportsRef.current = saved.reports;
        setReports(saved.reports);
        sharedView = { catalog: next, reports: saved.reports };
        const pending = next.plugins.filter((p) => !reportsRef.current[p.id]);
        setBusy(pending.length > 0);
        let index = 0;
        const worker = async () => {
          while (index < pending.length && !abort.signal.aborted) {
            const p = pending[index++];
            let report: ScanReport;
            try {
              report = await api<ScanReport>(`scan?id=${encodeURIComponent(p.id)}`, abort.signal);
            } catch (e) {
              if (abort.signal.aborted) throw e;
              report = failedReport(e);
            }
            if (current !== generation.current || abort.signal.aborted) return;
            reportsRef.current = { ...reportsRef.current, [p.id]: report };
            sharedView = { catalog: next, reports: reportsRef.current };
            setReports(reportsRef.current);
          }
        };
        await Promise.all([worker(), worker()]);
      } catch (e) {
        if (!abort.signal.aborted && current === generation.current) setError(errorMessage(e));
      } finally {
        if (current === generation.current) setBusy(false);
      }
    },
    [catalog],
  );
  React.useEffect(() => {
    run();
    return () => {
      generation.current++;
      controller.current?.abort();
    };
  }, []);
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
      [JSON.stringify({ catalog, reports, exportedAt: new Date().toISOString() }, null, 2)],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `dsh-plugin-audit-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="fpa" data-plugin-audit={true}>
      <div className="fpa-head">
        <h2>{t('title')}</h2>
        <div className="fpa-actions">
          <Tooltip
            className="fpa-btn fpa-icon-btn"
            text={t(scanAction)}
            aria-label={t(scanAction)}
            onClick={() =>
              busy ? (controller.current?.abort(), setBusy(false)) : run(!incomplete)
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
        <p className="fpa-sub">{t('moduleSummary', { total: plugins.length, analyzed: count })}</p>
      </div>
      <input
        className="fpa-search"
        type="search"
        placeholder={t('search')}
        aria-label={t('search')}
        value={query}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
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
          <progress value={count} max={plugins.length || 1} aria-label={t('scanning')} />
        </div>
      )}
      {error && <div className="fpa-error" role="alert">{`${t('error')}：${error}`}</div>}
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
      {catalog && !visible.length && <div className="fpa-empty">{t('noResults')}</div>}
    </div>
  );
}

export const inject = ['slots', 'locale', 'remote', 'remote.session'];

export function apply(ctx: ClientContext) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'plugin-audit: locale');
  const t = ctx.locale.bind(NS);
  let availability:
    ReturnType<ClientContext['remote']['session']['canOpenWorkspacePath']> | undefined;
  ctx.on('connection/reset', () => {
    availability = undefined;
  });
  const revealDirectory: RevealDirectory = async (directory) => {
    availability ??= ctx.remote.session.canOpenWorkspacePath();
    const available = await availability;
    if (!available.ok || !available.value) throw new Error(t('revealUnavailable'));
    const result = await ctx.remote.session.openWorkspacePath({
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
  }, 'plugin-audit: scoped styles');
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: SECTION,
        order: 15,
        label: () => t('title'),
        locale: NS,
        inject: () => ({ revealDirectory }),
      },
      Panel,
    ),
  );
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: SECTION, order: 15 }, Icon),
  );
}
