import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudio } from '../../studio/index.js'
import { createNode } from '../../studio/ui/authoring.js'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'

test('disk reload resolves an externally fixed GUID conflict, protects drafts and never rewrites the save', { skip: !process.env.QXQY_BROWSER, timeout: 60_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'qxqy-reload-'))
  const file = join(directory, 'room.save.json')
  const studio = createStudio()
  const template = studio.archiveData().assets.client.root.children[0]
  const source = `local prefab = ${template.guid}`
  studio.patch({ op: 'addScript', path: 'main.lua', source })
  studio.patch({ op: 'selectAsset', assetType: 'client-control-template' })
  studio.patch({ op: 'setControlGuid', id: template.id, guid: 1073745123 })
  const disk = studio.archiveData()
  writeFileSync(file, JSON.stringify(disk))
  const app = await createWebServer({ workspace: directory, initialPath: 'room.save.json', port: 0 })
  let browser
  t.after(async () => {
    await browser?.close()
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  browser = await startTestBrowser(directory)
  const { evaluate, wait } = browser
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const reload = '.qxsim-toolbar [aria-label="从磁盘重载"]'
  const lua = 'textarea[aria-label="Lua 源码"]'
  const confirm = 'dialog[open][aria-label="从磁盘重载"]'
  await browser.navigate(`${app.url}/editor`)
  await wait(`!!document.querySelector('[aria-label="Lua 索引同步"]')`)

  // An external edit can preserve the same project name, script ID and revision.
  const fixed = 'local prefab = 1073745123'
  disk.assets.scripts[0].source = fixed
  disk.controlGuidChanges = []
  writeFileSync(join(directory, 'main.lua'), fixed)
  writeFileSync(file, JSON.stringify(disk))
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === '全量替换脚本索引').click()`)
  await wait(`document.querySelector('[aria-label="Lua 索引同步问题"]')?.innerText.includes('存档源码与项目文件不同')`)
  await click('[aria-label="Lua 索引同步问题"] button')
  await wait(`!document.querySelector('[aria-label="Lua 索引同步"]') && document.body.innerText.includes('待同步索引 0 项')`)
  await click('button[aria-label="Lua 脚本"]')
  await wait(`document.querySelector('${lua}')?.value === '${fixed}'`)

  await evaluate(`document.querySelector('${lua}').select()`)
  await browser.send('Input.insertText', { text: '-- unsaved' }, browser.sessionId)
  await wait(`!!document.querySelector('[aria-label="保存存档"]')`)
  await click(reload)
  await wait(`!!document.querySelector('${confirm}')`)
  await click(`${confirm} footer button:first-child`)
  await wait(`!document.querySelector('${confirm}')`)
  assert.equal(await evaluate(`document.querySelector('${lua}').value`), '-- unsaved')

  writeFileSync(file, '{')
  await click(reload)
  await wait(`!!document.querySelector('${confirm}')`)
  await click(`${confirm} footer button:last-child`)
  await wait(`!!document.querySelector('${confirm} [role="alert"]')`)
  assert.equal(await evaluate(`document.querySelector('${lua}').value`), '-- unsaved')
  disk.assets.scripts[0].source = '-- from disk'
  writeFileSync(file, JSON.stringify(disk))
  await click(`${confirm} footer button:last-child`)
  await wait(`!document.querySelector('${confirm}') && document.querySelector('${lua}')?.value === '-- from disk'`)
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="保存存档"]')`), false)
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(disk))
  assert.equal(readFileSync(join(directory, 'main.lua'), 'utf8'), fixed)
})

test('server index editor resolves a client autofill collision and persists both mappings', { skip: !process.env.QXQY_BROWSER, timeout: 60_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'qxqy-guid-browser-'))
  const archive = createStudio().archiveData()
  archive.activeAssetType = 'client-control-template'
  archive.assets.server.root.guid = 1073741850 // Existing saves retain the old allocation until explicitly calibrated.
  archive.assets.server.root.children = [createNode('container', { id: 'n1', name: 'Host', guid: 1073742000 })]
  archive.assets.server.selectedId = 'sc1'
  archive.assets.client.root.children = Array.from({ length: 5 }, (_, i) => createNode('keyhint', {
    id: i === 4 ? 'n1' : `hint${i}`, name: i === 4 ? 'SpeedKeyHint' : `Hint${i}`, guid: 1073742100 + i,
  }))
  archive.assets.client.selectedId = 'n1'
  const source = 'local indices = { server = 1073741850, hint = 1073742101 }'
  archive.assets.scripts = [{ guid: 1073742300, path: 'main.lua', source, controlId: 'n1', controlAsset: 'server-control-template' }]
  const folder = 'games/multiple-projects-in-this-workspace/season-03/templates'
  const path = `${folder}/fixture.json`
  mkdirSync(join(directory, folder), { recursive: true })
  writeFileSync(join(directory, path), JSON.stringify(archive))
  const app = await createWebServer({ workspace: directory, port: 0 })
  let browser
  t.after(async () => {
    await browser?.close()
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  browser = await startTestBrowser(directory, ['--window-size=1366,900'])
  const { evaluate, wait } = browser
  await browser.navigate(app.url + '/editor')
  await wait(`!!document.querySelector('[data-quick-start-target="load-archive"]')`)
  assert.equal(await evaluate(`!!document.querySelector('.qxsim-reload')`), false, 'a detached project has no reload target')
  await evaluate(`document.querySelector('[data-quick-start-target="load-archive"]').click()`)
  await wait(`document.querySelector('.qxsim-archives button small')?.textContent === '${path}'`)
  await evaluate(`document.querySelector('.qxsim-archives button').click()`)
  await wait(`document.querySelector('.qxsim-row.active .qxsim-row-label')?.textContent === 'SpeedKeyHint'`)
  const archiveButton = '[data-quick-start-target="load-archive"]'
  assert.equal(await evaluate(`document.querySelector('${archiveButton} strong').innerText`), 'fixture.json')
  assert.ok((await evaluate(`document.querySelector('${archiveButton}').title`)).includes(path))
  await evaluate(`document.querySelector('.qxsim-tabs button:last-child').click()`)
  await wait(`!!document.querySelector('.qxsim-inspector select[aria-label="选择脚本挂载到该控件"]')`)
  assert.equal(await evaluate(`document.querySelector('.qxsim-script-list-row') === null`), true, 'a server-tree mount with the same node ID is not attached to this template')
  await evaluate(`document.querySelector('.qxsim-tabs button:first-child').click()`)
  const sessionId = await evaluate(`document.querySelector('.qxsim').dataset.qxsimSessionId`)
  const call = async (action, body = {}) => {
    const response = await fetch(`${app.url}/editor/api/${action}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, ...body }),
    })
    const result = await response.json()
    assert.equal(response.status, 200, result.error)
    return result.value
  }
  const form = '[data-quick-start-target="control-guid"]'
  const fillIndex = async value => {
    await evaluate(`(() => {
      const input = document.querySelector('${form} input[type="text"]');
      input.focus(); input.select();
    })()`)
    await browser.send('Input.insertText', { text: String(value) }, browser.sessionId)
  }
  const submit = async () => {
    await wait(`document.querySelector('${form} button[type="submit"]')?.disabled === false`)
    await evaluate(`document.querySelector('${form} button[type="submit"]').click()`)
  }
  const selectAsset = async text => {
    await evaluate(`[...document.querySelectorAll('.qxsim-asset-switch button')].find(button => button.textContent === ${JSON.stringify(text)}).click()`)
    await wait(`document.querySelector('.qxsim-asset-switch .active')?.textContent === ${JSON.stringify(text)}`)
  }

  const before = await call('get')
  await fillIndex(1073741853)
  await evaluate(`document.querySelector('${form} input[type="checkbox"]').click()`)
  await submit()
  await wait(`document.querySelector('${form} [role="alert"]')?.textContent.includes('1073741850')`)
  assert.deepEqual(await call('get'), before, 'failed autofill must preserve the complete snapshot')

  await selectAsset('UI控件-服务端')
  await evaluate(`[...document.querySelectorAll('.qxsim-row')].find(row => row.querySelector('.qxsim-row-label')?.textContent === '客户端控件容器').click()`)
  await wait(`document.querySelector('[aria-label="服务端控件索引"]')?.value === '1073741850'`)
  assert.equal(await evaluate(`document.querySelector('${form} input[type="checkbox"]') === null`), true)
  assert.equal(await evaluate(`document.querySelectorAll('.qxsim-tabs button').length`), 1, 'index editing does not allow server script mounts')
  await fillIndex(1073741900)
  await submit()
  await wait(`document.querySelector('${form} button[type="submit"]').disabled && !document.querySelector('${form} input[type="text"]').disabled`)
  assert.equal((await call('get')).inspector.guid, 1073741900)

  for (const width of [1280, 1024, 390, 737]) {
    await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 696, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
    assert.deepEqual(await evaluate(`(() => {
      const buttons = document.querySelectorAll('.qxsim-toolbar button,.qxsim-toolbar-center :is(button,select)')
      return [...buttons].filter(el => {
        const r = el.getBoundingClientRect()
        return r.width && !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      }).map(el => el.title || el.textContent)
    })()`), [], `long path cannot cover toolbar actions at ${width}px`)
    assert.equal(await evaluate(`((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth)(document.querySelector('${archiveButton} strong'))`), true)
  }
  await evaluate(`document.querySelector('.qxsim-guid-link').click()`)
  await wait(`document.querySelector('[aria-label="客户端控件索引"]')?.value === '1073742104'`)
  assert.equal(await evaluate(`(() => { const el = document.querySelector('${form} input[type="checkbox"]'); const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) === el })()`), true)
  assert.equal(await evaluate(`document.querySelector('${form} input[type="checkbox"]').checked`), false)
  await fillIndex(1073741853)
  await evaluate(`document.querySelector('${form} input[type="checkbox"]').click()`)
  await submit()
  await wait(`!document.querySelector('${form} input[type="checkbox"]').checked && !document.querySelector('${form} input[type="text"]').disabled`)
  const calibrated = await call('get')
  assert.deepEqual(calibrated.tree.map(row => row.guid), [1073741849, 1073741850, 1073741851, 1073741852, 1073741853])
  assert.equal(calibrated.controlGuidChanges.length, 6)
  assert.deepEqual(calibrated.controlGuidChanges.map(row => [row.oldGuid, row.newGuid]), [
    [1073741850, 1073741900], [1073742100, 1073741849], [1073742101, 1073741850],
    [1073742102, 1073741851], [1073742103, 1073741852], [1073742104, 1073741853],
  ])
  assert.equal(calibrated.scripts[0].source, source, 'changing indices records pending Lua work')

  await evaluate(`document.querySelector('[data-quick-start-target="save"]').click()`)
  await wait(`document.querySelector('[aria-label="保存到工作区"]') !== null`)
  await evaluate(`document.querySelector('[aria-label="保存到工作区"] button[type="submit"]').click()`)
  await wait(`document.querySelector('[aria-label="保存到工作区"]') === null`)
  const saved = JSON.parse(readFileSync(join(directory, path), 'utf8'))
  assert.equal(saved.assets.server.root.guid, 1073741900)
  assert.deepEqual(saved.assets.client.root.children.map(node => node.guid), [1073741849, 1073741850, 1073741851, 1073741852, 1073741853])
  assert.deepEqual(saved.controlGuidChanges, calibrated.controlGuidChanges)

  await selectAsset('UI控件-服务端')
  await evaluate(`(() => { const select = document.querySelector('.qxsim-language'); select.value = 'en'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`)
  await wait(`document.querySelector('[aria-label="Server Control Index"]')?.value === '1073741900'`)
})
