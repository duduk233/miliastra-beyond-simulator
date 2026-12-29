import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { setTimeout as delay } from 'node:timers/promises'
import { SimulatorController } from '../host/controller.js'
import { createStudio } from '../index.js'

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} ${actual} != ${expected}`)

async function timedWorker(t) {
  const worker = new Worker(new URL('./fixtures/worker-clock.mjs', import.meta.url), { execArgv: [] })
  t.after(() => worker.terminate())
  assert.deepEqual(await once(worker, 'message'), ['ready'])
  let id = 0
  return async (action, args = {}, { busy, idle } = {}) => {
    const response = once(worker, 'message')
    worker.postMessage({ id: ++id, action, args, busy, idle })
    const [reply] = await response
    assert.equal(reply.id, id)
    assert.ok(reply.ok, reply.error)
    return reply.value
  }
}

test('time spent returning a scene or replay cannot add unpresented updates to a driving page', async t => {
  const play = await timedWorker(t)
  const slow = { busy: 1600 }, driverId = 'page', owner = { driverId }
  const check = async (value, expected, action) => {
    assert.equal(value.frame, expected.length, action)
    // Two timer firings: one could release a stale lease, the next could tick.
    for (const idle of [50, 300]) {
      const state = await play('get', { light: true }, { idle })
      assert.equal(state.frame, value.frame, action)
    }
    assert.deepEqual((await play('saveCase')).updateDts, expected, action)
  }
  await check(await play('start', { ...owner, recordUpdates: true, archive: createStudio().archiveData() }, slow), [], 'start')
  await check(await play('frame', { ...owner, dt: .031 }, slow), [.031], 'frame')
  await check(await play('attach', owner, slow), [.031], 'attach')
  await check(await play('view', { ...owner, playerIndex: 1 }, slow), [.031], 'view')
  const replay = await play('runCase', { ...owner, case: { updateDts: [.02, 0] } }, slow)
  await check(replay.snapshot, [.02, 0], 'runCase')
  await play('get', { light: true }, { idle: 700 })
  const background = await play('get', { light: true }, { idle: 50 })
  assert.equal(background.frame, 3, 'idle observations do not renew a lease')
})

test('a realtime tool replay starts its background clock at the returned endpoint', async t => {
  const play = await timedWorker(t)
  await play('start', { archive: createStudio().archiveData() })
  await play('get', { light: true }, { idle: 24 }) // a partial interval belongs to the old game
  const result = await play('runCase', { case: { updateDts: [.031] } }, { busy: 1600 })
  const first = await play('get', { light: true }, { idle: 20 })
  assert.equal(first.frame, result.frame)
  const second = await play('get', { light: true }, { idle: 20 })
  assert.equal(second.frame, result.frame + 1)
  assert.deepEqual((await play('saveCase')).updateDts, [.031, 1 / 30])
})

test('a driving page owns the clock: each frame advances by its capped dt and the Worker clock waits', { timeout: 10000 }, async t => {
  const controller = new SimulatorController()
  t.after(() => controller.dispose())
  const start = await controller.play('start', { driverId: 'page-a', recordUpdates: true })
  await delay(300)
  near((await controller.play('get', { light: true })).time, start.time, 'no Worker ticks while the page drives')
  const first = await controller.play('frame', { driverId: 'page-a', dt: 0.05 })
  near(first.time - start.time, 0.05)
  assert.equal(first.frame, start.frame + 1, 'one Lua update per presented frame')
  const capped = await controller.play('frame', { driverId: 'page-a', dt: 5 })
  near(capped.time - first.time, 1 / 3, 'Unity-style maximum dt')
  await controller.play('pause', { driverId: 'page-a' })
  const paused = await controller.play('frame', { driverId: 'page-a', dt: 0.05 })
  near(paused.time, capped.time, 'a paused game does not advance')
  assert.equal(paused.paused, true)
  const saved = await controller.play('saveCase')
  assert.deepEqual(saved.updateDts, [0.05, 1 / 3], 'record the dt received by Lua, omitting paused display refreshes')
  assert.equal(saved.events.at(-1).update, 2)
  assert.equal((await controller.play('runCase', { case: saved, driverId: 'page-a' })).frame, paused.frame)
})

test('page replay pauses at a failed capture check without recording a synthetic pause', async t => {
  const c = new SimulatorController('', { clockMode: 'manual' })
  t.after(() => c.dispose())
  const page = { driverId: 'inspect' }
  await c.play('start', page)
  const point = { x: 800, y: 450 }
  const spec = { updateDts: [.016, 0, .017], events: [
    { kind: 'pointer', update: 0, type: 'down', ...point },
    { kind: 'pointer', update: 1, type: 'move', x: 500, y: 590 },
    { kind: 'pointer', update: 2, type: 'up', x: 500, y: 590 },
  ], asserts: [{ kind: 'hit', update: 1, ...point, equals: '预设按钮', cursor: { capture: null } }] }
  const report = await c.play('runCase', { ...page, case: spec })
  assert.equal(report.passed, false)
  const state = await c.play('frame', { ...page, dt: .1, probe: point })
  assert.deepEqual([report.snapshot.paused, state.paused, state.frame, state.time], [true, true, 1, .016])
  assert.equal(state.probe.cursor.capture.name, '预设按钮')
  assert.equal(state.probe.cursor.dragging, true)
  const saved = await c.play('saveCase')
  assert.deepEqual(saved.events.map(e => e.payload.type), ['down', 'move'])
  assert.deepEqual(saved.updateDts, [.016])
  const step = await c.play('step', { ...page, dt: 0 })
  assert.deepEqual([step.frame, step.paused, step.time], [2, true, .016])
  const tool = await c.play('runCase', { case: spec })
  assert.equal(tool.snapshot.paused, false, 'a tool controls its own clock')
})

test('released or abandoned leases hand the game back to the Worker clock', { timeout: 15000 }, async t => {
  const controller = new SimulatorController()
  t.after(() => controller.dispose())
  await controller.play('start', { driverId: 'page-a', recordUpdates: true })
  const leased = await controller.play('frame', { driverId: 'page-a', dt: 0.1 })
  await controller.play('release', { driverId: 'page-a' })
  await delay(400)
  const background = await controller.play('get', { light: true })
  assert.ok(background.time - leased.time > 0.2, `a hidden page keeps the game running: ${background.time - leased.time}`)
  // A page whose frames stalled measures the whole gap; the Worker already covered it.
  const resumed = await controller.play('frame', { driverId: 'page-a', dt: 5 })
  assert.ok(resumed.time >= background.time + 1 / 30 - 1e-9, 'the owner resumes from the Worker progress')
  assert.ok(resumed.time - background.time < 0.2, `the stalled gap is not counted twice: ${resumed.time - background.time}`)
  await delay(300)
  near((await controller.play('get', { light: true })).time, resumed.time, 'resuming suspends the Worker clock again')
  await delay(1200)
  const abandoned = await controller.play('get', { light: true })
  assert.ok(abandoned.time > resumed.time, 'a page that stops sending frames cannot freeze the game')
  const attached = await controller.play('attach', { driverId: 'page-b' })
  const saved = (await controller.play('history')).case
  assert.equal(saved.updateDts.length, attached.frame)
  assert.equal(saved.updateDts[0], 0.1)
  assert.ok(saved.updateDts.slice(1).every(dt => dt === 1 / 30), 'the stalled gap is absent from the recording')
  const replay = await controller.play('runCase', { case: saved, driverId: 'page-b' })
  assert.equal(replay.frame, attached.frame)
  assert.equal(replay.snapshot.time, attached.time)
})

test('driver changes release the old page once, keeping tool presses and replay endpoints intact', async t => {
  const c = new SimulatorController('', { clockMode:'manual' })
  t.after(() => c.dispose())
  const point = { x:800, y:450 }
  const read = () => c.play('get', { probe:point })
  const edge = (driverId, type, extra = {}) => c.play('pointer', { driverId, type, ...point, ...extra })
  const move = 'KeyboardMoveForwardKeyDown'
  await c.play('start', { driverId:'a', recordUpdates:true, canvasId:'pc-16-9', playerCount:2 })
  await c.play('key', { driverId:'a', key:move })
  await edge('a','down',{ primaryAction:true })
  await edge('a','move',{ x:817, y:456, origin:'top-left' })
  await c.play('pause', { driverId:'a' })
  await c.play('release', { driverId:'a' })
  await c.play('attach', { driverId:'a' })
  const held = await read()
  assert.equal(held.probe.cursor.dragging, true)
  const next = await c.play('attach', { driverId:'b', probe:point })
  assert.equal(next.probe.cursor.press, null)
  assert.deepEqual(next.history.slice(held.historyCount).map(e => [e.update,e.payload.typeName || e.payload.type]),
    [[0,'KeyboardMoveForwardKeyUp'],[0,'KeyboardNormalAttackKeyUp'],[0,'cancel']])
  assert.deepEqual(next.history.at(-1).payload, { type:'cancel',x:817,y:444 })
  assert.deepEqual(await edge('a','up',{primaryAction:true}), { preempted:true })
  await c.play('attach', { driverId:'c' })
  assert.equal((await read()).historyCount, next.historyCount)

  // An explicit tool input can replace a physical press. The new owner should
  // be able to continue the tool's gesture, including the still-held action.
  await c.play('key',{ driverId:'c',key:move })
  await edge('c','down',{primaryAction:true})
  await c.play('key',{ key:move })
  await edge(undefined,'down',{ x:809,primaryAction:true })
  const tool = await read()
  await c.play('attach',{ driverId:'d' })
  assert.equal((await read()).historyCount, tool.historyCount)
  assert.deepEqual((await read()).probe.cursor.press, {x:809,y:450})
  await edge(undefined,'up',{primaryAction:true})
  await c.play('key',{ key:'KeyboardMoveForwardKeyUp' })

  // A step from a tool preempts the old page; its later Up is rejected.
  await edge('d','down')
  const beforeStep = await read()
  await assert.rejects(c.play('step',{dt:-1}), /non-negative/)
  assert.equal((await c.play('get',{driverId:'d'})).historyCount, beforeStep.historyCount)
  assert.deepEqual((await read()).probe.cursor.press, point)
  await c.play('step',{dt:.025})
  const stepped = await read()
  assert.equal(stepped.probe.cursor.press, null)
  assert.equal(stepped.history.at(-1).payload.type, 'cancel')
  assert.equal(stepped.history.at(-1).update, 0)
  assert.deepEqual(await edge('d','up'), {preempted:true})
  const recorded = await c.play('saveCase')
  assert.equal((await c.play('runCase', { case:recorded })).passed,true)
  assert.deepEqual(await c.play('saveCase'),recorded)

  await c.play('attach',{ driverId:'e' })
  await edge('e','down',{primaryAction:true})
  await c.play('runCase',{ driverId:'e',case:{events:[{ kind:'pointer',type:'down',...point,update:0 }]}})
  await c.play('attach',{ driverId:'f' })
  const replay = await read()
  assert.deepEqual(replay.probe.cursor.press,point)
  assert.equal(replay.historyCount,1)
})

test('changing players drains old page input before the switch without releasing a tool capture on the destination', async t => {
  const c = new SimulatorController('', { clockMode:'manual' })
  t.after(() => c.dispose())
  const probe = { x:800, y:450 }
  await c.play('start',{ playerCount:2, viewPlayerIndex:2, recordUpdates:true })
  await c.play('pointer',{ type:'down', ...probe })
  await c.play('view',{ playerIndex:1 })
  const driverId = 'page'
  await c.play('attach',{driverId})
  await c.play('pointer',{ driverId, type:'down', x:790, y:451, primaryAction:true })
  await assert.rejects(c.play('view',{ playerIndex:3 }), /playerIndex/)
  await c.play('view',{ playerIndex:1 })
  const held = await c.play('get',{driverId,probe})
  assert.deepEqual(held.probe.cursor.press,{x:790,y:451})
  const switched = await c.play('view',{playerIndex:2,probe})
  assert.deepEqual(switched.probe.cursor.press,probe)
  assert.deepEqual(switched.history.slice(held.historyCount).map(e => e.payload.typeName || e.payload.type || e.kind),
    ['KeyboardNormalAttackKeyUp','cancel','view'])
  assert.deepEqual(await c.play('pointer',{ driverId,type:'up',...probe }),{preempted:true})
  assert.deepEqual((await c.play('get',{probe})).probe.cursor.press,probe)
  const recorded = await c.play('saveCase')
  await c.play('runCase',{case:recorded})
  assert.deepEqual((await c.play('get',{probe})).probe.cursor.press,probe)
  assert.equal((await c.play('view',{playerIndex:1,probe})).probe.cursor.press,null)
})

test('a rejected observation cannot take over a page, release its drag or change its recording', async t => {
  const c = new SimulatorController('', { clockMode: 'manual' })
  t.after(() => c.dispose())
  const driverId = 'owner', probe = { x: 800, y: 450 }
  await c.play('start', { driverId, playerCount: 2, recordUpdates: true })
  await c.play('pointer', { driverId, type: 'down', ...probe, primaryAction: true })
  const held = await c.play('pointer', { driverId, type: 'move', x: 817, y: 459, probe })
  const recording = await c.play('saveCase')
  const invalid = { probe: { x: null, y: 450 } }
  assert.deepEqual(await c.play('frame', { driverId: 'stale', ...invalid }), { preempted: true })
  for (const [action, args, error] of [
    ['attach', { driverId: 'other', ...invalid }, /probe/],
    ['step', { dt: .1, controlNames: [false] }, /controlNames/],
    ['view', { playerIndex: 2, controlIds: [0] }, /controlIds/],
    ['frame', { driverId, dt: .08, view: true, logsOnly: true }, /logsOnly/],
    ['pointer', { driverId, type: 'up', ...probe, primaryAction: true, ...invalid }, /probe/],
    ['fps', { driverId, fps: 60, ...invalid }, /probe/],
    ['pause', { driverId, ...invalid }, /probe/],
    ['device', { canvasId: 'mobile-16-9', ...invalid }, /probe/],
    ['start', { driverId: 'other', ...invalid }, /probe/],
  ]) {
    await assert.rejects(c.play(action, args), error)
    const state = await c.play('get', { driverId, probe })
    assert.equal(state.preempted, undefined, action)
    assert.equal(state.audio.sessionId, held.audio.sessionId, action)
    assert.equal(state.viewPlayerIndex, 1, action)
    assert.equal(state.paused, false, action)
    assert.equal(state.fps, held.fps, action)
    assert.deepEqual(state.probe, held.probe, action)
    assert.deepEqual(await c.play('saveCase'), recording, action)
  }
  const next = await c.play('attach', { driverId: 'next', probe })
  assert.deepEqual(next.history.slice(held.historyCount).map(e => e.payload.typeName || e.payload.type),
    ['KeyboardNormalAttackKeyUp', 'cancel'])
})

test('a rejected restart preserves the active drag, live video and recorded update boundary', async t => {
  const c = new SimulatorController('', { clockMode: 'manual' })
  t.after(() => c.dispose())
  const driverId = 'owner', probe = { x: 800, y: 450 }
  await c.play('start', { driverId, playerCount: 2, viewPlayerIndex: 2, recordUpdates: true })
  await c.play('pointer', { driverId, type: 'down', ...probe, primaryAction: true })
  await c.play('step', { driverId, dt: .02 })
  const held = await c.play('pointer', { driverId, type: 'move', x: 823, y: 456, probe })
  assert.equal(held.probe.cursor.dragging, true)
  const saved = await c.play('saveCase')
  const video = await c.play('video', { driverId, op: 'liveStart', fps: 60 })
  assert.equal(video.status, 'live')
  for (const [action, args, error] of [
    ['start', { canvasId: 'unknown' }, /canvas preset/],
    ['start', { canvasId: false }, /canvas/],
    ['device', { canvasId: ['pc-16-9'] }, /canvas/],
    ['start', { clockMode: 'unknown' }, /clockMode/],
    ['start', { fps: 25 }, /fps/],
    ['start', { recordUpdates: 'true' }, /recordUpdates/],
    ['start', { playerCount: true }, /playerCount/],
    ['device', { canvasId: 'mobile-16-9', viewPlayerIndex: [1] }, /playerIndex/],
    ['view', { playerIndex: true }, /playerIndex/],
    ['device', { canvasId: 'mobile-16-9', playerCount: 17 }, /playerCount/],
    // A new Worker uses the archived one-player default, not the live override.
    ['device', { canvasId: 'pc-16-9', viewPlayerIndex: 2 }, /playerIndex/],
    ['start', { keyHintDevice: 'unknown' }, /key hint/],
    ['runCase', { case: { events: [] }, keyHintDevice: 'unknown' }, /key hint/],
    ['runCase', { case: { events: [] }, playerCount: 0 }, /playerCount/],
    ['runCase', { case: { events: [] }, recordUpdates: 1 }, /recordUpdates/],
    ['runCase', { case: { events: [{ kind: 'view', playerIndex: [1] }] } }, /playerIndex/],
    ['runCase', { case: { canvasId: ['pc-16-9'], events: [] } }, /canvas/],
  ]) {
    await assert.rejects(c.play(action, args), error)
    const state = await c.play('get', { driverId, probe })
    assert.equal(state.audio?.sessionId, held.audio.sessionId, action)
    assert.equal(state.viewPlayerIndex, 2)
    assert.deepEqual(state.probe, held.probe)
    assert.deepEqual(await c.play('saveCase'), saved)
    assert.equal((await c.play('video', { op: 'status' })).videoId, video.videoId)
  }
  const up = await c.play('pointer', { driverId, type: 'up', ...probe, primaryAction: true, probe })
  assert.equal(up.probe.cursor.capture, null)
  assert.equal(up.historyCount, saved.events.length + 1)
  assert.equal(up.history.at(-1).update, 1)
  assert.equal((await c.play('device', { driverId, canvasId: 'mobile-16-9' })).canvasWidth, 1280)
  assert.equal((await c.play('video', { op: 'status' })).status, 'idle')
})

test('the newest page or a tool that starts or steps play takes over; the old page can neither drive nor stop it', { timeout: 15000 }, async t => {
  const controller = new SimulatorController('', { clockMode: 'manual' })
  t.after(() => controller.dispose())
  await controller.play('start', { driverId: 'page-a' })
  await controller.play('frame', { driverId: 'page-a', dt: 0.1 })
  const attached = await controller.play('attach', { driverId: 'page-b', view: true, compact: true, sceneRev: 0 })
  near(attached.time, 0.1, 'attach keeps the game')
  for (const action of ['frame', 'get', 'capture', 'key', 'step', 'pause', 'release', 'stop']) {
    assert.deepEqual(await controller.play(action, { driverId: 'page-a', dt: 1, key: 'KeyboardJumpKeyDown' }), { preempted: true }, action)
  }
  // An old tab closing the HTTP connection must not turn a denied stop into
  // an unconditional Worker termination, before or after dispatch.
  await assert.rejects(controller.play('stop', {driverId:'page-a'}, AbortSignal.abort()), /aborted/)
  const close = new AbortController()
  const late = controller.play('stop', {driverId:'page-a'}, close.signal)
  close.abort()
  assert.deepEqual(await late, {preempted:true})
  assert.ok(controller.worker, 'a preempted stop leaves the new owner running')
  near((await controller.play('frame', { driverId: 'page-b', dt: 0.1 })).time, 0.2)

  // Tool observation and input go through without taking the game away.
  await controller.play('key', { key: 'KeyboardJumpKeyDown', light: true })
  await controller.play('get', { light: true })
  near((await controller.play('frame', { driverId: 'page-b', dt: 0.1 })).time, 0.3)

  // A tool that advances time without a driver id takes over from the page.
  near((await controller.play('step', { dt: 0.5 })).time, 0.8)
  assert.deepEqual(await controller.play('frame', { driverId: 'page-b', dt: 0.1 }), { preempted: true })

  // Starting again is an explicit takeover; a tool start leaves no page owner.
  await controller.play('start', { driverId: 'page-b' })
  near((await controller.play('frame', { driverId: 'page-b', dt: 0.1 })).time, 0.1)
  await controller.play('start')
  assert.deepEqual(await controller.play('frame', { driverId: 'page-b', dt: 0.1 }), { preempted: true })
  assert.equal((await controller.play('stop')).running, false, 'tools can still stop play')
  assert.equal(controller.worker, null)
})

test('a stale page cannot change the recording or the frame rate used on a device switch', async t => {
  const c = new SimulatorController('', {clockMode:'manual'})
  t.after(() => c.dispose())
  await c.play('start',{driverId:'old', fps:60})
  await c.play('attach',{driverId:'new'})
  const video = op => c.play('video',{op, audio:false})
  assert.equal((await video('start')).status,'recording')
  assert.deepEqual(await c.play('runCase',{driverId:'old',case:{events:[]}}),{preempted:true})
  assert.equal((await video('status')).status,'recording')
  await assert.rejects(c.play('runCase',{case:{updateDts:[-1]}}), /non-negative/)
  const probe = {x:800,y:450}, driverId = 'new'
  await c.play('pointer',{driverId, type:'down', ...probe, primaryAction:true})
  const held = await c.play('step',{driverId, dt:.02, probe})
  // This error occurs after the replay has created controls and received a
  // press. Keep the original session, recording and capture together.
  await assert.rejects(c.play('runCase',{case:{playerCount:1, events:[
    {kind:'pointer',type:'down',x:819,y:451,update:0}, {kind:'view',playerIndex:2,update:1},
  ]}}), /playerIndex/)
  const preserved = await c.play('get',{driverId,probe})
  assert.equal(preserved.audio.sessionId, held.audio.sessionId)
  assert.deepEqual(preserved.probe.cursor, held.probe.cursor)
  assert.deepEqual(preserved.history, held.history)
  assert.equal((await video('status')).status,'recording')
  assert.equal((await video('pause')).status,'paused')
  assert.equal((await c.play('get',{driverId:'new',light:true})).fps,60)
  await video('cancel')
  assert.deepEqual(await c.play('fps',{driverId:'old',fps:30}),{preempted:true})
  assert.equal((await c.play('device',{driverId:'new',canvasId:'mobile-16-9'})).fps,60)
})
