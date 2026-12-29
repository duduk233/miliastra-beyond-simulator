import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { AssetCatalogs } from '../host/asset-catalogs.js'
import { ImageAssetStore } from '../host/image-assets.js'
import { SimulatorController } from '../host/controller.js'
import { imageTypeAccess, isRemoteImage } from '../assets/catalog.js'
import { audioDuration } from '../assets/audio-catalog.js'
import { catalogNeeds } from '../assets/catalog-sync.js'

function images(...ids) {
  return { imageData: Object.fromEntries(ids.map(id => [id, { id, img: `sprite/${id}.png`, border: `border/${id}.json` }])) }
}

async function setup(t, respond) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'qxqy-catalogs-'))
  const requests = []
  const fetch = async url => {
    const { origin, pathname } = new URL(url)
    assert.equal(origin, 'https://oss.070077.xyz')
    requests.push(pathname)
    return respond(pathname)
  }
  const catalogs = new AssetCatalogs({ cacheDir, fetch })
  const imageAssets = new ImageAssetStore({ cacheDir, fetch })
  const controller = new SimulatorController('', { catalogs, imageAssets, clockMode: 'manual' })
  t.after(async () => {
    await controller.dispose()
    await rm(cacheDir, { recursive: true, force: true })
  })
  return { controller, requests, catalogs, imageAssets }
}

test('only a visible unknown asset requests its catalog, and the first PNG and worker both use it', async t => {
  const { controller, requests } = await setup(t, path => {
    if (path === '/images/data.json') return Response.json(images(106097, 106098))
    if (path === '/images/border/106097.json') return Response.json(null)
    assert.equal(path, '/images/sprite/106097.png')
    return new Response(createCanvas(2, 2).toBuffer('image/png'))
  })
  await controller.uiScreenshot()
  await controller.play('start', { view: true })
  assert.deepEqual(requests, [])
  assert.deepEqual(catalogNeeds({ boxes: [
    { kind: 'image', imageId: 106097, visibleInHierarchy: false }, { kind: 'image', imageId: 106097, imageSource: 'Item' },
    { kind: 'image', imageId: -4 }, { kind: 'animation', animationId: 10002001 }, { kind: 'image', imageId: 100001 },
    { kind: 'image', imageId: 20003723 }, { kind: 'image', imageId: 20001075, imageSource: 'Prefab' },
    { kind: 'image', imageId: 106030, imageSource: 'Prefab' },
  ] }), {})
  controller.patch({ op: 'set', id: 'n9', key: 'imageId', value: 106097 })
  const before = controller.get().version
  assert.deepEqual((await controller.uiScreenshot()).assetWarnings, [])
  assert.deepEqual(requests.sort(), ['/images/border/106097.json', '/images/data.json', '/images/sprite/106097.png'])
  assert.equal(controller.get().version, before)
  assert.equal(imageTypeAccess(106097, 'StaticReference'), null)
  assert.equal(isRemoteImage(106097, 'Prefab'), false)
  const { scene } = await controller.play('start', { view: true })
  assert.equal(scene.nodes.find(n => n.imageId === 106097).primitive, 'sprite')
  assert.deepEqual((await controller.playScreenshot()).assetWarnings, [])
  assert.equal(requests.length, 3)
  const { controller: other, requests: extraRequests } = await setup(t, () => new Response('offline', { status: 503 }))
  other.patch({ op: 'set', id: 'n9', key: 'imageId', value: 106097 })
  const sameProcess = await other.play('start', { view: true })
  assert.equal(sameProcess.scene.nodes.find(n => n.imageId === 106097).primitive, 'sprite')
  assert.deepEqual(extraRequests, [])
})

test('a newly catalogued static ID can cache a missing optional border without changing built-in rules', async t => {
  const id = 113103
  const { catalogs, imageAssets, requests } = await setup(t, path => {
    if (path === '/images/data.json') return Response.json(images(id))
    if (path.endsWith('.json')) return new Response('missing', {status:404})
    return new Response(createCanvas(5,3).toBuffer('image/png'))
  })
  await catalogs.resolve({ needs:{images:[id]} })
  assert.equal(imageTypeAccess(id, 'StaticReference'), null)
  const reading = await imageAssets.prepare([{kind:'image', imageId:id}])
  assert.deepEqual(reading.warnings,[])
  assert.equal(reading.images.get('StaticReference:113103').width,5)
  assert.equal(reading.imageMetadata.get('StaticReference:113103'),null)
  assert.equal((await imageAssets.metadata(id)).meta,null)
  assert.equal(requests.length,3)
  await assert.rejects(imageAssets.metadata(101001),/404/)
  assert.equal(requests.length,4)
})

test('a Lua-only Prefab and audio resolve without rerunning OnStart or reviving stopped sounds', async t => {
  const { controller, imageAssets, requests } = await setup(t, path => {
    if (path === '/prefabs/data.json') return Response.json({ schemaVersion: 2, rendering: { imageSource: 'Prefab' }, imageData: {
      20004001: { id: 20004001, img: 'sprite/20004001.png', width: 32, height: 16 },
      20004002: { id: 20004002, img: null },
    } })
    if (path === '/audio/data.json') return Response.json({ data: [{ id: '59999', path: 'audio/59999.mp3', duration: '0.75' }] })
    assert.equal(path, '/prefabs/sprite/20004001.png')
    return new Response(createCanvas(32, 16).toBuffer('image/png'))
  })
  controller.patch({ op: 'addScript', controlId: 'n9', path: 'dynamic.lua', source: `
function OnStart()
  script.object:SetImage(Enum.ImageSource.Prefab, 20004001)
  game.PlayAudio2D(59999)
  game.StopAudio(game.PlayAudio2D(59999))
end` })
  const start = await controller.play('start', { view: true, controlNames: ['图片'], outlines: true })
  assert.equal(start.frame, 0)
  assert.equal(start.scene.nodes.find(n => n.imageId === 20004001).primitive, 'sprite')
  assert.deepEqual(start.controls?.map(row => [row.imageId, row.primitive, row.outline.length]), [[20004001, 'sprite', 4]])
  assert.equal(imageTypeAccess(20004001, 'Prefab'), null, 'a new icon does not expand the tested Lua permissions')
  assert.equal(start.audio.sequence, 2)
  assert.deepEqual(start.audio.active.map(row => [row.instanceId, row.duration]), [[1, 0.75]])
  assert.equal((await controller.play('step', { dt: 0.76 })).audio.active.length, 0)
  assert.deepEqual((await controller.playScreenshot()).assetWarnings, [])
  await assert.rejects(imageAssets.get(20004002, { imageSource: 'Prefab' }), /allowlist/)
  assert.deepEqual(requests.sort(), ['/audio/data.json', '/prefabs/data.json', '/prefabs/sprite/20004001.png'])
})

test('a targeted read resolves Pic only once its reference is shown, without replaying the press', async t => {
  const id = 20004005
  const { controller, requests } = await setup(t, path => {
    assert.equal(path, '/prefabs/data.json')
    return Response.json({ schemaVersion: 2, rendering: { imageSource: 'Prefab' }, imageData: {
      [id]: { id, img: `sprite/${id}.png`, width: 16, height: 16 },
    } })
  })
  controller.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'reveal.lua', source: `
    function OnStart()
      local ref=script.object:FindChild('PicRef')
      ref:FindChild('Pic'):SetImage(Enum.ImageSource.Prefab, ${id})
      script.object:FindChild('预设按钮'):AddCursorEventListener(Enum.CursorEventType.CursorDown,function()
        ref:SetVisible(true)
        print('reveal')
      end)
    end` })
  const start = await controller.play('start', { controlNames: ['Pic', '预设按钮'], recordUpdates: true })
  assert.equal(start.mountError, null)
  const [image, button] = start.controls
  assert.equal(image.visible, true)
  assert.equal(image.primitive, 'missing')
  assert.deepEqual([image.imageIssue, image.imageTypeAccess, image.luaImageType], ['unknown-image', null, null])
  assert.deepEqual(requests, [], 'a hidden reference does not trigger a download')
  const probe = { x: 800, y: 450 }
  const shown = await controller.play('pointer', { type: 'down', ...probe, primaryAction: true, probe,
    controlNames: ['Pic'], controlIds: [button.id], firstPerName: true, outlines: true })
  assert.deepEqual(requests, ['/prefabs/data.json'])
  assert.equal(image.visibleInHierarchy, false)
  assert.deepEqual(shown.controls.map(c => [c.id, c.visibleInHierarchy, c.primitive, c.pressed, c.outline.length]),
    [[image.id, true, 'sprite', false, 4], [button.id, true, null, true, 4]])
  const [resolved] = shown.controls
  assert.deepEqual([resolved.imageIssue, resolved.imageTypeAccess, resolved.luaImageType], [null, null, null],
    'catalog discovery resolves the image without granting Lua field access')
  assert.deepEqual(shown.tree, [])
  assert.equal(shown.scene, null)
  assert.deepEqual(shown.logs.map(row => row.text), ['reveal'])
  assert.equal(shown.probe.cursor.capture.id, button.id)
  assert.equal(shown.historyCount, 1)
  assert.equal(shown.probe.update, 0)
  const released = await controller.play('pointer', { type: 'up', ...probe, primaryAction: true, probe })
  assert.equal(released.probe.cursor.press, null)
  const saved = await controller.play('saveCase')
  assert.deepEqual(saved.events.map(row => row.payload.type), ['down', 'up'])
  assert.deepEqual((await controller.play('runCase', { case: saved })).snapshot.logs, released.logs)
  assert.deepEqual(requests, ['/prefabs/data.json'])
})

test('a live driver keeps advancing while a catalog is pending and gets a scene reset once', async t => {
  const response = Promise.withResolvers()
  const { controller, catalogs, requests } = await setup(t, () => response.promise)
  controller.patch({ op: 'set', id: 'n9', key: 'imageId', value: 113101 })
  const args = { driverId: 'test', view: true, compact: true }
  const start = await controller.play('start', args)
  assert.equal(start.scene.nodes.find(n => n.imageId === 113101).primitive, 'missing')
  const tick = await controller.play('frame', { ...args, sceneRev: start.scene.revision, catalogRevision: start.catalogRevision })
  assert.equal(tick.frame, 1)
  response.resolve(Response.json(images(113101)))
  await catalogs.resolve({ needs: { images: [113101] } })
  const next = await controller.play('frame', { ...args, sceneRev: tick.scene.revision, catalogRevision: start.catalogRevision })
  assert.equal(next.scene.reset, true)
  assert.equal(next.scene.nodes.find(n => n.imageId === 113101).primitive, 'sprite')
  assert.deepEqual(Object.keys(next.catalogs), ['images'])
  assert.ok(next.catalogs.images.some(row => row.id === 113101))
  const last = await controller.play('frame', { ...args, sceneRev: next.scene.revision, catalogRevision: next.catalogRevision })
  assert.equal(last.catalogs, undefined)
  assert.equal(last.scene.reset, false)
  assert.deepEqual(requests, ['/images/data.json'])
})

test('a new effect provides the worker audio selection without preloading any of its files', async t => {
  const { controller, requests } = await setup(t, () => Response.json({ data: [{
    id: '10001991', scope: 'ui', width: 64, height: 32, isLoop: true, hasAudio: true,
    path: '/video/10001991.webm', icon: '/icon/10001991.png', audioPath: ['/audio/10001991.mp3'],
  }] }))
  const { selectedId } = controller.patch({ op: 'add', parentId: 'n1', kind: 'animation', name: 'New effect' })
  controller.patch({ op: 'set', id: selectedId, key: 'animationId', value: '10001991' })
  const start = await controller.play('start')
  assert.equal(start.effects[0].audioPath, 'audio/10001991.mp3')
  assert.deepEqual(requests, ['/uivfx/data.json'])
})

test('moving a missing image and keeping an effect visible do not poll after the offline cooldown', async t => {
  const warnings = t.mock.method(console, 'warn', () => {})
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { catalogs, requests } = await setup(t, () => new Response('offline', { status: 503 }))
  const live = {}
  const image = { id: 1, kind: 'image', primitive: 'missing', imageId: 119901 }
  const effect = { id: 2, kind: 'animation', animationId: 10001992, generation: 1 }
  const sound = { instanceId: 1, audioId: 51951, duration: 0 }
  const frame = { scene: { changed: [image] }, effects: [effect],
    audio: { sessionId: 'round', playerIndex: 1, sequence: 1, recent: [sound] } }
  const observe = () => catalogs.resolve({ needs: catalogNeeds(frame, live) })
  const result = await observe()
  assert.match(result.reasons.audio, /HTTP 503/)
  assert.ok(warnings.mock.calls.some(call => /audio.*HTTP 503/.test(call.arguments[0])))
  const initial = ['/audio/data.json', '/images/data.json', '/uivfx/data.json']
  assert.deepEqual(requests.sort(), initial)
  now += 61_000
  image.matrix = { tx: 32 }
  frame.audio.sequence++
  frame.audio.recent.push({ instanceId: 2, audioId: 50888, duration: 0.495 })
  await observe()
  assert.deepEqual(requests, initial)
  assert.equal(warnings.mock.callCount(), 3)
  effect.generation++
  await observe()
  assert.deepEqual(requests, [...initial, '/uivfx/data.json'])
})

test('manual refresh shares in-flight work and waits one minute only after all catalogs succeed', async t => {
  let now = Date.now(), offline = true
  t.mock.method(Date, 'now', () => now)
  const { controller, requests } = await setup(t, path => {
    if (path === '/images/data.json') return Response.json(images(101001))
    if (path === '/prefabs/data.json') return Response.json({ schemaVersion: 2, rendering: { imageSource: 'Prefab' },
      imageData: { 10003004: { id: 10003004, img: 'sprite/10003004.png', width: 128, height: 128 } } })
    if (path === '/audio/data.json') return Response.json({ data: [{ id: 50888, duration: 0.495, path: 'audio/50888.mp3' }] })
    if (offline) return new Response('offline', { status: 503 })
    return Response.json({ data: [{ id: 10001001, scope: 'ui', width: 182, height: 182, isLoop: true,
      path: 'video/10001001.webm', icon: 'icon/10001001.png', audioPath: [] }] })
  })
  const refresh = () => controller.resolveCatalogs({ force: true })
  assert.deepEqual((await refresh()).failed, ['uivfx'])
  offline = false
  const both = Promise.all([refresh(), refresh()])
  now += 5000
  for (const result of await both) assert.deepEqual(result.failed, [])
  assert.equal((await refresh()).retryAfterSeconds, 60)
  now += 59_999
  assert.equal((await refresh()).retryAfterSeconds, 1)
  assert.equal(requests.length, 8)
  now++
  assert.deepEqual((await refresh()).failed, [])
  assert.equal(requests.length, 12)
})

test('explicit refresh can recover a cached miss, rejects invalid paths and preserves built-in timing', async t => {
  let available = false
  const { catalogs, requests } = await setup(t, path => {
    if (path === '/images/data.json') return Response.json(images(101001, ...(available ? [113102] : [])))
    if (path === '/audio/data.json') return Response.json({ data: [{ id: '50888', duration: '30', path: 'audio/50888.mp3',
      searchMetadata: 'x'.repeat(3 * 1024 * 1024) }] })
    if (path === '/prefabs/data.json') return Response.json({ schemaVersion: 2, rendering: { imageSource: 'Prefab' },
      imageData: { 20004003: { id: 20004003, img: 'https://example.invalid/remote.png', width: 32, height: 32 } } })
    return new Response('offline', { status: 503 })
  })
  const needs = { images: [113102] }
  await catalogs.resolve({ needs })
  available = true
  await catalogs.resolve({ needs })
  assert.equal(isRemoteImage(113102), false)
  assert.deepEqual(requests, ['/images/data.json'])
  const result = await catalogs.resolve({ force: true })
  assert.deepEqual(result.failed.sort(), ['prefabs', 'uivfx'])
  assert.match(result.reasons.prefabs, /Invalid sprite entry.*20004003/)
  assert.match(result.reasons.uivfx, /HTTP 503/)
  assert.equal(isRemoteImage(113102), true)
  assert.equal(isRemoteImage(20004003, 'Prefab'), false)
  assert.equal(audioDuration(50888), 0.495)
  assert.equal(requests.length, 5)
})

test('catalog diagnostics distinguish size, network, timeout and invalid audio metadata', async t => {
  const { catalogs } = await setup(t, path => {
    if (path === '/images/data.json') return new Response(null, { headers: { 'content-length': '3000000' } })
    if (path === '/audio/data.json') return Response.json({ data: [{ id: 50888, duration: 0, path: 'audio/50888.mp3' }] })
    if (path === '/prefabs/data.json') throw new DOMException('aborted', 'AbortError')
    throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })
  })
  const { reasons } = await catalogs.resolve({ force: true })
  assert.match(reasons.images, /3000000.*2097152/)
  assert.match(reasons.audio, /duration.*50888/)
  assert.match(reasons.prefabs, /Timeout.*15000/)
  assert.match(reasons.uivfx, /ECONNRESET/)
})
