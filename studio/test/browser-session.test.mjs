import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPlaySession, keyEventName, PLAY_HIDDEN_HEARTBEAT_MS, PLAY_MOVE_THROTTLE_MS, PLAY_POLL_INTERVAL_MS } from '../play/browser-session.js'
import { mouseKeyEventName } from '../play/key-bindings.js'
import { buildEnumTree } from '../../client/lua-runtime/src/enums.js'
import { createStudio } from '../index.js'

test('a muted browser asks restarted play to stay silent without dropping caller args', async t => {
  const calls = []
  const play = createPlaySession({
    renderer: { async applyScene() {} },
    audio: { muted: true, audioChoice: null, sync() {}, reset() {}, unlock() {}, destroy() {} },
    api: async (action, args) => { calls.push({ action, args }); return { running: true, frame: 1, time: 0 } },
  })
  t.after(() => play.destroy())
  await play.start({ canvasId: 'mobile-16-9' })
  await play.device({ canvasId: 'pc-16-9' })
  assert.equal(calls[0].args.muteAudio, true)
  assert.equal(calls[0].args.canvasId, 'mobile-16-9')
  assert.equal(calls[0].args.recordUpdates, true)
  assert.equal(calls[1].args.muteAudio, true)
  assert.equal(calls[1].args.recordUpdates, true)
  play.audio.audioChoice = 'on'
  play.audio.muted = false
  await play.start({ recordUpdates: false })
  assert.equal(calls[2].args.muteAudio, false)
  assert.equal(calls[2].args.recordUpdates, false)
})

test('reloading a browser attaches to the existing paused game without a start or player change', async t => {
  const calls = [], rendered = []
  const snapshot = { running: true, paused: true, frame: 1254, time: 41.8,
    canvasWidth: 1280, canvasHeight: 720, viewPlayerIndex: 2, fps: 60,
    scene: { format: 'tree-v1', revision: 7, reset: true, nodes: [] } }
  const play = createPlaySession({
    renderer: { async applyScene(scene) { rendered.push(scene) } },
    async api(action, args) { calls.push({ action, args }); return snapshot },
  })
  t.after(() => play.destroy())
  await play.attach()
  play.stopPolling()
  assert.deepEqual(calls.slice(0, 2), [
    { action: 'attach', args: { view: true, compact: true, sceneRev: 0, driverId: play.driverId } },
    { action: 'release', args: { driverId: play.driverId } },
  ])
  assert.equal(play.running, true)
  assert.equal(play.snapshot.paused, true)
  assert.equal(play.snapshot.frame, 1254)
  assert.equal(play.snapshot.viewPlayerIndex, 2)
  assert.equal(play.fps, 60)
  assert.equal(play.sceneRev, 7)
  assert.equal(rendered.length, 1)
})

// A fake display: each refresh runs the pending frame callbacks with its timestamp.
function display(hz) {
  const callbacks = new Map()
  let next = 1, now = 0
  return {
    scheduler: { request(callback) { const id = next++; callbacks.set(id, callback); return id }, cancel(id) { callbacks.delete(id) } },
    async run(ms) {
      const end = now + ms
      while (now + 1000 / hz <= end + 1e-9) {
        now += 1000 / hz
        const due = [...callbacks.values()]
        callbacks.clear()
        for (const callback of due) callback(now)
        await new Promise(resolve => setImmediate(resolve))
      }
    },
  }
}

test('each due display refresh drives one Lua frame with the measured dt at 30/60 FPS', async t => {
  const screen = display(160)
  const calls = []
  let fps = 30
  const play = createPlaySession({ frameScheduler: screen.scheduler, renderer: { async applyScene() {} }, async api(action, args = {}) {
    calls.push({ action, args })
    if (args.fps !== undefined) fps = args.fps
    return { running: true, frame: 20, time: 0.5, fps }
  } })
  t.after(() => play.destroy())
  const framesIn = async ms => {
    const first = calls.length
    await screen.run(ms)
    return calls.slice(first).filter(call => call.action === 'frame')
  }
  await play.start()
  const slow = await framesIn(1000)
  assert.ok(slow.length >= 29 && slow.length <= 31, `30 FPS frames on a 160 Hz display: ${slow.length}`)
  // 33.3 ms targets land on 6.25 ms refreshes; dt is the presented interval, not a fixed step.
  assert.ok(slow.slice(1).every(call => [0.03125, 0.0375].some(dt => Math.abs(call.args.dt - dt) < 1e-9)),
    slow.map(call => call.args.dt).join(','))
  assert.ok(Math.abs(slow.reduce((sum, call) => sum + call.args.dt, 0) - 1) < 0.05, 'Lua time follows presentation time')
  assert.ok(slow.every(call => call.args.driverId === play.driverId && call.args.view && call.args.compact))
  await play.setFps(60)
  const fast = await framesIn(1000)
  assert.ok(fast.length >= 59 && fast.length <= 61, `60 FPS frames: ${fast.length}`)
  assert.equal(calls.filter(call => call.action === 'start').length, 1, 'switching must not restart Lua')
  await play.start()
  assert.equal(calls.at(-1).args.fps, 60)
  await play.device({ canvasId: 'mobile-16-9' })
  assert.equal(calls.at(-1).args.fps, 60)
  await play.setFps(30)
  const restored = await framesIn(1000)
  assert.ok(restored.length >= 29 && restored.length <= 31, `restored 30 FPS frames: ${restored.length}`)
})

test('slow frames never overlap or catch up; the next frame carries the longer, capped dt', async t => {
  const screen = display(60)
  const frames = []
  let active = 0, peak = 0, revision = 0, hold = null
  const play = createPlaySession({
    frameScheduler: screen.scheduler,
    renderer: { async applyScene() {} },
    async api(action, args) {
      if (action !== 'frame') return { running: action !== 'stop', fps: 60 }
      frames.push(args)
      peak = Math.max(peak, ++active)
      if (hold) await hold.promise
      active--
      return { running: true, fps: 60, scene: { format: 'tree-v1', revision: ++revision } }
    },
  })
  t.after(() => play.destroy())
  const gate = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
  const settle = async () => { hold.resolve(); hold = null; await new Promise(resolve => setImmediate(resolve)) }
  await play.start()
  await screen.run(50)
  assert.equal(frames.length, 3)
  hold = gate()
  await screen.run(17)
  const blocked = frames.length
  await screen.run(100)
  assert.equal(frames.length, blocked, 'no frame is sent while one is in flight')
  await settle()
  await screen.run(17)
  assert.equal(frames.length, blocked + 1, 'one frame resumes, not a burst of catch-up steps')
  assert.ok(frames.at(-1).dt > 0.1, `the resumed frame covers the stall: ${frames.at(-1).dt}`)
  hold = gate()
  await screen.run(17)
  await screen.run(2000)
  await settle()
  await screen.run(17)
  assert.ok(Math.abs(frames.at(-1).dt - 1 / 3) < 1e-9, 'a long stall is capped like Unity maximumDeltaTime')
  assert.deepEqual(frames.map(args => args.sceneRev), frames.map((_, i) => i), 'each frame uses the revision after rendering')
  assert.equal(peak, 1)
  play.stopPolling()
  const stopped = frames.length
  await screen.run(200)
  assert.equal(frames.length, stopped, 'stopped driving sends no frames')
})

test('hidden pages and inactive views hand the clock to the Worker and resume with one frame interval', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const page = Object.assign(new EventTarget(), { hidden: false })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else delete globalThis.document })
  const screen = display(60)
  const calls = []
  let active = true, audioResets = 0
  const play = createPlaySession({
    frameScheduler: screen.scheduler,
    renderer: { async applyScene() {} },
    audio: { muted: true, audioChoice: null, sync() {}, reset() { audioResets++ }, unlock() {}, destroy() {} },
    isActive: () => active,
    async api(action, args = {}) { calls.push({ action, args }); return { running: action !== 'stop', fps: 30 } },
  })
  t.after(() => play.destroy())
  const count = action => calls.filter(call => call.action === action).length
  t.mock.timers.enable({ apis: ['setInterval'] })
  await play.start()
  await screen.run(200)
  assert.ok(count('frame') >= 5)
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  await screen.run(300)
  assert.equal(count('release'), 1, 'hiding releases the lease once')
  t.mock.timers.tick(PLAY_HIDDEN_HEARTBEAT_MS * 3)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(count('release'), 4, 'a hidden page keeps its background game from idle cleanup')
  const hiddenFrames = count('frame')
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  await screen.run(20)
  assert.equal(count('frame'), hiddenFrames + 1)
  assert.ok(Math.abs(calls.at(-1).args.dt - 1 / 30) < 1e-9, 'the Worker already advanced the hidden time')
  t.mock.timers.tick(PLAY_HIDDEN_HEARTBEAT_MS * 2)
  assert.equal(count('release'), 4, 'a visible page drives with frames, not heartbeats')
  const resetsBefore = audioResets
  active = false
  await screen.run(300)
  assert.equal(count('release'), 5, 'an inactive view releases once')
  assert.equal(audioResets, resetsBefore + 1)
  const inactiveFrames = count('frame')
  active = true
  await screen.run(40)
  assert.ok(count('frame') > inactiveFrames)
})

test('a preempted page exits once, stops driving and cannot end the game that replaced it', async t => {
  const screen = display(60)
  const calls = []
  let preempted = 0, owner = true
  const play = createPlaySession({
    frameScheduler: screen.scheduler,
    renderer: { async applyScene() {} },
    onPreempted: () => preempted++,
    async api(action, args = {}) {
      calls.push({ action, args })
      if (action === 'start') { owner = true; return { running: true, fps: 60 } }
      return owner ? { running: action !== 'stop', fps: 60 } : { preempted: true }
    },
  })
  t.after(() => play.destroy())
  await play.start()
  await screen.run(50)
  owner = false
  await screen.run(50)
  assert.equal(preempted, 1)
  assert.equal(play.preempted, true)
  assert.equal(play.running, false)
  const exited = calls.length
  await screen.run(200)
  assert.equal(await play.act('key', { key: 'KeyboardJumpKeyDown' }), null)
  assert.equal(calls.length, exited, 'no frames, releases or input after preemption')
  await play.stop()
  assert.deepEqual(calls.at(-1), { action: 'stop', args: { driverId: play.driverId } })
  await play.start()
  assert.equal(play.preempted, false, 'an explicit start takes the game back')
  await screen.run(50)
  assert.ok(calls.at(-1).action === 'frame')
  assert.equal(preempted, 1)
})

test('late observations cannot revive stopped sessions or overwrite a replacement scene', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] })
  t.mock.method(performance, 'now', () => Date.now())
  const rendered = [], statuses = []
  let finish, gets = 0
  const play = createPlaySession({ renderer: { async applyScene(scene) { rendered.push(scene.revision) } },
    onSnapshot: next => statuses.push(next),
    async api(action) {
      if (action === 'get') { gets++; return new Promise(resolve => { finish = resolve }) }
      return { running: action !== 'stop', fps: 60, scene: { format: 'tree-v1', reset: true, revision: 10 } }
    },
  })
  t.after(() => play.destroy())
  await play.start()
  const pending = play.poll()
  await play.start()
  finish({ running: true, fps: 30, scene: { format: 'tree-v1', revision: 99 } })
  await pending
  assert.equal(play.sceneRev, 10)
  assert.equal(play.fps, 60)
  assert.deepEqual(rendered, [10, 10])
  const last = play.poll()
  await play.stop()
  finish({ running: true, fps: 30, scene: { format: 'tree-v1', revision: 100 } })
  await last
  t.mock.timers.tick(100)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(play.running, false)
  assert.equal(gets, 2)
  assert.equal(statuses.length, 2)
})

test('replay presents the selected update before resolving, even with a late frame from the previous game', async t => {
  const screen = display(60), calls = [], scenes = []
  const early = { running: true, frame: 42, time: .7, paused: false, audio: { sessionId: 'old' },
    scene: { format: 'tree-v1', reset: true, revision: 12 } }
  const stopped = { ...early, frame: 0, time: 0, paused: true, audio: { sessionId: 'replacement' },
    scene: { ...early.scene, revision: 1 } }
  let late, unlock, ready = false, game = early
  const play = createPlaySession({
    frameScheduler: screen.scheduler,
    renderer: { async applyScene(scene) { scenes.push(scene.revision) } },
    async api(action, args) {
      calls.push({ action, args })
      if (action === 'frame' && !late) return new Promise(resolve => { late = resolve })
      if (action === 'runCase') {
        if (args.stopAtUpdate === -1) throw new Error('bad update')
        game = stopped
        return { passed: null, stoppedAtUpdate: 0, lastUpdate: 1 }
      }
      if (action === 'get') {
        await new Promise(resolve => { unlock = resolve })
        ready = true
      }
      return game
    },
  })
  t.after(() => play.destroy())
  await play.start()
  await screen.run(20)
  assert.equal(typeof late, 'function')
  const spec = { updateDts: [0], events: [] }
  const pending = play.runCase({ case: spec, stopAtUpdate: 0 })
  await screen.run(300)
  assert.deepEqual(calls.map(c => c.action), ['start', 'frame', 'runCase', 'get'])
  assert.deepEqual(calls[2].args, { case: spec, driverId: play.driverId, stopAtUpdate: 0, recordUpdates: true })
  assert.equal(calls[3].args.view, true)
  assert.equal(calls[3].args.driverId, play.driverId)
  assert.equal(ready, false)
  unlock()
  assert.equal((await pending).stoppedAtUpdate, 0)
  assert.equal(ready, true)
  assert.equal(play.snapshot.paused, true)
  assert.equal(play.snapshot.frame, 0)
  late(early)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(scenes, [12, 1])
  assert.equal(play.snapshot.audio.sessionId, 'replacement')
  await assert.rejects(play.runCase({ case: spec, stopAtUpdate: -1 }), /bad update/)
  assert.equal(play.sceneRev, 1)
  await screen.run(300)
  assert.equal(calls.at(-1).action, 'frame')
  assert.equal(play.snapshot.paused, true)
})

test('shared play loop polls compact scene views and sends light input', async () => {
  const calls = []
  const scenes = []
  const statuses = []
  let sceneRevSeen
  const renderer = {
    applied: [],
    async applyScene(scene, width, height) { this.applied.push({ scene, width, height }) },
    async render() {},
    destroy() { this.destroyed = true },
  }
  const play = createPlaySession({
    renderer,
    async api(action, args = {}) {
      calls.push({ action, args })
      if (action === 'start' || action === 'get') {
        sceneRevSeen = args.sceneRev
        return {
          running: true,
          paused: false,
          frame: calls.length,
          time: 0.1,
          canvasWidth: 1600,
          canvasHeight: 900,
          audio: { sessionId: 'play-1' },
          scene: { format: 'tree-v1', revision: 2, reset: action === 'start', nodes: [] },
        }
      }
      if (action === 'pointer' || action === 'key' || action === 'step') {
        return { running: true, paused: false, frame: 3, time: 0.2 }
      }
      if (action === 'stop') return { running: false }
      return { running: true }
    },
    onSnapshot: (next) => scenes.push(next),
    onStatus: (next) => statuses.push(next),
  })

  await play.start({ canvasId: 'pc-16-9' })
  assert.equal(calls[0].action, 'start')
  assert.equal(calls[0].args.view, true)
  assert.equal(calls[0].args.compact, true)
  assert.equal(calls[0].args.canvasId, 'pc-16-9')
  assert.equal(renderer.applied.length, 1)
  assert.equal(scenes.length, 1)

  await play.act('pointer', { type: 'down', x: 10, y: 20 })
  const pointer = calls.find((call) => call.action === 'pointer')
  assert.equal(pointer.args.light, true)
  assert.equal(pointer.args.type, 'down')
  assert.equal(statuses.length, 1)

  await play.poll()
  const get = calls.find((call) => call.action === 'get')
  assert.equal(get.args.view, true)
  assert.equal(get.args.compact, true)
  assert.equal(get.args.sceneRev, 2)
  assert.equal(get.args.sceneSessionId, 'play-1')
  assert.equal(sceneRevSeen, 2)

  play.destroy()
  assert.equal(renderer.destroyed, true)
  assert.equal(PLAY_POLL_INTERVAL_MS, 33)
})

test('browser key mapping covers all keyboard/mouse events and only supported letters', () => {
  // Independent expectations: rev223 (33–35 are comma, period, slash)
  // plus the three simulator bindings for inventory, equipment and map.
  const craft = [
    ...Array.from('1234567890', n => `Digit${n}`),
    ...Array.from('UZYGHIOPJKLV', letter => `Key${letter}`),
    ...Array.from({ length: 6 }, (_, i) => `F${i + 5}`),
    'Backquote', 'Minus', 'Equal', 'BracketLeft', 'Comma', 'Period', 'Slash',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ControlRight', 'ShiftRight', 'Backspace', 'CapsLock',
  ]
  const pairs = craft.map((code, i) => [code, `CraftspersonKey${i + 1}`]).concat([
    ['KeyW', 'MoveForwardKey'], ['KeyS', 'MoveBackwardKey'], ['KeyA', 'MoveLeftKey'], ['KeyD', 'MoveRightKey'],
    ['ControlLeft', 'SwitchToWalkOrRunKey'], ['Space', 'JumpKey'], ['KeyX', 'DropKey'],
    ['Tab', 'OpenShortcutWheelKey'], ['KeyF', 'InteractKey'], ['KeyE', 'CharacterSkill1Key'],
    ['KeyQ', 'CharacterSkill2Key'], ['KeyR', 'CharacterSkill3Key'], ['KeyT', 'CharacterSkill4Key'],
    ['KeyB', 'InventoryKey'], ['KeyC', 'EquipmentKey'], ['KeyM', 'MapKey'],
  ])
  const actual = new Set()
  for (const phase of ['Down', 'Up']) {
    for (const [code, name] of pairs) {
      const mapped = keyEventName({ code }, phase)
      assert.equal(mapped, `Keyboard${name}${phase}`, code)
      actual.add(mapped)
    }
    for (const [button, name] of [[0, 'NormalAttackKey'], [2, 'SprintKey']]) {
      const mapped = mouseKeyEventName(button, phase)
      assert.equal(mapped, `Keyboard${name}${phase}`)
      actual.add(mapped)
    }
  }
  const keyboardEvents = Object.keys(buildEnumTree().KeyEventType).filter(name => name.startsWith('Keyboard'))
  assert.deepEqual([...actual].sort(), keyboardEvents.sort())
  assert.equal(keyEventName({ code: 'KeyY', key: 'j' }, 'Down'), 'KeyboardCraftspersonKey19Down')
  assert.equal(keyEventName({ code: 'KeyF', key: 'D' }, 'Up'), 'KeyboardMoveRightKeyUp')
  assert.equal(keyEventName({ code: 'KeyJ', key: 'c' }, 'Down'), 'KeyboardEquipmentKeyDown')
  for (const phase of ['Down','Up']) for (const digit of '1234567890') {
    const expected = `KeyboardCraftspersonKey${Number(digit) || 10}${phase}`
    assert.equal(keyEventName({ code: `Numpad${digit}`, key: digit }, phase), expected)
    assert.equal(keyEventName({ code: '', key: digit }, phase), expected)
  }
  assert.equal(keyEventName({ code: 'Numpad2', key: 'ArrowDown' }, 'Down'), '')
  for (const event of [{ code: 'KeyW', key: 'n' }, { code: 'KeyN', key: 'n' },
    { code: 'BracketRight' }, { code: 'Backslash' }, { code: 'Escape' },
    { code: 'KeyJ', key: 'Process' }, { code: 'KeyJ', key: 'j', isComposing: true }]) {
    assert.equal(keyEventName(event, 'Down'), '', JSON.stringify(event))
  }
  assert.equal(mouseKeyEventName(1, 'Down'), '')
})

test('key forwarding toggles, releases held inputs and leaves cursor events independent', async t => {
  const events = [], calls = []
  const studio = createStudio()
  const names = ['KeyboardCraftspersonKey19', 'KeyboardMoveForwardKey', 'KeyboardNormalAttackKey', 'KeyboardSprintKey']
    .flatMap(name => [name + 'Down', name + 'Up'])
  studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'keys', source: `
function OnStart()
  for _, name in ipairs({${names.map(name => JSON.stringify(name)).join(',')}}) do
    script.object:AddKeyEventListener(Enum.KeyEventType[name], function() print(name) end)
  end
end` })
  let active = true, inputActive = true
  const play = createPlaySession({ renderer: { async applyScene() {} }, isActive: () => active, isInputActive: () => inputActive,
    async api(action, args = {}) {
      calls.push(action)
      if (action === 'start') return studio.playStart(args)
      if (action === 'get') return studio.playGet(args)
      if (action === 'key') { events.push(args.key); return studio.playKey(args.key, { observe: false }) }
       if (action === 'pointer') return studio.playPointer(args.type, args.x, args.y, { ...args, observe: false })
      if (action === 'view') return { running: true, canvasWidth: 1600, canvasHeight: 900 }
    },
  })
  t.after(() => { play.destroy(); studio.playStop() })
  const target = () => ({ handlers: {}, addEventListener(name, fn) { this.handlers[name] = fn }, removeEventListener(name) { delete this.handlers[name] } })
  const win = target(), doc = { ...target(), defaultView: win, hidden: false }
  const surface = { ...target(), ownerDocument: doc, getBoundingClientRect: () => ({ left: 0, bottom: 900, width: 1600, height: 900 }) }
  const dispose = play.bindInput(surface, { keysOn: win })
  const key = (type, extra = {}) => {
    const event = { code: 'KeyY', key: 'j', target: surface, preventDefault() { this.prevented = true }, ...extra }
    win.handlers[type](event)
    return !!event.prevented
  }
  await play.start()
  play.stopPolling()
  assert.equal(key('keydown'), true)
  key('keydown', { repeat: true })
  key('keyup', { key: 'Y' }) // release uses the original binding, even if the layout changed
  await wait(0)
  assert.deepEqual(events.splice(0), ['KeyboardCraftspersonKey19Down', 'KeyboardCraftspersonKey19Up'])

  for (const extra of [{ target: { closest: () => ({}) } }, { isComposing: true }, { key: 'n' }, { repeat: true }]) {
    key('keydown', extra)
  }
  assert.deepEqual(events, [])
  key('keydown', { code: 'KeyW', key: 'w' })
  play.setKeyInputEnabled(false)
  assert.equal(play.keyInputEnabled, false)
  assert.equal(key('keydown'), false)
  key('keyup', { code: 'KeyW', key: 'w' })
  await wait(0)
  assert.deepEqual(events.splice(0), ['KeyboardMoveForwardKeyDown', 'KeyboardMoveForwardKeyUp'])
  const pointer = { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 800, clientY: 450 }
  surface.handlers.pointerdown(pointer)
  surface.handlers.mousedown(pointer)
  surface.handlers.pointerup(pointer)
  doc.handlers.mouseup(pointer)
  await wait(0)
  assert.ok(calls.includes('pointer'), 'turning keys off must not disable cursor input')
  assert.deepEqual(events, [])
  play.setKeyInputEnabled(true)
  // Physical action and cursor edges are one Worker request each. Delayed
  // compatibility events cannot deliver the same action a second time.
  surface.handlers.pointerdown(pointer)
  surface.handlers.mousedown(pointer)
  surface.handlers.pointerup(pointer)
  doc.handlers.mouseup(pointer)
  await wait(0)
  assert.deepEqual(studio.playHistory().events.slice(-2).map(e => [e.kind,e.payload.type,e.payload.primaryAction]),
    [['pointer','down',true],['pointer','up',true]])
  assert.deepEqual(studio.playGet().logs.slice(-2).map(l=>l.text), ['KeyboardNormalAttackKeyDown','KeyboardNormalAttackKeyUp'])
  surface.handlers.pointerdown(pointer)
  play.setKeyInputEnabled(false)
  surface.handlers.pointerup(pointer)
  await wait(0)
  assert.deepEqual(events.splice(0), ['KeyboardNormalAttackKeyUp'])
  assert.equal(studio.playHistory().events.at(-1).payload.primaryAction,undefined)
  play.setKeyInputEnabled(true)
  surface.handlers.mousedown(pointer)
  surface.handlers.mousedown({ ...pointer, button: 2 })
  doc.handlers.mouseup(pointer)
  doc.handlers.mouseup({ ...pointer, button: 2 })
  await wait(0)
  assert.deepEqual(events.splice(0), ['KeyboardNormalAttackKeyDown', 'KeyboardSprintKeyDown', 'KeyboardNormalAttackKeyUp', 'KeyboardSprintKeyUp'])
  surface.handlers.mousedown({ ...pointer, sourceCapabilities: { firesTouchEvents: true } })
  assert.deepEqual(events, [], 'touch compatibility events are not physical mouse keys')
  for (const release of [() => win.handlers.blur(), () => win.handlers.focusout(), () => { doc.hidden = true; doc.handlers.visibilitychange() }]) {
    key('keydown')
    release()
    doc.hidden = false
    key('keyup')
    await wait(0)
    assert.deepEqual(events.splice(0), ['KeyboardCraftspersonKey19Down', 'KeyboardCraftspersonKey19Up'])
  }
  key('keydown')
  active = false
  await play.releaseKeys()
  assert.deepEqual(events.splice(0), ['KeyboardCraftspersonKey19Down', 'KeyboardCraftspersonKey19Up'])
  assert.equal(key('keydown'), false)
  active = true; inputActive = false
  assert.equal(key('keydown'), false)
  inputActive = true
  key('keydown')
  await wait(0)
  const switching = play.view({ playerIndex: 2 })
  assert.equal(key('keydown', { code: 'KeyW', key: 'w' }), false, 'do not add held keys while changing players')
  await switching
  assert.deepEqual(calls.slice(-2), ['key', 'view'], 'release the old player before switching')
  events.length = 0
  key('keydown')
  dispose()
  await wait(0)
  assert.deepEqual(events, ['KeyboardCraftspersonKey19Down', 'KeyboardCraftspersonKey19Up'])
  assert.equal(Object.keys(win.handlers).length + Object.keys(doc.handlers).length + Object.keys(surface.handlers).length, 0)
  assert.equal(studio.playGet().logs.some(row => row.text === 'KeyboardCraftspersonKey19Down'), true)
  assert.equal(studio.playGet().logs.some(row => row.level === 'lua-error'), false)
})

test('slow key delivery cannot reorder Down/Up or replay queued keys into a restarted Worker', async t => {
  const calls = [], handlers = {}
  let finishDown
  const play = createPlaySession({ renderer: { async applyScene() {} }, async api(action, args) {
    if (action === 'key') {
      calls.push(args.key)
      if (args.key.endsWith('Down')) await new Promise(resolve => { finishDown = resolve })
    }
    return { running: true, canvasWidth: 1600, canvasHeight: 900 }
  } })
  t.after(() => { finishDown?.(); play.destroy() })
  play.bindInput({ addEventListener(type, fn) { handlers[type] = fn }, removeEventListener(type) { delete handlers[type] } })
  const event = { code: 'KeyW', key: 'w', preventDefault() {} }
  await play.start(); play.stopPolling()
  handlers.keydown(event); handlers.keyup(event)
  await wait(0)
  assert.deepEqual(calls, ['KeyboardMoveForwardKeyDown'])
  finishDown(); await play.releaseKeys()
  assert.deepEqual(calls, ['KeyboardMoveForwardKeyDown', 'KeyboardMoveForwardKeyUp'])
  calls.length = 0
  handlers.keydown(event); handlers.keyup(event)
  await wait(0)
  play.reset()
  finishDown(); await play.releaseKeys()
  assert.deepEqual(calls, ['KeyboardMoveForwardKeyDown'], 'the old queued Up must not enter a replacement session')
})

const CURSOR_EVENTS = ['CursorDown', 'CursorUp', 'CursorClick', 'CursorBeginDrag', 'CursorDrag', 'CursorEndDrag']
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function bindStudioPlay(t, { beforePointer, playerCount = 1 } = {}) {
  const studio = createStudio()
  studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'main', source: `
function OnStart()
  script.object.showCursor = true
  local button = script.object:FindChild("预设按钮")
  for _, name in ipairs({ ${CURSOR_EVENTS.map((name) => `"${name}"`).join(', ')} }) do
    button:AddCursorEventListener(Enum.CursorEventType[name], function() print(name) end)
  end
end` })
  const pointers = [], actions = []
  let active = true
  const play = createPlaySession({
    renderer: { async applyScene() {}, async render() {} },
    isActive: () => active,
    async api(action, args = {}) {
      actions.push(action)
      if (action === 'start') return studio.playStart(args)
      if (action === 'get') return studio.playGet(args)
      if (action === 'stop') return studio.playStop()
      if (action === 'view') return studio.playSetView(args.playerIndex, args)
      if (action === 'pointer') {
        await beforePointer?.(args)
        pointers.push(args)
        return studio.playPointer(args.type, args.x, args.y, { ...args, observe: false })
      }
      return null
    },
  })
  t.after(() => { play.destroy(); studio.playStop() })
  await play.start({ playerCount })
  play.stopPolling()
  const { canvasWidth: width, canvasHeight: height } = play.snapshot
  const target = () => ({ handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn }, removeEventListener(type) { delete this.handlers[type] } })
  const win = target(), doc = { ...target(), defaultView: win, hidden: false }
  const captured = new Set()
  const surface = { ...target(), ownerDocument: doc,
    setPointerCapture(id) { captured.add(id) },
    hasPointerCapture(id) { return captured.has(id) },
    releasePointerCapture(id) { captured.delete(id); this.handlers.lostpointercapture?.({ pointerId: id }) },
    getBoundingClientRect: () => ({ left: 0, width, bottom: height, height }),
  }
  const bind = () => play.bindInput(surface, { keysOn: win })
  const dispose = bind()
  const fire = (type, x, y, extra = {}) => surface.handlers[type]?.({ pointerId: 1, clientX: x, clientY: height - y, ...extra })
  const cursorLogs = () => studio.playGet().logs.map((row) => row.text).filter((text) => CURSOR_EVENTS.includes(text))
  return { play, pointers, actions, fire, cursorLogs, win, doc, captured, dispose, bind, setActive(value) { active = value } }
}

test('a quick browser drag released over the button clicks before EndDrag', async t => {
  const { pointers, fire, cursorLogs } = await bindStudioPlay(t)
  fire('pointerdown', 790, 450)
  fire('pointermove', 810, 450)
  fire('pointerup', 810, 450)
  await wait(PLAY_MOVE_THROTTLE_MS + 20)
  assert.deepEqual(pointers.map(({ type, x }) => `${type}:${x}`), ['down:790', 'move:810', 'up:810'])
  assert.deepEqual(cursorLogs(), ['CursorDown', 'CursorBeginDrag', 'CursorDrag', 'CursorUp', 'CursorClick', 'CursorEndDrag'])
})

test('pointerleave after a captured outside release or cancel does not overwrite the endpoint', async t => {
  const { play, pointers, fire } = await bindStudioPlay(t)
  const mouse = { pointerType: 'mouse' }
  for (const [x, y] of [[-0.1,450], [1600.1,450], [800,-0.1], [800,900.1]]) {
    fire('pointerdown',800,450,mouse)
    fire('pointermove',830,450,mouse)
    fire('pointerup',x,y,mouse)
    fire('pointerleave',x,y,mouse)
    await play.releaseKeys()
    const rows = pointers.splice(0)
    assert.deepEqual(rows.map(p=>p.type),['down','move','up'])
    assert.equal(rows.at(-1).x,x)
    assert.ok(Math.abs(rows.at(-1).y-y)<1e-9)
  }
  fire('pointerdown',800,450,mouse)
  fire('pointermove',810,450,mouse)
  await play.releaseKeys()
  fire('pointercancel',0,0,mouse)
  fire('pointerleave',0,0,mouse)
  await play.releaseKeys()
  assert.deepEqual(pointers.splice(0).map(p=>[p.type,p.x,p.y]),[['down',800,450],['move',810,450],['cancel',810,450]])
  // A normal hover can still leave, including after a click inside the canvas.
  for (const click of [false,true]) {
    fire('pointermove',811,450,mouse)
    if (click) {
      fire('pointerdown',811,450,mouse)
      fire('pointerup',811,450,mouse)
    }
    await play.releaseKeys()
    fire('pointerleave',1608,420,mouse)
    await play.releaseKeys()
    assert.deepEqual(pointers.map(p=>p.type), click ? ['move','down','up','move'] : ['move','move'])
    assert.deepEqual([pointers.at(-1).x,pointers.at(-1).y],[1608,420])
    pointers.length = 0
  }
  fire('pointermove',800,450,mouse)
  await play.releaseKeys()
  fire('pointerleave',800,450,mouse)
  await play.releaseKeys()
  assert.deepEqual([pointers.at(-1).x,pointers.at(-1).y],[-1,-1])
  fire('pointermove',800,450,mouse)
  await play.releaseKeys()
  await play.start()
  play.stopPolling()
  pointers.length = 0
  fire('pointerleave',1608,420,mouse)
  await play.releaseKeys()
  assert.deepEqual(pointers,[])
})

test('mouse chord edges settle once at left release even when the right button goes down first', async t => {
  const { play, fire, pointers, captured, cursorLogs, doc } = await bindStudioPlay(t)
  const button = (button,buttons) => ({pointerType:'mouse',button,buttons})
  for (const enabled of [true,false]) {
    play.setKeyInputEnabled(enabled)
    fire('pointerdown',795,450,button(2,2))
    fire('mousedown',795,450,button(2,2))
    fire('pointermove',800,450,button(0,3))
    fire('mousedown',800,450,button(0,3))
    assert.equal(captured.size,1)
    fire('pointermove',830,450,button(-1,3))
    // The release sample has returned over the pressed button. It must not
    // turn into a second Drag, or wait for the later pointerup on the right.
    fire('pointermove',802,450,button(0,2))
    doc.handlers.mouseup(button(0,2))
    assert.equal(captured.size,0)
    fire('pointerup',1010,450,button(2,0))
    doc.handlers.mouseup(button(2,0))
    await play.releaseKeys()
    assert.deepEqual(pointers.splice(0).map(p=>[p.type,p.x,!!p.primaryAction]),
      [['down',800,enabled],['move',830,false],['up',802,enabled]])
    assert.deepEqual(cursorLogs().slice(-6), ['CursorDown','CursorBeginDrag','CursorDrag','CursorUp','CursorClick','CursorEndDrag'])
  }
  assert.equal(cursorLogs().length,12)
})

test('browser clicks still click and pending moves coalesce without stale replays', async t => {
  const { pointers, fire, cursorLogs } = await bindStudioPlay(t)
  fire('pointerdown', 800, 450)
  fire('pointerup', 800, 450)
  fire('pointermove', 801, 450)
  fire('pointermove', 802, 450)
  await wait(PLAY_MOVE_THROTTLE_MS + 20)
  fire('pointermove', 803, 450)
  fire('pointerdown', 803, 450)
  fire('pointerup', 803, 450)
  await wait(PLAY_MOVE_THROTTLE_MS + 20)
  assert.deepEqual(pointers.map(({ type, x }) => `${type}:${x}`),
    ['down:800', 'up:800', 'move:802', 'move:803', 'down:803', 'up:803'])
  assert.deepEqual(cursorLogs(), ['CursorDown', 'CursorUp', 'CursorClick', 'CursorDown', 'CursorUp', 'CursorClick'])
})

test('move starts on the input queue and a busy worker only receives the latest unsent point before up', async t => {
  const started = []
  let resume
  const { fire, pointers, play } = await bindStudioPlay(t, { beforePointer: args => {
    started.push(args.x)
    if (args.x === 808) return new Promise(resolve => { resume = resolve })
  } })
  t.after(() => resume?.())
  fire('pointerdown', 800, 450)
  await play.releaseKeys()
  fire('pointermove', 808, 450)
  await Promise.resolve()
  assert.deepEqual(started, [800, 808], 'a free queue must not wait for a throttle timer')
  for (let i = 809; i <= 860; i++) {
    fire('pointermove', i, 450)
    await Promise.resolve()
  }
  fire('pointerup', 861, 450)
  fire('pointermove', 862, 450)
  assert.deepEqual(started, [800, 808])
  resume()
  await play.releaseKeys()
  assert.deepEqual(pointers.map(p => [p.type, p.x]), [
    ['down', 800], ['move', 808], ['move', 860], ['up', 861], ['move', 862],
  ])
})

test('a delayed pointer request keeps a completed gesture when the view goes inactive', async t => {
  let finishDown
  const started = []
  const { play, fire, pointers, cursorLogs, setActive } = await bindStudioPlay(t, { beforePointer: async args => {
    started.push(args.type)
    if (args.type === 'down') await new Promise(resolve => { finishDown = resolve })
  } })
  t.after(() => finishDown?.())
  const mouse = { pointerType:'mouse' }
  fire('pointerdown', 800, 450, mouse)
  fire('pointermove', 820, 450, mouse)
  fire('pointerup', 802, 450, mouse)
  await wait(0)
  assert.deepEqual(started, ['down'], 'the browser must wait for press delivery before sending move/release')
  assert.deepEqual(cursorLogs(), [])
  setActive(false)
  const drained = play.releaseInputs()
  fire('pointerdown', 800, 450, mouse)
  finishDown()
  await drained
  assert.deepEqual(pointers.map(p => [p.type,p.x,!!p.primaryAction]), [['down',800,true],['move',820,false],['up',802,true]])
  assert.deepEqual(cursorLogs(), ['CursorDown', 'CursorBeginDrag', 'CursorDrag', 'CursorUp', 'CursorClick', 'CursorEndDrag'])
})

test('queued pointer cancellation follows press and old input cannot enter a restarted Worker', async t => {
  let finishDown
  const { play, fire, pointers, cursorLogs, win } = await bindStudioPlay(t, { beforePointer: async args => {
    if (args.type === 'down') await new Promise(resolve => { finishDown = resolve })
  } })
  t.after(() => finishDown?.())
  fire('pointerdown', 800, 450)
  fire('pointermove', 810, 450)
  win.handlers.blur()
  fire('pointerup', 800, 450)
  await wait(0)
  assert.deepEqual(pointers, [])
  finishDown()
  await wait(0)
  assert.deepEqual(pointers.map(p => p.type), ['down', 'cancel'])
  assert.deepEqual(cursorLogs(), ['CursorDown', 'CursorUp'])
  pointers.length = 0
  fire('pointerdown', 800, 450)
  fire('pointermove', 810, 450)
  win.handlers.blur()
  await wait(0)
  play.reset()
  finishDown()
  await wait(PLAY_MOVE_THROTTLE_MS + 20)
  assert.deepEqual(pointers.map(p => p.type), ['down'], 'queued release belongs to the old generation')
})

test('blur, hidden pages, inactive views, player switches and unbinding cancel drag once and accept a new pointer', async t => {
  for (const reason of ['blur', 'hidden', 'inactive', 'player', 'unbind']) {
    const { play, fire, pointers, actions, cursorLogs, win, doc, captured, dispose, bind, setActive } = await bindStudioPlay(t, { playerCount: 2 })
    fire('pointerdown', 790, 450)
    fire('pointermove', 810, 450)
    await wait(PLAY_MOVE_THROTTLE_MS + 20)
    assert.deepEqual(cursorLogs(), ['CursorDown', 'CursorBeginDrag', 'CursorDrag'], reason)
    fire('pointermove', 820, 450) // this unsent move must not survive cancellation
    if (reason === 'blur') win.handlers.blur()
    if (reason === 'hidden') { doc.hidden = true; doc.handlers.visibilitychange(); doc.hidden = false }
    if (reason === 'inactive') { setActive(false); await play.releaseInputs(); setActive(true) }
    if (reason === 'player') {
      await play.view({ playerIndex: 2 })
      assert.deepEqual(actions.slice(-2), ['pointer', 'view'])
      await play.view({ playerIndex: 1 })
    }
    if (reason === 'unbind') { dispose(); bind() }
    fire('lostpointercapture', 820, 450)
    fire('pointerup', 820, 450)
    await wait(PLAY_MOVE_THROTTLE_MS + 20)
    assert.deepEqual(pointers.map(p => p.type), ['down', 'move', 'cancel'], reason)
    assert.deepEqual(cursorLogs(), ['CursorDown', 'CursorBeginDrag', 'CursorDrag', 'CursorUp', 'CursorEndDrag'], reason)
    assert.equal(captured.size, 0, reason)
    fire('pointerdown', 800, 450, { pointerId: 2 })
    fire('pointerup', 800, 450, { pointerId: 2 })
    await wait(0)
    assert.equal(cursorLogs().at(-1), 'CursorClick', reason)
    play.destroy()
  }
})

test('wheel pixels/lines/pages scale into canvas units and cancellation ignores a second touch', async t => {
  const calls = [], handlers = {}
  const play = createPlaySession({
    renderer: { async applyScene() {} },
    async api(action, args) {
      calls.push({ action, args })
      return { running: true, canvasWidth: 1600, canvasHeight: 900 }
    },
  })
  t.after(() => play.destroy())
  await play.start()
  play.stopPolling()
  const rect = { left: 10, bottom: 500, width: 800, height: 450 }
  const surface = {
    addEventListener(type, fn) { handlers[type] = fn }, removeEventListener(type) { delete handlers[type] },
    getBoundingClientRect: () => rect,
  }
  const dispose = play.bindInput(surface)
  // Successive moves can coalesce on either side of a wheel event, never across it.
  const move = clientX => handlers.pointermove({ pointerId: 1, clientX, clientY: 275 })
  move(300); move(310)
  handlers.wheel({ clientX: 320, clientY: 275, deltaMode: 0, deltaX: 0, deltaY: 1, preventDefault() {} })
  move(330); move(340)
  await play.releaseKeys()
  assert.deepEqual(calls.filter(c => c.action === 'pointer').map(c => [c.args.type, c.args.x]),
    [['move', 600], ['wheel', 620], ['move', 660]])
  calls.length = 0
  let prevented = 0
  for (const deltaMode of [0, 1, 2]) handlers.wheel({ clientX: 410, clientY: 275, deltaMode, deltaX: 1, deltaY: 2, preventDefault() { prevented++ } })
  await wait(0)
  const wheels = calls.filter(c => c.args?.type === 'wheel').map(c => c.args)
  assert.deepEqual(wheels.map(c => [c.x, c.y, c.deltaX, c.deltaY]), [[800, 450, 2, -4], [800, 450, 32, -64], [800, 450, 1600, -1800]])
  assert.equal(prevented, 3)
  const p = { pointerId: 1, clientX: 410, clientY: 275 }
  handlers.pointerdown(p)
  handlers.pointermove({ ...p, pointerId: 2, clientY: 240 })
  handlers.pointerup({ ...p, pointerId: 2 })
  handlers.pointermove({ ...p, clientY: 250 })
  handlers.pointercancel(p)
  handlers.pointerup(p)
  await wait(PLAY_MOVE_THROTTLE_MS + 20)
  assert.deepEqual(calls.filter(c => c.action === 'pointer' && c.args.type !== 'wheel').map(c => c.args.type), ['down', 'cancel'])
  calls.length = 0
  const mouse = {...p, pointerType:'mouse', button:0}
  handlers.pointerdown(mouse)
  handlers.pointermove({...mouse,clientX:435,button:-1,buttons:1})
  await wait(0)
  rect.width = 0
  handlers.pointermove({...mouse,clientX:450,button:-1,buttons:1})
  handlers.wheel({...mouse,deltaX:2,deltaY:4,preventDefault(){}})
  handlers.pointerup(mouse)
  handlers.pointerdown(mouse)
  handlers.mousedown(mouse)
  handlers.mouseup(mouse)
  handlers.pointerup(mouse)
  await play.releaseInputs()
  assert.deepEqual(calls.filter(c=>c.action==='pointer').map(({args:p})=>[p.type,p.x,p.y]),
    [['down',800,450],['move',850,450],['cancel',850,450]])
  assert.deepEqual(calls.filter(c=>c.action==='key').map(c=>c.args.key),['KeyboardNormalAttackKeyUp'])
  dispose()
  assert.equal(Object.keys(handlers).length, 0)
})

test('switching player view while a frame is in flight resumes frame driving and ignores the stale frame', async t => {
  const screen = display(60)
  const gate = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
  let pendingFrame = null
  let currentPlayer = 1
  let frameNo = 0
  const renderedPlayers = []
  const play = createPlaySession({
    frameScheduler: screen.scheduler,
    renderer: { async applyScene(scene) { renderedPlayers.push(scene.player) } },
    async api(action, args = {}) {
      if (action === 'start') {
        return { running: true, paused: false, fps: 60, frame: 0, time: 0, viewPlayerIndex: 1,
          scene: { format: 'tree-v1', reset: true, revision: 1, player: 1 } }
      }
      if (action === 'frame') {
        const myGate = pendingFrame
        pendingFrame = null
        if (myGate) await myGate.promise
        return { running: true, paused: false, fps: 60, frame: ++frameNo, time: frameNo / 60,
          viewPlayerIndex: myGate ? 1 : currentPlayer,
          scene: { format: 'tree-v1', revision: frameNo + 10, player: myGate ? 1 : currentPlayer } }
      }
      if (action === 'view') {
        currentPlayer = args.playerIndex
        return { running: true, paused: false, fps: 60, frame: frameNo, time: frameNo / 60,
          viewPlayerIndex: currentPlayer,
          scene: { format: 'tree-v1', reset: true, revision: 1, player: currentPlayer } }
      }
      return { running: action !== 'stop', fps: 60 }
    },
  })
  t.after(() => play.destroy())
  await play.start()

  // Case 1: in-flight frame settles AFTER view() finishes (the exact #32 deadlock).
  const stale1 = gate()
  pendingFrame = stale1
  await screen.run(20)
  await play.view({ playerIndex: 2 })
  assert.equal(play.snapshot.viewPlayerIndex, 2)
  stale1.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(play.snapshot.viewPlayerIndex, 2, 'stale frame must not overwrite the new view')
  const before = frameNo
  await screen.run(100)
  assert.ok(frameNo > before + 2, `frame driving must continue after view switch (${before} -> ${frameNo})`)
  assert.equal(renderedPlayers.at(-1), 2)

  // Case 2: in-flight frame settles AFTER the next generation's frame has already started.
  const stale2 = gate()
  pendingFrame = stale2
  await screen.run(20)
  await play.view({ playerIndex: 3 })
  const afterView3 = frameNo
  await screen.run(20) // sends a new gen frame for player 3
  stale2.resolve()
  await new Promise(resolve => setImmediate(resolve))
  await screen.run(80)
  assert.ok(frameNo > afterView3 + 2, 'stale frame settling late must not stall the new generation')
  assert.equal(play.snapshot.viewPlayerIndex, 3)
})

test('rapid back-to-back player view switches while inputs are releasing keep the latest selection', async t => {
  const gate = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
  const keyGate = gate()
  const views = []
  const handlers = {}
  const play = createPlaySession({
    renderer: { async applyScene() {} },
    async api(action, args = {}) {
      if (action === 'key') {
        await keyGate.promise
        return { running: true, paused: false, frame: 1, time: 0 }
      }
      if (action === 'view') {
        views.push(args.playerIndex)
        return { running: true, paused: false, frame: 1, time: 0, viewPlayerIndex: args.playerIndex }
      }
      return { running: action !== 'stop', paused: false, frame: 1, time: 0, viewPlayerIndex: 1, canvasWidth: 1280, canvasHeight: 720 }
    },
  })
  t.after(() => play.destroy())
  await play.start()
  play.stopPolling()
  const surface = {
    addEventListener(type, fn) { handlers[type] = fn }, removeEventListener(type) { delete handlers[type] },
    getBoundingClientRect: () => ({ left: 0, bottom: 720, width: 1280, height: 720 }),
  }
  play.bindInput(surface)
  handlers.keydown({ code: 'Space', key: ' ', preventDefault() {} })
  const first = play.view({ playerIndex: 2 })
  const second = play.view({ playerIndex: 3 })
  keyGate.resolve()
  await Promise.all([first, second])
  assert.deepEqual(views, [3], 'superseded view switch during releaseInputs must not overwrite the latest choice')
  assert.equal(play.snapshot.viewPlayerIndex, 3)
})

test('light pause/resume actions update snapshot.paused immediately before the next frame', async t => {
  let paused = false
  const play = createPlaySession({
    renderer: { async applyScene() {} },
    async api(action) {
      if (action === 'pause') paused = true
      if (action === 'resume') paused = false
      return { running: action !== 'stop', paused, frame: 5, time: 0.2, fps: 30 }
    },
  })
  t.after(() => play.destroy())
  await play.start()
  play.stopPolling()
  assert.equal(play.snapshot.paused, false)
  await play.act('pause')
  assert.equal(play.snapshot.paused, true)
  await play.act('resume')
  assert.equal(play.snapshot.paused, false)
})
