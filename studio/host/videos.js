import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { closeSync, mkdirSync, openSync, readSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createStudio } from '../index.js'
import { catalogNeeds } from '../assets/catalog-sync.js'
import { resolveWorkspaceFile, resolveWorkspaceOutput } from './workspace.js'
import { localFont } from './local-font.js'
import { normalizeCase } from '../autotest/format.js'
import { validatePlayFps } from '../play/frame-rate.js'
import { markVideo, videoFrame, addVideoFrame, newTimeline, videoFrameCount, finalizeTimeline } from '../play/video-timeline.js'

const MAX_TIME = 300
const MAX_SEGMENTS = 1000
const TRACK_BUDGET = 24 * 1024 * 1024
const MAX_ARCHIVED_JOBS = 3
const MAX_ARCHIVED_BYTES = 192 * 1024 * 1024

function checkStart(time) {
  if (time >= MAX_TIME - 1e-9) throw new Error('Recording is limited to the first 300 seconds of play. Restart play to record again.')
}

function exportDuration(spec, fps) {
  let end = 0
  for (const e of spec.events) end = Math.max(end, e.t)
  for (const a of spec.asserts) end = Math.max(end, a.at || 0)
  if (spec.duration == null) return end + 1
  if (spec.duration < 0) throw new Error('Expected a non-negative case.duration')
  // Include the last input even when saving immediately after it, or when
  // replay ticks and encoded samples land on different frame boundaries.
  const tick = Math.ceil((end - 1e-9) / spec.dt) * spec.dt
  const lastFrame = Math.ceil((tick - 1e-9) * fps)
  return Math.max(spec.duration, (lastFrame + 1) / fps)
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
  const pathCounts = new Map()
  function visit(nodes, parentPath) {
    for (const node of nodes || []) {
      if (!node || node.id == null) continue
      const label = node.name || node.kind || String(node.id)
      const path = [...parentPath, label]
      const basePathKey = `${node.kind || ''}:${path.join('/')}`
      const occ = pathCounts.get(basePathKey) || 0
      pathCounts.set(basePathKey, occ + 1)
      rows.push({
        node,
        path,
        authKey: !node.instantiated && node.authoringId ? `auth:${node.authoringId}` : null,
        idKey: `id:${node.id}:${node.kind || ''}`,
        pathKey: `path:${basePathKey}#${occ}`,
      })
      if (node.children?.length) visit(node.children, path)
    }
  }
  visit(tree, [])
  return rows
}

export function diffControlTrees(baseTree, targetTree) {
  const baseRows = indexFrameControls(baseTree)
  const targetRows = indexFrameControls(targetTree)
  const matchedTarget = new Set()
  const targetByAuth = new Map()
  const targetById = new Map()
  const targetByPath = new Map()
  for (const row of targetRows) {
    if (row.authKey && !targetByAuth.has(row.authKey)) targetByAuth.set(row.authKey, row)
    if (!targetById.has(row.idKey)) targetById.set(row.idKey, row)
    if (!targetByPath.has(row.pathKey)) targetByPath.set(row.pathKey, row)
  }

  const changes = []
  for (const bRow of baseRows) {
    let tRow = (bRow.authKey && targetByAuth.get(bRow.authKey)) || null
    if (!tRow || matchedTarget.has(tRow)) {
      const byId = targetById.get(bRow.idKey)
      if (byId && !matchedTarget.has(byId) && (byId.node.name || '') === (bRow.node.name || '')) tRow = byId
    }
    if (!tRow || matchedTarget.has(tRow)) {
      const byPath = targetByPath.get(bRow.pathKey)
      if (byPath && !matchedTarget.has(byPath)) tRow = byPath
    }
    if (!tRow || matchedTarget.has(tRow)) {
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
    matchedTarget.add(tRow)
    const a = bRow.node
    const b = tRow.node
    const fields = {}
    const boxA = normalizeBox(a.box)
    const boxB = normalizeBox(b.box)
    if (JSON.stringify(boxA) !== JSON.stringify(boxB)) fields.box = { before: a.box ?? null, after: b.box ?? null }
    if ((a.text ?? null) !== (b.text ?? null)) fields.text = { before: a.text ?? null, after: b.text ?? null }
    if ((a.visible !== false) !== (b.visible !== false)) fields.visible = { before: a.visible !== false, after: b.visible !== false }
    if (Boolean(a.active) !== Boolean(b.active)) fields.active = { before: Boolean(a.active), after: Boolean(b.active) }
    if ((a.imageId ?? null) !== (b.imageId ?? null)) fields.imageId = { before: a.imageId ?? null, after: b.imageId ?? null }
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

  for (const tRow of targetRows) {
    if (matchedTarget.has(tRow)) continue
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

export function diffVideoTracks(baseJob, targetJob, { at, markers } = {}) {
  const baseTrack = baseJob.track
  const targetTrack = targetJob.track
  const times = at != null
    ? [Number(at)]
    : (Array.isArray(markers) && markers.length
        ? markers
        : (baseTrack.marks.length
            ? baseTrack.marks.map(m => m.at)
            : [Math.min(baseTrack.duration, targetTrack.duration)]))
  const frames = []
  const allChanges = []
  for (const requestedAt of times) {
    const baseAt = at != null ? requestedAt : Math.min(requestedAt, baseTrack.duration)
    const targetAt = at != null ? requestedAt : Math.min(requestedAt, targetTrack.duration)
    const baseFrame = videoFrame(baseTrack, baseAt)
    const targetFrame = videoFrame(targetTrack, targetAt)
    const changes = diffControlTrees(baseFrame.tree, targetFrame.tree)
    const canonicalAt = baseFrame.state.videoTime
    frames.push({
      at: canonicalAt,
      baseTime: baseFrame.state.time,
      targetTime: targetFrame.state.time,
      changes: changes.slice(0, 200),
      truncated: changes.length > 200,
    })
    for (const item of changes) {
      if (allChanges.length < 500) allChanges.push({ at: canonicalAt, ...item })
    }
  }
  const totalChanges = frames.reduce((sum, f) => sum + f.changes.length, 0)
  return {
    baseVideoId: baseJob.videoId,
    videoId: targetJob.videoId,
    changed: totalChanges > 0,
    totalChanges,
    frames,
    changes: allChanges,
  }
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
  importReview(workspace, { videoId, track, fps, warnings, bytes }) {
    if (typeof videoId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(videoId) ||
        !Array.isArray(track?.frames) || !track.frames.length || track.frames.length > 20000 ||
        !Array.isArray(track.records) || !Array.isArray(track.layouts) || !Array.isArray(track.marks) || !Number.isFinite(track.duration) ||
        !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 132 * 1024 * 1024) throw new Error('Invalid video review')
    if (this.job?.videoId === videoId) return this.status()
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
      fps: validatePlayFps(fps),
      warnings,
      frames: Math.round(track.duration * fps),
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
    this.recording = null
    if (this.job?.status === 'live') {
      this.job.cancel?.()
      this.job = null
    }
  }

  cancelActive() {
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
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      signal?.addEventListener('abort', done, { once: true })
      void job.done.then(done)
    })
    return this.status()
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
    if (['start', 'export', 'liveStart'].includes(op) && (this.recording || job?.status === 'encoding' || job?.status === 'live')) throw new Error('A recording is already active')
    if (op === 'liveStart') {
      const snapshot = await host.play('get', { driverId: args.driverId, inspect: true, view: true, compact: true }, signal)
      if (!snapshot.running || snapshot.preempted) throw new Error('Play session changed')
      const track = newTimeline()
      addVideoFrame(track, 0, snapshot)
      this.archiveCurrentJob()
      this.job = { videoId: randomUUID(), track, fps: validatePlayFps(args.fps), frames: 1, status: 'live',
        nodes: new Map(snapshot.scene.nodes.map(node => [node.id, node])) }
      return this.status()
    }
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
    if (op === 'export') {
      const spec = normalizeCase(args.case)
      const { audio, clicks, markAsserts } = args
      const fps = validatePlayFps(args.fps ?? 30)
      const duration = args.duration ?? exportDuration(spec, fps)
      const archive = args.fromPlay && host.playArchive ? host.playArchive : host.studio.archiveData()
      await preResolveExportCatalogs(host, archive, spec)
      this.encode(host, { fps, audio, clicks, markAsserts, archive }, spec, [[0, duration]])
      return this.waitForEncoding(args, signal)
    }
    if (['start', 'pause', 'resume', 'stop'].includes(op)) {
      if (!host.worker) throw new Error('Start play before recording')
      const state = await host.request('get', { compact: true }, signal)
      if (op === 'start') {
        checkStart(state.time)
        const fps = validatePlayFps(args.fps ?? host.playFps)
        this.archiveCurrentJob()
        this.job = null
        this.recording = { from: state.time, segments: [], session: state.audio.sessionId,
          options: { fps, audio: args.audio, clicks: args.clicks, archive: host.playArchive, warnings: [] } }
      } else {
        const rec = this.recording
        if (!rec || rec.session !== state.audio.sessionId) throw new Error('No recording for this session')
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
            rec.segments.push([rec.from, Math.min(state.time, MAX_TIME)])
            if (state.time > MAX_TIME + 1e-9) rec.options.warnings.push('Recording trimmed at 300 seconds of play.')
          }
          rec.from = null
          if (op === 'stop') {
            const { case: spec } = await host.request('history', {}, signal)
            this.encode(host, rec.options, normalizeCase(spec), rec.segments)
            this.recording = null
            return this.waitForEncoding(args, signal)
          }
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
    this.archiveCurrentJob()
    const workspacePath = host.activeWorkspacePath()
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', execArgv: [], workerData: { localFont: localFont()?.data ?? null } })
    let resolveDone
    const done = new Promise((resolve) => { resolveDone = resolve })
    const job = this.job = {
      videoId: randomUUID(),
      workspacePath,
      status: 'encoding',
      fps,
      frames: 0,
      warnings: options.warnings,
      total: videoFrameCount(segments.reduce((sum, [a, b]) => sum + (b-a), 0), fps),
      done,
    }
    const timer = setTimeout(() => finish('Video export timed out'), 600_000)
    function finish(error, result) {
      if (job.status !== 'encoding') return
      clearTimeout(timer)
      delete job.cancel
      delete job.done
      if (error) Object.assign(job, { status: 'failed', error })
      else {
        finalizeTimeline(result.track)
        const buf = Buffer.from(result.data.buffer, result.data.byteOffset, result.data.length)
        Object.assign(job, result, { status: 'ready', data: buf, bytes: buf.length })
      }
      resolveDone()
      void worker.terminate()
    }
    job.cancel = () => finish('Cancelled')
    worker.on('message', msg => {
      if (msg.progress) job.frames = msg.progress
      else finish(msg.error, msg.value)
    })
    worker.on('error', err => finish(err.message))
    worker.on('exit', code => finish(`Video worker exited (${code})`))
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
    return this.status()
  }
}
