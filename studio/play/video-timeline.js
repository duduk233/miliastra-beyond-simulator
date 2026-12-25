import { buildAnnotationPrompt, resolveAnnotations } from './annotation.js'

// Keep the hit-test geometry and AI references. Intern individual controls so
// an animated cursor doesn't duplicate the entire UI every frame. The index
// is only needed while recording; Worker messages carry the plain data.
const indexes = new WeakMap()
const budget = 24 * 1024 * 1024
const FRAME_OVERHEAD_BYTES = 180

// Count frames on the joined output clock. Tolerate accumulated floating
// point error at exact frame boundaries (e.g. 18,000 steps at 60 Hz).
export function videoFrameCount(seconds, fps) {
  return Math.max(1, Math.ceil((seconds - 1e-9) * fps))
}

export function finalizeTimeline(track) {
  if (track) indexes.delete(track)
  return track
}

function storeLayout(track, tree, nodes, previous) {
  if (track.size >= budget || !nodes || !tree?.length) return -1
  let index = indexes.get(track)
  if (!index) indexes.set(track, index = new Map())
  const recordsBefore = track.records.length
  const sizeBefore = track.size
  let aborted = false
  function intern(value) {
    if (aborted || track.size >= budget) {
      aborted = true
      return -1
    }
    const text = JSON.stringify(value)
    const hit = index.get(text)
    if (hit !== undefined) return hit
    track.size += text.length * 2
    if (track.size >= budget) {
      aborted = true
      return -1
    }
    const id = track.records.push(text) - 1
    index.set(text, id)
    return id
  }
  function control({ id, name, kind, authoringId, prefabId, instantiated, active, visible, box,
    anchoredPositionX, anchoredPositionY, sizeDeltaX, sizeDeltaY, children, text, imageId }) {
    if (aborted) return [-1, []]
    const recordId = intern({ id, name, kind, authoringId, prefabId, instantiated, active, visible, box,
      anchoredPositionX, anchoredPositionY, sizeDeltaX, sizeDeltaY, text: text?.slice(0, 512), imageId })
    if (aborted) return [-1, []]
    return [recordId, (children || []).map(control)]
  }
  const encodedTree = tree.map(control)
  const encodedNodes = aborted ? [] : nodes.map(({ id, parent, z, name, kind, matrix, sourceWidth, sourceHeight }) =>
    intern({ id, parent, z, name, kind, matrix, sourceWidth, sourceHeight }))
  if (aborted) {
    track.records.length = recordsBefore
    track.size = Math.max(sizeBefore, budget)
    indexes.delete(track)
    return -1
  }
  const text = JSON.stringify([encodedTree, encodedNodes])
  if (track.layouts[previous] === text) return previous
  track.size += text.length * 2
  if (track.size >= budget) indexes.delete(track)
  return track.layouts.push(text) - 1
}

function compactTree(nodes) {
  const out = []
  for (const node of nodes || []) {
    if (node.active === false || node.visible === false) continue
    out.push({ ...node, children: compactTree(node.children) })
  }
  return out
}

function loadLayout(track, layout, compact = false) {
  if (layout < 0) return compact ? { tree: [] } : { tree: [], scene: { nodes: [] } }
  const [roots, nodes] = JSON.parse(track.layouts[layout])
  const read = id => JSON.parse(track.records[id])
  const control = ([id, children]) => ({ ...read(id), children: children.map(control) })
  const tree = roots.map(control)
  return compact ? { tree: compactTree(tree) } : { tree, scene: { nodes: nodes.map(read) } }
}

export function newTimeline() {
  return { frames: [], records: [], layouts: [], marks: [], markRevisions: {}, revision: 0, size: 0 }
}

export function addVideoFrame(track, at, snapshot) {
  const { scene, tree, time, frame, canvasId, canvasWidth, canvasHeight, playerCount, viewPlayerIndex, history } = snapshot
  const previous = track.frames.at(-1)
  let recent = (history || []).slice(-5).map(({ t, kind, payload }) => {
    if (kind === 'pointer') return { t, kind, payload: { type: String(payload.type).slice(0, 32), x: payload.x, y: payload.y } }
    if (kind === 'key') return { t, kind, payload: { typeName: String(payload.typeName).slice(0, 128) } }
    if (kind === 'view') return { t, kind, payload: { playerIndex: payload.playerIndex } }
    return { t, kind, ...(payload?.name ? { payload: { name: String(payload.name).slice(0, 128) } } : {}) }
  })
  if (previous && JSON.stringify(recent) === JSON.stringify(previous.recent)) recent = previous.recent
  if (previous && previous.frame === frame && previous.revision === scene?.revision &&
      previous.viewPlayerIndex === viewPlayerIndex && previous.recent === recent) return
  const layout = storeLayout(track, tree, scene?.nodes, previous?.layout)
  track.frames.push({ at, layout, revision: scene?.revision, frame, time, canvasId, canvasWidth, canvasHeight,
    playerCount, viewPlayerIndex, recent })
  track.size += FRAME_OVERHEAD_BYTES
  if (track.size >= budget) indexes.delete(track)
}

export function videoFrame(track, at, options = {}) {
  if (!Number.isFinite(at) || at < 0 || at > track.duration + .001) throw new Error('Invalid video time (seconds)')
  // WebM timestamps are milliseconds. Use one canonical key for the player,
  // AI (e.g. 1/60 s), frame lookup, edits and deletion, including the end.
  at = Math.round(Math.min(at, track.duration) * 1000) / 1000
  const row = track.frames.findLast(item => item.at <= at) || track.frames[0]
  if (!row) throw new Error('No recorded frame')
  const { layout, canvasWidth, canvasHeight, ...state } = row
  const compact = options?.compact === true
  const geometry = loadLayout(track, layout, compact)
  const mark = track.marks.find(m => m.at === at)
  return {
    ...geometry,
    canvasWidth,
    canvasHeight,
    state: { ...state, videoTime: at, paused: true },
    initial: mark?.annotations || [],
    revision: track.revision,
    ...(options?.includeImage === true && mark?.annotatedImage ? { data: Buffer.from(mark.annotatedImage, 'base64') } : {}),
  }
}

function validPngBase64(value) {
  if (typeof value !== 'string' || !value) return null
  const clean = value.startsWith('data:image/png;base64,') ? value.slice('data:image/png;base64,'.length) : value
  return clean.startsWith('iVBORw0KGgo') && clean.length <= 12_000_000 ? clean : null
}

export function markVideo(track, { at, annotations, revision, annotatedImage }) {
  if (!Number.isInteger(revision) || revision < 0 || revision > track.revision) {
    throw new Error('Video annotations changed. Reload before editing.')
  }
  const frame = videoFrame(track, at)
  at = frame.state.videoTime
  const key = String(at)
  if (revision !== track.revision) {
    const existing = track.marks.find(m => m.at === at)
    const lastModified = Math.max(
      existing ? (existing.updatedRevision ?? track.revision) : 0,
      track.markRevisions?.[key] ?? 0,
    )
    if (lastModified > revision) {
      throw new Error('Video annotations changed. Reload before editing.')
    }
  }
  const resolved = resolveAnnotations(frame, annotations)
  const marks = track.marks.filter(m => m.at !== at)
  const nextRevision = track.revision + 1
  if (resolved.length) {
    if (marks.length >= 100) throw new Error('Maximum 100 video markers')
    const { json } = buildAnnotationPrompt({ ...frame, annotations: resolved.map((item, i) => ({ ...item, id: `a${i+1}` })) })
    const cleanImage = validPngBase64(annotatedImage)
    marks.push({
      at,
      annotations: resolved,
      feedback: json,
      updatedRevision: nextRevision,
      ...(cleanImage ? { annotatedImage: cleanImage } : {}),
    })
  }
  const metaOnly = marks.map(({ annotatedImage: _img, ...rest }) => rest)
  const imageChars = marks.reduce((sum, m) => sum + (m.annotatedImage?.length || 0), 0)
  if (JSON.stringify(metaOnly).length > 2_000_000 || imageChars > 64_000_000) {
    throw new Error('Video annotations too large')
  }
  track.marks = marks.sort((a, b) => a.at - b.at)
  track.markRevisions ||= {}
  track.markRevisions[key] = nextRevision
  track.revision = nextRevision
  return nextRevision
}

export function drawClick(ctx, point, height) {
  if (!point) return
  ctx.save()
  ctx.beginPath(); ctx.arc(point.x, height - point.y, 16, 0, Math.PI * 2)
  ctx.fillStyle = '#ffc24766'; ctx.fill()
  ctx.lineWidth = 3; ctx.strokeStyle = '#fff4bc'; ctx.stroke()
  ctx.restore()
}
