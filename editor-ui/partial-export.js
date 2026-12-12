import { t } from '../studio/i18n.js'
import { Blocks, ChevronDown, ChevronRight, FileCode2, FileJson, Layers, Package, PackageOpen } from 'lucide'
import { createTools } from './tools.js'

const groups = [['server', '服务端控件模板', Layers], ['client', '客户端控件模板', Blocks], ['scripts', 'Lua 脚本', FileCode2], ['archive', '仅存档 JSON', FileJson]]
const statuses = { added: '新增', modified: '已修改', deleted: '已删除，无法导出' }

export const PARTIAL_EXPORT_CSS = `
.qxsim-modal.qxsim-export-dialog{width:min(1080px,94vw);max-width:94vw;padding:0;overflow:hidden}
.qxsim-export-dialog[open]{display:flex;flex-direction:column;max-height:90vh}
.qxsim-export-dialog header{padding:18px 20px;border-bottom:1px solid var(--line);flex-shrink:0}
.qxsim-export-dialog h2{margin:0 0 6px;display:flex;align-items:center;gap:9px}.qxsim-export-dialog p{margin:4px 0;color:var(--muted);line-height:1.5}
.qxsim-export-dialog h2 svg,.qxsim-export-group svg{color:var(--blue);flex-shrink:0}
.qxsim-export-dialog input[type=checkbox]{width:16px;height:16px;margin:0;accent-color:var(--blue);cursor:pointer;flex-shrink:0}
.qxsim-export-group{display:flex;align-items:center;gap:9px;padding:0 9px;background:var(--panel2);border-radius:6px;position:sticky;top:0;z-index:1}
.qxsim-export-group button{display:flex;align-items:center;gap:7px;text-align:left;min-width:0;flex:1;min-height:38px;padding:0;color:inherit;font:inherit;font-weight:650;background:transparent;border:none;cursor:pointer}
.qxsim-export-group small{margin-left:auto;font-variant-numeric:tabular-nums;color:var(--muted)}
.qxsim-export-category+.qxsim-export-category{margin-top:6px}.qxsim-export-category .qxsim-export-row{margin:3px 0;min-height:48px}
.qxsim-export-dialog .qxsim-export-row.active{background:color-mix(in srgb,var(--blue) 9%,var(--panel));border-color:color-mix(in srgb,var(--blue) 38%,var(--line))}
.qxsim-export-dialog .qxsim-export-row button{cursor:pointer;color:inherit;font:inherit;line-height:1.5}.qxsim-export-dialog .qxsim-export-row small{font-size:11px}
.qxsim-export-dialog .qxsim-export-row button:disabled{color:var(--muted);cursor:default}.qxsim-export-dialog .qxsim-export-row.deleted strong{text-decoration:line-through}
.qxsim-export-preview strong{overflow-wrap:anywhere}.qxsim-export-preview pre{min-width:0;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0;font:12px/1.65 Consolas,monospace;font-family:Consolas,monospace!important;tab-size:2}
.qxsim-export-body.changes{height:min(52vh,490px)}.qxsim-export-empty{display:grid;justify-items:center;text-align:center;gap:8px;padding:44px 18px;color:var(--muted)}
.qxsim-export-body{display:grid;grid-template-columns:minmax(220px,36%) minmax(0,1fr);min-height:0;max-height:52vh;overflow:hidden}
.qxsim-export-list{min-height:0;overflow:auto;border-right:1px solid var(--line);padding:8px}
.qxsim-export-row{display:flex;align-items:center;gap:8px;min-height:42px;padding:5px 8px;border:1px solid transparent;border-radius:5px}
.qxsim-export-row.active{background:var(--hover);border-color:var(--blue)}.qxsim-export-row input{flex:0 0 auto;accent-color:var(--blue)}
.qxsim-export-row button{min-width:0;flex:1;border:0;background:transparent;text-align:left;padding:0}
.qxsim-export-row strong,.qxsim-export-row small{display:block;overflow-wrap:anywhere}.qxsim-export-row small{color:var(--muted);font-size:10px}
.qxsim-export-preview{display:flex;flex-direction:column;min-width:0;min-height:0;padding:12px;overflow:hidden;background:var(--qwb-desk)}
.qxsim-export-canvas{display:flex;align-items:center;justify-content:center;flex:1;height:min(32vh,360px);min-height:40px;width:100%;margin-top:8px}
.qxsim-export-preview .qxsim-stage{max-width:100%;flex-shrink:0}
.qxsim-export-dialog footer{flex-shrink:0;margin:0;padding:12px 20px;display:flex;align-items:center;flex-wrap:wrap;gap:8px;border-top:1px solid var(--line)}
.qxsim-export-dialog .spacer{flex:1}.qxsim-export-options{display:flex;flex-shrink:0;flex-wrap:wrap;gap:12px;padding:10px 20px}
.qxsim-export-error{color:var(--danger);padding:8px 20px;overflow-wrap:anywhere}
.qxsim-export-warnings{padding:0 20px;font-size:11px;max-height:76px;overflow:auto;flex-shrink:0}.qxsim-export-warnings p{margin:4px 0}
@media(max-width:680px){.qxsim-export-dialog header,.qxsim-export-dialog footer{padding:12px}.qxsim-export-body{grid-template-columns:1fr;grid-template-rows:minmax(0,1.2fr) minmax(0,1fr);height:52vh}.qxsim-export-list{border-right:0}.qxsim-export-preview{padding:8px 12px}.qxsim-export-dialog footer{gap:6px}.qxsim-export-dialog footer .qxsim-action{padding-inline:8px}.qxsim-export-dialog footer .spacer{min-width:2px}.qxsim-export-options{padding:8px 12px}}
`

export function createPartialExportDialog(React) {
  const e = React.createElement
  const { icon } = createTools(React)
  function Category({ group: [id, title, glyph], rows, checked, busy, onSelect, renderRow }) {
    const [open, setOpen] = React.useState(true)
    const ids = rows.filter(row => !row.disabled).map(row => row.id)
    const count = ids.filter(key => checked.has(key)).length
    return e('div', { className: 'qxsim-export-category', 'data-category': id },
      e('div', { className: 'qxsim-export-group' },
        e('input', { type: 'checkbox', 'aria-label': t('全选{0}', t(title)), disabled: busy || !ids.length,
          ref: el => { if (el) el.indeterminate = count > 0 && count < ids.length }, checked: !!count && count === ids.length,
          onChange: event => onSelect(ids, event.target.checked) }),
        e('button', { type: 'button', 'aria-expanded': open, 'aria-label': t(title), onClick: () => setOpen(!open) },
          icon(glyph), t(title), e('small', null, ids.length ? `${count}/${ids.length}` : rows.length), icon(open ? ChevronDown : ChevronRight))),
      open && rows.map(renderRow))
  }
  return function PartialExportDialog({ sessionId, api, format, initialId, onExport, onClose, renderPreview }) {
    const changes = format === 'gia-changes'
    const title = t(changes ? '仅已改动项导出' : '部分组合导出')
    const ref = React.useRef(null)
    const [listing, setListing] = React.useState(null)
    const [selected, setSelected] = React.useState([])
    const [focused, setFocused] = React.useState('')
    const [preview, setPreview] = React.useState(null)
    const [includeScripts, setIncludeScripts] = React.useState(true)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const lifetime = React.useRef({ busy, onClose })
    lifetime.current = { busy, onClose }
    React.useEffect(() => {
      let active = true
      const dialog = ref.current
      const previous = document.activeElement
      const cancel = event => { event.preventDefault(); if (!lifetime.current.busy) lifetime.current.onClose() }
      const keydown = event => { if (event.key === 'Escape') { event.stopPropagation(); cancel(event) } }
      dialog.addEventListener('cancel', cancel)
      dialog.addEventListener('keydown', keydown)
      dialog.showModal()
      api(sessionId, 'export-list', { format }).then(value => {
        if (!active) return
        setListing(value)
        if (changes) {
          const ids = value.rows.filter(row => !row.disabled).map(row => row.id)
          setFocused(ids[0] || ''); setSelected(ids); return
        }
        const id = value.rows.some(row => row.id === initialId) ? initialId : value.rows[0]?.id || ''
        setFocused(id)
        setSelected(initialId && id === initialId ? [id] : [])
      }, reason => { if (active) setError(reason.message) })
      return () => {
        active = false
        dialog.removeEventListener('cancel', cancel)
        dialog.removeEventListener('keydown', keydown)
        dialog.close()
        if (previous?.isConnected) previous.focus()
      }
    }, [sessionId, api, initialId, format])
    function request(ids) {
      return { format, expectedRevision: listing.revision, ...(changes ? { changeIds: ids } : { controlIds: ids, includeScripts }) }
    }
    React.useEffect(() => {
      let active = true
      setPreview(null)
      if (!listing || !focused) return
      const timer = setTimeout(() => {
        api(sessionId, 'export-preview', request([focused]))
          .then(value => { if (active) { setPreview(value); setError('') } }, reason => { if (active) setError(reason.message) })
      }, 100)
      return () => { active = false; clearTimeout(timer) }
    }, [listing, focused, includeScripts, sessionId, api])
    const rows = listing?.rows || []
    const checked = new Set(selected)
    const enabled = rows.filter(row => !row.disabled)
    const effective = enabled.filter(row => checked.has(row.id) && (changes || !row.ancestorIds.some(id => checked.has(id))))
    const included = new Set(effective.flatMap(row => [row.id, ...row.ancestorIds]))
    const detached = changes && effective.some(row => row.mount && !included.has(row.mount))
    function selectGroup(ids, enabled) {
      const group = new Set(ids)
      setSelected(previous => enabled ? [...new Set([...previous, ...ids])] : previous.filter(id => !group.has(id)))
    }
    function toggle(row, enabled) {
      setFocused(row.id)
      if (changes) {
        const group = rows.filter(other => enabled ? row.ancestorIds.includes(other.id) : other.ancestorIds.includes(row.id))
        selectGroup([row.id, ...group.map(other => other.id)], enabled)
        return
      }
      setSelected(previous => enabled
        ? [...previous.filter(id => id !== row.id && !rows.find(candidate => candidate.id === id)?.ancestorIds.includes(row.id)), row.id]
        : previous.filter(id => id !== row.id))
    }
    async function submit() {
      setBusy(true); setError('')
      try {
        await onExport(request(effective.map(row => row.id)))
        onClose()
      } catch (reason) { setError(reason.message) }
      finally { setBusy(false) }
    }
    function renderRow(row) {
      const covered = !changes && row.ancestorIds.some(id => checked.has(id))
      const detail = changes ? t(row.empty ? '空脚本，无法导出' : statuses[row.change]) : t('{0} 个控件', row.controlCount)
      const name = row.group === 'archive' ? t(row.name) : row.name
      return e('div', { key: row.id, className: `qxsim-export-row${focused === row.id ? ' active' : ''}${row.change === 'deleted' ? ' deleted' : ''}`, style: { paddingLeft: 8 + (row.depth || 0) * 14 } },
        e('input', { type: 'checkbox', checked: covered || checked.has(row.id), disabled: busy || covered || row.disabled,
          'aria-label': t('导出 {0}', name), onChange: event => toggle(row, event.target.checked) }),
        e('button', { type: 'button', disabled: row.disabled, onClick: () => setFocused(row.id), 'aria-label': t('预览 {0}', name) },
          e('strong', null, name), e('small', null, row.guid ? `${detail} · #${row.guid}` : detail)))
    }
    const empty = changes ? t('本次打开后还没有控件或脚本改动') : t('没有可导出的客户端控件')
    return e('dialog', { ref, className: 'qxsim-modal qxsim-export-dialog', 'aria-label': title },
      e('header', null, e('h2', null, icon(Package, 20), title), e('p', null, changes
        ? t('与本次打开时对比。勾选项和必要的父级将合并为一个 GIA 文件。')
        : t('勾选客户端控件及其子树，组合为一个 GIA 文件。父子同时选中时只导出一次。'))),
      !rows.length ? e('div', { className: 'qxsim-export-empty', role: 'status' }, icon(PackageOpen, 28), listing ? empty : error || t('正在加载…')) :
      e('div', { className: `qxsim-export-body${changes ? ' changes' : ''}` },
        e('div', { className: 'qxsim-export-list', 'aria-label': changes ? title : t('可导出的客户端控件') }, changes ? groups.map(group => {
          const items = rows.filter(row => row.group === group[0])
          return items.length ? e(Category, { key: group[0], group, rows: items, checked, busy, onSelect: selectGroup, renderRow }) : null
        }) : rows.map(renderRow)),
        e('section', { className: 'qxsim-export-preview', 'aria-label': t('导出预览') },
          e('strong', null, rows.find(row => row.id === focused)?.name || t('没有可导出的改动')),
          !changes && e('p', null, t('预览当前项独立导出后的布局，不改变原项目。')),
          preview?.script ? e('pre', null, preview.script.source || t('仅登记脚本路径'), preview.script.truncated && '\n…')
            : preview ? renderPreview(preview.snapshot) : focused && !error && e('p', null, t('正在加载…')))),
      detached && e('div', { className: 'qxsim-export-warnings' }, e('p', null, t('部分脚本的挂载控件未选中，导入后需重新挂载。'))),
      !changes && e('div', { className: 'qxsim-export-options' }, e('label', null,
        e('input', { type: 'checkbox', checked: includeScripts, disabled: busy, onChange: event => setIncludeScripts(event.target.checked) }), ' ', t('包含挂载脚本及未挂载模块'))),
      preview?.warnings?.length ? e('div', { className: 'qxsim-export-warnings' }, preview.warnings.map(line => e('p', { key: line }, t(line)))) : null,
      error && listing ? e('div', { role: 'alert', className: 'qxsim-export-error' }, t(error)) : null,
      e('footer', null,
        e('button', { className: 'qxsim-action', disabled: busy || !enabled.length, onClick: () => setSelected(enabled.filter(row => changes || !row.parentId).map(row => row.id)) }, t('全选')),
        e('button', { className: 'qxsim-action', disabled: busy || !selected.length, onClick: () => setSelected([]) }, t('清除')),
        e('span', null, t('已选 {0} 项', effective.length)), e('span', { className: 'spacer' }),
        e('button', { className: 'qxsim-action', disabled: busy, onClick: onClose }, t('取消')),
        e('button', { className: 'qxsim-action primary', disabled: busy || !effective.length, onClick: () => void submit() }, busy ? t('正在导出…') : t('导出 GIA'))))
  }
}
