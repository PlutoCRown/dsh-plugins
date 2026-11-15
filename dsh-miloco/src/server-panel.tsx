import * as React from 'react';
import type { ServerPolicy, ServerStatus } from './server-types.js';
export const serverZh = {
  serverTitle: 'Miloco 服务端', serverHint: '安装完整的官方后端和 Web 面板。源码在点击安装后从小米官方 GitHub 下载，插件包不携带上游源码，不修改或裁切官方功能。',
  serverRequirements: '安装需要 Git、uv 和 pnpm ≥12.7，支持 macOS、Linux 或 WSL。',
  serverMode: '服务端运行方式', serverManaged: '由此插件管理', serverExternal: '连接已有服务',
  serverExternalHint: '继续使用下方数据目录中的现有服务；插件不会启动或停止外部进程。',
  serverDataHint: '托管服务使用下方保存的数据目录。使用现有目录前请先停止原服务，也可填写新的独立目录。',
  serverAuto: 'DSH 启动时自动运行已安装的托管服务', serverRef: '官方版本（tag 或完整 commit SHA）', serverPort: '托管服务端口',
  serverSave: '保存服务端设置', serverInstall: '安装 Miloco 服务端', serverUpdate: '安装所选版本', serverStart: '启动服务端', serverStop: '停止服务端', serverCancel: '取消当前操作',
  serverMissing: '尚未安装托管服务端', serverInstalled: '已安装版本', serverLog: '本机日志', serverLicense: '官方源码与许可证 ↗',
  serverDashboard: '打开官方 Miloco 面板 ↗',
  serverModeHint: '更改运行方式或版本后先保存。安装会准备 Python 环境并构建官方面板，关闭此页面不影响安装；卸载插件会取消安装并停止其启动的进程。',
  serverStopHint: '修改设置或安装更新前，请先停止托管服务。下载或构建失败不会替换已安装版本；启动前会备份配置与账号数据库。',
};
export const serverEn: Record<keyof typeof serverZh, string> = {
  serverTitle: 'Miloco server', serverHint: 'Install the complete official backend and web dashboard. Source is downloaded from Xiaomi’s GitHub only when you click Install. This plugin ships no upstream source and does not trim official features.',
  serverRequirements: 'Installation requires Git, uv and pnpm ≥12.7, on macOS, Linux or WSL.',
  serverMode: 'Server mode', serverManaged: 'Managed by this plugin', serverExternal: 'Connect to an existing server',
  serverExternalHint: 'Use the existing server in the data directory below. The plugin never starts or stops external processes.',
  serverDataHint: 'The managed server uses the saved data directory below. Stop the original server before reusing its directory, or choose a new independent directory.',
  serverAuto: 'Start the installed managed server when DSH starts', serverRef: 'Official version (tag or full commit SHA)', serverPort: 'Managed server port',
  serverSave: 'Save server settings', serverInstall: 'Install Miloco server', serverUpdate: 'Install selected version', serverStart: 'Start server', serverStop: 'Stop server', serverCancel: 'Cancel current operation',
  serverMissing: 'Managed server is not installed', serverInstalled: 'Installed revision', serverLog: 'Local log file', serverLicense: 'Official source and license ↗',
  serverDashboard: 'Open the official Miloco dashboard ↗',
  serverModeHint: 'Save mode or version changes first. Installation prepares Python and builds the official dashboard; it continues when this page closes. Unloading the plugin cancels installation and stops its own server.',
  serverStopHint: 'Stop the managed server before changing settings or installing updates. Download/build failures retain the active version. Configuration and account database are backed up before startup.',
};
export type ServerRequest = <T>(path: string, body?: unknown, signal?: AbortSignal) => Promise<T>;
export function ServerPanel({ request, t }: { request: ServerRequest; t(key: string): string }) {
  const [status, setStatus] = React.useState<ServerStatus | null>(null), [draft, setDraft] = React.useState<ServerPolicy | null>(null);
  const [error, setError] = React.useState(''), [sending, setSending] = React.useState(false);
  const lifetime = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    const abort = new AbortController(); lifetime.current = abort;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const value = await request<ServerStatus>('server', undefined, abort.signal);
        if (!abort.signal.aborted) { setStatus(value); setDraft(current => current ?? value.policy); }
      } catch (e) { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
      if (!abort.signal.aborted) timer = setTimeout(() => void load(), 2000);
    };
    void load(); return () => { abort.abort(); clearTimeout(timer); };
  }, [request]);
  const changed = Boolean(draft && status && JSON.stringify(draft) !== JSON.stringify(status.policy));
  const run = async (action: () => Promise<ServerStatus>, save = false) => {
    const signal = lifetime.current?.signal; if (sending || !signal || signal.aborted) return;
    setSending(true); setError('');
    try { const value = await action(); if (!signal.aborted) { setStatus(value); if (save) setDraft(value.policy); } }
    catch (e) { if (!signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (!signal.aborted) setSending(false); }
  };
  const act = (action: string) => run(() => request<ServerStatus>('server/action', { action }, lifetime.current!.signal));
  const locked = sending || status?.busy || status?.running;
  return <section className="pcm-card">
    <h3>{t('serverTitle')}</h3><p>{t('serverHint')}</p><p className="pcm-hint">{t('serverRequirements')}</p>
    {draft && <>
      <fieldset disabled={Boolean(locked)} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <label className="pcm-field">{t('serverMode')}<select value={draft.mode} onChange={event => setDraft({ ...draft, mode: event.target.value as ServerPolicy['mode'] })}>
          <option value="managed">{t('serverManaged')}</option><option value="external">{t('serverExternal')}</option>
        </select></label>
        {draft.mode === 'external' && <p className="pcm-hint">{t('serverExternalHint')}</p>}
        {draft.mode === 'managed' && <p className="pcm-hint">{t('serverDataHint')}</p>}
        <label className="pcm-field">{t('serverRef')}<input type="text" value={draft.ref} spellCheck={false} onChange={event => setDraft({ ...draft, ref: event.target.value })}/></label>
        <label className="pcm-field">{t('serverPort')}<input type="number" min="1024" max="65535" value={draft.port} onChange={event => setDraft({ ...draft, port: Number(event.target.value) })}/></label>
        <label className="pcm-toggle"><input type="checkbox" checked={draft.autoStart} onChange={event => setDraft({ ...draft, autoStart: event.target.checked })}/>{t('serverAuto')}</label>
        <p className="pcm-hint">{t('serverModeHint')}</p>
        <button type="button" disabled={!changed} onClick={() => void run(() => request<ServerStatus>('server', draft, lifetime.current!.signal), true)}>{t('serverSave')}</button>
      </fieldset>
      <p role="status">{status?.installed ? `${t('serverInstalled')}：${status.release?.revision}` : t('serverMissing')}</p>
      {status?.message && <p role="status" className={status.phase === 'failed' ? 'pcm-error' : undefined}>{status.message}</p>}
      <div className="pcm-actions">
        <button type="button" disabled={Boolean(locked || changed)} onClick={() => void act('install')}>{t(status?.installed ? 'serverUpdate' : 'serverInstall')}</button>
        <button type="button" disabled={Boolean(sending || status?.busy || status?.running || !status?.installed || status.policy.mode !== 'managed' || changed)} onClick={() => void act('start')}>{t('serverStart')}</button>
        <button type="button" disabled={Boolean(sending || status?.busy || !status?.running)} onClick={() => void act('stop')}>{t('serverStop')}</button>
        {status?.busy && status.phase !== 'stopping' && <button type="button" disabled={sending} onClick={() => void act('cancel')}>{t('serverCancel')}</button>}
      </div>
      <p className="pcm-hint">{t('serverStopHint')}</p>
      {status?.dashboardUrl && <p><a href={status.dashboardUrl} target="_blank" rel="noopener noreferrer">{t('serverDashboard')}</a></p>}
      {status?.logPath && <p className="pcm-hint">{t('serverLog')}：<code>{status.logPath}</code></p>}
    </>}
    {error && <p className="pcm-error" role="alert">{error}</p>}
    <p><a href="https://github.com/XiaoMi/xiaomi-miloco/blob/main/LICENSE.md" target="_blank" rel="noopener noreferrer">{t('serverLicense')}</a></p>
  </section>;
}
