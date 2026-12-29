import { keyEventName, mouseKeyEventName } from './key-bindings.js'

// Kept for existing consumers. Backpressure comes from the serial input queue.
export const PLAY_MOVE_THROTTLE_MS = 0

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
  let pendingMove = null
  let activePointer = null
  let pointerSurface = null
  let pointerPoint = null
  const inputDisposers = []
  const keyReleasers = new Set()
  let inputQueue = Promise.resolve()

  function sendInput(action, args, move = null) {
    const current = getGeneration()
    // A button, key or wheel event seals the preceding point. Later moves
    // must never overwrite a position from the other side of that event.
    pendingMove = move
    // HTTP requests can arrive out of order. Serialize pointer and key input so
    // a quick release cannot overtake its press, including flushed drag moves.
    // Discard queued input when the Worker/session is replaced.
    inputQueue = inputQueue.then(() => {
      if (move && pendingMove === move) pendingMove = null
      if (current !== getGeneration() || !isRunning() || move?.cancelled) return null
      // canInput() already checked the view when it accepted this event. A
      // completed drag may still be queued when the view goes inactive; its
      // real Up has already cleared DOM capture and cannot be cancelled again.
      return act(action, args, { allowInactive: true })
    })
    return inputQueue
  }

  const sendKey = key => sendInput('key', { key })
  const sendPointer = args => sendInput('pointer', args)

  function clearMove() {
    if (pendingMove) pendingMove.cancelled = true
    pendingMove = null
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
      ? sendPointer({ type: 'cancel', ...position }) : inputQueue
  }

  function releaseInputs(send = true) {
    clearMove()
    const keys = releaseKeys(send)
    const pointer = releasePointer(send)
    return Promise.all([keys, pointer]).then(() => inputQueue)
  }

  function setKeyInputEnabled(enabled) {
    keyInputEnabled = Boolean(enabled)
    if (!keyInputEnabled) void releaseKeys()
  }

  function bindInput(surface, { keysOn } = {}) {
    const keyTarget = keysOn || surface
    const document = surface.ownerDocument || keyTarget.ownerDocument
    const blurTarget = document?.defaultView || keyTarget
    const mouseUpTarget = document || keyTarget
    const held = new Map()
    let pointerType = ''
    let hover = null
    const canInput = () => getSnapshot() && isRunning() && !isSwitchingView()
      && (!isActive || isActive()) && (!isInputActive || isInputActive())
    const canKey = () => keyInputEnabled && canInput()
    // Captured events can still arrive during a layout transition. Non-finite
    // coordinates would serialize as null and appear as clicks at the origin.
    const point = (event, rect = surface.getBoundingClientRect()) => {
      if (!(rect.width > 0 && rect.height > 0)) return null
      const { canvasWidth, canvasHeight } = getSnapshot()
      const p = stagePoint(event, rect, canvasWidth, canvasHeight)
      return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null
    }
    const outside = ({ x, y }) => {
      const { canvasWidth, canvasHeight } = getSnapshot()
      return x < 0 || y < 0 || x > canvasWidth || y > canvasHeight
    }
    const rememberHover = (event, position) => {
      hover = outside(position) ? null : { id: event.pointerId, generation: getGeneration() }
    }
    const editable = event => event.target?.isContentEditable || event.target?.closest?.(
      'input,textarea,select,button,a[href],[role="textbox"],[contenteditable]:not([contenteditable="false"])')
    const hold = (id, name) => {
      if (!name || held.has(id)) return false
      const alreadyDown = [...held.values()].includes(name)
      held.set(id, name)
      return !alreadyDown
    }
    const press = (id, name) => { if (hold(id, name)) void sendKey(name) }
    const unhold = id => {
      const name = held.get(id)
      if (!name) return null
      held.delete(id)
      return [...held.values()].includes(name) ? null : name.replace(/Down$/, 'Up')
    }
    const release = id => {
      const key = unhold(id)
      return key && isRunning() ? sendKey(key) : null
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
      const position = point(event)
      if (!position) return
      hover = null
      activePointer = event.pointerId
      pointerSurface = surface
      pointerPoint = position
      surface.setPointerCapture?.(event.pointerId)
      // The action and cursor callbacks share one sample. A second request
      // could let a realtime Worker tick or a new hover slip between them.
      const action = pointerType === 'mouse' && canKey() && !event.sourceCapabilities?.firesTouchEvents
        && hold('mouse:0', mouseKeyEventName(0, 'Down'))
      void sendPointer({ type: 'down', ...pointerPoint, ...(action ? { primaryAction: true } : {}) })
    }
    const onPointerUp = (event) => {
      if (activePointer !== event.pointerId) return
      const position = canInput() && point(event)
      if (!position) {
        clearMove()
        if (event.pointerType === 'mouse') void release('mouse:0')
        void releasePointer(); return
      }
      const action = event.pointerType === 'mouse' && unhold('mouse:0')
      rememberHover(event, position)
      void sendPointer({ type: 'up', ...position, ...(action ? { primaryAction: true } : {}) })
      void releasePointer(false)
    }
    const onPointerMove = (event) => {
      // With another button held, a mouse reports the left edge as a
      // pointermove (button 0). A plain movement has button -1. Preserve
      // the edge, its coordinates and capture even with key forwarding off.
      if (event.pointerType === 'mouse' && event.button === 0 && (event.buttons & ~1)) {
        return event.buttons & 1 ? onPointerDown(event) : onPointerUp(event)
      }
      if (!canInput()) return
      if (activePointer !== null && activePointer !== event.pointerId) return
      const position = point(event)
      if (!position) return
      if (activePointer !== null) pointerPoint = position
      else rememberHover(event, position)
      // Start immediately when idle. While a request is in flight replace
      // only the unsent tail, never an argument already handed to the host.
      if (pendingMove) Object.assign(pendingMove.args, position)
      else {
        const args = { type: 'move', ...position }
        void sendInput('pointer', args, { args })
      }
    }
    const onPointerLeave = (event) => {
      // Releasing capture outside also produces a DOM leave. The Up or
      // Cancel already cleared hover; do not replace its last real position
      // with a second, synthetic Move or affect a newly loaded replay.
      if (activePointer !== null || !hover || (hover.id != null && hover.id !== event.pointerId)) return
      const current = hover.generation === getGeneration()
      hover = null
      if (!current || !canInput()) return
      clearMove()
      const position = point(event)
      // A touch ending inside, or a DOM element being covered, can leave
      // without an off-canvas coordinate. Only then use the outside sentinel.
      void sendPointer({ type: 'move', ...(position && outside(position) ? position : { x: -1, y: -1 }) })
    }
    const onPointerCancel = (event) => {
      if (event.type === 'lostpointercapture' && activePointer !== event.pointerId) return
      if (activePointer === event.pointerId) clearMove()
      if (event.pointerType === 'mouse') { void release('mouse:0'); void release('mouse:2') }
      if (activePointer !== event.pointerId) return
      void releasePointer()
    }
    const onWheel = (event) => {
      if (!canInput()) return
      const rect = surface.getBoundingClientRect()
      const position = point(event, rect)
      if (!position) return
      event.preventDefault()
      const snapshot = getSnapshot()
      // Browser line/page deltas have no pixel unit. Use 16 CSS px per line and
      // one viewport per page, then convert to logical canvas units.
      const unitX = event.deltaMode === 2 ? rect.width : event.deltaMode === 1 ? 16 : 1
      const unitY = event.deltaMode === 2 ? rect.height : event.deltaMode === 1 ? 16 : 1
      // DOM Y is positive for wheel-down; the play viewport advances on wheel-up.
      const deltaX = (event.deltaX ?? 0) * unitX * snapshot.canvasWidth / rect.width
      const deltaY = -(event.deltaY ?? 0) * unitY * snapshot.canvasHeight / rect.height
      if (Number.isFinite(deltaX) && Number.isFinite(deltaY)) {
        if (activePointer === null) rememberHover(event, position)
        void sendPointer({ type: 'wheel', ...position, deltaX, deltaY })
      }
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
      const id = `mouse:${event.button}`
      if (!held.has(id) && point(event)) press(id, mouseKeyEventName(event.button, 'Down'))
    }
    const onMouseUp = event => { void release(`mouse:${event.button}`) }
    const onBlur = () => { void releaseInputs() }
    const onFocusOut = event => {
      // Focusing the stage in pointerdown blurs a previously focused toolbar
      // field. That bubbling focusout belongs to the field, not the new press.
      const next = event?.relatedTarget
      if (next === surface || (next?.nodeType && surface.contains?.(next))) return
      onBlur()
    }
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
    keyTarget.addEventListener('focusout', onFocusOut)
    blurTarget.addEventListener('blur', onBlur)
    document?.addEventListener('visibilitychange', onVisibility)
    const dispose = () => {
      clearMove()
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
      keyTarget.removeEventListener('focusout', onFocusOut)
      blurTarget.removeEventListener('blur', onBlur)
      document?.removeEventListener('visibilitychange', onVisibility)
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
