import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createWebServer } from '../server.js'
import { exportFixture } from '../../studio/test/fixtures/partial-export.js'
import { importGia, importScriptGia } from '../../studio/gia/codec.js'
import { startTestBrowser } from './browser-helper.mjs'

async function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'qxqy-export-'))
  writeFileSync(join(directory, 'fixture.save.json'), JSON.stringify(exportFixture().archiveData()))
  const app = await createWebServer({ workspace: directory, initialPath: 'fixture.save.json', port: 0 })
  const env = { directory, app, browser: null }
  t.after(async () => {
    await env.browser?.close()
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  return env
}

test('Web exports selected client subtrees without changing editor state', async t => {
  const { app } = await setup(t)
  const call = async (action, body = {}) => {
    const response = await fetch(app.url + '/editor/api/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 'export-test', ...body }) })
    return { status: response.status, ...await response.json() }
  }
  const before = (await call('get')).value
  const choices = (await call('export-list')).value
  const args = { controlIds: ['image', 'b'], expectedRevision: choices.revision }
  const preview = (await call('export-preview', args)).value
  assert.deepEqual(preview.selection.controlIds, ['image', 'b'])
  const exported = (await call('export', { format: 'gia-partial', ...args })).value
  assert.deepEqual(importGia(Buffer.from(exported.data, 'base64')).project.root.children.map(node => node.name), ['Badge', 'Other'])
  assert.deepEqual((await call('get')).value, before)
  assert.equal((await call('export', { format: 'gia-partial', controlIds: [] })).status, 400)
})

test('changed export spans both trees and Lua, compares with open even after saving and rejects stale choices', async t => {
  const { app } = await setup(t)
  const call = async (action, body = {}) => {
    const result = await fetch(app.url + '/editor/api/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 'edits', ...body }) })
    const { ok, value, error } = await result.json()
    if (!ok) throw new Error(error)
    return value
  }
  const format = 'gia-changes', list = () => call('export-list', { format })
  let snap = await call('get')
  const edit = async op => { snap = await call('patch', { op: { ...op, expectedRevision: snap.version } }) }
  const original = snap.root.children[0].children[0].text
  const text = value => edit({ op: 'set', id: 'n2', key: 'text', value })
  await text('test'); await text(original)
  assert.deepEqual((await list()).rows, [])
  await text('HUD')
  await edit({ op: 'selectAsset', assetType: 'client-control-template' })
  await edit({ op: 'set', id: 'image', key: 'name', value: 'New badge' })
  const stale = await list()
  await edit({ op: 'updateScript', id: '1073744101', source: 'print(42)' })
  await edit({ op: 'removeScript', id: '1073744102' })
  await call('save', { path: 'edits.save.json', expectedRevision: snap.version })
  const { rows, revision } = await list()
  assert.deepEqual(rows.map(row => [row.id, row.change]), [['server:n2', 'modified'], ['client:image', 'modified'], ['scripts:1073744101', 'modified'], ['scripts:1073744102', 'deleted']])
  assert.ok(rows.at(-1).disabled)
  const pack = (changeIds, expectedRevision = revision) => call('export', { format, changeIds, expectedRevision })
  await assert.rejects(pack(['client:image'], stale.revision), /revision conflict/)
  await assert.rejects(pack(['scripts:1073744102']), /失效/)
  await assert.rejects(pack([]), /至少/)
  const before = await call('get')
  const result = await pack(rows.slice(0, 3).map(row => row.id))
  assert.equal(result.files, undefined)
  const mixed = importGia(Buffer.from(result.data, 'base64'))
  assert.deepEqual(mixed.project.root.children[0].children.map(n => n.text), ['HUD'])
  assert.deepEqual(mixed.clientProject.root.children[0].children.map(n => n.name), ['New badge'])
  assert.deepEqual(mixed.clientProject.root.children[0].children[0].scriptMappingIds, [1073744101])
  assert.deepEqual(mixed.scripts.map(s => s.source), ['print(42)'])
  const onlyScript = await pack(['scripts:1073744101'])
  assert.deepEqual(importScriptGia(Buffer.from(onlyScript.data, 'base64')).scripts.map(s => s.path), ['badge.lua'])
  const onlyClient = importGia(Buffer.from((await pack(['client:image'])).data, 'base64'))
  assert.deepEqual(onlyClient.project.root.children[0].children[0].scriptMappingIds, [])
  assert.deepEqual(await call('get'), before)
  await call('load-archive', { path: 'edits.save.json' })
  assert.deepEqual((await list()).rows, [])
})

test('browser inspector export and partial-combination dialog preview/check/download selected controls', { skip: !process.env.QXQY_BROWSER, timeout: 60000 }, async t => {
  const env = await setup(t)
  const browser = env.browser = await startTestBrowser(env.directory)
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.exportDownloads=[];
    const blobs=new Map(),create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=function(blob){const url=create(blob);blobs.set(url,blob);return url};
    HTMLAnchorElement.prototype.click=function(){if(this.download){const name=this.download;blobs.get(this.href).arrayBuffer().then(b=>exportDownloads.push({name,bytes:Array.from(new Uint8Array(b))}));}};
  ` }, browser.sessionId)
  await browser.navigate(env.app.url + '/editor')
  await browser.wait(`!!document.querySelector('.qxsim-asset-switch')`)
  const click = async text => {
    const found = await browser.evaluate(`(() => { const b=[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(text)});if(!b||b.disabled)return false;b.click();return true})()`)
    assert.equal(found, true, text)
  }
  await click('UI控件-客户端')
  await browser.wait(`!!document.querySelector('.qxsim-export-single')`)
  await browser.evaluate(`document.querySelector('.qxsim-export-single').click()`)
  await browser.wait('exportDownloads.length===1')
  let downloaded = await browser.evaluate('exportDownloads[0]')
  assert.deepEqual(importGia(Buffer.from(downloaded.bytes)).project.root.children.map(node => node.name), ['Card'])
  await click('导出')
  await click('部分组合导出')
  await browser.wait(`!!(document.querySelector('.qxsim-export-dialog')?.open && document.querySelector('[data-export-preview-id="a"]'))`)
  await browser.evaluate(`document.querySelector('[aria-label="导出 Card"]').click();document.querySelector('[aria-label="导出 Badge"]').click();document.querySelector('[aria-label="导出 Other"]').click();document.querySelector('[aria-label="预览 Badge"]').click()`)
  await browser.wait(`!!document.querySelector('[data-export-preview-id="image"] [data-control-id="image"]')`)
  assert.equal(await browser.evaluate(`document.querySelector('.qxsim-export-preview [data-control-id="image"]').style.background.includes('255, 0, 0')`), true)
  if (process.env.QXQY_EXPORT_SCREENSHOT) {
    const image = await browser.send('Page.captureScreenshot', { format: 'png' }, browser.sessionId)
    writeFileSync(process.env.QXQY_EXPORT_SCREENSHOT, Buffer.from(image.data, 'base64'))
  }
  await browser.evaluate(`(() => {const d=document.querySelector('.qxsim-export-dialog');[...d.querySelectorAll('button')].find(b=>b.textContent==='导出 GIA').click()})()`)
  await browser.wait('exportDownloads.length===2')
  downloaded = await browser.evaluate('exportDownloads[1]')
  assert.deepEqual(importGia(Buffer.from(downloaded.bytes)).project.root.children.map(node => node.name), ['Badge', 'Other'])
  await browser.wait(`!document.querySelector('.qxsim-export-dialog')`)
  // Reopen and cancel via the actual dialog Escape path.
  await click('导出')
  await click('部分组合导出')
  await browser.wait(`document.querySelector('.qxsim-export-dialog')?.open`)
  await browser.key('Escape', 'Escape')
  await browser.wait(`!document.querySelector('.qxsim-export-dialog')`)
  assert.equal(await browser.evaluate(`document.querySelector('.qxsim-row.active .qxsim-row-label').textContent`), 'Card')
  // Ordinary child controls have the same inspector shortcut; no promotion of
  // the live authoring tree is required.
  await browser.evaluate(`[...document.querySelectorAll('.qxsim-row')].find(row=>row.querySelector('.qxsim-row-label').textContent==='Badge').click()`)
  await browser.wait(`document.querySelector('.qxsim-row.active .qxsim-row-label').textContent==='Badge'`)
  await browser.evaluate(`document.querySelector('.qxsim-export-single').click()`)
  await browser.wait('exportDownloads.length===3')
  downloaded = await browser.evaluate('exportDownloads[2]')
  assert.deepEqual(importGia(Buffer.from(downloaded.bytes)).project.root.children.map(node => node.name), ['Badge'])
  await click('导出'); await click('仅已改动项导出')
  await browser.wait(`document.querySelector('.qxsim-export-empty')?.textContent.includes('没有控件或脚本改动')`)
  assert.equal(await browser.evaluate(`document.querySelector('.qxsim-export-dialog .primary').disabled`), true)
  await browser.key('Escape', 'Escape')
  await browser.wait(`!document.querySelector('.qxsim-export-dialog')`)
  await browser.evaluate(`(async()=>{
    const sessionId=sessionStorage.getItem('qxqy-editor-session')
    const api=async(action,op)=> (await (await fetch('/editor/api/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId,op})})).json()).value
    let state=await api('get')
    for(const op of [{op:'set',id:'image',key:'name',value:'Star'},{op:'set',id:'b',key:'name',value:'Skip'},{op:'updateScript',id:'1073744101',source:'return 42'}]) state=await api('patch',{...op,expectedRevision:state.version})
  })()`)
  await click('导出'); await click('仅已改动项导出')
  await browser.wait(`!!document.querySelector('[aria-label="导出 Star"]')`)
  await browser.evaluate(`document.querySelector('[aria-label="导出 Skip"]').click()`)
  assert.equal(await browser.evaluate(`document.querySelector('[data-category=client] input').indeterminate`), true)
  await browser.evaluate(`document.querySelector('[data-category=client] button').click()`)
  await browser.wait(`!document.querySelector('[aria-label="导出 Star"]')`)
  await browser.evaluate(`document.querySelector('[data-category=scripts] input').click()`)
  await browser.wait(`!document.querySelector('[aria-label="导出 badge.lua"]').checked`)
  await browser.evaluate(`document.querySelector('[data-category=scripts] input').click();document.querySelector('[aria-label="预览 badge.lua"]').click()`)
  await browser.wait(`document.querySelector('.qxsim-export-preview pre')?.textContent==='return 42'`)
  await click('导出 GIA')
  await browser.wait(`exportDownloads.length===4 && !document.querySelector('.qxsim-export-dialog')`)
  const mixed = importGia(Buffer.from(await browser.evaluate('exportDownloads[3].bytes')))
  assert.deepEqual(mixed.project.root.children.map(n => n.name), ['Card'])
  assert.deepEqual(mixed.project.root.children[0].children.map(n => n.name), ['Star'])
  assert.deepEqual(mixed.scripts.map(s => s.path), ['badge.lua'])
  await browser.navigate(env.app.url + '/editor')
  await browser.wait(`!!document.querySelector('.qxsim-export-single')`)
  // English UI keeps the same functionality and preserves authored names.
  await browser.evaluate(`(() => {const s=document.querySelector('.qxsim-language');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await browser.wait(`document.querySelector('.qxsim-export-single').textContent==='Export This Control'`)
  await click('Export')
  await click('Export Selected Controls')
  await browser.wait(`!!document.querySelector('[aria-label="Export Selected Controls"]')`)
  await browser.wait(`!!document.querySelector('[aria-label="Preview Star"]')`)
  assert.equal(await browser.evaluate(`document.querySelector('.qxsim-export-row.active strong').textContent`), 'Star')
})
