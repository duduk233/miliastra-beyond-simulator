import { Columns2, Rows2, SquareSplitHorizontal, Pin, Undo2, X, ChevronsLeftRight } from 'lucide'
import { hitTest, projectTree } from '../studio/ui/projection.js'
import { stagePoint } from '../studio/play/browser-input.js'
import { resolveKeyHint } from '../studio/key-hints.js'
import { applyInspectorToTransform, canvasBox, invertMatrix } from '../studio/ui/layout.js'
import { t } from '../studio/i18n.js'
import { createTools } from './tools.js'

export const COMPARISON_CSS = `
.qxsim-board{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}
.qxsim-board .qxsim-workspace{padding-bottom:56px;justify-content:safe center;align-items:safe center}
.qxsim-board .qxsim-stage-shell{max-width:none}
.qxsim-board .qxsim-workspace[data-pan=ready],.qxsim-board .qxsim-workspace[data-pan=ready] .qxsim-stage{cursor:grab}
.qxsim-board .qxsim-workspace[data-pan=active],.qxsim-board .qxsim-workspace[data-pan=active] .qxsim-stage,.qxsim-board[data-dragging=true] .qxsim-stage{cursor:grabbing}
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
.qxsim-ab-ghost{position:absolute;pointer-events:none;z-index:3;border:1.5px dashed #3b82f6;box-shadow:0 0 0 1px #ffffffcc,inset 0 0 0 1px #09132666;background:#477cf01f}
.qxsim-drag-hud{position:absolute;z-index:6;padding:3px 8px;border:1px solid #ffffff26;border-radius:6px;background:#0f172aeb;color:#f8fafc;font:600 11px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;font-variant-numeric:tabular-nums;box-shadow:0 4px 12px #0005;white-space:nowrap;pointer-events:none}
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

  const clampPct = value => Math.min(100, Math.max(0, Math.round(value)))

  function Splitter({ value, onChange, duoRef, stageWidth }) {
    const dragPct = React.useRef(null)
    const rectRef = React.useRef(null)
    const applyDom = (el, pct) => {
      const duo = duoRef?.current || el.parentElement
      duo?.style.setProperty('--split', `${pct}%`)
      el.setAttribute('aria-valuenow', String(pct))
      if (duo && stageWidth > 0) {
        const tagA = duo.querySelector('[data-side="A"] .qxsim-ab-tag')
        const tagB = duo.querySelector('[data-side="B"] .qxsim-ab-tag')
        if (tagA) tagA.style.display = stageWidth * pct / 100 > 60 ? '' : 'none'
        if (tagB) tagB.style.display = stageWidth * (100 - pct) / 100 > 60 ? '' : 'none'
      }
    }
    const computePct = (event, el) => {
      const duo = duoRef?.current || el.parentElement
      const rect = rectRef.current || duo?.getBoundingClientRect()
      if (!rect || !(rect.width > 0)) return value
      return clampPct(100 * (event.clientX - rect.left) / rect.width)
    }
    const finishDrag = event => {
      if (dragPct.current === null) return
      const pct = event.type === 'pointerup' ? computePct(event, event.currentTarget) : dragPct.current
      dragPct.current = null
      rectRef.current = null
      applyDom(event.currentTarget, pct)
      onChange(pct)
    }
    return e('div', { className: 'qxsim-splitter', role: 'slider', tabIndex: 0, 'aria-label': t('原稿占比'), 'aria-valuenow': value, 'aria-valuemin': 0, 'aria-valuemax': 100,
      onPointerDown: event => {
        if (event.button !== 0 && event.pointerType === 'mouse') return
        const el = event.currentTarget
        const duo = duoRef?.current || el.parentElement
        rectRef.current = duo?.getBoundingClientRect() || null
        el.setPointerCapture(event.pointerId)
        const pct = computePct(event, el)
        dragPct.current = pct
        applyDom(el, pct)
      },
      onPointerMove: event => {
        const el = event.currentTarget
        if (dragPct.current === null && !el.hasPointerCapture(event.pointerId)) return
        const pct = computePct(event, el)
        dragPct.current = pct
        applyDom(el, pct)
      },
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
      onLostPointerCapture: finishDrag,
      onDoubleClick: event => {
        dragPct.current = null
        rectRef.current = null
        applyDom(event.currentTarget, 50)
        onChange(50)
      },
      onKeyDown: event => {
        const base = dragPct.current ?? value
        const next = { ArrowLeft: base - 1, ArrowRight: base + 1, Home: 0, End: 100 }[event.key]
        if (next !== undefined) {
          event.preventDefault()
          const clamped = clampPct(next)
          dragPct.current = null
          applyDom(event.currentTarget, clamped)
          onChange(clamped)
        }
      } }, icon(ChevronsLeftRight, 24))
  }

  const isEditableTarget = target => Boolean(
    target?.closest?.('input,textarea,select,[contenteditable=true],[contenteditable=""],[role=slider],.monaco-editor'),
  )

  const isMovableControl = (box, row, snap) => Boolean(
    box
    && box.kind !== 'server-container'
    && box.kind !== 'fullscreen'
    && !(snap?.asset?.type === 'server-control-template' && row?.parentId === snap?.root?.id),
  )

  function buildPreviewProjection(snap, boxes, baseById, activePreview) {
    if (!activePreview || !snap?.root) return { boxes, byId: null }
    const targetBox = baseById.get(activePreview.id)
    if (!targetBox) return { boxes, byId: null }
    const platform = snap.canvas.platform
    const fullCanvas = canvasBox(snap.canvas)
    const rootToClone = snap.asset?.type === 'client-control-template' && snap.asset.currentTemplateId
      ? { ...snap.root, children: (snap.root.children || []).filter(child => child.id === snap.asset.currentTemplateId) }
      : snap.root
    function patchNode(node, parentNode) {
      if (node.id === activePreview.id) {
        const currentRt = node.transformByPlatform?.[platform]
        if (!currentRt) return node
        const pBox = !parentNode || parentNode.kind === 'server-container'
          ? fullCanvas
          : (baseById.get(parentNode.id) || fullCanvas)
        const nextRt = applyInspectorToTransform(pBox, currentRt, {
          posX: activePreview.values.posX ?? targetBox.posX,
          posY: activePreview.values.posY ?? targetBox.posY,
          width: targetBox.width,
          height: targetBox.height,
        })
        return { ...node, transformByPlatform: { ...node.transformByPlatform, [platform]: nextRt } }
      }
      const children = node.children
      if (!children?.length) return node
      let changed = false
      const nextChildren = children.map(child => {
        const patched = patchNode(child, node)
        if (patched !== child) changed = true
        return patched
      })
      return changed ? { ...node, children: nextChildren } : node
    }
    const patchedRoot = patchNode(rootToClone, null)
    if (patchedRoot === rootToClone) return { boxes, byId: null }
    const { boxes: projected } = projectTree(patchedRoot, snap.canvasId, platform, node => {
      const { masks: _m, depthClip: _d, ...rest } = baseById.get(node.id) || {}
      return rest
    })
    return { boxes: boxes.map(box => projected[box.id] || box), byId: projected }
  }

  function Board({
    comparison: c, snap, boxes, renderStage, onPick, zoom, onZoomChange,
    readOnly = false, nudgePreview = null, onRevealSelection, onHideSelection,
  }) {
    const boardRef = React.useRef(null)
    const ref = React.useRef(null)
    const duoRef = React.useRef(null)
    const drag = React.useRef(null)
    const panRef = React.useRef(null)
    const justPannedRef = React.useRef(false)
    const rafRef = React.useRef(0)
    const commitTokenRef = React.useRef(0)
    const zoomAnchorRef = React.useRef(null)
    const spaceHeldRef = React.useRef(false)
    const pointerInBoardRef = React.useRef(false)
    const [size, setSize] = React.useState({ width: 0, height: 0 })
    const [fraction, setFraction] = React.useState(50)
    const [spaceHeld, setSpaceHeld] = React.useState(false)
    const [panning, setPanning] = React.useState(false)
    const [dragPreview, setDragPreview] = React.useState(null)
    const { width, height } = snap.canvas
    const pair = c.mode === 'pair', split = c.mode === 'split'
    const stacked = size.width / width <= size.height / height
    const availableWidth = pair && !stacked ? (size.width - 14) / 2 : size.width
    const availableHeight = pair && stacked ? (size.height - 34) / 2 : size.height
    const fit = Math.min(availableWidth / width, availableHeight / height, 2)
    const scale = zoom === 'fit' ? Math.max(1 / width, fit) : Number(zoom)
    const stageWidth = width * scale
    const latestZoomRef = React.useRef({ scale, onZoomChange })
    latestZoomRef.current = { scale, onZoomChange }

    React.useLayoutEffect(() => {
      const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
      observer.observe(ref.current)
      return () => observer.disconnect()
    }, [])

    React.useEffect(() => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }, [])

    React.useEffect(() => {
      setDragPreview(null)
    }, [snap])

    React.useEffect(() => {
      const ws = ref.current
      if (!ws) return
      const onWheel = event => {
        if (!(event.ctrlKey || event.metaKey) || !latestZoomRef.current.onZoomChange) return
        event.preventDefault()
        const curScale = latestZoomRef.current.scale
        if (!(curScale > 0)) return
        const nextScale = Math.min(16, Math.max(0.25, curScale * Math.exp(-event.deltaY * 0.0025)))
        if (Math.abs(nextScale - curScale) < 1e-5) return
        const stageEl = ws.querySelector('[data-side="B"] .qxsim-stage') || ws.querySelector('.qxsim-stage')
        if (stageEl) {
          const r = stageEl.getBoundingClientRect()
          if (r.width > 0 && r.height > 0) {
            zoomAnchorRef.current = {
              clientX: event.clientX,
              clientY: event.clientY,
              uvX: (event.clientX - r.left) / r.width,
              uvY: (event.clientY - r.top) / r.height,
            }
          }
        }
        latestZoomRef.current.onZoomChange(String(Number(nextScale.toFixed(4))))
      }
      ws.addEventListener('wheel', onWheel, { passive: false })
      return () => ws.removeEventListener('wheel', onWheel)
    }, [])

    React.useLayoutEffect(() => {
      const anchor = zoomAnchorRef.current
      if (!anchor) return
      zoomAnchorRef.current = null
      const ws = ref.current
      const stageEl = ws?.querySelector('[data-side="B"] .qxsim-stage') || ws?.querySelector('.qxsim-stage')
      if (!ws || !stageEl) return
      const nextRect = stageEl.getBoundingClientRect()
      if (!(nextRect.width > 0) || !(nextRect.height > 0)) return
      ws.scrollLeft += nextRect.left + anchor.uvX * nextRect.width - anchor.clientX
      ws.scrollTop += nextRect.top + anchor.uvY * nextRect.height - anchor.clientY
    }, [scale])

    React.useEffect(() => {
      const onKeyDown = event => {
        if (event.code !== 'Space' && event.key !== ' ') return
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
        if (document.querySelector('dialog[open]') || isEditableTarget(event.target)) return
        if (!event.target?.closest?.('button,summary,a') || pointerInBoardRef.current) event.preventDefault()
        if (!spaceHeldRef.current) {
          spaceHeldRef.current = true
          setSpaceHeld(true)
        }
      }
      const releaseSpace = () => {
        if (spaceHeldRef.current) {
          spaceHeldRef.current = false
          setSpaceHeld(false)
        }
      }
      const onKeyUp = event => {
        if (event.code === 'Space' || event.key === ' ') releaseSpace()
      }
      window.addEventListener('keydown', onKeyDown)
      window.addEventListener('keyup', onKeyUp)
      window.addEventListener('blur', releaseSpace)
      return () => {
        window.removeEventListener('keydown', onKeyDown)
        window.removeEventListener('keyup', onKeyUp)
        window.removeEventListener('blur', releaseSpace)
      }
    }, [])

    React.useEffect(() => {
      if (!c.mode) return
      const escape = event => {
        if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]') && !event.target.closest('input,textarea,select')) c.close()
      }
      document.addEventListener('keydown', escape)
      return () => document.removeEventListener('keydown', escape)
    }, [c.mode])

    const baseById = React.useMemo(() => new Map((snap.boxes || []).map(box => [box.id, box])), [snap.boxes])
    const activePreview = dragPreview || nudgePreview
    const preview = React.useMemo(
      () => buildPreviewProjection(snap, boxes, baseById, activePreview),
      [snap, boxes, baseById, activePreview],
    )

    const pick = (event, rect) => stagePoint(event, rect, width, height)
    function computeHudPos(clientX, clientY) {
      const boardRect = boardRef.current?.getBoundingClientRect()
      if (!boardRect) return { hudX: 14, hudY: 14 }
      return {
        hudX: Math.max(8, Math.min(boardRect.width - 136, clientX - boardRect.left + 14)),
        hudY: Math.max(8, Math.min(boardRect.height - 34, clientY - boardRect.top + 14)),
      }
    }
    function start(event) {
      if (readOnly || spaceHeldRef.current || event.button !== 0 || !event.isPrimary || c.busy) return
      const stageEl = event.currentTarget, rect = stageEl.getBoundingClientRect()
      const point = pick(event, rect), id = hitTest(boxes, point.x, point.y)
      const box = boxes.find(item => item.id === id)
      const row = snap.tree.find(item => item.id === id)
      const canMove = isMovableControl(box, row, snap)
      const parent = snap.boxes.find(item => item.id === row?.parentId)
      const inverse = parent?.renderMatrix && invertMatrix(parent.renderMatrix)
      stageEl.setPointerCapture(event.pointerId)
      drag.current = { stage: stageEl, pointer: event.pointerId, x: event.clientX, y: event.clientY, box, canMove, inverse, rect, point }
    }
    function move(event) {
      const d = drag.current
      if (!d || d.pointer !== event.pointerId || !d.box || !d.canMove) return
      const rawDx = event.clientX - d.x, rawDy = event.clientY - d.y
      if (!d.dragging && Math.hypot(rawDx, rawDy) < 3) return
      if (!d.dragging) {
        d.dragging = true
        onRevealSelection?.()
      }
      let dx = rawDx, dy = rawDy
      if (event.shiftKey) {
        if (Math.abs(rawDx) >= Math.abs(rawDy)) dy = 0
        else dx = 0
      }
      const x = dx * width / d.rect.width, y = -dy * height / d.rect.height, m = d.inverse
      d.values = { posX: Math.round(d.box.posX + (m ? m.a * x + m.c * y : x)), posY: Math.round(d.box.posY + (m ? m.b * x + m.d * y : y)) }
      const { hudX, hudY } = computeHudPos(event.clientX, event.clientY)
      d.hudX = hudX; d.hudY = hudY
      if (!rafRef.current) {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = 0
          const cur = drag.current
          if (cur?.dragging && cur.values) {
            setDragPreview({ id: cur.box.id, values: cur.values, hudX: cur.hudX, hudY: cur.hudY, dragging: true })
          }
        })
      }
    }
    function finish(event, cancel) {
      const d = drag.current
      if (!d || d.pointer !== event.pointerId) return
      drag.current = null
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      if (cancel) {
        setDragPreview(null)
        return
      }
      if (!d.values || d.box.id !== snap.selectedId) onPick(d.point, d.box?.id)
      if (d.values) {
        const token = ++commitTokenRef.current
        setDragPreview({ id: d.box.id, values: d.values, dragging: false, token })
        Promise.resolve(c.update([{ id: d.box.id, values: d.values }])).finally(() => {
          setDragPreview(prev => prev?.token === token ? null : prev)
        })
      }
    }
    function onWorkspacePointerDown(event) {
      if (event.button === 1 || (event.button === 0 && spaceHeldRef.current)) {
        const ws = event.currentTarget
        event.preventDefault()
        ws.setPointerCapture(event.pointerId)
        panRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          scrollLeft: ws.scrollLeft,
          scrollTop: ws.scrollTop,
          moved: false,
        }
        setPanning(true)
      }
    }
    function onWorkspacePointerMove(event) {
      const p = panRef.current
      if (!p || p.pointerId !== event.pointerId) return
      const dx = event.clientX - p.startX, dy = event.clientY - p.startY
      if (Math.hypot(dx, dy) >= 2) p.moved = true
      const ws = event.currentTarget
      ws.scrollLeft = p.scrollLeft - dx
      ws.scrollTop = p.scrollTop - dy
    }
    function onWorkspacePointerEnd(event) {
      const p = panRef.current
      if (!p || p.pointerId !== event.pointerId) return
      if (p.moved) {
        justPannedRef.current = true
        queueMicrotask(() => { justPannedRef.current = false })
      }
      panRef.current = null
      setPanning(false)
    }
    const handlers = !readOnly
      ? {
          onPointerDown: start,
          onPointerMove: move,
          onPointerUp: event => finish(event, false),
          onPointerCancel: event => finish(event, true),
          onLostPointerCapture: event => finish(event, true),
        }
      : {
          onClick: event => {
            if (spaceHeldRef.current) return
            const rect = event.currentTarget.getBoundingClientRect()
            const pt = pick(event, rect)
            onPick(pt, hitTest(boxes, pt.x, pt.y))
          },
        }
    const button = (title, action, glyph, label, mode, disabled = false) => e('button', { title, 'aria-label': title, 'aria-pressed': mode ? c.mode === mode : undefined,
      disabled: c.busy || disabled, onClick: action }, glyph && icon(glyph, 15), label && glyph ? e('span', null, label) : label)
    function stage(side) {
      const a = side === 'A'
      const hideTag = split && stageWidth * (a ? fraction : 100 - fraction) / 100 <= 60
      return e('div', { className: 'qxsim-stage-shell', key: side, 'data-side': side, style: { width: `${stageWidth}px` } },
        renderStage(a ? c.original : preview.boxes, scale, a ? null : handlers, !c.mode, a ? null : preview.byId),
        c.mode && e('span', { className: 'qxsim-ab-tag' + (a ? '' : ' current'), style: hideTag ? { display: 'none' } : undefined }, a ? t('A 原稿') : t('B 当前')))
    }
    const panState = panning ? 'active' : spaceHeld ? 'ready' : undefined
    return e('div', {
      ref: boardRef,
      className: 'qxsim-board',
      'data-dragging': dragPreview?.dragging ? 'true' : undefined,
      onPointerEnter: () => { pointerInBoardRef.current = true },
      onPointerLeave: () => { pointerInBoardRef.current = false },
    },
      e('div', {
        ref,
        className: 'qxsim-workspace',
        'data-quick-start-target': 'canvas',
        'data-pan': panState,
        onPointerDown: onWorkspacePointerDown,
        onPointerMove: onWorkspacePointerMove,
        onPointerUp: onWorkspacePointerEnd,
        onPointerCancel: onWorkspacePointerEnd,
        onLostPointerCapture: onWorkspacePointerEnd,
        onClick: event => {
          if (event.target === event.currentTarget && !justPannedRef.current && !spaceHeldRef.current) onHideSelection?.()
        },
      },
        !c.mode ? stage('B') : e('div', { ref: duoRef, className: 'qxsim-duo', 'data-layout': pair ? (stacked ? 'stack' : 'row') : c.mode, style: { '--split': `${fraction}%` } },
          c.mode !== 'current' && stage('A'), c.mode !== 'original' && stage('B'),
          split && e(Splitter, { value: fraction, duoRef, stageWidth, onChange: next => setFraction(clampPct(next)) }))),
      dragPreview?.dragging && e('div', { className: 'qxsim-drag-hud', style: { left: `${dragPreview.hudX}px`, top: `${dragPreview.hudY}px` } },
        `X: ${dragPreview.values.posX}, Y: ${dragPreview.values.posY}`),
      e('div', { className: 'qxsim-compare-bar', role: 'group', 'aria-label': t('构图对照') }, !c.mode ? button(t('A/B 对照'), c.open, Columns2, t('A/B 对照')) : e(React.Fragment, null,
        button(t('查看原稿 A'), () => c.setMode('original'), null, 'A', 'original'),
        button(t('编辑当前构图 B'), () => c.setMode('current'), null, 'B', 'current'),
        button(t('分割对照'), () => c.setMode('split'), SquareSplitHorizontal, t('分割'), 'split'),
        button(stacked ? t('上下对照') : t('左右对照'), () => c.setMode('pair'), stacked ? Rows2 : Columns2, stacked ? t('上下') : t('左右'), 'pair'),
        button(t('将当前构图设为原稿 A'), c.pin, Pin), button(t('还原位置、大小和画布显隐'), c.restore, Undo2, null, null, !c.dirty), button(t('退出对照'), c.close, X)) ))
  }
  return { useComparison, Board }
}
