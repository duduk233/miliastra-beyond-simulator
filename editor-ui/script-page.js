import { ChevronDown, ChevronRight, CodeXml, Download, FileCode2, FilePlus, Folder, Link2, Package, PanelLeft, PanelRight, Save, Trash2, X } from 'lucide'
import { t } from '../studio/i18n.js'
import { createTools, splitPath } from './tools.js'
import { createLuaSource, LUA_SOURCE_CSS } from './lua-source.js'

export const SCRIPT_PAGE_CSS = LUA_SOURCE_CSS + `
.qxsim-script-page{flex:1;display:grid;grid-template-columns:clamp(212px,19.4cqi,292px) minmax(0,1fr) clamp(268px,22.5cqi,340px);min-height:0;position:relative;background:var(--panel)}
.qxsim-script-assets,.qxsim-script-properties{min-height:0;display:flex;flex-direction:column;min-width:0}
.qxsim-script-assets{border-right:1px solid var(--line);background:color-mix(in srgb,var(--panel2) 60%,var(--panel))}
.qxsim-script-properties{border-left:1px solid var(--line);overflow:auto;background:var(--panel)}
.qxsim-script-bar,.qxsim-script-footer{display:flex;align-items:center;gap:8px;padding:6px 16px;min-height:46px;flex:none;min-width:0;border-bottom:1px solid var(--line)}
.qxsim-script-bar .spacer,.qxsim-script-footer .spacer{flex:1}
.qxsim-script-bar small{padding:1px 6px;color:var(--muted);border-radius:4px;background:var(--hover)}
.qxsim-script-page .qxsim-iconbtn{display:grid;place-items:center;border:0;flex:none;background:transparent}
.qxsim-script-page .qxsim-iconbtn:hover{color:var(--accent);background:var(--hover)}
.qxsim-script-page .qxsim-iconbtn.danger:hover{color:var(--danger)}
.qxsim-script-tree{flex:1;overflow:auto;min-height:0;padding:10px 8px}
.qxsim-script-tree button{display:flex;align-items:center;text-align:left;gap:8px;padding:10px;width:100%;border:0;background:transparent;border-radius:6px}
.qxsim-script-tree svg{flex:none}
.qxsim-script-tree button:hover{background:var(--hover)}
.qxsim-script-tree .qxsim-script-asset{padding:10px 10px 10px 31px;gap:10px}
.qxsim-script-tree .qxsim-script-asset[aria-current=true]{background:var(--tint);color:var(--accent)}
.qxsim-script-tree .qxsim-script-asset span{flex:1;min-width:0}
.qxsim-script-tree small{display:block;margin-top:3px;font-size:12px;color:var(--muted)}
.qxsim-script-tree .qxsim-script-asset[aria-current=true] small{color:inherit}
.qxsim-script-tree span,.qxsim-script-tree small,.qxsim-script-bar b,.qxsim-script-bar .qxsim-dir,.qxsim-script-notice{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qxsim-dir{direction:rtl;text-align:left;color:var(--muted);font-size:12px}
.qxsim-script-bar .qxsim-dir{min-width:0;flex:0 1 auto}.qxsim-script-bar b{max-width:65%;flex:0 0 auto;font-size:14px}
.qxsim-script-editor{min-width:0;min-height:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto}
.qxsim-script-footer{min-height:50px;border:0;border-top:1px solid var(--line);font-size:12px;color:var(--muted);white-space:nowrap}
.qxsim-script-footer .qxsim-action{color:var(--text);width:100%;font-size:13px}.qxsim-script-footer .qxsim-dropdown{width:100%}
.qxsim-script-footer .qxsim-popover{bottom:calc(100% + 6px);top:auto;width:100%;z-index:2}
.qxsim-script-editor .qxsim-script-footer .qxsim-action{width:auto}.qxsim-script-editor .qxsim-script-footer .primary{color:white}
.qxsim-script-notice{min-width:0;flex:1;text-align:right}.qxsim-script-properties section{padding:16px;display:grid;gap:16px;min-width:0}
.qxsim-script-properties section+div{border-top:1px solid var(--line)}
.qxsim-script-properties label{display:grid;gap:6px;color:var(--muted);font-size:12px;min-width:0}
.qxsim-script-properties :is(input,select){height:34px;padding:0 8px;min-width:0;width:100%;font-size:13px;border-radius:6px;border:1px solid var(--line);background:var(--input);color:var(--text)}
.qxsim-script-properties input:focus{outline:2px solid var(--blue);outline-offset:1px}
.qxsim-script-properties input:not(:focus){direction:rtl;text-align:left;text-overflow:ellipsis}
.qxsim-script-properties details{overflow-wrap:anywhere;line-height:1.6;min-width:0}
.qxsim-script-properties summary{cursor:pointer;color:var(--accent);font-size:12px}
.qxsim-script-page .qxsim-iconbtn.drawer,.qxsim-script-shade{display:none}
.qxsim-inspector .qxsim-script-list-row{display:flex;gap:4px;margin-bottom:7px}
.qxsim-inspector .qxsim-script-asset{flex:1;min-width:0;padding:10px;overflow-wrap:anywhere;border:1px solid var(--line);border-radius:6px;background:var(--button);text-align:left}
.qxsim-inspector .qxsim-script-asset small{display:block;margin-top:3px;color:var(--muted)}
@container(max-width:1000px){
 .qxsim-script-page{grid-template-columns:200px minmax(0,1fr)}
 .qxsim-script-tree .qxsim-script-asset{padding-inline:13px 7px;gap:5px}.qxsim-script-tree .qxsim-script-asset span{font-size:12px}
 .qxsim-script-page .qxsim-script-properties{display:none;position:absolute;right:0;inset-block:0;width:min(300px,90%);z-index:4}
 .qxsim-script-page[data-drawer=right] .qxsim-script-properties{display:flex}
 .qxsim-script-page[data-drawer=right] .qxsim-script-shade{display:block}
 .qxsim-script-page .qxsim-iconbtn.right{display:grid}
 .qxsim-script-shade{position:absolute;inset:0;z-index:3;background:#17284536;border:0}
 .qxsim-script-bar,.qxsim-script-footer{padding-inline:10px;gap:5px}
}
@container(max-width:680px){
 .qxsim-script-page{grid-template-columns:minmax(0,1fr)}
 .qxsim-script-page .qxsim-script-assets{display:none;position:absolute;left:0;inset-block:0;width:min(270px,90%);z-index:4}
 .qxsim-script-page[data-drawer=left] .qxsim-script-assets{display:flex}
 .qxsim-script-page[data-drawer=left] .qxsim-script-shade{display:block}
 .qxsim-script-page .qxsim-iconbtn.left{display:grid}
 .qxsim-script-bar b{max-width:calc(100% - 155px)}.qxsim-script-bar .qxsim-dir,.qxsim-script-id{display:none}
}
`

export function createScriptPage(React) {
  const e = React.createElement
  const { icon, Dropdown } = createTools(React)
  const LuaSource = createLuaSource(React)
  const tool = (glyph, label, onClick, extra = '') => e('button', { className: `qxsim-iconbtn ${extra}`, title: label, 'aria-label': label, onClick }, icon(glyph))

  function ScriptTree({ scripts, draft, select }) {
    const [folded, setFolded] = React.useState(new Set())
    const folders = new Map()
    for (const script of scripts) {
      const dir = splitPath(script.path).directory.slice(0, -1)
      if (!folders.has(dir)) folders.set(dir, [])
      folders.get(dir).push(script)
    }
    function toggle(dir) {
      const next = new Set(folded)
      if (next.has(dir)) next.delete(dir); else next.add(dir)
      setFolded(next)
    }
    return e('div', { className: 'qxsim-script-tree' }, [...folders].map(([dir, rows]) =>
      e('div', { key: dir },
        e('button', { title: dir, 'aria-expanded': !folded.has(dir), onClick: () => toggle(dir) }, icon(folded.has(dir) ? ChevronRight : ChevronDown, 14), icon(Folder),
          e('span', { className: 'qxsim-dir' }, e('bdi', null, dir || t('根目录')))),
        !folded.has(dir) && rows.map(script => {
          const active = script.id === draft?.id
          const path = active ? draft.path : script.path
          const mounted = active ? draft.controlId : script.controlId
          return e('button', { className: 'qxsim-script-asset', key: script.id, 'aria-current': active, title: path, onClick: () => select(script.id) }, icon(FileCode2),
            e('span', null, splitPath(path).file || t('(未命名脚本)'), active && draft.dirty ? ' *' : '',
              e('small', null, mounted ? (active ? draft.controlName : script.controlName) : t('未挂载'))), mounted ? icon(Link2, 14) : null)
        }))))
  }

  function Properties({ snap, draft, updateDraft, target, close }) {
    const groups = [['server-control-template', '服务器控件模板 / 客户端控件容器内'], ['client-control-template', '客户端控件模板']]
    return e('aside', { className: 'qxsim-script-properties' },
      e('div', { className: 'qxsim-script-bar' }, e('strong', null, t('脚本属性')), e('span', { className: 'spacer' }), tool(X, t('关闭'), close, 'drawer right')),
      draft && e('section', { className: 'qxsim-script-fields' },
        e('label', null, t('脚本路径'), e('input', { type: 'text', value: draft.path, title: draft.path, 'aria-label': t('脚本路径（工作区相对路径）'), placeholder: 'lua/example.lua', onChange: event => updateDraft({ path: event.target.value }) })),
        e('label', { 'data-quick-start-target': 'script-mount' }, t('挂载目标'), e('select', {
          'aria-label': t('挂载目标（客户端控件 / 客户端控件模板）'), value: draft.controlId ? `${draft.controlAsset || 'server-control-template'}|${draft.controlId}` : '',
          onChange: event => {
            const [controlAsset, controlId = ''] = event.target.value.split('|')
            updateDraft({ controlId, controlAsset })
          } }, e('option', { value: '' }, t('未挂载（不生效，仅可被 require）')),
        groups.map(([type, label]) => e('optgroup', { key: type, label: t(label) }, snap.mountTargets.filter(row => row.assetType === type).map(row =>
          e('option', { key: row.id, value: `${type}|${row.id}` }, `${row.name} / ${row.id}`)))))),
        e('details', null, e('summary', null, t('挂载详情')), target ? `${t(target.assetLabel)} / ${target.name} / ${target.id}` : t('当前未挂载，试玩时不会自动运行'),
          e('div', null, t`脚本 ${draft.id}`))))
  }

  return function ScriptPage({ snap, selectScript, draft, updateDraft, saveScript, addScript, removeScript, onExport, notice }) {
    const [drawer, setDrawer] = React.useState('')
    const close = () => setDrawer('')
    const scripts = snap.scripts || []
    const target = draft && snap.mountTargets.find(row => row.assetType === (draft.controlAsset || 'server-control-template') && row.id === draft.controlId)
    const { directory, file } = splitPath(draft?.path || '')
    const lines = React.useMemo(() => draft ? draft.source.split('\n').length : 0, [draft?.source])
    return e('div', { className: 'qxsim-script-page', 'data-drawer': drawer, 'data-quick-start-target': 'scripts', onKeyDown: event => { if (event.key === 'Escape') close() } },
      drawer && e('div', { className: 'qxsim-script-shade', onClick: close }),
      e('aside', { className: 'qxsim-script-assets', 'data-quick-start-target': 'script-list' },
        e('div', { className: 'qxsim-script-bar' }, e('strong', null, t('脚本文件')), e('small', null, scripts.length), e('span', { className: 'spacer' }),
          tool(FilePlus, t('新建脚本'), () => { close(); addScript() }), tool(X, t('关闭'), close, 'drawer left')),
        e(ScriptTree, { scripts, draft: draft && { ...draft, controlName: target?.name }, select: id => { close(); selectScript(id) } }),
        e('div', { className: 'qxsim-script-footer' }, e(Dropdown, { name: 'bundle', label: t('导出脚本包'),
          trigger: e(React.Fragment, null, icon(Package), t('导出脚本包'), icon(ChevronDown)) },
        e('button', { onClick: () => onExport('scripts-gia') }, icon(Download), 'GIA'),
        e('button', { onClick: () => onExport('scripts') }, icon(Download), 'JSON')))),
      e('main', { className: 'qxsim-script-editor' },
        e('div', { className: 'qxsim-script-bar qxsim-script-title', title: draft?.path },
          tool(PanelLeft, t('脚本文件'), () => setDrawer('left'), 'drawer left'),
          directory && e('span', { className: 'qxsim-dir' }, e('bdi', null, directory)),
          e('b', null, draft ? (file || t('(未命名脚本)')) : t('Lua 脚本')), e('span', { className: 'spacer' }),
          draft && tool(Download, t('下载该脚本 .lua'), () => onExport('lua', draft.id)),
          draft && tool(Trash2, t('删除该脚本'), () => removeScript(draft.id), 'danger'),
          tool(PanelRight, t('脚本属性'), () => setDrawer('right'), 'drawer right')),
        draft ? e(LuaSource, { key: draft.id, value: draft.source, onChange: source => updateDraft({ source }) }) :
          e('div', { className: 'qxsim-empty' }, e('button', { className: 'qxsim-action', onClick: addScript }, icon(FilePlus), t('新建脚本'))),
        draft && e('div', { className: 'qxsim-script-footer' }, icon(CodeXml), 'Lua', e('span', null, t`${lines} 行`),
          e('span', { className: 'qxsim-script-id' }, t`脚本 ${draft.id}`), e('span', { className: 'qxsim-script-notice', role: 'status', title: notice }, draft.dirty ? t('有未保存的修改') : notice),
          e('button', { className: `qxsim-action${draft.dirty ? ' primary' : ''}`, disabled: !draft.dirty, onClick: saveScript }, icon(Save), t('保存脚本')))),
      e(Properties, { snap, draft, updateDraft, target, close }))
  }
}
