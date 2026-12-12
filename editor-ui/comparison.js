import { Columns2, Rows2, SquareSplitHorizontal, Pin, Undo2, X, ChevronsLeftRight } from 'lucide'
import { hitTest, projectTree } from '../studio/ui/projection.js'
import { resolveKeyHint } from '../studio/key-hints.js'
import { invertMatrix } from '../studio/ui/layout.js'
import { t } from '../studio/i18n.js'
import { createTools } from './tools.js'

export const COMPARISON_CSS = `
.qxsim-board{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}
.qxsim-board .qxsim-workspace{padding-bottom:56px;justify-content:safe center;align-items:safe center}
.qxsim-compare-bar{position:absolute;bottom:10px;left:50%;transform:translateX(-50%);display:flex;gap:2px;max-width:calc(100% - 10px);padding:4px;border:1px solid var(--line);border-radius:8px;box-shadow:0 3px 12px #10234212;background:var(--panel);z-index:3}
.qxsim-compare-bar button,.qxsim-restore-fields button{white-space:nowrap;font-size:12px;display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:0 8px;min-width:27px;height:29px;border:0;background:transparent;border-radius:5px}
.qxsim-compare-bar button:only-child{color:var(--accent)}
.qxsim-compare-bar button:not(:disabled):hover,.qxsim-restore-fields button:hover{background:var(--hover)}
.qxsim-compare-bar button[aria-pressed=true],.qxsim-restore-fields button{background:var(--tint);color:var(--accent)}
.qxsim-restore-fields{display:flex;gap:5px;flex-wrap:wrap;margin-top:5px}
.qxsim-restore-fields button{height:26px;font-size:11px}
.qxsim-duo{position:relative;display:flex;gap:14px;flex:none;align-items:center}
.qxsim-duo[data-layout=stack]{flex-direction:column;gap:34px}
.qxsim-duo .qxsim-stage-shell{flex:none;max-width:none}
.qxsim-duo[data-layout=split] .qxsim-stage-shell:first-child{position:absolute;inset:0;z-index:2;clip-path:inset(-26px calc(100% - var(--split)) 0 0);filter:none}
.qxsim-duo[data-layout=split] .qxsim-stage-shell:nth-child(2){clip-path:inset(-26px 0 0 var(--split))}
.qxsim-duo[data-layout=split]{box-shadow:var(--qwb-shadow)}
.qxsim-ab-tag{position:absolute;bottom:calc(100% + 5px);left:0;color:white;background:#14243bdf;font-size:11px;line-height:18px;padding:0 6px;border-radius:4px;pointer-events:none;z-index:3;white-space:nowrap}
.qxsim-ab-tag.current{background:#2255bde8}.qxsim-duo[data-layout=split] .current{left:auto;right:0}
.qxsim-splitter{position:absolute;left:var(--split);top:0;height:100%;width:26px;transform:translateX(-50%);display:grid;place-items:center;cursor:ew-resize;touch-action:none;z-index:4}
.qxsim-splitter:before{content:'';position:absolute;inset:0 12px;background:white;box-shadow:0 0 3px #234385}
.qxsim-splitter svg{position:relative;background:var(--action-primary);padding:3px;border-radius:50%;color:white;box-shadow:0 1px 4px #16253c66}
.qxsim-splitter:focus-visible{outline:2px solid var(--action-focus)}
.qxsim-duo [data-side=B] .qxsim-stage{cursor:grab;touch-action:none;user-select:none}.qxsim-duo [data-side=B] .qxsim-stage:active{cursor:grabbing}
.qxsim-ab-ghost{position:absolute;pointer-events:none;z-index:3;border:1px dashed var(--blue);background:#477cf01a}
@container canvas (max-width:420px){.qxsim-compare-bar button{padding:0 5px;gap:3px}.qxsim-compare-bar button:not(:only-child) span{display:none}.qxsim-compare-bar{bottom:5px}}
`

const axes = [['posX', 'X'], ['posY', 'Y'], ['width', 'W'], ['height', 'H']]
const differs = (a, b) => Math.abs(a - b) > 0.00001
const scopeOf = snap => `${snap.asset.type}:${snap.asset.currentTemplateId}`

// Snapshots are immutable. Keep just the displayed tree, not the scripts or host state.
function capture(snap, hidden) {
  return { scope: scopeOf(snap), root: snap.root, tree: snap.tree, boxes: new Map(snap.boxes.map(box => [box.id, box])), hidden }
}

export function visibleControls(boxes, tree, hidden) {
  const excluded = new Set()
  for (const row of tree) {
    if (hidden[row.id] || row.ancestorIds?.some(id => hidden[id])) excluded.add(row.id)
  }
  return { excluded, boxes: boxes.filter(box => box.kind !== 'server-container' && box.visible && box.visibleInHierarchy !== false && !excluded.has(box.id)) }
}

export function createComparison(React) {
  const e = React.createElement
  const { icon } = createTools(React)

  function useComparison(snap, hidden, setHidden, patch, setNotice) {
    const [base, setBase] = React.useState(null)
    const [mode, setMode] = React.useState('')
    const [ghost, setGhost] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const scope = snap && scopeOf(snap)
    const close = () => { setMode(''); setGhost(null) }
    const reset = () => { close(); setBase(null) }
    React.useEffect(() => { if (base && base.scope !== scope) reset() }, [scope])
    const active = base?.scope === scope && mode
    const original = React.useMemo(() => {
      if (!base || base.scope !== scope) return null
      // Reproject the pinned composition with the same device, ratio and key hints as B.
      const { boxes } = projectTree(base.root, snap.canvasId, snap.canvas.platform, node => {
        const pinned = base.boxes.get(node.id)
        return node.kind === 'keyhint' ? { ...pinned, keyHint: resolveKeyHint(node, snap.canvas.platform, snap.keyHintDevice) } : pinned
      })
      return { byId: boxes, visible: visibleControls([...base.boxes.keys()].map(id => boxes[id]), base.tree, base.hidden).boxes }
    }, [base, scope, snap?.canvasId, snap?.keyHintDevice])
    const changed = original && snap.boxes.filter(box => {
      const a = original.byId[box.id]
      return a && a.kind === box.kind && box.kind !== 'server-container' && axes.some(([k]) => differs(a[k], box[k]))
    })
    const dirty = !!original && (changed.length > 0 || base.tree.some(({ id }) => !!base.hidden[id] !== !!hidden[id]))
    function pin() {
      setBase(capture(snap, hidden)); setMode('current'); setNotice(t('A 已固定，正在编辑 B'))
    }
    async function update(rows, restore = false) {
      if (busy) return
      setBusy(true)
      try {
        if (rows.length) await patch(current => {
          if (scopeOf(current) !== scope || current.canvasId !== snap.canvasId) throw new Error(t('画布已切换，请重新选择控件'))
          return { op: 'setRects', rows }
        }, snap.asset.type)
        if (restore) {
          setHidden(prev => {
            const next = { ...prev }
            for (const { id } of base.tree) { if (base.hidden[id]) next[id] = true; else delete next[id] }
            return next
          })
          setNotice(t('已还原构图'))
        }
      } catch { /* patch reports the error in the editor */ }
      finally { setBusy(false) }
    }
    function restore() {
      const rows = changed.length ? snap.boxes.filter(box => original.byId[box.id]?.kind === box.kind && box.kind !== 'server-container')
        .map(({ id }) => ({ id, values: Object.fromEntries(axes.map(([key]) => [key, original.byId[id][key]])) })) : []
      return update(rows, true)
    }
    const selected = active && changed?.find(box => box.id === snap.selectedId)
    const fields = selected && e('div', { className: 'qxsim-restore-fields' }, axes.map(([key, label]) => {
      const value = original.byId[selected.id][key]
      if (!differs(value, selected[key])) return null
      const preview = () => setGhost({ ...selected, [key]: value })
      return e('button', { key, disabled: busy, onMouseEnter: preview, onMouseLeave: () => setGhost(null), onFocus: preview, onBlur: () => setGhost(null),
        onClick: () => { setGhost(null); if (mode === 'original') setMode('current'); void update([{ id: selected.id, values: { [key]: value } }]) } },
      icon(Undo2, 13), t`还原 ${label} ${Number(value.toFixed(3))}`)
    }))
    return { mode: active || '', setMode, open: () => original ? setMode(dirty ? 'split' : 'current') : pin(), close, reset, pin, restore,
      update, dirty, busy, fields, original: original?.visible, ghost: ghost?.id === snap?.selectedId ? ghost : null }
  }

  function Splitter({ value, onChange }) {
    const move = event => {
      const rect = event.currentTarget.parentElement.getBoundingClientRect()
      onChange(Math.round(100 * (event.clientX - rect.left) / rect.width))
    }
    return e('div', { className: 'qxsim-splitter', role: 'slider', tabIndex: 0, 'aria-label': t('原稿占比'), 'aria-valuenow': value, 'aria-valuemin': 0, 'aria-valuemax': 100,
      onPointerDown: event => { event.currentTarget.setPointerCapture(event.pointerId); move(event) },
      onPointerMove: event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event) },
      onDoubleClick: () => onChange(50), onKeyDown: event => {
        const next = { ArrowLeft: value - 1, ArrowRight: value + 1, Home: 0, End: 100 }[event.key]
        if (next !== undefined) { event.preventDefault(); onChange(next) }
      } }, icon(ChevronsLeftRight, 24))
  }

  function Board({ comparison: c, snap, boxes, renderStage, onPick, zoom }) {
    const ref = React.useRef(null)
    const drag = React.useRef(null)
    const [size, setSize] = React.useState({ width: 0, height: 0 })
    const [fraction, setFraction] = React.useState(50)
    const { width, height } = snap.canvas
    const pair = c.mode === 'pair', split = c.mode === 'split'
    const stacked = size.width / width <= size.height / height
    const availableWidth = pair && !stacked ? (size.width - 14) / 2 : size.width
    const availableHeight = pair && stacked ? (size.height - 34) / 2 : size.height
    const fit = Math.min(availableWidth / width, availableHeight / height, 2)
    const scale = pair || zoom === 'fit' ? Math.max(1 / width, fit) : Number(zoom)
    React.useLayoutEffect(() => {
      const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
      observer.observe(ref.current)
      return () => observer.disconnect()
    }, [])
    React.useEffect(() => {
      if (!c.mode) return
      const escape = event => {
        if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]') && !event.target.closest('input,textarea,select')) c.close()
      }
      document.addEventListener('keydown', escape)
      return () => document.removeEventListener('keydown', escape)
    }, [c.mode])
    const pick = (event, rect) => ({ x: (event.clientX - rect.left) * width / rect.width, y: (rect.bottom - event.clientY) * height / rect.height })
    function start(event) {
      if (event.button !== 0 || !event.isPrimary || c.busy) return
      const stage = event.currentTarget, rect = stage.getBoundingClientRect()
      const point = pick(event, rect), id = hitTest(boxes, point.x, point.y)
      const box = boxes.find(item => item.id === id)
      const row = snap.tree.find(item => item.id === id)
      const parent = snap.boxes.find(item => item.id === row?.parentId)
      const inverse = parent?.renderMatrix && invertMatrix(parent.renderMatrix)
      stage.setPointerCapture(event.pointerId)
      drag.current = { stage, pointer: event.pointerId, x: event.clientX, y: event.clientY, box, inverse, rect, point }
    }
    function move(event) {
      const d = drag.current
      if (!d?.box || d.pointer !== event.pointerId) return
      const dx = event.clientX - d.x, dy = event.clientY - d.y
      if (!d.items && Math.hypot(dx, dy) < 3) return
      if (!d.items) {
        const ids = new Set(snap.tree.filter(row => row.id === d.box.id || row.ancestorIds.includes(d.box.id)).map(row => row.id))
        d.items = [...d.stage.querySelectorAll('.qxsim-box')].filter(item => ids.has(item.dataset.controlId || item.dataset.selectionId))
      }
      const x = dx * width / d.rect.width, y = -dy * height / d.rect.height, m = d.inverse
      d.values = { posX: Math.round(d.box.posX + (m ? m.a * x + m.c * y : x)), posY: Math.round(d.box.posY + (m ? m.b * x + m.d * y : y)) }
      for (const item of d.items) item.style.translate = `${dx}px ${dy}px`
    }
    function finish(event, cancel) {
      const d = drag.current
      if (!d || d.pointer !== event.pointerId) return
      drag.current = null
      for (const item of d.items || []) item.style.translate = ''
      if (cancel) return
      if (!d.values || d.box.id !== snap.selectedId) onPick(d.point, d.box?.id)
      if (d.values) void c.update([{ id: d.box.id, values: d.values }])
    }
    const handlers = c.mode ? { onPointerDown: start, onPointerMove: move, onPointerUp: event => finish(event, false), onLostPointerCapture: event => finish(event, true) }
      : { onClick: event => onPick(pick(event, event.currentTarget.getBoundingClientRect())) }
    const button = (title, action, glyph, label, mode, disabled = false) => e('button', { title, 'aria-label': title, 'aria-pressed': mode ? c.mode === mode : undefined,
      disabled: c.busy || disabled, onClick: action }, glyph && icon(glyph, 15), label && glyph ? e('span', null, label) : label)
    function stage(side) {
      const a = side === 'A'
      return e('div', { className: 'qxsim-stage-shell', key: side, 'data-side': side, style: { width: `${width * scale}px` } },
        renderStage(a ? c.original : boxes, scale, a ? null : handlers, !c.mode),
        c.mode && (!split || width * scale * (a ? fraction : 100 - fraction) / 100 > 60) && e('span', { className: 'qxsim-ab-tag' + (a ? '' : ' current') }, a ? t('A 原稿') : t('B 当前')))
    }
    return e('div', { className: 'qxsim-board' },
      e('div', { ref, className: 'qxsim-workspace', 'data-quick-start-target': 'canvas' },
        !c.mode ? stage('B') : e('div', { className: 'qxsim-duo', 'data-layout': pair ? (stacked ? 'stack' : 'row') : c.mode, style: { '--split': `${fraction}%` } },
          c.mode !== 'current' && stage('A'), c.mode !== 'original' && stage('B'),
          split && e(Splitter, { value: fraction, onChange: next => setFraction(Math.min(100, Math.max(0, next))) }))),
      e('div', { className: 'qxsim-compare-bar', role: 'group', 'aria-label': t('构图对照') }, !c.mode ? button(t('A/B 对照'), c.open, Columns2, t('A/B 对照')) : e(React.Fragment, null,
        button(t('查看原稿 A'), () => c.setMode('original'), null, 'A', 'original'),
        button(t('编辑当前构图 B'), () => c.setMode('current'), null, 'B', 'current'),
        button(t('分割对照'), () => c.setMode('split'), SquareSplitHorizontal, t('分割'), 'split'),
        button(stacked ? t('上下对照') : t('左右对照'), () => c.setMode('pair'), stacked ? Rows2 : Columns2, stacked ? t('上下') : t('左右'), 'pair'),
        button(t('将当前构图设为原稿 A'), c.pin, Pin), button(t('还原位置、大小和画布显隐'), c.restore, Undo2, null, null, !c.dirty), button(t('退出对照'), c.close, X)) ))
  }
  return { useComparison, Board }
}
