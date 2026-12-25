import { t } from '../studio/i18n.js'
import { ChevronRight, RefreshCw } from 'lucide'
import { createTools } from './tools.js'

export const SCRIPT_SYNC_CSS = `
.qxsim-script-sync{flex:0 0 auto;min-width:0;width:100%;border-bottom:1px solid var(--line);background:var(--panel);color:var(--text)}
.qxsim-script-sync>summary{display:flex;align-items:center;gap:9px;min-width:0;padding:10px 16px;list-style:none;cursor:pointer;user-select:none}
.qxsim-script-sync>summary::-webkit-details-marker{display:none}
.qxsim-script-sync>summary:hover{background:var(--hover)}
.qxsim-script-sync>summary:focus-visible{outline:2px solid var(--action-focus);outline-offset:-2px}
.qxsim-sync-summary-icon{display:grid;place-items:center;flex:none;color:var(--accent)}
.qxsim-sync-summary-title{flex:none;font-size:13px;font-weight:650;white-space:nowrap}
.qxsim-sync-summary-path{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font:10px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}
.qxsim-sync-summary-hint{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:11px}
.qxsim-sync-summary-toggle{flex:none;font-size:11px}
.qxsim-sync-chevron{display:grid;place-items:center;flex:none;color:var(--muted);transition:transform .15s}
.qxsim-script-sync[open] .qxsim-sync-chevron{transform:rotate(90deg)}
.qxsim-sync-state-badge{flex:0 0 auto;padding:3px 9px;border:1px solid color-mix(in srgb,var(--blue) 45%,var(--line));border-radius:999px;background:color-mix(in srgb,var(--blue) 10%,var(--panel));color:var(--blue-text);font-size:10px;font-weight:650}
.qxsim-script-sync[data-bound=false] .qxsim-sync-state-badge{border-color:var(--line);background:var(--panel2);color:var(--muted)}
.qxsim-script-sync[data-dirty=true] .qxsim-sync-state-badge{border-color:#dea943;background:color-mix(in srgb,#dea943 10%,var(--panel));color:var(--warn-text)}
.qxsim-script-sync[open]>summary{border-bottom:1px solid var(--lineSoft)}
.qxsim-sync-content{display:flex;flex-direction:column;min-width:0;max-height:min(56vh,560px);overflow:auto;overscroll-behavior:contain;scroll-padding-block:8px 72px;padding:12px 16px 14px;scrollbar-color:color-mix(in srgb,var(--muted) 55%,transparent) transparent}
.qxsim-sync-feedback{margin:8px 0}.qxsim-sync-feedback p{margin:0}
.qxsim-sync-root{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:8px}.qxsim-sync-root .qxsim-sync-actions{margin:21px 0 0}
.qxsim-sync-body{display:flex;flex-direction:column;gap:14px;min-width:0}
.qxsim-sync-settings{min-width:0;padding:0}
.qxsim-sync-group{min-width:0}
.qxsim-sync-group h3{margin:0;font-size:13px;font-weight:650}
.qxsim-sync-group-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:9px}
.qxsim-sync-label{display:flex;align-items:center;gap:6px;color:var(--muted);font-size:11px;font-weight:550}
.qxsim-sync-required{padding:0 4px;border:1px solid color-mix(in srgb,var(--danger) 45%,var(--line));border-radius:3px;color:var(--danger);font-size:9px;font-style:normal;line-height:15px}
.qxsim-script-sync .qxsim-field{display:flex;flex-direction:column;gap:5px;min-width:0;margin-bottom:11px}
.qxsim-script-sync .qxsim-field:last-child{margin-bottom:0}
.qxsim-script-sync .qxsim-field input[type=text],.qxsim-script-sync .qxsim-field select{width:100%;min-width:0;height:33px;border:1px solid var(--line);border-radius:5px;outline:0;background:var(--input);color:var(--text);padding:0 8px}
.qxsim-script-sync .qxsim-field input[type=text]:focus,.qxsim-script-sync .qxsim-field select:focus{border-color:var(--blue);box-shadow:0 0 0 2px #4075e52e}
.qxsim-script-sync .qxsim-field small{color:var(--muted);font-size:10px;line-height:1.55}
.qxsim-sync-example{margin:-2px 0 11px;padding:7px 8px;border:1px solid var(--lineSoft);border-radius:5px;background:color-mix(in srgb,var(--input) 70%,transparent);color:var(--muted);font-size:10px;line-height:1.55;overflow-wrap:anywhere}
.qxsim-sync-example code{color:var(--text);font:10px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}
.qxsim-sync-identity{margin:8px 0 0;color:var(--muted);font-size:10px;line-height:1.55;overflow-wrap:anywhere}
.qxsim-sync-candidates{margin-top:9px}
.qxsim-sync-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.qxsim-sync-discover{margin:-1px 0 11px}
.qxsim-sync-settings-actions{margin-top:14px;padding-top:12px;border-top:1px solid var(--lineSoft)}
.qxsim-script-sync .qxsim-action{min-height:34px;height:auto;max-width:100%;padding:6px 12px;white-space:normal;line-height:1.45;text-align:center}
.qxsim-sync-review{display:flex;flex-direction:column;min-width:0;padding-top:14px;border-top:1px solid var(--line)}
.qxsim-sync-review-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:12px}
.qxsim-sync-review-head h3{margin:0;font-size:14px;font-weight:650}
.qxsim-sync-step{flex:0 0 auto;padding:2px 8px;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--muted);font-size:10px}
.qxsim-sync-update{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.qxsim-sync-update .qxsim-action{min-height:38px;padding:7px 15px;font-size:12px}
.qxsim-sync-help{margin:8px 0 0;color:var(--muted);font-size:11px;line-height:1.55}
.qxsim-sync-message{padding:9px 11px;border:1px solid var(--line);border-radius:6px;background:var(--panel2);color:var(--text);font-size:11px;line-height:1.6;overflow-wrap:anywhere}
.qxsim-sync-message.success{border-left:3px solid #288b7a;background:color-mix(in srgb,#288b7a 7%,var(--panel2))}
.qxsim-sync-message.error{border-left:3px solid var(--danger);background:color-mix(in srgb,var(--danger) 7%,var(--panel2))}
.qxsim-sync-message strong{display:block;margin-bottom:2px}
.qxsim-sync-plan{margin-top:14px;min-width:0}
.qxsim-sync-destination{display:flex;align-items:flex-start;gap:6px;margin:0;padding:8px 9px;border:1px solid var(--lineSoft);border-radius:6px;background:var(--panel2);color:var(--muted);font-size:10px;line-height:1.55;overflow-wrap:anywhere}
.qxsim-sync-destination code{min-width:0;color:var(--text);font:10px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}
.qxsim-sync-list{display:flex;flex-direction:column;gap:8px;margin-top:9px}
.qxsim-sync-row{min-width:0;padding:10px 11px;border:1px solid var(--line);border-radius:7px;background:var(--panel2)}
.qxsim-sync-row.selected{border-color:color-mix(in srgb,var(--blue) 42%,var(--line));box-shadow:inset 2px 0 0 var(--blue)}
.qxsim-sync-row-main{display:flex;align-items:flex-start;gap:8px;min-width:0;cursor:pointer}
.qxsim-sync-row-main input{margin:2px 0 0;flex:0 0 auto}
.qxsim-sync-row-title{display:flex;align-items:flex-start;flex-wrap:wrap;gap:5px 8px;min-width:0}
.qxsim-sync-row-title code{min-width:0;color:var(--text);font:11px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}
.qxsim-sync-tag{flex:0 0 auto;padding:1px 6px;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--muted);font-size:9px;line-height:16px}
.qxsim-sync-tag.new{border-color:color-mix(in srgb,var(--blue) 45%,var(--line));background:color-mix(in srgb,var(--blue) 10%,var(--panel));color:var(--blue-text)}
.qxsim-sync-tag.overwrite{border-color:#c99a35;background:color-mix(in srgb,#dea943 10%,var(--panel));color:var(--warn-text)}
.qxsim-sync-tag.same{color:var(--muted)}
.qxsim-sync-tag.error{border-color:color-mix(in srgb,var(--danger) 45%,var(--line));background:color-mix(in srgb,var(--danger) 8%,var(--panel));color:var(--danger)}
.qxsim-sync-row-meta{display:grid;gap:3px;margin-top:6px;color:var(--muted);font-size:10px;line-height:1.55;overflow-wrap:anywhere}
.qxsim-sync-row-meta code{color:var(--text);font:10px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}
.qxsim-sync-row .qxsim-note{margin-top:8px;border-radius:5px;font-size:10px;line-height:1.6}
.qxsim-sync-row .qxsim-note .qxsim-action{margin-top:7px}
.qxsim-sync-diff{margin-top:8px;padding-top:8px;border-top:1px solid var(--lineSoft)}
.qxsim-sync-diff summary{cursor:pointer;color:var(--blue-text);font-size:10px;line-height:1.5}
.qxsim-sync-diff-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;min-width:0;margin-top:8px}
.qxsim-sync-diff-grid>div{min-width:0}
.qxsim-sync-diff-grid strong{display:block;margin-bottom:4px;color:var(--muted);font-size:10px;font-weight:550}
.qxsim-script-sync pre{max-height:240px;margin:0;padding:8px;border:1px solid var(--lineSoft);border-radius:5px;background:var(--input);color:var(--text);font:10px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow:auto;overflow-wrap:anywhere;word-break:break-all}
.qxsim-sync-note{margin:10px 0 0;color:var(--muted);font-size:10px;line-height:1.6}
.qxsim-sync-confirm{position:sticky;bottom:-1px;z-index:2;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 14px;margin:14px -16px -14px;padding:10px 16px;border-top:1px solid var(--line);background:var(--panel);box-shadow:0 -4px 14px var(--shadow)}
.qxsim-sync-confirm-info{display:grid;gap:2px;min-width:0;flex:1 1 180px;font-size:11px;line-height:1.5}
.qxsim-sync-confirm-info strong{font-size:12px;font-weight:650}
.qxsim-sync-confirm-info span{color:var(--muted);font-size:10px;overflow-wrap:anywhere}
.qxsim-sync-confirm .qxsim-sync-actions{justify-content:flex-end;margin-left:auto}
.qxsim-sync-result{margin-top:14px}
.qxsim-sync-result ul{margin:7px 0 0;padding-left:18px;font-size:10px;line-height:1.65;overflow-wrap:anywhere}
@container(max-width:760px){
.qxsim-sync-summary-toggle{display:none}
}
@container(max-width:680px){
.qxsim-sync-content{max-height:min(60vh,600px);padding:12px 14px 12px}
.qxsim-sync-confirm{margin:12px -14px -12px;padding:10px 14px}
.qxsim-sync-settings-actions{padding-top:10px}
.qxsim-sync-review{padding-top:12px}}
@container(max-width:560px){
.qxsim-script-sync>summary{flex-wrap:wrap;gap:6px 8px;padding:9px 12px}
.qxsim-sync-summary-title{order:1}
.qxsim-sync-state-badge{order:2}
.qxsim-sync-summary-path,.qxsim-sync-summary-hint{flex-basis:100%;order:9;font-size:10px}
.qxsim-sync-chevron{margin-left:auto;order:3}
.qxsim-sync-content{max-height:min(64vh,600px);padding:12px 12px 12px}
.qxsim-sync-confirm{margin-inline:-12px}
.qxsim-sync-confirm{margin-bottom:-12px;padding:10px 12px}
.qxsim-sync-diff-grid{grid-template-columns:minmax(0,1fr)}
.qxsim-sync-confirm-info{width:100%;flex-basis:100%}.qxsim-sync-confirm-info span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;direction:rtl;text-align:left}
.qxsim-sync-confirm .qxsim-sync-actions{width:100%;margin-left:0}
.qxsim-sync-confirm .qxsim-action{flex:1 1 auto;padding-inline:8px}
.qxsim-sync-update .qxsim-action{flex:1 1 100%}
}
@media(prefers-reduced-motion:reduce){
.qxsim-sync-chevron{transition:none}
}
`

export function createScriptSyncPanel(React) {
  const e = React.createElement
  const { icon } = createTools(React)
  return function ScriptSyncPanel({ snap, defaultPath, request, patch, prepare, refresh, onStatus, onDraft, forceOpen = false }) {
    const empty = { version: 1, workspaceDir: '', clientImportRoot: '', clientSubdir: '' }
    const fallbackPath = defaultPath || snap.storage?.path || ''
    const [config, setConfig] = React.useState(snap.scriptSync || empty)
    const [archivePath, setArchivePath] = React.useState(fallbackPath)
    const [candidates, setCandidates] = React.useState([])
    const [plan, setPlan] = React.useState(null)
    const [selected, setSelected] = React.useState([])
    const [result, setResult] = React.useState(null)
    const [notice, setNotice] = React.useState('')
    const [error, setError] = React.useState('')
    const [busyAction, setBusyAction] = React.useState('')
    const [open, setOpen] = React.useState(false)
    const busyRef = React.useRef(false)
    const reviewRef = React.useRef(null), messageRef = React.useRef(null)
    React.useLayoutEffect(() => {
      if (busyAction) return
      if (error || notice) messageRef.current?.scrollIntoView({ block: 'nearest' })
      else if (plan || result) reviewRef.current?.scrollIntoView({ block: 'start' })
    }, [busyAction, error, notice, plan, result])
    const busy = Boolean(busyAction)
    const fieldId = React.useId()
    React.useEffect(() => { setConfig(snap.scriptSync || empty); setPlan(null) }, [JSON.stringify(snap.scriptSync), snap.storage?.path])
    React.useEffect(() => { setPlan(null) }, [snap.version, snap.asset?.type])
    React.useEffect(() => { setArchivePath(fallbackPath) }, [fallbackPath])
    // 引导定位到 sync-* 目标时保持展开，离开步骤后仍保留用户展开的内容。
    React.useEffect(() => { if (forceOpen) setOpen(true) }, [forceOpen])
    const run = async (task, action) => {
      if (busyRef.current) return
      busyRef.current = true; setBusyAction(action); setError(''); setNotice('')
      try { await task() } catch (reason) { setError(reason.message || String(reason)) }
      finally { busyRef.current = false; setBusyAction('') }
    }
    const sync = (action, args = {}) => request('script-sync', { action, args })
    async function preview() {
      setPlan(null); setResult(null)
      const current = await prepare()
      await request('save', { path: archivePath, expectedRevision: current.version })
      await refresh()
      const next = await sync('preview')
      setPlan(next)
      setSelected(next.rows.filter(row => !row.error && row.status !== '未变化').map(row => row.id))
    }
    const configDirty = JSON.stringify(config) !== JSON.stringify(snap.scriptSync || empty)
    React.useLayoutEffect(() => {
      onDraft(configDirty || archivePath !== fallbackPath)
      return () => onDraft(false)
    }, [onDraft, configDirty, archivePath, fallbackPath])
    const bound = Boolean(snap.scriptSync)
    const unchanged = plan?.rows.length > 0 && plan.rows.every(row => row.status === '未变化')
    const syncStatus = busy || error || configDirty || !bound || archivePath !== snap.storage?.path ? ''
      : result?.completed ? 'copied' : !plan ? 'saved' : unchanged ? 'same' : 'ready'
    React.useEffect(() => { onStatus(syncStatus) }, [onStatus, syncStatus])
    React.useEffect(() => { setResult(null) }, [config, archivePath, snap.version])
    const field = (key, label, placeholder, help, required = false) => e('label', { className: 'qxsim-field', key, 'data-quick-start-target': key === 'clientImportRoot' ? undefined : `sync-${key}` },
      e('span', { className: 'qxsim-sync-label' }, label, required ? e('em', { className: 'qxsim-sync-required' }, t('必填')) : null),
      e('input', { type: 'text', value: config[key], placeholder, 'aria-label': label, 'aria-describedby': help ? `${fieldId}-${key}` : undefined, required, disabled: busy, onChange: event => { setConfig({ ...config, [key]: event.target.value }); setPlan(null); setNotice('') } }),
      help ? e('small', { id: `${fieldId}-${key}` }, help) : null)
    const identity = config.clientImportRoot.replaceAll('\\', '/').match(/BeyondLocal\/([^/]+)\/Beyond_Local_Save_Level\/([^/]+)/)
    const relativeFolder = value => value.trim().replaceAll('\\', '/').replace(/^\.$/, '')
    const prefix = relativeFolder(config.workspaceDir) ? `${relativeFolder(config.workspaceDir)}/` : ''
    const exampleScript = snap.scripts?.find(row => row.path.replaceAll('\\', '/').startsWith(prefix) && row.path.toLowerCase().endsWith('.lua'))?.path.replaceAll('\\', '/') || `${prefix}main.lua`
    const exampleTarget = [config.clientImportRoot.trim().replaceAll('\\', '/').replace(/\/+$/, '') || t('【千星沙箱脚本文件夹】'), relativeFolder(config.clientSubdir), exampleScript.slice(prefix.length)].filter(Boolean).join('/')
    const statusLabel = { 新增: t('新增文件'), 覆盖: t('更新已有文件'), 未变化: t('内容相同，无需更新'), 错误: t('无法复制') }
    const statusClass = { 新增: 'new', 覆盖: 'overwrite', 未变化: 'same', 错误: 'error' }
    const sourceLabel = { 存档源码: t('存档里编辑的代码'), 工作区文件: t('项目中的 .lua 文件') }
    const previewHelp = !snap.scriptSync ? t('请先填写千星沙箱脚本文件夹，并点击「保存设置」。') : configDirty ? t('脚本位置已改动，请先点击「保存设置」。') : !(archivePath || '').trim() ? t('请先填写模拟器存档文件名。') : ''
    const saveSettingsDisabled = !config.clientImportRoot.trim() || !(archivePath || '').trim()
    const button = (text, task, disabled = false, target, options = {}) => {
      const action = options.id || target || text
      return e('button', { type: 'button', className: `qxsim-action${options.primary ? ' primary' : ''}`, 'data-quick-start-target': target,
        disabled: busy || disabled, 'aria-busy': busyAction === action || undefined, 'aria-describedby': options.describedBy,
        onClick: () => void run(task, action) }, text)
    }
    const feedback = busy ? e('p', { className: 'qxsim-sync-message', role: 'status', 'aria-busy': true }, t('正在处理，请稍候…'))
      : error ? e('p', { className: 'qxsim-sync-message error', role: 'alert' }, t(error))
        : notice ? e('p', { className: 'qxsim-sync-message success', role: 'status' }, notice) : null
    const stateLabel = !bound ? t('未绑定') : configDirty ? t('设置未保存') : t('已绑定')
    const pendingGuidHelp = plan && plan.pendingGuidChanges ? `${fieldId}-pending-guid` : undefined
    const replaceCount = plan ? plan.rows.filter(row => selected.includes(row.id) && row.status === '覆盖').length : 0
    const expanded = forceOpen || open
    const planRow = row => {
      const checked = selected.includes(row.id)
      return e('div', { key: row.id, className: `qxsim-sync-row${checked ? ' selected' : ''}` },
        e('label', { className: 'qxsim-sync-row-main' },
          e('input', { type: 'checkbox', 'aria-label': row.path, disabled: busy || Boolean(row.error) || row.status === '未变化', checked, onChange: event => setSelected(event.target.checked ? [...selected, row.id] : selected.filter(id => id !== row.id)) }),
          e('span', { className: 'qxsim-sync-row-title' }, e('code', null, row.path), e('span', { className: `qxsim-sync-tag ${statusClass[row.status] || ''}` }, statusLabel[row.status] || row.status))),
        e('div', { className: 'qxsim-sync-row-meta' },
          e('span', null, t`复制的代码来自：${sourceLabel[row.sourceKind] || row.sourceKind}`),
          e('span', null, row.error ? t`无法复制：${row.error}` : e(React.Fragment, null, t('复制到：'), e('code', null, row.target)))),
        row.sourceMismatch ? e('div', { className: 'qxsim-note' }, t('这个脚本在存档里和项目文件里的代码不同。本次会复制存档里的代码；如果要使用项目文件，请点击「改用项目文件里的代码」，然后重新查看更新。'),
          e('details', null, e('summary', null, t('查看项目文件里的代码')), e('pre', null, row.diskSource)),
          button(t('改用项目文件里的代码'), async () => { await prepare(); await patch({ op: 'updateScript', id: row.id, source: row.diskSource }); setPlan(null) })) : null,
        !row.error && row.status !== '未变化' ? e('details', { className: 'qxsim-sync-diff' },
          e('summary', null, t('对比更新前后的代码')),
          e('div', { className: 'qxsim-sync-diff-grid' },
            e('div', null, e('strong', null, t('游戏里现在的代码')), e('pre', null, row.status === '新增' ? t('（游戏里还没有这个文件）') : row.beforeSource)),
            e('div', null, e('strong', null, t('本次要复制的代码')), e('pre', null, row.source)))) : null)
    }
    return e('details', { className: 'qxsim-script-sync', 'data-quick-start-target': 'sync-panel', 'aria-label': t('实机脚本同步'),
      'data-bound': bound, 'data-dirty': configDirty, open: expanded,
      onToggle: event => { if (!forceOpen) setOpen(event.currentTarget.open) } },
      e('summary', { onClick: event => { if (forceOpen || busy) event.preventDefault() } },
        e('span', { className: 'qxsim-sync-summary-icon' }, icon(RefreshCw, 15)),
        e('strong', { className: 'qxsim-sync-summary-title' }, t('实机脚本同步')),
        e('span', { className: 'qxsim-sync-state-badge' }, stateLabel),
        bound && config.clientImportRoot.trim()
          ? e('code', { className: 'qxsim-sync-summary-path', title: config.clientImportRoot }, config.clientImportRoot)
          : e('small', { className: 'qxsim-sync-summary-hint' }, t('把存档里的 Lua 脚本复制到千星沙箱')),
        e('span', { className: 'qxsim-sync-summary-hint qxsim-sync-summary-toggle' }, expanded ? t('收起') : t('展开')),
        e('span', { className: 'qxsim-sync-chevron' }, icon(ChevronRight, 14))),
      e('div', { className: 'qxsim-sync-content' },
        e('div', { className: 'qxsim-sync-body' },
          e('aside', { className: 'qxsim-sync-settings', 'aria-label': t('脚本位置') },
            e('section', { className: 'qxsim-sync-group' },
              e('div', { className: 'qxsim-sync-group-head' }, e('h3', null, t('脚本位置'))),
              e('div', { 'data-quick-start-target': 'sync-paths' },
                field('workspaceDir', t('项目脚本文件夹'), t('例如 workspace/my-game；也可以留空'), ''),
                e('div', { 'data-quick-start-target': 'sync-clientImportRoot' },
                  e('div', { className: 'qxsim-sync-root' },
                    field('clientImportRoot', t('千星沙箱脚本文件夹'), t('粘贴以 default_import_file 结尾的完整路径'), t('运行模拟器这台电脑上的完整路径，结尾应为 default_import_file。'), true),
                    e('div', { className: 'qxsim-sync-actions' },
                      button(t('发现本机目录'), async () => {
                        const found = await sync('discover')
                        setCandidates(found.candidates)
                        if (found.unreadableEntries) setError(t`找到 ${found.candidates.length} 个游戏脚本文件夹，另有 ${found.unreadableEntries} 个目录无法读取：${found.readErrors.join('; ')}。可手动填写导入路径。`)
                        else if (!found.candidates.length) setError(t('没有找到游戏脚本文件夹。可以手动粘贴 default_import_file 文件夹的完整路径；如果还没导入脚本，请先在千星沙箱完成导入。'))
                        else setNotice(t`找到 ${found.candidates.length} 个游戏脚本文件夹，请选择要更新的账号和关卡。`)
                      }))),
                  candidates.length ? e('label', { className: 'qxsim-field qxsim-sync-candidates' },
                    e('span', { className: 'qxsim-sync-label' }, t('选择要更新的账号和关卡')),
                    e('select', { value: '', disabled: busy, onChange: event => { setConfig({ ...config, clientImportRoot: event.target.value }); setPlan(null); setNotice('') } },
                      e('option', { value: '' }, t('请选择游戏账号和关卡文件夹…')),
                      candidates.map(row => e('option', { key: row.path, value: row.path }, t`账号 ${row.uid}，关卡目录 ${row.editorId}，${row.path}`)))) : null),
                field('clientSubdir', t('游戏里的项目子文件夹'), t('例如 workspace/my-game；也可以留空'), '')),
              e('p', { className: 'qxsim-sync-example', 'aria-label': t('复制路径示例') },
                t('复制示例：'), e('code', { title: exampleScript }, exampleScript), ' → ', e('code', { title: exampleTarget }, exampleTarget)),
              identity ? e('p', { className: 'qxsim-sync-identity' }, t('游戏账号 UID：{0}，关卡目录编号：{1}', identity[1], identity[2])) : null,
              e('label', { className: 'qxsim-field', 'data-quick-start-target': 'sync-archive' },
                e('span', { className: 'qxsim-sync-label' }, t('模拟器存档文件'), e('em', { className: 'qxsim-sync-required' }, t('必填'))),
                e('input', { type: 'text', value: archivePath, required: true, placeholder: t('例如 my-game.save.json'), 'aria-label': t('模拟器存档文件'), 'aria-describedby': `${fieldId}-archive`, disabled: busy, onChange: event => { setArchivePath(event.target.value); setPlan(null); setNotice('') } }),
                e('small', { id: `${fieldId}-archive` }, t('工作区里的存档文件名或路径，保存设置时会一起保存项目。')))),
            e('div', { className: 'qxsim-sync-actions qxsim-sync-settings-actions', 'data-quick-start-target': 'sync-settings' },
              button(t('保存设置'), async () => { await prepare(); const current = await patch({ op: 'setScriptSync', config }); await request('save', { path: archivePath, expectedRevision: current.version }); await refresh(); setPlan(null); setResult(null); setNotice(t('脚本位置已保存。下一步点击「保存存档并查看更新」。')) }, saveSettingsDisabled, undefined, { id: 'save-settings', primary: !snap.scriptSync || configDirty || busyAction === 'save-settings' }),
              button(t('清除设置'), async () => { await prepare(); const current = await patch({ op: 'setScriptSync', config: null }); await request('save', { path: archivePath, expectedRevision: current.version }); await refresh(); setPlan(null); setResult(null); setNotice(t('已清除脚本位置设置。游戏里的脚本文件仍然保留。')) }, !snap.scriptSync || !(archivePath || '').trim()))),
          feedback ? e('div', { className: 'qxsim-sync-feedback', ref: messageRef }, feedback) : null,
          e('section', { ref: reviewRef, className: 'qxsim-sync-review', 'aria-label': t('查看更新') },
            e('div', { className: 'qxsim-sync-review-head' },
              e('h3', null, t('查看更新')),
              plan && !unchanged ? e('span', { className: 'qxsim-sync-step' }, t('待确认')) : null),
            e('div', { className: 'qxsim-sync-update' },
              button(t('保存存档并查看更新'), preview, Boolean(previewHelp), 'sync-actions', { primary: !plan, describedBy: previewHelp ? `${fieldId}-preview-help` : undefined })),
            previewHelp ? e('p', { id: `${fieldId}-preview-help`, className: 'qxsim-sync-help' }, previewHelp) : null,
            result ? e('div', { className: `qxsim-sync-message qxsim-sync-result ${result.completed ? 'success' : 'error'}`, role: 'status', 'data-quick-start-target': 'sync-result' },
              e('strong', null, result.completed ? t('脚本已复制到千星沙箱') : t('有些脚本未复制成功')),
              e('p', null, result.completed ? t('下一步：回到千星沙箱，保存关卡并重新试玩，让游戏加载更新后的脚本。') : t('请按下方提示处理失败的文件，再重新查看更新并复制。')),
              e('p', { style: { overflowWrap: 'anywhere' } }, result.backupCount === 0
                ? t('复制时间：{0}', new Date(result.at).toLocaleString())
                : t('复制时间：{0}。旧文件备份保存在：{1}', new Date(result.at).toLocaleString(), result.backupRoot)),
              e('ul', null, result.results.map(row => e('li', { key: row.id }, `${row.target}：${row.status === '成功' ? t('已复制') : t('未复制')}${row.error ? `，${row.error}` : ''}`)))) : null,
            plan && e('section', { className: 'qxsim-sync-plan', 'aria-label': t('脚本同步确认') },
              e('p', { className: 'qxsim-sync-destination' }, e('strong', null, t('目标目录')), e('code', { title: plan.root }, plan.root)),
              !plan.rows.length ? e('p', { className: 'qxsim-sync-note' }, t('这个存档还没有脚本。请先在「Lua 脚本」中添加。')) : unchanged ? e('p', { className: 'qxsim-sync-message success qxsim-sync-note', role: 'status', 'data-quick-start-target': 'sync-result' }, t('所有脚本都与游戏文件夹里的内容相同，无需复制。')) : null,
              plan.pendingGuidChanges ? e('p', { id: `${fieldId}-pending-guid`, className: 'qxsim-note', role: 'alert' }, t`有 ${plan.pendingGuidChanges} 条控件索引变更尚未确认。请先在「UI 编辑」页处理并确认这些变更，再复制脚本。`) : null,
              e('div', { className: 'qxsim-sync-list' }, plan.rows.map(planRow)),
              plan.rows.some(row => row.status === '新增') ? e('p', { className: 'qxsim-sync-note' }, t('新增脚本复制后，还需要在千星沙箱里关联对应的脚本文件；需要直接运行的脚本还要挂到控件上。')) : null,
              selected.length ? e('p', { className: 'qxsim-sync-note' }, t('已选 {0} 个脚本，其中 {1} 个会替换游戏里的旧文件。替换前会自动备份旧文件，游戏里的其他文件会保留。', selected.length, replaceCount)) : null),
            plan && !unchanged ? e('div', { className: 'qxsim-sync-confirm', 'data-quick-start-target': 'sync-confirm' },
              e('div', { className: 'qxsim-sync-confirm-info' },
                e('strong', null, selected.length ? t`已选 ${selected.length} 个脚本` : t('尚未选择脚本')),
                e('span', null, plan.pendingGuidChanges ? t('控件索引变更未确认，暂时不能复制。') : t`将写入：${plan.root}`)),
              e('div', { className: 'qxsim-sync-actions' },
                button(t('暂不复制'), async () => setPlan(null)),
                button(t`确认复制 ${selected.length} 个脚本`, async () => {
                  const pending = plan
                  setPlan(null)
                  await prepare()
                  setResult(await request('script-sync-apply', { planId: pending.id, scriptIds: selected, confirmed: true }))
                }, !selected.length || Boolean(plan.pendingGuidChanges), undefined, { primary: true, describedBy: pendingGuidHelp }))) : null))))
  }
}
