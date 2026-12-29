import { buildAnnotationPrompt, resolveAnnotations } from './annotation.js'
import { VIDEO_LAYOUT_VERSION } from '../constants.js'
import { loadLayout, releaseLayoutIndex, storeLayout, TRACK_BUDGET } from './video-layout.js'

export { TRACK_BUDGET }
const FRAME_OVERHEAD_BYTES = 180

// Count frames on the joined output clock. Tolerate accumulated floating
// point error at exact frame boundaries (e.g. 18,000 steps at 60 Hz).
export function videoFrameCount(seconds, fps) {
  return Math.max(1, Math.ceil((seconds - 1e-9) * fps))
}

export function finalizeTimeline(track) {
  if (track) releaseLayoutIndex(track)
  return track
}

export function newTimeline() {
  return { layoutVersion: VIDEO_LAYOUT_VERSION, frames: [], records: [], layouts: [], motion: {},
    marks: [], markRevisions: {}, revision: 0, size: 0 }
}

export function addVideoFrame(track, at, snapshot) {
  const { scene, time, frame, update, canvasId, canvasWidth, canvasHeight, playerCount, viewPlayerIndex, history } = snapshot
  const previous = track.frames.at(-1)
  let recent = (history || []).slice(-5).map(({ t, update, kind, payload }) => {
    const row = { t, kind, ...(update !== undefined ? { update } : {}) }
    if (kind === 'pointer') return { ...row, payload: { type: String(payload.type).slice(0, 32), x: payload.x, y: payload.y,
      ...(payload.type === 'wheel' ? { deltaX: payload.deltaX, deltaY: payload.deltaY } : {}),
      ...(payload.primaryAction ? { primaryAction:true } : {}) } }
    if (kind === 'key') return { ...row, payload: { typeName: String(payload.typeName).slice(0, 128) } }
    if (kind === 'view') return { ...row, payload: { playerIndex: payload.playerIndex } }
    return { ...row, ...(payload?.name ? { payload: { name: String(payload.name).slice(0, 128) } } : {}) }
  })
  if (previous && JSON.stringify(recent) === JSON.stringify(previous.recent)) recent = previous.recent
  // A hidden cursor owner, a raycast switch or a reparented control can change
  // without a new painted scene. Only merge after checking the captured state.
  const before = track.size
  const layout = storeLayout(track, snapshot, previous?.layout)
  if (previous && previous.layout === layout && before === track.size && previous.update === update &&
      previous.frame === frame && previous.revision === scene?.revision &&
      previous.viewPlayerIndex === viewPlayerIndex && previous.recent === recent) return
  track.frames.push({ at, layout, sample: track.frames.length, revision: scene?.revision, frame, time,
    ...(update !== undefined ? { update } : {}), canvasId, canvasWidth, canvasHeight,
    playerCount, viewPlayerIndex, recent })
  track.size += FRAME_OVERHEAD_BYTES
  if (track.size >= TRACK_BUDGET) releaseLayoutIndex(track)
}

export function videoFrame(track, at, options = {}) {
  if (!Number.isFinite(at) || at < 0 || at > track.duration + .001) throw new Error('Invalid video time (seconds)')
  // WebM timestamps are milliseconds. Use one canonical key for the player,
  // AI (e.g. 1/60 s), frame lookup, edits and deletion, including the end.
  at = Math.round(Math.min(at, track.duration) * 1000) / 1000
  const row = track.frames.findLast(item => item.at <= at) || track.frames[0]
  if (!row) throw new Error('No recorded frame')
  const { layout, sample, canvasWidth, canvasHeight, ...state } = row
  const compact = options?.compact === true
  const { cursor, ...geometry } = loadLayout(track, layout, sample, compact)
  if (cursor) state.cursor = cursor
  const mark = track.marks.find(m => m.at === at)
  return {
    ...geometry,
    canvasWidth,
    canvasHeight,
    state: { ...state, videoTime: at, paused: true, controlsAvailable: layout >= 0 },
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

// Imported notes have already been resolved against the recorded scene.
// Validate the stored geometry without re-picking targets against today's UI.
function recordedAnnotation(item) {
  const point = p => Number.isFinite(p?.x) && Number.isFinite(p?.y)
  const rect = item?.rect
  const box = point(rect) && Number.isFinite(rect.w) && rect.w > 0 && Number.isFinite(rect.h) && rect.h > 0
  if (typeof item?.text !== 'string' || item.text.length > 4000 || !Array.isArray(item.candidates)) return false
  if (item.type === 'point') return point(item.at)
  if (item.type === 'box') return box
  return item.type === 'arrow' && point(item.from) && point(item.to) && (rect ? box : point(item.at))
}

export function validateVideoMarks({ marks, revision, markRevisions = {}, duration }) {
  const validRevision = v => Number.isSafeInteger(v) && v >= 0 && v <= revision
  const validTime = at => Number.isFinite(at) && at >= 0 && at === Math.round(Math.min(at, duration) * 1000) / 1000
  if (!validRevision(revision) || !Array.isArray(marks) || marks.length > 100 ||
      !markRevisions || typeof markRevisions !== 'object' || Array.isArray(markRevisions) ||
      Object.entries(markRevisions).some(([key, v]) => !validTime(Number(key)) || String(Number(key)) !== key || !validRevision(v))) {
    throw new Error('Invalid video review revisions')
  }
  let previous = -1
  for (const m of marks) {
    if (!validTime(m?.at) || m.at <= previous || (m.updatedRevision !== undefined && !validRevision(m.updatedRevision)) ||
        !Array.isArray(m.annotations) || m.annotations.length > 100 || !m.annotations.every(recordedAnnotation) ||
        (m.annotatedImage !== undefined && validPngBase64(m.annotatedImage) !== m.annotatedImage)) {
      throw new Error('Invalid video review marker')
    }
    previous = m.at
  }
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
