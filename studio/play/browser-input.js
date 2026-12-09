import { keyEventName, mouseKeyEventName } from './key-bindings.js'

export const PLAY_MOVE_THROTTLE_MS = 60

export function stagePoint(event, rect, width, height) {
  return {
    x: (event.clientX - rect.left) * width / rect.width,
    y: (rect.bottom - event.clientY) * height / rect.height,
  }
}

/**
 * Serialized browser pointer/keyboard/wheel input bridge for a play session.
 * Keeps held-key and pointer-capture bookkeeping isolated from frame driving.
 */
export function createBrowserInput({
  act,
  getGeneration,
  getSnapshot,
  isRunning,
  isSwitchingView,
  isActive,
  isInputActive,
  keyInputEnabled = true,
}) {
  let moveTimer = null
  let lastMove = null
  let activePointer = null
  let pointerSurface = null
  let pointerPoint = null
  const inputDisposers = []
  const keyReleasers = new Set()
  let inputQueue = Promise.resolve()

  function sendInput(action, args, options) {
    const current = getGeneration()
    // HTTP requests can arrive out of order. Serialize pointer and key input so
    // a quick release cannot overtake its press, including flushed drag moves.
    // Discard queued input when the Worker/session is replaced.
    inputQueue = inputQueue.then(() => current === getGeneration() && isRunning()
      ? act(action, args, options) : null)
    return inputQueue
  }

  const sendKey = key => sendInput('key', { key }, { allowInactive: true })
  const sendPointer = args => sendInput('pointer', args)

  function clearMove() {
    if (moveTimer) clearTimeout(moveTimer)
    moveTimer = null
  }

  // Send a throttled move now so it cannot land after the down/up that follows it.
  function flushMove() {
    if (!moveTimer) return
    clearMove()
    void sendPointer({ type: 'move', ...lastMove })
  }

  function releaseKeys(send = true) {
    return Promise.all([...keyReleasers].map(release => release(send))).then(() => inputQueue)
  }

  function releasePointer(send = true) {
    clearMove()
    const id = activePointer, surface = pointerSurface, position = pointerPoint
    activePointer = null
    pointerSurface = null
    pointerPoint = null
    // Clear ownership before releasing capture: lostpointercapture can reenter.
    if (surface?.hasPointerCapture?.(id)) surface.releasePointerCapture(id)
    return send && id !== null && isRunning()
      ? sendInput('pointer', { type: 'cancel', ...position }, { allowInactive: true }) : inputQueue
  }

  function releaseInputs(send = true) {
    const keys = releaseKeys(send)
    const pointer = releasePointer(send)
    return Promise.all([keys, pointer]).then(() => inputQueue)
  }

  function setKeyInputEnabled(enabled) {
    keyInputEnabled = Boolean(enabled)
    if (!keyInputEnabled) void releaseKeys()
  }

  function point(event, el) {
    const snapshot = getSnapshot()
    return stagePoint(event, el.getBoundingClientRect(), snapshot.canvasWidth, snapshot.canvasHeight)
  }

  function bindInput(surface, { keysOn } = {}) {
    const keyTarget = keysOn || surface
    const document = surface.ownerDocument || keyTarget.ownerDocument
    const blurTarget = document?.defaultView || keyTarget
    const mouseUpTarget = document || keyTarget
    const held = new Map()
    let pointerType = ''
    const canInput = () => getSnapshot() && isRunning() && !isSwitchingView()
      && (!isActive || isActive()) && (!isInputActive || isInputActive())
    const canKey = () => keyInputEnabled && canInput()
    const editable = event => event.target?.isContentEditable || event.target?.closest?.(
      'input,textarea,select,button,a[href],[role="textbox"],[contenteditable]:not([contenteditable="false"])')
    const press = (id, name) => {
      if (!name || held.has(id)) return
      const alreadyDown = [...held.values()].includes(name)
      held.set(id, name)
      if (!alreadyDown) void sendKey(name)
    }
    const release = id => {
      const name = held.get(id)
      if (!name) return null
      held.delete(id)
      if (isRunning() && ![...held.values()].includes(name)) {
        return sendKey(name.replace(/Down$/, 'Up'))
      }
      return null
    }
    const releaseHeld = (send = true) => {
      if (!send) { held.clear(); return Promise.resolve() }
      return Promise.all([...held.keys()].map(release))
    }
    keyReleasers.add(releaseHeld)
    const onPointerDown = (event) => {
      pointerType = event.pointerType || ''
      if (!canInput()) return
      if (activePointer !== null || (event.button != null && event.button !== 0)) return
      activePointer = event.pointerId
      pointerSurface = surface
      pointerPoint = point(event, surface)
      surface.setPointerCapture?.(event.pointerId)
      flushMove()
      void sendPointer({ type: 'down', ...pointerPoint })
    }
    const onPointerUp = (event) => {
      if (activePointer !== event.pointerId) return
      if (!canInput()) { void releasePointer(); return }
      flushMove()
      void sendPointer({ type: 'up', ...point(event, surface) })
      void releasePointer(false)
    }
    const onPointerMove = (event) => {
      if (!canInput()) return
      if (activePointer !== null && activePointer !== event.pointerId) return
      lastMove = point(event, surface)
      if (activePointer !== null) pointerPoint = lastMove
      if (moveTimer) return
      moveTimer = setTimeout(() => {
        moveTimer = null
        if (canInput()) void sendPointer({ type: 'move', ...lastMove })
      }, PLAY_MOVE_THROTTLE_MS)
    }
    const onPointerLeave = () => {
      if (activePointer !== null) return
      clearMove()
      if (canInput()) void sendPointer({ type: 'move', x: -1, y: -1 })
    }
    const onPointerCancel = (event) => {
      if (event.pointerType === 'mouse') { void release('mouse:0'); void release('mouse:2') }
      if (activePointer !== event.pointerId) return
      void releasePointer()
    }
    const onWheel = (event) => {
      if (!canInput()) return
      event.preventDefault()
      const rect = surface.getBoundingClientRect()
      const snapshot = getSnapshot()
      // Browser line/page deltas have no pixel unit. Use 16 CSS px per line and
      // one viewport per page, then convert to logical canvas units.
      const unitX = event.deltaMode === 2 ? rect.width : event.deltaMode === 1 ? 16 : 1
      const unitY = event.deltaMode === 2 ? rect.height : event.deltaMode === 1 ? 16 : 1
      // DOM Y is positive for wheel-down; the play viewport advances on wheel-up.
      void sendPointer({ type: 'wheel', ...point(event, surface),
        deltaX: event.deltaX * unitX * snapshot.canvasWidth / rect.width,
        deltaY: -event.deltaY * unitY * snapshot.canvasHeight / rect.height })
    }
    const onKeyDown = (event) => {
      if (!canKey() || editable(event)) return
      const name = keyEventName(event, 'Down')
      if (name) {
        event.preventDefault()
        if (!event.repeat) press(`key:${event.code || event.key}`, name)
      }
    }
    const onKeyUp = (event) => {
      const id = `key:${event.code || event.key}`
      if (held.has(id)) {
        event.preventDefault()
        void release(id)
      }
    }
    // Mouse events include button chords; PointerEvent down/up only describe
    // the first/last button. Ignore compatibility mouse events from touch.
    const onMouseDown = event => {
      if (!canKey() || (pointerType && pointerType !== 'mouse') || event.sourceCapabilities?.firesTouchEvents) return
      press(`mouse:${event.button}`, mouseKeyEventName(event.button, 'Down'))
    }
    const onMouseUp = event => { void release(`mouse:${event.button}`) }
    const onBlur = () => { void releaseInputs() }
    const onVisibility = () => { if (document?.hidden) onBlur() }
    const onContextMenu = event => { if (canKey()) event.preventDefault() }
    surface.addEventListener('pointerdown', onPointerDown)
    surface.addEventListener('pointerup', onPointerUp)
    surface.addEventListener('pointermove', onPointerMove)
    surface.addEventListener('pointerleave', onPointerLeave)
    surface.addEventListener('pointercancel', onPointerCancel)
    surface.addEventListener('lostpointercapture', onPointerCancel)
    surface.addEventListener('wheel', onWheel, { passive: false })
    surface.addEventListener('mousedown', onMouseDown)
    surface.addEventListener('contextmenu', onContextMenu)
    mouseUpTarget.addEventListener('mouseup', onMouseUp)
    keyTarget.addEventListener('keydown', onKeyDown)
    keyTarget.addEventListener('keyup', onKeyUp)
    keyTarget.addEventListener('focusout', onBlur)
    blurTarget.addEventListener('blur', onBlur)
    document?.addEventListener('visibilitychange', onVisibility)
    const dispose = () => {
      void releaseHeld()
      if (pointerSurface === surface) void releasePointer()
      keyReleasers.delete(releaseHeld)
      surface.removeEventListener('pointerdown', onPointerDown)
      surface.removeEventListener('pointerup', onPointerUp)
      surface.removeEventListener('pointermove', onPointerMove)
      surface.removeEventListener('pointerleave', onPointerLeave)
      surface.removeEventListener('pointercancel', onPointerCancel)
      surface.removeEventListener('lostpointercapture', onPointerCancel)
      surface.removeEventListener('wheel', onWheel)
      surface.removeEventListener('mousedown', onMouseDown)
      surface.removeEventListener('contextmenu', onContextMenu)
      mouseUpTarget.removeEventListener('mouseup', onMouseUp)
      keyTarget.removeEventListener('keydown', onKeyDown)
      keyTarget.removeEventListener('keyup', onKeyUp)
      keyTarget.removeEventListener('focusout', onBlur)
      blurTarget.removeEventListener('blur', onBlur)
      document?.removeEventListener('visibilitychange', onVisibility)
      clearMove()
    }
    inputDisposers.push(dispose)
    return dispose
  }

  function destroy() {
    while (inputDisposers.length) inputDisposers.pop()()
  }

  return {
    get keyInputEnabled() { return keyInputEnabled },
    setKeyInputEnabled,
    releaseKeys,
    releaseInputs,
    bindInput,
    destroy,
  }
}
