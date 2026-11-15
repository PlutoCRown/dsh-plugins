import * as React from 'react'
import { Button, Input, Menu, Modal, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'

type Treatment = 'on' | 'user' | 'agent' | 'off'
interface Mode { id: string; name?: string; isDefault?: boolean; editable: boolean; hasSkillTool: boolean; tokens?: number }
interface Skill { name: string; description?: string; whenToUse?: string; source?: string; display?: string; editable: boolean; modes: Record<string, Treatment> }
interface Listing {
  modes: Mode[]
  skills: Skill[]
  errors: Record<string, string>
  project?: string
  projectError?: string
  recentProjects: string[]
  skipped: { path: string; name: string; reason: string }[]
  trash: { id: string; name: string; from: string; at: number; description?: string }[]
  registry: boolean
}
interface Candidate { path: string; name?: string; description?: string; problem?: string; selected?: boolean }
type Dialog = 'create' | 'import' | 'project' | 'usage' | 'store' | 'trash' | null

const zh = {
  title: 'Skill 管理',
  subtitle: '按模式决定每个 Skill 是打开、仅用户可使用、仅 Agent 可使用，还是关闭。',
  fork: '从 dsh-mode-skills fork，界面和实现已重写。',
  search: '搜索名称、说明或来源',
  create: '新建', import: '导入 Skill', project: '项目', usage: '使用统计', store: 'Skill 商城', trash: '回收站', refresh: '刷新',
  loading: '正在读取…', reload: '重新读取', empty: '没有匹配的 Skill', noRegistry: '当前配置没有 Skill 注册表。',
  open: '打开', user: '仅用户可使用', agent: '仅 Agent 可使用', off: '关闭',
  userShort: '仅用户', agentShort: '仅 Agent',
  tokens: '预计注入 {count} token',
  missing: '{mode} 的目录里没有这个 Skill，所以不能在这里设置。',
  noTool: '{mode} 不加载 Skill。',
  locked: '{mode} 的配置不能从这里修改。',
  modesHeading: '各模式',
  modeHelp: '打开：模型和你都能使用。仅用户可使用：模型看不到它，你仍可以用 /名字 调用。仅 Agent 可使用：模型能看到并加载它，/ 菜单里不出现。关闭：这个模式里模型和你都不能使用它。',
  save: '保存', saved: '已保存。', cancel: '取消', close: '关闭',
  description: '说明', path: '位置', when: '何时使用', edit: '编辑 SKILL.md', delete: '删除', deleted: '已移到回收站。',
  conflict: '文件在编辑期间被改过。', overwrite: '仍然保存',
  createTitle: '新建 Skill', createHint: '保存在 DSH 自己的 Skill 目录。勾选的模式会加载它，其余可修改的模式会关闭它。',
  name: '名称', created: '已创建 {name}。',
  importTitle: '导入 Skill', folder: '文件夹', zip: '选择 zip', github: 'GitHub 或 skills.sh 地址', preview: '查看',
  importSelected: '导入所选', nothingSelected: '先选择要导入的 Skill', imported: '已导入 {count} 个 Skill。',
  rename: '导入为',
  projectTitle: '项目里的 Skill', projectPath: '项目文件夹', projectSave: '使用这个文件夹', projectClear: '不看项目 Skill', projectRecent: '最近用过',
  usageTitle: '使用统计', usageDays: '最近 {count} 天', usageAll: '全部模式', usageEmpty: '这段时间没有加载记录。',
  usageNote: '只统计 Skill 名称和时间，不读取对话内容。', usageUnavailable: '当前 DSH 没有会话查询，无法统计。',
  usageOff: '在此模式关闭', usageCount: '模型 {model} 次，用户 {user} 次',
  storeTitle: 'Skill 商城', storeQuery: '搜索 skills.sh', storeSearch: '搜索', storeInstalls: '{count} 次安装', storeRecommended: '推荐仓库', storeOpen: '查看并安装',
  trashTitle: '回收站', trashEmpty: '回收站是空的。', restore: '恢复', purge: '彻底删除',
  mounted: '{mode} 第一次写入了策略，正在运行的会话要到新会话才生效。',
  failed: '{mode} 的策略没有写入：{error}',
  skipped: '没被加载的 Skill', sourceUser: 'DSH', sourceShared: '共享目录', sourceProject: '项目', sourceBundled: '随模式提供', sourceCustom: '自定义目录',
}
const en: Record<keyof typeof zh, string> = {
  title: 'Skills', subtitle: 'Choose whether each skill is on, user-only, agent-only, or off in each mode.',
  fork: 'Forked from dsh-mode-skills. The interface and implementation are rewritten.',
  search: 'Search name, description, or source',
  create: 'New', import: 'Import skill', project: 'Project', usage: 'Usage', store: 'Skill store', trash: 'Trash', refresh: 'Refresh',
  loading: 'Loading…', reload: 'Reload', empty: 'No matching skills', noRegistry: 'This configuration has no skill registry.',
  open: 'On', user: 'User only', agent: 'Agent only', off: 'Off', userShort: 'User', agentShort: 'Agent',
  tokens: 'About {count} tokens injected',
  missing: '{mode} does not list this skill, so it cannot be changed here.',
  noTool: '{mode} does not load skills.',
  locked: '{mode} cannot be edited here.',
  modesHeading: 'Modes',
  modeHelp: 'On: both you and the model can use it. User only: the model does not see it, and you can still call it with /name. Agent only: the model can load it, and the / menu does not offer it. Off: neither of you can use it in this mode.',
  save: 'Save', saved: 'Saved.', cancel: 'Cancel', close: 'Close',
  description: 'Description', path: 'Location', when: 'When to use', edit: 'Edit SKILL.md', delete: 'Delete', deleted: 'Moved to the trash.',
  conflict: 'The file changed while you were editing.', overwrite: 'Save anyway',
  createTitle: 'New skill', createHint: 'It is saved in DSH’s own skill directory. Checked modes load it; the other editable modes turn it off.',
  name: 'Name', created: 'Created {name}.',
  importTitle: 'Import skills', folder: 'Folder', zip: 'Choose zip', github: 'GitHub or skills.sh address', preview: 'Look',
  importSelected: 'Import selected', nothingSelected: 'Choose a skill first', imported: 'Imported {count} skills.',
  rename: 'Import as',
  projectTitle: 'Skills in a project', projectPath: 'Project folder', projectSave: 'Use this folder', projectClear: 'Hide project skills', projectRecent: 'Recent',
  usageTitle: 'Usage', usageDays: 'Last {count} days', usageAll: 'All modes', usageEmpty: 'Nothing was loaded in this window.',
  usageNote: 'Only skill names and times are counted. Conversation text is not read.', usageUnavailable: 'This DSH has no session query, so usage cannot be counted.',
  usageOff: 'Turn off in this mode', usageCount: 'Model {model}, user {user}',
  storeTitle: 'Skill store', storeQuery: 'Search skills.sh', storeSearch: 'Search', storeInstalls: '{count} installs', storeRecommended: 'Suggested repositories', storeOpen: 'View and install',
  trashTitle: 'Trash', trashEmpty: 'The trash is empty.', restore: 'Restore', purge: 'Delete permanently',
  mounted: '{mode} received its policy row for the first time. Running sessions keep their old catalog until a new session.',
  failed: 'Could not write the policy for {mode}: {error}',
  skipped: 'Skills that were not loaded', sourceUser: 'DSH', sourceShared: 'Shared', sourceProject: 'Project', sourceBundled: 'Bundled', sourceCustom: 'Custom',
}

const css = `
.psm{color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:12px;min-width:0}
.psm h2{font-size:20px;line-height:28px;font-weight:500;margin:0}
.psm p,.psm-help{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}
.psm-bar,.psm-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.psm-bar .psm-search{flex:1;min-width:160px}
.psm-scroll{overflow-x:auto}
.psm table{width:100%;border-collapse:collapse;font-size:14px;line-height:22px}
.psm th,.psm td{padding:8px 6px;border-bottom:.5px solid var(--dsw-alias-border-l2);vertical-align:middle;text-align:left}
.psm th{font-weight:400;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.psm-mode{display:inline-flex}
.psm-name{background:none;border:0;padding:0;color:inherit;font:inherit;cursor:pointer;text-align:left}
.psm-desc{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.psm-choice{height:32px;border:0;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:inherit;font:inherit;font-size:13px;padding:0 12px;cursor:pointer}
.psm-choice:disabled{opacity:.45;cursor:default}
.psm-expand{display:flex;flex-direction:column;gap:10px;padding:4px 0 12px}
.psm-mode-row{display:flex;justify-content:space-between;gap:12px;align-items:center}
.psm textarea{width:100%;min-height:180px;resize:vertical;font:inherit;color:inherit;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:8px 10px}
.psm-error{color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:20px;margin:0}
.psm-list{display:flex;flex-direction:column;gap:8px}
.psm-item{display:flex;justify-content:space-between;gap:12px;align-items:center}
.psm-dialog{width:min(640px,100%)}
`
const NS = 'plutocrown.skill-manager'
const STATES: Treatment[] = ['on', 'user', 'agent', 'off']

interface ClientContext {
  effect(setup: () => (() => void) | void): unknown
  locale: { register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void; bind(namespace: string): (key: string) => string }
  slots: {
    inject(slot: string, setup: () => (() => void) | void): unknown
    register<P extends object>(options: { name: string; id: string; order?: number; label?: () => string; locale?: string }, component: React.ComponentType<P>): () => void
  }
}

export const inject = ['slots', 'locale']

function sourceLabel(source: string | undefined, text: (key: keyof typeof zh) => string): string {
  if (source === 'user-dsh') return text('sourceUser')
  if (source === 'user-agents') return text('sourceShared')
  if (source === 'project-dsh' || source === 'project-agents') return text('sourceProject')
  if (source === 'bundled') return text('sourceBundled')
  if (source === 'custom') return text('sourceCustom')
  return source || '—'
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const translate = ctx.locale.bind(NS)
  const text = (key: keyof typeof zh, vars?: Record<string, string | number>) => {
    const template = translate(key)
    return vars === undefined ? template : Object.entries(vars).reduce((value, [name, replacement]) => value.replaceAll(`{${name}}`, String(replacement)), template)
  }
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort())
  async function call<T>(action: string, body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const response = await fetch(new URL('api/plutocrown-skill-manager', document.baseURI), {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...body }),
      signal: signal === undefined ? lifetime.signal : AbortSignal.any([signal, lifetime.signal]),
    })
    const payload = await response.json() as { ok?: boolean; value?: T; error?: string }
    if (!response.ok || payload.ok === false) throw new Error(payload.error || `HTTP ${response.status}`)
    return payload.value as T
  }

  function Choice({ label, value, options, disabled, onChange }: { label: string; value: string; options: { id: string; label: string }[]; disabled?: boolean; onChange: (id: string) => void }) {
    const [open, setOpen] = React.useState(false)
    const current = options.find(item => item.id === value)?.label ?? label
    return <Menu open={open} portal align="end" selectedId={value} items={options} onClose={() => setOpen(false)} onSelect={(id) => { setOpen(false); onChange(id) }} anchor={
      <button type="button" className="psm-choice" disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen(currentOpen => !currentOpen)}>{current}</button>
    } />
  }

  function Panel() {
    const [data, setData] = React.useState<Listing | null>(null)
    const [query, setQuery] = React.useState('')
    const [openName, setOpenName] = React.useState<string | null>(null)
    const [dialog, setDialog] = React.useState<Dialog>(null)
    const [seed, setSeed] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [notice, setNotice] = React.useState('')
    const [skippedOpen, setSkippedOpen] = React.useState(false)
    const load = React.useCallback(async (refresh = false) => {
      setBusy(true); setError('')
      try { setData(await call<Listing>('list', { refresh })) }
      catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
      finally { setBusy(false) }
    }, [])
    React.useEffect(() => { const abort = new AbortController(); void load(); return () => abort.abort() }, [load])
    const modes = data?.modes ?? []
    const modeName = (id: string) => modes.find(mode => mode.id === id)?.name || id
    const filtered = (data?.skills ?? []).filter(skill => {
      const haystack = `${skill.name} ${skill.description ?? ''} ${skill.whenToUse ?? ''} ${skill.source ?? ''}`.toLowerCase()
      return haystack.includes(query.trim().toLowerCase())
    })
    const change = async (preset: string, skill: string, state: Treatment) => {
      setError(''); setNotice('')
      try {
        const result = await call<{ mounted: boolean; failed?: string }>('setMode', { preset, skill, state })
        if (result.failed) setError(text('failed', { mode: modeName(preset), error: result.failed }))
        else if (result.mounted) setNotice(text('mounted', { mode: modeName(preset) }))
        await load(false)
      } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    }
    const reason = (mode: Mode, skill: Skill) => {
      if (!mode.hasSkillTool) return text('noTool', { mode: modeName(mode.id) })
      if (skill.modes[mode.id] === undefined) return text('missing', { mode: modeName(mode.id) })
      if (!mode.editable) return text('locked', { mode: modeName(mode.id) })
      return ''
    }
    const fullOptions = STATES.map(id => ({ id, label: text(id === 'on' ? 'open' : id === 'off' ? 'off' : id) }))
    const shortOptions = STATES.map(id => ({ id, label: text(id === 'on' ? 'open' : id === 'off' ? 'off' : id === 'user' ? 'userShort' : 'agentShort') }))
    return <div className="psm">
      <div><h2>{text('title')}</h2><p>{text('subtitle')}</p><p>{text('fork')}</p></div>
      <div className="psm-bar">
        <Input className="psm-search" value={query} placeholder={text('search')} onChange={event => setQuery(event.target.value)} />
        {(['create', 'import', 'project', 'usage', 'store', 'trash'] as const).map(id => <Button key={id} type="button" variant="outline" size="sm" onClick={() => { setSeed(''); setDialog(id) }}>{text(id)}</Button>)}
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void load(true)}>{text('refresh')}</Button>
      </div>
      {!data && <p role="status">{busy ? text('loading') : <Button type="button" size="sm" onClick={() => void load(true)}>{text('reload')}</Button>}</p>}
      {data && !data.registry && <p className="psm-error" role="alert">{text('noRegistry')}</p>}
      {data && <div className="psm-scroll"><table>
        <thead><tr>
          <th>{text('name')}</th>
          {modes.map(mode => <th key={mode.id}><Tooltip label={text('tokens', { count: mode.tokens ?? 0 })} side="top" disabled={mode.tokens === undefined}><span className="psm-mode">{modeName(mode.id)}</span></Tooltip></th>)}
        </tr></thead>
        <tbody>
          {filtered.length === 0 && <tr><td colSpan={modes.length + 1}>{text('empty')}</td></tr>}
          {filtered.map(skill => <React.Fragment key={skill.name}>
            <tr>
              <td>
                <button type="button" className="psm-name" aria-expanded={openName === skill.name} onClick={() => setOpenName(current => current === skill.name ? null : skill.name)}>{skill.name}</button>
                <div className="psm-desc">{skill.description}</div>
                <div className="psm-desc">{sourceLabel(skill.source, text)}</div>
              </td>
              {modes.map(mode => {
                const why = reason(mode, skill)
                const treatment = skill.modes[mode.id]
                return <td key={mode.id}>{why || treatment === undefined ? <Tooltip label={why} side="top"><span className="psm-mode">—</span></Tooltip> : treatment === 'on' || treatment === 'off'
                  ? <Switch checked={treatment === 'on'} label={`${skill.name} ${modeName(mode.id)}`} onChange={next => void change(mode.id, skill.name, next ? 'on' : 'off')} />
                  : <Choice label={`${skill.name} ${modeName(mode.id)}`} value={treatment} options={shortOptions} onChange={id => void change(mode.id, skill.name, id as Treatment)} />}</td>
              })}
            </tr>
            {openName === skill.name && <tr><td colSpan={modes.length + 1}><Detail skill={skill} modes={modes} text={text} reason={reason} options={fullOptions} onChange={change} onReload={() => load(true)} /></td></tr>}
          </React.Fragment>)}
        </tbody>
      </table></div>}
      {data && data.skipped.length > 0 && <div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setSkippedOpen(current => !current)}>{text('skipped')} ({data.skipped.length})</Button>
        {skippedOpen && <div className="psm-list">{data.skipped.map(item => <p key={item.path}>{item.name}：{item.reason}</p>)}</div>}
      </div>}
      {Object.entries(data?.errors ?? {}).map(([id, message]) => <p key={id} className="psm-error" role="alert">{modeName(id)}：{message}</p>)}
      {notice && <p role="status">{notice}</p>}
      {error && <p className="psm-error" role="alert">{error}</p>}
      <Dialogs dialog={dialog} seed={seed} modes={modes} skillNames={(data?.skills ?? []).map(skill => skill.name)} recent={data?.recentProjects ?? []} trash={data?.trash ?? []} text={text} call={call} onClose={() => setDialog(null)} onSeed={value => { setSeed(value); setDialog('import') }} onChanged={async (message) => { setNotice(message); setDialog(null); await load(true) }} />
    </div>
  }

  function Detail({ skill, modes, text, reason, options, onChange, onReload }: {
    skill: Skill
    modes: Mode[]
    text: (key: keyof typeof zh, vars?: Record<string, string | number>) => string
    reason: (mode: Mode, skill: Skill) => string
    options: { id: string; label: string }[]
    onChange: (preset: string, skill: string, state: Treatment) => Promise<void>
    onReload: () => Promise<void>
  }) {
    const [draft, setDraft] = React.useState('')
    const [base, setBase] = React.useState('')
    const [localError, setLocalError] = React.useState('')
    React.useEffect(() => {
      if (!skill.editable) return undefined
      const abort = new AbortController()
      void call<{ text: string }>('read', { skill: skill.name }, abort.signal).then(value => { if (!abort.signal.aborted) { setDraft(value.text); setBase(value.text) } }).catch(cause => { if (!abort.signal.aborted) setLocalError(cause instanceof Error ? cause.message : String(cause)) })
      return () => abort.abort()
    }, [skill.editable, skill.name])
    return <div className="psm-expand">
      {skill.whenToUse && <p><b>{text('when')}</b> {skill.whenToUse}</p>}
      {skill.display && <p className="psm-help">{text('path')}：{skill.display}</p>}
      <div>
        <div>{text('modesHeading')}</div>
        <p className="psm-help">{text('modeHelp')}</p>
        <div className="psm-list">{modes.map(mode => {
          const why = reason(mode, skill)
          const treatment = skill.modes[mode.id]
          return <div key={mode.id} className="psm-mode-row"><span>{mode.name || mode.id}</span>{why || treatment === undefined ? <span className="psm-help">{why}</span> : <Choice label={mode.name || mode.id} value={treatment} options={options} onChange={id => void onChange(mode.id, skill.name, id as Treatment)} />}</div>
        })}</div>
      </div>
      {skill.editable && <label className="psm-list">{text('edit')}<textarea value={draft} onChange={event => setDraft(event.target.value)} /></label>}
      {localError && <p className="psm-error" role="alert">{localError}</p>}
      {skill.editable && <div className="psm-actions">
        <Button type="button" variant="primary" size="sm" onClick={() => void call('write', { skill: skill.name, text: draft, base }).then(() => onReload()).catch(cause => setLocalError(cause instanceof Error && cause.message.includes('改过') ? text('conflict') : cause instanceof Error ? cause.message : String(cause)))}>{text('save')}</Button>
        {localError === text('conflict') && <Button type="button" size="sm" onClick={() => void call('write', { skill: skill.name, text: draft, overwrite: true }).then(() => onReload()).catch(cause => setLocalError(cause instanceof Error ? cause.message : String(cause)))}>{text('overwrite')}</Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => void call('remove', { skill: skill.name }).then(() => onReload())}>{text('delete')}</Button>
      </div>}
    </div>
  }

  function Dialogs({ dialog, seed, modes, skillNames, recent, trash, text, call: request, onClose, onSeed, onChanged }: {
    dialog: Dialog
    seed: string
    modes: Mode[]
    skillNames: string[]
    recent: string[]
    trash: Listing['trash']
    text: (key: keyof typeof zh, vars?: Record<string, string | number>) => string
    call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>
    onClose: () => void
    onSeed: (address: string) => void
    onChanged: (message: string) => Promise<void>
  }) {
    const [name, setName] = React.useState('')
    const [description, setDescription] = React.useState('')
    const [enabled, setEnabled] = React.useState<Record<string, boolean>>({})
    const [folder, setFolder] = React.useState('')
    const [address, setAddress] = React.useState(seed)
    const [items, setItems] = React.useState<Candidate[]>([])
    const [stage, setStage] = React.useState('')
    const [names, setNames] = React.useState<Record<string, string>>({})
    const [picks, setPicks] = React.useState<Record<string, boolean>>({})
    const [projectPath, setProjectPath] = React.useState('')
    const [days, setDays] = React.useState('30')
    const [usageMode, setUsageMode] = React.useState('')
    const [usage, setUsage] = React.useState<{ available: boolean; skills: Record<string, { model: number; user: number; lastAt: number; modes: Record<string, { model: number; user: number; lastAt: number }> }>; scanned: number } | null>(null)
    const [hits, setHits] = React.useState<{ id: string; repo: string; skill: string; installs: number }[]>([])
    const [repos, setRepos] = React.useState<{ repo: string; zh: string; en: string }[]>([])
    const [storeQuery, setStoreQuery] = React.useState('')
    const [localError, setLocalError] = React.useState('')
    React.useEffect(() => { setAddress(seed) }, [seed])
    React.useEffect(() => {
      if (dialog !== 'store') return undefined
      void request<{ repos: { repo: string; zh: string; en: string }[] }>('storeIndex').then(value => setRepos(value.repos)).catch(cause => setLocalError(cause instanceof Error ? cause.message : String(cause)))
      return undefined
    }, [dialog, request])
    React.useEffect(() => {
      if (dialog !== 'usage') return undefined
      void request<{ available: boolean; skills: Record<string, { model: number; user: number; lastAt: number; modes: Record<string, { model: number; user: number; lastAt: number }> }>; scanned: number }>('usage', { days: Number(days) }).then(setUsage).catch(cause => setLocalError(cause instanceof Error ? cause.message : String(cause)))
      return undefined
    }, [dialog, days, request])
    const editableModes = modes.filter(mode => mode.editable && mode.hasSkillTool)
    const takePreview = (value: { id?: string; skills: Candidate[] }) => {
      setStage(value.id ?? '')
      setItems(value.skills)
      setNames(Object.fromEntries(value.skills.flatMap(item => item.name ? [[item.path, item.name]] : [])))
      setPicks(Object.fromEntries(value.skills.map(item => [item.path, item.selected === true && item.problem === undefined])))
    }
    const selected = items.filter(item => picks[item.path] && names[item.path])
    const footer = (confirm: string, run: () => Promise<void>) => <>
      <Button type="button" variant="outline" onClick={onClose}>{text('cancel')}</Button>
      <Button type="button" variant="primary" onClick={() => void run().catch(cause => setLocalError(cause instanceof Error ? cause.message : String(cause)))}>{confirm}</Button>
    </>
    return <>
      <Modal open={dialog === 'create'} title={text('createTitle')} description={text('createHint')} closeLabel={text('close')} onClose={onClose} className="psm-dialog" footer={footer(text('create'), async () => {
        const chosen = editableModes.filter(mode => enabled[mode.id] !== false).map(mode => mode.id)
        const value = await request<{ name: string }>('create', { name, description, modes: chosen, scope: editableModes.map(mode => mode.id) })
        await onChanged(text('created', { name: value.name }))
      })}>
        <div className="psm-list">
          <label>{text('name')}<Input value={name} onChange={event => setName(event.target.value)} /></label>
          <label>{text('description')}<Input value={description} onChange={event => setDescription(event.target.value)} /></label>
          {editableModes.map(mode => <Switch key={mode.id} checked={enabled[mode.id] !== false} label={mode.name || mode.id} onChange={next => setEnabled(current => ({ ...current, [mode.id]: next }))} />)}
          {localError && <p className="psm-error" role="alert">{localError}</p>}
        </div>
      </Modal>
      <Modal open={dialog === 'import'} title={text('importTitle')} closeLabel={text('close')} onClose={onClose} className="psm-dialog" footer={footer(text('importSelected'), async () => {
        if (selected.length === 0) throw new Error(text('nothingSelected'))
        const payload = selected.map(item => ({ path: item.path, name: names[item.path] }))
        const value = await request<{ imported: string[] }>(stage ? 'importGithub' : 'importFolder', stage ? { id: stage, items: payload } : { items: payload })
        await onChanged(text('imported', { count: value.imported.length }))
      })}>
        <div className="psm-list">
          <label>{text('folder')}<Input value={folder} onChange={event => setFolder(event.target.value)} /></label>
          <div className="psm-actions">
            <Button type="button" size="sm" onClick={() => void request<{ items: Candidate[] }>('previewFolder', { path: folder }).then(value => takePreview({ skills: value.items })).catch(cause => setLocalError(cause instanceof Error ? cause.message : String(cause)))}>{text('preview')}</Button>
            <Button type="button" size="sm" onClick={() => document.getElementById('psm-zip')?.click()}>{text('zip')}</Button>
            <input id="psm-zip" hidden type="file" accept=".zip,application/zip" onChange={event => {
              const file = event.target.files?.[0]
              if (file === undefined) return
              void file.arrayBuffer().then(async buffer => {
                const bytes = new Uint8Array(buffer)
                let binary = ''
                for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
                takePreview(await request<{ id: string; skills: Candidate[] }>('previewZip', { data: btoa(binary) }))
              }).catch(cause => setLocalError(cause instanceof Error ? cause.message : String(cause)))
            }} />
          </div>
          <label>{text('github')}<Input value={address} onChange={event => setAddress(event.target.value)} /></label>
          <Button type="button" size="sm" onClick={() => void request<{ id: string; skills: Candidate[] }>('previewGithub', { address }).then(takePreview).catch(cause => setLocalError(cause instanceof Error ? cause.message : String(cause)))}>{text('preview')}</Button>
          {items.map(item => <div key={item.path} className="psm-item">
            <Switch checked={picks[item.path] === true} disabled={names[item.path] === undefined} label={item.name || item.path} onChange={next => setPicks(current => ({ ...current, [item.path]: next }))} />
            <span>{item.description || item.problem}</span>
            {item.problem === 'name-invalid' && <Input aria-label={text('rename')} value={names[item.path] ?? ''} onChange={event => setNames(current => ({ ...current, [item.path]: event.target.value }))} />}
          </div>)}
          {localError && <p className="psm-error" role="alert">{localError}</p>}
        </div>
      </Modal>
      <Modal open={dialog === 'project'} title={text('projectTitle')} closeLabel={text('close')} onClose={onClose} className="psm-dialog" footer={footer(text('projectSave'), async () => { await request('project', { path: projectPath }); await onChanged(text('saved')) })}>
        <div className="psm-list">
          <label>{text('projectPath')}<Input value={projectPath} onChange={event => setProjectPath(event.target.value)} /></label>
          {recent.length > 0 && <div className="psm-help">{text('projectRecent')}</div>}
          {recent.map(path => <Button key={path} type="button" variant="ghost" size="sm" onClick={() => setProjectPath(path)}>{path}</Button>)}
          <Button type="button" variant="outline" size="sm" onClick={() => void request('project', { path: '' }).then(() => onChanged(text('saved')))}>{text('projectClear')}</Button>
          {localError && <p className="psm-error" role="alert">{localError}</p>}
        </div>
      </Modal>
      <Modal open={dialog === 'usage'} title={text('usageTitle')} description={text('usageNote')} closeLabel={text('close')} onClose={onClose} className="psm-dialog">
        <div className="psm-list">
          <Choice label={text('usageTitle')} value={days} options={[7, 30, 90, 365].map(count => ({ id: String(count), label: text('usageDays', { count }) }))} onChange={setDays} />
          <Choice label={text('usageAll')} value={usageMode} options={[{ id: '', label: text('usageAll') }, ...modes.map(mode => ({ id: mode.id, label: mode.name || mode.id }))]} onChange={setUsageMode} />
          {usage && !usage.available && <p>{text('usageUnavailable')}</p>}
          {usage?.available && Object.keys(usage.skills).length === 0 && <p>{text('usageEmpty')}</p>}
          {usage?.available && (usageMode === '' ? Object.keys(usage.skills) : [...new Set([...skillNames, ...Object.keys(usage.skills)])]).sort().map(skill => {
            const count = usage.skills[skill] ?? { model: 0, user: 0, lastAt: 0, modes: {} }
            const shown = usageMode === '' ? count : count.modes[usageMode] ?? { model: 0, user: 0, lastAt: 0 }
            return <div key={skill} className="psm-item"><span>{skill}</span><span className="psm-help">{text('usageCount', { model: shown.model, user: shown.user })}</span>{usageMode !== '' && shown.model + shown.user === 0 && <Button type="button" size="sm" onClick={() => void request('setMode', { preset: usageMode, skill, state: 'off' }).then(() => onChanged(text('saved')))}>{text('usageOff')}</Button>}</div>
          })}
          {localError && <p className="psm-error" role="alert">{localError}</p>}
        </div>
      </Modal>
      <Modal open={dialog === 'store'} title={text('storeTitle')} closeLabel={text('close')} onClose={onClose} className="psm-dialog">
        <div className="psm-list">
          <label>{text('storeQuery')}<Input value={storeQuery} onChange={event => setStoreQuery(event.target.value)} /></label>
          <Button type="button" size="sm" onClick={() => void request<{ skills: { id: string; repo: string; skill: string; installs: number }[] }>('storeSearch', { query: storeQuery }).then(value => setHits(value.skills)).catch(cause => setLocalError(cause instanceof Error ? cause.message : String(cause)))}>{text('storeSearch')}</Button>
          <div className="psm-help">{text('storeRecommended')}</div>
          {repos.map(repo => <div key={repo.repo} className="psm-item"><span>{repo.repo}<div className="psm-help">{repo.zh}</div></span><Button type="button" size="sm" onClick={() => onSeed(`https://github.com/${repo.repo}`)}>{text('storeOpen')}</Button></div>)}
          {hits.map(hit => <div key={hit.id} className="psm-item"><span>{hit.repo}/{hit.skill}<div className="psm-help">{text('storeInstalls', { count: hit.installs })}</div></span><Button type="button" size="sm" onClick={() => onSeed(`https://skills.sh/${hit.repo}/${hit.skill}`)}>{text('storeOpen')}</Button></div>)}
          {localError && <p className="psm-error" role="alert">{localError}</p>}
        </div>
      </Modal>
      <Modal open={dialog === 'trash'} title={text('trashTitle')} closeLabel={text('close')} onClose={onClose} className="psm-dialog">
        <div className="psm-list">
          {trash.length === 0 && <p>{text('trashEmpty')}</p>}
          {trash.map(entry => <div key={entry.id} className="psm-item"><span>{entry.name}<div className="psm-help">{entry.from}</div></span><span className="psm-actions"><Button type="button" size="sm" onClick={() => void request('restore', { id: entry.id }).then(() => onChanged(text('saved')))}>{text('restore')}</Button><Button type="button" size="sm" onClick={() => void request('purge', { id: entry.id }).then(() => onChanged(text('saved')))}>{text('purge')}</Button></span></div>)}
        </div>
      </Modal>
    </>
  }

  function SettingsIcon({ size = 16 }: { size?: number }) {
    return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 2.5h7.5L13 5v8.5H3z" /><path d="M10.5 2.5V5H13M5 8h6M5 10.5h4" /></svg>
  }
  class Guard extends React.Component<{ children: React.ReactNode }, { error?: string }> {
    state: { error?: string } = {}
    static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error.message : String(error) } }
    render() { return this.state.error ? <p role="alert">{this.state.error}</p> : this.props.children }
  }
  function Guarded() { return <Guard><Panel /></Guard> }
  ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); return () => style.remove() })
  ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'plutocrown-skill-manager', order: 42, label: () => translate('title'), locale: NS }, Guarded))
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id: 'plutocrown-skill-manager' }, SettingsIcon))
}
