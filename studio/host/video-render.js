import { applyEvent } from '../autotest/runner.js'
import { replaySchedule } from '../autotest/clock.js'
import { evaluateAssert } from '../autotest/assert.js'
import { newTimeline, addVideoFrame, videoFrameCount, finalizeTimeline, TRACK_BUDGET } from '../play/video-timeline.js'
import { videoPipeline } from './video-pipeline.js'

function mapSimToVideoTime(simTime, segments) {
  let elapsed = 0
  for (const [start, end] of segments) {
    if (simTime <= start) return elapsed
    if (simTime <= end) return elapsed + (simTime - start)
    elapsed += end - start
  }
  return elapsed
}

export async function renderVideo(studio, { spec, fps, segments, audio, clicks, markAsserts, warnings: initialWarnings }, progress, catalogs) {
  const clock = replaySchedule(spec)
  const { events } = clock
  let revision, nodes
  const silent = { observe: false }
  const adapter = {
    pointer: (type, x, y, opts) => studio.playPointer(type, x, y, { ...opts, ...silent }),
    key: key => studio.playKey(key, silent),
    click: name => studio.playClick(name, silent),
    pause: () => studio.playPause(silent),
    resume: () => studio.playResume(silent),
    serverSet: (...a) => studio.playServerSet(...a, silent),
    serverSend: (...a) => studio.playServerSend(...a, silent),
    view: index => { revision = undefined; return studio.playSetView(index, silent) },
  }
  const dueAsserts = markAsserts === false ? [] : clock.asserts
  let assertIndex = 0
  let encoder = null
  try {
    const initial = studio.playStart({ replay: true, recordUpdates: spec.updateDts !== undefined ||
      spec.events.some(e => e.update !== undefined) || spec.asserts?.some(a => a.update !== undefined),
      playerCount: spec.playerCount, viewPlayerIndex: spec.initialViewPlayerIndex,
      canvasId: spec.canvasId, language: spec.language, keyHintDevice: spec.keyHintDevice, playerSaves: spec.initialPlayerSaves })
    if (initial.mountError) throw new Error(String(initial.mountError.message || initial.mountError))
    const warnings = new Set(initialWarnings), track = newTimeline()
    const frames = videoFrameCount(segments.reduce((n, [a, b]) => n + (b - a), 0), fps)
    encoder = videoPipeline(frames, catalogs, [initial.canvasWidth, initial.canvasHeight, fps, audio], warnings, progress)
    let tick = 0, event = 0, index = 0, snapshot, renderedRevision, player, hadClick, lastClick
    // Ask for each changed scene node once. The retained insertion order is
    // the same as sceneView's Map, including deletion and later reinsertion.
    // Control inspection stays independent (hidden cursor owners etc.).
    function observe() {
      const state = studio.playGet({ inspect: track.size < TRACK_BUDGET, view: true, compact: true, sceneRev: revision })
      const scene = state.scene
      if (scene.reset) nodes = new Map(scene.nodes.map(node => [node.id, node]))
      else {
        for (const id of scene.removed) nodes.delete(id)
        for (const node of scene.changed) nodes.set(node.id, node)
        state.scene = { revision: scene.revision, nodes: [...nodes.values()] }
      }
      revision = scene.revision
      return state
    }

    function checkDueAsserts(simTime) {
      if (assertIndex >= dueAsserts.length || dueAsserts[assertIndex].update > tick) return
      let fullSnap = null
      while (assertIndex < dueAsserts.length && dueAsserts[assertIndex].update <= tick) {
        const { row } = dueAsserts[assertIndex++]
        const snap = row.kind === 'hit'
          ? studio.playGet({ probe: { x: row.x, y: row.y }, compact: true })
          : (fullSnap ||= studio.playGet({ inspect: true }))
        const judged = evaluateAssert(row, snap)
        if (!judged.ok) {
          const videoAt = Math.round(mapSimToVideoTime(simTime, segments) * 1000) / 1000
          const detail = judged.message || (judged.expected !== undefined
            ? `${row.kind}: expected ${JSON.stringify(judged.expected)}, got ${JSON.stringify(judged.actual ?? null)}`
            : row.kind)
          ;(track.assertFailures ||= []).push({
            kind: row.kind,
            at: videoAt,
            simTime: row.at ?? 0,
            ...(row.update !== undefined ? { update:row.update } : {}),
            actual: judged.actual ?? null,
            expected: judged.expected ?? null,
            ...(judged.control && { control: judged.control }),
            message: detail,
          })
        }
      }
    }

    function advance(target) {
      while (clock.timeAt(tick) <= target + 1e-9) {
        const simTime = clock.timeAt(tick)
        if (tick) studio.playStep(clock.deltaAt(tick), silent)
        while (event < events.length && events[event].update <= tick) {
          const { row } = events[event++]
          applyEvent(adapter, row)
          if (clicks && row.kind === 'pointer' && ['down','click'].includes(row.payload?.type ?? row.type)) {
            lastClick = { at:simTime, point:row.payload ?? row }
          }
        }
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
          const until = Math.min(target, clock.timeAt(tick))
          const state = snapshot || studio.playGet({ compact: true })
          await encoder.mixUntil(state, cursor - clock.timeAt(tick - 1), until - offset)
          cursor = until
        }
      }
      while (index < limit) {
        const target = Math.max(start, offset + index / fps)
        if (audio) await mixTo(target)
        advance(target)
        // Once the track can only retain timeline positions, painting still
        // needs the scene but no longer needs a second full control tree.
        snapshot ||= observe()
        const { scene, canvasWidth, canvasHeight, viewPlayerIndex } = snapshot
        if (snapshot.effects.length) warnings.add('Offline video omits browser-only UI effect planes. Use live recording to capture them.')
        const point = lastClick && target - lastClick.at < .28 ? lastClick.point : null
        let frame = null
        if (!index || scene.revision !== renderedRevision || player !== viewPlayerIndex || point || hadClick) {
          frame = { scene, width: canvasWidth, height: canvasHeight, point }
          renderedRevision = scene.revision; player = viewPlayerIndex; hadClick = !!point
        }
        addVideoFrame(track, Math.round(index * 1000 / fps) / 1000, snapshot)
        await encoder.push(frame, index++)
      }
      if (audio) await mixTo(end)
      // Mixing consumes [start,end); assertion coverage of the endpoint
      // must not depend on the sound switch.
      advance(end)
    }
    if (!index) throw new Error('Empty recording')
    track.duration = index / fps
    if (track.size >= TRACK_BUDGET) warnings.add('Control data budget reached; later frames support coordinate notes only.')
    finalizeTimeline(track)
    return { data: await encoder.finish(), track, warnings: [...warnings], frames: index }
  } finally {
    try { studio.playStop() } catch {}
    await encoder?.dispose()
  }
}
