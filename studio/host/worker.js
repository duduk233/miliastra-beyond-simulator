import { parentPort } from 'node:worker_threads'
import { createStudio } from '../index.js'
import { renderVideo } from './video-render.js'
import { installCatalogs } from '../assets/catalog-sync.js'
import { DEFAULT_PLAY_FPS, validatePlayFps } from '../play/frame-rate.js'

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
// Tool calls that advance time take the game away from a driving page.
const PREEMPTING_ACTIONS = new Set(['step', 'runCase'])
let lease = { owner: null, active: false, lastSeen: 0 }

function releaseLease() {
  if (!lease.active) return
  lease.active = false
  lastTick = performance.now()
  accumulator = 0
}

// Requests from a page carry its driverId. A page that lost the lease gets
// `preempted` and nothing else, so it can neither advance nor stop the game.
function leaseAllows(action, args) {
  const driverId = args.driverId
  if (driverId === undefined || driverId === null) {
    if (PREEMPTING_ACTIONS.has(action) && lease.owner !== null) {
      releaseLease()
      lease = { owner: null, active: false, lastSeen: 0 }
    }
    return true
  }
  return action === 'start' || action === 'attach' || String(driverId) === lease.owner
}

function frameDt(value) {
  const dt = Number(value)
  return Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_FRAME_DT) : 1 / fps
}

function scheduleClock() {
  if (clockTimer) clearInterval(clockTimer)
  clockTimer = clockMode === 'realtime' ? setInterval(tickClock, Math.floor(1000 / fps)) : null
}

function observeOptions(args = {}) {
  return {
    ...(args.inspect ? { inspect: true } : {}),
    ...(args.probe ? { probe: args.probe } : {}),
    ...(args.outlines ? { outlines: true } : {}),
    ...(args.logLimit ? { logLimit: args.logLimit } : {}),
    ...(args.view ? { view: true } : {}),
    ...(args.paint ? { paint: true } : {}),
    ...(args.compact ? { compact: true } : {}),
    ...(args.sceneRev !== undefined && args.sceneRev !== null ? { sceneRev: args.sceneRev } : {}),
    ...(args.sceneSessionId ? { sceneSessionId: args.sceneSessionId } : {}),
  }
}

function startOptions(args = {}) {
  const options = observeOptions(args)
  for (const key of ['canvasId', 'playerCount', 'viewPlayerIndex', 'language', 'keyHintDevice']) {
    if (args[key] !== undefined && args[key] !== null && args[key] !== '') options[key] = args[key]
  }
  return options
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

function run(action, args = {}) {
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
    lastTick = null
    accumulator = 0
    lease = args.driverId != null
      ? { owner: String(args.driverId), active: true, lastSeen: performance.now() }
      : { owner: null, active: false, lastSeen: 0 }
    const value = studio.playStart({
      ...startOptions(args),
      ...(args.playerSaves && typeof args.playerSaves === 'object' && !Array.isArray(args.playerSaves)
        ? { playerSaves: args.playerSaves }
        : {}),
    })
    lastTick = performance.now()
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
    lease = { owner: String(args.driverId), active: true, lastSeen: performance.now() }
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
    lease.lastSeen = performance.now()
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
    const value = studio.playStep(args.dt === undefined ? 1 / fps : args.dt, args.light ? { observe: false } : observeOptions(args))
    return args.light ? respond(args) : value
  }
  if (action === 'pointer') {
    const y = args.origin === 'top-left'
      ? studio.playGet({ compact: true }).canvasHeight - Number(args.y)
      : args.y
    studio.playPointer(args.type, args.x, y, { observe: false, deltaX: args.deltaX, deltaY: args.deltaY })
    return respond(args)
  }
  if (action === 'key') {
    studio.playKey(args.key ?? args.typeName, { observe: false })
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
    studio.playSetView(args.playerIndex ?? args.viewPlayerIndex, { observe: false })
    return respond(args)
  }
  if (action === 'serverGet') return studio.playServerGet(args.entityType, args.name)
  if (action === 'serverSet') return studio.playServerSet(args.entityType, args.name, args.value)
  if (action === 'serverSend') return studio.playServerSend(args.name, args.params || [], args.target || 'PlayerSelf')
  if (action === 'history') return studio.playHistory(1 / fps)
  if (action === 'saveCase') {
    const spec = args.case || args
    return studio.playSaveCase(spec, 1 / fps)
  }
  if (action === 'runCase') {
    const value = studio.playRunCase(args.case || args, {
      canvasId: args.canvasId,
      playerCount: args.playerCount,
      viewPlayerIndex: args.viewPlayerIndex,
    })
    // A replay replaces the live game and must not persist through this lease.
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

parentPort.on('message', async (message) => {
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
      const value = await renderVideo(isolated, args, progress => parentPort.postMessage({ progress }))
      parentPort.postMessage({ id, ok: true, value }, [value.data.buffer])
      return
    }
    const value = run(action, args)
    // Include the clock on all play snapshots, including light/input responses.
    const result = typeof value?.running === 'boolean' ? { ...value, clockMode, fps, audioMuted } : value
    parentPort.postMessage({ id, ok: true, value: result, error: null })
  } catch (error) {
    parentPort.postMessage({ id, ok: false, value: null, error: error?.message || String(error) })
  }
})
