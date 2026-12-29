import { applyMatrix, invertMatrix, multiplyMatrix } from '../ui/layout.js'
import { browserAudioMutedByDefault } from './audio-policy.js'
import { t } from '../i18n.js'
import { themeSelect } from '../theme.js'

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

// Resolve against the captured frame only. Authoring IDs can repeat in instances.
export function resolveAnnotations({ tree, scene, canvasWidth: W, canvasHeight: H }, items) {
  if (!Array.isArray(items) || items.length > 100) throw new Error('Expected up to 100 annotations')
  const controls = buildControlIndex(tree)
  const index = buildSceneIndex(scene)
  function resolve(id) {
    if (id == null || controls.has(id)) return id ?? null
    if (typeof id === 'string') {
      const matches = [...controls.values()].filter(({ node }) => node.authoringId === id)
      if (matches.length === 1) return matches[0].node.id
    }
    throw new Error(`Unknown or ambiguous control ${id}; use the captured runtime id`)
  }
  function point(p) {
    if (![p?.x, p?.y].every(Number.isFinite)) throw new Error('Expected finite x,y')
    return { x: p.x, y: p.y }
  }
  return items.map(item => {
    const { type, text = '' } = item
    const topLeft = item.origin === 'top-left'
    if (!['box', 'point', 'arrow'].includes(type) || typeof text !== 'string' || text.length > 4000) throw new Error('Invalid annotation type or text')
    const targetId = resolve(item.targetId)
    const node = index.byId.get(targetId)
    const bounds = node && transformedBounds(node, index.world.get(targetId))
    const box = treeNode(controls, targetId)?.box
    const rect = bounds ? { x: bounds.left, y: bounds.bottom, w: bounds.right - bounds.left, h: bounds.top - bounds.bottom }
      : box && { x: box.left, y: box.bottom, w: box.width, h: box.height }
    const flipPoint = raw => {
      const p = point(raw)
      return topLeft ? { x: p.x, y: H - p.y } : p
    }
    const itemRect = item.rect != null ? (() => {
      const { x, y } = point(item.rect)
      if (![item.rect.w, item.rect.h].every(n => Number.isFinite(n) && n > 0)) throw new Error('Invalid or offscreen rectangle')
      return { x, y: topLeft ? H - y - item.rect.h : y, w: item.rect.w, h: item.rect.h }
    })() : null
    const itemAt = item.at != null ? flipPoint(item.at) : null
    const itemFrom = item.from != null ? flipPoint(item.from) : null
    const itemTo = item.to != null ? flipPoint(item.to) : null
    const itemDelta = item.delta != null ? (() => {
      const d = point(item.delta)
      return topLeft ? { x: d.x, y: -d.y } : d
    })() : null
    const result = { type, text, targetId }
    if (type === 'box' || (type === 'arrow' && itemRect)) {
      const r = itemRect ?? rect
      const { x, y } = point(r)
      if (![r.w, r.h].every(n => Number.isFinite(n) && n > 0) || x >= W || y >= H || x + r.w <= 0 || y + r.h <= 0) throw new Error('Invalid or offscreen rectangle')
      result.rect = { x, y, w: r.w, h: r.h }
    } else {
      const p = point(itemAt ?? itemFrom ?? (rect && { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }))
      if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) throw new Error('Point outside captured canvas')
      result.at = p
    }
    const hits = collectHits(index, (n, m) => result.rect ? rectIntersects(n, result.rect, m) : localRectHit(n, result.at, m))
    result.candidates = [...new Set([targetId, ...hits.map(n => n.id)])].filter(id => controls.has(id)).slice(0, 50)
    result.targetId ??= result.candidates[0] ?? null
    if (type === 'arrow') {
      const r = result.rect
      const from = result.at ?? { x: r.x + r.w / 2, y: r.y + r.h / 2 }
      const to = point(itemTo ?? (itemDelta && { x: from.x + itemDelta.x, y: from.y + itemDelta.y }))
      Object.assign(result, { from, to, referenceId: resolve(item.referenceId), includeReference: item.includeReference !== false })
    }
    return result
  })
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

// Cache the frozen scene once. Ignore large backdrops and preserve paint order on ties.
export function createArrowPicker(scene, treeIndex, width, height) {
  const sceneIndex = buildSceneIndex(scene)
  const targets = []
  collectHits(sceneIndex, (node, matrix) => {
    const bounds = transformedBounds(node, matrix)
    if (!bounds || !treeIndex.has(node.id) || treeNode(treeIndex, node.id).visible === false) return false
    if ((bounds.right - bounds.left) * (bounds.top - bounds.bottom) < width * height * 0.5) {
      targets.push({ id: node.id, bounds })
    }
    return false
  })
  return (point, sourceId, radius) => {
    let best = null
    for (const { id, bounds } of targets) {
      if (id === sourceId) continue
      const x = clamp(point.x, bounds.left, bounds.right)
      const y = clamp(point.y, bounds.bottom, bounds.top)
      const distance = Math.hypot(point.x - x, point.y - y)
      if (distance > radius || (best && distance >= best.distance)) continue
      best = { id, bounds, distance, point: { x, y } }
      if (!distance) break
    }
    return best
  }
}

function jsonTarget(ref, node) {
  if (!ref) return null
  const target = {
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
  }
  // Copy only recorded fields, and only for the selected control. A nearby
  // painted candidate is not necessarily the active pointer target.
  if (node) {
    for (const key of ['activeInHierarchy', 'visibleInHierarchy', 'pressed', 'interactable', 'raycastTarget',
      'acceptsPointer', 'showCursor', 'disableCursorEventPassthrough', 'imageSource', 'imageId', 'imageType',
      'imageTypeAccess', 'luaImageType', 'imageIssue']) {
      if (Object.hasOwn(node, key)) target[key] = node[key]
    }
  }
  return target
}

/** Build a Markdown prompt plus a machine-readable annotation block. */
export function buildAnnotationPrompt({ annotations = [], tree, scene, state = {}, canvasWidth = 1280, canvasHeight = 720 }) {
  const index = buildControlIndex(tree)
  const lines = [
    '请按以下批注修改界面，保留无关控件的布局和行为。',
    '',
  ]
  const rows = []
  if (state.videoTime != null) lines.push(`视频 ${state.videoTime.toFixed(3)} s，试玩 ${Number(state.time).toFixed(3)} s，P${state.viewPlayerIndex}`, '')
  annotations.forEach((annotation, i) => {
    const n = i + 1
    const target = controlRef(index, annotation.targetId)
    const reference = annotation.type === 'arrow' && annotation.includeReference !== false ? controlRef(index, annotation.referenceId) : null
    const candidates = (annotation.candidates || []).filter(id => id !== annotation.targetId && id !== annotation.referenceId).slice(0, 6).map(id => controlRef(index, id)).filter(Boolean)
    const note = annotation.text?.trim()
    lines.push(`${n}. ${target ? `${target.name}（${target.kind}）` : '截图选区'}${note ? ` — ${note}` : ''}`)
    if (!target && annotation.at) lines.push(`   点选位置 (${Math.round(annotation.at.x)}, ${Math.round(annotation.at.y)})`)
    if (!target && annotation.rect) {
      const r = annotation.rect
      lines.push(`   选区左下角 (${Math.round(r.x)}, ${Math.round(r.y)})，大小 ${Math.round(r.w)}×${Math.round(r.h)}`)
    }
    let arrow = {}
    if (annotation.type === 'arrow') {
      const from = annotation.from
      const to = annotation.to
      const delta = { dx: to.x - from.x, dy: to.y - from.y }
      const movement = computeMovement(scene, index, annotation.targetId, delta)
      const direction = (v, positive, negative) => v ? `向${v > 0 ? positive : negative} ${+Math.abs(v).toFixed(2)} px` : ''
      lines.push(`   ${[direction(delta.dx, '右', '左'), direction(delta.dy, '上', '下')].filter(Boolean).join('，') || '位移 0 px'}。`)
      if (reference) lines.push(`   落点参照「${reference.name}」，保持参照控件不动。`)
      arrow = { from, to, deltaCanvas: delta, movement, ...(reference ? { reference: jsonTarget(reference) } : {}) }
    } else if (!note) {
      lines.push('   尚未说明修改要求，请先确认。')
    }
    lines.push('')
    rows.push({
      id: annotation.id,
      type: annotation.type,
      ...(annotation.at ? { at: annotation.at } : {}),
      ...(annotation.rect ? { rect: annotation.rect, candidates: candidates.map(row => jsonTarget(row)) } : {}),
      ...arrow,
      text: annotation.text || '',
      target: jsonTarget(target, treeNode(index, annotation.targetId)),
    })
  })
  const summary = lines.join('\n').trim()
  lines.push(`画布 ${canvasWidth}×${canvasHeight}，左下角为原点，向右和向上为正。`, '读取最新 revision，按控件路径和 authoringId 核对目标。')
  if (rows.some(row => row.target?.instantiated)) lines.push('运行期实例请修改对应 prefabId 的模板或 Lua 创建代码，禁止直接修改实例 ID。')
  if (rows.some(row => row.movement)) lines.push('结合父级变换和布局核对 deltaLocal，避免重复叠加文字与箭头中的位移。')
  lines.push('修改后请在同一试玩状态截图验证。')
  const json = {
    format: 'qxqy-play-annotation-v1',
    canvas: { width: finite(canvasWidth), height: finite(canvasHeight), origin: 'bottom-left', unit: 'px' },
    state: {
      frame: state.frame ?? 0,
      time: state.time ?? 0,
      ...(state.update !== undefined ? { update: state.update } : {}),
      ...(state.cursor ? { cursor: state.cursor } : {}),
      ...(state.controlsAvailable !== undefined ? { controlsAvailable: state.controlsAvailable } : {}),
      ...(state.videoTime != null ? { videoTime: state.videoTime, recent: state.recent } : {}),
      paused: state.paused !== false,
      canvasId: state.canvasId || '',
      playerCount: state.playerCount || 1,
      viewPlayerIndex: state.viewPlayerIndex || 1,
    },
    annotations: rows,
  }
  const markdown = lines.join('\n').trim()
  return { summary, markdown, json, text: `${markdown}\n\n\`\`\`json\n${JSON.stringify(json)}\n\`\`\`` }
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

export function openPlayAnnotation({ data, tree, scene, state = {}, canvasWidth, canvasHeight, onClose, initial = [], onSubmit, reviewId, onVideoSave } = {}) {
  if (typeof document === 'undefined') throw new Error('annotation editor needs a browser document')
  const W = Math.max(1, finite(canvasWidth, 1280))
  const H = Math.max(1, finite(canvasHeight, 720))
  const index = buildControlIndex(tree)
  let annotations = initial.map((item, i) => ({ ...item, id: `a${i + 1}` }))
  const pickReference = createArrowPicker(scene, index, W, H)
  let drawingArrow = false
  let snapEnabled = true
  let selectedId = null
  let inlineId = null
  let tool = 'box'
  let drag = null
  let sequence = annotations.length
  let history = []
  let redoStack = []
  let inlineTextSnapshotted = false
  let hasExported = false
  let closed = false
  const MIN_ZOOM = 0.5
  const MAX_ZOOM = 12
  const MAX_SHAPE_BUFFER = 4096
  let fitScale = 1
  let viewZoom = 1
  let panX = 0
  let panY = 0
  let spaceHeld = false
  let pointerInStage = false
  let panDrag = null

  const dataUrl = String(data || '').startsWith('data:') ? data : `data:image/png;base64,${data || ''}`
  const overlay = el('div', 'anno-overlay')
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', t(onVideoSave ? '视频批注' : '截图批注'))
  const bar = el('header', 'anno-bar')
  const title = el('div', 'anno-title')
  const copyError = el('span', 'anno-state')
  copyError.setAttribute('role', 'alert')
  copyError.hidden = true
  const heading = onVideoSave ? `${t('视频批注')}  ${state.videoTime.toFixed(3)} s  P${state.viewPlayerIndex ?? 1}`
    : onSubmit ? `AI ${t('截图批注')}  P${state.viewPlayerIndex ?? 1}` : t('截图批注')
  title.append(el('strong', null, heading))
  const status = onSubmit ? `${Number(state.time ?? 0).toFixed(2)} s` : state.paused === false ? t('运行中') : t('已暂停')
  const update = Number.isSafeInteger(state.update) ? `  ${t('更新 {0}', state.update)}` : ''
  title.append(el('span', 'anno-state', `${W}×${H}  Frame ${state.frame ?? 0}${update}  ${status}`))
  const actions = el('div', 'anno-actions')
  const copyButton = el('button', 'anno-primary', t('复制提示词'))
  const copyPngButton = el('button', null, t('复制原图'))
  const copyAnnotated = el('button', 'anno-copy-annotated', t('复制批注 PNG'))
  copyAnnotated.type = 'button'
  copyAnnotated.onclick = () => copyPng(true)
  const download = el('a', 'anno-download', t('下载原图'))
  const annotated = el('button', 'anno-export', t('下载批注 PNG'))
  annotated.type = 'button'
  annotated.addEventListener('click', downloadAnnotated)
  download.href = dataUrl
  download.download = `qxqy-frame-${state.frame ?? 0}.png`
  download.title = t('下载原始截图，不含批注')
  download.addEventListener('click', () => { hasExported = true })
  const closeButton = el('button', null, onVideoSave ? t('返回视频') : onSubmit ? t('关闭') : t('返回试玩'))
  let lastSubmission = onSubmit || onVideoSave ? JSON.stringify(annotations) : ''
  if (onVideoSave) {
    const save = el('button', 'anno-primary anno-update', t('更新批注'))
    save.onclick = async () => {
      save.disabled = true
      try {
        const text = JSON.stringify(annotations)
        await onVideoSave(JSON.parse(text), annotatedPngBase64())
        lastSubmission = text
        close()
      } catch (error) { copyError.textContent = error.message; copyError.hidden = false }
      finally { save.disabled = false }
    }
    actions.append(save)
  }
  if (onSubmit) {
    const submit = el('button', 'anno-primary anno-update', t('更新批注'))
    submit.setAttribute('aria-haspopup', 'dialog')
    const help = el('dialog', 'anno-reply')
    const heading = el('strong', null, t('批注已更新'))
    heading.id = 'anno-reply-title'
    help.setAttribute('aria-labelledby', heading.id)
    const instructions = el('p', null, t('AI 不会自动收到通知。请复制下面的回复，回到原对话粘贴并发送。AI 会根据编号读取这份批注。'))
    const reply = el('textarea', null)
    reply.readOnly = true
    reply.setAttribute('aria-label', t('给 AI 的回复'))
    reply.value = `${t('我已修改批注，请查看最新版本。')} (reviewId: ${reviewId})`
    const buttons = el('div', 'anno-actions')
    const done = el('button', null, t('关闭'))
    done.onclick = () => help.close()
    const copy = el('button', 'anno-primary', t('复制回复'))
    copy.onclick = async () => {
      try {
        await copyText(reply.value, help)
        copy.textContent = t('已复制')
      } catch {
        reply.focus()
        reply.select()
        copy.textContent = t('请手动复制')
      }
    }
    buttons.append(done, copy)
    help.append(heading, instructions, reply, buttons)
    help.addEventListener('keydown', event => {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        help.close()
      }
    })
    submit.onclick = async () => {
      submit.disabled = true
      copyError.hidden = true
      try {
        const snapshot = JSON.stringify(annotations)
        await onSubmit(annotations, annotatedPngBase64())
        lastSubmission = snapshot
        copy.textContent = t('复制回复')
        if (!closed) {
          overlay.append(help)
          help.showModal()
        }
      } catch (error) {
        copyError.textContent = error.message
        copyError.hidden = false
      } finally { submit.disabled = false }
    }
    actions.append(submit)
  }
  actions.append(copyButton, copyAnnotated, annotated, copyPngButton, download, themeSelect(), closeButton)
  title.append(copyError)
  bar.append(title, actions)

  const toolbar = el('div', 'anno-toolbar')
  const body = el('div', 'anno-body')
  const stageWrap = el('div', 'anno-stage-wrap')
  const stage = el('div', 'anno-stage')
  const image = el('img', 'anno-image')
  image.src = dataUrl
  image.alt = t('试玩截图')
  image.draggable = false
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'anno-svg' })
  const defs = svgEl('defs')
  const marker = svgEl('marker', { id: 'anno-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' })
  marker.append(svgEl('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: '#ff8743' }))
  defs.append(marker)
  const shapes = el('canvas', 'anno-shapes')
  const preview = svgEl('g', { class: 'anno-preview' })
  svg.append(defs, preview)
  const textLayer = el('div', 'anno-text-layer')
  const noteInput = el('textarea', 'anno-note-inline')
  noteInput.hidden = true
  noteInput.spellcheck = false
  noteInput.placeholder = t('在画布上输入批注，例如：这个按钮向右移动 40px。')
  const choices = el('div', 'anno-choices')
  const textButton = el('button', 'anno-tool', t('文字'))
  const arrowButton = el('button', 'anno-tool', t('箭头'))
  choices.append(textButton, arrowButton)
  textButton.onclick = () => selectAnnotation(selectedId, true)
  arrowButton.onclick = () => {
    inlineId = null
    drawingArrow = true
    render()
  }
  stage.append(image, shapes, svg, textLayer, noteInput, choices)
  stageWrap.append(stage)
  const side = el('aside', 'anno-side')
  const list = el('div', 'anno-list')
  const detail = el('div', 'anno-detail')
  const output = el('div', 'anno-output')
  const thumbPanel = el('div', 'anno-thumb-panel')
  thumbPanel.hidden = true
  const thumb = el('img', 'anno-thumb')
  thumb.alt = t('试玩截图')
  thumb.title = t('右键下载原始截图')
  const thumbHint = el('div', 'anno-thumb-hint', thumb.title)
  thumbPanel.append(el('div', 'anno-panel-head', t('截图预览')), thumb, thumbHint)
  const promptPanel = el('div', 'anno-prompt-panel')
  const promptView = el('pre', 'anno-prompt')
  const metadata = el('details', 'anno-meta')
  const jsonView = el('pre', 'anno-prompt')
  metadata.append(el('summary', null, t('随提示词复制的控件数据')), jsonView)
  promptPanel.append(promptView, metadata)
  output.append(promptPanel, thumbPanel)
  const tabs = el('div', 'anno-tabs')
  const editTab = el('button', null, t('批注'))
  const promptTab = el('button', null, t('提示词预览'))
  const editor = el('div', 'anno-editor')
  const empty = el('div', 'anno-empty', t('框选或点选画面，再选择「文字」或「箭头」。'))
  tabs.append(editTab, promptTab)
  editor.append(empty, list, detail)
  side.append(tabs, editor, output)
  function showPanel(showPrompt) {
    choices.hidden = showPrompt || !selectedId || drawingArrow
    output.hidden = !showPrompt
    editor.hidden = showPrompt
    editTab.setAttribute('aria-pressed', String(!showPrompt))
    promptTab.setAttribute('aria-pressed', String(showPrompt))
    if (showPrompt) renderPrompt()
    else onResize()
  }
  editTab.onclick = () => showPanel(false)
  promptTab.onclick = () => showPanel(true)
  metadata.ontoggle = () => { if (metadata.open) renderPrompt() }
  body.append(stageWrap, side)
  overlay.append(bar, toolbar, body)
  document.body.append(overlay)

  // The drawing surface covers the image, so native image menus are unavailable.
  const menu = el('div', 'anno-download-menu')
  const originalItem = download.cloneNode(true)
  originalItem.addEventListener('click', () => { hasExported = true })
  const annotatedItem = annotated.cloneNode(true)
  annotatedItem.onclick = downloadAnnotated
  const copyItem = copyAnnotated.cloneNode(true)
  copyItem.onclick = () => copyPng(true)
  menu.append(originalItem, copyItem, annotatedItem)
  menu.hidden = true
  overlay.append(menu)
  function showDownload(event) {
    if (event.target === noteInput) return
    event.preventDefault()
    menu.hidden = false
    menu.style.left = `${clamp(event.clientX, 4, innerWidth - menu.offsetWidth - 4)}px`
    menu.style.top = `${clamp(event.clientY, 4, innerHeight - menu.offsetHeight - 4)}px`
    originalItem.focus({ preventScroll: true })
  }
  stage.addEventListener('contextmenu', showDownload)
  thumb.addEventListener('contextmenu', showDownload)
  menu.addEventListener('focusout', event => { if (!menu.contains(event.relatedTarget)) menu.hidden = true })
  menu.addEventListener('click', () => { menu.hidden = true })
  overlay.addEventListener('pointerdown', event => {
    if (!menu.contains(event.target)) menu.hidden = true
  }, true)

  const toolButtons = new Map()
  for (const [id, label] of [['box', t('框选')], ['point', t('点选')]]) {
    const button = el('button', 'anno-tool', label)
    button.type = 'button'
    button.dataset.tool = id
    button.addEventListener('click', () => { tool = id; selectAnnotation(null) })
    toolButtons.set(id, button)
    toolbar.append(button)
  }
  const undoButton = el('button', 'anno-tool', t('撤销'))
  const redoButton = el('button', 'anno-tool', t('重做'))
  const deleteButton = el('button', 'anno-tool', t('删除'))
  const clearButton = el('button', 'anno-tool', t('清空'))
  undoButton.type = redoButton.type = deleteButton.type = clearButton.type = 'button'
  undoButton.addEventListener('click', undo)
  redoButton.addEventListener('click', redo)
  deleteButton.addEventListener('click', removeSelected)
  clearButton.addEventListener('click', clearAll)
  toolbar.append(el('div', 'anno-sep'), undoButton, redoButton, deleteButton, clearButton)
  const arrowOptions = el('div', 'anno-arrow-options')
  const snapLabel = el('label')
  const snap = el('input')
  snap.type = 'checkbox'
  snap.checked = snapEnabled
  snap.onchange = () => { snapEnabled = snap.checked }
  snapLabel.append(snap, t('吸附附近控件'))
  const cancel = el('button', 'anno-tool', t('取消'))
  cancel.onclick = () => selectAnnotation(selectedId)
  arrowOptions.append(snapLabel, cancel)
  toolbar.append(arrowOptions)

  const zoomBar = el('div', 'anno-zoom-bar')
  zoomBar.setAttribute('role', 'group')
  zoomBar.setAttribute('aria-label', t('画布缩放'))
  const zoomReadout = el('span', 'anno-zoom-readout', '100%')
  zoomReadout.title = t('重置视图（双击或按 0）')
  const zoomOutButton = el('button', 'anno-tool anno-zoom-step', '−')
  zoomOutButton.type = 'button'
  zoomOutButton.title = t('缩小')
  zoomOutButton.setAttribute('aria-label', t('缩小'))
  const zoomInButton = el('button', 'anno-tool anno-zoom-step', '+')
  zoomInButton.type = 'button'
  zoomInButton.title = t('放大')
  zoomInButton.setAttribute('aria-label', t('放大'))
  const zoomPresetButtons = new Map()
  for (const [preset, label, hint] of [[1, '100%', '100%'], [2, '200%', '200%'], [4, '400%', '400%'], ['fit', t('适应'), t('适应窗口（0）')]]) {
    const btn = el('button', 'anno-tool', label)
    btn.type = 'button'
    btn.dataset.zoom = String(preset)
    btn.title = hint
    btn.addEventListener('click', () => {
      if (preset === 'fit' || preset === 1) resetView()
      else zoomAroundCenter(preset)
    })
    btn.addEventListener('dblclick', event => {
      event.preventDefault()
      resetView()
    })
    zoomPresetButtons.set(preset, btn)
  }
  zoomReadout.addEventListener('click', () => resetView())
  zoomReadout.addEventListener('dblclick', event => { event.preventDefault(); resetView() })
  zoomOutButton.addEventListener('click', () => zoomAroundCenter(viewZoom / 1.25))
  zoomInButton.addEventListener('click', () => zoomAroundCenter(viewZoom * 1.25))
  zoomOutButton.addEventListener('dblclick', event => { event.preventDefault(); resetView() })
  zoomInButton.addEventListener('dblclick', event => { event.preventDefault(); resetView() })
  zoomBar.append(zoomReadout, zoomOutButton, zoomInButton, ...zoomPresetButtons.values())
  toolbar.append(zoomBar)

  function hasUnsavedChanges() {
    if (onSubmit || onVideoSave) return lastSubmission !== JSON.stringify(annotations)
    return annotations.length > 0 && !hasExported
  }

  function onBeforeUnload(event) {
    if (!closed && hasUnsavedChanges()) {
      event.preventDefault()
      event.returnValue = ''
    }
  }
  if (!browserAudioMutedByDefault()) addEventListener('beforeunload', onBeforeUnload)

  function close() {
    if (closed) return
    const shouldConfirm = (onSubmit || onVideoSave)
      ? lastSubmission !== JSON.stringify(annotations)
      : (!browserAudioMutedByDefault() && annotations.length > 0 && !hasExported)
    if (shouldConfirm && !confirm(t('有未保存的批注，确定放弃修改？'))) return
    closed = true
    resizeObserver?.disconnect()
    overlay.remove()
    document.removeEventListener('keydown', onKeydown)
    document.removeEventListener('keyup', onKeyup)
    removeEventListener('blur', clearSpacePan)
    removeEventListener('resize', onResize)
    removeEventListener('beforeunload', onBeforeUnload)
    onClose?.()
  }

  function snapshotHistory() {
    history.push(JSON.stringify(annotations))
    if (history.length > 40) history.shift()
    redoStack.length = 0
    hasExported = false
  }

  function undo() {
    const previous = history.pop()
    if (previous == null) return
    redoStack.push(JSON.stringify(annotations))
    if (redoStack.length > 40) redoStack.shift()
    hasExported = false
    inlineTextSnapshotted = false
    annotations = JSON.parse(previous)
    if (!annotations.some(item => item.id === selectedId)) selectedId = null
    if (!annotations.some(item => item.id === inlineId)) inlineId = null
    selectAnnotation(selectedId)
  }

  function redo() {
    const next = redoStack.pop()
    if (next == null) return
    history.push(JSON.stringify(annotations))
    if (history.length > 40) history.shift()
    hasExported = false
    inlineTextSnapshotted = false
    annotations = JSON.parse(next)
    if (!annotations.some(item => item.id === selectedId)) selectedId = null
    if (!annotations.some(item => item.id === inlineId)) inlineId = null
    selectAnnotation(selectedId)
  }

  function clearAll() {
    if (!annotations.length) return
    snapshotHistory()
    annotations = []
    selectAnnotation(null)
  }

  function removeSelected() {
    if (!selectedId) return
    snapshotHistory()
    annotations = annotations.filter(item => item.id !== selectedId)
    selectAnnotation(null)
  }

  function selectAnnotation(id, editText = false) {
    drawingArrow = false
    drag = null
    inlineTextSnapshotted = false
    selectedId = id
    inlineId = editText ? id : null
    showPanel(false)
    render()
    if (editText) noteInput.focus()
  }

  function add(annotation) {
    snapshotHistory()
    annotation.id = `a${++sequence}`
    annotation.text ||= ''
    annotations.push(annotation)
    selectAnnotation(annotation.id)
  }

  function anchorFor(annotation) {
    if (annotation.at) return annotation.at
    if (annotation.rect) {
      return { x: annotation.rect.x + annotation.rect.w / 2, y: annotation.rect.y + annotation.rect.h }
    }
    return { x: (annotation.from.x + annotation.to.x) / 2, y: (annotation.from.y + annotation.to.y) / 2 }
  }

  function placeInline() {
    const annotation = annotations.find(item => item.id === selectedId)
    noteInput.hidden = !inlineId || !annotation
    choices.hidden = !annotation || drawingArrow || !output.hidden
    if (!annotation || drawingArrow) return
    const text = annotation.text || ''
    if (noteInput.value !== text) noteInput.value = text
    const rect = stage.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const wrapRect = stageWrap.getBoundingClientRect()
    const width = Math.min(220, Math.max(160, rect.width * 0.28))
    const anchor = anchorFor(annotation)
    const x = anchor.x / W * rect.width
    const y = (H - anchor.y) / H * rect.height
    const below = y + (annotation.rect?.h || 0) / H * rect.height + 10
    const above = y - choices.offsetHeight - 10
    const visLeft = wrapRect.left - rect.left + 4
    const visRight = wrapRect.right - rect.left - 4
    const visTop = wrapRect.top - rect.top + 4
    const visBottom = wrapRect.bottom - rect.top - 4
    const inViewport = wrapRect.width > 0 && wrapRect.height > 0
      && x >= visLeft - 48 && x <= visRight + 48 && y >= visTop - 48 && y <= visBottom + 48
    const maxStageChoiceTop = Math.max(4, rect.height - choices.offsetHeight - 4)
    const maxChoiceTop = inViewport ? Math.max(visTop, Math.min(maxStageChoiceTop, visBottom - choices.offsetHeight)) : maxStageChoiceTop
    let actionTop = above >= visTop ? above : Math.min(below, maxChoiceTop)
    let actionLeft = x - choices.offsetWidth / 2
    if (annotation.type === 'arrow') {
      const up = annotation.to.y > annotation.from.y
      if (up && below + choices.offsetHeight < (inViewport ? Math.min(rect.height, visBottom) : rect.height)) actionTop = below
      if (up === (actionTop < y)) {
        actionLeft = annotation.to.x >= annotation.from.x ? x - choices.offsetWidth - 14 : x + 14
      }
    }
    const minChoiceLeft = inViewport ? Math.max(4, visLeft) : 4
    const maxChoiceLeft = Math.max(minChoiceLeft, inViewport
      ? Math.min(rect.width - choices.offsetWidth - 4, visRight - choices.offsetWidth)
      : rect.width - choices.offsetWidth - 4)
    choices.style.left = `${clamp(actionLeft, minChoiceLeft, maxChoiceLeft)}px`
    choices.style.top = `${actionTop}px`
    if (!inlineId) return
    noteInput.style.width = `${width}px`
    const minNoteLeft = inViewport ? Math.max(8, visLeft + 4) : 8
    const maxNoteLeft = Math.max(minNoteLeft, inViewport
      ? Math.min(rect.width - width - 8, visRight - width - 4)
      : rect.width - width - 8)
    noteInput.style.left = `${clamp(x + 16, minNoteLeft, maxNoteLeft)}px`
    const noteTop = actionTop < y ? below : actionTop + choices.offsetHeight + 6
    const noteH = Math.max(72, noteInput.offsetHeight || 72)
    const minNoteTop = inViewport ? Math.max(8, visTop + 4) : 8
    const maxNoteTop = Math.max(minNoteTop, inViewport
      ? Math.min(rect.height - noteH, visBottom - noteH - 4)
      : rect.height - 72)
    noteInput.style.top = `${clamp(noteTop, minNoteTop, maxNoteTop)}px`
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
      bubble.addEventListener('click', () => selectAnnotation(annotation.id, true))
      const anchor = anchorFor(annotation)
      const x = anchor.x / W * rect.width + 14
      let y = (H - anchor.y + (annotation.rect?.h || 0)) / H * rect.height + 8
      if (selectedId === annotation.id && !choices.hidden && Math.abs(choices.offsetTop - y) < 36) y = choices.offsetTop + choices.offsetHeight + 6
      bubble.style.maxWidth = `${maxWidth}px`
      bubble.style.left = `${clamp(x, 4, Math.max(4, rect.width - maxWidth - 4))}px`
      bubble.style.top = `${clamp(y, 4, Math.max(4, rect.height - 30))}px`
      textLayer.append(bubble)
    }
  }

  noteInput.addEventListener('input', () => {
    const annotation = annotations.find(item => item.id === inlineId)
    if (!annotation || annotation.text === noteInput.value) return
    if (!inlineTextSnapshotted) {
      snapshotHistory()
      inlineTextSnapshotted = true
      undoButton.disabled = !history.length
      redoButton.disabled = !redoStack.length
    }
    hasExported = false
    annotation.text = noteInput.value
    renderList()
    renderTextBubbles()
    renderPrompt()
  })
  noteInput.addEventListener('blur', () => {
    noteInput.style.zIndex = ''
    inlineTextSnapshotted = false
    inlineId = null
    noteInput.hidden = true
    renderTextBubbles()
  })
  noteInput.addEventListener('focus', () => {
    noteInput.style.zIndex = '4'
    renderTextBubbles()
  })

  function measureFitScale() {
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(stageWrap) : null
    const padX = style ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) : 0
    const padY = style ? (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) : 0
    const availW = stageWrap.clientWidth - padX
    const availH = stageWrap.clientHeight - padY
    if (availW > 0 && availH > 0) {
      fitScale = Math.min(availW / W, availH / H)
      return true
    }
    return false
  }

  function clampPan(stageW, stageH) {
    const wrapW = stageWrap.clientWidth
    const wrapH = stageWrap.clientHeight
    if (wrapW <= 0 || wrapH <= 0) return
    const keepX = Math.min(96, stageW * 0.5, wrapW * 0.5)
    const keepY = Math.min(96, stageH * 0.5, wrapH * 0.5)
    const limitX = Math.max(0, (wrapW + stageW) / 2 - keepX)
    const limitY = Math.max(0, (wrapH + stageH) / 2 - keepY)
    panX = clamp(panX, -limitX, limitX)
    panY = clamp(panY, -limitY, limitY)
  }

  function syncZoomUi() {
    zoomReadout.textContent = `${Math.round(viewZoom * 100)}%`
    zoomOutButton.disabled = viewZoom <= MIN_ZOOM + 1e-4
    zoomInButton.disabled = viewZoom >= MAX_ZOOM - 1e-4
    for (const [preset, btn] of zoomPresetButtons) {
      if (preset === 'fit') continue
      btn.classList.toggle('active', Math.abs(viewZoom - preset) < 0.005)
    }
  }

  function applyPanTransform() {
    stage.style.transform = (Math.abs(panX) >= 0.05 || Math.abs(panY) >= 0.05)
      ? `translate(${Math.round(panX * 10) / 10}px, ${Math.round(panY * 10) / 10}px)`
      : ''
  }

  function fitAnnotationStage() {
    if (measureFitScale()) {
      const stageW = Math.max(1, Math.round(W * fitScale * viewZoom))
      const stageH = Math.max(1, Math.round(H * fitScale * viewZoom))
      clampPan(stageW, stageH)
      stage.dataset.sized = 'true'
      stage.style.width = `${stageW}px`
      stage.style.height = `${stageH}px`
      applyPanTransform()
    }
    syncZoomUi()
  }

  function zoomAt(targetZoom, clientX, clientY) {
    const nextZoom = clamp(targetZoom, MIN_ZOOM, MAX_ZOOM)
    if (!measureFitScale()) {
      viewZoom = nextZoom
      syncZoomUi()
      return
    }
    const prevRect = stage.getBoundingClientRect()
    const nextW = Math.max(1, Math.round(W * fitScale * nextZoom))
    const nextH = Math.max(1, Math.round(H * fitScale * nextZoom))
    if (prevRect.width > 0 && prevRect.height > 0 && Number.isFinite(clientX) && Number.isFinite(clientY)) {
      const prevCenterX = prevRect.left + prevRect.width / 2
      const prevCenterY = prevRect.top + prevRect.height / 2
      panX += (clientX - prevCenterX) * (1 - nextW / prevRect.width)
      panY += (clientY - prevCenterY) * (1 - nextH / prevRect.height)
    }
    viewZoom = nextZoom
    onResize()
  }

  function zoomAroundCenter(targetZoom) {
    const wrapRect = stageWrap.getBoundingClientRect()
    if (wrapRect.width > 0 && wrapRect.height > 0) {
      zoomAt(targetZoom, wrapRect.left + wrapRect.width / 2, wrapRect.top + wrapRect.height / 2)
    } else {
      zoomAt(targetZoom)
    }
  }

  function resetView() {
    viewZoom = 1
    panX = 0
    panY = 0
    onResize()
  }

  function syncPanCursor() {
    if (spaceHeld) stageWrap.dataset.panReady = 'true'
    else delete stageWrap.dataset.panReady
    if (panDrag) stageWrap.dataset.panning = 'true'
    else delete stageWrap.dataset.panning
  }

  function clearSpacePan() {
    if (!spaceHeld && !panDrag) return
    spaceHeld = false
    panDrag = null
    syncPanCursor()
  }

  function onStageWheel(event) {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      const step = event.deltaMode === 1
        ? event.deltaY * 24
        : event.deltaMode === 2
          ? event.deltaY * 120
          : Math.abs(event.deltaY) >= 50
            ? Math.sign(event.deltaY) * Math.min(120, Math.abs(event.deltaY) * 0.65)
            : event.deltaY * 1.4
      zoomAt(viewZoom * Math.exp(-step * 0.0038), event.clientX, event.clientY)
      return
    }
    if (event.target === noteInput && noteInput.scrollHeight > noteInput.clientHeight) return
    if (viewZoom <= 1 && !panX && !panY) return
    event.preventDefault()
    const mult = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 120 : 1
    if (event.shiftKey && !event.deltaX) panX -= event.deltaY * mult
    else {
      panX -= event.deltaX * mult
      panY -= event.deltaY * mult
    }
    const rect = stage.getBoundingClientRect()
    clampPan(rect.width || W * fitScale * viewZoom, rect.height || H * fitScale * viewZoom)
    applyPanTransform()
    placeInline()
  }

  function onPanStart(event) {
    const isMiddle = event.button === 1
    const isSpaceDrag = event.button === 0 && spaceHeld
    if (!isMiddle && !isSpaceDrag) return
    event.preventDefault()
    event.stopPropagation()
    panDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origPanX: panX,
      origPanY: panY,
    }
    syncPanCursor()
    try { stageWrap.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer */ }
  }

  function onPanMove(event) {
    if (!panDrag || event.pointerId !== panDrag.pointerId) return
    event.preventDefault()
    panX = panDrag.origPanX + (event.clientX - panDrag.startX)
    panY = panDrag.origPanY + (event.clientY - panDrag.startY)
    const rect = stage.getBoundingClientRect()
    clampPan(rect.width || W * fitScale * viewZoom, rect.height || H * fitScale * viewZoom)
    applyPanTransform()
    placeInline()
  }

  function onPanEnd(event) {
    if (!panDrag || event.pointerId !== panDrag.pointerId) return
    try { stageWrap.releasePointerCapture?.(event.pointerId) } catch { /* synthetic pointer */ }
    panDrag = null
    syncPanCursor()
  }

  stageWrap.addEventListener('pointerenter', () => { pointerInStage = true })
  stageWrap.addEventListener('pointerleave', () => { pointerInStage = false })
  stageWrap.addEventListener('wheel', onStageWheel, { passive: false })
  stageWrap.addEventListener('pointerdown', onPanStart, true)
  stageWrap.addEventListener('pointermove', onPanMove)
  stageWrap.addEventListener('pointerup', onPanEnd)
  stageWrap.addEventListener('pointercancel', onPanEnd)
  stageWrap.addEventListener('auxclick', event => { if (event.button === 1) event.preventDefault() })

  function onResize() {
    fitAnnotationStage()
    paintOverlay()
    placeInline()
    renderTextBubbles()
  }
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null
  resizeObserver?.observe(stageWrap)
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
    if (drawingArrow) {
      updateArrow(point)
    } else if (tool === 'point') {
      const target = targetAt(point)
      add({ type: 'point', at: point, ...target })
      return
    } else drag = { start: point, current: point }
    try { svg.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer or unsupported host */ }
    renderPreview()
  }

  function updateArrow(point) {
    const annotation = annotations.find(item => item.id === selectedId)
    const r = annotation.rect
    const start = annotation.at || { x: r.x + r.w / 2, y: r.y + r.h / 2 }
    const hit = snapEnabled && pickReference(point, annotation.targetId, 14 * W / svg.getBoundingClientRect().width)
    drag = { start, current: hit?.point || point, hit }
  }

  function onPointerMove(event) {
    if (drawingArrow) updateArrow(pointOf(event))
    else if (drag) drag.current = pointOf(event)
    else return
    renderPreview()
  }

  function onPointerUp(event) {
    if (!drag || event.button !== 0 || !svg.hasPointerCapture(event.pointerId)) return
    if (drawingArrow) updateArrow(pointOf(event))
    const { start, current: end, hit } = drag
    drag = null
    try { svg.releasePointerCapture?.(event.pointerId) } catch { /* synthetic pointer or unsupported host */ }
    if (drawingArrow) {
      if (Math.hypot(end.x - start.x, end.y - start.y) < 3) { renderPreview(); return }
      snapshotHistory()
      const annotation = annotations.find(item => item.id === selectedId)
      Object.assign(annotation, { type: 'arrow', from: start, to: end, referenceId: hit?.id, includeReference: true })
      selectAnnotation(selectedId)
    } else if (tool === 'box') {
      const rect = normalizeRect(start, end)
      if (rect.w < 3 || rect.h < 3) { renderPreview(); return }
      const target = targetInRect(rect)
      add({ type: 'box', rect, ...target })
    }
    renderPreview()
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!menu.hidden) menu.hidden = true
      else if (drawingArrow || drag) selectAnnotation(selectedId)
      else if (document.activeElement === noteInput) noteInput.blur()
      else close()
      return
    }
    if (document.activeElement === noteInput && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      noteInput.blur()
      return
    }
    const tag = event.target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return
    if (event.code === 'Space' || event.key === ' ') {
      const onControl = event.target?.closest?.('button, summary, a')
      if (onControl && !pointerInStage) return
      event.preventDefault()
      if (!spaceHeld) {
        spaceHeld = true
        syncPanCursor()
      }
      return
    }
    if (event.key === '0' && !event.altKey) {
      event.preventDefault()
      resetView()
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeSelected() }
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase()
      if (key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
      } else if (key === 'y') {
        event.preventDefault()
        redo()
      } else if (key === '=' || key === '+') {
        event.preventDefault()
        zoomAroundCenter(viewZoom * 1.25)
      } else if (key === '-') {
        event.preventDefault()
        zoomAroundCenter(viewZoom / 1.25)
      }
    }
  }

  function onKeyup(event) {
    if (event.code === 'Space' || event.key === ' ') {
      if (spaceHeld) {
        spaceHeld = false
        syncPanCursor()
      }
    }
  }

  // Draw in screenshot coordinates. One unit of stroke stays legible at fit-to-window zoom.
  function paintMarks(ctx, unit, exporting) {
    ctx.lineJoin = ctx.lineCap = 'round'
    const ink = '#101c37'
    function outline(color, thickness) {
      ctx.strokeStyle = ink
      ctx.lineWidth = (thickness + 2.5) * unit
      ctx.stroke()
      ctx.strokeStyle = color
      ctx.lineWidth = thickness * unit
      ctx.stroke()
    }
    annotations.forEach((item, i) => {
      const selected = !exporting && selectedId === item.id
      const color = selected ? '#ffdb38' : '#42e4ff'
      const r = item.rect
      const x = r ? r.x : item.at.x
      const y = H - (r ? r.y + r.h : item.at.y)
      ctx.beginPath()
      if (r) ctx.rect(x, y, r.w, r.h)
      else ctx.arc(x, y, 9 * unit, 0, Math.PI * 2)
      ctx.fillStyle = `${color}25`
      ctx.fill()
      outline(color, selected ? 4 : 3)
      const radius = (i >= 99 ? 15 : 11) * unit
      const bx = clamp(x - radius, radius + unit, W - radius - unit)
      const by = clamp(y - radius, radius + unit, H - radius - unit)
      ctx.beginPath()
      ctx.arc(bx, by, radius, 0, Math.PI * 2)
      ctx.fillStyle = ink
      ctx.fill()
      ctx.strokeStyle = color
      ctx.lineWidth = 2 * unit
      ctx.stroke()
      ctx.font = `bold ${13 * unit}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#fff'
      ctx.fillText(String(i + 1), bx, by)
      if (item.type !== 'arrow' || (selected && drawingArrow)) return
      const { from, to } = item
      const dx = to.x - from.x, dy = to.y - from.y
      const length = Math.hypot(dx, dy)
      if (!length) return
      ctx.save()
      ctx.translate(to.x, H - to.y)
      ctx.rotate(Math.atan2(-dy, dx))
      const head = Math.min(length * 0.55, 16 * unit)
      ctx.beginPath()
      ctx.moveTo(-length, 0)
      ctx.lineTo(0, 0)
      ctx.lineTo(-head, -head * 0.55)
      ctx.moveTo(0, 0)
      ctx.lineTo(-head, head * 0.55)
      outline('#ff8945', 3)
      ctx.restore()
      const label = `${Math.round(dx)}, ${Math.round(dy)}`
      const midX = (from.x + to.x) / 2, midY = H - (from.y + to.y) / 2 - 14 * unit
      ctx.lineWidth = 3 * unit
      ctx.strokeStyle = ink
      ctx.strokeText(label, midX, midY)
      ctx.fillText(label, midX, midY)
    })
  }

  function paintOverlay() {
    const rect = stage.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const dpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1
    const idealW = rect.width * dpr
    const idealH = rect.height * dpr
    const cap = Math.min(1, MAX_SHAPE_BUFFER / Math.max(idealW, idealH, 1))
    shapes.width = Math.max(1, Math.round(idealW * cap))
    shapes.height = Math.max(1, Math.round(idealH * cap))
    const ctx = shapes.getContext('2d')
    if (!ctx) return
    ctx.scale(shapes.width / W, shapes.height / H)
    paintMarks(ctx, W / rect.width, false)
  }

  function paintNotes(ctx, unit) {
    const padding = 9 * unit, lineHeight = 20 * unit
    ctx.font = `600 ${14 * unit}px system-ui, sans-serif`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    const occupied = []
    annotations.forEach((item, i) => {
      if (!item.text?.trim()) return
      const lines = []
      let line = `${i + 1}. `
      for (const char of item.text.trim()) {
        if (char === '\n' || ctx.measureText(line + char).width > Math.min(300 * unit, W - 4 * padding)) {
          lines.push(line)
          line = ''
        }
        if (char !== '\n') line += char
      }
      lines.push(line)
      const w = Math.max(...lines.map(text => ctx.measureText(text).width)) + 2 * padding
      const h = lines.length * lineHeight + 2 * padding
      const anchor = anchorFor(item)
      const x = clamp(anchor.x - w / 2, padding, W - w - padding)
      const below = H - anchor.y + (item.rect?.h || 0) + 2 * padding
      const above = H - anchor.y - h - 2 * padding
      const fits = y => y >= padding && y + h <= H - padding && !occupied.some(b => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y)
      const y = [below, above, ...occupied.map(b => b.y + b.h + padding)].find(fits) ?? clamp(below, padding, H - h - padding)
      occupied.push({ x, y, w, h })
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, 7 * unit)
      ctx.fillStyle = '#101c37f5'
      ctx.fill()
      ctx.strokeStyle = '#42e4ff'
      ctx.lineWidth = unit
      ctx.stroke()
      ctx.fillStyle = '#fff'
      lines.forEach((text, n) => ctx.fillText(text, x + padding, y + padding + (n + 0.5) * lineHeight))
    })
  }

  function annotatedPng() {
    const canvas = el('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    ctx.scale(canvas.width / W, canvas.height / H)
    const unit = Math.max(1, Math.min(W / 1100, H / 620))
    paintMarks(ctx, unit, true)
    paintNotes(ctx, unit)
    return canvas.toDataURL('image/png')
  }

  function annotatedPngBase64() {
    try {
      if (!annotations.length || !image.naturalWidth || !image.naturalHeight) return undefined
      const url = annotatedPng()
      const prefix = 'data:image/png;base64,'
      return url.startsWith(prefix) && url.length > prefix.length ? url.slice(prefix.length) : undefined
    } catch {
      return undefined
    }
  }

  function downloadAnnotated() {
    if (!annotations.length) return
    const link = el('a')
    link.download = `qxqy-frame-${state.frame ?? 0}-annotated.png`
    link.href = annotatedPng()
    hasExported = true
    link.click()
  }

  function renderPreview() {
    preview.replaceChildren()
    if (!drag) return
    const { start, current } = drag
    if (!drawingArrow) {
      const r = normalizeRect(start, current)
      preview.append(svgEl('rect', { x: r.x, y: H - r.y - r.h, width: r.w, height: r.h, class: 'anno-draft' }))
    } else {
      if (drag.hit) {
        const b = drag.hit.bounds
        preview.append(svgEl('rect', { x: b.left, y: H - b.top, width: b.right - b.left, height: b.top - b.bottom, class: 'anno-reference' }))
        const name = svgEl('text', { x: b.left, y: Math.max(16, H - b.top - 8), class: 'anno-label' })
        name.textContent = treeNode(index, drag.hit.id).name
        preview.append(name)
      }
      preview.append(svgEl('line', {
        x1: start.x, y1: H - start.y, x2: current.x, y2: H - current.y,
        class: 'anno-draft anno-draft-arrow', 'marker-end': 'url(#anno-arrow)',
      }))
    }
  }

  function renderList() {
    editTab.textContent = `${t('批注')} (${annotations.length})`
    empty.hidden = !!annotations.length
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
      const labelText = `${type}  ${annotation.text?.trim() || target?.name || t('未绑定控件')}`
      item.append(badge, el('span', null, labelText))
      list.append(item)
    })
  }

  function renderDetail() {
    const annotation = annotations.find(item => item.id === selectedId)
    detail.hidden = !annotation
    detail.replaceChildren()
    if (!annotation) return
    if (drawingArrow) detail.append(el('div', 'anno-hint', t('在画面上点击落点，按 Esc 取消。')))
    const target = controlRef(index, annotation.targetId)
    const card = el('div', 'anno-card')
    const candidates = (annotation.candidates || []).filter(id => index.has(id))
    if (candidates.length <= 1) card.append(el('strong', null, target ? `${target.name}（${target.kind}）` : t('未绑定控件')))
    if (target) {
      const info = el('details', 'anno-meta')
      info.append(el('summary', null, t('控件详情')), el('span', null, target.path.join(' / ')),
        el('span', null, `runtimeId=${target.runtimeId}${target.prefabId ? `  prefabId=${target.prefabId}` : ''}`))
      if (target.authoringId) info.append(el('span', null, `authoringId=${target.authoringId}`))
      if (target.instantiated) info.append(el('span', 'anno-warn', t('运行期实例：请改模板或 Lua，不要直接 patch 此 Id')))
      card.append(info)
    }
    const at = Math.round(finite(state.time) * 1000) / 1000
    const pt = annotation.at || (annotation.rect
      ? { x: annotation.rect.x + annotation.rect.w / 2, y: annotation.rect.y + annotation.rect.h / 2 }
      : annotation.from)
    const assertion = target?.name
      ? { kind: 'control', at, name: target.name, field: 'visible', equals: target.visible !== false, visible: target.visible !== false }
      : { kind: 'hit', at, x: Math.round(finite(pt?.x) * 10) / 10, y: Math.round(finite(pt?.y) * 10) / 10, equals: null }
    const copyAssert = el('button', 'anno-tool', t('复制回放断言'))
    copyAssert.type = 'button'
    copyAssert.onclick = async () => {
      copyError.hidden = true
      try {
        await copyText(JSON.stringify(assertion))
        copyAssert.textContent = t('已复制')
      } catch (error) {
        reportCopyError(copyAssert, String(error))
      }
      setTimeout(() => { copyAssert.textContent = t('复制回放断言') }, 1800)
    }
    card.append(copyAssert)
    detail.append(card)

    if (candidates.length > 1) {
      const select = el('select', 'anno-select')
      select.setAttribute('aria-label', t('修改目标'))
      for (const id of candidates) {
        const ref = controlRef(index, id)
        if (!ref) continue
        const option = el('option', null, `${ref.name}（${ref.kind}）`)
        option.value = String(id)
        select.append(option)
      }
      select.value = String(annotation.targetId)
      select.addEventListener('change', () => {
        snapshotHistory()
        annotation.targetId = candidates[select.selectedIndex]
        if (annotation.referenceId === annotation.targetId) delete annotation.referenceId
        render()
      })
      card.prepend(select)
    }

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
        snapshotHistory()
        delete annotation.referenceId
        annotation.to = {
          x: annotation.from.x + finite(dx.value),
          y: annotation.from.y + finite(dy.value),
        }
        renderPrompt()
        paintOverlay()
        undoButton.disabled = false
        redoButton.disabled = true
        detail.querySelector('.anno-ref')?.remove()
      }
      dx.addEventListener('change', sync)
      dy.addEventListener('change', sync)
      dx.setAttribute('aria-label', 'ΔX')
      dy.setAttribute('aria-label', 'ΔY')
      row.append('X', dx, 'Y', dy, 'px')
      detail.append(row)
      const ref = controlRef(index, annotation.referenceId)
      if (ref) {
        const label = el('label', 'anno-ref')
        const checkbox = el('input')
        checkbox.type = 'checkbox'
        checkbox.checked = annotation.includeReference !== false
        checkbox.onchange = () => {
          snapshotHistory()
          annotation.includeReference = checkbox.checked
          undoButton.disabled = false
          redoButton.disabled = true
        }
        label.append(checkbox, `${t('提示词中注明参照')}  ${ref.name}`)
        detail.append(label)
      }
      const remove = el('button', 'anno-tool', t('移除箭头'))
      remove.onclick = () => {
        snapshotHistory()
        annotation.type = annotation.rect ? 'box' : 'point'
        delete annotation.from
        delete annotation.to
        delete annotation.referenceId
        selectAnnotation(selectedId)
      }
      detail.append(remove)
    }
  }

  function currentPrompt() {
    return buildAnnotationPrompt({ annotations, tree, scene, state, canvasWidth: W, canvasHeight: H })
  }

  function renderPrompt() {
    if (output.hidden) return
    const prompt = currentPrompt()
    const top = promptView.scrollTop
    promptView.textContent = annotations.length ? prompt.summary : t('添加批注后，这里会显示修改要求。')
    metadata.hidden = !annotations.length
    if (metadata.open) jsonView.textContent = `${prompt.markdown.slice(prompt.summary.length).trim()}\n\n${JSON.stringify(prompt.json, null, 2)}`
    promptView.scrollTop = top
  }

  function showThumb() {
    showPanel(true)
    if (!thumb.getAttribute('src')) thumb.src = dataUrl
    thumbPanel.hidden = false
    output.scrollTop = 0
  }

  function render() {
    for (const [id, button] of toolButtons) button.classList.toggle('active', !drawingArrow && id === tool)
    arrowOptions.hidden = !drawingArrow
    copyButton.disabled = !annotations.length
    renderPreview()
    undoButton.disabled = !history.length
    redoButton.disabled = !redoStack.length
    deleteButton.disabled = !selectedId
    clearButton.disabled = !annotations.length
    annotated.disabled = annotatedItem.disabled = copyAnnotated.disabled = copyItem.disabled = !annotations.length
    fitAnnotationStage()
    paintOverlay()
    renderList()
    renderDetail()
    renderPrompt()
    placeInline()
    renderTextBubbles()
  }

  function reportCopyError(button, reason) {
    button.textContent = t('复制失败')
    button.title = reason
    copyError.textContent = reason
    copyError.title = reason
    copyError.hidden = false
  }

  async function copyText(text, parent = document.body) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard.writeText unavailable')
      await navigator.clipboard.writeText(text)
    } catch (error) {
      const area = el('textarea', 'anno-copy-fallback')
      area.value = text
      parent.append(area)
      area.select()
      try {
        if (!document.execCommand('copy')) throw new Error('execCommand(copy) returned false')
      } catch (fallback) {
        throw new Error(`${error}; ${fallback}`)
      } finally { area.remove() }
    }
  }

  async function copyPrompt() {
    copyError.hidden = true
    copyButton.title = ''
    try {
      await copyText(currentPrompt().text)
      hasExported = true
      copyButton.textContent = t('已复制提示词')
    } catch (error) { reportCopyError(copyButton, String(error)) }
    setTimeout(() => { copyButton.textContent = t('复制提示词') }, 1800)
  }

  async function copyPng(withAnnotations = false) {
    const button = withAnnotations ? copyAnnotated : copyPngButton
    copyError.hidden = true
    if (!withAnnotations) showThumb()
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('clipboard image unavailable')
      const url = withAnnotations ? annotatedPng() : dataUrl
      const base64 = url.slice(url.indexOf(',') + 1)
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
      const blob = new Blob([bytes], { type: 'image/png' })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      hasExported = true
      button.textContent = t('已复制 PNG')
      button.title = ''
    } catch (error) {
      reportCopyError(button, `${error}  ${withAnnotations ? t('下载批注 PNG') : t('下载原图')}`)
    }
    setTimeout(() => { button.textContent = withAnnotations ? t('复制批注 PNG') : t('复制原图') }, 1800)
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
  svg.addEventListener('pointercancel', () => { drag = null; renderPreview() })
  image.addEventListener('load', onResize)
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('keyup', onKeyup)
  addEventListener('blur', clearSpacePan)
  showPanel(false)
  render()

  return { close, get annotations() { return annotations } }
}
