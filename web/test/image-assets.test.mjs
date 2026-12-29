import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { createWebServer } from '../server.js'
import { ImageAssetStore } from '../../studio/host/image-assets.js'
import { AssetCatalogs } from '../../studio/host/asset-catalogs.js'
import { imageAssetUrl } from '../../studio/assets/catalog.js'
import { createStudio } from '../../studio/index.js'
import { startTestBrowser } from './browser-helper.mjs'
import { browserFixture } from './browser-fixture.mjs'

const { createCanvas } = createRequire(new URL('../../studio/package.json', import.meta.url))('@napi-rs/canvas')

async function setup(t, { imageId = 101001, visible = true, catalogFetch, fixture, script } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'qxqy-image-web-'))
  const canvas = createCanvas(2, 2), ctx = canvas.getContext('2d')
  ctx.fillStyle = '#80c840'; ctx.fillRect(0, 0, 2, 2)
  let png = canvas.toBuffer('image/png')
  const metadata = { m_Rect: { width: 10, height: 8 }, m_RD: {
    textureRectOffset: { X: 2, Y: 1 }, textureRect: { width: 2, height: 2 }, settingsRaw: { packingRotation: 'None' },
  } }
  const requests = []
  const store = new ImageAssetStore({ cacheDir: join(directory, 'cache'), fetch: async url => {
    requests.push(String(url))
    if (fixture) return fixture(new URL(url).pathname)
    if (String(url).includes('101002')) await new Promise(resolve => setTimeout(resolve, 200))
    return String(url).endsWith('.png') ? new Response(png) : Response.json(metadata)
  } })
  const studio = createStudio()
  if (script) studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'images.lua', source: script })
  studio.patch({ op: 'set', id: 'n9', key: 'imageId', value: imageId })
  if (!visible) studio.patch({ op: 'set', id: 'n9', key: 'visible', value:false })
  studio.patch({ op: 'set', id: 'n9', key: 'imageColor', value: 0xffff80ff })
  studio.patch({ op: 'select', id: 'n9' })
  await writeFile(join(directory, 'images.save.json'), JSON.stringify(studio.archiveData()))
  const catalogs = catalogFetch && new AssetCatalogs({ cacheDir: directory, fetch: catalogFetch })
  const app = await createWebServer({ workspace: directory, port: 0, initialPath: 'images.save.json', imageAssets: store, catalogs })
  const handler = app.server.listeners('request')[0]
  app.server.removeListener('request', handler)
  app.server.on('request', (request, response) => {
    if (request.url === '/asset-frame') { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><body></body>') }
    else void handler(request, response)
  })
  const env = { directory, app, requests, store, recolor() { ctx.fillStyle = '#4080c0'; ctx.fillRect(0, 0, 2, 2); png = canvas.toBuffer('image/png') } }
  t.after(async () => { await env.browser?.close(); await app.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
  return env
}

test('image route supports HTTP cache/ETag, rejects unknown IDs and shares cache with PNG preview', async t => {
  const { app, requests } = await setup(t)
  const url = app.url + imageAssetUrl(101001)
  const responses = await Promise.all([fetch(url), fetch(url)])
  assert.ok(responses.every(r => r.status === 200))
  assert.equal(requests.length, 2)
  const response = responses[0]
  assert.equal(response.headers.get('cache-control'), 'private, max-age=43200')
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal((await fetch(url, { headers: { 'if-none-match': response.headers.get('etag') } })).status, 304)
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.status, 200); assert.equal((await head.arrayBuffer()).byteLength, 0)
  assert.equal((await fetch(app.url + imageAssetUrl(107021))).status, 404)
  assert.equal((await fetch(app.url + '/qxqy-assets/sprite-v1/http.png')).status, 404)
  assert.equal((await fetch(app.url + '/api/editor.png')).status, 200)
  assert.equal(requests.length, 2)
  const refresh = await fetch(app.url + '/editor/api/image-refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 'images', imageId: 101001 }) })
  assert.equal(refresh.status, 200)
  assert.equal(requests.length, 4)
  assert.equal((await fetch(app.url + imageAssetUrl(101019))).status, 200)
  assert.deepEqual(requests.slice(4).map(url => new URL(url).pathname).sort(), ['/images/border/101019.json', '/images/sprite/101019.png'])
})

test('the static PNG validator also tracks a borders-only refresh', async t => {
  const { app, store, requests } = await setup(t)
  const url = app.url + imageAssetUrl(101001)
  const first = await fetch(url), old = first.headers.get('etag')
  const previous = Buffer.from(await first.arrayBuffer())
  const { raw } = await store.metadata(101001)
  const source = store.fetcher
  store.fetcher = url => url.pathname.endsWith('.json')
    ? Response.json({ ...raw, m_Border:{X:2,Y:0,Z:0,W:0} }) : source(url)
  await store.refresh(101001)
  const fresh = await fetch(url, {headers:{'if-none-match':old}})
  assert.equal(fresh.status,200)
  assert.notEqual(fresh.headers.get('etag'),old)
  assert.deepEqual(Buffer.from(await fresh.arrayBuffer()),previous)
  assert.equal(JSON.parse(first.headers.get('x-qxqy-image-meta')).border.left,0)
  assert.equal(JSON.parse(fresh.headers.get('x-qxqy-image-meta')).border.left,2)
  assert.equal(requests.length,3)
})

test('a failed crop is diagnosed on cold requests and only a restored PNG is usable offline', async t => {
  const { app, store } = await setup(t)
  const url = app.url + imageAssetUrl(101001)
  const source = store.fetcher
  const offline = url => url.pathname.endsWith('.json') ? new Response('unavailable',{status:503}) : source(url)
  store.fetcher = offline
  const cold = await fetch(url)
  assert.equal(cold.status,503)
  assert.equal(cold.headers.get('x-qxqy-image-warning'),'metadata-failed')
  store.fetcher = source
  const restored = await store.refresh(101001)
  await rm(store.staticMetadata().cachePath(101001))
  store.fetcher = offline
  const cached = await fetch(url)
  assert.equal(cached.status,200)
  assert.equal(cached.headers.get('x-qxqy-image-warning'),'metadata-failed')
  assert.equal(cached.headers.get('x-qxqy-image-meta'),'error')
  assert.equal(cached.headers.get('cache-control'),'private, no-cache')
  assert.deepEqual(Buffer.from(await cached.arrayBuffer()),restored.data)
  store.fetcher = source
  await store.refresh(101001)
  const fixed = await fetch(url,{headers:{'if-none-match':cached.headers.get('etag')}})
  assert.equal(fixed.status,200)
  assert.equal(fixed.headers.has('x-qxqy-image-warning'),false)
  assert.equal(JSON.parse(fixed.headers.get('x-qxqy-image-meta')).width,10)
})

test('a hidden inspector reads only the grid and switches to the PNG revision once displayed', {
  skip: !process.env.QXQY_BROWSER, timeout:60_000,
}, async t => {
  const env = await setup(t,{visible:false})
  const { app, store, requests } = env
  const browser = env.browser = await startTestBrowser(env.directory)
  await browser.disableEditorWebGL()
  const { evaluate, wait } = browser
  await browser.navigate(app.url + '/editor')
  const select = `document.querySelector('select[aria-label="图片类型"]')`
  await wait(`!!${select}`)
  await evaluate(`(()=>{const el=${select}; el.value='Stretch'; el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await wait(`${select}.closest('label').textContent.includes('没有切片边框')`)
  assert.deepEqual(requests.map(url => new URL(url).pathname),['/images/border/101001.json'])
  const { raw } = await store.metadata(101001)
  const source = store.fetcher
  store.fetcher = url => url.pathname.endsWith('.json')
    ? Response.json({ ...raw, m_Border:{X:2,Y:0,Z:1,W:0} }) : source(url)
  await store.refresh(101001)
  await evaluate(`[...document.querySelectorAll('.qxsim-switch-row')].find(el=>el.textContent.includes('初始可见性')).querySelector('input').click()`)
  await wait(`document.querySelector('canvas[data-image-id="101001"]')?.dataset.imageType==='Stretch'`)
  assert.doesNotMatch(await evaluate(`${select}.closest('label').textContent`),/没有切片边框/)
  assert.equal(requests.length,2)
  assert.deepEqual(browser.errors,[])
})

test('DOM and Pixi use the borders of the cached PNG even when the JSON URL has a newer same-size grid', {
  skip: !process.env.QXQY_BROWSER, timeout:60_000,
}, async t => {
  const env = await setup(t)
  const { app, store } = env
  const browser = env.browser = await startTestBrowser(env.directory)
  await browser.disableEditorWebGL()
  const { evaluate, wait } = browser
  await browser.navigate(app.url + '/asset-frame')
  // The user has cached only the old PNG. A different host then updates the
  // shared disk while this page receives no localStorage notification.
  await evaluate(`fetch(${JSON.stringify(imageAssetUrl(101001))}).then(r=>r.arrayBuffer())`)
  const { raw } = await store.metadata(101001)
  const source = store.fetcher
  env.recolor()
  store.fetcher = url => url.pathname.endsWith('.json')
    ? Response.json({ ...raw, m_Border:{X:2,Y:0,Z:1,W:0} }) : source(url)
  await store.refresh(101001)
  assert.equal((await store.metadata(101001)).meta.border.left,2)
  await browser.navigate(app.url + '/editor')
  const pic = `document.querySelector('canvas[data-image-id="101001"]')`
  await wait(`${pic}?.width===10 && !!document.querySelector('select[aria-label="图片类型"]')`)
  assert.equal(await evaluate(`${pic}.getContext('2d').getImageData(2,5,1,1).data[0]`),128)
  await evaluate(`(()=>{const el=document.querySelector('select[aria-label="图片类型"]'); el.value='Stretch'; el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await wait(`document.querySelector('select[aria-label="图片类型"]').value==='Stretch'`)
  assert.equal(await evaluate(`${pic}.dataset.imageType`),'Basic')
  assert.match(await evaluate(`document.querySelector('select[aria-label="图片类型"]').closest('label').textContent`),/没有切片边框/)
  const actual = await evaluate(`(async()=>{
    const {PixiPlayRenderer}=await import('/play-renderer.js');
    const r=new PixiPlayRenderer(document.createElement('canvas'));
    try {
      const item={id:1,parent:null,z:0,kind:'image',primitive:'sprite',imageId:101001,imageType:'Stretch',sourceWidth:100,sourceHeight:80,matrix:{a:1,b:0,c:0,d:1,tx:60,ty:50}};
      await r.applyScene({format:'tree-v1',reset:true,nodes:[item]},120,100);
      const entry=r.imageTextures.get('StaticReference:101001');await entry.promise;
      return [entry.texture.width,entry.meta.border.left,entry.error];
    } finally {r.destroy()}
  })()`)
  assert.deepEqual(actual,[10,0,''])
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('重新下载此素材')).click()`)
  await wait(`${pic}?.dataset.imageType==='Stretch' && ${pic}.width===80`)
  assert.deepEqual(browser.errors,[])
})

test('editor retries an unknown sprite after manual catalog refresh, including after a page reload', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  const checks = []
  const env = await setup(t, { imageId: 113301, catalogFetch: async url => {
    const path = new URL(url).pathname
    checks.push(path)
    if (path !== '/images/data.json') return new Response('offline', { status: 503 })
    const id = checks.length === 1 ? 101001 : 113301
    return Response.json({ imageData: { [id]: { id, img: `sprite/${id}.png`, border: `border/${id}.json` } } })
  } })
  assert.deepEqual(checks, [])
  const browser = env.browser = await startTestBrowser(env.directory)
  await browser.disableEditorWebGL()
  const { evaluate, wait } = browser
  await browser.navigate(env.app.url + '/editor')
  await wait(`performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/asset-catalogs'))`)
  assert.deepEqual(checks, ['/images/data.json'])
  assert.deepEqual(env.requests, [])
  await evaluate(`document.querySelector('[aria-label="设置"]').click()`)
  await wait(`Array.from(document.querySelectorAll('button')).some(b => b.textContent === '刷新素材目录')`)
  await evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent === '刷新素材目录').click()`)
  const loaded = `document.querySelector('canvas[data-image-id="113301"]')?.width === 10`
  await wait(loaded)
  await wait(`Array.from(document.querySelectorAll('[role="alert"]')).some(el => /audio: .*HTTP 503/.test(el.textContent))`)
  assert.equal(checks.length, 5)
  await browser.navigate(env.app.url + '/editor')
  await wait(loaded)
  assert.equal(checks.length, 5, 'a new browser document can reuse additions already known by the server')
  // The Pixi bundle has its own copy of the catalog module. The editor's
  // successful download alone is insufficient for this texture to render.
  await evaluate(`(async () => {
    const { PixiPlayRenderer, createPlaySession } = await import('/play-renderer.js')
    const renderer = window.dynamicRenderer = new PixiPlayRenderer(document.createElement('canvas'))
    const sessionId = sessionStorage.getItem('qxqy-editor-session')
    const api = async (action, args) => (await (await fetch('/editor/api/play', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({sessionId, action, args})
    })).json()).value
    const play = window.dynamicPlay = createPlaySession({ renderer, api })
    await play.start()
  })()`)
  await wait(`!!dynamicRenderer.imageTextures.get('StaticReference:113301')?.texture`)
  await evaluate(`dynamicPlay.stop().then(() => dynamicRenderer.destroy())`)
  assert.equal(env.requests.length, 2)
})

test('7.3 inspector, DOM and Pixi retain explicit stretch across source changes and separate both placeholder causes', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  // Horizontal ramp. Overlapping source borders make the wide center descend
  // from red 141 to 69, unlike the ascending outer strips or Basic scaling.
  const ramp = createCanvas(36,36), ctx = ramp.getContext('2d')
  for (let i=0;i<36;i++) { ctx.fillStyle=`rgb(${i*6},0,0)`; ctx.fillRect(i,0,1,36) }
  const icon = createCanvas(256,256)
  icon.getContext('2d').fillRect(0,0,256,256)
  const env = await setup(t, { imageId:106050,
    catalogFetch:async () => new Response('offline',{status:503}),
    fixture:async path => {
      if (path === '/images/sprite/106050.png') return new Response(ramp.toBuffer('image/png'))
      if (path === '/images/border/106050.json') return Response.json({ m_Rect:{width:36,height:36},
        m_Border:{X:24,Y:0,Z:24,W:0}, m_RD:{textureRect:{width:36,height:36},textureRectOffset:{X:0,Y:0}} })
      if (path === '/prefabs/sprite/20003723.png') return new Response(icon.toBuffer('image/png'))
      return new Response('offline',{status:503})
    } })
  const browser = env.browser = await startTestBrowser(env.directory)
  await browser.disableEditorWebGL()
  const { evaluate, wait } = browser
  await browser.navigate(env.app.url + '/editor')
  await wait(`document.querySelector('canvas[data-image-id="106050"]')?.width === 36`)
  await evaluate(`window.field = label => [...document.querySelectorAll('.qxsim-field')].find(row => row.querySelector('.qxsim-field-label')?.textContent===label);
    window.typeField = () => field('图片类型').querySelector('select');
    window.pic = id => document.querySelector('canvas[data-image-id="'+id+'"]');
    window.pixel = (cv,x,y) => [...cv.getContext('2d').getImageData(x,y,1,1).data];
    window.ramp = cv => [18,61].map(x=>pixel(cv,x,40)[0]); void 0`)
  const choose = (label,value) => evaluate(`(()=>{const el=field(${JSON.stringify(label)}).querySelector('select');
    el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  const setId = async id => {
    await evaluate(`(()=>{const el=field('imageId').querySelector('input');el.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${id}');el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await evaluate(`document.activeElement.blur()`)
  }
  const hint = text => wait(`field('图片类型').querySelector('[role="status"]')?.textContent.includes(${JSON.stringify(text)})`)
  const refresh = `[...document.querySelectorAll('button')].some(b=>b.textContent.includes('重新下载此素材'))`
  assert.equal(await evaluate('typeField().value'),'')
  const original = await evaluate('pic(106050).toDataURL()')
  await choose('图片类型','Stretch')
  await wait(`pic(106050)?.dataset.imageType==='Stretch' && pic(106050).width===80`)
  const center = await evaluate(`ramp(pic(106050))`)
  assert.ok(center[0]>130 && center[1]<80,String(center))
  await choose('图片源','Prefab')
  await hint('图片源与 ID 不匹配')
  assert.deepEqual(await evaluate('[typeField().disabled,typeField().value]'),[true,'Stretch'])
  await setId(99999999)
  await hint('未收录')
  await setId(20001075)
  await hint('元件目录无图')
  await wait(`pic(20001075)?.width===128`)
  const question = await evaluate('pic(20001075).toDataURL()')
  assert.equal(await evaluate(`pixel(pic(20001075),61,99)[3]`),255)
  assert.equal(await evaluate(`pixel(pic(20001075),0,0)[3]`),0)
  await setId(20001566)
  await hint('目录有图')
  await wait(`pic(20001566)?.width===128`)
  assert.equal(await evaluate('pic(20001566).toDataURL()'),question)
  assert.equal(await evaluate(refresh),false)
  assert.equal(env.requests.length,2)
  await setId(20003722)
  await wait(`document.querySelector('.qxsim-box-label[role="status"]')?.textContent.includes('20003722')`)
  assert.match(await evaluate(`field('图片类型').textContent`),/20003722.*加载失败/)
  assert.equal(await evaluate(refresh),true)
  await setId(20003723)
  await hint('没有切片边框')
  await wait(`pic(20003723)?.width===256`)
  assert.deepEqual(await evaluate(`[typeField().value,pic(20003723).dataset.imageType,${refresh}]`),['Stretch','Basic',true])
  await setId(106050)
  await hint('图片源与 ID 不匹配')
  await choose('图片源','StaticReference')
  await wait(`pic(106050)?.width===80`)
  assert.deepEqual(await evaluate(`ramp(pic(106050))`),center)
  await choose('图片类型','Basic')
  await wait(`pic(106050)?.width===36`)
  assert.equal(await evaluate('pic(106050).toDataURL()'),original)

  await evaluate(`(async()=>{
    const {PixiPlayRenderer}=await import('/play-renderer.js');
    const r=window.r=new PixiPlayRenderer(document.createElement('canvas'));
    const item={id:1,parent:null,z:0,kind:'image',primitive:'sprite',imageId:106050,sourceWidth:80,sourceHeight:80,matrix:{a:1,b:0,c:0,d:1,tx:40,ty:40}};
    window.draw = opts => r.applyScene({format:'tree-v1',changed:[{...item,...opts}]},80,80);
    window.extract = () => r.app.renderer.extract.canvas({target:r.nodes.get(1).__visual,resolution:1});
    await r.applyScene({format:'tree-v1',reset:true,nodes:[item]},80,80);
  })()`)
  await wait(`!!r.imageTextures.get('StaticReference:106050')?.texture`)
  const basic = await evaluate('ramp(extract())')
  assert.ok(basic[0]<60 && basic[1]>150,String(basic))
  await evaluate(`draw({imageType:'Stretch'})`)
  const gpu = await evaluate('ramp(extract())')
  assert.ok(gpu.every((v,i)=>Math.abs(v-center[i])<=1),String(gpu))
  await evaluate(`draw({imageType:'Basic'})`)
  assert.deepEqual(await evaluate('ramp(extract())'),basic)
  for (const id of [20001075,20001566]) {
    await evaluate(`draw({imageSource:'Prefab',imageId:${id},imageType:'Stretch'})`)
    await wait(`!!r.imageTextures.get('Prefab:${id}')?.texture`)
    assert.deepEqual(await evaluate(`[pixel(extract(),38,62)[3],pixel(extract(),0,0)[3]]`),[255,0])
  }
  await evaluate(`r.destroy()`)
  assert.deepEqual(env.requests.map(url=>new URL(url).pathname).sort(),['/images/border/106050.json','/images/sprite/106050.png','/prefabs/sprite/20003722.png','/prefabs/sprite/20003723.png'])
  assert.deepEqual(browser.errors,[])
})

test('play inspection tracks a reused image across zero-time updates and appends its Lua fields without fetching a sprite', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  const studio = createStudio()
  studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'images.lua', source: `
    function OnStart()
      local root = script.object
      local pic, button = root:FindChild('图片'), root:FindChild('预设按钮')
      pic:SetImage(Enum.ImageSource.Prefab, 20001566)
      button:AddCursorEventListener(Enum.CursorEventType.CursorDown, function()
        pic.imageType = Enum.ImageType.Stretch
        pic:SetImage(Enum.ImageSource.Prefab, 20001075)
      end)
      button:AddCursorEventListener(Enum.CursorEventType.CursorUp, function()
        pic:SetImage(Enum.ImageSource.StaticReference, 100001)
      end)
    end` })
  const { app, browser } = await browserFixture(t, { studio })
  const requests = []
  app.server.on('request', req => { if (/\/(20001075|20001566|100001)\.(png|json)\b/.test(req.url)) requests.push(req.url) })
  const { evaluate, wait } = browser
  const click = id => evaluate(`document.getElementById('${id}').click()`)
  const log = () => evaluate(`document.querySelector('[data-view="log"]').click()`)
  const spec = { updateDts: [0, 0, .016], events: ['down','up'].map((type, i) =>
    ({ kind: 'pointer', type, update: i + 1, x: 800, y: 450 })) }
  const edit = value => evaluate(`caseAsserts.value=${JSON.stringify(JSON.stringify(value))}; caseAsserts.dispatchEvent(new Event('input'))`)
  const filter = value => evaluate(`probeSearch.value=${JSON.stringify(value)};probeSearch.dispatchEvent(new Event('input'))`)
  const language = value => evaluate(`window.dispatchEvent(new CustomEvent('qxqy-ui-language-change',{detail:'${value}'}))`)
  await browser.navigate(app.url + '/editor/play#images')
  await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  await log()
  await edit(spec)
  let instance
  for (const [update, query, imageId, imageType, imageIssue, hint] of [
    [0, 'prefab:20001566 basic', 20001566, null, 'device-placeholder', '目录有图'],
    [1, 'EMPTY-image stretch', 20001075, 'Stretch', 'empty-image', '元件目录无图'],
    [2, 'staticreference:100001 stretch 图片', 100001, 'Stretch', null, '基础图元'],
  ]) {
    await evaluate(`caseStopAt.value='${update}'; runCase.click()`)
    await wait(`caseHint.textContent.includes('已停在更新 ${update} / 3')`)
    await click('inspectToggle')
    await wait('!!probeNodes.firstChild')
    await filter(query)
    await wait(`probeNodes.childElementCount===1 && probeNodes.firstChild.textContent.includes('${imageId}')`)
    const id = await evaluate('Number(probeNodes.firstChild.dataset.node)')
    instance ??= id
    assert.equal(id, instance)
    await evaluate('probeNodes.firstChild.click()')
    await wait(`!probeImage.hidden && probeImage.textContent.includes('${hint}')`)
    await click('addImage')
    const changed = await evaluate('JSON.parse(caseAsserts.value)')
    assert.deepEqual(changed.events, spec.events)
    assert.equal(changed.asserts.length, 6 * (1 + update))
    const group = changed.asserts.slice(-6)
    assert.ok(group.every(r => r.update === update && r.id === instance && r.kind === 'control'))
    assert.deepEqual(Object.fromEntries(group.map(r => [r.field, r.equals])), {
      imageId, imageSource: update === 2 ? 'StaticReference' : 'Prefab', imageType, luaImageType: imageType ?? 'Basic',
      imageTypeAccess: 'rw', imageIssue,
    })
    await click('addImage')
    assert.deepEqual(await evaluate('JSON.parse(caseAsserts.value)'), changed)
    if (update === 0) {
      await language('en')
      assert.match(await evaluate('probeTitle.textContent'), /Click the stage/)
      assert.match(await evaluate('probeCursor.textContent'), /Persistent cursor enabled by.*容器节点/)
      assert.match(await evaluate('probePreview.textContent'), /Type: Not set.*Lua: Basic.*Preview: Question mark/)
      assert.match(await evaluate('probeImageHint.textContent'), /despite the catalog image/)
      assert.equal(await evaluate('addImage.disabled'), true)
      // Keep the stage, its SVG overlays and the rendered canvas coincident
      // when the inspector changes size on a smaller screen, then back again.
      for (const width of [375, 1200]) {
        await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 850, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
        await evaluate(`new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))`)
        const bounds = await evaluate(`['probePanel','stage','cv','probeOverlay'].map(id => document.getElementById(id).getBoundingClientRect().toJSON())`)
        const [panel, stage, cv, overlay] = bounds
        assert.ok(cv.width > 150 && cv.left >= 0 && (cv.right <= panel.left + 1 || cv.bottom <= panel.top + 1), JSON.stringify(bounds))
        assert.deepEqual(stage, cv)
        assert.deepEqual(overlay, cv)
        assert.ok(Math.abs(cv.width / cv.height - 1600 / 900) < .001)
        assert.equal(await evaluate('probePanel.scrollWidth-probePanel.clientWidth'), 0)
      }
      await language('zh')
    }
    // Filtering the selection out must clear the old image and can't append
    // a stale assertion. #1 shouldn't include all IDs beginning with 1.
    await filter('#1')
    await wait(`probeNodes.firstChild?.dataset.node==='1'`)
    assert.equal(await evaluate('probeNodes.childElementCount'), 1)
    assert.deepEqual(await evaluate('[probeImage.hidden,probeDetails.textContent,probeOverlay.childElementCount]'), [true, '', 0])
    await filter('#' + instance)
    await wait(`probeNodes.firstChild?.dataset.node==='${instance}'`)
    await evaluate(`probeNodes.firstChild.click();addImage.click()`)
    assert.deepEqual(await evaluate('JSON.parse(caseAsserts.value)'), changed)
    await filter('')
    await evaluate('probeNodes.firstChild.click()')
    assert.equal(await evaluate('probeImage.hidden'), true)
    await log()
  }
  await evaluate(`caseStopAt.value='';runCase.click()`)
  await wait(`caseHint.textContent.includes('回放通过，18 条断言')`)
  const wrong = await evaluate('JSON.parse(caseAsserts.value)')
  wrong.asserts.find(a => a.update === 1 && a.field === 'imageIssue').equals = null
  await edit(wrong)
  await click('runCase')
  await wait(`caseHint.textContent.includes('回放失败，更新 1')`)
  assert.match(await evaluate('caseError.textContent'), new RegExp(`图片#${instance}\\.imageIssue.*null.*empty-image`))
  await language('en')
  assert.match(await evaluate('caseError.textContent'), new RegExp(`图片#${instance}\\.imageIssue: expected null, got "empty-image"`))
  await click('inspectToggle')
  await wait('!!probeNodes.firstChild')
  await evaluate(`probeNodes.querySelector('[data-node="${instance}"]').click()`)
  await wait('!probeImage.hidden')
  await click('stop')
  await wait('!restart.classList.contains("hidden")')
  assert.deepEqual(await evaluate('[probePanel.hidden,probeImage.hidden,probeDetails.textContent]'), [true, true, ''])
  await click('restart')
  await wait('restart.classList.contains("hidden") && !document.querySelector("#stop").disabled')
  await click('inspectToggle')
  await wait('!!probeNodes.firstChild')
  await evaluate(`probeNodes.querySelector('[data-node="${instance}"]').click()`)
  await wait('!probeImage.hidden')
  const before = await evaluate('caseAsserts.value')
  const takeover = await fetch(app.url + '/editor/api/play', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'images', action: 'attach', args: { driverId: 'other-page' } }) }).then(r=>r.json())
  assert.equal(takeover.ok,true,takeover.error)
  await wait('!restart.classList.contains("hidden")')
  assert.deepEqual(await evaluate('[probePanel.hidden,probeImage.hidden,probeDetails.textContent]'), [true,true,''])
  await evaluate('addImage.click();addHit.click()')
  assert.equal(await evaluate('caseAsserts.value'),before)
  assert.deepEqual(requests, [])
  assert.deepEqual(browser.errors, [])
})

test('paused image search separates pending, failed, mismatched and repaired previews from catalog facts', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  const env = await setup(t, { script: `
    function OnStart()
      local root=script.object
      local pic, button=root:FindChild('图片'), root:FindChild('预设按钮')
      pic:SetImage(Enum.ImageSource.Prefab,20003723)
      pic.imageType=Enum.ImageType.Stretch
      button:AddCursorEventListener(Enum.CursorEventType.CursorDown,function()
        pic:SetImage(Enum.ImageSource.StaticReference,101001)
      end)
      button:AddCursorEventListener(Enum.CursorEventType.CursorUp,function()
        pic:SetImage(Enum.ImageSource.StaticReference,103038)
      end)
    end` })
  const { store, app } = env
  const source = store.fetcher, get = store.get.bind(store)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  store.fetcher = async url => {
    if (url.pathname.endsWith('/20003723.png')) { await gate.promise; return new Response('offline',{status:503}) }
    if (url.pathname.endsWith('/101001.json')) return new Response('offline',{status:503})
    return source(url)
  }
  store.get = async (...args) => {
    const image = await get(...args)
    return args[0] === 103038 ? {...image, etag:'"851e61786125181b8a1731e96bc4fab4176a4f8fbca528db9e13385b129e494a"'} : image
  }
  const browser = env.browser = await startTestBrowser(env.directory)
  const { evaluate, wait } = browser
  const filter = text => evaluate(`probeSearch.value=${JSON.stringify(text)};probeSearch.dispatchEvent(new Event('input'))`)
  const select = async word => {
    await wait(`probeNodes.childElementCount===1 && probeNodes.firstChild.textContent.includes('${word}')`)
    await evaluate('probeNodes.firstChild.click()')
    await wait('!probeImage.hidden')
    return evaluate('Number(probeNodes.firstChild.dataset.node)')
  }
  const language = locale => evaluate(`window.dispatchEvent(new CustomEvent('qxqy-ui-language-change',{detail:'${locale}'}))`)
  await browser.navigate(app.url+'/editor/play#preview-errors')
  await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  await evaluate('inspectToggle.click()')
  await wait('!!probeNodes.firstChild')
  await filter('20003723')
  const instance = await select('20003723')
  assert.match(await evaluate('probePreview.textContent'),/加载中/)
  await filter('load-failed')
  await wait('probeNodes.childElementCount===0')
  gate.resolve()
  await wait(`performance.getEntriesByType('resource').some(e=>e.name.includes('20003723.png'))`)
  assert.equal(await select('load-failed'),instance)
  assert.match(await evaluate('probePreview.textContent'),/Lua：Stretch.*缺图框/)
  assert.match(await evaluate('probeImageHint.textContent'),/load-failed.*20003723.*加载失败/)
  await language('en')
  assert.match(await evaluate('probeImageHint.textContent'),/Failed to load image 20003723/)
  await language('zh')
  await evaluate('addImage.click()')
  const fields = await evaluate('JSON.parse(caseAsserts.value)')
  assert.equal(fields.length,6)
  assert.equal(fields.find(row=>row.field==='imageIssue').equals,null)
  const replay = async (type, code) => {
    const spec = { events: [{kind:'pointer',type,update:0,x:800,y:450}] }
    await evaluate(`document.querySelector('[data-view="log"]').click();caseAsserts.value=${JSON.stringify(JSON.stringify(spec))};
      caseAsserts.dispatchEvent(new Event('input'));caseStopAt.value='0';runCase.click()`)
    await wait(`caseHint.textContent.includes('已停在更新 0 / 0') && !runCase.disabled`)
    await evaluate('inspectToggle.click()')
    await wait('!!probeNodes.firstChild')
    await filter(code)
    assert.equal(await select(code),instance)
    assert.match(await evaluate('probeDetails.textContent'),/^imageIssue  null$/m)
  }
  await replay('down','metadata-failed')
  assert.match(await evaluate('probePreview.textContent'),/101001[\s\S]*缺图框/)
  assert.match(await evaluate('probeImageHint.textContent'),/metadata-failed.*元数据.*503/)
  store.fetcher=source
  await store.refresh(101001)
  await evaluate(`window.dispatchEvent(new StorageEvent('storage',{key:'qxqy-image-refresh',newValue:JSON.stringify({'StaticReference:101001':123})}))`)
  await wait(`probeNodes.childElementCount===0 && probeImage.hidden`)
  await filter('101001')
  assert.equal(await select('101001'),instance)
  await wait(`probePreview.textContent.includes('预览：Basic')`)
  assert.match(await evaluate('probeImageHint.textContent'),/没有切片边框/)
  await replay('click','preview-mismatch')
  assert.match(await evaluate('probePreview.textContent'),/103038[\s\S]*预览：Basic/)
  assert.match(await evaluate('probeImageHint.textContent'),/preview-mismatch.*7\.3/)
  await language('en')
  assert.match(await evaluate('probeImageHint.textContent'),/This preview differs/)
  assert.deepEqual(browser.errors,[])
})

test('a reviewed PNG warns on the affected revision, keeps its pixels and clears the notice after a repair', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  const id = 103038
  const env = await setup(t, {imageId:id})
  const { store, app, requests } = env
  const get = store.get.bind(store)
  let old = true
  store.get = async (...args) => {
    const image = await get(...args)
    return old && args[0] === id ? {...image, etag:'"851e61786125181b8a1731e96bc4fab4176a4f8fbca528db9e13385b129e494a"'} : image
  }
  const url = app.url + imageAssetUrl(id)
  const before = await fetch(url)
  assert.equal(before.headers.get('x-qxqy-image-warning'),'preview-mismatch')
  assert.equal(before.headers.get('cache-control'),'private, no-cache')
  assert.deepEqual(Buffer.from(await before.arrayBuffer()),(await get(id)).data)
  const browser = env.browser = await startTestBrowser(env.directory)
  await browser.disableEditorWebGL()
  const { evaluate, wait } = browser
  await browser.navigate(app.url + '/editor')
  const picture = `document.querySelector('canvas[data-image-id="${id}"]')`
  const hint = `document.querySelector('select[aria-label="图片类型"]')?.closest('label')?.textContent`
  await wait(`${picture}?.width===10 && ${hint}?.includes('7.3')`)
  assert.match(await evaluate(`${picture}.title`),/7\.3/)
  assert.equal(await evaluate(`${picture}.getContext('2d').getImageData(2,5,1,1).data[3]`),255)
  assert.equal(requests.length,2)
  old = false
  env.recolor()
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('重新下载此素材')).click()`)
  await wait(`${picture}?.width===10 && ${picture}.title==='' && !${hint}.includes('7.3')`)
  const after = await fetch(url, {headers:{'if-none-match':before.headers.get('etag')}})
  assert.equal(after.status,200)
  assert.equal(after.headers.has('x-qxqy-image-warning'),false)
  assert.equal(after.headers.get('cache-control'),'private, max-age=43200')
  assert.equal(requests.length,4)
  assert.deepEqual(browser.errors,[])
})

test('DOM and Pixi show the full PNG with a diagnostic for stale borders until the pair is refreshed', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  const env = await setup(t)
  const { store, requests, app, directory } = env
  await store.get(101001)
  const { raw } = await store.metadata(101001)
  await writeFile(join(store.metadataStore.directory,'101001.json'),JSON.stringify({ ...raw,
    m_Rect:{width:12,height:9}, m_Border:{X:3,Y:0,Z:1,W:2} }))
  const browser = env.browser = await startTestBrowser(directory)
  await browser.disableEditorWebGL()
  const { evaluate, wait } = browser
  await browser.navigate(app.url + '/editor')
  const picture = `document.querySelector('canvas[data-image-id="101001"]')`
  const field = `Array.from(document.querySelectorAll('.qxsim-field')).find(row=>row.querySelector('.qxsim-field-label')?.textContent==='图片类型')`
  await wait(`${picture}?.width===10 && !!${field}`)
  await evaluate(`(()=>{const el=${field}.querySelector('select'); el.value='Stretch'; el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await wait(`${field}.querySelector('select').value==='Stretch'`)
  assert.equal(await evaluate(`${picture}.dataset.imageType`),'Basic')
  assert.match(await evaluate(`${picture}.title`),/10x8.*12x9/)
  assert.match(await evaluate(`${field}.textContent`),/10x8.*12x9/)
  const result = await evaluate(`(async()=>{
    const {PixiPlayRenderer}=await import('/play-renderer.js');
    const r=new PixiPlayRenderer(document.createElement('canvas'));
    try {
      const item={id:1,parent:null,z:0,kind:'image',primitive:'sprite',imageId:101001,imageType:'Stretch',sourceWidth:100,sourceHeight:80,matrix:{a:1,b:0,c:0,d:1,tx:60,ty:50}};
      await r.applyScene({format:'tree-v1',reset:true,nodes:[item]},120,100);
      const entry=r.imageTextures.get('StaticReference:101001');await entry.promise;
      return [entry.texture.width,!!entry.meta,entry.error,r.peekImageAsset(101001).issue];
    } finally {r.destroy()}
  })()`)
  assert.deepEqual(result.slice(0,2),[10,false])
  assert.match(result[2],/10x8.*12x9/)
  assert.equal(result[3],'metadata-failed')
  assert.equal(requests.length,2)
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('重新下载此素材')).click()`)
  await wait(`${picture}?.width===10 && ${picture}.title==='' && ${field}.textContent.includes('没有切片边框')`)
  assert.equal(requests.length,4)
  assert.deepEqual(browser.errors,[])
})

test('real browser: DOM tint, HTTP cache, Pixi static completion, stale-ID races, shared textures and refresh', {
  skip: !process.env.QXQY_BROWSER, timeout: 90_000,
}, async t => {
  const env = await setup(t)
  const { directory, app, requests } = env
  const browser = env.browser = await startTestBrowser(directory)
  await browser.disableEditorWebGL()
  const { evaluate, wait } = browser
  await browser.navigate(app.url + '/editor')
  await wait(`document.querySelector('canvas[data-image-id="101001"]')?.width === 10`)
  assert.deepEqual(await evaluate(`Array.from(document.querySelector('canvas[data-image-id="101001"]').getContext('2d').getImageData(2,5,1,1).data)`), [128, 100, 64, 255])
  assert.deepEqual(await evaluate(`Array.from(document.querySelector('canvas[data-image-id="101001"]').getContext('2d').getImageData(2,1,1,1).data)`), [0, 0, 0, 0])
  assert.equal(requests.length, 2)
  let localHits = 0
  const count = req => { if (req.url === imageAssetUrl(101001)) localHits++ }
  app.server.prependListener('request', count)
  await evaluate(`fetch(${JSON.stringify(imageAssetUrl(101001))}).then(r=>r.arrayBuffer())`)
  assert.equal(localHits, 0, 'normal repeated request uses browser HTTP cache')

  // Exercise the actual bundled renderer without advancing Runtime or polling.
  await evaluate(`(async()=>{
    const {PixiPlayRenderer}=await import('/play-renderer.js');
    const cv=document.createElement('canvas');document.body.append(cv);
    window.r=new PixiPlayRenderer(cv);
    window.item={id:1,parent:null,z:0,kind:'image',primitive:'sprite',imageId:101001,imageColor:0x80ff80ff,sourceWidth:100,sourceHeight:80,matrix:{a:1,b:0,c:0,d:1,tx:60,ty:50}};
    await r.applyScene({format:'tree-v1',reset:true,nodes:[item]},120,100);
  })()`)
  await wait(`!!r.imageTextures.get('StaticReference:101001')?.texture`)
  // Extract over opaque black: Pixi 8's raw transparent readback is
  // premultiplied, whereas Canvas2D getImageData returns straight RGBA.
  const colors = await evaluate(`(()=>{const cv=r.app.renderer.extract.canvas({target:r.nodes.get(1).__visual,resolution:1,clearColor:'#000000'});return Array.from(cv.getContext('2d').getImageData(25,55,1,1).data)})()`)
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(colors[i] - [64, 50, 32, 255][i]) <= 2, JSON.stringify(colors))
  // Same ID across controls shares one GPU texture.
  await evaluate(`r.applyScene({format:'tree-v1',changed:[{...item,id:2}]},120,100)`)
  assert.equal(await evaluate(`r.nodes.get(1).__visual.children[0].texture === r.nodes.get(2).__visual.children[0].texture`), true)
  // A slow old ID cannot resurrect a removed node or replace its newer ID.
  await evaluate(`(async()=>{await r.applyScene({format:'tree-v1',changed:[{...item,imageId:101002}]},120,100);await r.applyScene({format:'tree-v1',changed:[item],removed:[2]},120,100)})()`)
  await evaluate(`new Promise(resolve=>setTimeout(resolve,500))`)
  assert.equal(await evaluate(`r.nodes.size===1 && r.nodes.get(1).__sceneItem.imageId===101001 && !r.imageTextures.has('StaticReference:101002')`), true)
  // Load completion doesn't need another scene delta; removal frees GPU source.
  await evaluate(`r.applyScene({format:'tree-v1',reset:true,nodes:[{...item,imageId:101002}]},120,100)`)
  await wait(`!!r.imageTextures.get('StaticReference:101002')?.texture`)
  assert.equal(await evaluate(`r.nodes.get(1).__visual.children[0].texture === r.imageTextures.get('StaticReference:101002').texture`), true)
  await evaluate(`window.oldTexture=r.imageTextures.get('StaticReference:101002').texture;r.destroy()`)
  assert.equal(await evaluate('oldTexture.destroyed'), true)

  // Refresh notifications cross documents (the real editor/play relationship),
  // replace texture bytes, and force redraw while no scene deltas are arriving.
  await evaluate(`(()=>{const frame=document.createElement('iframe');frame.id='asset-frame';frame.src='/asset-frame';document.body.append(frame)})()`)
  await wait(`document.querySelector('#asset-frame')?.contentDocument?.URL.endsWith('/asset-frame') && document.querySelector('#asset-frame').contentDocument.readyState === 'complete'`)
  await evaluate(`(async()=>{const w=document.querySelector('#asset-frame').contentWindow;const m=await w.eval("import('/play-renderer.js')");const cv=w.document.createElement('canvas');w.document.body.append(cv);w.r=new m.PixiPlayRenderer(cv);await w.r.applyScene({format:'tree-v1',reset:true,nodes:[item]},120,100)})()`)
  await wait(`!!document.querySelector('#asset-frame').contentWindow.r.imageTextures.get('StaticReference:101001')?.texture`)
  await evaluate(`(()=>{const w=document.querySelector('#asset-frame').contentWindow;w.old=w.r.imageTextures.get('StaticReference:101001').texture})()`)
  env.recolor()
  const before = requests.length
  await evaluate(`document.querySelectorAll('button').forEach(b=>{if(b.textContent==='↻ 重新下载此素材')b.click()})`)
  await wait(`document.body.textContent.includes('图片 101001 已重新下载')`)
  assert.equal(requests.length, before + 2)
  await wait(`document.querySelector('canvas[data-image-id="101001"]')?.width === 10`)
  await wait(`(()=>{const w=document.querySelector('#asset-frame').contentWindow;return w.old.destroyed && !!w.r.imageTextures.get('StaticReference:101001')?.texture})()`)
  assert.deepEqual(await evaluate(`Array.from(document.querySelector('canvas[data-image-id="101001"]').getContext('2d').getImageData(2,5,1,1).data)`), [64, 64, 192, 255])
  const refreshed = await evaluate(`(()=>{const w=document.querySelector('#asset-frame').contentWindow;const cv=w.r.app.renderer.extract.canvas({target:w.r.nodes.get(1).__visual,resolution:1,clearColor:'#000000'});return Array.from(cv.getContext('2d').getImageData(25,55,1,1).data)})()`)
  refreshed.forEach((v, i) => assert.ok(Math.abs(v - [32, 32, 96, 255][i]) <= 2, JSON.stringify(refreshed)))
  await evaluate(`document.querySelector('#asset-frame').contentWindow.r.destroy();document.querySelector('#asset-frame').remove()`)
  app.server.removeListener('request', count)
})
