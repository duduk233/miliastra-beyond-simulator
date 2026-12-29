import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { closeSync, mkdirSync, openSync, readSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createStudio } from '../index.js'
import { validateVideoLayouts } from '../play/video-layout.js'
import { catalogNeeds } from '../assets/catalog-sync.js'
import { resolveWorkspaceFile, resolveWorkspaceOutput } from './workspace.js'
import { localFont } from './local-font.js'
import { normalizeCase } from '../autotest/format.js'
import { replaySchedule } from '../autotest/clock.js'
import { validatePlayFps } from '../play/frame-rate.js'
import { markVideo, validateVideoMarks, videoFrame, addVideoFrame, newTimeline, videoFrameCount, finalizeTimeline, TRACK_BUDGET } from '../play/video-timeline.js'

const MAX_TIME = 300
const MAX_SEGMENTS = 1000
const MAX_ARCHIVED_JOBS = 3
const MAX_ARCHIVED_BYTES = 192 * 1024 * 1024

// Time completed batches in the host, independent of the viewing tab, the
// replay clock and status polling. Exclude worker startup from the projection.
function noteExportProgress(job, frames) {
  const now = performance.now()
  const { samples } = job.meter
  job.frames = frames
  job.meter.lastAt = now
  if (!samples.length || now - samples.at(-1).at >= 500) samples.push({ at: now, frames })
  while (samples.length > 2 && samples[1].at <= now - 15000) samples.shift()
}

function exportStats({ meter, frames, total, status, exportElapsedMs }) {
  const now = performance.now()
  const elapsedMs = exportElapsedMs ?? Math.round(now - meter.start)
  let framesPerSecond = null, remainingMs = null
  if (status === 'ready') {
    remainingMs = 0
    if (elapsedMs > 0) framesPerSecond = frames * 1000 / elapsedMs
  } else if (status === 'encoding' && frames < total) {
    const first = meter.samples[0]
    if (first && meter.lastAt - first.at >= 1000 && frames > first.frames) {
      const msPerFrame = (meter.lastAt - first.at) / (frames - first.frames)
      // A batch contains ten pictures. Do not count down through a stall.
      if (now - meter.lastAt < Math.max(15000, 30 * msPerFrame)) {
        framesPerSecond = 1000 / msPerFrame
        remainingMs = Math.ceil((total - frames) * msPerFrame)
      }
    }
  }
  return { elapsedMs, framesPerSecond, remainingMs }
}

function checkStart(time) {
  if (time >= MAX_TIME - 1e-9) throw new Error('Recording is limited to the first 300 seconds of play. Restart play to record again.')
}

function exportDuration(spec, fps, warnings) {
  if (spec.duration == null && !spec.updateDts) {
    let end = 0
    for (const e of spec.events) end = Math.max(end, e.t)
    for (const a of spec.asserts) end = Math.max(end, a.at || 0)
    return end + 1
  }
  if (spec.duration < 0) throw new Error('Expected a non-negative case.duration')
  // A recorded update can change the scene even after the last input. Include
  // its result on the next available frame, including a zero-dt final step.
  const clock = replaySchedule(spec)
  const tick = clock.timeAt(clock.lastUpdate)
  const lastFrame = Math.ceil((tick - 1e-9) * fps)
  // The last update can still be checked at the endpoint even when its
  // picture would need an extra frame beyond the export limit.
  if (lastFrame >= MAX_TIME * fps && Math.max(spec.duration ?? 0, tick) <= MAX_TIME + 1e-9) {
    warnings.push('The final update falls after the last picture at the 300 second limit.')
    return MAX_TIME
  }
  return Math.max(spec.duration ?? 0, (lastFrame + 1) / fps)
}

function mergeNeeds(target, source) {
  for (const [kind, ids] of Object.entries(source || {})) {
    if (!ids?.length) continue
    const set = target[kind] ??= new Set()
    for (const id of ids) set.add(id)
  }
}

async function preResolveExportCatalogs(host, archive, spec) {
  if (!host?.catalogs) return
  const merged = {}
  const probe = createStudio(archive, { workspacePath: host.activeWorkspacePath() })
  try {
    mergeNeeds(merged, catalogNeeds(probe.get()))
    probe.patch({ op: 'selectAsset', assetType: 'client-control-template' })
    mergeNeeds(merged, catalogNeeds(probe.get()))
    if (archive?.assets?.scripts?.length) {
      try {
        probe.playStart({
          replay: true,
          playerCount: spec.playerCount,
          viewPlayerIndex: spec.initialViewPlayerIndex,
          canvasId: spec.canvasId,
          language: spec.language,
          keyHintDevice: spec.keyHintDevice,
          playerSaves: spec.initialPlayerSaves,
        })
        mergeNeeds(merged, catalogNeeds(probe.playGet({ view: true, inspect: true, compact: true })))
      } catch {
        // Let the isolated encoding worker report mount or runtime errors normally.
      }
    }
  } finally {
    try { probe.playStop() } catch {}
  }
  const needs = {}
  for (const [kind, set] of Object.entries(merged)) {
    if (set.size) needs[kind] = [...set]
  }
  if (Object.keys(needs).length) {
    await host.catalogs.resolve({ needs })
  }
}

function normalizeBox(box) {
  if (!box || typeof box !== 'object') return null
  const out = {}
  for (const key of Object.keys(box).sort()) {
    const val = box[key]
    out[key] = typeof val === 'number' ? Math.round(val * 100) / 100 : val
  }
  return out
}

function indexFrameControls(tree) {
  const rows = []
  const root = { children: [], path: [] }
  const authored = new Map()
  function visit(nodes, parent) {
    for (const node of nodes || []) {
      if (!node || node.id == null) continue
      const label = node.name || node.kind || String(node.id)
      const row = { node, parent, children: [], path: [...parent.path, label], key: `${node.kind || ''}:${label}` }
      if (!node.instantiated && node.authoringId) {
        // Repeated template IDs cannot establish an instance's identity.
        authored.set(node.authoringId, authored.has(node.authoringId) ? null : row)
      }
      parent.children.push(row)
      rows.push(row)
      if (node.children?.length) visit(node.children, row)
    }
  }
  visit(tree, root)
  return { root, rows, authored }
}

function pairFrameControls(base, target) {
  function pair(left, right) {
    left.match = right
    right.match = left
  }
  pair(base.root, target.root)
  // Reserve strong matches across the whole tree first. A deleted Pic must
  // never claim the first surviving Pic merely because it was next in line.
  for (const [id, left] of base.authored) {
    const right = target.authored.get(id)
    if (left && right) pair(left, right)
  }
  const byId = new Map(target.rows.map(row => [row.node.id, row]))
  for (const left of base.rows) {
    const right = byId.get(left.node.id)
    if (!left.match && right && !right.match && left.key === right.key) pair(left, right)
  }
  // Across separate runs IDs can shift. Fall back to kind/name in traversal
  // order under the corresponding parent, even when layers share a name.
  for (const parent of [base.root, ...base.rows]) {
    if (!parent.match || !parent.children.some(row => !row.match)) continue
    const remaining = new Map()
    for (const row of parent.match.children) {
      if (row.match) continue
      if (!remaining.has(row.key)) remaining.set(row.key, [])
      remaining.get(row.key).push(row)
    }
    for (const group of remaining.values()) group.reverse()
    for (const row of parent.children) {
      if (row.match) continue
      const other = remaining.get(row.key)?.pop()
      if (other) pair(row, other)
    }
  }
  // Rank only the siblings that stayed together. Inserting, removing or
  // reparenting one control should not report a reorder on all its neighbours.
  for (const frame of [base, target]) {
    for (const row of frame.rows) {
      if (!row.match || row.parent.match !== row.match.parent) continue
      row.rank = row.parent.nextRank ?? 0
      row.parent.nextRank = row.rank + 1
    }
  }
}

export function diffControlTrees(baseTree, targetTree) {
  const base = indexFrameControls(baseTree)
  const target = indexFrameControls(targetTree)
  pairFrameControls(base, target)
  const changes = []
  for (const bRow of base.rows) {
    const tRow = bRow.match
    if (!tRow) {
      changes.push({
        change: 'removed',
        runtimeId: bRow.node.id,
        authoringId: bRow.node.authoringId ?? null,
        name: bRow.node.name || bRow.node.kind || String(bRow.node.id),
        kind: bRow.node.kind || '',
        path: bRow.path,
      })
      continue
    }
    const a = bRow.node
    const b = tRow.node
    const fields = {}
    if (bRow.parent.match !== tRow.parent) {
      fields.parentId = { before: bRow.parent.node?.id ?? null, after: tRow.parent.node?.id ?? null }
    } else if (bRow.rank !== tRow.rank) {
      fields.siblingOrder = { before: bRow.rank, after: tRow.rank }
    }
    const boxA = normalizeBox(a.box)
    const boxB = normalizeBox(b.box)
    if (JSON.stringify(boxA) !== JSON.stringify(boxB)) fields.box = { before: a.box ?? null, after: b.box ?? null }
    if ((a.text ?? null) !== (b.text ?? null)) fields.text = { before: a.text ?? null, after: b.text ?? null }
    if ((a.visible !== false) !== (b.visible !== false)) fields.visible = { before: a.visible !== false, after: b.visible !== false }
    if (Boolean(a.active) !== Boolean(b.active)) fields.active = { before: Boolean(a.active), after: Boolean(b.active) }
    if ((a.imageId ?? null) !== (b.imageId ?? null)) fields.imageId = { before: a.imageId ?? null, after: b.imageId ?? null }
    // Compare only fields recorded on both sides. Report a hidden parent
    // once; its descendants' derived visibility is available on frame reads.
    for (const key of ['imageSource', 'imageType', 'imageTypeAccess', 'luaImageType', 'imageIssue', 'primitive',
      'pressed', 'interactable', 'raycastTarget', 'acceptsPointer', 'showCursor', 'disableCursorEventPassthrough']) {
      if (key in a && key in b && a[key] !== b[key]) fields[key] = { before: a[key], after: b[key] }
    }
    if (Object.keys(fields).length) {
      changes.push({
        change: 'modified',
        baseRuntimeId: a.id,
        runtimeId: b.id,
        authoringId: b.authoringId ?? a.authoringId ?? null,
        name: b.name || a.name || b.kind || String(b.id),
        kind: b.kind || a.kind || '',
        path: tRow.path,
        fields,
      })
    }
  }

  for (const tRow of target.rows) {
    if (tRow.match) continue
    changes.push({
      change: 'added',
      runtimeId: tRow.node.id,
      authoringId: tRow.node.authoringId ?? null,
      name: tRow.node.name || tRow.node.kind || String(tRow.node.id),
      kind: tRow.node.kind || '',
      path: tRow.path,
    })
  }
  return changes
}

// A comparison can span two hosts. Feed each pair as it arrives so comparing
// many markers never needs to retain all the decoded trees at once.
export function createVideoComparison(base, target, at) {
  const times = at != null
    ? [Number(at)]
    : (base.markers?.length ? base.markers : [Math.min(base.duration, target.duration)])
  const samples = times.map(t => at != null ? [t, t] : [Math.min(t, base.duration), Math.min(t, target.duration)])
  const frames = []
  const allChanges = []
  let totalChanges = 0, skippedFrames = 0
  // Older Web hosts did not distinguish a missing layout from an empty tree.
  const available = frame => frame.state.controlsAvailable ?? (frame.tree.length > 0)
  function add(baseFrame, targetFrame) {
    const baseControlsAvailable = available(baseFrame)
    const targetControlsAvailable = available(targetFrame)
    const comparable = baseControlsAvailable && targetControlsAvailable
    if (!comparable) skippedFrames++
    const changes = comparable ? diffControlTrees(baseFrame.tree, targetFrame.tree) : []
    totalChanges += changes.length
    const canonicalAt = baseFrame.state.videoTime
    frames.push({
      at: canonicalAt,
      baseTime: baseFrame.state.time,
      targetTime: targetFrame.state.time,
      baseControlsAvailable,
      targetControlsAvailable,
      changes: changes.slice(0, 200),
      truncated: changes.length > 200,
    })
    for (const item of changes.slice(0, 500 - allChanges.length)) allChanges.push({ at: canonicalAt, ...item })
  }
  const result = () => ({
    baseVideoId: base.videoId,
    videoId: target.videoId,
    changed: totalChanges > 0 ? true : skippedFrames ? null : false,
    skippedFrames,
    totalChanges,
    frames,
    changes: allChanges,
  })
  return { samples, add, result }
}

export function diffVideoTracks(baseJob, targetJob, { at, markers } = {}) {
  const comparison = createVideoComparison({
    videoId: baseJob.videoId, duration: baseJob.track.duration,
    markers: Array.isArray(markers) ? markers : baseJob.track.marks.map(m => m.at),
  }, { videoId: targetJob.videoId, duration: targetJob.track.duration }, at)
  for (const [baseAt, targetAt] of comparison.samples) {
    comparison.add(videoFrame(baseJob.track, baseAt), videoFrame(targetJob.track, targetAt))
  }
  return comparison.result()
}

// A job owns a separate Worker, never the play lease or its player-save binding.
// Keep at most one active result per project, plus a bounded archive for streaming and diff.
export class PlayVideos {
  archived = new Map()

  archiveCurrentJob() {
    const job = this.job
    if (!job || job.status !== 'ready') return
    this.archived.delete(job.videoId)
    this.archived.set(job.videoId, job)
    const jobBytes = item => (item.data?.byteLength || 0) + (item.track?.size || 0)
    let totalBytes = 0
    for (const item of this.archived.values()) totalBytes += jobBytes(item)
    while (this.archived.size && (this.archived.size > MAX_ARCHIVED_JOBS || totalBytes > MAX_ARCHIVED_BYTES)) {
      const [oldestId, oldestJob] = this.archived.entries().next().value
      this.archived.delete(oldestId)
      totalBytes -= jobBytes(oldestJob)
    }
  }

  findReadyJob(videoId) {
    if (!videoId) return null
    if (this.job?.videoId === videoId && this.job.status === 'ready') return this.job
    const hit = this.archived.get(videoId)
    return hit?.status === 'ready' ? hit : null
  }

  mediaSource(videoId) {
    const job = this.findReadyJob(videoId)
    if (!job || !(job.data || job.filePath)) return null
    return {
      data: job.data,
      filePath: job.filePath,
      size: job.data?.length ?? job.bytes,
      etag: `"${job.videoId}"`,
      filename: `play-${job.videoId}.webm`,
    }
  }

  // The separate MCP process explicitly publishes one completed export to
  // Web. Only the generated filename can be opened, under the same workspace.
  importReview(workspace, { videoId, track, fps, warnings, bytes, exportStats: stats }) {
    if (typeof videoId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(videoId) ||
        !Array.isArray(track?.frames) || !track.frames.length || track.frames.length > 20000 ||
        !Array.isArray(track.records) || !Array.isArray(track.layouts) || !Number.isFinite(track.duration) || track.duration <= 0 ||
        !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 132 * 1024 * 1024 ||
        (stats != null && (!Number.isSafeInteger(stats.elapsedMs) || stats.elapsedMs < 0))) throw new Error('Invalid video review')
    validateVideoMarks(track)
    validateVideoLayouts(track)
    if (this.job?.videoId === videoId) return this.status()
    const outputFps = validatePlayFps(fps)
    const path = `recordings/${videoId}.webm`
    const file = resolveWorkspaceFile(workspace, path)
    const stat = statSync(file)
    if (!stat.isFile() || stat.size !== bytes || stat.size < 4) throw new Error('Video size changed')
    const header = Buffer.alloc(4)
    const fd = openSync(file, 'r')
    try {
      if (readSync(fd, header, 0, 4, 0) !== 4 || header.readUInt32BE(0) !== 0x1a45dfa3) throw new Error('Expected WebM')
    } finally {
      closeSync(fd)
    }
    finalizeTimeline(track)
    this.archiveCurrentJob()
    this.job = {
      videoId,
      track,
      status: 'ready',
      data: null,
      filePath: file,
      bytes: stat.size,
      path,
      fps: outputFps,
      warnings,
      frames: Math.round(track.duration * outputFps),
      exportElapsedMs: stats?.elapsedMs,
    }
    return this.status()
  }

  observe(args, snapshot) {
    const job = this.job
    if (job?.status !== 'live' || job.videoId !== args.videoId || !snapshot.scene) return
    const { scene } = snapshot
    let nodes = []
    if (job.track.size >= TRACK_BUDGET) {
      if (job.nodes?.size) job.nodes.clear()
    } else if (job.nodes) {
      if (scene.reset) job.nodes.clear()
      for (const id of scene.removed || []) job.nodes.delete(id)
      for (const node of scene.nodes || scene.changed || []) job.nodes.set(node.id, node)
      nodes = [...job.nodes.values()]
    }
    const at = args.videoTime
    if (Number.isFinite(at) && at >= 0 && at <= 3600 && job.frames < 216000 && at >= (job.track.frames.at(-1)?.at || 0)) {
      addVideoFrame(job.track, at, { ...snapshot, scene: { ...scene, nodes } })
      job.frames++
      return job.track.frames.length - 1
    }
  }

  abortLive() {
    if (this.starting?.op !== 'export') this.starting = null
    this.recording = null
    if (this.job?.status === 'live') {
      this.job.cancel?.()
      this.job = null
    }
  }

  cancelActive() {
    this.starting = null
    this.recording = null
    this.job?.cancel?.()
    this.job = null
  }

  dispose() {
    this.cancelActive()
    this.archived.clear()
  }

  status() {
    const job = this.job
    if (this.recording) return { status: this.recording.from == null ? 'paused' : 'recording',
      limit: MAX_TIME, warnings: this.recording.options.warnings }
    if (!job) return { status: 'idle' }
    const { videoId, status, frames, fps, total, error, path, warnings, track, data } = job
    return {
      videoId,
      status,
      frames,
      fps,
      total,
      ...(job.meter || job.exportElapsedMs != null ? { exportStats: exportStats(job) } : {}),
      error,
      path,
      warnings,
      bytes: data?.length ?? job.bytes,
      duration: track?.duration,
      revision: track?.revision,
      markers: track?.marks.map(m => m.at),
      ...(track ? { frameTimes: track.frames.length <= 20000 ? track.frames.map(f => f.at) : undefined } : {}),
      ...(track?.assertFailures?.length ? { assertFailures: track.assertFailures } : {}),
    }
  }

  async waitForEncoding(args, signal) {
    if (!(args?.wait === true || Number(args?.waitMs) > 0)) return this.status()
    const job = this.job
    if (job?.status !== 'encoding' || !job.done || signal?.aborted) return this.status()
    const timeoutMs = Math.min(30_000, Math.max(50, Number(args.waitMs) || 20_000))
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        job.waiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      signal?.addEventListener('abort', done, { once: true })
      // Short waits may expire thousands of times over a long export. A
      // handler chained to job.done would retain each request until the end.
      job.waiters.add(done)
    })
    return job === this.job ? this.status() : { status: 'idle' }
  }

  // Loading catalogs or reading the current play position can yield. Reserve
  // one slot before that happens; cancel/dispose invalidates the reservation.
  async startJob(host, args, signal) {
    if (this.starting || this.recording || ['live', 'encoding'].includes(this.job?.status)) throw new Error('A recording is already active')
    const token = this.starting = { op: args.op }
    const check = () => {
      if (this.starting !== token || signal?.aborted) throw new Error('Cancelled')
    }
    try {
      const { op, audio, clicks, markAsserts } = args
      if (op === 'export') {
        const spec = normalizeCase(args.case)
        const fps = validatePlayFps(args.fps ?? 30)
        const warnings = []
        const duration = args.duration ?? exportDuration(spec, fps, warnings)
        const archive = args.fromPlay && host.playArchive ? host.playArchive : host.studio.archiveData()
        await preResolveExportCatalogs(host, archive, spec)
        check()
        this.encode(host, { fps, audio, clicks, markAsserts, archive, warnings }, spec, [[0, duration]])
        return this.waitForEncoding(args, signal)
      }
      if (op === 'liveStart') {
        const fps = validatePlayFps(args.fps)
        const snapshot = await host.play('get', { driverId: args.driverId, inspect: true, view: true, compact: true }, signal)
        check()
        if (!snapshot.running || snapshot.preempted) throw new Error('Play session changed')
        const track = newTimeline()
        addVideoFrame(track, 0, snapshot)
        this.archiveCurrentJob()
        this.job = { videoId: randomUUID(), track, fps, frames: 1, status: 'live',
          nodes: new Map(snapshot.scene.nodes.map(node => [node.id, node])) }
      } else {
        if (!host.worker) throw new Error('Start play before recording')
        const state = await host.request('get', { compact: true }, signal)
        check()
        checkStart(state.time)
        const fps = validatePlayFps(args.fps ?? host.playFps)
        this.archiveCurrentJob()
        this.job = null
        this.recording = { from: state.time, segments: [], session: state.audio.sessionId,
          options: { fps, audio, clicks, archive: host.playArchive, warnings: [] } }
      }
      return this.status()
    } finally {
      if (this.starting === token) this.starting = null
    }
  }

  async request(host, args, signal, resolveExternalJob) {
    const { op, videoId } = args
    const job = this.job
    if (op === 'diff') {
      const lookup = id => this.findReadyJob(id) || resolveExternalJob?.(id) || null
      const baseJob = lookup(args.baseVideoId)
      if (!baseJob) throw new Error('Unknown or expired baseVideoId')
      const targetJob = lookup(videoId ?? job?.videoId)
      if (!targetJob) throw new Error('Unknown or expired videoId')
      return diffVideoTracks(baseJob, targetJob, { at: args.at, markers: args.markers })
    }
    if (videoId != null && videoId !== job?.videoId) throw new Error('Unknown or expired videoId')
    if (op === 'status') return this.waitForEncoding(args, signal)
    if (op === 'cancel') { this.cancelActive(); return this.status() }
    if (['start', 'export', 'liveStart'].includes(op)) return this.startJob(host, args, signal)
    if (op === 'liveEnd' && videoId && job?.status === 'live') {
      if (!Number.isFinite(args.duration) || args.duration <= 0 || args.duration > 3601) throw new Error('Invalid duration')
      // The renderer can skip a Worker frame while the encoder is busy. Only
      // associate the layouts actually presented to the recording surface.
      if (!Array.isArray(args.samples) || !args.samples.length || args.samples.length > 216000) throw new Error('Invalid recorded samples')
      let previous = 0
      job.track.frames = args.samples.map(([ms, row]) => {
        if (!Number.isSafeInteger(ms) || ms < previous || ms > args.duration*1000+1 || !Number.isSafeInteger(row) || !job.track.frames[row]) throw new Error('Invalid recorded frame')
        previous = ms
        return { ...job.track.frames[row], at: ms/1000 }
      })
      job.frames = job.track.frames.length
      job.track.duration = args.duration
      delete job.nodes
      finalizeTimeline(job.track)
      job.status = 'ready'
      job.warnings = job.track.size >= TRACK_BUDGET ? ['Control data budget reached; later frames support coordinate notes only.'] : []
      return this.status()
    }
    if (['pause', 'resume', 'stop'].includes(op)) {
      if (!host.worker) throw new Error('Start play before recording')
      const rec = this.recording
      const state = await host.request('get', { compact: true }, signal)
      if (!rec || rec !== this.recording || rec.session !== state.audio.sessionId) throw new Error('No recording for this session')
      if (op === 'resume') {
        if (rec.from != null) throw new Error('Recording is already running')
        checkStart(state.time)
        if (rec.segments.length >= MAX_SEGMENTS) throw new Error('1000 recording segments reached. Stop to export the recorded segments.')
        rec.from = state.time
      } else {
        const hasNewSegment = rec.from != null && state.time > rec.from
        if (op === 'stop' && !rec.segments.length && !hasNewSegment) {
          throw new Error('No play time recorded. Resume recording and advance play before stopping.')
        }
        if (hasNewSegment) {
          const time = Math.min(state.time, MAX_TIME)
          rec.segments.push([rec.from, time])
          rec.through = { sessionId:rec.session, time, frame:state.frame, historyCount:state.historyCount, fps:state.fps }
          if (state.time > MAX_TIME + 1e-9) rec.options.warnings.push('Recording trimmed at 300 seconds of play.')
        }
        rec.from = null
        if (op === 'stop') {
          const through = rec.through
          const { case: spec } = await host.request('history', { through }, signal)
          if (this.recording !== rec || rec.from != null || rec.through !== through) throw new Error('Recording changed before export')
          this.encode(host, rec.options, spec, rec.segments)
          this.recording = null
          return this.waitForEncoding(args, signal)
        }
      }
      return this.status()
    }
    if (job?.status === 'encoding' && ['save', 'show', 'frame', 'annotate', 'get', 'chunk'].includes(op)) {
      throw new Error(`Expected a ready videoId (currently encoding ${job.frames}/${job.total} frames; pass wait:true to status)`)
    }
    if (job?.status !== 'ready' || !videoId) throw new Error('Expected a ready videoId')
    if (!(job.data || job.filePath) && ['save', 'chunk', 'show'].includes(op)) throw new Error('Live video is only available in its browser window')
    if (op === 'show') return this.status()
    if (op === 'save') {
      if (!job.workspacePath && !job.path) throw new Error('workspace is not bound')
      const path = `recordings/${videoId}.webm`
      if (!job.path) {
        const target = resolveWorkspaceOutput(job.workspacePath, path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, job.data, { flag: 'wx' })
        job.path = path
        job.filePath = target
        job.bytes = job.data.length
      }
      return this.status()
    }
    if (op === 'chunk') {
      const totalBytes = job.data?.length ?? job.bytes ?? 0
      if (!Number.isSafeInteger(args.offset) || args.offset < 0 || args.offset >= totalBytes) throw new Error('Invalid video offset')
      if (job.data) {
        return { data: job.data.subarray(args.offset, args.offset + 512 * 1024).toString('base64') }
      }
      const length = Math.min(512 * 1024, totalBytes - args.offset)
      const buf = Buffer.allocUnsafe(length)
      const fd = openSync(job.filePath, 'r')
      let read = 0
      try {
        while (read < length) {
          const n = readSync(fd, buf, read, length - read, args.offset + read)
          if (n <= 0) break
          read += n
        }
      } finally {
        closeSync(fd)
      }
      return { data: buf.subarray(0, read).toString('base64') }
    }
    if (op === 'frame') return videoFrame(job.track, args.at, { compact: args.compact === true, includeImage: args.includeImage === true })
    if (op === 'annotate') { markVideo(job.track, args); return this.status() }
    if (op === 'get') return { ...this.status(), notes: job.track.marks.map(m => m.feedback) }
    throw new Error('Invalid video operation')
  }

  encode(host, options, spec, segments) {
    const fps = validatePlayFps(options.fps ?? 30)
    const end = segments.at(-1)?.[1]
    if (!Number.isFinite(end) || end <= 0 || end > MAX_TIME + 1e-9 || !Number.isFinite(spec.dt) || spec.dt < 1/240 || spec.dt > 1 ||
        segments.length > MAX_SEGMENTS || spec.events.length > 50000) throw new Error('Expected 0–300 seconds of play, dt 1/240–1, up to 50000 events')
    if (spec.updateDts?.length > MAX_TIME * 240) throw new Error('Video export supports at most 72000 recorded updates')
    const workspacePath = host.activeWorkspacePath()
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', execArgv: [], workerData: { localFont: localFont()?.data ?? null } })
    this.archiveCurrentJob()
    let resolveDone
    const done = new Promise((resolve) => { resolveDone = resolve })
    const job = this.job = {
      videoId: randomUUID(),
      workspacePath,
      status: 'encoding',
      fps,
      frames: 0,
      meter: { start: performance.now(), samples: [] },
      waiters: new Set(),
      warnings: options.warnings,
      total: videoFrameCount(segments.reduce((sum, [a, b]) => sum + (b-a), 0), fps),
      done,
    }
    // Dense 60 Hz scenes can take over ten minutes with a healthy encoder.
    // A stalled job still expires, and progress cannot extend the hard limit.
    const expire = () => finish('Video export timed out')
    const idleMs = 600_000
    let idle = setTimeout(expire, idleMs)
    const deadline = setTimeout(expire, 3_600_000)
    function finish(error, result) {
      if (job.status !== 'encoding') return
      clearTimeout(idle)
      clearTimeout(deadline)
      job.exportElapsedMs = Math.round(performance.now() - job.meter.start)
      delete job.meter
      delete job.cancel
      delete job.done
      if (error) Object.assign(job, { status: 'failed', error })
      else {
        finalizeTimeline(result.track)
        const buf = Buffer.from(result.data.buffer, result.data.byteOffset, result.data.length)
        Object.assign(job, result, { status: 'ready', data: buf, bytes: buf.length })
      }
      for (const notify of job.waiters) notify()
      delete job.waiters
      resolveDone()
      void worker.terminate()
    }
    job.cancel = () => finish('Cancelled')
    worker.on('message', msg => {
      if (job.status !== 'encoding') return
      if (msg.progress === undefined) return finish(msg.error, msg.value)
      if (Number.isSafeInteger(msg.progress) && msg.progress > job.frames && msg.progress <= job.total) {
        noteExportProgress(job, msg.progress)
        clearTimeout(idle)
        idle = setTimeout(expire, idleMs)
      }
    })
    worker.on('error', err => finish(err.message))
    worker.on('exit', code => finish(`Video worker exited (${code})`))
    try {
      worker.postMessage({
        action: 'encodeVideo',
        videoWorker: true,
        catalogs: host.catalogs?.since(),
        args: {
          archive: options.archive ?? host.studio.archiveData(),
          workspacePath,
          spec,
          segments,
          fps,
          warnings: options.warnings,
          audio: options.audio !== false,
          clicks: !!options.clicks,
          markAsserts: options.markAsserts,
        },
      })
    } catch (error) {
      finish(error.message || String(error))
      throw error
    }
    return this.status()
  }
}
