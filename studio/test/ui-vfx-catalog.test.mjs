import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tone } from './fixtures/tone.js'
import { ctVideo } from './fixtures/ct-video.js'
import { createCanvas } from '@napi-rs/canvas'
import { parseVfxCatalog, serveUIVfxAsset, UIVfxAssetStore } from '../host/ui-vfx-assets.js'
import { UI_VFX_CATALOG, installVfxRows, recordVfxDuration, uiVfxAsset, uiVfxDuration, uiVfxMedia, uiVfxTime, uiVfxUrl } from '../assets/ui-vfx-catalog.js'

function catalog({ id = 99000001, scope = 'ui', loop = false, audio = ['/audio/99000001.mp3'], hasAudio = true } = {}) {
  return {
    data: [{
      id: String(id), nameI18nKey: `uiEffect.title.${id}`, category: 1, scope,
      path: `/video/${id}.webm`, giVersion: '6.5', isLoop: loop, width: 8, height: 6,
      hasAudio, audioPath: audio, icon: `/icon/${id}.png`,
    }],
  }
}

test('parseVfxCatalog normalizes fixed paths, dimensions and scope without fetching media', () => {
  const rows = parseVfxCatalog({ data: [
    ...catalog().data,
    ...catalog({ id: 99000002, scope: 'screen', loop: true, audio: [], hasAudio: false }).data,
  ] })
  assert.deepEqual(rows[0], { id: 99000001, scope: 'ui', width: 8, height: 6, loop: false,
    video: 'video/99000001.webm', icon: 'icon/99000001.png', audio: ['audio/99000001.mp3'], duration: null })
  assert.equal(rows[1].id, 99000002)
  assert.equal(rows[1].scope, 'screen')
  assert.deepEqual(rows[1].audio, [])

  const reject = (change, message) => {
    const json = catalog()
    change(json.data[0])
    assert.throws(() => parseVfxCatalog(json), message)
  }
  assert.throws(() => parseVfxCatalog({ data: [] }), /Invalid UI effect catalog/)
  assert.throws(() => parseVfxCatalog({}), /Invalid UI effect catalog/)
  reject(item => { item.scope = 'world' }, /scope/)
  reject(item => { item.path = '/video/1.webm' }, /video path/)
  reject(item => { item.path = 'video/99000001.mp4' }, /video path/)
  reject(item => { item.icon = '/video/99000001.png' }, /icon path/)
  reject(item => { item.width = 0 }, /dimensions/)
  reject(item => { item.height = 1.5 }, /dimensions/)
  reject(item => { item.width = 8193 }, /dimensions/)
  reject(item => { item.isLoop = 'true' }, /loop flag/)
  reject(item => { item.audioPath = ['/audio/123.mp3'] }, /audio path/)
  reject(item => { item.audioPath = ['/sound/99000001.mp3'] }, /audio path/)
  reject(item => { item.audioPath = ['/audio/99000001.mp3', '/audio/99000001.mp3'] }, /Duplicate/)
  reject(item => { item.hasAudio = false }, /Inconsistent/)
  reject(item => { item.id = '099000001' }, /ID/)
})

test('installVfxRows appends dynamic rows, keeps pinned rows first and updates every lookup', () => {
  const rows = parseVfxCatalog(catalog())
  assert.ok(installVfxRows(rows) >= 1)
  const asset = uiVfxAsset(99000001)
  assert.equal(asset.video, 'video/99000001.webm')
  assert.equal(asset.dynamic, true)
  assert.equal(uiVfxAsset(99000001, 'fullscreen'), null)
  assert.ok(UI_VFX_CATALOG.some(row => row.id === 99000001))
  assert.equal(uiVfxMedia('video/99000001.webm').dynamic, true)
  assert.equal(uiVfxMedia('video/99000001.webm').sha256, null)
  assert.equal(uiVfxUrl('video/99000001.webm'), '/qxqy-vfx/ct-v1/video/99000001.webm')
  assert.equal(uiVfxUrl('icon/99000001.png'), '/qxqy-vfx/ct-v1/icon/99000001.png')

  const pinned = uiVfxAsset(10001001)
  const pinnedMedia = uiVfxMedia('video/10001001.webm')
  const pinnedRow = parseVfxCatalog(catalog({ id: 10001001, scope: 'screen', audio: [], hasAudio: false }))[0]
  assert.equal(installVfxRows([pinnedRow]), 0)
  assert.equal(uiVfxAsset(10001001, 'fullscreen'), null)
  assert.equal(uiVfxAsset(10001001).width, pinned.width)
  assert.equal(UI_VFX_CATALOG.filter(row => row.id === 10001001).length, 1)
  assert.equal(uiVfxMedia('video/10001001.webm').sha256, pinnedMedia.sha256)
  assert.equal(installVfxRows(rows), 0, 'reinstalling the same rows is a no-op')

  assert.throws(() => installVfxRows([{ ...rows[0], id: 99000009, video: 'video/99000009.mp4' }]), /video path/)
  assert.equal(uiVfxAsset(99000009), null, 'a rejected batch must not partially install')
})

test('dynamic duration is measured once and drives one-shot release and loop projection', () => {
  installVfxRows(parseVfxCatalog(catalog()))
  const once = uiVfxAsset(99000001)
  assert.equal(uiVfxDuration(once), null)
  assert.equal(uiVfxTime(once, 4), 4, 'unknown length keeps playing')
  assert.equal(recordVfxDuration(99000001, 1.3), 1.3)
  assert.equal(uiVfxDuration(once), 1.3)
  assert.equal(uiVfxTime(once, 1.3), null)
  assert.equal(uiVfxTime(once, 4), null)
  assert.equal(recordVfxDuration(99000001, 0), null)
  assert.equal(recordVfxDuration(99000001, Number.POSITIVE_INFINITY), null)
  assert.equal(uiVfxDuration(once), 1.3)

  assert.ok(installVfxRows(parseVfxCatalog(catalog({ id: 99000004, loop: true, audio: [], hasAudio: false }))) >= 1)
  const loop = uiVfxAsset(99000004)
  assert.equal(uiVfxTime(loop, 4), 4)
  assert.equal(recordVfxDuration(99000004, 2), 2)
  assert.equal(uiVfxTime(loop, 2), 1)
  assert.equal(uiVfxTime(loop, 3.5), 1.5)

  assert.equal(recordVfxDuration(10001001, 3), null, 'pinned timing is never overwritten')
  assert.equal(uiVfxTime(uiVfxAsset(10001001), 10), 5)
})

test('dynamic media is validated on demand, reused offline and never fetched by catalog inspection', async t => {
  installVfxRows(parseVfxCatalog(catalog({ audio: ['/audio/99000001.mp3'], hasAudio: true })))
  assert.ok(uiVfxAsset(99000001))
  const directory = await mkdtemp(join(tmpdir(), 'qxqy-vfx-dynamic-'))
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const bodies = new Map([
    ['/uivfx/video/99000001.webm', ctVideo],
    ['/uivfx/icon/99000001.png', createCanvas(8, 8).toBuffer('image/png')],
    ['/uivfx/audio/99000001.mp3', tone],
  ])
  let requests = 0
  const fetcher = async url => {
    requests++
    const body = bodies.get(new URL(url).pathname)
    return body ? new Response(body) : new Response('missing', { status: 404 })
  }
  const cacheDir = join(directory, 'cache')
  const store = new UIVfxAssetStore({ cacheDir, fetch: fetcher })
  await assert.rejects(store.get('video/99000001.png'), { status: 404 })
  assert.equal(requests, 0, 'constructing the store does not download media')
  assert.deepEqual((await store.get('video/99000001.webm')).data, bodies.get('/uivfx/video/99000001.webm'))
  assert.deepEqual((await store.get('icon/99000001.png')).data, bodies.get('/uivfx/icon/99000001.png'))
  assert.deepEqual((await store.get('audio/99000001.mp3')).data, bodies.get('/uivfx/audio/99000001.mp3'))
  assert.equal(requests, 3)
  assert.ok((await stat(join(store.stores.video.directory, '99000001.webm.json'))).isFile(), 'verified hash is persisted')

  const offline = new UIVfxAssetStore({ cacheDir, fetch: () => { throw new Error('offline') } })
  assert.deepEqual((await offline.get('video/99000001.webm')).data, bodies.get('/uivfx/video/99000001.webm'))
  assert.deepEqual((await offline.get('audio/99000001.mp3')).data, bodies.get('/uivfx/audio/99000001.mp3'))

  const response = { destroyed: false, headersSent: false,
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(data) { this.data = data } }
  assert.equal(await serveUIVfxAsset({ url: '/qxqy-vfx/ct-v1/video/99000001.webm', method: 'GET', headers: {} }, response, offline), true)
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'video/webm')
  assert.deepEqual(response.data, bodies.get('/uivfx/video/99000001.webm'))

  // A structurally valid replacement still conflicts with the persisted hash.
  const replacement = Buffer.from(ctVideo)
  replacement[replacement.length - 1] ^= 1
  await writeFile(join(store.stores.video.directory, '99000001.webm'), replacement)
  const refreshed = new UIVfxAssetStore({ cacheDir, fetch: async () => new Response(ctVideo) })
  assert.deepEqual((await refreshed.get('video/99000001.webm')).data, ctVideo)

  assert.ok(installVfxRows(parseVfxCatalog(catalog({ id: 99000003, audio: [], hasAudio: false }))) >= 1)
  const invalid = new UIVfxAssetStore({ cacheDir: join(directory, 'invalid'), fetch: async () => new Response('<html>no</html>') })
  await assert.rejects(invalid.get('video/99000003.webm'), /signature/)
  await assert.rejects(invalid.get('video/99000003.webm', { retry: true }), /signature/)

  const pinned = new UIVfxAssetStore({ cacheDir: join(directory, 'pinned'), fetch: async () => new Response(ctVideo) })
  await assert.rejects(pinned.get('video/10001001.webm'), /integrity/, 'built-in size and SHA checks stay strict')
})
