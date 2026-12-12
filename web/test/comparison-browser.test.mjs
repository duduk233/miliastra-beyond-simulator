import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudio } from '../../studio/index.js'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'

test('comparison pins A, edits B, restores one axis or the layout and resets on archive load', { skip: !process.env.QXQY_BROWSER, timeout: 60_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'qxqy-compare-'))
  const studio = createStudio()
  const { selectedId, boxes, canvas } = studio.get()
  const before = boxes.find(box => box.id === selectedId)
  studio.patch({ op: 'set', id: selectedId, key: 'posX', value: 250 })
  writeFileSync(join(directory, 'another.json'), JSON.stringify(studio.archiveData()))
  const app = await createWebServer({ workspace: directory, port: 0 })
  let browser
  t.after(async () => {
    await browser?.close()
    await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  browser = await startTestBrowser(directory, ['--window-size=1366,900'])
  const { evaluate, wait } = browser
  const click = selector => evaluate(`document.querySelector('${selector}').click()`)
  const axis = key => `Number(document.querySelector('.qxsim-axis.${key}').closest('label').querySelector('input').value)`
  const mouse = (type, x, y) => browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, browser.sessionId)
  await browser.navigate(app.url + '/editor')
  await wait(`document.querySelector('.qxsim-stage')?.clientWidth > 100`)
  await click('.qxsim-compare-bar button')
  await wait(`!!document.querySelector('.qxsim-duo[data-layout=current]')`)
  const stage = await evaluate(`document.querySelector('.qxsim-stage').getBoundingClientRect().toJSON()`)
  const x = stage.left + before.posX * stage.width / canvas.width, y = stage.bottom - before.posY * stage.height / canvas.height
  await mouse('mousePressed', x, y)
  await mouse('mouseMoved', x + 45, y + 30)
  await mouse('mouseReleased', x + 45, y + 30)
  await wait(`document.querySelectorAll('.qxsim-restore-fields button').length === 2`)
  assert.equal(await evaluate(axis('x')), Math.round(before.posX + 45 * canvas.width / stage.width))
  const movedY = await evaluate(axis('y'))
  assert(movedY < before.posY)
  await click('[aria-label="分割对照"]')
  await wait(`!!document.querySelector('.qxsim-splitter')`)
  const positions = await evaluate(`[...document.querySelectorAll('.qxsim-duo [data-control-id="${selectedId}"]')].map(el => parseFloat(el.style.left))`)
  assert.equal(positions[0], before.left / canvas.width * 100)
  assert(positions[1] > positions[0])
  await evaluate(`document.querySelector('.qxsim-splitter').focus()`)
  await browser.key('ArrowRight', 'ArrowRight')
  assert.equal(await evaluate(`document.querySelector('.qxsim-splitter').ariaValueNow`), '51')
  await click('.qxsim-restore-fields button')
  await wait(`${axis('x')} === ${before.posX} && document.querySelectorAll('.qxsim-restore-fields button').length === 1`)
  assert.equal(await evaluate(axis('y')), movedY)
  await click('[aria-label="还原位置、大小和画布显隐"]')
  await wait(`${axis('y')} === ${before.posY} && !document.querySelector('.qxsim-restore-fields')`)
  await click('[data-quick-start-target="load-archive"]')
  await wait(`!!document.querySelector('.qxsim-archives button')`)
  await click('.qxsim-archives button')
  await wait(`!!document.querySelector('.qxsim-picker footer .primary')`)
  await click('.qxsim-picker footer .primary')
  await wait(`${axis('x')} === 250 && !document.querySelector('.qxsim-duo')`)
  await click('.qxsim-compare-bar button')
  await wait(`!!document.querySelector('.qxsim-duo[data-layout=current]')`)
  assert.equal(await evaluate(`document.querySelector('[aria-label="还原位置、大小和画布显隐"]').disabled`), true)
})
