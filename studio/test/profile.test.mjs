import test from 'node:test'
import assert from 'node:assert/strict'
import { createRuntime } from 'qxqy-lua-runtime'
import { createStudio } from '../index.js'
import { SimulatorController } from '../host/controller.js'
import { playSnapshot, stepPlay } from '../play/session.js'

test('projected counts follow parent moves, clipping edges and reparenting independently of scene reads', t => {
  const runtime = createRuntime({ canvasWidth: 100, canvasHeight: 100 })
  t.after(() => runtime.destroy())
  const s = { runtime, compiled: { canvasId: 'test', platform: 'pc' }, history: { events: [] } }
  const image = { kind: 'image', active: true, sizeDeltaX: 10, sizeDeltaY: 10, imageId: 100001, imageColor: 0xffffffff }
  const root = runtime.addRoot({ kind: 'container', active: true, children: [
    { kind: 'container', active: true, children: [image] }, { kind: 'container', active: true, anchoredPositionX: 100 },
    { ...image, enableMask: true, hideImage: true }, { ...image, sizeDeltaY: 0 },
    { ...image, imageColor: 0xffffff }, { ...image, anchoredPositionX: 56, anchoredPositionY: 56, localRotationZ: 45 },
  ] })
  const [parent, outside] = root.children
  const child = parent.children[0]
  const sample = () => {
    // The preceding scene read consumes the renderer's dirty flags. It must
    // neither discard a local edit nor be required to invalidate the profile.
    playSnapshot(s, { view: true, compact: true })
    stepPlay(s, 0)
    const { inside, changed, dirtyImages, reappeared } = playSnapshot(s, { profile: {} }).profile.sample
    return [inside, changed, dirtyImages, reappeared]
  }
  assert.equal(playSnapshot(s, { profile: { op: 'start' } }).profile.sample.inside, 1)
  parent.SetAnchoredPosition(55, 0)
  assert.deepEqual(sample(), [0, 1, 0, 0])
  parent.SetLocalRotation(0, 0, 45)
  assert.deepEqual(sample(), [1, 1, 0, 0])
  parent.SetVisible(false)
  assert.deepEqual(sample(), [0, 1, 0, 0])
  child.parent = outside
  assert.deepEqual(sample(), [0, 1, 0, 1])
  outside.SetAnchoredPosition(0, 0)
  assert.deepEqual(sample(), [1, 1, 0, 0])
  child.SetLocalRotation(90, 0, 0)
  assert.deepEqual(sample(), [0, 1, 0, 0])
  child.SetLocalRotation(0, 0, 0)
  outside.SetLocalScale(-1, 1, 1)
  assert.deepEqual(sample(), [1, 2, 0, 0])
})

test('deep samples separate successful Lua setters, distinct targets, local changes and pending dirt', t => {
  const runtime = createRuntime({ canvasWidth: 100, canvasHeight: 100 })
  t.after(() => runtime.destroy())
  const s = { runtime, compiled: { canvasId:'test', platform:'pc' }, viewPlayerIndex:1, audioSessionId:'test' }
  const image = { kind:'image', active:true, sizeDeltaX:10, sizeDeltaY:10, imageId:100001, imageColor:0xffffffff }
  const root = runtime.addRoot({ kind:'container', active:true, children:[{ ...image, name:'a' },
    { ...image, name:'b', anchoredPositionX:55 }, { ...image, imageSource:'Prefab', imageColor:0 },
    { kind:'container', active:false, children:[image] }] })
  runtime.registerTemplate(42, { kind:'container', active:true, children:[image] })
  runtime.mountScript({ control:root, path:'test', source:`
    function OnStart() script:EnableUpdate(true) end
    function OnUpdate(dt)
      local a = script.object:GetChild('a')
      assert(script.object:SetAsLastSibling() == false)
      a:SetAnchoredPosition(0,0)
      a:SetAnchoredPosition(0,0)
      a.imageColor = 0xffffffff
      a:SetImage(Enum.ImageSource.StaticReference,100001)
      pcall(function() a:SetAnchoredPosition('bad',2) end)
      pcall(function() a.imageColor = 'bad' end)
      script.object:GetChild('b'):SetLocalRotation(0,0,45)
    end` })
  const read = profile => playSnapshot(s, { profile }).profile
  assert.deepEqual(read({}), { enabled:false })
  const single = read({ op:'snapshot', group:'subtree', summary:false })
  assert.equal(single.enabled, false)
  assert.deepEqual([single.sample.total, single.sample.inside, single.ranking.total], [6, 1, 2])
  assert.equal(single.ranking.rows[0].count, 6)
  assert.equal(single.ranking.rows[0].images, 4)
  assert.deepEqual(single.ranking.rows[0].ids, [root.Id])
  assert.deepEqual(read({}), { enabled:false })
  const first = read({op:'start'}).sample
  assert.deepEqual([first.total,first.hidden,first.resources,first.images,first.basic,first.prefab,first.inside], [6,2,2,4,3,1,1])
  const created = runtime.instantiate(42,root)
  stepPlay(s)
  const { sample, groups } = read({group:'all'})
  assert.deepEqual([sample.position,sample.rotation,sample.color,sample.image,sample.writes,sample.written], [2,1,1,1,5,2])
  assert.match(groups.script.rows[0].key,/^test #\d+$/)
  assert.equal(groups.script.rows[0].hot[0].writes,4)
  assert.deepEqual([groups.subtree.rows[0].count, groups.subtree.rows[0].images, groups.subtree.rows[0].writes,
    groups.subtree.rows[0].dirtyImages, groups.subtree.rows[0].inside], [8,5,5,5,3])
  assert.deepEqual(read({ op:'snapshot' }).sample, sample)
  assert.equal(read({}).enabled, true)
  assert.deepEqual([sample.created,sample.dynamic,sample.inside,sample.dirtyImages],[2,2,3,5])
  assert.equal(root.children.find(c=>c.name==='a')._playDirty,true)
  runtime.destroyControl(created)
  stepPlay(s)
  const next = read({history:2})
  assert.equal(next.sample.destroyed,2)
  assert.equal(next.sample.changed,0)
  assert.equal(next.stats.writes.n,2)
  assert.equal(next.history.length,2)
  assert.equal(next.stats.inside.frame,1)
  assert.equal(read({frame:1}).sample.total,8)
  assert.equal(next.trend[0][1], null)
  assert.deepEqual(next.trend[1], [1, sample.updateMs, sample.inside, sample.writes, sample.dirtyImages, sample.changed, sample.sampleMs])
})

test('static references, same-frame churn, shifted siblings and individual script writes are counted separately', t => {
  const runtime = createRuntime()
  t.after(() => runtime.destroy())
  const s = { runtime }
  const read = profile => playSnapshot(s, { profile }).profile
  const image = { kind: 'image', active: true, sizeDeltaX: 5, sizeDeltaY: 5, imageId: 100001, imageColor: 0xffffffff }
  runtime.registerTemplate(55, image)
  runtime.registerTemplate(60, { kind: 'reference', referencedPrefabIndex: 55 })
  const root = runtime.addRoot({ kind: 'container', active: true, children: [
    { ...image, name: 'first' }, { ...image, name: 'other' }, { kind: 'reference', referencedPrefabIndex: 55 },
  ] })
  for (const [path, code] of [['one', 'o:SetAsFirstSibling(); o.name="first"'], ['two', 'o:SetSizeDelta(9, 9)']]) {
    runtime.mountScript({ control: root, path, source: `
      function OnStart() script:EnableUpdate(true) end
      function OnUpdate(dt) local o = script.object:GetChild('first'); ${code} end` })
  }
  const first = read({ op: 'start' }).sample
  assert.deepEqual([first.total, first.images, first.dynamic], [5, 3, 0])
  const live = runtime.instantiate(60, root)
  runtime.destroyControl(runtime.instantiate(60, root))
  stepPlay(s)
  const { sample, groups } = read({ group: 'all' })
  assert.deepEqual([sample.total, sample.dynamic, sample.dynamicImages, sample.created, sample.destroyed], [7, 2, 1, 4, 2])
  assert.deepEqual([sample.writes, sample.written, sample.hierarchy, sample.size, sample.other, sample.changed], [3, 1, 1, 1, 1, 3])
  assert.deepEqual(groups.script.rows.map(r => [r.key.split(' ')[0], r.count, r.writes]).sort(), [['one', 1, 2], ['two', 1, 1]])
  assert.equal(groups.subtree.rows.find(r => r.ids[0] === live.Id).images, 1)
  stepPlay(s)
  const unchanged = read({}).sample
  assert.deepEqual([unchanged.writes, unchanged.changed], [3, 0])
})

test('worker profile reads preserve scene deltas and follow the driver lease', async t => {
  const controller = new SimulatorController()
  t.after(() => controller.dispose())
  const page = { driverId: 'a' }
  const read = (op, owner = page) => controller.play('get', { ...owner, profile:{op} })
  const initial = await controller.play('start', { ...page, playerCount:2, view:true, compact:true })
  const first = await read('start')
  assert.ok(first.profile.sample.total > 0)
  assert.equal(first.tree,undefined)
  for (const action of ['start', 'step', 'device', 'stop', 'runCase']) {
    await assert.rejects(controller.play(action, { profile: { op: 'stop' } }), /profile/)
  }
  for (const bad of [{ light: true }, { view: true }, { outlines: true }, { logsOnly: true }, { controlIds: [] },
    { profile: { group: null } }, { profile: { history: -1 } }, { profile: { frame: 2.5 } }, { profile: { budgetMs: 0 } }]) {
    await assert.rejects(controller.play('get', { ...page, profile: { op: 'stop' }, ...bad }), /profile/)
  }
  assert.equal((await read('read')).profile.latest, first.frame)
  const next = await controller.play('frame', { ...page, view:true, sceneRev:initial.scene.revision, dt:1/60 })
  assert.ok(!next.scene.reset)
  assert.equal((await read('read')).profile.stats.sceneMs.n,1)
  await controller.play('view', { ...page, playerIndex:2 })
  await assert.rejects(controller.play('get', { ...page, profile: { op: 'start', player: 1 } }), /player changed/)
  await controller.play('view', { ...page, playerIndex:1 })
  assert.equal((await read('read')).profile.enabled,false)
  await read('start')
  await controller.play('attach',{ driverId:'b' })
  assert.deepEqual(await read('stop'),{preempted:true})
  assert.equal((await read('read',{})).profile.enabled,false)
})

test('rank and example budgets limit history without losing totals or exposing mutable samples', t => {
  const runtime = createRuntime({ canvasWidth: 100, canvasHeight: 100 })
  t.after(() => runtime.destroy())
  const s = { runtime }
  const children = Array.from({ length: 220 }, (_, i) => ({ kind:'image', active:true,
    sizeDeltaX:10, sizeDeltaY:10, imageId:i+100001, imageColor:0xffffffff }))
  runtime.addRoot({ kind:'container', active:true, children })
  const read = profile => playSnapshot(s, { profile }).profile
  const start = read({ op: 'start', group: 'all' })
  assert.equal(start.groups.resource.total, children.length)
  assert.ok(start.groups.resource.rows.length <= 5 * 40)
  assert.equal(start.groups.parent.rows[0].ids.length, 16)
  assert.equal(start.sample.resources, children.length)
  start.sample.resources = 0
  start.groups.parent.rows[0].ids[0] = -1
  const next = read({ summary:false })
  assert.equal(next.stats, undefined)
  assert.equal(next.sample.resources, children.length)
  assert.ok(next.ranking.rows[0].ids[0] > 0)
})

test('a small image-heavy subtree remains discoverable when larger non-image branches fill the ranking', t => {
  const runtime = createRuntime()
  t.after(() => runtime.destroy())
  const container = { kind: 'container', active: true }
  const children = Array.from({ length: 50 }, (_, i) => ({ ...container, name: `large-${i}`,
    children: [container, container, container] }))
  // Hidden images contribute to counts and dirt, but cannot qualify via the
  // on-screen ranking. None of these controls were changed or written by Lua.
  const image = { kind: 'image', active: false, imageId: 100001, imageColor: 0xffffffff }
  children.push({ ...container, name: 'small', children: [image, image] })
  runtime.addRoot({ ...container, children })
  const { ranking } = playSnapshot({ runtime }, { profile: { op: 'snapshot', group: 'subtree' } }).profile
  assert.equal(ranking.total, 52)
  assert.equal(ranking.rows.length, 41)
  const row = ranking.rows.find(r => r.key.endsWith(' small'))
  assert.deepEqual([row.count, row.images, row.dirtyImages, row.inside], [3, 2, 2, 0])
})

test('history and ownership are bounded per player and discarded on restart', () => {
  const studio = createStudio()
  studio.playStart({ playerCount:2 })
  try {
    const get = (profile,profileOwner = null) => studio.playGet({profile,profileOwner})
    get({op:'start'},'page')
    assert.equal(get({op:'stop'}).writable,false)
    assert.equal(get({}).profile.enabled,true)
    studio.playSetView(2)
    assert.equal(get({}).profile.enabled,false)
    get({op:'start'})
    studio.releasePlayProfile('page')
    for(let i=0;i<302;i++) studio.playStep(1/60,{observe:false})
    assert.equal(get({history:300}).profile.history.length,300)
    assert.equal(get({frame:2}).profile.sample,null)
    assert.equal(get({frame:3}).profile.ranking,null)
    assert.throws(()=>get({history:301}),/profile/)
    studio.playSetView(1)
    assert.equal(get({}).profile.enabled,false)
    studio.playStart({playerCount:2,viewPlayerIndex:2})
    assert.equal(get({}).profile.enabled,false)
  } finally { studio.playStop() }
})
