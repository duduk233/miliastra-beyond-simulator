import { BrowserAudioPlayer } from './audio-player.js'
import { installCatalogs } from '../assets/catalog-sync.js'
import { browserAudioMutedByDefault } from './audio-policy.js'
import { createBrowserInput, PLAY_MOVE_THROTTLE_MS, stagePoint } from './browser-input.js'
import { DEFAULT_PLAY_FPS, validatePlayFps } from './frame-rate.js'
export { keyEventName } from './key-bindings.js'
export { PLAY_MOVE_THROTTLE_MS, stagePoint }

export const PLAY_POLL_INTERVAL_MS = Math.floor(1000 / DEFAULT_PLAY_FPS)
export const PLAY_PAUSED_POLL_MS = 250
// Upper bound for one presented frame's dt; the Worker applies the same cap.
export const PLAY_MAX_FRAME_DT = 1 / 3
// A due frame is sent on the closest display refresh, up to this much early,
// so 30 FPS on a 144/160 Hz display averages 30 rather than rounding down.
const FRAME_SLACK_MS = 4
// A hidden page sends no frames but stays open; this heartbeat keeps hosts that
// stop idle Workers (Web editor: 15 minutes) from ending its background game.
// Browsers still run timers at least once a minute in background tabs.
export const PLAY_HIDDEN_HEARTBEAT_MS = 60_000

function defaultFrameScheduler() {
  if (typeof requestAnimationFrame === 'function') {
    return { request: callback => requestAnimationFrame(callback), cancel: id => cancelAnimationFrame(id) }
  }
  return { request: callback => setTimeout(() => callback(performance.now()), 4), cancel: id => clearTimeout(id) }
}

function newDriverId() {
  return globalThis.crypto?.randomUUID?.() || `driver-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

const fpsStorageKey = 'qxqy-play-fps'
function browserStorage() {
  if (typeof window !== 'undefined' && !globalThis.process?.versions?.node) return globalThis.localStorage
  return Object.getOwnPropertyDescriptor(globalThis, 'localStorage')?.value ?? null
}
function preferredFps() {
  try { return validatePlayFps(Number(browserStorage()?.getItem(fpsStorageKey))) }
  catch { return DEFAULT_PLAY_FPS }
}

/**
 * Shared browser play loop used by the DSH standalone page and local Web preview.
 * While visible and active, the page drives the game: each due display refresh
 * sends one `frame` with the measured dt and renders its compact scene delta.
 * Worker semantics stay in studio/host/worker.js, including the single-driver
 * lease: a newer page or a tool that starts or steps play preempts this one.
 */
export function createPlaySession({ renderer, api, onSnapshot, onStatus, onError, onAudioStatus, onPreempted, audio, frameObserver,
  audioMuted, isActive, isInputActive, keyInputEnabled = true, frameScheduler = defaultFrameScheduler(),
  driverId = newDriverId() } = {}) {
  const agentMuted = audioMuted ?? (typeof window !== 'undefined' && browserAudioMutedByDefault())
  audio ||= typeof window !== 'undefined' ? new BrowserAudioPlayer({ onStatus: onAudioStatus, muted: agentMuted }) : null
  if (typeof window !== 'undefined') audio?.bindUnlock(window)
  let generation = 0
  let snapshot = null
  let running = false
  let driving = false
  let frameHandle = null
  let frameInFlight = false
  let lastFrameAt = null
  let nextFrameAt = 0
  let leased = false
  let idle = false
  let preempted = false
  let heartbeat = null
  let fps = preferredFps()
  let sceneRev = 0
  let catalogRevision = 0
  let hasAppliedScene = false
  let appliedCanvasWidth = 0
  let appliedCanvasHeight = 0
  let switchingView = false
  let viewSeq = 0

  const input = createBrowserInput({
    act,
    getGeneration: () => generation,
    getSnapshot: () => snapshot,
    isRunning: () => running,
    isSwitchingView: () => switchingView,
    isActive,
    isInputActive,
    keyInputEnabled,
  })

  function emitError(error) {
    if (onError) onError(error)
  }

  function syncFps(value) {
    if (value === undefined) return
    const next = validatePlayFps(value)
    if (fps === next) return
    fps = next
    if (lastFrameAt !== null) nextFrameAt = lastFrameAt + 1000 / fps
    try { browserStorage()?.setItem(fpsStorageKey, String(fps)) } catch { /* Session-only if storage is blocked. */ }
  }

  const withDriver = (args = {}) => ({ ...args, driverId })

  async function setFps(value) {
    const next = validatePlayFps(value)
    if (running) return act('fps', { fps: next })
    syncFps(next)
  }

  async function applyScene(next, { freshAudio = false } = {}) {
    const current = generation
    if (next?.catalogs) {
      installCatalogs(next.catalogs)
      catalogRevision = next.catalogRevision
    }
    snapshot = next
    running = next?.running !== false
    if (next?.paused === true && lastFrameAt !== null) {
      nextFrameAt = lastFrameAt + PLAY_PAUSED_POLL_MS
      lastFrameAt = null
    }
    syncFps(next?.fps)
    audio?.sync(next, { fresh: freshAudio })
    if (next?.scene && next.scene.format === 'tree-v1') {
      const scene = next.scene
      if (scene.reset) sceneRev = 0
      const sizeChanged = !hasAppliedScene || next.canvasWidth !== appliedCanvasWidth || next.canvasHeight !== appliedCanvasHeight
      if (scene.reset || scene.changed?.length || scene.removed?.length || sizeChanged || renderer.retiredTextKeys?.size) {
        await renderer.applyScene(scene, next.canvasWidth, next.canvasHeight)
        if (current !== generation) return
        hasAppliedScene = true
        appliedCanvasWidth = next.canvasWidth
        appliedCanvasHeight = next.canvasHeight
      }
      sceneRev = scene.revision || sceneRev
    } else if (Array.isArray(next?.paint)) {
      await renderer.render(next.paint, next.canvasWidth, next.canvasHeight)
      if (current !== generation) return
      hasAppliedScene = true
      appliedCanvasWidth = next.canvasWidth
      appliedCanvasHeight = next.canvasHeight
    }
    if (current !== generation) return
    if (!isActive || isActive()) renderer.syncEffects?.(next)
    if (onSnapshot) await onSnapshot(next)
  }

  function sceneArgs(args = {}) {
    return withDriver({ ...args, view: true, sceneRev, compact: true,
      ...(catalogRevision ? { catalogRevision } : {}),
      ...(snapshot?.audio?.sessionId ? { sceneSessionId: snapshot.audio.sessionId } : {}) })
  }

  function failPlay(error) {
    running = false
    stopPolling()
    audio?.reset()
    renderer.resetEffects?.()
    emitError(error)
  }

  // Another page, or a tool that started or stepped play, now owns the game.
  // Exit without stopping it; the page can only take it back with start/attach.
  function handlePreempted() {
    if (preempted) return
    preempted = true
    leased = false
    void input.releaseInputs(false)
    generation++
    running = false
    switchingView = false
    frameInFlight = false
    stopDriving()
    audio?.reset()
    renderer.resetEffects?.()
    if (onPreempted) onPreempted()
  }

  // One-shot observation without advancing Lua (the frame loop is the driver).
  async function poll() {
    if (!running) return
    const current = generation
    try {
      const next = await api('get', sceneArgs())
      if (current !== generation) return
      if (next?.preempted) return handlePreempted()
      await applyScene(next)
    } catch (error) {
      if (current === generation) failPlay(error)
    }
  }

  async function sendFrame(dt) {
    const current = generation
    frameInFlight = true
    try {
      const observe = frameObserver?.()
      const start = observe && performance.now()
      const next = await api('frame', sceneArgs({ dt }))
      const received = observe && performance.now()
      if (current !== generation) return
      if (next?.preempted) return handlePreempted()
      leased = true
      await applyScene(next)
      if (observe && current === generation) observe(next, received - start, performance.now() - received)
    } catch (error) {
      if (current === generation) failPlay(error)
    } finally {
      if (current === generation) frameInFlight = false
    }
  }

  function pageHidden() {
    return typeof document !== 'undefined' && document.hidden === true
  }

  function scheduleFrame() {
    if (frameHandle !== null || !driving || !running || preempted) return
    frameHandle = frameScheduler.request(onDisplayFrame)
  }

  function onDisplayFrame(now) {
    frameHandle = null
    if (!driving || !running || preempted) return
    scheduleFrame()
    const inactive = isActive && !isActive()
    if (inactive || pageHidden()) {
      if (!idle) {
        idle = true
        releaseLease()
        if (inactive) { audio?.reset(); renderer.resetEffects?.() }
      }
      return
    }
    idle = false
    if (frameInFlight || switchingView) return
    if (snapshot?.paused === true) {
      lastFrameAt = null
      if (nextFrameAt > 0 && now < nextFrameAt - FRAME_SLACK_MS) return
      nextFrameAt = (nextFrameAt <= 0 || now - nextFrameAt > PLAY_PAUSED_POLL_MS ? now : nextFrameAt) + PLAY_PAUSED_POLL_MS
      void sendFrame(1 / fps)
      return
    }
    const interval = 1000 / fps
    if (lastFrameAt !== null && now < nextFrameAt - FRAME_SLACK_MS) return
    // One Lua update per presented frame with the measured dt, like Unity
    // Update and the device OnUpdate(dt). A slow response just makes the next
    // frame's dt larger; it never sends catch-up steps.
    const dt = lastFrameAt === null ? 1 / fps : Math.min(PLAY_MAX_FRAME_DT, Math.max(0, now - lastFrameAt) / 1000)
    nextFrameAt = (lastFrameAt === null || now - nextFrameAt > interval ? now : nextFrameAt) + interval
    lastFrameAt = now
    void sendFrame(dt)
  }

  // Hand the clock back to the Worker: hidden tabs keep running like the PC client.
  function releaseLease() {
    lastFrameAt = null
    if (!leased || preempted) return
    leased = false
    const current = generation
    void Promise.resolve(api('release', withDriver())).then(value => {
      if (current === generation && value?.preempted) handlePreempted()
    }, () => {})
  }

  function stopHeartbeat() {
    if (heartbeat !== null) clearInterval(heartbeat)
    heartbeat = null
  }

  function startHeartbeat() {
    if (heartbeat !== null || !driving || !running || preempted) return
    heartbeat = setInterval(() => {
      if (!driving || !running || preempted) return stopHeartbeat()
      const current = generation
      void Promise.resolve(api('release', withDriver())).then(value => {
        if (current === generation && value?.preempted) handlePreempted()
      }, () => {})
    }, PLAY_HIDDEN_HEARTBEAT_MS)
  }

  function onVisibilityChange() {
    if (pageHidden()) { releaseLease(); startHeartbeat() }
    else { stopHeartbeat(); lastFrameAt = null; scheduleFrame() }
  }
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisibilityChange)

  function stopDriving() {
    driving = false
    stopHeartbeat()
    if (frameHandle !== null) frameScheduler.cancel(frameHandle)
    frameHandle = null
    lastFrameAt = null
    nextFrameAt = 0
  }

  function startPolling() {
    if (driving || preempted) return
    driving = true
    idle = false
    scheduleFrame()
  }

  function stopPolling() {
    stopDriving()
    releaseLease()
    if (isActive && !isActive()) { audio?.reset(); renderer.resetEffects?.() }
  }

  // Input reaches the Worker immediately and shows on the next frame; an extra
  // frame here would run Lua twice in one display refresh.
  function pollSoon() {
    if (snapshot?.paused) nextFrameAt = 0
    scheduleFrame()
  }

  function reset() {
    // These transitions replace or terminate the Worker; never carry held
    // browser keys into the next session. Blur/toggle/view release live keys.
    void input.releaseInputs(false)
    generation++
    audio?.reset()
    renderer.resetEffects?.()
    switchingView = false
    running = false
    sceneRev = 0
    hasAppliedScene = false
    appliedCanvasWidth = 0
    appliedCanvasHeight = 0
    // The next start/device/attach/stop supersedes the lease; no release here.
    stopDriving()
    leased = false
    frameInFlight = false
    idle = false
  }

  async function act(action, args, { allowInactive = false } = {}) {
    if (preempted) return null
    if (!allowInactive && isActive && !isActive()) return null
    const current = generation
    try {
      const value = await api(action, withDriver({ light: true, ...(args || {}) }))
      if (current !== generation || !running) return value
      if (value?.preempted) { handlePreempted(); return null }
      syncFps(value?.fps)
      if (value && typeof value === 'object' && value.frame !== undefined) {
        if (snapshot) {
          snapshot = {
            ...snapshot,
            ...(value.running !== undefined ? { running: value.running } : {}),
            ...(value.paused !== undefined ? { paused: value.paused } : {}),
            ...(value.levelTimePaused !== undefined ? { levelTimePaused: value.levelTimePaused } : {}),
            frame: value.frame,
            ...(value.time !== undefined ? { time: value.time } : {}),
            ...(value.fps !== undefined ? { fps: value.fps } : {}),
          }
        }
        if (onStatus) onStatus(value)
      }
      pollSoon()
      return value
    } catch (error) {
      if (current === generation) emitError(error)
      return null
    }
  }

  function playbackArgs(args = {}) {
    // A display driver sends measured frame times and can change FPS in place.
    // The last FPS setting cannot reconstruct the earlier input batches.
    args = { ...args, fps: args.fps ?? fps, recordUpdates: args.recordUpdates ?? true }
    if (!audio || args.muteAudio != null) return args
    if (audio.audioChoice === 'on') return { ...args, muteAudio: false }
    if (audio.audioChoice === 'off' || audio.muted) return { ...args, muteAudio: true }
    return args
  }

  // start/device/attach are explicit takeovers: this page becomes the driver.
  async function start(args = {}) {
    reset()
    preempted = false
    args = playbackArgs(args)
    audio?.unlock()
    const current = generation
    sceneRev = 0
    const next = await api('start', withDriver({ view: true, compact: true, ...args }))
    if (current !== generation) return next
    await applyScene({ ...next, running: true }, { freshAudio: true })
    if (current !== generation) return next
    running = true
    leased = true
    stopDriving()
    startPolling()
    return next
  }

  async function attach() {
    // Reconnect a reloaded browser to the existing worker without restarting
    // the game, changing its player, or resuming a paused session.
    await input.releaseInputs()
    reset()
    preempted = false
    const current = generation
    sceneRev = 0
    const next = await api('attach', withDriver({ view: true, compact: true, sceneRev: 0 }))
    if (current !== generation) return next
    await applyScene(next)
    if (current !== generation) return next
    leased = true
    if (running) startPolling()
    return next
  }

  async function device(args = {}) {
    reset()
    preempted = false
    args = playbackArgs(args)
    const current = generation
    sceneRev = 0
    const next = await api('device', withDriver({ view: true, compact: true, ...args }))
    if (current !== generation) return next
    await applyScene({ ...next, running: true }, { freshAudio: true })
    if (current !== generation) return next
    running = true
    leased = true
    startPolling()
    return next
  }

  // Both a seat change and a replay replace the displayed scene. Block input
  // and display ticks until the new view is ready; an old frame can arrive
  // later, even after a replay has stopped at the very same frame number.
  async function switchScene(action, args) {
    if (preempted) return null
    const replay = action === 'runCase'
    switchingView = true
    const seq = ++viewSeq
    let current = generation
    const stale = () => current !== generation || seq !== viewSeq
    try {
      await input.releaseInputs()
      if (stale()) return null
      current = ++generation
      frameInFlight = false
      const reply = await api(action, withDriver(replay
        ? { ...args, recordUpdates: true }
        : { view: true, compact: true, ...args }))
      if (stale()) return null
      if (reply?.preempted) { handlePreempted(); return null }
      audio?.reset()
      renderer.resetEffects?.()
      sceneRev = 0
      // runCase returns a report, not the scene. Read it without advancing
      // the clock before showing success or enabling inspection of the stop.
      if (replay) { lastFrameAt = null; nextFrameAt = 0 }
      const next = replay ? await api('get', sceneArgs()) : reply
      if (stale()) return null
      if (next?.preempted) { handlePreempted(); return null }
      await applyScene({ ...next, running: true })
      return stale() ? null : reply
    } finally {
      if (!stale()) switchingView = false
    }
  }

  // One-shot still for annotation: the same request returns PNG, the logical
  // runtime tree and the render scene so targets and pixels share a frame.
  async function capture(args = {}) {
    if (preempted) return null
    const current = generation
    try {
      const value = await api('capture', withDriver({ inspect: true, scene: true, ...args }))
      if (current !== generation) return value
      if (value?.preempted) { handlePreempted(); return value }
      return value
    } catch (error) {
      if (current === generation) emitError(error)
      return null
    }
  }

  // A preempted page's stop is ignored by the Worker, so it cannot end the
  // game that replaced it.
  async function stop() {
    reset()
    return api('stop', withDriver())
  }

  function destroy() {
    // Best effort on unload; otherwise the Worker takes over after its lease timeout.
    releaseLease()
    reset()
    if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisibilityChange)
    input.destroy()
    renderer?.destroy?.()
    audio?.destroy()
  }

  return {
    audio,
    driverId,
    get snapshot() { return snapshot },
    get running() { return running },
    get preempted() { return preempted },
    get sceneRev() { return sceneRev },
    get fps() { return fps },
    setFps,
    get keyInputEnabled() { return input.keyInputEnabled },
    setKeyInputEnabled: input.setKeyInputEnabled,
    releaseKeys: input.releaseKeys,
    releaseInputs: input.releaseInputs,
    applyScene,
    poll,
    pollSoon,
    startPolling,
    stopPolling,
    reset,
    act,
    capture,
    start,
    attach,
    device,
    view: args => switchScene('view', args),
    runCase: args => switchScene('runCase', args),
    stop,
    bindInput: input.bindInput,
    destroy,
  }
}
