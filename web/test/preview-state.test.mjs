import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { SimulatorController } from 'qxqy-studio/host/controller'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'
import { browserFixture } from './browser-fixture.mjs'

async function fixture(t, options = {}) {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-preview-state-'))
  const controller = new SimulatorController(workspace)
  const app = await createWebServer({ workspace, port: 0, watchIntervalMs: 60000, ...options })
  t.after(async () => {
    await app.close()
    await controller.dispose()
    // Chromium subprocesses can briefly keep the profile log open on Windows.
    rmSync(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  return { workspace, controller, app }
}

test('shared preview only accepts view operations and drops late input after switching saves', async t => {
  const { controller, app } = await fixture(t)
  const source = '-- private inline comment'
  controller.patch({ op: 'addScript', path: 'module.lua', source })
  controller.saveArchive('old.json')
  controller.saveArchive('new.json')
  const { snapshot } = await app.session.open('old.json')
  assert.equal(snapshot.scriptCount, 1)
  assert.equal(snapshot.save.assets.scripts[0].sourceLength, source.length)
  assert.ok(!JSON.stringify(snapshot).includes(source))
  const generation = app.session.openGeneration
  const request = async (action, body = {}) => (await fetch(`${app.url}/api/preview/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ generation, ...body }),
  })).json()
  const { value } = await request('get')
  assert.equal(value.storage.path, 'old.json')
  assert.equal(value.scripts[0].source, source)
  const op = { op: 'selectAsset', assetType: 'client-control-template', expectedRevision: value.version }
  assert.equal((await request('patch', { op })).value.asset.type, op.assetType)
  assert.equal((await request('patch', { op: { op: 'renameSave', name: 'changed' } })).ok, false)
  assert.equal((await request('save', { path: 'old.json' })).ok, false)
  await app.session.open('new.json', 'mcp-preview')
  await assert.rejects(app.session.play('start', {}, undefined, generation), /预览存档已切换/)
  assert.equal(app.session.state().play.running, false)
})

test('preview keeps the paused clock across history reads and follows the actual replay endpoint', async t => {
  const { app } = await fixture(t)
  const play = async (action, args = {}) => {
    const response = await fetch(`${app.url}/api/play`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, args }) })
    const reply = await response.json()
    assert.equal(reply.ok, true, reply.error)
    return reply.value
  }
  const summary = async () => (await (await fetch(`${app.url}/api/state`)).json()).value.play
  await play('start', { clockMode: 'manual', recordUpdates: true, fps: 60, canvasId: 'pc-16-9' })
  await play('step', { dt: .025 })
  await play('pause')
  const paused = await summary()
  assert.equal(paused.paused, true)
  assert.equal(paused.frame, 1)
  assert.equal(paused.time, .025)
  const { case: recorded } = await play('history')
  assert.deepEqual(await summary(), paused)
  const saved = await play('saveCase', { canvasId: 'mobile-16-9' })
  assert.deepEqual(saved.updateDts, recorded.updateDts)
  assert.deepEqual(await summary(), paused)
  await play('serverGet')
  await play('get', { logsOnly: true })
  assert.deepEqual(await summary(), paused)

  await play('resume')
  const report = await play('runCase', { case: saved })
  assert.equal(report.passed, true)
  assert.deepEqual(await summary(), { ...paused, canvasId: 'mobile-16-9', width: 1280, height: 720, logs: report.snapshot.logs })
  const failed = await play('runCase', { case: { canvasId: 'pc-16-9', updateDts: [.01, 0, .05],
    events: [{ kind: 'pause', update: 3 }], asserts: [{ kind: 'log', contains: 'missing', update: 2 }] } })
  assert.equal(failed.passed, false)
  assert.deepEqual(await summary(), { ...paused, frame: 2, time: .01, paused: false, logs: failed.snapshot.logs })
  await play('stop')
  assert.equal((await summary()).running, false)
})

test('native review opens after play stops and submits edited annotations', { skip: !process.env.QXQY_BROWSER }, async t => {
  const { app, browser } = await browserFixture(t)
  const agent = async (name, input) => {
    const res = await fetch(`${app.url}/editor/api/agent`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'review', name: `qxqy_studio_play${name}`, input }) })
    const result = await res.json()
    assert.ok(result.ok, result.error)
    return result.value
  }
  await agent('', { action: 'start' })
  const { captureId } = await agent('_screenshot', { inspect: true })
  await agent('', { action: 'stop' })
  const { reviewId } = await agent('_annotate', { action: 'show', captureId, annotations: [{ type: 'box', targetId: 2, text: 'Initial' }] })
  const { evaluate, wait } = browser
  await browser.navigate(`${app.url}/editor/play?review=1#${reviewId}`)
  await wait(`document.querySelector('.anno-image')?.naturalWidth > 0`)
  assert.match(await evaluate(`document.querySelector('.anno-item').textContent`), /Initial/)
  await evaluate(`document.querySelector('.anno-item').click(); document.querySelector('.anno-choices button').click();
    const note = document.querySelector('.anno-note-inline'); note.value = 'Edited'; note.dispatchEvent(new Event('input')); true`)
  const get = () => agent('_annotate', { action: 'get', reviewId })
  assert.equal((await get()).annotations[0].text, 'Initial')
  await evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.reply = text } } }); true`)
  await evaluate(`document.querySelector('.anno-update').click()`)
  await wait(`document.querySelector('.anno-reply')?.open`)
  assert.equal(await evaluate('window.reply'), undefined)
  await evaluate(`document.querySelector('.anno-reply .anno-primary').click()`)
  assert.ok((await evaluate('window.reply')).includes(reviewId))
  assert.equal((await get()).annotations[0].text, 'Edited')
  await evaluate(`navigator.clipboard.writeText = async () => { throw Error('denied') }; document.execCommand = () => false; document.querySelector('.anno-reply .anno-primary').click()`)
  await wait(`document.activeElement.matches('.anno-reply textarea') && document.activeElement.selectionEnd === document.activeElement.value.length`)
  await browser.key('Escape', 'Escape')
  await wait(`!document.querySelector('.anno-reply').open && !!document.querySelector('.anno-update')`)
})

test('preview follows archive changes through annotation without taking over the editor tab', { skip: !process.env.QXQY_BROWSER }, async t => {
  const { app, controller, workspace } = await fixture(t, { watchIntervalMs: 200, discoveryIntervalMs: 200 })
  const browser = await startTestBrowser(workspace)
  try {
    const { wait, evaluate } = browser
    await browser.navigate(app.url)
    await wait(`!!document.querySelector('.qxsim-play:disabled')`)
    await evaluate(`sessionStorage.setItem('qxqy-editor-session', 'editing')`)
    controller.saveArchive('first.json')
    await wait(`!!document.querySelector('.qxsim-play:enabled')`)
    assert.equal(await evaluate(`!!document.querySelector('.qxsim-add-toggle, input[type=file], .qxsim-action.danger')`), false)
    await evaluate(`document.querySelector('.qxsim-play').click()`)
    const doc = `document.querySelector('iframe').contentDocument`
    await wait(`!!${doc}.querySelector('#annotate:enabled') && ${doc}.querySelector('#state').textContent.includes('试玩运行中')`)
    await evaluate(`${doc}.querySelector('#annotate').click()`)
    await wait(`!!${doc}.querySelector('[data-tool], #fatal:not(.hidden)')`)
    await evaluate(`{ const select = ${doc}.querySelector('.anno-actions .theme-select'); select.value = 'dark'; select.dispatchEvent(new Event('change')) }`)
    await wait(`${doc}.body.dataset.theme === 'dark' && ${doc}.querySelector('.actions .theme-select').value === 'dark' && document.querySelector('.qxsim').dataset.theme === 'dark'`)
    assert.equal(await evaluate(`${doc}.querySelector('#fatal').textContent`), '')
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: workspace })
    const rightClick = async () => {
      const point = await evaluate(`(() => {
        const frame = document.querySelector('iframe')
        const outer = frame.getBoundingClientRect(), rect = frame.contentDocument.querySelector('.anno-svg').getBoundingClientRect()
        return { x: outer.left + rect.left + rect.width / 2, y: outer.top + rect.top + rect.height / 2 }
      })()`)
      for (const type of ['mousePressed', 'mouseReleased']) {
        await browser.send('Input.dispatchMouseEvent', { type, ...point, button: 'right', clickCount: 1 }, browser.sessionId)
      }
      await wait(`!!${doc}.querySelector('.anno-download-menu:not([hidden])')`)
    }
    await rightClick()
    await browser.key('Escape', 'Escape')
    await wait(`${doc}.querySelector('.anno-download-menu').hidden`)
    await rightClick()
    const filename = await evaluate(`${doc}.querySelector('.anno-actions [download]').download`)
    assert.match(filename, /^qxqy-frame-\d+\.png$/)
    await evaluate(`${doc}.querySelector('.anno-download-menu a').click()`)
    const path = join(workspace, filename)
    for (let i = 0; i < 100 && !existsSync(path); i++) await delay(50)
    const expected = await evaluate(`${doc}.querySelector('.anno-image').src.split(',')[1]`)
    assert.equal(readFileSync(path).equals(Buffer.from(expected, 'base64')), true)
    const rect = await evaluate(`(() => {
      const outer = document.querySelector('iframe').getBoundingClientRect()
      const box = ${doc}.querySelector('.anno-svg').getBoundingClientRect()
      return { x: outer.left + box.left, y: outer.top + box.top, width: box.width, height: box.height }
    })()`)
    for (const [type, ratio] of [['mousePressed', 0.2], ['mouseMoved', 0.4], ['mouseReleased', 0.4]]) {
      await browser.send('Input.dispatchMouseEvent', { type, x: rect.x + rect.width * ratio, y: rect.y + rect.height * ratio,
        button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, browser.sessionId)
    }
    await evaluate(`${doc}.querySelector('.anno-choices button').click()`)
    await browser.send('Input.insertText', { text: '测试 PNG' }, browser.sessionId)
    await evaluate(`${doc}.querySelector('.anno-actions .anno-export').click()`)
    const markedPath = path.replace(/\.png$/, '-annotated.png')
    for (let i = 0; i < 100 && !existsSync(markedPath); i++) await delay(50)
    const original = await loadImage(path), marked = await loadImage(markedPath)
    // Capture the actual ClipboardItem without overwriting the developer's clipboard.
    await evaluate(`(() => {
      const page = ${doc}.defaultView
      page.navigator.clipboard.write = async ([item]) => {
        const png = await item.getType('image/png')
        const hash = await page.crypto.subtle.digest('SHA-256', await png.arrayBuffer())
        page.copiedPng = Array.from(new Uint8Array(hash))
      }
      page.document.querySelector('.anno-actions .anno-copy-annotated').click()
    })()`)
    await wait(`!!${doc}.defaultView.copiedPng`)
    const digest = await crypto.subtle.digest('SHA-256', readFileSync(markedPath))
    assert.deepEqual(await evaluate(`${doc}.defaultView.copiedPng`), Array.from(new Uint8Array(digest)))
    await evaluate(`(() => {
      const page = ${doc}.defaultView
      page.navigator.clipboard.writeText = async () => { throw new DOMException('denied', 'NotAllowedError') }
      page.document.execCommand = () => false
      page.document.querySelector('.anno-primary').click()
    })()`)
    const copyError = `${doc}.querySelector('.anno-title [role=alert]:not([hidden])')`
    await wait(`${copyError}?.textContent.includes('NotAllowedError')`)
    assert.match(await evaluate(`${copyError}.textContent`), /execCommand.*false/)
    assert.equal(await evaluate(`!!${doc}.querySelector('.anno-copy-fallback')`), false)
    await evaluate(`(() => {
      const page = ${doc}.defaultView
      page.navigator.clipboard.write = async () => { throw new Error('PNG write denied') }
      page.document.querySelector('.anno-copy-annotated').click()
    })()`)
    await wait(`${copyError}?.textContent.includes('PNG write denied')`)
    assert.deepEqual([marked.width, marked.height], [original.width, original.height])
    const ctx = createCanvas(original.width, original.height).getContext('2d')
    const region = (img, x, y) => {
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(Math.round(x * img.width) - 10, Math.round(y * img.height) - 10, 20, 20).data
    }
    assert.notDeepEqual(region(original, 0.2, 0.3), region(marked, 0.2, 0.3), 'box edge')
    assert.notDeepEqual(region(original, 0.3, 0.45), region(marked, 0.3, 0.45), 'note below the box')
    assert.deepEqual(region(original, 0.8, 0.8), region(marked, 0.8, 0.8), 'unmarked area')
    controller.patch({ op: 'renameSave', name: 'Second project' })
    controller.saveArchive('second.json')
    await app.session.open('second.json', 'mcp-preview')
    await wait(`!document.querySelector('iframe') && document.querySelector('.qxsim-brand').textContent.includes('Second project')`)
    assert.equal(await evaluate(`sessionStorage.getItem('qxqy-editor-session')`), 'editing')
    assert.equal(app.session.state().play.running, false)
  } finally { await browser.close() }
})

test('a missing initial file leaves diagnostics available and retries that exact file', async t => {
  const { controller, app } = await fixture(t, { initialPath: 'wanted.json' })
  const status = (await (await fetch(app.url + '/api/preview')).json()).value
  assert.equal(status.service, 'beyond-simulator-web')
  assert.match(status.version, /^\d+\.\d+\.\d+/)
  assert.equal(status.activePath, '')
  assert.match(status.lastError, /wanted.json/)
  controller.saveArchive('unrelated.json')
  await app.session.refreshFromDisk()
  assert.equal(app.session.activePath, '')
  controller.saveArchive('wanted.json')
  await app.session.refreshFromDisk()
  assert.equal(app.session.activePath, 'wanted.json')
  assert.equal(app.session.lastError, '')
})

test('invalid disk updates report a persistent error and recover without switching files', async t => {
  const { workspace, controller, app } = await fixture(t)
  controller.saveArchive('current.json')
  await app.session.open('current.json')
  await app.session.play('start', { clockMode: 'manual' })
  writeFileSync(join(workspace, 'current.json'), '{broken')
  assert.equal(await app.session.refreshFromDisk(), false)
  assert.equal((await app.session.play('get')).running, true)
  assert.ok(app.session.lastError)
  assert.equal(app.session.activePath, 'current.json')
  controller.patch({ op: 'renameSave', name: 'Recovered file' })
  controller.saveArchive('current.json')
  await app.session.refreshFromDisk()
  assert.equal(app.session.lastError, '')
  assert.equal(app.session.state().snapshot.save.name, 'Recovered file')
  await assert.rejects(app.session.play('get'), /not started/)
})

test('a queued disk refresh cannot undo an explicit preview switch', async t => {
  const { controller, app } = await fixture(t)
  controller.saveArchive('a.json')
  controller.saveArchive('b.json')
  await app.session.open('a.json')
  controller.patch({ op: 'renameSave', name: 'Updated A on disk' })
  controller.saveArchive('a.json')
  let unlock
  const blocker = app.session.controller.exclusive(() => new Promise(resolve => { unlock = resolve }))
  await new Promise(resolve => setImmediate(resolve))
  const manual = app.session.open('b.json', 'mcp-preview')
  const watcher = app.session.refreshFromDisk()
  unlock()
  await Promise.all([blocker, manual, watcher])
  assert.equal(app.session.activePath, 'b.json')
})

test('restoring an archive with its original size and timestamp clears a previous load error', async t => {
  const { workspace, controller, app } = await fixture(t)
  controller.saveArchive('current.json')
  const path = join(workspace, 'current.json')
  const bytes = readFileSync(path)
  utimesSync(path, 1_700_000_000, 1_700_000_000)
  await app.session.open('current.json')
  writeFileSync(path, '{broken')
  await app.session.refreshFromDisk()
  assert.ok(app.session.lastError)
  writeFileSync(path, bytes)
  utimesSync(path, 1_700_000_000, 1_700_000_000)
  assert.equal(await app.session.refreshFromDisk(), true)
  assert.equal(app.session.lastError, '')
})

test('the open API checks the expected workspace before changing preview state', async t => {
  const { workspace, controller, app } = await fixture(t)
  controller.saveArchive('a.json')
  await app.session.open('a.json')
  const response = await fetch(app.url + '/api/open', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'a.json', expectedWorkspace: tmpdir() }),
  })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /workspace mismatch/)
  assert.equal(app.session.workspace, realpathSync(workspace))
  assert.equal(app.session.activePath, 'a.json')
})
