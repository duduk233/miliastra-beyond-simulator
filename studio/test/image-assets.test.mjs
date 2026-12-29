import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { ImageAssetStore } from '../host/image-assets.js'
import { isRemoteImage, imageAssetKey, imageTypeAccess, imageAssetUrl, imageMetadataUrl } from '../assets/catalog.js'
import { prefabImageSize } from '../assets/prefab-catalog.js'
import { sliceRegions, resolveImageType } from '../assets/image-stretch.js'
import { restoreSprite } from '../assets/raster.js'
import { imagePrimitive } from '../constants.js'
import { createVideoTintCache, flattenScenePaint, renderEditorPng, renderPaintPng, renderScenePng } from '../host-png.js'
import { SimulatorController } from '../host/controller.js'
import { Container, Matrix, Sprite, Texture, CanvasSource } from 'pixi.js'
import { PixiPlayRenderer } from '../play/pixi-renderer.js'
import { createStudio } from '../index.js'
import { createNode } from '../ui/authoring.js'
import { createRectTransform } from '../ui/layout.js'

// Independent fixture: a 2x2 colored trim in a 10x8 logical canvas, offset
// (2,1) from the bottom-left. Atlas x/y must never affect standalone PNGs.
export function fixture() {
  const canvas = createCanvas(2, 2)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#80c840'; ctx.fillRect(0, 0, 2, 2)
  return { png: canvas.toBuffer('image/png'), metadata: {
    m_Rect: { width: 10, height: 8 }, m_Border: { X: 0, Y: 0, Z: 0, W: 0 },
    m_RD: { textureRectOffset: { X: 2.05, Y: 1.05 }, textureRect: { x: 345, y: 678, width: 1.95, height: 1.95 }, settingsRaw: { packingRotation: 'None' } },
  } }
}

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'qxqy-image-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const data = fixture(), requests = []
  const fetcher = async url => {
    requests.push(String(url))
    return String(url).endsWith('.png') ? new Response(data.png) : Response.json(data.metadata)
  }
  return { directory, data, requests, fetcher, store: new ImageAssetStore({ cacheDir: directory, fetch: fetcher }) }
}

function pixel(canvas, x, y) { return [...canvas.getContext('2d').getImageData(x, y, 1, 1).data] }
async function decoded(bytes) {
  const image = await loadImage(bytes), canvas = createCanvas(image.width, image.height)
  canvas.getContext('2d').drawImage(image, 0, 0)
  return canvas
}

test('image lookup distinguishes primitives, remote assets and unsupported IDs', () => {
  assert.equal(imagePrimitive(100001), 'rect')
  assert.equal(imagePrimitive(100006), 'ring')
  assert.equal(isRemoteImage(100101), true)
  assert.equal(imagePrimitive(101001), 'sprite')
  for (const id of [101019, 105141, 106048, 107008, 107279, 108018, 109035]) {
    assert.equal(imagePrimitive(id, 'StaticReference'), 'sprite')
  }
  for (const id of [100214, 111140, 111266, 112043, 112090, 113001, 113002, 114001, 114009]) {
    assert.equal(imagePrimitive(id, 'StaticReference'), 'sprite')
    assert.equal(imageTypeAccess(id, 'StaticReference'), 'rw')
  }
  for (const id of [0, -1, 100007, 100215, 107021, 107030, 112091, 113003, 114010, 999999, '100101', 100101.5]) assert.equal(isRemoteImage(id), false)
  for (const source of ['Item', 'Equipment', 'Skill', 'UnitStatus', 'Faction', 'Currency']) {
    assert.equal(imagePrimitive(101019, source), 'missing')
  }
  // 7.3: field access and source PNG availability are independent.
  for (const id of [10010010, 10010030, 10011009, 10012001, 10013002, 10014001, 10014021, 10015001, 10016001,
    20003469, 20003518, 20003674, 20003675, 20003703, 20003723, 20003729, 20003762, 20003763, 20003871,
    30005023, 30006028, 30006029, 30006032, 30007014, 30008015, 30008016, 30008017]) {
    assert.equal(isRemoteImage(id, 'Prefab'), true)
    assert.equal(prefabImageSize(id), 256)
    assert.equal(imageTypeAccess(id, 'Prefab'), 'rw')
    assert.equal(imageTypeAccess(id, 'StaticReference'), null)
    assert.equal(isRemoteImage(id, 'StaticReference'), false)
  }
  for (const id of [10003001, 20001075, 20001122, 20001157, 20001303, 20001569, 20002756]) {
    assert.equal(isRemoteImage(id, 'Prefab'), false)
    assert.equal(imageTypeAccess(id, 'Prefab'), 'rw')
  }
  for (const id of [10010011, 20003872, 30005024, 30006033, 30007015, 30008018, '20003703', 20003703.5]) {
    assert.equal(isRemoteImage(id, 'Prefab'), false)
    assert.equal(imageTypeAccess(id, 'Prefab'), null)
  }
  assert.equal(prefabImageSize(10003004), 128)
  assert.equal(prefabImageSize(10008001), 128)
})

test('7.3 stretch uses two UI units for three border texels and retains the source UVs', () => {
  const meta = {width: 90, height: 90, border: {left:45, right:45, top:45, bottom:45}}
  const regions = sliceRegions(meta, 150, 64)
  assert.equal(resolveImageType(meta, null), 'Basic')
  assert.equal(resolveImageType(meta, 'Stretch'), 'Stretch')
  assert.deepEqual(regions[0], {source:[0,0,45,45],target:[0,0,30,30]})
  assert.deepEqual(regions[4], {source:[45,45,0,0],target:[30,30,90,4]})
  assert.deepEqual(sliceRegions(meta, 60, 54).at(-1), {source:[45,45,45,45],target:[30,27,30,27]})
  assert.equal(resolveImageType(null, 'Stretch'), 'Basic')
  const small = sliceRegions({ ...meta, border: { left: 80, right: 40, top: 0, bottom: 0 } }, 12, 30)
  assert.deepEqual(small, [
    { source: [0, 0, 80, 90], target: [0, 0, 8, 30] },
    { source: [50, 0, 40, 90], target: [8, 0, 4, 30] },
  ])
  const overlap = { width: 108, height: 108, border: { left:64, right:64, top:64, bottom:64 } }
  const strip = sliceRegions(overlap, 120, 54)
  assert.equal(strip.length,6)
  assert.deepEqual(strip[1].source,[64,0,-20,64])
  assert.deepEqual(strip[4].source,[64,44,-20,64])
  assert.equal(strip[1].target[0],128/3)
  assert.equal(strip[4].target[1],27)
})

test('scaled Host screenshots sample Stretch in output pixels and keep the border in UI units', async () => {
  const key = imageAssetKey(106030)
  const sprite = createCanvas(6, 1), ctx = sprite.getContext('2d')
  ctx.fillStyle = '#00ff00'; ctx.fillRect(0, 0, 6, 1)
  ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 1, 1)
  ctx.fillStyle = '#0000ff'; ctx.fillRect(2, 0, 1, 1)
  const assets = { images:new Map([[key,sprite]]), imageMetadata:new Map([[key,
    {width:6,height:1,border:{left:3,right:0,top:0,bottom:0}}]]) }
  const item = { id:1, kind:'image', primitive:'sprite', imageId:106030, imageType:'Stretch', left:0, bottom:0, width:16, height:6 }
  const normal = renderPaintPng([item],16,6,{...assets,returnCanvas:true})
  assert.deepEqual(pixel(normal,0,3),[191,64,0,255])
  // 3 source texels cover 2 UI units, hence 4 backing pixels at 2x. An
  // enlarged 1x raster cannot recover the first texel's pure red sample.
  const play = renderPaintPng([item],16,6,{...assets,scale:2,returnCanvas:true})
  const editor = await decoded(renderEditorPng({canvas:{width:16,height:6},boxes:[item]}, {...assets,scale:2}).data)
  for (const output of [play,editor]) {
    assert.deepEqual(pixel(output,0,6),[255,0,0,255])
    assert.deepEqual(pixel(output,1,6),[96,159,0,255])
    assert.deepEqual(pixel(output,2,6),[0,159,96,255])
    assert.deepEqual(pixel(output,3,6),[0,32,223,255])
    assert.deepEqual(pixel(output,10,6),[0,255,0,255])
  }
})

test('editor keeps a deliberate image type through source and ID edits, including temporary mismatches', () => {
  const studio = createStudio()
  const set = (key, value) => studio.patch({ op: 'set', id: 'n9', key, value }).boxes.find(item => item.id === 'n9')
  set('imageType', 'Stretch')
  for (const [key,value] of [['imageSource','Prefab'],['imageId',20003723],['imageId',106030],['imageSource','StaticReference']]) {
    assert.equal(set(key,value).imageType, 'Stretch')
  }
  const saved = createStudio(studio.archiveData())
  assert.equal(saved.get().boxes.find(item => item.id === 'n9').imageType, 'Stretch')
  assert.equal(set('imageType', null).imageType, null)
  assert.equal(set('imageId', 106019).imageType, null)
})

test('control reads and replay separate the assigned type, Lua readback and catalog issue on one reused image', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'inspect-images.lua', source: `
    function OnStart()
      local pic = script.object:FindChild('图片')
      assert(pic.imageType == Enum.ImageType.Basic)
      local button = script.object:FindChild('预设按钮')
      button:AddCursorEventListener(Enum.CursorEventType.CursorDown, function()
        pic:SetImage(Enum.ImageSource.Prefab, 20001566)
        pic.imageType = Enum.ImageType.Stretch
      end)
      button:AddCursorEventListener(Enum.CursorEventType.CursorUp, function()
        pic:SetImage(Enum.ImageSource.Prefab, 20001075)
        assert(pic.imageType == Enum.ImageType.Stretch)
      end)
      button:AddCursorEventListener(Enum.CursorEventType.CursorClick, function()
        pic:SetImage(Enum.ImageSource.Prefab, 101019)
        assert(pic.imageType == nil)
      end)
    end` })
  const get = { controlNames: ['图片'] }
  const start = studio.playStart({ ...get, recordUpdates: true })
  assert.equal(start.mountError, null)
  const id = start.controls[0].id
  const read = ({ controls: [c] }) => {
    assert.equal(c.id, id)
    return [c.imageSource, c.imageId, c.imageType, c.imageTypeAccess, c.luaImageType, c.imageIssue]
  }
  assert.deepEqual(read(start), ['StaticReference', 100005, null, 'rw', 'Basic', null])
  const edge = (type, x) => studio.playPointer(type, x, 450, { controlIds: [id] })
  studio.playStep(.016)
  assert.deepEqual(read(edge('down', 800)), ['Prefab', 20001566, 'Stretch', 'rw', 'Stretch', 'device-placeholder'])
  studio.playStep(0)
  assert.deepEqual(read(edge('up', 1120)), ['Prefab', 20001075, 'Stretch', 'rw', 'Stretch', 'empty-image'])
  studio.playStep(.022)
  assert.deepEqual(read(edge('click', 800)), ['Prefab', 101019, null, null, null, 'source-mismatch'])
  const spec = studio.playSaveCase({ asserts: [
    { kind: 'control', update: 0, name: '图片', field: 'luaImageType', equals: 'Basic' },
    { kind: 'lua', update: 1, source: `
      local pic = query.control('图片')
      assert(pic.imageId == 20001566 and pic.imageSource == 'Prefab')
      assert(pic.imageType == 'Stretch' and pic.luaImageType == 'Stretch' and pic.imageTypeAccess == 'rw')
      assert(pic.imageIssue == 'device-placeholder' and pic.visibleInHierarchy)
      local child = query.control('Pic')
      assert(child.activeInHierarchy and child.visible and child.visibleInHierarchy == false)` },
    { kind: 'control', update: 2, id, field: 'imageIssue', equals: 'empty-image' },
    { kind: 'control', update: 3, id, field: 'luaImageType', equals: null },
    { kind: 'control', update: 3, id, field: 'imageIssue', equals: 'source-mismatch' },
  ] })
  const replay = studio.playRunCase(JSON.parse(JSON.stringify(spec)))
  assert.equal(replay.passed, true, JSON.stringify(replay.results))
  assert.deepEqual(replay.snapshot.logs, [])
})

test('one warning per visible source/ID distinguishes unsupported, wrong source, missing and failed PNGs', async t => {
  const { store } = await setup(t)
  const requested = []
  store.fetcher = async url => {
    requested.push(new URL(url).pathname)
    if (String(url).includes('20003723')) return new Response('offline', {status:503})
    return new Response(createCanvas(256,256).toBuffer('image/png'))
  }
  const pic = (imageId, imageSource='Prefab') => ({kind:'image',imageId,imageSource})
  const visible = [pic(100001,'StaticReference'),pic(106030),pic(20003703,'StaticReference'),pic(99,'Item'),
    pic(99999999),pic(20001075),pic(20001566),pic(20003723),pic(20003729)]
  const { warnings, images } = await store.prepare([...visible,...visible,{...pic(20001664),visible:false},
    {...pic(20001297),visibleInHierarchy:false},{...pic(99999990),activeInHierarchy:false}])
  assert.deepEqual(requested.sort(), ['/prefabs/sprite/20003723.png','/prefabs/sprite/20003729.png'])
  assert.equal(images.size, 3)
  const icon = images.get('Prefab:20001566')
  assert.equal(icon, images.get('Prefab:20001075'), 'both show the same local question mark')
  assert.equal(imagePrimitive(20001075, 'Prefab'), 'sprite')
  assert.equal(pixel(icon, 63, 100)[3], 255)
  assert.equal(pixel(icon, 0, 0)[3], 0)
  assert.equal(warnings.length, 7)
  assert.deepEqual(Object.fromEntries(warnings.map(w=>[w.imageId,w.code])), {
    106030:'source-mismatch',20003703:'source-mismatch',99:'unsupported-source',99999999:'unknown-image',
    20001075:'empty-image',20001566:'device-placeholder',20003723:'load-failed',
  })
  assert.ok(warnings.every(w=>w.imageSource && w.error))
  assert.match(warnings.find(w=>w.imageId===20003723).error,/503/)
})

test('only an exact pair of reviewed content ETags can change a static preview; the stored sources remain separate', async t => {
  const { store, data, requests } = await setup(t)
  const id = 112088, prefabId = 30008016, key = imageAssetKey(id)
  const item = { kind:'image', imageId:id, imageType:'Stretch', imageSource:'StaticReference' }
  // DiskAssetStore returns these quoted content digests. Mock the identity,
  // not the drawing: all fixtures in this suite use generated images.
  const previous = '"cceb6549f4e4c673b179ba37f9db4e134ba49b8dd51ef3fb1dad132a7133172a"'
  const matched = '"b494bcdff7183f65e57ed0c5ef68d8162e0b1c172dad122a1445617fd141442d"'
  data.metadata.m_Rect = { width:256, height:256 }
  data.png = createCanvas(256,256).toBuffer('image/png')
  const original = await store.get(id)
  const icon = createCanvas(256,256)
  icon.getContext('2d').fillRect(0,0,256,256)
  data.png = icon.toBuffer('image/png')
  const prefab = store.forSource('Prefab')
  const other = await prefab.get(prefabId)
  const raw = store.get.bind(store)
  assert.equal((await store.prepare([item])).images.get(key).width, 256)
  const calls = []
  store.get = async n => { assert.equal(n,id); return {...original, etag:previous} }
  prefab.get = async n => { calls.push(n); return {...other, etag:matched} }
  const preview = await store.prepare([item,item])
  assert.deepEqual(calls,[prefabId])
  assert.deepEqual(preview.warnings,[])
  assert.equal(preview.images.get(key),other.image)
  assert.deepEqual([...preview.imageMetadata.keys()],[key])
  assert.equal(preview.images.has(imageAssetKey(prefabId,'Prefab')),false)
  assert.equal((await raw(id)).etag,original.etag)
  assert.equal((await prefab.legacyCached(prefabId)).etag,other.etag)
  assert.equal(requests.length,3)
  for (const unavailable of [async () => other, async () => { throw Error('offline') }]) {
    prefab.get = unavailable
    const fallback = await store.prepare([item,item])
    assert.equal(fallback.images.get(key),original.image)
    assert.deepEqual(fallback.warnings.map(w => [w.imageId,w.imageSource,w.code]),[[id,'StaticReference','preview-mismatch']])
  }
  // An upstream repair, an unrelated ID and a custom mirror all bypass the correction.
  prefab.get = async n => { calls.push(n); return {...other,etag:matched} }
  store.get = async () => original
  assert.deepEqual((await store.prepare([item])).warnings,[])
  store.get = async () => ({...original,etag:previous})
  assert.equal((await store.preview(112084)).image,original.image)
  store.source = 'https://assets.invalid/images/'
  assert.equal((await store.preview(id)).image,original.image)
  assert.deepEqual(calls,[prefabId])
  assert.equal(imageAssetUrl(id),'/qxqy-assets/sprite-v1/112088.png?catalog=73i')
  assert.equal(imageAssetUrl(id,0,'Prefab'),'/qxqy-assets/prefab-v1/112088.png')
})

test('a known duplicate PNG warns only for the affected ID and content, retaining its own slice metadata', async t => {
  const { store, data } = await setup(t)
  data.metadata.m_Rect = { width:64, height:64 }
  data.metadata.m_Border = { X:32, Y:32, Z:32, W:32 }
  const items = [107074,107295].map(imageId => ({kind:'image',imageId,imageType:'Stretch'}))
  assert.deepEqual((await store.prepare(items)).warnings,[])
  const get = store.get.bind(store)
  assert.deepEqual((await get(107074)).data,(await get(107295)).data)
  store.get = async id => ({ ...await get(id), etag:'"e192842579b4508e4e16c16a6181e50d64a374c8fb463a7e00da9fb5a5401a63"' })
  const {images,imageMetadata,warnings} = await store.prepare(items)
  assert.equal(images.size,2)
  assert.equal(imageMetadata.get('StaticReference:107074').border.left,32)
  assert.deepEqual(warnings.map(w=>[w.imageId,w.code]),[[107074,'preview-mismatch']])
  assert.equal(store.prefabStore,null)
})

test('a persistent PC size difference warns on the reviewed content only and never triggers an icon lookup', async t => {
  const { store, requests } = await setup(t)
  const id = 102039, item = {kind:'image',imageId:id,imageType:'Basic'}
  const file = await store.get(id)
  const etag = '"e4838f827c4aa0f82a740dcde1b5441ade985045cad61c3874f6e8c52a9905e8"'
  store.get = async () => ({...file, etag})
  const seen = await store.prepare([item,item])
  assert.deepEqual(seen.warnings.map(w => [w.imageId,w.code]),[[id,'preview-mismatch']])
  assert.equal(seen.images.get(imageAssetKey(id)),file.image)
  assert.equal(store.prefabStore,null)
  assert.equal(imageAssetUrl(id),'/qxqy-assets/sprite-v1/102039.png?catalog=73i')
  assert.equal(imageAssetUrl(112080),'/qxqy-assets/sprite-v1/112080.png')
  store.get = async () => file
  assert.deepEqual((await store.prepare([item])).warnings,[])
  assert.equal(requests.length,2)
})

test('offline frames reuse tinted pixels only for the matching sprite, grid and resolution', async t => {
  const { store, directory, data, fetcher } = await setup(t)
  const writer = new ImageAssetStore({ cacheDir: directory, fetch: fetcher })
  const tintCache = createVideoTintCache(16 * 1024)
  const write = t.mock.method(tintCache, 'set')
  const item = { id:1, kind:'image', primitive:'sprite', imageId:101001, imageSource:'StaticReference',
    left:0, bottom:0, width:32, height:20, imageColor:0xff6699ee, imageType:'Basic' }
  const render = async (scale = 1) => {
    const assets = await store.prepare([item])
    assert.deepEqual(assets.warnings, [])
    const png = cache => renderPaintPng([item],32,20,{ ...assets, scale, tintCache:cache }).data
    const result = png(tintCache)
    assert.ok(result.equals(png()), 'cached and fresh pixels must match')
    return result
  }
  const first = await render()
  item.imageColor = 0x806699ee
  assert.ok(!first.equals(await render()))
  assert.equal(write.mock.callCount(), 1, 'alpha is applied at draw time')
  item.imageColor = 0xff7799ee
  await render()
  assert.equal(write.mock.callCount(), 2)
  data.metadata.m_Border.X = 1
  await writer.refresh(item.imageId)
  item.imageType = 'Stretch'
  const before = await render()
  await render()
  assert.equal(write.mock.callCount(), 3)
  data.metadata.m_Border.X = 5
  await writer.refresh(item.imageId)
  const changed = await render()
  assert.ok(!before.equals(changed), 'same PNG, different grid')
  const canvas = createCanvas(2, 2)
  canvas.getContext('2d').fillRect(0, 0, 2, 2)
  data.png = canvas.toBuffer('image/png')
  await writer.refresh(item.imageId)
  assert.ok(!changed.equals(await render()), 'same grid and ID, different PNG')
  await render(2)
  await render(2)
  assert.equal(write.mock.callCount(), 6)
  item.imageType = 'Basic'
  item.imageColor = 0xff6699ee
  await render()
  assert.equal(write.mock.callCount(), 7)
  const small = createVideoTintCache(8)
  const dot = createCanvas(1,1)
  for (const key of ['a','b']) small.set(key, dot)
  assert.equal(small.get('a'), dot)
  small.set('too big', canvas)
  assert.equal(small.get('too big'), undefined)
  assert.equal(small.get('b'), dot)
  small.set('c', dot)
  assert.equal(small.get('a'), undefined)
  assert.equal(small.get('b'), dot)
  const lane = createVideoTintCache(8, 1)
  lane.beginFrame()
  lane.set('a', dot)
  for (let i = 0; i < 3; i++) {
    lane.beginFrame()
    lane.set('b', dot)
    assert.equal(lane.get('a'), dot, 'a repeated scan should keep a warm entry')
    assert.equal(lane.get('b'), undefined)
  }
  lane.beginFrame()
  lane.beginFrame()
  lane.set('b', dot)
  assert.equal(lane.get('a'), undefined)
  assert.equal(lane.get('b'), dot)
})

test('two stores share disk downloads, restart works offline, refresh and corruption regenerate', async t => {
  const { directory, fetcher, requests, store } = await setup(t)
  const second = new ImageAssetStore({ cacheDir: directory, fetch: fetcher })
  const assets = await Promise.all([store.get(101001), store.get(101001), second.get(101001)])
  assert.equal(requests.length, 2, 'one sprite and one metadata download across concurrent stores')
  assert.equal(assets[0].image.width, 10)
  const canvas = await decoded(assets[0].data)
  assert.deepEqual(pixel(canvas, 2, 5), [128, 200, 64, 255])
  assert.deepEqual(pixel(canvas, 2, 1), [0, 0, 0, 0], 'trim offset uses bottom-left, not top-left')
  assert.deepEqual(pixel(canvas, 4, 5), [0, 0, 0, 0])
  const offline = new ImageAssetStore({ cacheDir: directory, fetch: () => { throw new Error('offline') } })
  assert.deepEqual((await offline.get(101001)).data, assets[0].data)
  await assert.rejects(store.get(107021), /allowlist/)
  assert.equal(requests.length, 2)
  await store.refresh(101001)
  assert.equal(requests.length, 4)
  await writeFile(join(store.directory, '101001.png'), 'broken')
  await store.get(101001)
  assert.equal(requests.length, 5, 'regenerating damaged PNG reuses cached border metadata')
  store.fetcher = async () => { throw new Error('offline') }
  await assert.rejects(store.refresh(101001), /offline/)
  assert.deepEqual((await store.get(101001)).data, assets[0].data, 'failed refresh preserves good cached bytes')
})

test('a successful refresh in a second host repairs a failed preview during download cooldown', async t => {
  const { store, directory, requests } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = { kind:'image', imageId:id }
  const failed = []
  const offline = new ImageAssetStore({ cacheDir:directory, fetch:async url => {
    failed.push(url.pathname)
    return new Response('offline', {status:503})
  } })
  const first = await offline.prepare([item])
  assert.equal(first.images.size,0)
  assert.equal(first.warnings.length,1)
  await assert.rejects(offline.metadata(id),/503/)
  const count = failed.length
  await offline.prepare([item])
  assert.equal(failed.length,count)
  await store.refresh(id)
  const fixed = await offline.prepare([item])
  assert.deepEqual(fixed.warnings,[])
  assert.equal(fixed.images.get(key).width,10)
  assert.equal(fixed.imageMetadata.get(key).width,10)
  assert.equal(requests.length,2)
  assert.equal(failed.length,count,'recheck the shared disk, without repeating the failed download')
})

test('a preview already reading an old PNG cannot pick up a concurrent same-size border change', {timeout:5000}, async t => {
  const { store, directory, data } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = { kind:'image', imageId:id, imageType:'Stretch' }
  const reader = new ImageAssetStore({ cacheDir:directory, fetch:async () => { throw Error('offline') } })
  await store.get(id)
  const metadata = reader.staticMetadata(), cached = metadata.cached.bind(metadata)
  const pause = Promise.withResolvers(), started = Promise.withResolvers()
  metadata.cached = async (...args) => { started.resolve(); await pause.promise; return cached(...args) }
  const reading = reader.prepare([item])
  await started.promise
  await reader.pending.get(id)
  data.png = createCanvas(2,2).toBuffer('image/png')
  data.metadata = { ...data.metadata, m_Border:{ X:2, Y:1, Z:1, W:1 } }
  await store.refresh(id)
  pause.resolve()
  const drawing = await reading
  const c = createCanvas(10,8)
  c.getContext('2d').drawImage(drawing.images.get(key),0,0)
  assert.deepEqual(drawing.warnings,[])
  assert.equal(drawing.imageMetadata.get(key).border.left,pixel(c,2,5)[3] === 255 ? 0 : 2)
})

test('a new preview after refresh cannot join an earlier pending disk read of just one file', { timeout:5000 }, async t => {
  for (const part of ['image','metadata']) {
    const { store, directory, data } = await setup(t)
    const id = 101001, key = imageAssetKey(id), item = {kind:'image', imageId:id, imageType:'Stretch'}
    const reader = new ImageAssetStore({cacheDir:directory, fetch:async () => { throw Error('offline') }})
    await store.get(id)
    const file = part === 'image' ? reader : reader.staticMetadata()
    const cached = file.cached.bind(file)
    const pause = Promise.withResolvers(), started = Promise.withResolvers()
    file.cached = async (...args) => {
      const copy = await cached(...args)
      started.resolve()
      await pause.promise
      return copy
    }
    // An older HTTP request owns a validated copy but is still in flight.
    const prior = part === 'image' ? reader.get(id) : reader.metadata(id)
    await started.promise
    data.png = createCanvas(2,2).toBuffer('image/png')
    data.metadata = { ...data.metadata, m_Border:{X:2,Y:1,Z:1,W:1} }
    await store.refresh(id)
    const drawing = reader.prepare([item])
    pause.resolve()
    await prior
    const fresh = await drawing
    assert.deepEqual(fresh.warnings,[])
    const c = createCanvas(10,8)
    c.getContext('2d').drawImage(fresh.images.get(key),0,0)
    assert.equal(pixel(c,2,5)[3],0,part)
    assert.equal(fresh.imageMetadata.get(key).border.left,2,part)
  }
})

test('independent hosts never slice a stale PNG with a new same-size grid during or after publication', { timeout:15000 }, async t => {
  const { directory, store, data } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = { kind:'image', imageId:id, imageType:'Stretch' }
  await store.get(id)
  const offline = () => new ImageAssetStore({cacheDir:directory, fetch:async () => { throw Error('offline') }})
  // Keep one already decoded file in flight across the entire external refresh.
  const old = offline(), started = Promise.withResolvers(), resume = Promise.withResolvers()
  const cached = old.cached.bind(old)
  old.cached = async (...args) => {
    const entry = await cached(...args)
    started.resolve()
    await resume.promise
    return entry
  }
  const earlier = old.get(id)
  await started.promise
  // A separate Node process shares the filesystem, but no module caches.
  const path = new URL('../host/image-assets.js',import.meta.url).href
  const child = spawn(process.execPath,['--input-type=module','-e',`
    import { once } from 'node:events'
    import { ImageAssetStore } from ${JSON.stringify(path)}
    const { cacheDir, png, metadata } = (await once(process,'message'))[0]
    const writer = new ImageAssetStore({ cacheDir, fetch:async url =>
      url.pathname.endsWith('.png') ? new Response(Buffer.from(png)) : Response.json(metadata) })
    const stage = writer.stage.bind(writer)
    writer.stage = async (...args) => {
      const result = await stage(...args)
      process.send('border-ready')
      await once(process,'message')
      return result
    }
    await writer.refresh(101001)
    process.disconnect()
  `],{stdio:['ignore','ignore','inherit','ipc']})
  t.after(() => { if (child.exitCode == null) child.kill() })
  const exit = once(child,'exit')
  child.send({cacheDir:directory,png:[...createCanvas(2,2).toBuffer('image/png')],
    metadata:{...data.metadata,m_Border:{X:2,Y:1,Z:1,W:1}}})
  assert.equal((await Promise.race([once(child,'message'),exit]))[0],'border-ready')
  const reader = offline()
  const during = reader.prepare([item])
  await Promise.all([reader.pending.get(id),reader.staticMetadata().pending.get(id)])
  child.send('commit')
  assert.deepEqual(await exit,[0,null])
  const after = old.prepare([item])
  resume.resolve()
  await earlier
  for (const drawing of await Promise.all([during,after])) {
    assert.deepEqual(drawing.warnings,[])
    const c = createCanvas(10,8)
    c.getContext('2d').drawImage(drawing.images.get(key),0,0)
    assert.equal(drawing.imageMetadata.get(key).border.left,2)
    assert.equal(pixel(c,2,5)[3],0,'the grid came from a different PNG revision')
  }
})

test('a failed sprite refresh leaves the old PNG and its matching slice metadata usable together', async t => {
  const { directory, store, data } = await setup(t)
  const id = 101001
  const previous = await store.get(id), previousMeta = await store.metadata(id)
  const offline = new ImageAssetStore({ cacheDir:directory, fetch:() => { throw new Error('offline') } })
  const png = data.png
  data.metadata = { ...data.metadata, m_Border:{ X:2, Y:1, Z:3, W:1 } }
  for (const bad of [Buffer.from('broken'), createCanvas(3, 3).toBuffer('image/png')]) {
    data.png = bad
    await assert.rejects(store.refresh(id), /PNG/)
    assert.equal((await offline.get(id)).etag, previous.etag)
    assert.equal((await offline.metadata(id)).etag, previousMeta.etag, 'never apply new borders to the old image')
  }
  data.png = png
  await store.refresh(id)
  assert.equal((await offline.metadata(id)).meta.border.right, 3)
})

test('a failed final PNG rename restores the previous border before offline readers resume', async t => {
  const { store, directory, data } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = {kind:'image', imageId:id, imageType:'Stretch'}
  const reader = new ImageAssetStore({cacheDir:directory, fetch:async () => { throw Error('offline') }})
  const image = await store.get(id), original = await store.metadata(id)
  data.png = createCanvas(2,2).toBuffer('image/png')
  data.metadata = { ...data.metadata, m_Border:{ X:2, Y:1, Z:1, W:1 } }
  // Simulate losing the private file after successful staging. This forces a
  // real final rename failure and leaves the old target intact on every OS.
  const stage = store.stage.bind(store)
  store.stage = async (...args) => {
    const result = await stage(...args)
    const temps = (await readdir(store.directory)).filter(name => name.endsWith('.tmp'))
    assert.equal(temps.length,1)
    await rm(join(store.directory,temps[0]))
    return result
  }
  const failed = assert.rejects(store.refresh(id), { code:'ENOENT' })
  const drawing = reader.prepare([item])
  await failed
  const before = await drawing
  assert.deepEqual(before.warnings,[])
  assert.deepEqual(before.imageMetadata.get(key),original.meta)
  assert.equal((await reader.get(id)).etag,image.etag)
  assert.equal((await reader.metadata(id)).etag,original.etag)
  for (const dir of [store.directory,store.staticMetadata().directory]) {
    assert.equal((await readdir(dir)).some(name=>/\.(tmp|lock)$/.test(name)),false)
  }
  store.stage = stage
  await store.refresh(id)
  assert.equal((await reader.metadata(id)).meta.border.left,2)
})

test('a late companion failure after replacing the border cannot expose it with the previous PNG', async t => {
  const { store, directory, data } = await setup(t)
  const id = 101001, metadata = store.staticMetadata(), path = metadata.cachePath(id)
  const original = await store.readPreview(id)
  const reader = new ImageAssetStore({ cacheDir:directory, fetch:async () => { throw Error('offline') } })
  data.png = createCanvas(2,2).toBuffer('image/png')
  data.metadata.m_Border.X = 2
  const refresh = metadata.refresh.bind(metadata)
  metadata.refresh = async (...args) => {
    await refresh(...args)
    assert.equal(JSON.parse(await readFile(path)).m_Border.X,2)
    throw new Error('border lock cleanup failed')
  }
  await assert.rejects(store.refresh(id),/border lock cleanup failed/)
  const after = await reader.readPreview(id)
  assert.equal(after.image.etag,original.image.etag)
  assert.deepEqual(after.metadata.meta,original.metadata.meta)
  await rm(path)
  await assert.rejects(store.refresh(id),/border lock cleanup failed/)
  await assert.rejects(readFile(path),{code:'ENOENT'})
  assert.equal((await reader.get(id)).etag,original.image.etag)
})

test('cancelling a screenshot while waiting for publication leaves the writer and other readers alone', { timeout:5000 }, async t => {
  const { directory, store, requests } = await setup(t)
  const id = 101001, item = { kind:'image', imageId:id, imageType:'Stretch' }
  await store.get(id)
  const lock = `${store.cachePath(id)}.lock`
  await writeFile(lock,'busy')
  const other = new ImageAssetStore({ cacheDir:directory, fetch:() => { throw new Error('offline') } })
  const entered = Promise.withResolvers(), exited = Promise.withResolvers()
  const wait = store.waitForPublication.bind(store)
  store.waitForPublication = async (...args) => {
    const pending = wait(...args)
    entered.resolve()
    try { return await pending } finally { exited.resolve() }
  }
  const controller = new AbortController()
  const cancelled = store.prepare([item],controller.signal)
  const continuing = other.prepare([item])
  await entered.promise
  controller.abort(new Error('shot cancelled'))
  await assert.rejects(cancelled,/shot cancelled/)
  await exited.promise
  assert.equal(await readFile(lock,'utf8'),'busy')
  await rm(lock)
  const drawing = await continuing
  assert.deepEqual(drawing.warnings,[])
  assert.equal(drawing.imageMetadata.get(imageAssetKey(id)).width,10)
  assert.equal(requests.length,2)
})

test('an abandoned writer cannot hang offline drawing or apply an unconfirmed slice grid', { timeout:5000 }, async t => {
  const { store, requests, data } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = {kind:'image', imageId:id, imageType:'Stretch'}
  await store.get(id)
  const lock = `${store.cachePath(id)}.lock`
  await writeFile(lock,'')
  data.metadata.m_Border.X = 2
  await writeFile(store.staticMetadata().cachePath(id),JSON.stringify(data.metadata))
  const abandoned = new Date(Date.now() - 120_000)
  await utimes(lock,abandoned,abandoned)
  const result = await store.prepare([item])
  assert.equal(result.images.get(key).width,10)
  assert.equal(result.imageMetadata.has(key),false)
  assert.deepEqual(result.warnings.map(w=>w.code),['metadata-failed'])
  assert.equal(requests.length,2)
  // Clearing the abandoned lock for a retry cannot by itself repair the pair.
  const fetch = store.fetcher
  store.fetcher = async () => { throw new Error('offline') }
  await assert.rejects(store.refresh(id), /offline/)
  const reader = new ImageAssetStore({ cacheDir: store.cacheDir, fetch: store.fetcher })
  const afterFailure = await reader.prepare([item])
  assert.equal(afterFailure.images.get(key).width, 10)
  assert.equal(afterFailure.imageMetadata.has(key), false)
  assert.deepEqual(afterFailure.warnings.map(w => w.code), ['metadata-failed'])
  store.fetcher = fetch
  await store.refresh(id)
  const fresh = await reader.prepare([item])
  assert.deepEqual(fresh.warnings,[])
  assert.equal(fresh.imageMetadata.get(key).border.left,2)
  assert.equal(requests.length,4)
})

function failPublicationAndRollback(store, failMarker = false) {
  const stage = store.stage.bind(store)
  store.stage = async (id, signal, refresh, write) => {
    await stage(id, signal, refresh, (data, undo) => {
      assert.equal(typeof undo, 'function')
      return write(data, async () => { throw new Error('cannot restore border') })
    })
    const file = (await readdir(store.directory)).find(name => name.endsWith('.tmp'))
    await rm(join(store.directory, file))
    if (failMarker) await mkdir(`${store.cachePath(id)}.unpaired`)
  }
  return stage
}

test('a second failure during rollback keeps the old PNG usable without the unrelated new grid', async t => {
  const { store, directory, data } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = { kind:'image', imageId:id, imageType:'Stretch' }
  const old = await store.get(id)
  const stage = failPublicationAndRollback(store)
  data.metadata.m_Border.X = 2
  data.png = createCanvas(2, 2).toBuffer('image/png')
  await assert.rejects(store.refresh(id), error => {
    assert(error instanceof AggregateError)
    assert.equal(error.errors[0].code, 'ENOENT')
    assert.match(error.errors[1].message, /cannot restore border/)
    return true
  })
  const offline = new ImageAssetStore({ cacheDir:directory, fetch:() => { throw new Error('offline') } })
  const drawing = await offline.prepare([item])
  assert.equal((await offline.get(id)).etag, old.etag)
  assert.equal(drawing.images.get(key).width, 10)
  assert.deepEqual(drawing.warnings.map(w => w.code), ['metadata-failed'])
  assert.equal(drawing.imageMetadata.has(key), false)
  store.stage = stage
  await store.refresh(id)
  const fixed = await offline.prepare([item])
  assert.deepEqual(fixed.warnings, [])
  assert.equal(fixed.imageMetadata.get(key).border.left, 2)
  assert.notEqual((await offline.get(id)).etag, old.etag)
})

test('failure to mark a broken pair retains the lock and reports the original publish and rollback errors', async t => {
  const { store, data } = await setup(t)
  const id = 101001, path = store.cachePath(id)
  await store.get(id)
  failPublicationAndRollback(store, true)
  data.metadata.m_Border.X = 2
  await assert.rejects(store.refresh(id), error => {
    assert(error instanceof AggregateError, error.message)
    assert.equal(error.errors[0].code, 'ENOENT')
    assert.match(error.errors[1].message, /cannot restore border/)
    assert.equal(error.errors[2].dest, `${path}.unpaired`)
    return true
  })
  assert.equal(await readFile(`${path}.lock`,'utf8'),'')
})

test('continuous replacements are bounded; the next quiet preview recovers without another download', { timeout:5000 }, async t => {
  const { directory, store, data, requests } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = { kind:'image', imageId:id, imageType:'Stretch' }
  const reader = new ImageAssetStore({ cacheDir:directory, fetch:() => { throw new Error('offline') } })
  await store.get(id)
  const wait = reader.waitForPublication.bind(reader)
  let writes = 0
  reader.waitForPublication = async (...args) => {
    data.metadata.m_Border.X = ++writes
    await store.refresh(id)
    return wait(...args)
  }
  const drawing = await reader.prepare([item])
  assert.equal(writes, 3)
  assert.equal(drawing.images.get(key).width, 10)
  assert.equal(drawing.imageMetadata.has(key), false)
  assert.deepEqual(drawing.warnings.map(w => w.code), ['metadata-failed'])
  assert.match(drawing.warnings[0].error, /kept changing/)
  reader.waitForPublication = wait
  const fixed = await reader.prepare([item])
  assert.deepEqual(fixed.warnings, [])
  assert.equal(fixed.imageMetadata.get(key).border.left, 3)
  assert.equal(requests.length, 8)
})

test('a refresh queued behind a cold preview cannot mix its borders with the earlier PNG', {timeout:5000}, async t => {
  const { store, data } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = {kind:'image', imageId:id, imageType:'Stretch'}
  const next = { ...data.metadata, m_Rect:{width:12,height:9}, m_Border:{X:3,Y:0,Z:1,W:2} }
  const requests = []
  store.fetcher = async (url,{cache}) => {
    requests.push(cache)
    return String(url).endsWith('.png') ? new Response(data.png) : Response.json(cache==='no-cache' ? next : data.metadata)
  }
  const first = store.prepare([item])
  const update = store.refresh(id)
  const following = store.prepare([item])
  const [original, , fresh] = await Promise.all([first,update,following])
  assert.deepEqual(requests.sort(),['default','default','no-cache','no-cache'])
  for (const [result,width] of [[original,10],[fresh,12]]) {
    assert.deepEqual(result.warnings,[])
    assert.equal(result.images.get(key).width,width)
    assert.equal(result.imageMetadata.get(key).width,width)
  }
})

test('simultaneous preview reads follow a refresh as a pair and still see the old pair on failure', async t => {
  const { store, data, requests } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = { kind:'image', imageId:id, imageType:'Stretch' }
  await store.get(id)
  data.metadata = { ...data.metadata, m_Rect:{width:12,height:9}, m_Border:{X:3,Y:0,Z:1,W:2} }
  const [fresh, duplicate, preview, border] = await Promise.all([
    store.refresh(id), store.refresh(id), store.prepare([item]), store.metadata(id),
  ])
  assert.equal(requests.length,4, 'one original pair and one new pair')
  assert.equal(fresh.etag,duplicate.etag)
  assert.equal(border.meta.width,12)
  assert.equal(preview.images.get(key).width,12)
  assert.deepEqual(preview.imageMetadata.get(key),border.meta)
  assert.deepEqual(preview.warnings,[])
  const source = Promise.withResolvers(), started = Promise.withResolvers()
  store.fetcher = () => { started.resolve(); return source.promise }
  const failure = assert.rejects(store.refresh(id), /503/)
  await started.promise
  const drawing = store.prepare([item])
  source.resolve(new Response('offline',{status:503}))
  await failure
  const fallback = await drawing
  assert.deepEqual(fallback.warnings,[])
  assert.equal(fallback.images.get(key).width,12)
  assert.deepEqual(fallback.imageMetadata.get(key),border.meta)
})

test('another store cannot draw a newly validated border on an old PNG of the same size', {timeout:5000}, async t => {
  const { store, data, directory } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = {kind:'image', imageId:id, imageType:'Stretch'}
  const reader = new ImageAssetStore({cacheDir:directory, fetch:async () => { throw Error('offline') }})
  const previous = await store.get(id)
  data.png = createCanvas(2,2).toBuffer('image/png')
  data.metadata = { ...data.metadata, m_Border:{X:2,Y:1,Z:1,W:1} }
  // Pause the writer after restoration, before the new PNG can reach disk.
  // The intervening reader can see either version, but never a hybrid.
  const decode = store.decode.bind(store)
  for (const fail of [true,false]) {
    let drawing
    store.decode = async (...args) => {
      drawing = reader.prepare([item])
      // A new reader is independent of the writer. Await the actual file
      // read if one was started, never the whole preview (it may be queued).
      await Promise.all([reader.pending.get(id),reader.staticMetadata().pending.get(id)])
      if (fail) throw new Error('restored PNG decode failed')
      return decode(...args)
    }
    if (fail) await assert.rejects(store.refresh(id),/decode failed/)
    else await store.refresh(id)
    for (const preview of [await drawing, await reader.prepare([item])]) {
      assert.deepEqual(preview.warnings,[])
      const image = preview.images.get(key), border = preview.imageMetadata.get(key)
      const c = createCanvas(10,8)
      c.getContext('2d').drawImage(image,0,0)
      const old = pixel(c,2,5)[3] === 255
      assert.equal(border.border.left, old ? 0 : 2, 'the slice grid belongs to the rendered revision')
    }
    assert.equal((await reader.get(id)).etag === previous.etag, fail)
    assert.equal((await reader.metadata(id)).meta.border.left, fail ? 0 : 2)
  }
})

test('a legacy PNG never uses a slice grid for another logical size; refresh repairs the pair', async t => {
  const { store, data, requests } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = { kind:'image', imageId:id, imageType:'Stretch' }
  await store.get(id)
  await rm(join(store.metadataStore.directory,`${id}.json`))
  data.metadata = { ...data.metadata, m_Rect:{width:12,height:9}, m_Border:{X:3,Y:0,Z:1,W:2} }
  const stale = await store.prepare([item,item])
  assert.equal(requests.length,3, 'only request the missing metadata')
  assert.equal(stale.images.get(key).width,10)
  assert.equal(stale.imageMetadata.has(key),false)
  assert.deepEqual(stale.warnings.map(w=>w.code),['metadata-failed'])
  assert.match(stale.warnings[0].error,/10x8.*12x9/)
  await store.refresh(id)
  const fixed = await store.prepare([item])
  assert.deepEqual(fixed.warnings,[])
  assert.equal(fixed.images.get(key).width,12)
  assert.equal(fixed.imageMetadata.get(key).border.left,3)
})

test('metadata failures identify the border request both before and after a usable PNG is cached', async t => {
  const { directory, store, data } = await setup(t)
  const id = 101001, key = imageAssetKey(id), item = { kind:'image', imageId:id, imageType:'Stretch' }
  const failing = () => new ImageAssetStore({ cacheDir:directory, fetch:url =>
    String(url).endsWith('.png') ? new Response(data.png) : new Response('offline', { status:503 }) })
  for (const cached of [false,true]) {
    if (cached) {
      await store.get(id)
      await rm(join(store.metadataStore.directory, `${id}.json`))
    }
    const { images, warnings } = await failing().prepare([item,item])
    assert.equal(images.has(key), cached, 'only an already restored PNG can fall back to Basic')
    assert.deepEqual(warnings.map(w => [w.imageId,w.code]), [[id,'metadata-failed']])
    assert.match(warnings[0].error, /503/)
  }
  // Both source files can be valid in isolation but belong to different trims.
  const mixed = new ImageAssetStore({ cacheDir:join(directory,'different-trim'), fetch:url =>
    url.pathname.endsWith('.png') ? new Response(createCanvas(3,3).toBuffer('image/png')) : Response.json(data.metadata) })
  const result = await mixed.prepare([item])
  assert.equal(result.images.has(key), false)
  assert.deepEqual(result.warnings.map(w => w.code), ['metadata-failed'])
  assert.match(result.warnings[0].error, /PNG does not match its trim/)
  assert.equal(await mixed.legacyCached(id), null)
})

test('a missing or malformed built-in trim never replaces an intact pair or becomes a cached raw PNG', async t => {
  const { directory, data, store } = await setup(t)
  const id = 101001, key = imageAssetKey(id)
  const item = { kind:'image', imageId:id, imageType:'Stretch' }
  const image = await store.get(id), border = await store.metadata(id)
  const malformed = [
    () => new Response('missing', {status:404}),
    () => Response.json(null),
    () => Response.json({ ...data.metadata, m_RD:{} }),
    () => Response.json({ ...data.metadata, m_RD:{ ...data.metadata.m_RD, textureRectOffset:{ X:null, Y:1 } } }),
    () => Response.json({ ...data.metadata, m_RD:{ ...data.metadata.m_RD, textureRectOffset:{ X:9, Y:0 } } }),
    () => Response.json({ ...data.metadata, m_RD:{ ...data.metadata.m_RD, settingsRaw:{ packingRotation:'Rotate90' } } }),
    ...[null, [], 'bad', {X:false}, {Y:-1}, {Z:11}].map(m_Border => () => Response.json({ ...data.metadata,m_Border })),
  ]
  for (const [i, reply] of malformed.entries()) {
    const fetch = url => String(url).endsWith('.png') ? new Response(data.png) : reply()
    const cold = new ImageAssetStore({cacheDir:join(directory, `cold-${i}`), fetch})
    const result = await cold.prepare([item])
    assert.deepEqual(result.warnings.map(w => w.code), ['metadata-failed'])
    assert.equal(result.images.has(key), false)
    assert.equal(await cold.staticMetadata().legacyCached(id), null)
    assert.equal(await cold.legacyCached(id), null)
    store.fetcher = fetch
    await assert.rejects(store.refresh(id), /404|metadata|trim|rotation|border/i)
    assert.equal((await store.get(id)).etag, image.etag)
    assert.equal((await store.metadata(id)).etag, border.etag)
  }
  // An older version persisted a 404 as JSON null. Its restored PNG can
  // still be used while offline, but the inspector must not claim zero borders.
  await writeFile(join(store.staticMetadata().directory, `${id}.json`), 'null')
  store.fetcher = async () => new Response('missing', {status:404})
  const cached = await store.prepare([item])
  assert.equal(cached.images.get(key).width, 10)
  assert.equal(cached.imageMetadata.has(key), false)
  assert.deepEqual(cached.warnings.map(w => w.code), ['metadata-failed'])
  assert.match(cached.warnings[0].error, /404/)
  store.fetcher = async url => String(url).endsWith('.png') ? new Response(data.png) : Response.json(data.metadata)
  await store.refresh(id)
  assert.deepEqual((await store.prepare([item])).warnings, [])
})

test('Prefab PNGs must match the catalog on disk as well as on first download', async t => {
  const { directory, store, data, requests } = await setup(t)
  const prefab = store.forSource('Prefab')
  const id = 10003004
  const valid = createCanvas(128,128).toBuffer('image/png')
  data.png = valid
  assert.equal((await prefab.get(id)).image.width, 128)
  const path = join(prefab.directory, `${id}.png`)
  const stale = createCanvas(128,256).toBuffer('image/png')
  await writeFile(path, stale)
  const offline = new ImageAssetStore({ cacheDir:directory, fetch:() => { throw new Error('offline') } })
  const item = { kind:'image', imageId:id, imageSource:'Prefab' }
  const { warnings, images } = await offline.prepare([item, item])
  assert.deepEqual(warnings.map(w => w.code), ['load-failed'])
  assert.equal(images.size, 0)
  assert.deepEqual(await readFile(path), stale, 'leave recovery to a successful download')
  assert.equal((await prefab.get(id)).image.height, 128)
  assert.deepEqual(await readFile(path), valid)
  assert.equal(requests.length, 2)
  data.png = stale
  await assert.rejects(prefab.refresh(id), /catalog dimensions/)
  assert.deepEqual(await readFile(path), valid)
})

test('failure cooldown, invalid PNG and unsupported packing fail visibly without poisoning cache', async t => {
  const { directory, data } = await setup(t)
  let requests = 0
  const store = new ImageAssetStore({ cacheDir: directory, fetch: async () => { requests++; return new Response('missing', { status: 404 }) } })
  await assert.rejects(store.get(100101), /404/)
  const metadata = store.staticMetadata()
  assert.equal(metadata.pending.size, 0, 'a failed PNG must not leave a late border write after the caller resumes')
  assert.equal(requests, 2)
  const first = requests
  await assert.rejects(store.get(100101), /404/)
  assert.equal(requests, first)
  store.fetcher = async url => String(url).endsWith('.png') ? new Response('not a PNG') : Response.json(data.metadata)
  await assert.rejects(store.refresh(100101), /Invalid sprite PNG/)
  const image = await loadImage(data.png)
  assert.throws(() => restoreSprite(image, { ...data.metadata, m_RD: { ...data.metadata.m_RD, settingsRaw: { packingRotation: 'Rotate90' } } }, createCanvas), /packing rotation/)
  assert.throws(() => restoreSprite(image, { ...data.metadata, m_Rect: { width: 100000, height: 8 } }, createCanvas), /dimensions/)
})

test('a failed PNG takes precedence even if the border fails first, and refresh can repair both', {timeout:5000}, async t => {
  const { store, fetcher } = await setup(t)
  const id = 101001, item = {kind:'image',imageId:id}
  store.fetcher = async url => {
    if (url.pathname.endsWith('.json')) return new Response('no border', {status:503})
    // Force the PNG response to follow the failed metadata request.
    await store.staticMetadata().get(id).catch(() => {})
    return new Response('no image', {status:404})
  }
  const failed = await store.prepare([item])
  assert.deepEqual(failed.warnings.map(w => w.code), ['load-failed'])
  assert.match(failed.warnings[0].error, /404/)
  store.fetcher = fetcher
  await store.refresh(id)
  const fixed = await store.prepare([item])
  assert.deepEqual(fixed.warnings, [])
  assert.equal(fixed.images.get(imageAssetKey(id)).width, 10)
  assert.equal(fixed.imageMetadata.get(imageAssetKey(id)).width, 10)
})

test('a PNG in cooldown cannot finish a preview ahead of a separately requested border', {timeout:5000}, async t => {
  const { store, fetcher } = await setup(t)
  const id = 101001, metadata = store.staticMetadata()
  store.fetcher = async url => url.pathname.endsWith('.png') ? new Response('missing',{status:404}) : fetcher(url)
  await assert.rejects(store.get(id), /404/)
  await rm(metadata.cachePath(id))
  // Only the PNG request is cooling down. No sprite writer will be started
  // this time, so the preview itself must wait for the border publication.
  const requests = []
  store.fetcher = async url => {
    requests.push(url.pathname)
    if (url.pathname.endsWith('.png')) throw new Error('unexpected PNG retry during cooldown')
    await assert.rejects(store.get(id), /404/)
    return fetcher(url)
  }
  const failed = await store.prepare([{kind:'image', imageId:id}])
  const pending = metadata.pending.has(id)
  await metadata.get(id)
  assert.equal(pending,false)
  assert.equal(requests.length,1)
  assert.match(requests[0], /border\/101001\.json$/)
  assert.deepEqual(failed.warnings.map(w=>w.code),['load-failed'])
  assert.match(failed.warnings[0].error,/404/)
  assert.equal(failed.images.size,0)
})

test('revised 7.3 sprites reject stale sizes and borders, retain legacy files and work offline', async t => {
  const { directory, store, data, requests } = await setup(t)
  await store.get(101001) // create both cache directories
  requests.length = 0
  const cached = (id, ext) => join(ext === 'png' ? store.directory : store.metadataStore.directory, `${id}.${ext}`)
  const small = createCanvas(40,40).toBuffer('image/png')
  const legacy = createCanvas(84,84).toBuffer('image/png')
  const meta = { ...data.metadata, m_Rect:{width:40,height:40}, m_Border:{X:12,Y:28,Z:28,W:12} }
  const wrong = JSON.stringify({ ...meta, m_Rect:{width:84,height:84}, m_Border:{X:27,Y:57,Z:57,W:27} })
  const id = 107282
  await writeFile(cached(id,'png'), legacy)
  await writeFile(cached(id,'json'), wrong)
  data.png = small
  data.metadata = meta
  const [current, info] = await Promise.all([store.get(id), store.metadata(id)])
  assert.deepEqual([current.image.width,current.image.height], [40,40])
  assert.deepEqual(info.meta.border,{left:12,bottom:28,right:28,top:12})
  assert.equal(requests.length,2)
  assert.deepEqual(await readFile(cached(id,'png')),legacy)
  assert.equal(await readFile(cached(id,'json'),'utf8'),wrong)
  assert.equal(imageAssetUrl(id),'/qxqy-assets/sprite-v1/107282.png?catalog=73')
  assert.equal(imageMetadataUrl(id,9),'/qxqy-assets/sprite-v1/107282.json?catalog=73&refresh=9')
  assert.equal(imageAssetUrl(107283),'/qxqy-assets/sprite-v1/107283.png')
  // Valid in isolation and the right canvas size, but the wrong slice grid.
  data.metadata = { ...meta, m_Border:{X:13,Y:27,Z:27,W:13} }
  await assert.rejects(store.refresh(id), /7.3 catalog/)
  const offline = new ImageAssetStore({cacheDir:directory,fetch:() => { throw new Error('offline') }})
  assert.equal((await offline.get(id)).etag,current.etag)
  assert.deepEqual((await offline.metadata(id)).meta,info.meta)
  // Unversioned but already matching 7.3: no forced re-download.
  for (const [other,width,height,X,Y,Z,W] of [[107246,128,112,64,56,64,56],[107334,248,132,124,0,124,0]]) {
    await writeFile(cached(other,'png'),createCanvas(width,height).toBuffer('image/png'))
    await writeFile(cached(other,'json'),JSON.stringify({...meta,m_Rect:{width,height},m_Border:{X,Y,Z,W}}))
    assert.equal((await offline.get(other)).image.width,width)
    assert.equal((await offline.metadata(other)).meta.height,height)
  }
})

test('a same-size sprite revision checks its original border before using legacy PNG bytes', async t => {
  const { directory, store, data, requests } = await setup(t)
  const id = 107201
  await store.get(101001)
  requests.length = 0
  const png = join(store.directory, `${id}.png`), json = join(store.metadataStore.directory, `${id}.json`)
  const blank = createCanvas(44,56).toBuffer('image/png')
  data.metadata = {...data.metadata, m_Rect:{width:44,height:56}, m_Border:{X:29,Y:19,Z:15,W:37}}
  const old = JSON.stringify({...data.metadata,m_Border:{X:28,Y:16,Z:14,W:38}})
  await writeFile(png,blank)
  await writeFile(json,old)
  // Even when the fresh metadata was requested first, do not combine it with the old PNG.
  assert.equal((await store.metadata(id)).meta.border.left,29)
  const next = await store.get(id)
  assert.deepEqual(pixel(await decoded(next.data),2,54),[128,200,64,255])
  assert.equal(requests.length,2)
  assert.equal(await readFile(json,'utf8'),old)
  assert.deepEqual(await readFile(png),blank)
  const offline = new ImageAssetStore({cacheDir:directory,fetch:() => { throw new Error('offline') }})
  assert.equal((await offline.get(id)).etag,next.etag)
  await rm(join(store.directory,`${id}.v73.png`))
  await writeFile(png,next.data)
  await writeFile(json,JSON.stringify(data.metadata))
  assert.equal((await offline.get(id)).etag,next.etag)
  assert.equal(imageMetadataUrl(id),'/qxqy-assets/sprite-v1/107201.json?catalog=73')
})

test('a versioned publication supersedes an in-flight legacy preview without replacing either legacy file', async t => {
  const { directory, store, data, requests } = await setup(t)
  const id = 107201, key = imageAssetKey(id)
  await store.get(101001)
  requests.length = 0
  data.metadata = { ...data.metadata, m_Rect:{width:44,height:56}, m_Border:{X:29,Y:19,Z:15,W:37} }
  const png = join(store.directory, `${id}.png`), json = join(store.staticMetadata().directory, `${id}.json`)
  const blank = createCanvas(44,56).toBuffer('image/png'), border = JSON.stringify(data.metadata)
  await writeFile(png,blank)
  await writeFile(json,border)
  const reader = new ImageAssetStore({ cacheDir:directory, fetch:() => { throw new Error('offline') } })
  const wait = reader.waitForPublication.bind(reader)
  reader.waitForPublication = async (...args) => {
    reader.waitForPublication = wait
    await store.refresh(id)
    return wait(...args)
  }
  const drawing = await reader.prepare([{ kind:'image', imageId:id, imageType:'Stretch' }])
  assert.deepEqual(drawing.warnings,[])
  assert.equal(drawing.imageMetadata.get(key).border.left,29)
  const canvas = createCanvas(44,56)
  canvas.getContext('2d').drawImage(drawing.images.get(key),0,0)
  assert.deepEqual(pixel(canvas,2,54),[128,200,64,255])
  assert.deepEqual(await readFile(png),blank)
  assert.equal(await readFile(json,'utf8'),border)
  assert.equal(requests.length,2)
})

test('plain sprites migrate old canvases without losing transparent padding or invalidating unrelated HTTP entries', async t => {
  const { directory, store, data, requests } = await setup(t)
  await store.get(101001)
  const offline = new ImageAssetStore({cacheDir:directory, fetch:() => { throw new Error('offline') }})
  for (const [id, oldW, oldH, w, h] of [
    [100113,48,48,32,32], [100169,48,60,64,64], [100213,128,128,64,64],
    [102018,36,32,32,32], [102026,96,96,64,64], [109075,170,182,200,180],
    [100182,158,158,64,64], [101052,32,32,64,64], [103029,64,64,128,128],
    [105004,92,80,180,168], [107010,1024,608,1712,1016], [109072,150,176,200,180],
  ]) {
    const oldImage = createCanvas(oldW,oldH).toBuffer('image/png')
    const oldMeta = JSON.stringify({ ...data.metadata, m_Rect:{ width:oldW,height:oldH } })
    const png = join(store.directory, `${id}.png`), json = join(store.metadataStore.directory, `${id}.json`)
    await writeFile(png,oldImage)
    await writeFile(json,oldMeta)
    data.metadata.m_Rect = { width:w, height:h }
    requests.length = 0
    const next = await store.get(id)
    assert.equal(requests.length,2)
    const canvas = await decoded(next.data)
    assert.deepEqual([canvas.width,canvas.height],[w,h])
    assert.deepEqual(pixel(canvas,2,h-2),[128,200,64,255])
    assert.equal(pixel(canvas,1,h-2)[3],0)
    assert.deepEqual(await readFile(png),oldImage)
    assert.equal(await readFile(json,'utf8'),oldMeta)
    assert.equal((await offline.get(id)).etag,next.etag)
    assert.equal((await offline.metadata(id)).meta.width,w)
    assert.equal(imageAssetUrl(id),`/qxqy-assets/sprite-v1/${id}.png?catalog=73`)
    assert.equal(imageMetadataUrl(id),`/qxqy-assets/sprite-v1/${id}.json?catalog=73`)
  }
  assert.equal(imageAssetUrl(100170),'/qxqy-assets/sprite-v1/100170.png')
  assert.equal(imageAssetUrl(100169,0,'Prefab'),'/qxqy-assets/prefab-v1/100169.png')
})

test('Host paint/editor PNG preserve trim, multiply RGB/alpha and clip fill', async t => {
  const { store } = await setup(t)
  const images = new Map([[imageAssetKey(101001), (await store.get(101001)).image]])
  const base = { id: 1, kind: 'image', primitive: 'sprite', imageId: 101001, imageColor: 0xffff80ff,
    left: 10, bottom: 10, width: 100, height: 80, sourceWidth: 100, sourceHeight: 80 }
  const a = await decoded(renderPaintPng([base], 120, 100, { images }).data)
  assert.deepEqual(pixel(a, 35, 65), [128, 100, 64, 255])
  const empty = await decoded(renderPaintPng([], 120, 100).data)
  assert.deepEqual(pixel(a, 15, 15), pixel(empty, 15, 15))
  const alpha = await decoded(renderPaintPng([{ ...base, imageColor: 0x80ff80ff }], 120, 100, { images }).data)
  const bg = pixel(empty, 35, 65)
  const expected = [128, 100, 64].map((v, i) => Math.round(v * 128 / 255 + bg[i] * 127 / 255))
  pixel(alpha, 35, 65).slice(0, 3).forEach((v, i) => assert.ok(Math.abs(v - expected[i]) <= 1))
  const clipped = { ...base, enableFill: true, fillType: 'Vertical', fillVerticalType: 'Top', fillAmount: 0.5 }
  const b = await decoded(renderPaintPng([clipped], 120, 100, { images }).data)
  assert.deepEqual(pixel(b, 35, 65), bg)
  const editor = await decoded(renderEditorPng({ canvas: { width: 120, height: 100 }, boxes: [base] }, { images }).data)
  assert.deepEqual(pixel(editor, 35, 65), [128, 100, 64, 255])
  const radial = { ...clipped, fillType: 'Radial360', fillRadialType: 'Bottom', fillAmount: .25 }
  const visible = await decoded(renderPaintPng([radial], 120, 100, { images }).data)
  assert.deepEqual(pixel(visible, 35, 65), [128, 100, 64, 255], 'the bottom-left sector uses the original tint and trim')
  const hidden = await decoded(renderPaintPng([{ ...radial, fillRadialType: 'Top' }], 120, 100, { images }).data)
  assert.deepEqual(pixel(hidden, 35, 65), bg, 'changing only the origin clips the sprite')
})

test('Pixi sprite uses shared texture, tint, fill and parent transform without destroying shared source', t => {
  const renderer = Object.create(PixiPlayRenderer.prototype)
  const texture = new Texture({ source: new CanvasSource({ resource: createCanvas(10, 8) }) })
  renderer.imageTextures = new Map([[imageAssetKey(101001), { texture }]])
  renderer.scratch = new Matrix()
  renderer.canvasHeight = 100
  const root = new Container(), second = new Container()
  t.after(() => { renderer.clearVisual(root); renderer.clearVisual(second); root.destroy(); second.destroy(); texture.destroy(true) })
  const item = { id: 1, kind: 'image', primitive: 'sprite', imageId: 101001, imageColor: 0x80ff80ff,
    sourceWidth: 100, sourceHeight: 80, matrix: { a: 0, b: 1, c: -1, d: 0, tx: 25, ty: 30 } }
  renderer.updateNode(root, item, { nested: true })
  renderer.updateNode(second, { ...item, id: 2 })
  const sprite = root.__visual.children[0]
  assert.ok(sprite instanceof Sprite)
  assert.equal(sprite.width, 100); assert.equal(sprite.height, 80)
  assert.equal(sprite.tint, 0xff80ff); assert.equal(sprite.alpha, 128 / 255)
  assert.equal(sprite.texture, second.__visual.children[0].texture)
  assert.equal(root.y, -30)
  renderer.updateNode(root, { ...item, fillType: 'Horizontal', fillAmount: 0.5 })
  assert.equal(texture.destroyed, false)
  assert.equal(root.__visual.children.at(-1).mask.width, 50)
  renderer.clearVisual(root)
  assert.equal(texture.destroyed, false)
})

test('controller screenshots share newly allowlisted static images without substituting them for other Lua sources', async t => {
  const { store, requests } = await setup(t)
  const controller = new SimulatorController('', { imageAssets: store, clockMode: 'manual' })
  t.after(() => controller.dispose())
  controller.patch({ op: 'set', id: 'n9', key: 'imageId', value: 101019 })
  controller.studio.patch({ op: 'addScript', path: 'image-source.lua', controlId: 'n9', controlAsset: 'server-control-template', source: `
function OnStart()
  script.object:SetImage(Enum.ImageSource.Item, 101019)
  assert(script.object.imageType == nil)
  assert(not pcall(function() script.object.imageType = Enum.ImageType.Stretch end))
  script:EnableUpdate(true)
end
function OnUpdate()
  script.object:SetImage(Enum.ImageSource.StaticReference, 101019)
end` })
  const editor = await controller.uiScreenshot()
  assert.deepEqual(editor.assetWarnings, [])
  for (const scale of [0, -1, 2.01, '1.6', NaN, Infinity]) {
    await assert.rejects(controller.uiScreenshot({ scale }), /scale/)
  }
  assert.deepEqual(requests.map(url => new URL(url).pathname).sort(), ['/images/border/101019.json', '/images/sprite/101019.png'])
  const initial = await controller.play('start', { view: true, controlNames: ['图片'] })
  assert.ok(!initial.mountError, initial.mountError)
  const image = initial.scene.nodes.find(node => node.kind === 'image')
  assert.deepEqual([image.imageSource, image.imageId, image.primitive], ['Item', 101019, 'missing'])
  assert.deepEqual(initial.controls.map(c => [c.imageIssue, c.luaImageType]), [['unsupported-source', null]])
  const missing = await controller.playScreenshot()
  assert.deepEqual(missing.assetWarnings.map(w => [w.imageSource,w.imageId,w.code]), [['Item',101019,'unsupported-source']])
  await assert.rejects(controller.playScreenshot({ scale: 3 }), /scale/)
  const scaled = await controller.playScreenshot({ scale: 1.6 })
  assert.deepEqual(scaled.assetWarnings, missing.assetWarnings)
  assert.equal(scaled.frame, missing.frame)
  assert.deepEqual([scaled.width, scaled.height], [missing.width, missing.height])
  assert.deepEqual([scaled.data.readUInt32BE(16), scaled.data.readUInt32BE(20)], [2560, 1440])
  assert.equal(requests.length, 2, 'an unsupported source does not fetch the static image even when the ID matches')
  const { scene } = await controller.play('step', { dt: 1 / 30, view: true, sceneRev: initial.scene.revision })
  assert.equal(scene.reset, false)
  assert.deepEqual(scene.changed.map(node => [node.id, node.imageSource, node.imageId, node.primitive]), [[image.id, 'StaticReference', 101019, 'sprite']])
  const play = await controller.playScreenshot()
  assert.deepEqual(play.assetWarnings, [])
  assert.notDeepEqual(play.data, missing.data)
  assert.equal(requests.length, 2)
})

test('IMGGEOM Lua image types round-trip independently of borders, including after SetImage', async t => {
  const ids = [106030, 101019, 100001]
  const archive = createStudio().archiveData()
  const parent = archive.assets.server.root.children[0]
  parent.children = ids.flatMap((id, row) => ['Initial', 'Switched'].map((prefix, col) => {
    const node = createNode('image', { name: `${prefix}${id}`, imageSource: 'StaticReference', imageId: col ? 100002 : id,
      imageType: 'Basic', imageColor: 0xffffffff })
    for (const platform of Object.keys(node.transformByPlatform)) {
      node.transformByPlatform[platform] = createRectTransform({ size: [100, 42], offset: [(col - .5) * 160, (row - 1) * 70] })
    }
    return node
  }))
  archive.assets.scripts = [{ id: 'image-type', path: 'image-type.lua', controlId: parent.id, controlAsset: 'server-control-template', source: `
local ids = {106030, 101019, 100001}
local basic, stretch = Enum.ImageType.Basic, Enum.ImageType.Stretch
local host = script.object
local switched = false
function OnStart()
  for _, id in ipairs(ids) do
    local image = host:GetChild("Initial" .. id)
    assert(image.imageType == basic, "initial " .. id)
    image.imageType = basic
    assert(image.imageType == basic, "Basic round-trip " .. id)
    assert(host:GetChild("Switched" .. id).imageType == basic, "initial circle")
  end
  script:EnableUpdate(true)
end
function OnUpdate()
  for _, id in ipairs(ids) do
    local image = host:GetChild("Switched" .. id)
    if not switched then
      image:SetImage(Enum.ImageSource.StaticReference, id)
      assert(image.imageId == id and image.imageSource == Enum.ImageSource.StaticReference)
      assert(image.imageType == basic, "Basic after SetImage " .. id)
    else
      local initial = host:GetChild("Initial" .. id)
      initial.imageType = stretch
      image.imageType = stretch
      assert(initial.imageType == stretch and image.imageType == stretch, "Stretch round-trip " .. id)
      script:EnableUpdate(false)
    end
  end
  switched = true
end` }]
  const studio = createStudio(archive)
  t.after(() => studio.playStop())
  const start = studio.playStart()
  assert.equal(start.mountError, null)
  const basic = studio.playStep(1 / 60, { view: true })
  const update = studio.playStep(1 / 60, { view: true, sceneRev: basic.scene.revision })
  assert.deepEqual(update.logs.filter(log => log.level === 'lua-error'), [])
  assert.equal(update.scene.reset, false)
  assert.equal(update.scene.changed.length, 6)
  const stretch = studio.playGet({ view: true })
  const basicPaint = flattenScenePaint(basic.scene)
  assert.equal(basicPaint.length, 6)

  // A synthetic two-color sprite with and without an m_Border. The left band
  // occupies 20px when scaled as one image and about 1.33 UI units when sliced.
  const sprite = createCanvas(10, 8), ctx = sprite.getContext('2d')
  ctx.fillStyle = '#00ff00'; ctx.fillRect(0, 0, 10, 8)
  ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 2, 8)
  const assets = {
    images: new Map(ids.slice(0, 2).map(id => [imageAssetKey(id), sprite])),
    imageMetadata: new Map([[imageAssetKey(106030), { width: 10, height: 8, border: { left: 2, right: 2, top: 0, bottom: 0 } }],
      [imageAssetKey(101019), { width: 10, height: 8, border: { left: 0, right: 0, top: 0, bottom: 0 } }]]),
  }
  const capture = snapshot => decoded(renderScenePng(snapshot.scene, snapshot.canvasWidth, snapshot.canvasHeight, assets).data)
  const [before, after] = await Promise.all([capture(basic), capture(stretch)])
  for (const item of basicPaint) {
    assert.equal(item.imageType, 'Basic')
    assert.equal(update.scene.changed.find(node => node.id === item.id)?.imageType, 'Stretch')
    const x = item.matrix.tx - 50, y = basic.canvasHeight - item.matrix.ty - 21
    if (item.imageId === 106030) {
      assert.deepEqual(pixel(before, x + 10, y + 20), [255, 0, 0, 255])
      assert.deepEqual(pixel(after, x + 10, y + 20), [0, 255, 0, 255])
    } else {
      const interior = canvas => canvas.getContext('2d').getImageData(x, y, 100, 42).data
      assert.deepEqual(pixel(before, x + 50, y + 20), item.imageId === 100001 ? [255, 255, 255, 255] : [0, 255, 0, 255])
      assert.deepEqual(interior(before), interior(after), `${item.name} accepts Stretch without changing its appearance`)
    }
  }
})

test('GRID73 and JOINT73G: dynamic image type is writable and swaps keep Stretch and fill state', t => {
  const archive = createStudio().archiveData()
  archive.assets.client.root.children = [createNode('image', { guid: 1073742100, imageId: 100001,
    children: [createNode('image', { name: 'Child', imageId: 100001 })] })]
  const studio = createStudio(archive)
  t.after(() => studio.playStop())
  studio.patch({ op: 'addScript', path: 'primitive-template.lua', controlId: archive.assets.server.root.children[0].id,
    controlAsset: 'server-control-template', source: `
function OnStart()
  local root = assert(game.InstantiateClientUIControl(1073742100, script.object))
  for _, image in ipairs({root, assert(root:GetChild("Child"))}) do
    image.imageType = Enum.ImageType.Stretch
    image:SetFillHorizontal(Enum.ImageFillHorizontalType.Left,0.25)
    for _,id in ipairs({100002,106030,101019,100001,100003,100004,100005,100006}) do
      image:SetImage(Enum.ImageSource.StaticReference,id)
      assert(image.imageType == Enum.ImageType.Stretch)
      assert(image.fillType == Enum.ImageFillType.Horizontal and image.fillAmount == 0.25)
      image.imageType = Enum.ImageType.Basic
      assert(image.imageType == Enum.ImageType.Basic)
      image.imageType = Enum.ImageType.Stretch
    end
    for _,id in ipairs({20003723,20001566,10003001,30008017}) do
      image:SetImage(Enum.ImageSource.Prefab,id)
      assert(image.imageType == Enum.ImageType.Stretch and image.imageId == id)
      image.imageType = Enum.ImageType.Basic
      image:SetImage(Enum.ImageSource.StaticReference,111145)
      assert(image.imageType == Enum.ImageType.Basic)
      image.imageType = Enum.ImageType.Stretch
    end
  end
end` })
  assert.equal(studio.playStart().mountError, null)
})

test('cancelled screenshots do not cancel a shared asset download', async t => {
  const { store, data } = await setup(t)
  let release
  const gate = new Promise(resolve => { release = resolve })
  store.fetcher = async url => {
    await gate
    return String(url).endsWith('.png') ? new Response(data.png) : Response.json(data.metadata)
  }
  const abort = new AbortController()
  const screenshot = store.prepare([{ kind: 'image', imageId: 101001 }], abort.signal)
  const shared = store.get(101001)
  abort.abort(new Error('caller cancelled'))
  await assert.rejects(screenshot, /caller cancelled/)
  release()
  assert.equal((await shared).image.width, 10)
})
