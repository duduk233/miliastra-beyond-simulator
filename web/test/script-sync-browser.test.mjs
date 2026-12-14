import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebServer } from '../server.js'
import { createStudio } from '../../studio/index.js'
import { startTestBrowser } from './browser-helper.mjs'

// Optional real Chromium UI check; no global browser/profile or external samples.
// QXQY_BROWSER=<Chrome/Edge executable> node --test test/script-sync-browser.test.mjs
test('browser buttons save configuration, preview without copying, and explicitly confirm copy', { skip: !process.env.QXQY_BROWSER, timeout: 45000 }, async t => {
  const temp = mkdtempSync(join(tmpdir(), 'qxqy-sync-browser-'))
  const workspace = join(temp, 'workspace')
  const target = join(temp, 'client/default_import_file')
  mkdirSync(join(workspace, 'game'), { recursive: true }); mkdirSync(join(target, 'game'), { recursive: true })
  const studio = createStudio()
  const source = 'local name = "test"\n'.repeat(299) + '-- browser new'
  studio.patch({ op: 'addScript', path: 'game/main.lua', source })
  writeFileSync(join(workspace, 'game.save.json'), JSON.stringify(studio.archiveData()))
  writeFileSync(join(target, 'game/main.lua'), '-- browser old')
  const app = await createWebServer({ workspace, initialPath: 'game.save.json', port: 0 })
  let browser
  t.after(async () => {
    await browser?.close()
    await app.close()
    rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  browser = await startTestBrowser(temp)
  const { send, sessionId, evaluate, wait } = browser
  const click = async text => {
    const result = await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(text)}); if (!b || b.disabled) return false; b.click(); return true })()`)
    assert.equal(result, true, `click ${text}`)
  }
  const fill = (label, value) => evaluate(`(() => { const el = [...document.querySelectorAll('label')].find(e => e.textContent.includes(${JSON.stringify(label)})).querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`)
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const originalFetch = window.fetch
    window.syncTest = { hold: '', counts: {} }
    window.fetch = async (url, options) => {
      const action = String(url).split('/').pop(), body = JSON.parse(options?.body || '{}')
      const key = action === 'script-sync' ? body.action : action
      if (['save', 'preview', 'script-sync-apply'].includes(key)) {
        syncTest.counts[key] = (syncTest.counts[key] || 0) + 1
        if (syncTest.hold === key) await new Promise(resolve => { syncTest.release = resolve })
      }
      return originalFetch(url, options)
    }
  ` }, sessionId)
  await browser.navigate(`${app.url}/editor`)
  await wait(`!!document.querySelector('.qxsim-editor-nav')`)
  assert.equal(await evaluate(`!!document.querySelector('.qxsim-script-sync')`), false)
  await click('服务端逻辑')
  await wait(`!!document.querySelector('.qxsim-server-logic')`)
  assert.equal(await evaluate(`!!document.querySelector('.qxsim-script-sync')`), false)
  await click('Lua 脚本')
  await wait(`!!document.querySelector('.qxsim-script-editor textarea')`)
  const location = `(() => {
    const summary = document.querySelector('.qxsim-script-sync summary')
    if (!summary) return false
    const r = summary.getBoundingClientRect()
    return r.bottom <= document.querySelector('.qxsim-script-page').getBoundingClientRect().top &&
      summary.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2))
  })()`
  await evaluate(`(() => { const input = document.querySelector('.qxsim-script-editor textarea'); input.scrollTop = input.scrollHeight })()`)
  await wait(`document.querySelector('.qxsim-lua-lineno:last-child')?.textContent === '300'`)
  for (const width of [390, 737, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 720, deviceScaleFactor: 1, mobile: false }, sessionId)
    await wait(`innerWidth === ${width} && innerHeight === 720`)
    assert.equal(await evaluate(location), true, `sync is reachable directly above the Lua source at ${width}px`)
  }
  await evaluate(`document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))`)
  const toggle = () => evaluate(`document.querySelector('.qxsim-script-sync summary').click()`)
  const editorHeight = `document.querySelector('.qxsim-script-editor textarea').getBoundingClientRect().height`
  const fullHeight = await evaluate(editorHeight)
  await toggle()
  await wait(`document.querySelector('.qxsim-script-sync').open && ${editorHeight} < ${fullHeight}`)
  assert.equal(await evaluate(`document.querySelector('.qxsim-script-editor textarea').value`), source)
  await fill('项目脚本文件夹', 'game')
  await click('重载')
  await wait(`!!document.querySelector('dialog[open][aria-label="从磁盘重载"]')`)
  await evaluate(`document.querySelector('dialog[open][aria-label="从磁盘重载"] footer button').click()`)
  await wait(`!document.querySelector('dialog[open]') && document.querySelector('[aria-label="项目脚本文件夹"]').value === 'game'`)
  await toggle()
  await wait(`!document.querySelector('.qxsim-script-sync').open && ${editorHeight} === ${fullHeight}`)
  await toggle()
  await wait(`document.querySelector('.qxsim-script-sync').open && document.querySelector('[aria-label="项目脚本文件夹"]')?.value === 'game'`)
  await fill('千星沙箱脚本文件夹', target)
  await fill('游戏里的项目子文件夹', 'game')
  assert.equal(await evaluate(`document.querySelector('[aria-label="复制路径示例"]').innerText.includes(${JSON.stringify(`${target.replaceAll('\\', '/')}/game/main.lua`)})`), true)
  assert.equal(await evaluate(`document.querySelector('[data-quick-start-target="sync-actions"]').disabled`), true)
  assert.equal(await evaluate(`document.getElementById(document.querySelector('[data-quick-start-target="sync-actions"]').getAttribute('aria-describedby')).textContent.includes('保存设置')`), true, 'unavailable action explains what to do first')
  await evaluate(`syncTest.hold = 'save'`)
  await click('保存设置')
  await wait(`document.querySelector('[data-quick-start-target="sync-settings"] [aria-busy=true]')?.textContent === '保存设置'`)
  assert.equal(await evaluate(`document.querySelector('[data-quick-start-target="sync-settings"] [aria-busy=true]').disabled`), true)
  assert.equal(await evaluate(`document.querySelector('[data-quick-start-target="sync-settings"] [aria-busy=true]').classList.contains('primary')`), true)
  await evaluate(`document.querySelector('[data-quick-start-target="sync-settings"] [aria-busy=true]').click()`)
  await wait(`syncTest.counts.save === 1 && typeof syncTest.release === 'function'`)
  await evaluate(`syncTest.hold = ''; syncTest.release()`)
  await wait(`!![...document.querySelectorAll('button')].find(e => e.textContent === '保存存档并查看更新' && !e.disabled)`)
  assert.equal(JSON.parse(readFileSync(join(workspace, 'game.save.json'), 'utf8')).scriptSync.clientImportRoot, target)
  assert.equal(await evaluate(`syncTest.counts.save`), 1, 'saving settings cannot be submitted twice while busy')
  assert.equal(await evaluate(`document.querySelector('[data-quick-start-target="sync-actions"]').classList.contains('primary')`), true)
  await evaluate(`syncTest.hold = 'preview'`)
  await click('保存存档并查看更新')
  await wait(`typeof syncTest.release === 'function' && syncTest.counts.preview === 1`)
  assert.equal(await evaluate(`document.querySelector('[data-quick-start-target="sync-actions"]').getAttribute('aria-busy')`), 'true')
  assert.equal(readFileSync(join(target, 'game/main.lua'), 'utf8'), '-- browser old')
  await evaluate(`document.querySelector('[data-quick-start-target="sync-actions"]').click(); syncTest.hold = ''; syncTest.release()`)
  await wait(`!!document.querySelector('[aria-label="脚本同步确认"]')`)
  assert.equal(await evaluate(`syncTest.counts.preview`), 1)
  assert.equal(await evaluate(`document.querySelector('[data-quick-start-target="sync-confirm"] .primary').textContent`), '确认复制 1 个脚本')
  assert.equal(await evaluate(`document.querySelector('[data-quick-start-target="sync-actions"]').classList.contains('primary')`), false, 'the explicit copy confirmation becomes the main action')
  assert.equal(readFileSync(join(target, 'game/main.lua'), 'utf8'), '-- browser old')
  await click('暂不复制')
  assert.equal(readFileSync(join(target, 'game/main.lua'), 'utf8'), '-- browser old')
  await click('保存存档并查看更新')
  await wait(`!![...document.querySelectorAll('button')].find(e => e.textContent === '确认复制 1 个脚本' && !e.disabled)`)
  await click('重载')
  await wait(`!!document.querySelector('.qxsim-reload-notice') && !document.querySelector('[aria-label="脚本同步确认"]')`)
  assert.equal(readFileSync(join(target, 'game/main.lua'), 'utf8'), '-- browser old', 'reload discards the old plan without copying')
  await toggle()
  await wait(`document.querySelector('.qxsim-script-sync').open && document.querySelector('[aria-label="千星沙箱脚本文件夹"]').value === ${JSON.stringify(target)}`)
  await click('保存存档并查看更新')
  await wait(`!!document.querySelector('[data-quick-start-target="sync-confirm"] .primary:enabled')`)
  await evaluate(`syncTest.hold = 'script-sync-apply'`)
  await click('确认复制 1 个脚本')
  await wait(`syncTest.counts['script-sync-apply'] === 1`)
  assert.equal(await evaluate(`!!document.querySelector('.qxsim-sync-message[aria-busy=true]')`), true, 'copying retains visible progress after the confirmation list closes')
  assert.equal(readFileSync(join(target, 'game/main.lua'), 'utf8'), '-- browser old')
  await evaluate(`syncTest.hold = ''; syncTest.release()`)
  await wait(`document.body.innerText.includes('脚本已复制到千星沙箱')`)
  assert.equal(await evaluate(`document.body.innerText.includes('回到千星沙箱，保存关卡并重新试玩')`), true)
  assert.equal(readFileSync(join(target, 'game/main.lua'), 'utf8'), source)
})
