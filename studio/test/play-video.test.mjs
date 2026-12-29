import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { SimulatorController } from '../host/controller.js'
import { createWebm } from '../host/video-encoder.js'
import { videoPainterCount, videoPipeline } from '../host/video-pipeline.js'
import { renderVideo } from '../host/video-render.js'
import { diffControlTrees, diffVideoTracks, PlayVideos } from '../host/videos.js'
import { newTimeline, addVideoFrame, finalizeTimeline, videoFrame, TRACK_BUDGET } from '../play/video-timeline.js'
import { validateVideoLayouts } from '../play/video-layout.js'
import { serveByteRange } from '../host/http-range.js'
import { AudioAssetStore, sharedAudioAssets } from '../host/audio-assets.js'
import { installCatalogs, knownAsset } from '../assets/catalog-sync.js'
import { createStudio } from '../index.js'
import { PassThrough } from 'node:stream'
import { Worker } from 'node:worker_threads'
import { tone } from './fixtures/tone.js'
import { createCanvas } from '@napi-rs/canvas'
import { BufferSource, EncodedPacketSink, Input, WEBM } from 'mediabunny'

async function recordingFixture(t, args) {
  const root = await mkdtemp(join(tmpdir(), 'qx-video-'))
  const c = new SimulatorController(root, { clockMode: 'manual' })
  t.after(async () => { await c.dispose(); await rm(root, { recursive: true, force: true }) })
  const video = (op, args = {}) => c.play('video', { op, ...args })
  async function ready(status) {
    const { videoId, total } = status
    while (status.status === 'encoding') {
      await delay(40)
      status = await video('status', { videoId })
    }
    assert.equal(status.status, 'ready', status.error)
    assert.equal(status.frames, total)
    return status
  }
  await c.play('start', args)
  return { root, c, video, ready }
}

test('isolated replay video trims pauses, saves WebM and links annotations to recorded controls and input', { timeout: 60000 }, async t => {
  const { root, c, video, ready } = await recordingFixture(t)
  await video('start', { fps: 30, clicks: true })
  await c.play('step', { dt: .1 })
  await video('pause')
  await c.play('step', { dt: .2 })
  await video('resume')
  await c.play('pointer', { type: 'down', x: 50, y: 50 })
  await c.play('step', { dt: .1 })
  const status = await ready(await video('stop'))
  const { videoId } = status
  assert.equal(status.frames, 6)
  assert.equal(status.exportStats.remainingMs, 0)
  assert.ok(status.exportStats.framesPerSecond > 0)
  assert.deepEqual((await video('status', { videoId })).exportStats, status.exportStats)
  assert.equal(status.duration, .2)
  assert.equal((await c.play('get')).frame, 3)
  const { path } = await video('save', { videoId })
  const bytes = await readFile(join(root, path))
  assert.equal(bytes.readUInt32BE(), 0x1a45dfa3)
  assert.ok(bytes.includes('V_VP8') && bytes.includes('A_OPUS'))
  assert.deepEqual(Buffer.from((await video('chunk', { videoId, offset: 0 })).data, 'base64'), bytes)
  const at = .15
  const frame = await video('frame', { videoId, at })
  assert.ok(frame.state.time >= .3 && frame.state.recent.some(e => e.kind === 'pointer'))
  const edit = { videoId, at, revision: 0, annotations: [{ type: 'point', targetId: 2, text: 'move' }] }
  await video('annotate', edit)
  await assert.rejects(video('annotate', edit), /changed/)
  const { notes } = await video('get', { videoId })
  assert.equal(notes[0].state.videoTime, at)
  assert.equal(notes[0].annotations[0].target.runtimeId, 2)
  await assert.rejects(video('export', { case: { events: [] }, duration: 301 }), /300/)
  await video('export', { case: { events: [] }, duration: 2, fps: 60, audio: false })
  await assert.rejects(video('frame', { videoId, at }), /expired/)
  await video('cancel')
  assert.equal((await video('status')).status, 'idle')
})

test('recording continues from the applied replay prefix and preserves its tick rate and player', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t, { fps: 30 })
  const report = await c.play('runCase', { case: { playerCount: 2, dt: 1/60, keyHintDevice: 'controller',
    events: [{ t: 1/60, kind: 'view', playerIndex: 2 }, { t: 2/60, kind: 'view', playerIndex: 1 }],
    asserts: [{ kind: 'log', at: 1/60, contains: 'fail before second input' }] } })
  assert.equal(report.passed, false)
  assert.equal((await c.play('get')).viewPlayerIndex, 2)
  await video('start', { fps: 60, audio: false })
  await c.play('step')
  await c.play('pointer', { type: 'down', x: 100, y: 90 })
  await c.play('step')
  const spec = await c.play('saveCase')
  assert.equal(spec.keyHintDevice, 'controller')
  assert.equal(spec.dt, 1/60)
  assert.deepEqual(spec.events.map(e => e.kind), ['view', 'pointer'])
  const { videoId } = await ready(await video('stop'))
  const start = await video('frame', { videoId, at: 0 })
  assert.equal(start.state.viewPlayerIndex, 2)
  assert.equal(start.state.frame, 1)
  const end = await video('frame', { videoId, at: .05 })
  assert.equal(end.state.viewPlayerIndex, 2)
  assert.equal(end.state.recent.at(-1).kind, 'pointer')
})

test('saved cases retain idle time and AI markers round-trip through millisecond player timestamps', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t, { fps: 60, playerCount: 2 })
  await c.play('step', { dt: 5 })
  const saved = await c.play('saveCase')
  assert.equal(saved.duration, 5)
  assert.equal((await c.play('history')).case.duration, 5)
  const idle = await video('export', { case: saved, audio: false })
  assert.equal(idle.total, 150)
  await video('cancel', { videoId: idle.videoId })
  await c.play('start', { fps: 60, playerCount: 2 })
  await c.play('step')
  await c.play('view', { playerIndex: 2 })
  const spec = await c.play('saveCase')
  const { videoId, frames } = await ready(await video('export', { case: spec, fps: 60, audio: false }))
  assert.equal(frames, 2)
  const at = 1/60
  assert.equal((await video('frame', { videoId, at })).state.viewPlayerIndex, 2)
  const annotations = [{ type: 'point', targetId: 2, text: 'second frame' }]
  const marked = await video('annotate', { videoId, at, revision: 0, annotations })
  assert.deepEqual(marked.markers, [.017])
  const reopened = await video('frame', { videoId, at: .017 })
  assert.equal(reopened.initial[0].text, 'second frame')
  const removed = await video('annotate', { videoId, at: .017, revision: reopened.revision, annotations: [] })
  assert.deepEqual(removed.markers, [])
  const downsampled = await ready(await video('export', { case: spec, fps: 30, audio: false }))
  assert.equal((await video('frame', { videoId: downsampled.videoId, at: .033 })).state.viewPlayerIndex, 2)
})

test('variable-step video uses the callback clock for player changes, assertions and its final sample', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t, { recordUpdates:true })
  await c.play('step',{ dt:.011 })
  assert.deepEqual((await c.play('history')).case.updateDts,[.011])
  const spec = { dt:1/30, playerCount:2, updateDts:[.01,.01,.046,.015],
    events:[{ kind:'view', update:2, playerIndex:2 },{ kind:'view', update:4, playerIndex:1 }],
    asserts:[{ kind:'log', update:3, contains:'absent' }] }
  for (const audio of [false,true]) {
    const { videoId, frames, assertFailures } = await ready(await video('export', { case:spec, fps:60, audio }))
    assert.equal(frames,6)
    assert.equal(assertFailures.length,1)
    assert.equal(assertFailures[0].simTime,.066)
    const states = await Promise.all([1,2,3,4,5].map(async i => (await video('frame', { videoId, at:i/60 })).state))
    assert.deepEqual(states.map(s => [s.frame,s.viewPlayerIndex]),[[1,1],[2,2],[2,2],[3,2],[4,1]])
  }
  assert.equal((await c.play('get')).frame,1)
})

test('recorded idle tail and zero-dt batches have a final picture; deliberate cuts keep boundary diagnostics', { timeout: 60000 }, async t => {
  const { video, ready } = await recordingFixture(t)
  const spec = { dt:1/60, playerCount:2, updateDts:[0,.013,0,.027,0], events:[
    {kind:'view',update:0,playerIndex:2}, {kind:'view',update:1,playerIndex:1},
    {kind:'pointer',update:1,type:'wheel',x:150,y:90,deltaX:-4.5,deltaY:32},
    {kind:'pointer',update:2,type:'down',x:150,y:90,primaryAction:true},
    {kind:'pointer',update:3,type:'up',x:180,y:90,primaryAction:true},
  ] }
  const full = await ready(await video('export',{case:spec,fps:30,audio:false}))
  assert.equal(full.frames,3)
  const states = await Promise.all([0,1,2].map(async i => (await video('frame',{videoId:full.videoId,at:i/30})).state))
  assert.deepEqual(states.map(s=>[s.frame,s.viewPlayerIndex]),[[1,1],[3,1],[5,1]])
  assert.deepEqual(states.at(-1).recent.at(-3).payload,{type:'wheel',x:150,y:90,deltaX:-4.5,deltaY:32})
  assert.deepEqual(states.at(-1).recent.slice(-2).map(e=>[e.payload.type,e.payload.primaryAction,e.update]),[['down',true,2],['up',true,3]])
  assert.ok(Math.abs(states.at(-1).time-.04)<1e-9)
  for (const audio of [false,true]) {
    const cut = await ready(await video('export',{case:{ ...spec,asserts:[{kind:'log',update:5,contains:'absent'}] },duration:.04,fps:30,audio}))
    assert.equal(cut.frames,2)
    assert.deepEqual(cut.assertFailures.map(r=>[r.update,r.at]),[[5,.04]])
  }
  const skipped = await ready(await video('export',{case:{ ...spec,asserts:[{kind:'log',update:5,contains:'absent'}] },
    duration:.04,fps:30,audio:false,markAsserts:false}))
  assert.equal(skipped.frames,2)
  assert.equal(skipped.assertFailures,undefined)
  await assert.rejects(video('export',{case:{updateDts:Array(72001).fill(0)}}),/72000/)
})

test('video comparisons retain image source and type even when the same control and ID are reused', () => {
  const track = newTimeline()
  track.duration = 1
  const image = { id: 7, kind: 'image', name:'badge', imageId:20003723 }
  for (const [frame, imageSource, imageType] of [[0,'StaticReference',null],[1,'Prefab','Stretch'],[2,'Prefab','Basic']]) {
    addVideoFrame(track,frame/10,{ frame, scene:{ revision:frame,nodes:[] },tree:[{ ...image,imageSource,imageType }] })
  }
  const trees = [0,.1,.2].map(at=>videoFrame(track,at).tree)
  assert.deepEqual(diffControlTrees(trees[0],trees[1])[0].fields, {
    imageSource:{before:'StaticReference',after:'Prefab'},imageType:{before:null,after:'Stretch'},
  })
  assert.deepEqual(diffControlTrees(trees[1],trees[2])[0].fields,{imageType:{before:'Stretch',after:'Basic'}})
  assert.deepEqual(diffControlTrees([image],trees[2]),[])
  const legacy = { ...newTimeline(), duration: 1, frames: [{ at: 0, layout: 0 }], layouts: ['[[[0,[]]],[]]'],
    records: [JSON.stringify({ ...image, imageSource: 'Prefab', imageType: 'Basic' })] }
  const old = videoFrame(legacy, 0).tree
  assert.equal(old[0].imageType, 'Basic')
  assert.equal('imageIssue' in old[0], false, 'do not reconstruct old diagnostics from a newer catalog')
  assert.deepEqual(diffControlTrees(old, trees[2]), [])
})

test('moving a group preserves its late drag, child order and exact geometry through JSON and live frame selection', () => {
  const track = newTimeline()
  const sample = frame => {
    const x = 200 + frame / 32, y = 200 - frame / 16
    const children = Array.from({ length: 480 }, (_, i) => {
      const dx = (i % 40) + (i < 12 ? frame / 8 : 0), dy = Math.floor(i / 40)
      return { id: i + 2, kind: 'image', name: 'Pic', anchoredPositionX: dx, anchoredPositionY: dy,
        visible: true, active: true, box: { left: x + dx, bottom: y + dy, width: 1, height: 1 },
        imageId: i === 0 && frame >= 155 ? 20001566 : 100001, children: [] }
    })
    if (frame >= 160 && frame < 200) children.reverse()
    // An absolute value which cannot be reconstructed by subtracting and
    // adding a large offset must survive just as precisely as ordinary boxes.
    children[30].anchoredPositionX = 1e15
    children[30].box.left = .1
    const tree = [{ id: 1, name: 'root', kind: 'container', active: true, visible: frame !== 160,
      anchoredPositionX: x, anchoredPositionY: y, box: { left: x, bottom: y, width: 40, height: 12 }, children }]
    const nodes = children.map(({ id, name, kind, anchoredPositionX: tx, anchoredPositionY: ty }, z) => ({
      id, name, kind, z, parent: 1, sourceWidth: 1, sourceHeight: 1,
      matrix: { a: z < 4 ? Math.cos(frame / 9) : 1, b: 0, c: 0, d: 1, tx, ty: z === 2 ? ty + .25 : ty },
    }))
    return { frame, time: frame / 60, tree, scene: { revision: frame, nodes } }
  }
  for (let i = 0; i <= 220; i++) addVideoFrame(track, Math.round(i * 1000 / 60) / 1000, sample(i))
  const selected = [0, 4, 150, 155, 160, 199, 200, 220]
  track.frames = selected.map((i, j) => ({ ...track.frames[i], at: j / 10 }))
  track.duration = .8
  const restored = JSON.parse(JSON.stringify(finalizeTimeline(track)))
  validateVideoLayouts(restored)
  for (const j of [7, 0, 3, 2, 5, 1, 4, 6]) {
    const want = sample(selected[j])
    const got = videoFrame(restored, j / 10)
    assert.equal(got.state.controlsAvailable, true, `missing frame ${want.frame}`)
    assert.equal(got.state.frame, want.frame)
    assert.deepEqual(got.scene.nodes, want.scene.nodes)
    const root = got.tree[0]
    assert.deepEqual(root.box, want.tree[0].box)
    assert.equal(root.children.length, 480)
    for (const [i, child] of root.children.entries()) {
      const row = want.tree[0].children[i]
      assert.deepEqual([child.id, child.box, child.anchoredPositionX, child.anchoredPositionY, child.imageId, child.visibleInHierarchy],
        [row.id, row.box, row.anchoredPositionX, row.anchoredPositionY, row.imageId, want.tree[0].visible])
    }
    if (want.frame === 160) assert.deepEqual(videoFrame(restored, j / 10, { compact: true }).tree, [])
  }
})

test('a held frame can change a hidden cursor owner without a new paint revision or update', () => {
  const track = newTimeline()
  track.duration = .1
  for (const showCursor of [false, true]) {
    addVideoFrame(track, showCursor ? .05 : 0, { frame: 0, time: 0, scene: { revision: 1, nodes: [] },
      tree: [{ id: 2, name: 'Group', kind: 'container', active: true, visible: false, showCursor }] })
  }
  assert.equal(videoFrame(track, 0).tree[0].showCursor, false)
  assert.equal(videoFrame(track, .05).tree[0].showCursor, true)
})

test('a partial motion sample is rolled back with the rest of an over-budget frame', () => {
  const track = newTimeline()
  track.duration = .1
  const frame = x => ({ frame: x, tree: [{ id: 1, name: 'Pic', kind: 'image', anchoredPositionX: x,
    anchoredPositionY: 3, box: { left: x, bottom: 3, width: 5, height: 6 } }],
    scene: { nodes: [{ id: 1, matrix: { a: 1, b: 0, c: 0, d: 1, tx: x + .5, ty: 3 } }] } })
  addVideoFrame(track, 0, frame(0))
  const before = structuredClone(track)
  track.size = TRACK_BUDGET - 32 // Enough for the anchor but not for the matrix.
  addVideoFrame(track, .05, frame(1))
  for (const k of ['records', 'layouts', 'motion']) assert.deepEqual(track[k], before[k], k)
  assert.equal(videoFrame(track, 0).tree[0].box.left, 0)
  assert.equal(videoFrame(track, .05).state.controlsAvailable, false)
})

test('published recordings reject incomplete motion and broken layout references before replacing a readable review', async t => {
  const { root: workspace, c, video } = await recordingFixture(t)
  const { videoId } = await video('export', { case: { events: [] }, duration: .1, audio: false, wait: true })
  const saved = await video('save', { videoId })
  const copy = () => JSON.parse(JSON.stringify(c.videos.job.track))
  const receiver = new PlayVideos()
  t.after(() => receiver.dispose())
  const publish = track => receiver.importReview(workspace, { ...saved, track })
  for (const elapsedMs of [-1, 1.25, '42', null]) {
    assert.throws(() => receiver.importReview(workspace, { ...saved, exportStats: { elapsedMs }, track: copy() }), /invalid video review/i)
  }
  const legacy = { duration: .1, frames: [{ at: 0, layout: 0 }], layouts: ['[[[0,[]]],[]]'],
    records: ['{"id":1,"name":"legacy"}'], marks: [], revision: 0 }
  assert.equal(publish(legacy).status, 'ready')
  const key = Object.keys(copy().motion).find(k => JSON.parse(copy().records[k]).local)
  assert.ok(key)
  const [tree, painted] = JSON.parse(copy().layouts[0])
  const root = JSON.parse(copy().records[tree])[0]
  const rootNode = JSON.parse(copy().records[root])
  const face = JSON.parse(copy().records[painted])[0]
  const faceNode = JSON.parse(copy().records[face])
  assert.equal(faceNode.id, rootNode.id)
  for (const layout of ['[[[9,[]]],[]]', '[[[0,null]],[]]', '[[],[7]]', '[[[0,[]],[0,[]]],[]]']) {
    assert.throws(() => publish({ ...legacy, layouts: [layout] }), /video layout/i)
  }
  assert.throws(() => publish({ ...legacy, records: ['{"id":1,"stateId":9}'] }), /video layout/i)
  for (const mutate of [
    track => { track.layoutVersion = 99 },
    track => { track.frames[0].layout = track.layouts.length },
    track => { track.frames[0].sample = -1 },
    track => { track.motion = [] },
    track => { delete track.motion[key] },
    track => { track.motion[key].pop() },
    track => { track.motion[key][1] = null },
    track => { track.motion[key].push(2, 5, 6, 1, 7, 8) },
    track => { track.motion[key][0] = 1 },
    track => { track.records[root] = JSON.stringify({ ...rootNode, parentId: rootNode.id }) },
    track => { track.records[root] = JSON.stringify({ ...rootNode, stateId: tree }) },
    track => { track.records[root] = JSON.stringify({ ...rootNode, local: [0, 1] }) },
    track => { track.records[tree] = JSON.stringify([root, root]) },
    track => { track.records[tree] = '[]' },
    track => { track.records[painted] = JSON.stringify([root]) },
    track => { track.records[painted] = JSON.stringify([face, face]) },
    track => { track.records[face] = JSON.stringify({ ...faceNode, parent: faceNode.id }) },
    track => { track.records[face] = JSON.stringify({ ...faceNode, id: 98765 }) },
    track => { track.records[root] = JSON.stringify({ ...rootNode, stateId: JSON.parse(track.layouts[0])[2] }) },
    track => { track.layouts[0] = JSON.stringify([tree, painted, tree]) },
    track => { delete track.layoutVersion },
  ]) {
    const track = copy()
    mutate(track)
    assert.throws(() => publish(track), /video (motion|layout)/i, String(mutate))
    assert.equal(videoFrame(receiver.job.track, 0).tree[0].name, 'legacy')
  }
  // Invalid review metadata must not displace a valid job with a different ID.
  const prior = receiver.job
  const bad = { ...saved, videoId: '12345678-1234-1234-1234-123456789012' }
  await copyFile(join(workspace, saved.path), join(workspace, 'recordings', `${bad.videoId}.webm`))
  for (const marks of [[null], [{ at: -.2 }], [{ at: 1, annotations: [] }]]) {
    assert.throws(() => receiver.importReview(workspace, { ...bad, track: { ...copy(), marks } }), /video review/i)
    assert.equal(receiver.job, prior)
  }
  // Web can open a marked frame with the PNG, show the saved arrows and
  // candidate list, then delete that marker. Check all three before adoption.
  const image = createCanvas(4, 4).toBuffer('image/png')
  await video('annotate', { videoId, at: 1 / 30, revision: 0, annotatedImage: image.toString('base64'),
    annotations: [{ type: 'arrow', from: { x: 10, y: 10 }, to: { x: 20, y: 10 }, text: 'drag' },
      { type: 'point', at: { x: 30, y: 20 } }, { type: 'box', rect: { x: 5, y: 5, w: 40, h: 24 } }] })
  for (const mutate of [
    track => { track.marks[0].annotatedImage = {} },
    track => { track.markRevisions = '1' },
    track => { track.markRevisions['0.033'] = track.revision + 1 },
    track => { track.marks[0].updatedRevision = -1 },
    track => { track.marks.push(track.marks[0]) },
    track => { track.marks[0].annotations[0].to = null },
    track => { track.marks[0].annotations[0].candidates = 1 },
    track => { track.marks[0].annotations[1].at = null },
    track => { track.marks[0].annotations[2].rect = null },
  ]) {
    const track = copy()
    mutate(track)
    assert.throws(() => receiver.importReview(workspace, { ...bad, track }), /video review/i, String(mutate))
    assert.equal(receiver.job, prior)
  }
  receiver.dispose()
  assert.equal(publish(copy()).status, 'ready')
  assert.deepEqual(videoFrame(receiver.job.track, .05), videoFrame(copy(), .05))
  const marked = videoFrame(receiver.job.track, 1 / 30, { includeImage: true })
  assert.deepEqual(marked.data, image)
  assert.deepEqual(marked.initial.map(a => a.type), ['arrow', 'point', 'box'])
  const cleared = await receiver.request(null, { op: 'annotate', videoId, at: 1 / 30, revision: 1, annotations: [] })
  assert.equal(cleared.revision, 2)
  assert.deepEqual(cleared.markers, [])
  await assert.rejects(receiver.request(null, { op: 'annotate', videoId, at: 1 / 30, revision: 1, annotations: [] }), /changed/)
})

test('video diff keeps surviving same-name instances paired through removal, reorder and reparenting', () => {
  const track = newTimeline()
  const group = (id, children) => ({ id, kind: 'container', authoringId: `n${id}`, name: 'Layer', active: true,
    anchoredPositionX: 20, anchoredPositionY: 30, box: { left: 20, bottom: 30, width: 100, height: 100 },
    children: children.map(n => ({ id: n, name: 'Pic', kind: 'image', instantiated: true, imageId: 100000 + n,
      active: true, visible: true, box: { left: 22, bottom: 32, width: 10, height: 10 },
      anchoredPositionX: 2, anchoredPositionY: 2, children: [] })) })
  const sample = (left, right = []) => addVideoFrame(track, track.frames.length / 10, {
    frame: track.frames.length, tree: [group(1, left), group(2, right)], scene: { nodes: [] },
  })
  sample([3, 4, 5])
  sample([4, 5])
  sample([3, 5, 4])
  sample([3, 4], [5])
  sample([3, 4, 5])
  track.duration = .5
  const restored = JSON.parse(JSON.stringify(finalizeTimeline(track)))
  const at = i => videoFrame(restored, i / 10).tree
  assert.deepEqual(at(4), at(0))
  assert.equal(at(3)[1].children[0].id, 5)
  assert.equal(at(3)[1].children[0].box.left, 22)
  const changes = i => diffControlTrees(at(0), at(i))
  assert.deepEqual(changes(1).map(c => [c.change, c.runtimeId]), [['removed', 3]])
  assert.deepEqual(diffControlTrees(at(1), at(0)).map(c => [c.change, c.runtimeId]), [['added', 3]])
  assert.deepEqual(changes(2).map(c => [c.runtimeId, c.fields]), [
    [4, { siblingOrder: { before: 1, after: 2 } }], [5, { siblingOrder: { before: 2, after: 1 } }],
  ])
  assert.deepEqual(changes(3).map(c => [c.runtimeId, c.fields]), [[5, { parentId: { before: 1, after: 2 } }]])
  // A new global runtime ID sequence alone need not mean that a layer moved.
  const shifted = at(3)
  shifted[0].id = 91
  shifted[1].id = 92
  assert.deepEqual(diffControlTrees(at(3), shifted), [])
})

test('video diff distinguishes an empty control tree from unavailable data and counts past display limits', () => {
  const job = videoId => ({ videoId, track: { ...newTimeline(), duration: 1 } })
  const base = job('base'), target = job('target')
  const tree = Array.from({ length: 520 }, (_, i) => ({ id: i+1, name: 'icon', kind: 'image', imageId: 100001 }))
  const frame = (job, n, controls) => addVideoFrame(job.track, n/10, {
    frame: n, time: n/10, history: [], scene: { revision: n, nodes: [] }, tree: controls,
  })
  frame(base, 0, tree)
  frame(target, 0, tree)
  frame(target, 1, [])
  assert.equal(videoFrame(target.track, .1).state.controlsAvailable, true)
  const removed = diffVideoTracks(base, target, { at: .1 })
  assert.equal(removed.totalChanges, 520)
  assert.equal(removed.changes.length, 500)
  assert.equal(removed.frames[0].changes.length, 200)
  assert.equal(removed.frames[0].truncated, true)
  // Reuse the records from frame 0. The index of the layout itself is too
  // large for the remaining space, even though every control is already known.
  target.track.size = TRACK_BUDGET - 256
  frame(target, 2, tree.toReversed())
  assert.equal(videoFrame(target.track, .2).state.controlsAvailable, false)
  assert.equal(videoFrame(target.track, 0).tree.length, 520)
  const missing = job('missing')
  frame(missing, 0, undefined)
  assert.equal(videoFrame(missing.track, 0).state.controlsAvailable, false)
  const newState = job('newState')
  newState.track.size = TRACK_BUDGET - 64
  frame(newState, 0, tree)
  assert.deepEqual(newState.track.records, [], 'failed frames leave no orphaned state records')
  assert.equal(videoFrame(newState.track, 0).state.controlsAvailable, false)
  for (const [a, b] of [[base, target], [target, base], [target, target]]) {
    const diff = diffVideoTracks(a, b, { markers: [0, .2] })
    assert.deepEqual([diff.changed, diff.skippedFrames, diff.totalChanges], [null, 1, 0])
    assert.deepEqual(diff.changes, [])
    assert.equal(diff.frames[1].baseControlsAvailable, a === base)
    assert.equal(diff.frames[1].targetControlsAvailable, b === base)
  }
  const mixed = diffVideoTracks(base, target, { markers: [0, .1, .2] })
  assert.deepEqual([mixed.changed, mixed.skippedFrames, mixed.totalChanges], [true, 1, 520])
})

test('live video still records a release and honours explicit inspection beyond the control budget', async t => {
  const driverId = 'live-page'
  const { c, video } = await recordingFixture(t, { driverId, recordUpdates: true })
  const { videoId } = await video('liveStart', { driverId, fps: 30 })
  const pointer = (type, x) => c.play('pointer', { driverId, type, x, y: 450 })
  const show = (videoTime, inspect = false) => c.play('frame', { driverId, videoId, videoTime, inspect, dt: 1/30 })
  await pointer('down', 800)
  const held = await show(.033)
  assert.deepEqual(held.tree, [])
  c.videos.job.track.size = TRACK_BUDGET
  await pointer('move', 1100)
  const moved = await show(.067)
  assert.ok(moved.scene)
  assert.deepEqual(moved.tree, [])
  await pointer('up', 1100)
  const released = await show(.1, true)
  const button = tree => tree[0].children.find(c => c.name === '预设按钮')
  assert.equal(button(released.tree).pressed, false)
  const status = await video('liveEnd', { videoId, duration: .133,
    samples: [[0, 0], [33, held.videoRow], [67, moved.videoRow], [100, released.videoRow]] })
  assert.equal(status.status, 'ready')
  assert.match(status.warnings.join(' '), /budget/)
  assert.equal(button((await video('frame', { videoId, at: .033 })).tree).pressed, true)
  const end = await video('frame', { videoId, at: .1 })
  assert.equal(end.state.controlsAvailable, false)
  assert.equal(end.state.update, 3)
  assert.equal((await video('frame', { videoId, at: .067 })).state.update, 2)
  await video('annotate', { videoId, at: .067, revision: 0, annotations: [{ type: 'point', at: { x: 1100, y: 450 } }] })
  const { notes } = await video('get', { videoId })
  assert.equal(notes[0].state.controlsAvailable, false)
  assert.equal(notes[0].state.update, 2)
  assert.equal(notes[0].annotations[0].target, null)
  assert.deepEqual(end.state.recent.map(r => [r.update, r.payload.type]), [[0, 'down'], [1, 'move'], [2, 'up']])
})

test('video preserves the pressed target, hidden cursor owner and two distinct question-mark causes through a drag', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t)
  c.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'drag.lua', source: `
    function OnStart()
      local root = script.object
      local button, pic = root:FindChild('预设按钮'), root:FindChild('图片')
      root.showCursor = false
      button:AddCursorEventListener(Enum.CursorEventType.CursorDown, function()
        pic:SetImage(Enum.ImageSource.Prefab, 20001566)
        pic.imageType = Enum.ImageType.Stretch
      end)
      button:AddCursorEventListener(Enum.CursorEventType.CursorUp, function()
        pic:SetImage(Enum.ImageSource.Prefab, 20001075)
        button.raycastTarget = false
        root:FindChild('GroupRef'):SetActive(false)
      end)
      button:AddCursorEventListener(Enum.CursorEventType.CursorClick, function() print('unexpected click') end)
    end` })
  const probe = { x: 800, y: 450 }, options = { probe, controlNames: ['图片', '预设按钮', 'Group'] }
  const first = await c.play('start', { ...options, fps: 30, recordUpdates: true })
  assert.equal(first.mountError, null)
  assert.equal(first.probe.cursor.enabledBy.name, 'Group')
  const live = [first]
  for (const [type, x] of [['down', 800], ['move', 1100], ['up', 1100]]) {
    await c.play('step')
    live.push(await c.play('pointer', { ...options, type, x, y: 450 }))
  }
  assert.equal(live[2].probe.cursor.dragging, true)
  assert.equal(live[3].probe.cursor.enabled, false)
  assert.deepEqual(live[3].logs, [])
  const spec = await c.play('saveCase', { asserts: [
    { kind: 'lua', update: 1, source: `
      local group, pic = query.control('Group'), query.control('图片')
      assert(group.showCursor and group.activeInHierarchy and not group.visibleInHierarchy)
      assert(not group.disableCursorEventPassthrough and group.acceptsPointer == false)
      assert(pic.raycastTarget == nil and pic.acceptsPointer == false and pic.primitive == 'sprite')
      assert(pic.luaImageType == 'Stretch' and pic.imageIssue == 'device-placeholder')` },
    { kind: 'control', name: '预设按钮', field: 'pressed', equals: true, update: 2 },
    { kind: 'hit', update: 2, x: 1100, y: 450, equals: null, cursor: { dragging: true, hover: null,
      capture: { name: '预设按钮' }, enabledBy: { name: 'Group', parent: { name: 'GroupRef' } } } },
    { kind: 'control', name: '图片', field: 'imageIssue', equals: 'empty-image', update: 3 },
    { kind: 'control', name: '预设按钮', field: 'acceptsPointer', equals: false, update: 3 },
    { kind: 'hit', update: 3, x: 1100, y: 450, equals: null, cursor: { capture: null, enabledBy: null, dragging: false } },
  ] })
  const exported = await ready(await video('export', { case: spec, fps: 30, audio: false }))
  assert.equal(exported.frames, 4)
  assert.equal(exported.assertFailures, undefined)
  assert.match(exported.warnings.join(' '), /20001566 \[device-placeholder\]/)
  assert.match(exported.warnings.join(' '), /20001075 \[empty-image\]/)
  const flatten = tree => tree.flatMap(row => [row, ...flatten(row.children)])
  const fields = ['visibleInHierarchy', 'activeInHierarchy', 'showCursor', 'disableCursorEventPassthrough',
    'acceptsPointer', 'raycastTarget', 'pressed', 'imageId', 'imageSource', 'imageType', 'imageIssue', 'luaImageType', 'imageTypeAccess']
  const trees = []
  for (const [i, snap] of live.entries()) {
    const { tree, state } = await video('frame', { videoId: exported.videoId, at: i / 30 })
    assert.equal(state.update, snap.probe.update)
    assert.deepEqual(state.cursor, snap.probe.cursor)
    trees.push(tree)
    for (const expected of snap.controls) {
      const row = flatten(tree).find(c => c.id === expected.id)
      for (const field of fields) assert.equal(row[field], expected[field], `${i} ${row.name} ${field}`)
    }
  }
  const compact = await video('frame', { videoId: exported.videoId, at: 1 / 30, compact: true })
  assert.equal(flatten(compact.tree).some(c => c.name === 'Group'), false)
  assert.equal(flatten(compact.tree).find(c => c.name === '图片').imageIssue, 'device-placeholder')
  const changes = diffControlTrees(trees[2], trees[3])
  assert.deepEqual(changes.find(c => c.name === '图片').fields.imageIssue, { before: 'device-placeholder', after: 'empty-image' })
  assert.deepEqual(changes.find(c => c.name === '预设按钮').fields.pressed, { before: true, after: false })
  const picId = live[2].controls.find(c => c.name === '图片').id
  await video('annotate', { videoId: exported.videoId, at: 2/30, revision: 0, annotations: [
    { type: 'point', targetId: picId }, { type: 'point', targetId: live[2].probe.cursor.capture.id },
  ] })
  const { notes: [note] } = await video('get', { videoId: exported.videoId })
  assert.deepEqual(note.state.cursor, live[2].probe.cursor)
  assert.equal(note.state.update, 2)
  assert.equal(note.state.controlsAvailable, true)
  const [pic, button] = note.annotations.map(a => a.target)
  assert.deepEqual([pic.imageId, pic.imageIssue, pic.luaImageType, pic.raycastTarget], [20001566, 'device-placeholder', 'Stretch', null])
  assert.deepEqual([button.pressed, button.acceptsPointer], [true, true])
  const wrong = await ready(await video('export', { fps: 30, audio: false, case: { ...spec, asserts: [
    { kind: 'hit', update: 2, x: 1100, y: 450, equals: null, cursor: { capture: null } },
    { kind: 'control', update: 3, id: picId, field: 'imageIssue', equals: 'device-placeholder' },
  ] } }))
  assert.equal(wrong.assertFailures?.length, 2)
  assert.equal(wrong.assertFailures[0].update, 2)
  assert.equal(wrong.assertFailures[0].actual.cursor.capture.id, button.runtimeId)
  const field = wrong.assertFailures[1]
  assert.equal(field.actual, 'empty-image')
  assert.ok(field.message.includes(`图片#${picId}.imageIssue`))
  assert.deepEqual(field.control, { id: picId, name: '图片', field: 'imageIssue' })
})

test('short segments share a single output clock across pauses', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t, { fps: 60 })
  await video('start', { fps: 30, audio: false })
  for (let i = 0; i < 10; i++) {
    if (i) await video('resume')
    await c.play('step')
    await video('pause')
    await c.play('step')
  }
  const { videoId, duration, frames } = await ready(await video('stop'))
  assert.equal(frames, 5)
  assert.equal(duration, 10/60)
  for (let i = 0; i < 5; i++) {
    const { state } = await video('frame', { videoId, at: i/30 })
    assert.equal(state.frame, i * 4)
  }
})

test('crossing the play limit retains the valid part and blocks late starts without losing the result', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t)
  await c.play('step', { dt: 299.9 })
  assert.equal((await video('start', { audio: false })).limit, 300)
  await c.play('step', { dt: 1 })
  await video('pause')
  await assert.rejects(video('resume'), /300/)
  const status = await ready(await video('stop'))
  assert.equal(status.frames, 3)
  assert.match(status.warnings.join(' '), /300/)
  await assert.rejects(video('start'), /300/)
  assert.equal((await video('status')).videoId, status.videoId)
})

test('a delayed video stop only replays through the last captured input and update, including zero-dt boundaries', { timeout:60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t)
  // Put a 65 ms clip right at the update budget, then keep playing while
  // recording is paused. More input and a zero-dt step share the cutoff time.
  await c.play('runCase',{case:{updateDts:Array(71998).fill(0)}})
  await video('start',{fps:30,audio:false})
  await c.play('step',{dt:.01})
  await c.play('pointer',{type:'down',x:800,y:450,primaryAction:true})
  await c.play('step',{dt:.055})
  await video('pause')
  await c.play('pointer',{type:'up',x:810,y:450,primaryAction:true})
  await c.play('step',{dt:0})
  await c.play('step',{dt:305})
  const {videoId,frames} = await ready(await video('stop'))
  assert.equal(frames,2)
  const {state} = await video('frame',{videoId,at:1/30})
  assert.equal(state.frame,71999)
  assert.deepEqual(state.recent.map(e=>[e.update,e.payload.type]),[[71999,'down']])
  const saved = await c.play('saveCase')
  assert.equal(saved.updateDts.length,72002)
  assert.deepEqual(saved.events.map(e=>e.payload.type),['down','up'])

  // A running clip can also exceed the time limit before stop arrives. The
  // step over 300 is outside the recording, even if it is the 72001st step.
  await c.play('runCase',{case:{updateDts:[299.9,...Array(71999).fill(0)]}})
  await video('start',{fps:30,audio:false})
  await c.play('step',{dt:1})
  const clipped = await ready(await video('stop'))
  assert.equal(clipped.frames,3)
  assert.match(clipped.warnings.join(' '),/300/)
  assert.equal((await video('frame',{videoId:clipped.videoId,at:0})).state.frame,72000)

  await c.play('runCase',{case:{updateDts:Array(72000).fill(0)}})
  await video('start',{audio:false})
  await c.play('step',{dt:.01})
  await assert.rejects(video('stop'),/72000/)
})

test('changing FPS after the last recorded segment preserves its original fixed clock', { timeout:60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t, { fps:30, recordUpdates:false })
  await video('start',{fps:60,audio:false})
  await c.play('step')
  await c.play('pointer',{type:'down',x:800,y:450})
  await c.play('step')
  await video('pause')
  await c.play('fps',{fps:60})
  await c.play('pointer',{type:'up',x:800,y:450})
  await c.play('step')
  const {videoId,frames} = await ready(await video('stop'))
  assert.equal(frames,4)
  const states = await Promise.all([0,1,2,3].map(async n => (await video('frame',{videoId,at:n/60})).state))
  assert.deepEqual(states.map(s=>s.frame),[0,0,1,1])
  assert.deepEqual(states.map(s=>s.recent.length),[0,0,1,1])
  assert.equal((await c.play('history')).case.dt,1/60)
})

test('auto export fits a recorded final update inside the 300 second limit without accepting longer cases', async t => {
  const { video } = await recordingFixture(t)
  for (const [fps, time] of [[30,299.97],[60,300]]) {
    const job = await video('export',{case:{updateDts:[time,0],duration:time},fps,audio:false,markAsserts:fps===60})
    assert.equal(job.total,300*fps)
    assert.match(job.warnings.join(' '),/300/)
    await video('cancel',{videoId:job.videoId})
  }
  await assert.rejects(video('export',{case:{updateDts:[300.001]}}),/300/)
  await assert.rejects(video('export',{case:{updateDts:[300],duration:301}}),/300/)
})

test('exports release timed waits, estimate from completed batches and isolate late responses', async t => {
  const { video, c } = await recordingFixture(t)
  const post = Worker.prototype.postMessage
  let worker, now = 0
  t.mock.method(Worker.prototype, 'postMessage', function (message, ...rest) {
    if (message.videoWorker) { worker = this; return }
    return post.call(this, message, ...rest)
  })
  t.mock.method(performance, 'now', () => now)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const start = () => video('export', { case: { events: [] }, duration: 10, fps: 30, audio: false })
  const { videoId, exportStats } = await start()
  assert.deepEqual(exportStats, { elapsedMs: 0, remainingMs: null, framesPerSecond: null })
  const report = (at, frames) => {
    now = at
    worker.emit('message', { progress: frames })
    return c.videos.status().exportStats
  }
  assert.equal(report(5000, 10).remainingMs, null)
  assert.equal(report(5500, 20).remainingMs, null)
  assert.deepEqual(report(6000, 30), { elapsedMs: 6000, remainingMs: 13500, framesPerSecond: 20 })
  for (const bad of [30, 35.1, 10, 301, '60', NaN]) report(7500, bad)
  assert.equal(c.videos.status().frames, 30)
  assert.equal(report(22000, 30).remainingMs, null, 'a stall invalidates the projection')
  for (let n = 0; n < 10; n++) {
    const timed = video('status', { videoId, waitMs: 50 })
    t.mock.timers.tick(50)
    assert.equal((await timed).status, 'encoding')
  }
  const abort = new AbortController()
  const waiting = c.play('video', { op: 'status', videoId, wait: true }, abort.signal)
  abort.abort()
  assert.equal((await waiting).status, 'encoding')
  assert.equal(c.videos.job.waiters.size, 0)
  assert.equal(report(23000, 300).remainingMs, null, 'finalization has no predictable duration')
  const pending = video('status', { videoId, wait: true })
  await video('cancel', { videoId })
  assert.deepEqual(await pending, { status: 'idle' })
  const old = worker
  const next = await start()
  old.emit('message', { progress: 300 })
  assert.equal(c.videos.status().frames, 0)
  assert.equal(next.exportStats.remainingMs, null)
  const failed = video('status', { videoId: next.videoId, wait: true })
  worker.emit('message', { error: 'Encoder failed' })
  assert.equal((await failed).error, 'Encoder failed')
  assert.ok((await c.play('get')).running)
})

test('a cancelled preflight and a failed worker submission never leave an orphaned export', async t => {
  const { video, c } = await recordingFixture(t)
  const post = Worker.prototype.postMessage
  let submissions = 0
  t.mock.method(Worker.prototype, 'postMessage', function (message, ...rest) {
    if (message.videoWorker) {
      submissions++
      if (submissions === 1) throw new Error('cannot post recording')
      return
    }
    return post.call(this, message, ...rest)
  })
  const start = () => video('export', { case: { events: [] }, audio: false })
  for (const op of ['start', 'liveStart']) {
    const pending = video(op, { fps: 30 })
    const overlap = start()
    const cancel = video('cancel')
    await Promise.all([assert.rejects(pending, /Cancelled/), assert.rejects(overlap, /active/), cancel])
    assert.deepEqual(await video('status'), { status: 'idle' })
  }
  const cancelled = start()
  const overlapping = start()
  const idle = video('cancel')
  await Promise.all([assert.rejects(cancelled, /Cancelled/), assert.rejects(overlapping, /active/), idle])
  assert.equal(submissions, 0)
  await assert.rejects(start(), /cannot post recording/)
  assert.equal((await video('status')).status, 'failed')
  const next = await start()
  assert.equal(next.status, 'encoding')
  await video('cancel', { videoId: next.videoId })
  assert.equal((await c.play('get')).running, true)
})

test('a superseded snapshot or history cannot start an old recording or consume a resumed one', async t => {
  const { video, c } = await recordingFixture(t)
  const original = c.request.bind(c)
  const hold = action => {
    const entered = Promise.withResolvers(), resume = Promise.withResolvers()
    c.request = async (name, ...args) => {
      const snapshot = await original(name, ...args)
      if (name === action) {
        c.request = original
        entered.resolve()
        await resume.promise
      }
      return snapshot
    }
    return { entered: entered.promise, resume: resume.resolve }
  }
  for (const op of ['liveStart', 'start']) {
    const gate = hold('get')
    const pending = video(op, { fps: 30 })
    await gate.entered
    await c.play('start')
    gate.resume()
    await assert.rejects(pending, /Cancelled/)
    assert.equal((await video('status')).status, 'idle')
  }
  await video('start')
  await c.play('step')
  const gate = hold('history')
  const pending = video('stop')
  await gate.entered
  await video('resume')
  gate.resume()
  await assert.rejects(pending, /Recording changed/)
  assert.equal((await video('status')).status, 'recording')
  await video('cancel')
})

test('large exports can make progress past ten minutes; stalled, cancelled and hour-long jobs terminate', async t => {
  const { video, c } = await recordingFixture(t)
  // Keep the real host lifecycle. Supply the progress notifications ourselves
  // so the test is independent of processor load and encoding throughput.
  const post = Worker.prototype.postMessage
  let encoder
  t.mock.method(Worker.prototype, 'postMessage', function (msg, ...rest) {
    if (msg.videoWorker) { encoder = this; return }
    return post.call(this, msg, ...rest)
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const start = () => video('export', { case: { events: [] }, duration: 30, audio: false })
  const advance = ms => t.mock.timers.tick(ms)
  await start()
  advance(590_000)
  encoder.emit('message', { progress: 10 })
  advance(590_000)
  assert.equal(c.videos.status().status, 'encoding')
  encoder.emit('message', { progress: 10 })
  advance(10_000)
  assert.match(c.videos.status().error, /timed out/)
  await start()
  for (let i = 1; i < 12; i++) {
    advance(300_000)
    encoder.emit('message', { progress: i * 10 })
    assert.equal(c.videos.status().status, 'encoding')
  }
  advance(300_000)
  assert.match(c.videos.status().error, /timed out/)
  await start()
  const cancelled = c.videos.job
  await video('cancel')
  encoder.emit('message', { progress: 20 })
  advance(3_600_000)
  assert.equal(cancelled.frames, 0)
  assert.equal(cancelled.error, 'Cancelled')
  assert.equal(c.videos.status().status, 'idle')
})

test('video workers respect CPU, available memory and user limits, with a serial floor', () => {
  const MiB = 1024 * 1024
  const count = (threads, memory, cap = '') => videoPainterCount(threads, memory * MiB, cap)
  assert.deepEqual([1, 3, 4, 5, 6, 32].map(n => count(n, 8192)), [1, 1, 2, 3, 4, 4])
  assert.deepEqual([0, 900, 1535, 1536, 2559, 2560].map(n => count(8, n)), [1, 1, 1, 2, 3, 4])
  assert.equal(count(16, 8192, '1'), 1)
  assert.equal(count(16, 8192, '3'), 3)
  assert.equal(count(4, 8192, '4'), 2)
  assert.equal(count(16, 1000, '4'), 1)
  assert.equal(count(16, 8192, '100'), 4)
})

function denseFrame(x, point = null) {
  const nodes = Array.from({ length: 201 }, (_, id) => ({
    id: id + 1, z: id, kind: 'image', primitive: id % 2 ? 'rect' : 'circle', imageId: id % 2 ? 100001 : 100002,
    imageColor: 0xff000000 + id * 75321, sourceWidth: 5, sourceHeight: 6,
    matrix: { a: 1, b: 0, c: 0, d: 1, tx: x + (id % 20) * 3, ty: (id % 11) * 3 },
  }))
  return { scene: { nodes }, width: 64, height: 32, point }
}

test('parallel painters preserve ordered VP8 and Opus packets, held frames, overlays and progress', async t => {
  // The encoder Worker has its own asset cache. Seed a real offline cache with
  // the same short test tone as the in-process reference, with no network I/O.
  const cacheDir = await mkdtemp(join(tmpdir(), 'qx-encode-audio-'))
  const oldCache = process.env.QXQY_AUDIO_CACHE_DIR
  process.env.QXQY_AUDIO_CACHE_DIR = cacheDir
  t.after(async () => {
    if (oldCache === undefined) delete process.env.QXQY_AUDIO_CACHE_DIR
    else process.env.QXQY_AUDIO_CACHE_DIR = oldCache
    await rm(cacheDir, { recursive: true, force: true })
  })
  // Only an inherited catalog can make this fixture visible inside the
  // separate encoder. Its bytes stay on disk in this temporary test cache.
  const audioId = 91001122
  const catalogs = { audio: [{ id: audioId, duration: 0.2 }] }
  assert.equal(knownAsset('audio', audioId), false)
  installCatalogs(catalogs)
  const store = new AudioAssetStore({ cacheDir, fetch: async () => new Response(tone) })
  await store.get(audioId)
  t.mock.method(sharedAudioAssets(), 'get', async () => ({ data: tone }))
  async function encode(lanes) {
    const progress = [], warnings = new Set()
    const pipeline = videoPipeline(20, catalogs, [64, 32, 60, true], warnings, n => progress.push(n), lanes)
    try {
      for (let i = 0; i < 20; i++) {
        // Serial reference redraws and converts even the repeated pictures.
        const frame = lanes > 1 && i > 0 && i < 6 ? null : denseFrame(i < 6 ? 0 : i, i === 6 ? { x: 32, y: 16 } : null)
        await pipeline.push(frame, i)
        const active = i >= 4 && i < 14 ? [{ audioId, startedAt: 4 / 60 }] : []
        const state = { audio: { active }, effects: [], time: i / 60 }
        // More clock intervals than the audio queue can hold, then a normal tail.
        const steps = i === 9 ? 40 : 1
        for (let j = 1; j <= steps; j++) await pipeline.mixUntil(state, (j - 1) / steps / 60, (i + j / steps) / 60)
      }
      const data = await pipeline.finish()
      assert.deepEqual(progress, [10, 20])
      assert.deepEqual([...warnings], [])
      const input = new Input({ source: new BufferSource(data), formats: [WEBM] })
      try {
        const packets = []
        for (const stream of [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()]) {
          const rows = []
          for await (const p of new EncodedPacketSink(stream).packets()) rows.push([p.timestamp, p.duration, p.data])
          packets.push(rows)
        }
        assert.equal(packets[0].length, 20)
        assert.ok(packets[1].some(([, , bytes]) => bytes.length > 100), 'must include non-silent Opus packets')
        return packets
      } finally { input.dispose() }
    } finally { await pipeline.dispose() }
  }
  assert.deepEqual(await encode(2), await encode(1))
})

test('an incomplete painter pool is closed before serial fallback, while frame submission errors surface', async t => {
  const terminate = Worker.prototype.terminate
  const exits = []
  t.mock.method(Worker.prototype, 'terminate', function () {
    const exit = terminate.call(this)
    exits.push(exit)
    return exit
  })
  // Fail the second workerData clone, after the first lane has been created.
  let clones = 0
  const catalogs = { get fixture() { if (++clones === 2) throw new Error('no more workers'); return null } }
  const warnings = new Set()
  const fallback = videoPipeline(10, catalogs, [64, 32, 60, false], warnings, () => {}, 2)
  try {
    await fallback.push(denseFrame(0), 0)
    assert.equal(exits.length, 1)
    for (let i = 1; i < 10; i++) await fallback.push(null, i)
    const data = await fallback.finish()
    assert.ok(data.length > 256)
    assert.match([...warnings].join(' '), /serial rendering/)
  } finally { await fallback.dispose() }
  const active = videoPipeline(10, undefined, [64, 32, 60, false], new Set(), () => {}, 2)
  try {
    await assert.rejects(active.push({ ...denseFrame(0), invalid: () => {} }, 0), { name: 'DataCloneError' })
  } finally { await active.dispose() }
  assert.equal(exits.length, 4)
  await Promise.all(exits)
})

test('pipeline propagates nested encoder failure and can terminate with paints outstanding', async () => {
  const pipeline = videoPipeline(20, undefined, [64, 32, 60, false], new Set(), () => {}, 2)
  try {
    await pipeline.push({ ...denseFrame(0), width: 63 }, 0)
    await assert.rejects(pipeline.finish(), /Invalid WebM frame size/)
  } finally { await pipeline.dispose() }
  const cancelled = videoPipeline(20, undefined, [64, 32, 60, false], new Set(), () => {}, 2)
  await cancelled.push(denseFrame(1), 0)
  await cancelled.dispose()
})

test('silent 60 fps WebM includes the final frame in its duration', async t => {
  const canvas = createCanvas(64, 32)
  const encoder = await createWebm(64, 32, 60, false, new Set())
  t.after(() => encoder.dispose())
  let serviced = false
  setImmediate(() => { serviced = true })
  for (let i = 0; i < 12; i++) await encoder.push(canvas, i)
  assert.ok(serviced, 'cached frames must let the event loop release native pixel buffers during encoding')
  const input = new Input({ source: new BufferSource(await encoder.finish()), formats: [WEBM] })
  t.after(() => input.dispose())
  assert.equal(await input.getPrimaryAudioTrack(), null)
  assert.equal(await input.getDurationFromMetadata(), .2)
})

test('offline encoder mixes game MP3 audio into a playable Opus stream', async () => {
  const canvas = createCanvas(64, 32), warnings = new Set()
  const encode = async active => {
    const encoder = await createWebm(64, 32, 60, true, warnings, { get: async () => ({ data: tone }) })
    for (let i = 0; i < 12; i++) {
      await encoder.push(canvas, i)
      await encoder.mixUntil({ time: i/60, audio: { active }, effects: [] }, 0, (i+1)/60)
    }
    return encoder.finish()
  }
  const silence = await encode([]), sound = await encode([{ audioId: 1, startedAt: 0 }])
  assert.deepEqual([...warnings], [])
  assert.ok(sound.length > silence.length + 500)
})

test('audio survives a cut shorter than one output frame without adding video frames', async t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'tone.lua',
    source: `function OnStart()
      script.object:AddKeyEventListener(Enum.KeyEventType.KeyboardCraftspersonKey1Down, function() game.PlayAudio2D(10008) end)
    end` })
  const get = t.mock.method(sharedAudioAssets(), 'get', async () => ({ data: tone }))
  const spec = { dt: 1/60, events: [{ t: .05, kind: 'key', payload: { typeName: 'KeyboardCraftspersonKey1Down' } }] }
  const render = segments => renderVideo(studio, { spec, fps: 30, audio: true, segments }, () => {})
  const silence = await render([[0, 1/30]])
  assert.equal(get.mock.callCount(), 0)
  const joined = await render([[0, 1/60], [.3, .3 + 1/60]])
  assert.equal(joined.frames, 1)
  assert.equal(joined.track.duration, 1/30)
  assert.deepEqual(joined.warnings, [])
  assert.equal(get.mock.callCount(), 1)
  assert.ok(joined.data.length > silence.data.length + 100)
  // The key arrives between pictures after two updates at the same time.
  // No following update is available to extend the clock. The rest of the
  // segment must still mix the sound from its real onset, once.
  const trace = { dt:1/60, updateDts:[.004,0], events:[{...spec.events[0],t:.004,update:2}] }
  const tail = await renderVideo(studio,{spec:trace,fps:30,audio:true,segments:[[0,1/30]]},()=>{})
  assert.equal(tail.frames,1)
  assert.equal(get.mock.callCount(),2)
  assert.deepEqual(tail.warnings,[])
  assert.ok(tail.data.length > silence.data.length + 100)
})

test('serveByteRange streams 200, 206 byte slices, 304 ETag and 416 errors from memory and disk', async t => {
  const root = await mkdtemp(join(tmpdir(), 'qx-range-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz')
  const callRange = async (req, opts) => {
    const res = new PassThrough()
    let status = 200, headers = {}
    res.writeHead = (code, h = {}) => { status = code; headers = h; return res }
    const chunks = []
    res.on('data', chunk => chunks.push(Buffer.from(chunk)))
    const done = new Promise(resolve => res.on('finish', resolve))
    serveByteRange(req, res, opts)
    await done
    return { status, headers, body: Buffer.concat(chunks).toString('utf8') }
  }
  const full = await callRange({ method: 'GET', headers: {} }, { data: payload, etag: '"v1"', filename: 'clip.webm' })
  assert.equal(full.status, 200)
  assert.equal(full.headers['accept-ranges'], 'bytes')
  assert.match(full.headers['content-disposition'], /clip\.webm/)
  assert.equal(full.body, payload.toString('utf8'))

  const slice = await callRange({ method: 'GET', headers: { range: 'bytes=10-15', 'if-range': '"v1"' } }, { data: payload, etag: '"v1"' })
  assert.equal(slice.status, 206)
  assert.equal(slice.headers['content-range'], `bytes 10-15/${payload.length}`)
  assert.equal(slice.body, 'abcdef')

  const suffix = await callRange({ method: 'GET', headers: { range: 'bytes=-4' } }, { data: payload })
  assert.equal(suffix.status, 206)
  assert.equal(suffix.body, 'wxyz')

  const cached = await callRange({ method: 'GET', headers: { 'if-none-match': '"v1"' } }, { data: payload, etag: '"v1"' })
  assert.equal(cached.status, 304)
  assert.equal(cached.body, '')

  const bad = await callRange({ method: 'GET', headers: { range: 'bytes=999-1000' } }, { data: payload })
  assert.equal(bad.status, 416)
  assert.equal(bad.headers['content-range'], `bytes */${payload.length}`)
})

test('wait:true, empty-stop safety, timestamp-scoped locking, compact/image frame, assertFailures and video diff', { timeout: 60000 }, async t => {
  const { c, video } = await recordingFixture(t)
  // Empty stop keeps recording active instead of silently mutating it into paused.
  await video('start', { fps: 30, audio: false })
  await assert.rejects(video('stop'), /No play time recorded/)
  assert.equal((await video('status')).status, 'recording')
  await c.play('step', { dt: 0.1 })
  const first = await video('stop', { wait: true })
  assert.equal(first.status, 'ready')
  assert.equal(first.frames, 3)

  // Concurrent markers at different timestamps merge cleanly; same timestamp rejects stale revision.
  const png1x1 = createCanvas(4, 4).toBuffer('image/png').toString('base64')
  await video('annotate', { videoId: first.videoId, at: 0, revision: 0, annotatedImage: png1x1,
    annotations: [{ type: 'point', origin: 'top-left', at: { x: 100, y: 100 }, text: 'top-left note' }] })
  await video('annotate', { videoId: first.videoId, at: 0.067, revision: 0,
    annotations: [{ type: 'point', targetId: 2, text: 'other timestamp merges' }] })
  await assert.rejects(video('annotate', { videoId: first.videoId, at: 0, revision: 0,
    annotations: [{ type: 'point', targetId: 2, text: 'stale same timestamp' }] }), /changed/)

  const compactFrame = await video('frame', { videoId: first.videoId, at: 0, compact: true, includeImage: true })
  assert.equal(compactFrame.scene, undefined)
  assert.equal(Buffer.isBuffer(compactFrame.data), true)
  assert.equal(compactFrame.initial[0].at.y, compactFrame.canvasHeight - 100)

  // Modify UI layout, export a second video with a failing assertion and diff against the archived first video.
  const snap = c.get()
  const child = snap.tree.find(row => row.depth > 0) || snap.tree[0]
  c.patch({ op: 'set', id: child.id, key: 'posX', value: 180, expectedRevision: snap.version })
  const second = await video('export', {
    wait: true, fps: 30, duration: 0.1, audio: false,
    case: { events: [], asserts: [{ kind: 'log', at: 0.03, contains: 'missing-expected-log' }] },
  })
  assert.equal(second.status, 'ready')
  assert.equal(second.assertFailures?.length, 1)
  const diff = await video('diff', { baseVideoId: first.videoId, videoId: second.videoId, at: 0 })
  assert.equal(diff.changed, true)
  assert.ok(diff.totalChanges >= 1)
})

test('archive reload preserves ready reviews/videos, read-only abort keeps shared Worker, and blank review invites work', { timeout: 60000 }, async t => {
  const { c, video } = await recordingFixture(t)
  c.saveArchive('game.save.json')
  // Blank 0-annotation review invite + atomic failed submit preservation.
  const shot = await c.playScreenshot({ inspect: true })
  assert.equal(shot.coordinates.origin, 'bottom-left')
  const shown = await c.captures.annotate({ action: 'show', captureId: shot.captureId, annotations: [] }, body => c.reviews.request(body))
  assert.equal(shown.count, 0)
  const validPng = shot.data.toString('base64')
  c.reviews.request({ action: 'submit', reviewId: shown.reviewId, revision: 0, annotatedImage: validPng,
    annotations: [{ type: 'point', at: { x: 80, y: 80 }, text: 'ok' }] })
  assert.throws(() => c.reviews.request({ action: 'submit', reviewId: shown.reviewId, revision: 1, annotatedImage: '',
    annotations: [{ type: 'point', at: { x: -10, y: -10 }, text: 'out of bounds' }] }))
  const fetched = await c.captures.annotate({ action: 'get', reviewId: shown.reviewId, includeImage: true }, body => c.reviews.request(body))
  assert.equal(Buffer.isBuffer(fetched.data), true)
  assert.equal(fetched.annotations.length, 1)

  // Aborting a read-only or page-polled get does not kill the shared play Worker.
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(c.play('get', { driverId: 'tab-1' }, abort.signal))
  assert.equal((await c.play('get')).running, true)

  // Same-path reload retains ready video & review, and active recording never deadlocks openArchive.
  const exported = await video('export', { wait: true, fps: 30, duration: 0.1, audio: false, case: { events: [] } })
  await c.openArchive('game.save.json', { reload: true, discard: true })
  assert.equal((await video('status', { videoId: exported.videoId })).videoId, exported.videoId)
  assert.equal((await c.captures.annotate({ action: 'get', reviewId: shown.reviewId }, body => c.reviews.request(body))).annotations.length, 1)
  await c.play('start')
  await video('start', { fps: 30, audio: false })
  await c.openArchive('game.save.json', { reload: true, discard: true })
  assert.equal((await video('status')).status, 'idle')
})
