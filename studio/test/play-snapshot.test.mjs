import test from 'node:test'
import assert from 'node:assert/strict'
import { createRuntime } from '../../client/lua-runtime/src/index.js'
import { createServer } from '../../server/index.js'
import { SimulatorController } from '../host/controller.js'
import { createStudio } from '../index.js'
import { playSnapshot } from '../play/session.js'
import { replayCase } from '../autotest/runner.js'

function fixture(t, count = 2) {
  const runtime = createRuntime({ canvasWidth: 200, canvasHeight: 200 })
  t.after(() => runtime.destroy())
  const root = runtime.addRoot({ name: 'Root', kind: 'container', active: true, sizeDeltaX: 200, sizeDeltaY: 200,
    children: Array.from({ length: count }, (_, i) => ({ name: `Image${i}`, kind: 'image', active: true, imageId: 100001,
      sizeDeltaX: 20, sizeDeltaY: 20, imageColor: 0xffffffff })) })
  const session = { runtime, compiled: { canvasId: 'pc-16-9', platform: 'PC' } }
  const scene = sceneRev => playSnapshot(session, { view: true, compact: true, sceneRev }).scene
  return { runtime, root, session, scene }
}

test('targeted reads preserve tree geometry, duplicate names and live IDs without expanding children', t => {
  const { runtime, root, session } = fixture(t)
  const [a, b] = root.children
  root.localRotationZ = 30
  a.name = b.name = 'same'
  const get = options => playSnapshot(session, { outlines: true, ...options })
  const tree = get({ inspect: true }).tree[0]
  const partial = get({ controlNames: ['same', 'missing'], controlIds: [a.Id, root.Id, root.Id] })
  assert.deepEqual(partial.tree, [])
  assert.deepEqual(partial.controls, [...tree.children, { ...tree, children: [] }])
  assert.deepEqual(get({ controlNames: ['same'], firstPerName: true }).controls, [tree.children[0]])
  assert.deepEqual(get({ controlNames: ['same'], firstPerName: true, controlIds: [b.Id] }).controls, tree.children)
  root.SetVisible(false)
  const hidden = get({ inspect: true, controlIds: [a.Id] })
  assert.equal(hidden.controls[0].visible, true)
  assert.equal(hidden.controls[0].activeInHierarchy, true)
  assert.equal(hidden.controls[0].visibleInHierarchy, false)
  assert.deepEqual(hidden.controls[0], hidden.tree[0].children[0])
  root.SetVisible(true)
  assert.equal(get({ controlIds: [a.Id] }).controls[0].visibleInHierarchy, true)
  a.SetAnchoredPosition(15, 30)
  root.active = false
  assert.equal(get({ controlIds: [a.Id] }).controls[0].visibleInHierarchy, false)
  assert.deepEqual(get({ controlIds: [a.Id] }).controls, [get({ inspect: true }).tree[0].children[0]])
  runtime.destroyControl(a)
  assert.deepEqual(get({ controlIds: [a.Id] }).controls, [])
  assert.deepEqual(get({ controlNames: ['same'] }).controls.map(c => c.id), [b.Id])
  assert.throws(() => get({ controlIds: ['n1'] }), /controlIds/)
  assert.throws(() => get({ controlNames: 'same' }), /controlNames/)
})

test('log reads skip server state and layout and respect both compact tails', t => {
  const { session, runtime } = fixture(t)
  const server = session.server = createServer()
  t.after(() => server.destroy())
  for (const msg of ['a', 'b']) { server.log('info', msg); runtime.log('info', msg) }
  const full = playSnapshot(session, { inspect: true })
  server.snapshot = () => assert.fail('unexpected server snapshot')
  const logs = playSnapshot(session, { logsOnly: true, compact: true, logLimit: 1 })
  assert.deepEqual(logs.logs, full.logs.slice(-1))
  assert.deepEqual(logs.serverLogs, full.server.logs.slice(-1))
  assert.equal(logs.tree, undefined)
  assert.throws(() => playSnapshot(session, { logsOnly: true, inspect: true }), /logsOnly/)
})

test('Studio validates the requested snapshot before committing an input or a restart', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  s.playStart({ playerCount: 2, recordUpdates: true })
  const probe = { x: 800, y: 450 }
  const held = s.playPointer('down', probe.x, probe.y, { probe, primaryAction: true })
  const before = s.playSaveCase()
  const bad = { probe: { x: 800, y: NaN } }
  assert.throws(() => s.playPointer('up', 900, 450, bad), /probe/)
  assert.throws(() => s.playKey('KeyboardJumpKeyDown', bad), /probe/)
  assert.throws(() => s.playClick('预设按钮', bad), /probe/)
  assert.throws(() => s.playSetView(2, { controlIds: null }), /controlIds/)
  assert.throws(() => s.playStep(.02, { controlNames: 'Button' }), /controlNames/)
  assert.throws(() => s.playPause({ logsOnly: true, paint: true }), /logsOnly/)
  assert.throws(() => s.playStart(bad), /probe/)
  assert.throws(() => s.playSetCanvas('mobile-16-9', { keyHintDevice: 'pad' }), /key hint/)
  assert.throws(() => s.playRunCase({ events: [] }, { playerCount: 0 }), /playerCount/)
  const state = s.playGet({ probe })
  assert.equal(state.paused, false)
  assert.equal(state.audio.sessionId, held.audio.sessionId)
  assert.equal(state.viewPlayerIndex, held.viewPlayerIndex)
  assert.deepEqual(state.probe, held.probe)
  assert.deepEqual(s.playSaveCase(), before)
  assert.equal(s.playPointer('up', 900, 450, { ...bad, observe: false, primaryAction: true }), null)
  assert.equal(s.playGet({ probe }).probe.cursor.press, null)
})

test('replay skips intermediate reads and batches simultaneous named assertions', t => {
  const { session, runtime } = fixture(t)
  const reads = []
  const report = replayCase({
    step: dt => runtime.step(dt),
    snapshot(options) { reads.push(options); return playSnapshot(session, options) },
  }, { events: [], asserts: [
    { kind: 'control', at: 1, name: 'Image0', field: 'width', equals: 20 },
    { kind: 'tree', at: 1, name: 'Image1', exists: true },
  ] })
  assert.equal(report.passed, true)
  assert.equal(report.frame, 30)
  assert.deepEqual(reads, [{ controlNames: ['Image0', 'Image1'], controlIds: [], firstPerName: true }, undefined])
})

test('independent scene viewers merge changes, removals and hidden restoration without advancing idle revisions', t => {
  const { runtime, root, scene } = fixture(t)
  const [a, b] = root.children
  const first = scene()
  assert.equal(first.reset, true)
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(scene(first.revision), { format: 'tree-v1', revision: first.revision, count: 3, reset: false, changed: [], removed: [] })
    assert.equal(scene().revision, first.revision, 'a full read must not invalidate another viewer')
  }
  a.SetAnchoredPosition(10, 0)
  const fast = scene(first.revision)
  assert.equal(fast.reset, false)
  assert.deepEqual(fast.changed.map(n => [n.id, n.matrix.tx]), [[a.Id, 10]])
  a.SetAnchoredPosition(20, 0)
  b.SetVisible(false)
  const hidden = scene(fast.revision)
  assert.deepEqual(hidden.removed, [b.Id])
  b.SetVisible(true)
  const restored = scene(hidden.revision)
  assert.deepEqual(restored.changed.map(n => n.id), [b.Id])
  runtime.destroyControl(a)
  scene(restored.revision)
  const slow = scene(first.revision)
  assert.equal(slow.reset, false)
  assert.deepEqual(slow.removed, [a.Id])
  assert.equal(slow.changed.filter(n => n.id === b.Id).length, 1)
  const merged = new Map(first.nodes.map(n => [n.id, n]))
  for (const id of slow.removed) merged.delete(id)
  for (const node of slow.changed) merged.set(node.id, node)
  const sorted = nodes => [...nodes].sort((a, b) => a.id - b.id)
  assert.deepEqual(sorted(merged.values()), sorted(scene().nodes))

  const full = scene()
  full.nodes[0].matrix.tx = 999
  slow.changed[0].matrix.tx = 999
  assert.equal(scene().nodes.some(n => n.matrix.tx === 999), false, 'responses cannot mutate the cached scene')
  for (const revision of [0, -1, 0.5, NaN, slow.revision + 1]) assert.equal(scene(revision).reset, true)
  runtime.destroyControl(b)
  const empty = scene(slow.revision)
  assert.equal(empty.count, 0)
  assert.deepEqual(new Set(empty.removed), new Set([root.Id, b.Id]))
  assert.equal(scene(empty.revision).reset, false, 'an empty scene is still a valid delta base')
  assert.deepEqual(scene().nodes, [])
})

test('scene history is bounded by revision count and changed IDs; expired readers get a current reset', t => {
  for (const [count, changes] of [[1, 121], [100, 101]]) {
    const { root, scene } = fixture(t, count)
    const first = scene()
    let latest = first
    for (let i = 1; i <= changes; i++) {
      for (const child of root.children) child.SetAnchoredPosition(i, 0)
      latest = scene(latest.revision)
      assert.equal(latest.reset, false, 'current viewers remain incremental even as old history expires')
    }
    const reset = scene(first.revision)
    assert.equal(reset.reset, true)
    assert.equal(reset.revision, latest.revision)
    assert.equal(reset.count, count + 1)
    assert.deepEqual(reset.nodes.filter(n => n.kind === 'image').map(n => n.matrix.tx), Array(count).fill(changes))
  }
})

test('player switches and Worker restarts invalidate earlier viewers even when revision numbers match', async t => {
  const controller = new SimulatorController('', { clockMode: 'manual' })
  t.after(() => controller.dispose())
  const get = args => controller.play('get', { view: true, ...args })
  let current = (await controller.play('start', { playerCount: 2, view: true })).scene
  const first = current.revision
  for (const playerIndex of [2, 1]) {
    const next = (await controller.play('view', { playerIndex, view: true, sceneRev: current.revision })).scene
    assert.equal(next.reset, true)
    assert.ok(next.revision > current.revision)
    assert.equal((await get({ sceneRev: first })).scene.reset, true)
    assert.equal((await get({ sceneRev: next.revision })).scene.reset, false)
    current = next
  }
  const previous = await controller.play('start', { view: true })
  const root = (await controller.play('get', { inspect: true })).tree[0]
  const selected = await controller.play('get', { controlNames: [root.name], controlIds: [root.id] })
  assert.deepEqual(selected.controls[0], { ...root, children: [] })
  const logs = await controller.play('get', { logsOnly: true })
  assert.deepEqual(logs.logs, previous.logs)
  assert.equal(logs.tree, undefined)
  const restarted = await controller.play('start', { view: true })
  assert.equal(restarted.scene.revision, previous.scene.revision)
  const stale = await get({ sceneRev: previous.scene.revision, sceneSessionId: previous.audio.sessionId })
  assert.equal(stale.scene.reset, true)
  assert.notEqual(stale.audio.sessionId, previous.audio.sessionId)
  const caughtUp = await get({ sceneRev: stale.scene.revision, sceneSessionId: stale.audio.sessionId })
  assert.equal(caughtUp.scene.reset, false)
  assert.deepEqual(caughtUp.scene.changed, [])
})

test('compact play snapshots copy only history tails and leave full history available', t => {
  const { runtime, session } = fixture(t, 0)
  const server = session.server = createServer()
  t.after(() => server.destroy())
  session.history = { events: [] }
  let oldCopies = 0
  const oldValue = { toJSON() { oldCopies++; return [7] } }
  for (let i = 0; i < 105; i++) {
    const params = [{ type: 'IntList', value: [i] }]
    const inbound = server.receiveFromClient(`in-${i}`, params)
    const outbound = server.sendToClient(`out-${i}`, params)
    // Instrument retained records after the transport has copied the payload.
    if (i < 5) for (const row of [inbound, outbound]) row.params[0].value = oldValue
    server.log('info', `log-${i}`)
    runtime.log('info', `client-${i}`)
    session.history.events.push({ t: i, kind: 'key', payload: { key: 'KeyboardJumpKeyDown' } })
  }
  oldCopies = 0
  const compact = playSnapshot(session, { compact: true })
  assert.equal(oldCopies, 0, 'discarded history must not be copied before slicing')
  for (const rows of [compact.server.inbound, compact.server.outbound, compact.server.logs, compact.logs, compact.history]) assert.equal(rows.length, 100)
  assert.equal(compact.server.inbound[0].name, 'in-5')
  assert.equal(compact.server.outbound.at(-1).name, 'out-104')
  assert.equal(compact.server.logs.at(-1).text, 'log-104')
  assert.equal(compact.logs[0].text, 'client-5')
  assert.equal(compact.history[0].t, 5)
  assert.equal(compact.historyCount, 105)
  compact.server.inbound[0].params[0].value[0] = -1
  const full = playSnapshot(session)
  assert.ok(oldCopies > 0)
  assert.equal(full.server.inbound[5].params[0].value[0], 5)
  assert.deepEqual(compact.server.logs, full.server.logs.slice(-100))
  assert.equal(full.server.logs.length, 315, 'each step logs inbound, outbound and manual output')
  for (const rows of [full.server.inbound, full.server.outbound, full.logs, full.history]) assert.equal(rows.length, 105)
  assert.equal(server.snapshot({ historyLimit: 0 }).inbound.length, 0)
})

test('rolling logs retain the newest thousand rows without truncating replay inputs', t => {
  const { runtime, session } = fixture(t, 0)
  session.server = createServer()
  t.after(() => session.server.destroy())
  session.history = { events: [] }
  for (let i = 0; i < 1100; i++) {
    session.server.log('info', String(i))
    runtime.log('info', String(i))
    session.history.events.push({ t: i, kind: 'key', payload: { key: 'KeyboardJumpKeyDown' } })
  }
  const full = playSnapshot(session)
  assert.equal(full.history.length, 1100)
  for (const logs of [full.logs, full.server.logs]) {
    assert.equal(logs.length, 1000)
    assert.equal(logs[0].text, '100')
    assert.equal(logs.at(-1).text, '1099')
  }
  const limited = playSnapshot(session, { compact: true, logLimit: 250 })
  assert.equal(limited.logs.length, 250)
  assert.equal(limited.server.logs[0].text, '850')
})
