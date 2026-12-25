import { applyEvent } from '../autotest/runner.js'
import { evaluateAssert } from '../autotest/assert.js'
import { newTimeline, addVideoFrame, drawClick, videoFrameCount, finalizeTimeline } from '../play/video-timeline.js'
import { sharedImageAssets } from './image-assets.js'
import { renderScenePng } from '../host-png.js'
import { createWebm } from './video-encoder.js'

function mapSimToVideoTime(simTime, segments) {
  let elapsed = 0
  for (const [start, end] of segments) {
    if (simTime <= start) return elapsed
    if (simTime <= end) return elapsed + (simTime - start)
    elapsed += end - start
  }
  return elapsed
}

export async function renderVideo(studio, { spec, fps, segments, audio, clicks, markAsserts, warnings: initialWarnings }, progress) {
  const { dt, events = [] } = spec
  const silent = { observe: false }
  const adapter = {
    pointer: (type, x, y, opts) => studio.playPointer(type, x, y, { ...opts, ...silent }),
    key: key => studio.playKey(key, silent),
    click: name => studio.playClick(name, silent),
    pause: () => studio.playPause(silent),
    resume: () => studio.playResume(silent),
    serverSet: (...a) => studio.playServerSet(...a, silent),
    serverSend: (...a) => studio.playServerSend(...a, silent),
    view: index => studio.playSetView(index, silent),
  }
  const dueAsserts = Array.isArray(spec.asserts) && spec.asserts.length && markAsserts !== false
    ? spec.asserts.map(row => ({ ...row, at: Number(row.at || 0) })).sort((a, b) => a.at - b.at)
    : []
  let assertIndex = 0
  let encoder = null
  try {
    const initial = studio.playStart({ replay: true, playerCount: spec.playerCount, viewPlayerIndex: spec.initialViewPlayerIndex,
      canvasId: spec.canvasId, language: spec.language, keyHintDevice: spec.keyHintDevice, playerSaves: spec.initialPlayerSaves })
    if (initial.mountError) throw new Error(String(initial.mountError.message || initial.mountError))
    const warnings = new Set(initialWarnings), track = newTimeline()
    encoder = await createWebm(initial.canvasWidth, initial.canvasHeight, fps, audio, warnings)
    let tick = 0, event = 0, index = 0, snapshot, canvas, renderedRevision, player, hadClick

    function checkDueAsserts(simTime) {
      if (assertIndex >= dueAsserts.length || dueAsserts[assertIndex].at > simTime + 1e-9) return
      let fullSnap = null
      while (assertIndex < dueAsserts.length && dueAsserts[assertIndex].at <= simTime + 1e-9) {
        const row = dueAsserts[assertIndex++]
        const snap = row.kind === 'hit'
          ? studio.playGet({ probe: { x: row.x, y: row.y }, compact: true })
          : (fullSnap ||= studio.playGet({ inspect: row.kind === 'control' || row.kind === 'tree' || row.kind === 'lua' }))
        const judged = evaluateAssert(row, snap)
        if (!judged.ok) {
          const videoAt = Math.round(mapSimToVideoTime(simTime, segments) * 1000) / 1000
          const detail = judged.message || (judged.expected !== undefined
            ? `${row.kind}: expected ${JSON.stringify(judged.expected)}, got ${JSON.stringify(judged.actual ?? null)}`
            : row.kind)
          ;(track.assertFailures ||= []).push({
            kind: row.kind,
            at: videoAt,
            simTime: row.at,
            actual: judged.actual ?? null,
            expected: judged.expected ?? null,
            message: detail,
          })
        }
      }
    }

    function advance(target) {
      while (tick * dt <= target + 1e-9) {
        const simTime = tick * dt
        if (tick) studio.playStep(dt, silent)
        while (event < events.length && events[event].t <= simTime + 1e-9) applyEvent(adapter, events[event++])
        checkDueAsserts(simTime)
        tick++
        snapshot = null
      }
    }

    let elapsed = 0
    for (const [start, end] of segments) {
      const offset = start - elapsed
      elapsed += end - start
      const limit = videoFrameCount(elapsed, fps)
      // Cuts and game audio changes may fall between two encoded pictures.
      // Keep every audible interval, even if this segment has no picture.
      let cursor = start
      async function mixTo(target) {
        while (cursor < target - 1e-9) {
          advance(cursor)
          const until = Math.min(target, tick * dt)
          const state = snapshot || studio.playGet({ compact: true })
          await encoder.mixUntil(state, cursor - (tick - 1) * dt, until - offset)
          cursor = until
        }
      }
      while (index < limit) {
        const target = Math.max(start, offset + index / fps)
        if (audio) await mixTo(target)
        advance(target)
        snapshot ||= studio.playGet({ inspect: true, view: true, compact: true })
        const { scene, canvasWidth, canvasHeight, viewPlayerIndex } = snapshot
        if (snapshot.effects.length) warnings.add('Offline video omits browser-only UI effect planes. Use live recording to capture them.')
        const hitEvent = clicks && events.findLast(e => e.t <= target + 1e-9 && target - e.t < .28 && e.kind === 'pointer' && ['down', 'click'].includes(e.payload?.type ?? e.type))
        const point = hitEvent ? (hitEvent.payload ?? hitEvent) : null
        if (!canvas || scene.revision !== renderedRevision || player !== viewPlayerIndex || point || hadClick) {
          const assets = await sharedImageAssets().prepare(scene.nodes)
          for (const item of assets.warnings) warnings.add(`${item.imageId}: ${item.error}`)
          canvas = renderScenePng(scene, canvasWidth, canvasHeight, { ...assets, returnCanvas: true })
          if (point) drawClick(canvas.getContext('2d'), point, canvasHeight)
          renderedRevision = scene.revision; player = viewPlayerIndex; hadClick = !!point
        }
        addVideoFrame(track, Math.round(index * 1000 / fps) / 1000, snapshot)
        await encoder.push(canvas, index++)
        if (index % 10 === 0) progress(index)
      }
      if (audio) await mixTo(end)
      else advance(end)
    }
    if (!index) throw new Error('Empty recording')
    track.duration = index / fps
    if (track.size >= 24 * 1024 * 1024) warnings.add('Control data budget reached; later frames support coordinate notes only.')
    finalizeTimeline(track)
    return { data: await encoder.finish(), track, warnings: [...warnings], frames: index }
  } finally {
    encoder?.dispose?.()
    try { studio.playStop() } catch {}
  }
}
