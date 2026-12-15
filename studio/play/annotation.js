import { applyMatrix, invertMatrix, multiplyMatrix } from '../ui/layout.js'
import { t } from '../i18n.js'

const IDENTITY = Object.freeze({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 })
const PAINT_KINDS = new Set(['image', 'textbox', 'textwindow', 'button', 'grid', 'keyhint'])
const SVG_NS = 'http://www.w3.org/2000/svg'

function finite(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function matrixOf(node) {
  const raw = node?.matrix
  if (!raw) return null
  const matrix = { a: finite(raw.a, 1), b: finite(raw.b), c: finite(raw.c), d: finite(raw.d, 1),
    tx: finite(raw.tx), ty: finite(raw.ty) }
  return Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) < 1e-9 ? null : matrix
}

function localPoint(matrix, point) {
  const inv = matrix && invertMatrix(matrix)
  return inv ? applyMatrix(inv, point.x, point.y) : null
}

function localRectHit(node, point, matrix) {
  const local = localPoint(matrix, point)
  if (!local) return false
  const w = finite(node.sourceWidth)
  const h = finite(node.sourceHeight)
  return w > 0 && h > 0 && Math.abs(local.x) <= w / 2 && Math.abs(local.y) <= h / 2
}

function transformedBounds(node, matrix) {
  if (!matrix) return null
  const w = finite(node.sourceWidth)
  const h = finite(node.sourceHeight)
  if (w <= 0 || h <= 0) return null
  const points = [
    applyMatrix(matrix, -w / 2, -h / 2),
    applyMatrix(matrix, w / 2, -h / 2),
    applyMatrix(matrix, w / 2, h / 2),
    applyMatrix(matrix, -w / 2, h / 2),
  ]
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) }
}

function rectIntersects(node, rect, matrix) {
  const bounds = transformedBounds(node, matrix)
  if (!bounds) return false
  const right = rect.x + rect.w
  const top = rect.y + rect.h
  return bounds.right >= rect.x && bounds.left <= right && bounds.top >= rect.y && bounds.bottom <= top
}

function isPainted(node) {
  return PAINT_KINDS.has(node?.kind)
}

function buildSceneIndex(scene) {
  const nodes = Array.isArray(scene?.nodes) ? scene.nodes : []
  const byId = new Map(nodes.map(node => [node.id, node]))
  const children = new Map()
  for (const node of nodes) {
    const key = node.parent == null ? null : node.parent
    if (!children.has(key)) children.set(key, [])
    children.get(key).push(node)
  }
  const order = (a, b) => finite(a.z) - finite(b.z)
  for (const list of children.values()) list.sort(order)
  const roots = (children.get(null) || []).slice().sort(order)
  // Scene matrices are local to the parent. Cache the composed canvas-space
  // matrix so nested controls hit-test at the position the renderer shows.
  const world = new Map()
  function compose(node, parentMatrix) {
    const local = matrixOf(node)
    const matrix = local ? (parentMatrix ? multiplyMatrix(parentMatrix, local) : local) : parentMatrix
    if (matrix) world.set(node.id, matrix)
    for (const child of children.get(node.id) || []) compose(child, matrix)
  }
  for (const root of roots) compose(root, null)
  return { nodes, byId, children, roots, world }
}

function collectHits(index, test) {
  const hits = []
  const seen = new Set()
  function visit(node) {
    for (const child of index.children.get(node.id) || []) visit(child)
    if (!isPainted(node) || seen.has(node.id) || !test(node, index.world.get(node.id))) return
    seen.add(node.id)
    hits.push(row(node))
  }
  for (const root of index.roots) visit(root)
  return hits
}

function row(node) {
  return {
    id: node.id,
    parent: node.parent ?? null,
    name: node.name || node.kind || String(node.id),
    kind: node.kind || '',
    sourceWidth: finite(node.sourceWidth),
    sourceHeight: finite(node.sourceHeight),
    matrix: node.matrix || null,
  }
}

/** Topmost painted scene nodes under a canvas point, in render order. */
export function pickPlayControls(scene, point) {
  const index = buildSceneIndex(scene)
  return collectHits(index, (node, matrix) => localRectHit(node, point, matrix))
}

/** Painted scene nodes intersecting a canvas-space rectangle. */
export function pickPlayRect(scene, rect) {
  const index = buildSceneIndex(scene)
  return collectHits(index, (node, matrix) => rectIntersects(node, rect, matrix))
}

/** Flatten the Runtime inspect tree and keep each node's readable path. */
export function buildControlIndex(tree) {
  const index = new Map()
  function visit(node, path) {
    if (!node || node.id == null) return
    const next = [...path, node.name || node.kind || String(node.id)]
    index.set(node.id, { node, path: next })
    for (const child of node.children || []) visit(child, next)
  }
  for (const root of Array.isArray(tree) ? tree : []) visit(root, [])
  return index
}

function treeNode(index, id) {
  if (!index || id == null) return null
  return index.get(id)?.node || null
}

export function controlRef(index, id) {
  const entry = index?.get?.(id)
  const node = entry?.node
  if (!node) return null
  return {
    runtimeId: node.id,
    authoringId: node.authoringId ?? null,
    prefabId: node.prefabId ?? 0,
    name: node.name || node.kind || String(node.id),
    kind: node.kind || '',
    instantiated: node.instantiated === true,
    path: entry.path,
    box: node.box || null,
    anchoredPosition: { x: finite(node.anchoredPositionX), y: finite(node.anchoredPositionY) },
    sizeDelta: { x: finite(node.sizeDeltaX), y: finite(node.sizeDeltaY) },
    active: node.active === true,
    visible: node.visible !== false,
  }
}

/** Convert a canvas-space movement into the target's parent-space offset. */
export function computeMovement(scene, treeIndex, targetId, delta) {
  const target = treeNode(treeIndex, targetId)
  if (!target) return null
  const sceneIndex = buildSceneIndex(scene)
  const targetScene = sceneIndex.byId.get(targetId)
  const parentId = targetScene?.parent
  const matrix = parentId == null ? IDENTITY : (sceneIndex.world.get(parentId) || IDENTITY)
  const inv = matrix ? invertMatrix(matrix) : null
  const local = inv
    ? { dx: inv.a * delta.dx + inv.c * delta.dy, dy: inv.b * delta.dx + inv.d * delta.dy }
    : { dx: delta.dx, dy: delta.dy }
  const round = value => Math.round(value * 1000) / 1000
  return {
    deltaCanvas: { dx: round(delta.dx), dy: round(delta.dy) },
    deltaLocal: { dx: round(local.dx), dy: round(local.dy) },
    suggestedAnchoredPosition: {
      x: round(finite(target.anchoredPositionX) + local.dx),
      y: round(finite(target.anchoredPositionY) + local.dy),
    },
  }
}

function describeTarget(ref, prefix = '') {
  if (!ref) return `${prefix}目标：未绑定控件（请结合截图和标注位置判断）`
  return [
    `${prefix}目标：${ref.name}（${ref.kind || 'unknown'}）`,
    `${prefix}身份：runtimeId=${ref.runtimeId}, authoringId=${ref.authoringId ?? 'null'}, prefabId=${ref.prefabId}, instantiated=${ref.instantiated}`,
    `${prefix}路径：${ref.path.join('/')}`,
    ref.box ? `${prefix}当前：box=(${ref.box.left},${ref.box.bottom},${ref.box.width},${ref.box.height}), anchoredPosition=(${ref.anchoredPosition.x},${ref.anchoredPosition.y}), sizeDelta=(${ref.sizeDelta.x},${ref.sizeDelta.y})` : `${prefix}当前：box 未知`,
  ].join('\n')
}

function jsonTarget(ref) {
  return ref ? {
    runtimeId: ref.runtimeId,
    authoringId: ref.authoringId,
    prefabId: ref.prefabId,
    name: ref.name,
    kind: ref.kind,
    instantiated: ref.instantiated,
    path: ref.path,
    box: ref.box,
    anchoredPosition: ref.anchoredPosition,
    sizeDelta: ref.sizeDelta,
  } : null
}

/** Build a Markdown prompt plus a machine-readable annotation block. */
export function buildAnnotationPrompt({ annotations = [], tree, scene, state = {}, canvasWidth = 1280, canvasHeight = 720 }) {
  const index = buildControlIndex(tree)
  const lines = [
    '# 千星模拟器试玩批注 v1',
    '',
    '## 截图状态',
    `- 画布：${finite(canvasWidth)}×${finite(canvasHeight)}${state.canvasId ? ` / ${state.canvasId}` : ''}`,
    `- 玩家视角：${state.viewPlayerIndex || 1}/${state.playerCount || 1}`,
    `- 帧：${state.frame ?? 0} / ${Number(state.time || 0).toFixed(2)}s / ${state.paused ? '已暂停' : '运行中'}`,
    '- 坐标：画布像素，原点左下，x 向右，y 向上',
    '',
    '## 批注',
  ]
  const rows = []
  annotations.forEach((annotation, i) => {
    const n = i + 1
    const target = controlRef(index, annotation.targetId)
    const candidates = (annotation.candidates || []).map(id => controlRef(index, id)).filter(Boolean).slice(0, 6)
    const type = annotation.type === 'point' ? '点选' : annotation.type === 'box' ? '框选' : '箭头移动'
    lines.push(`### ${n}. ${type}`)
    if (annotation.type === 'point') {
      lines.push(`- 位置：(${Math.round(annotation.at.x)}, ${Math.round(annotation.at.y)})`)
      lines.push(describeTarget(target, '- '))
    } else if (annotation.type === 'box') {
      const r = annotation.rect
      lines.push(`- 区域：x=${Math.round(r.x)}, y=${Math.round(r.y)}, w=${Math.round(r.w)}, h=${Math.round(r.h)}`)
      lines.push(describeTarget(target, '- '))
      if (candidates.length) lines.push(`- 候选控件：${candidates.map(item => `${item.name}（${item.kind}）`).join('、')}`)
    } else {
      const from = annotation.from
      const to = annotation.to
      const delta = { dx: to.x - from.x, dy: to.y - from.y }
      const movement = computeMovement(scene, index, annotation.targetId, delta)
      lines.push(`- 箭头：(${Math.round(from.x)}, ${Math.round(from.y)}) → (${Math.round(to.x)}, ${Math.round(to.y)})`)
      lines.push(`- 画布位移：dx=${Math.round(delta.dx * 1000) / 1000}, dy=${Math.round(delta.dy * 1000) / 1000}`)
      if (movement) {
        lines.push(`- 建议 anchoredPosition 位移：dx=${movement.deltaLocal.dx}, dy=${movement.deltaLocal.dy}`)
        lines.push(`- 建议新 anchoredPosition：(${movement.suggestedAnchoredPosition.x}, ${movement.suggestedAnchoredPosition.y})`)
      }
      lines.push(describeTarget(target, '- '))
    }
    lines.push(`- 批注：${annotation.text?.trim() || '（无文字）'}`)
    lines.push('')
    rows.push({
      id: annotation.id,
      type: annotation.type,
      ...(annotation.type === 'point' ? { at: annotation.at } : {}),
      ...(annotation.type === 'box' ? { rect: annotation.rect, candidates: candidates.map(jsonTarget) } : {}),
      ...(annotation.type === 'arrow' ? {
        from: annotation.from,
        to: annotation.to,
        deltaCanvas: { dx: annotation.to.x - annotation.from.x, dy: annotation.to.y - annotation.from.y },
        movement: computeMovement(scene, index, annotation.targetId, {
          dx: annotation.to.x - annotation.from.x,
          dy: annotation.to.y - annotation.from.y,
        }),
      } : {}),
      text: annotation.text || '',
      target: jsonTarget(target),
    })
  })
  lines.push(
    '## 处理要求',
    '1. 先读取当前工程最新 revision，再按 authoringId / 控件名定位目标。',
    '2. `instantiated=true` 的控件是运行期实例，不能直接按运行期 Id 或 authoringId patch；请定位对应客户端模板 prefabId，或 Lua 创建代码。',
    '3. 箭头只表示位移意图；父级有缩放/旋转时以 deltaLocal 为准，并结合 inspector 字段复核。',
    '4. 修改后重新试玩，按相同画面状态截图验证。',
  )
  const json = {
    format: 'qxqy-play-annotation-v1',
    canvas: { width: finite(canvasWidth), height: finite(canvasHeight), origin: 'bottom-left', unit: 'px' },
    state: {
      frame: state.frame ?? 0,
      time: state.time ?? 0,
      paused: state.paused !== false,
      canvasId: state.canvasId || '',
      playerCount: state.playerCount || 1,
      viewPlayerIndex: state.viewPlayerIndex || 1,
    },
    annotations: rows,
  }
  const markdown = lines.join('\n').trim()
  return { markdown, json, text: `${markdown}\n\n\`\`\`json\n${JSON.stringify(json, null, 2)}\n\`\`\`` }
}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
  return node
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function normalizeRect(a, b) {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
}

export function openPlayAnnotation({ data, tree, scene, state = {}, canvasWidth, canvasHeight, onClose } = {}) {
  if (typeof document === 'undefined') throw new Error('annotation editor needs a browser document')
  const W = Math.max(1, finite(canvasWidth, 1280))
  const H = Math.max(1, finite(canvasHeight, 720))
  const index = buildControlIndex(tree)
  let annotations = []
  let selectedId = null
  let inlineId = null
  let tool = 'box'
  let drag = null
  let sequence = 0
  let history = []
  let closed = false

  const dataUrl = String(data || '').startsWith('data:') ? data : `data:image/png;base64,${data || ''}`
  const overlay = el('div', 'anno-overlay')
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', t('截图批注'))
  const bar = el('header', 'anno-bar')
  const title = el('div', 'anno-title')
  title.append(el('strong', null, t('截图批注')))
  title.append(el('span', 'anno-state', `${W}×${H} · Frame ${state.frame ?? 0} · ${state.paused === false ? t('运行中') : t('已暂停')}`))
  const actions = el('div', 'anno-actions')
  const copyButton = el('button', 'anno-primary', t('复制提示词'))
  const copyPngButton = el('button', null, t('复制 PNG'))
  const closeButton = el('button', null, t('返回试玩'))
  actions.append(copyButton, copyPngButton, closeButton)
  bar.append(title, actions)

  const toolbar = el('div', 'anno-toolbar')
  const body = el('div', 'anno-body')
  const stageWrap = el('div', 'anno-stage-wrap')
  const stage = el('div', 'anno-stage')
  const image = el('img', 'anno-image')
  image.src = dataUrl
  image.alt = t('试玩截图')
  image.draggable = false
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'anno-svg' })
  const defs = svgEl('defs')
  const marker = svgEl('marker', { id: 'anno-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' })
  marker.append(svgEl('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: 'currentColor' }))
  defs.append(marker)
  const shapes = svgEl('g', { class: 'anno-shapes' })
  const preview = svgEl('g', { class: 'anno-preview' })
  svg.append(defs, shapes, preview)
  const textLayer = el('div', 'anno-text-layer')
  const noteInput = el('textarea', 'anno-note-inline')
  noteInput.hidden = true
  noteInput.spellcheck = false
  noteInput.placeholder = t('在画布上输入批注，例如：这个按钮向右移动 40px。')
  stage.append(image, svg, textLayer, noteInput)
  stageWrap.append(stage)
  const side = el('aside', 'anno-side')
  const list = el('div', 'anno-list')
  const detail = el('div', 'anno-detail')
  const output = el('div', 'anno-output')
  const thumbPanel = el('div', 'anno-thumb-panel')
  thumbPanel.hidden = true
  const thumb = el('img', 'anno-thumb')
  thumb.alt = t('试玩截图')
  thumb.title = t('右键图片可另存为 PNG')
  const thumbHint = el('div', 'anno-thumb-hint', t('右键图片可另存为 PNG'))
  thumbPanel.append(el('div', 'anno-panel-head', t('截图预览')), thumb, thumbHint)
  const promptPanel = el('div', 'anno-prompt-panel')
  const promptView = el('pre', 'anno-prompt')
  promptPanel.append(el('div', 'anno-panel-head', t('提示词')), promptView)
  output.append(thumbPanel, promptPanel)
  side.append(list, detail, output)
  body.append(stageWrap, side)
  overlay.append(bar, toolbar, body)
  document.body.append(overlay)

  const toolButtons = new Map()
  for (const [id, label] of [['box', t('框选')], ['point', t('点选')], ['arrow', t('箭头')]]) {
    const button = el('button', 'anno-tool', label)
    button.type = 'button'
    button.dataset.tool = id
    button.addEventListener('click', () => { tool = id; drag = null; render() })
    toolButtons.set(id, button)
    toolbar.append(button)
  }
  const undoButton = el('button', 'anno-tool', t('撤销'))
  const deleteButton = el('button', 'anno-tool', t('删除'))
  const clearButton = el('button', 'anno-tool', t('清空'))
  undoButton.type = deleteButton.type = clearButton.type = 'button'
  undoButton.addEventListener('click', undo)
  deleteButton.addEventListener('click', removeSelected)
  clearButton.addEventListener('click', clearAll)
  toolbar.append(el('div', 'anno-sep'), undoButton, deleteButton, clearButton)

  function close() {
    if (closed) return
    closed = true
    overlay.remove()
    document.removeEventListener('keydown', onKeydown)
    removeEventListener('resize', onResize)
    onClose?.()
  }

  function snapshotHistory() {
    history.push(JSON.stringify(annotations))
    if (history.length > 40) history.shift()
  }

  function restoreHistory() {
    const previous = history.pop()
    if (previous == null) return false
    annotations = JSON.parse(previous)
    if (!annotations.some(item => item.id === selectedId)) selectedId = null
    if (!annotations.some(item => item.id === inlineId)) inlineId = null
    return true
  }

  function undo() {
    if (restoreHistory()) render()
  }

  function clearAll() {
    if (!annotations.length) return
    snapshotHistory()
    annotations = []
    selectedId = null
    inlineId = null
    render()
  }

  function removeSelected() {
    if (!selectedId) return
    snapshotHistory()
    annotations = annotations.filter(item => item.id !== selectedId)
    selectedId = null
    inlineId = null
    render()
  }

  function selectAnnotation(id) {
    selectedId = id
    inlineId = id
    render()
    requestAnimationFrame(() => noteInput.focus())
  }

  function add(annotation) {
    snapshotHistory()
    annotation.id = `a${++sequence}`
    annotation.text ||= ''
    annotations.push(annotation)
    selectAnnotation(annotation.id)
  }

  function anchorFor(annotation) {
    if (annotation.type === 'point') return annotation.at
    if (annotation.type === 'box') {
      return { x: annotation.rect.x + annotation.rect.w / 2, y: annotation.rect.y + annotation.rect.h }
    }
    return { x: (annotation.from.x + annotation.to.x) / 2, y: (annotation.from.y + annotation.to.y) / 2 }
  }

  function placeInline() {
    const annotation = annotations.find(item => item.id === inlineId)
    if (!annotation) {
      noteInput.hidden = true
      return
    }
    noteInput.hidden = false
    const text = annotation.text || ''
    if (noteInput.value !== text) noteInput.value = text
    const rect = stage.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const width = Math.min(220, Math.max(160, rect.width * 0.28))
    const anchor = anchorFor(annotation)
    const x = anchor.x / W * rect.width
    const y = (H - anchor.y) / H * rect.height
    noteInput.style.width = `${width}px`
    noteInput.style.left = `${clamp(x + 16, 8, Math.max(8, rect.width - width - 8))}px`
    noteInput.style.top = `${clamp(y - 14, 8, Math.max(8, rect.height - 92))}px`
  }

  function renderTextBubbles() {
    textLayer.replaceChildren()
    const rect = stage.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const maxWidth = Math.min(230, Math.max(120, rect.width * 0.36))
    for (const annotation of annotations) {
      if (!annotation.text?.trim() || annotation.id === inlineId) continue
      const bubble = el('button', 'anno-bubble', annotation.text)
      bubble.type = 'button'
      bubble.title = t('点击编辑此批注')
      bubble.addEventListener('click', () => selectAnnotation(annotation.id))
      const anchor = anchorFor(annotation)
      const x = anchor.x / W * rect.width + 14
      const y = (H - anchor.y) / H * rect.height + 8
      bubble.style.maxWidth = `${maxWidth}px`
      bubble.style.left = `${clamp(x, 4, Math.max(4, rect.width - maxWidth - 4))}px`
      bubble.style.top = `${clamp(y, 4, Math.max(4, rect.height - 30))}px`
      textLayer.append(bubble)
    }
  }

  noteInput.addEventListener('input', () => {
    const annotation = annotations.find(item => item.id === inlineId)
    if (!annotation) return
    annotation.text = noteInput.value
    renderTextBubbles()
    renderPrompt()
  })
  noteInput.addEventListener('blur', () => {
    noteInput.style.zIndex = ''
    renderTextBubbles()
  })
  noteInput.addEventListener('focus', () => {
    noteInput.style.zIndex = '4'
    renderTextBubbles()
  })

  function onResize() {
    renderTextBubbles()
    placeInline()
  }
  addEventListener('resize', onResize)

  function pointOf(event) {
    const rect = svg.getBoundingClientRect()
    if (!rect.width || !rect.height) return { x: 0, y: 0 }
    return {
      x: clamp((event.clientX - rect.left) / rect.width * W, 0, W),
      y: clamp(H - (event.clientY - rect.top) / rect.height * H, 0, H),
    }
  }

  function targetAt(point) {
    const hits = pickPlayControls(scene, point).map(item => item.id)
    return { targetId: hits[0] ?? null, candidates: hits }
  }

  function targetInRect(rect) {
    const hits = pickPlayRect(scene, rect).map(item => item.id)
    return { targetId: hits[0] ?? null, candidates: hits }
  }

  function onPointerDown(event) {
    if (event.button !== 0) return
    const point = pointOf(event)
    if (tool === 'point') {
      const target = targetAt(point)
      add({ type: 'point', at: point, ...target })
      return
    }
    drag = { start: point, current: point }
    try { svg.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer or unsupported host */ }
    renderPreview()
  }

  function onPointerMove(event) {
    if (!drag) return
    drag.current = pointOf(event)
    renderPreview()
  }

  function onPointerUp(event) {
    if (!drag) return
    const start = drag.start
    const end = drag.current
    drag = null
    try { svg.releasePointerCapture?.(event.pointerId) } catch { /* synthetic pointer or unsupported host */ }
    if (tool === 'box') {
      const rect = normalizeRect(start, end)
      if (rect.w < 3 || rect.h < 3) { renderPreview(); return }
      const target = targetInRect(rect)
      add({ type: 'box', rect, ...target })
    } else if (tool === 'arrow') {
      const dx = end.x - start.x
      const dy = end.y - start.y
      if (Math.hypot(dx, dy) < 3) { renderPreview(); return }
      const target = targetAt(start)
      add({ type: 'arrow', from: start, to: end, ...target })
    }
    renderPreview()
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (document.activeElement === noteInput) noteInput.blur()
      else close()
      return
    }
    if (document.activeElement === noteInput && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      noteInput.blur()
      return
    }
    const tag = event.target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeSelected() }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); undo() }
  }

  function addOverlayShape(tag, attrs) {
    const node = svgEl(tag, attrs)
    shapes.append(node)
    return node
  }

  function label(x, y, text, extraClass = '') {
    const node = svgEl('text', { x, y: H - y - 10, class: `anno-label ${extraClass}`.trim() })
    node.textContent = text
    shapes.append(node)
    return node
  }

  function drawShape(annotation, number) {
    const selected = annotation.id === selectedId
    const className = `anno-shape${selected ? ' selected' : ''}`
    if (annotation.type === 'point') {
      const x = annotation.at.x
      const y = H - annotation.at.y
      addOverlayShape('circle', { cx: x, cy: y, r: 10, class: className })
      label(x + 14, annotation.at.y + 8, String(number))
    } else if (annotation.type === 'box') {
      const r = annotation.rect
      addOverlayShape('rect', { x: r.x, y: H - r.y - r.h, width: r.w, height: r.h, class: className })
      label(r.x + 8, r.y + r.h - 18, String(number))
    } else {
      const from = annotation.from
      const to = annotation.to
      addOverlayShape('line', {
        x1: from.x, y1: H - from.y, x2: to.x, y2: H - to.y,
        class: className, 'marker-end': 'url(#anno-arrow)',
      })
      label((from.x + to.x) / 2 + 6, (from.y + to.y) / 2 + 8,
        `${Math.round(to.x - from.x)}, ${Math.round(to.y - from.y)}`)
    }
  }

  function renderPreview() {
    preview.replaceChildren()
    if (!drag) return
    const { start, current } = drag
    if (tool === 'box') {
      const r = normalizeRect(start, current)
      preview.append(svgEl('rect', { x: r.x, y: H - r.y - r.h, width: r.w, height: r.h, class: 'anno-draft' }))
    } else if (tool === 'arrow') {
      preview.append(svgEl('line', {
        x1: start.x, y1: H - start.y, x2: current.x, y2: H - current.y,
        class: 'anno-draft anno-draft-arrow', 'marker-end': 'url(#anno-arrow)',
      }))
    }
  }

  function renderList() {
    list.hidden = !annotations.length
    list.replaceChildren()
    if (!annotations.length) return
    annotations.forEach((annotation, i) => {
      const target = controlRef(index, annotation.targetId)
      const type = annotation.type === 'point' ? t('点选') : annotation.type === 'box' ? t('框选') : t('箭头')
      const item = el('button', `anno-item${annotation.id === selectedId ? ' active' : ''}`)
      item.type = 'button'
      item.addEventListener('click', () => selectAnnotation(annotation.id))
      const badge = el('b', null, String(i + 1))
      const labelText = `${type} · ${target?.name || t('未绑定控件')}`
      item.append(badge, el('span', null, labelText))
      list.append(item)
    })
  }

  function renderDetail() {
    const annotation = annotations.find(item => item.id === selectedId)
    detail.hidden = !annotation
    detail.replaceChildren()
    if (!annotation) return
    const target = controlRef(index, annotation.targetId)
    const card = el('div', 'anno-card')
    card.append(el('strong', null, target ? `${target.name}（${target.kind}）` : t('未绑定控件')))
    if (target) {
      card.append(el('span', null, `runtimeId=${target.runtimeId}${target.prefabId ? ` · prefabId=${target.prefabId}` : ''}`))
      card.append(el('span', null, target.instantiated ? 'instantiated' : 'authoring'))
      if (target.authoringId) card.append(el('span', null, `authoringId=${target.authoringId}`))
      if (target.instantiated) card.append(el('span', 'anno-warn', t('运行期实例：请改模板或 Lua，不要直接 patch 此 Id')))
      card.append(el('span', null, target.path.join(' / ')))
    }
    detail.append(card)

    const candidates = annotation.candidates || []
    if (candidates.length > 1) {
      const select = el('select', 'anno-select')
      for (const id of candidates) {
        const ref = controlRef(index, id)
        if (!ref) continue
        const option = el('option', null, `${ref.name}（${ref.kind}）`)
        option.value = String(id)
        select.append(option)
      }
      select.value = String(annotation.targetId)
      select.addEventListener('change', () => { annotation.targetId = Number(select.value); render() })
      detail.append(select)
    }

    detail.append(el('div', 'anno-hint', t('在画布上直接输入批注。')))

    if (annotation.type === 'arrow') {
      const row = el('div', 'anno-delta')
      row.append(el('span', null, t('位移')))
      const dx = el('input', null)
      dx.type = 'number'
      dx.step = '1'
      dx.value = String(Math.round((annotation.to.x - annotation.from.x) * 1000) / 1000)
      const dy = el('input', null)
      dy.type = 'number'
      dy.step = '1'
      dy.value = String(Math.round((annotation.to.y - annotation.from.y) * 1000) / 1000)
      const sync = () => {
        annotation.to = {
          x: annotation.from.x + finite(dx.value),
          y: annotation.from.y + finite(dy.value),
        }
        render()
      }
      dx.addEventListener('change', sync)
      dy.addEventListener('change', sync)
      row.append(dx, dy)
      detail.append(row)
    }
  }

  function currentPrompt() {
    return buildAnnotationPrompt({ annotations, tree, scene, state, canvasWidth: W, canvasHeight: H })
  }

  function renderPrompt() {
    const prompt = currentPrompt()
    const top = promptView.scrollTop
    promptView.textContent = prompt.markdown
    promptView.scrollTop = top
  }

  function showThumb() {
    if (!thumb.getAttribute('src')) thumb.src = dataUrl
    thumbPanel.hidden = false
    output.scrollTop = 0
  }

  function render() {
    for (const [id, button] of toolButtons) button.classList.toggle('active', id === tool)
    undoButton.disabled = !history.length
    deleteButton.disabled = !selectedId
    clearButton.disabled = !annotations.length
    shapes.replaceChildren()
    annotations.forEach((annotation, i) => drawShape(annotation, i + 1))
    renderList()
    renderDetail()
    renderPrompt()
    renderTextBubbles()
    placeInline()
  }

  async function copyPrompt() {
    const prompt = currentPrompt()
    try {
      await navigator.clipboard.writeText(prompt.text)
      copyButton.textContent = t('已复制提示词')
    } catch {
      const area = el('textarea', 'anno-copy-fallback')
      area.value = prompt.text
      document.body.append(area)
      area.select()
      try { document.execCommand('copy'); copyButton.textContent = t('已复制提示词') }
      catch { copyButton.textContent = t('复制失败，请重试') }
      area.remove()
    }
    setTimeout(() => { copyButton.textContent = t('复制提示词') }, 1800)
  }

  async function copyPng() {
    showThumb()
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('clipboard image unavailable')
      const base64 = dataUrl.startsWith('data:') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
      const blob = new Blob([bytes], { type: 'image/png' })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      copyPngButton.textContent = t('已复制 PNG')
      copyPngButton.title = ''
    } catch {
      // Copy means clipboard only. Never silently download here; the preview
      // thumbnail below is the explicit right-click/manual save path.
      copyPngButton.textContent = t('复制失败')
      copyPngButton.title = t('请检查浏览器剪贴板权限，或右键下方缩略图另存为 PNG')
    }
    setTimeout(() => { copyPngButton.textContent = t('复制 PNG') }, 1800)
  }

  copyButton.type = 'button'
  copyPngButton.type = 'button'
  closeButton.type = 'button'
  copyButton.addEventListener('click', () => void copyPrompt())
  copyPngButton.addEventListener('click', () => void copyPng())
  closeButton.addEventListener('click', close)
  svg.addEventListener('pointerdown', onPointerDown)
  svg.addEventListener('pointermove', onPointerMove)
  svg.addEventListener('pointerup', onPointerUp)
  svg.addEventListener('pointercancel', onPointerUp)
  document.addEventListener('keydown', onKeydown)
  render()

  return { close, get annotations() { return annotations } }
}
