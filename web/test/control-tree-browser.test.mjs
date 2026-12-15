import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudio } from '../../studio/index.js'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'

test('control tree folds locally, keeps nested state per asset and reveals a search hit', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'qxqy-tree-browser-'))
  const studio = createStudio()
  const { selectedId, root } = studio.get()
  const host = root.children[0]
  for (let i = 0; i < 25; i++) studio.patch({ op: 'add', parentId: host.id, kind: 'textbox', name: `Entry-${i}` })
  const { tree } = studio.patch({ op: 'select', id: selectedId })
  const target = tree.at(-1).name
  writeFileSync(join(directory, 'fixture.save.json'), JSON.stringify(studio.archiveData()))
  const app = await createWebServer({ workspace: directory, initialPath: 'fixture.save.json', port: 0 })
  let browser
  t.after(async () => {
    await browser?.close()
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  browser = await startTestBrowser(directory, ['--window-size=1366,900'])
  const { evaluate, wait } = browser
  await browser.navigate(`${app.url}/editor`)
  await wait(`!!document.querySelector('button.qxsim-chevron')`)
  const sessionId = await evaluate(`document.querySelector('.qxsim').dataset.qxsimSessionId`)
  const state = async () => {
    const response = await fetch(`${app.url}/editor/api/get`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId }) })
    const { value: snap } = await response.json()
    const boxes = await evaluate(`[...document.querySelectorAll('.qxsim-box[data-control-id]')].map(el => el.dataset.controlId)`)
    return { selectedId: snap.selectedId, version: snap.version, dirty: snap.storage.dirty, boxes }
  }
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const toggle = async (index, expanded) => {
    const button = `document.querySelectorAll('button.qxsim-chevron')[${index}]`
    await evaluate(`${button}.click()`)
    await wait(`${button}?.getAttribute('aria-expanded') === '${expanded}'`)
  }
  const search = async () => {
    await evaluate(`document.querySelector('.qxsim-search input').focus()`)
    await browser.send('Input.insertText', { text: target }, browser.sessionId)
    await wait(`document.querySelector('.qxsim-row-label')?.textContent === ${JSON.stringify(target)}`)
  }
  const switchAsset = async index => {
    const button = `.qxsim-asset-switch button:nth-child(${index})`
    await click(button)
    await wait(`!!document.querySelector('${button}.active')`)
  }

  const before = await state()
  assert.equal(before.dirty, false)
  assert.ok(before.boxes.includes(selectedId))
  assert.equal(await evaluate(`!!document.querySelector('.qxsim-row.active button.qxsim-chevron')`), false)
  await toggle(1, false)
  await toggle(0, false)
  await toggle(0, true)
  await wait(`document.querySelectorAll('.qxsim-row').length === 2`)
  assert.deepEqual(await state(), before)

  // The server host and the first client template share an ID but not their fold state.
  await switchAsset(2)
  assert.equal(await evaluate(`document.querySelector('button.qxsim-chevron').ariaExpanded`), 'true')
  await toggle(0, false)
  await switchAsset(1)
  await search()
  await click('.qxsim-search button')
  await wait(`document.querySelectorAll('.qxsim-row').length === 2`)
  await search()
  await click('.qxsim-row')
  await wait(`!!document.querySelector('.qxsim-row.active')`)
  await click('.qxsim-search button')
  await wait(`document.querySelectorAll('.qxsim-row').length === ${tree.length}`)
  assert.equal(await evaluate(`(() => {
    const row = document.querySelector('.qxsim-row.active').getBoundingClientRect()
    const list = document.querySelector('.qxsim-tree-scroll').getBoundingClientRect()
    return row.top >= list.top && row.bottom <= list.bottom
  })()`), true, 'clearing search scrolls the revealed selection into view')

  await switchAsset(2)
  await wait(`document.querySelector('button.qxsim-chevron')?.ariaExpanded === 'false'`)
  await switchAsset(1)
  const selected = await state()
  await click('.qxsim-tree-toggle-all')
  await wait(`document.querySelectorAll('.qxsim-row').length === 1`)
  await click('.qxsim-tree-toggle-all')
  await wait(`document.querySelectorAll('.qxsim-row').length === ${tree.length}`)
  assert.deepEqual(await state(), selected)
})
