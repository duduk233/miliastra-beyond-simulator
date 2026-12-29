import { parentPort, workerData } from 'node:worker_threads'
import { startVideoLane } from './video-pipeline.js'
import { normalizePlayerIndex } from 'qxqy-server'
import { createStudio } from '../index.js'
import { renderVideo } from './video-render.js'
import { installCatalogs } from '../assets/catalog-sync.js'
import { pointerNumber } from '../autotest/format.js'
import { DEFAULT_PLAY_FPS, validatePlayFps } from '../play/frame-rate.js'
import { mouseKeyEventName } from '../play/key-bindings.js'
import { observeOptions, startOptions, validatePlayObservation } from '../play/observation.js'

let studio = null
let ticking = false
let lastTick = null
let accumulator = 0
let clockMode = 'realtime'
let audioMuted = false
let fps = DEFAULT_PLAY_FPS
let clockTimer = null
// Host player-save collection is requested per session. Replays stay isolated:
// they neither load host progress nor export their result back to the host.
let collectSaves = false
let replaySession = false

// Web/DSH use a fixed-step wall clock. MCP defaults to manual: only explicit
// step / case replay advances Lua, including between observation requests.
const MAX_CATCHUP_SECONDS = 5 / 30

// A page that displays the game drives Lua itself: one `frame` per presented
// frame with the measured dt, like Unity Update and the device OnUpdate(dt).
// Only one page holds the lease; a newer start/attach takes it over. The
// Worker clock runs whenever no page drives: background tabs (the PC client
// keeps updating in the background, BGTICK v1), closed pages and tool-only play.
const LEASE_TIMEOUT_MS = 1000
// Upper bound for one presented frame, like Unity's default Time.maximumDeltaTime.
// Simulator policy: the device cap is unknown.
const MAX_FRAME_DT = 1 / 3
let lease = { owner: null, active: false, lastSeen: 0 }

// A reloaded document has lost DOM capture and its local held-key map. Keep
// only the outstanding edges actually delivered by the owning page. A tool
// can replace a press without taking over the clock, and replays can end held.
const pageKeyUps = new Set()
let pagePress = null

function trackKey(name, fromPage) {
  if (typeof name !== 'string') return
  if (name.endsWith('Down')) {
    const up = name.slice(0, -4) + 'Up'
    if (fromPage) pageKeyUps.add(up)
    else pageKeyUps.delete(up)
  } else if (name.endsWith('Up')) pageKeyUps.delete(name)
}

function trackPointer({ type, x, primaryAction, driverId }, y) {
  const down = type === 'down'
  if (primaryAction) trackKey(mouseKeyEventName(0, down ? 'Down' : 'Up'), driverId != null)
  if (down || (type === 'move' && pagePress)) {
    pagePress = down && driverId == null ? null : { x: Number(x), y: Number(y) }
  } else if (type === 'up' || type === 'cancel' || type === 'click') pagePress = null
}

function releasePageInputs() {
  // Same order as browser-input.releaseInputs(). Go through normal Studio
  // input so the cancellation and its exact update also survive saveCase.
  for (const up of pageKeyUps) studio.playKey(up, { observe: false })
  pageKeyUps.clear()
  if (pagePress) studio.playPointer('cancel', pagePress.x, pagePress.y, { observe: false })
  pagePress = null
}

function releaseLease() {
  if (!lease.active) return
  lease.active = false
  lastTick = performance.now()
  accumulator = 0
}

function revokeDriver() {
  if (lease.owner != null) studio?.releasePlayProfile(lease.owner)
  releaseLease()
  lease.owner = null
}

// Requests from a page carry its driverId. A page that lost the lease gets
// `preempted` and nothing else, so it can neither advance nor stop the game.
function leaseAllows(action, args) {
  const driverId = args.driverId
  return driverId == null || action === 'start' || action === 'attach' || String(driverId) === lease.owner
}

function frameDt(value) {
  const dt = Number(value)
  return Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_FRAME_DT) : 1 / fps
}

function scheduleClock() {
  if (clockTimer) clearInterval(clockTimer)
  clockTimer = clockMode === 'realtime' ? setInterval(tickClock, Math.floor(1000 / fps)) : null
}

// The page waits for the reply before presenting another frame. Charging Lua
// startup, replay or the synchronous scene clone against its lease can put
// unpresented 1/fps ticks in the recording. Observers never renew the lease.
function clockAfterReply(action, args) {
  const replaced = action === 'start' || action === 'runCase'
  if (replaced) {
    // Neither the old game's fractional tick nor time spent constructing the
    // new game belongs to the realtime clock at the returned endpoint.
    lastTick = performance.now()
    accumulator = 0
  }
  if (lease.active && args.driverId != null &&
      (replaced || action === 'attach' || action === 'frame' || action === 'view')) {
    lease.lastSeen = performance.now()
  }
}

function respond(args = {}) {
  return args.light
    ? { ...studio.playStatus() }
    : studio.playGet(observeOptions(args))
}

function exportedSaves() {
  if (!studio || !collectSaves || replaySession || typeof studio.playExportSaves !== 'function') return { saves: null }
  try {
    const saves = studio.playExportSaves()
    if (!saves || typeof saves !== 'object' || Array.isArray(saves)) return { saves: null }
    return { saves }
  } catch (error) {
    return { saves: null, warning: `局内存档导出失败：${error?.message || error}` }
  }
}

function tickClock() {
  if (!studio || ticking || clockMode !== 'realtime') return
  if (lease.active) {
    // A page that stops sending frames without releasing (crash, frozen tab)
    // hands the game back to the Worker instead of freezing it.
    if (performance.now() - lease.lastSeen > LEASE_TIMEOUT_MS) releaseLease()
    return
  }
  const status = studio.playStatus()
  if (!status.running || status.paused) {
    lastTick = null
    accumulator = 0
    return
  }
  const now = performance.now()
  if (lastTick === null) {
    lastTick = now
    return
  }
  ticking = true
  try {
    accumulator += Math.min(0.25, Math.max(0, (now - lastTick) / 1000))
    lastTick = now
    let steps = 0
    const dt = 1 / fps
    while (accumulator >= dt && steps < Math.ceil(fps * MAX_CATCHUP_SECONDS)) {
      studio.playStep(dt, { observe: false })
      accumulator -= dt
      steps += 1
    }
    if (accumulator > dt) accumulator = dt
  } finally {
    ticking = false
  }
}

const snapshotActions = new Set(['get', 'fps', 'step', 'pointer', 'key', 'click', 'pause', 'resume', 'view'])

function run(action, args = {}) {
  // The ownership check has already rejected stale pages. Validate before
  // touching held input or the clock; light responses only return status.
  if (args.profile !== undefined || action === 'start' || action === 'attach' || action === 'frame' || action === 'device' ||
      (!args.light && snapshotActions.has(action))) validatePlayObservation(args, action === 'get')
  if (action === 'start') {
    const requestedMode = args.clockMode ?? 'realtime'
    if (requestedMode !== 'manual' && requestedMode !== 'realtime') throw new Error('clockMode must be manual or realtime')
    const requestedFps = validatePlayFps(args.fps ?? DEFAULT_PLAY_FPS)
    if (studio) studio.playStop()
    studio = createStudio(args.archive || args.project, { workspacePath: args.workspacePath || '' })
    clockMode = requestedMode
    fps = requestedFps
    audioMuted = args.muteAudio === true
    collectSaves = args.collectSaves === true
    replaySession = false
    pageKeyUps.clear()
    pagePress = null
    const value = studio.playStart({
      ...startOptions(args),
      ...(args.playerSaves && typeof args.playerSaves === 'object' && !Array.isArray(args.playerSaves)
        ? { playerSaves: args.playerSaves }
        : {}),
    })
    lease = args.driverId != null
      ? { owner: String(args.driverId), active: true, lastSeen: 0 }
      : { owner: null, active: false, lastSeen: 0 }
    scheduleClock()
    return value
  }
  if (action === 'exportSaves') return exportedSaves()
  if (!studio) throw new Error('play session has not started')
  if (action === 'get') {
    // Observers between Worker ticks see the game at the current wall time.
    if (!lease.active) tickClock()
    return args.light ? respond(args) : studio.playGet(observeOptions(args))
  }
  if (action === 'attach') {
    if (args.driverId == null) throw new Error('attach requires driverId')
    tickClock()
    if (String(args.driverId) !== lease.owner) {
      if (lease.owner != null) studio.releasePlayProfile(lease.owner)
      releasePageInputs()
    }
    lease = { owner: String(args.driverId), active: true, lastSeen: 0 }
    return studio.playGet(observeOptions(args))
  }
  if (action === 'frame') {
    let dt = frameDt(args.dt)
    if (!lease.active) {
      // The owner resumes after a release or timeout. The Worker clock already
      // covered the gap, so catch it up to now and advance at most one interval:
      // the page measured that gap too and must not count it twice.
      tickClock()
      lease.active = true
      dt = Math.min(dt, 1 / fps)
    }
    const status = studio.playStatus()
    if (status.running && !status.paused) studio.playStep(dt, { observe: false })
    return studio.playGet(observeOptions(args))
  }
  if (action === 'release') {
    releaseLease()
    return respond({ light: true })
  }
  if (action === 'fps') {
    const requestedFps = validatePlayFps(args.fps)
    // Account for elapsed time at the old rate, retaining the fractional step.
    tickClock()
    fps = requestedFps
    scheduleClock()
    return respond(args)
  }
  if (action === 'step') {
    const dt = args.dt === undefined ? 1 / fps : args.dt
    if (!Number.isFinite(dt) || dt < 0) throw new TypeError('dt must be a finite non-negative number')
    if (args.driverId == null && lease.owner !== null) {
      releasePageInputs()
      revokeDriver()
    }
    const value = studio.playStep(dt, args.light ? { observe: false } : observeOptions(args))
    return args.light ? respond(args) : value
  }
  if (action === 'pointer') {
    let y = args.y
    if (args.origin === 'top-left') {
      const fromTop = pointerNumber(y, 'pointer.y')
      y = studio.playGet({ compact: true }).canvasHeight - fromTop
    }
    studio.playPointer(args.type, args.x, y, { observe: false, deltaX: args.deltaX, deltaY: args.deltaY, primaryAction: args.primaryAction })
    trackPointer(args, y)
    return respond(args)
  }
  if (action === 'key') {
    studio.playKey(args.key ?? args.typeName, { observe: false })
    trackKey(args.key ?? args.typeName, args.driverId != null)
    return respond(args)
  }
  if (action === 'click') {
    studio.playClick(args.name, { observe: false })
    return respond(args)
  }
  if (action === 'pause') {
    studio.playPause({ observe: false })
    lastTick = null
    accumulator = 0
    return respond(args)
  }
  if (action === 'resume') {
    studio.playResume({ observe: false })
    lastTick = performance.now()
    accumulator = 0
    return respond(args)
  }
  if (action === 'device') {
    return studio.playSetCanvas(args.canvasId, observeOptions(args))
  }
  if (action === 'view') {
    const { playerCount, viewPlayerIndex } = studio.playStatus()
    const next = normalizePlayerIndex(args.playerIndex ?? args.viewPlayerIndex, playerCount)
    if (next !== viewPlayerIndex && lease.owner != null) studio.releasePlayProfile(lease.owner)
    if (next !== viewPlayerIndex && (pagePress || pageKeyUps.size)) {
      releasePageInputs()
      // A tool switching seats mid-gesture cannot let that page's late DOM
      // releases reach the new player. Normal page switches drain first.
      if (args.driverId == null) revokeDriver()
    }
    studio.playSetView(next, { observe: false })
    return respond(args)
  }
  if (action === 'serverGet') return studio.playServerGet(args.entityType, args.name)
  if (action === 'serverSet') return studio.playServerSet(args.entityType, args.name, args.value)
  if (action === 'serverSend') return studio.playServerSend(args.name, args.params || [], args.target || 'PlayerSelf')
  if (action === 'history') return studio.playHistory(1 / validatePlayFps(args.through?.fps ?? fps), args.through)
  if (action === 'saveCase') {
    const spec = args.case || args
    return studio.playSaveCase(spec, 1 / fps)
  }
  if (action === 'runCase') {
    const value = studio.playRunCase(args.case || args, {
      canvasId: args.canvasId,
      keyHintDevice: args.keyHintDevice,
      playerCount: args.playerCount,
      viewPlayerIndex: args.viewPlayerIndex,
      recordUpdates: args.recordUpdates,
      stopAtUpdate: args.stopAtUpdate,
      pauseOnFailure: args.driverId != null,
    })
    // A replay replaces the live game and must not persist through this lease.
    pageKeyUps.clear()
    pagePress = null
    if (args.driverId == null) revokeDriver()
    replaySession = true
    return value
  }
  if (action === 'stop') {
    const exported = exportedSaves()
    const value = studio.playStop()
    studio = null
    lastTick = null
    accumulator = 0
    replaySession = false
    collectSaves = false
    lease = { owner: null, active: false, lastSeen: 0 }
    clearInterval(clockTimer)
    clockTimer = null
    return {
      ...value,
      ...(exported.saves ? { saves: exported.saves } : {}),
      ...(exported.warning ? { saveWarning: exported.warning } : {}),
    }
  }
  throw new Error(`unknown play action: ${action}`)
}

if (workerData?.painters || workerData?.codec) {
  if (workerData.catalogs) installCatalogs(workerData.catalogs)
  startVideoLane(parentPort, workerData)
} else parentPort.on('message', async (message) => {
  const { id, action, args = {} } = message || {}
  try {
    if (message.catalogs) {
      installCatalogs(message.catalogs)
      studio?.playRefreshAssets(message.catalogs)
    }
    if (!leaseAllows(action, args)) {
      parentPort.postMessage({ id, ok: true, value: { preempted: true }, error: null })
      return
    }
    if (action === 'encodeVideo' && !studio && message.videoWorker) {
      const isolated = createStudio(args.archive, { workspacePath: args.workspacePath })
      const value = await renderVideo(isolated, args, progress => parentPort.postMessage({ progress }), message.catalogs)
      parentPort.postMessage({ id, ok: true, value }, [value.data.buffer])
      return
    }
    const value = run(action, args)
    // Include the clock on all play snapshots, including light/input responses.
    const result = typeof value?.running === 'boolean' ? { ...value, clockMode, fps, audioMuted } : value
    parentPort.postMessage({ id, ok: true, value: result, error: null })
    clockAfterReply(action, args)
  } catch (error) {
    parentPort.postMessage({ id, ok: false, value: null, error: error?.message || String(error) })
  }
})
