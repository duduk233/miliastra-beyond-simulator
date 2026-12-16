import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebServer } from '../server.js'
import { createStudio } from '../../studio/index.js'
import { startTestBrowser } from './browser-helper.mjs'

test('preview and shared play pages deliver keys, honor toggles and release pointer transactions on focus/view changes', {
  skip: !process.env.QXQY_BROWSER, timeout: 90_000,
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'qxqy-key-input-'))
  const studio = createStudio()
  const bindings = [
    ['0', 'Digit0', 'CraftspersonKey10'], ['j', 'KeyY', 'CraftspersonKey19'],
    ['F5', 'F5', 'CraftspersonKey23'], [',', 'Comma', 'CraftspersonKey33'],
    [' ', 'Space', 'JumpKey'], ['f', 'KeyF', 'InteractKey'],
    ['e', 'KeyE', 'CharacterSkill1Key'], ['q', 'KeyQ', 'CharacterSkill2Key'],
    ['r', 'KeyR', 'CharacterSkill3Key'], ['t', 'KeyT', 'CharacterSkill4Key'],
  ]
  const names = [...bindings.map(([, , name]) => name), 'MoveForwardKey', 'NormalAttackKey', 'SprintKey']
  studio.patch({ op: 'addScript', path: 'keys.lua', controlId: 'n1', controlAsset: 'server-control-template', source: `
function OnStart()
  script.object.showCursor = true
  for _, key in ipairs({${names.map(name => JSON.stringify('Keyboard' + name)).join(',')}}) do
    for _, phase in ipairs({'Down', 'Up'}) do
      local name = key .. phase
      script.object:AddKeyEventListener(Enum.KeyEventType[name], function() print(name) end)
    end
  end
  local button = script.object:FindChild('预设按钮')
  for _, phase in ipairs({'Down', 'Up', 'Click', 'BeginDrag', 'EndDrag'}) do
    button:AddCursorEventListener(Enum.CursorEventType['Cursor' .. phase], function() print('cursor-' .. phase) end)
  end
end` })
  writeFileSync(join(directory, 'keys.save.json'), JSON.stringify(studio.archiveData()))
  const app = await createWebServer({ workspace: directory, initialPath: 'keys.save.json', port: 0 })
  let browser
  t.after(async () => {
    await browser?.close(); await app.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  browser = await startTestBrowser(directory)
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
  for (const editor of [false, true]) {
    const endpoint = editor ? '/editor/api/play' : '/api/play'
    const doc = editor ? 'document' : `document.querySelector('iframe').contentDocument`
    const scope = code => code.replaceAll('document.', doc + '.')
    const evaluate = code => browser.evaluate(scope(code))
    const wait = code => browser.wait(scope(code))
    const surface = '#stage'
    const button = '#keyInput'
    const api = async (action, args = {}) => {
      const envelope = await (await fetch(app.url + endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 'key-probe', action, args }) })).json()
      assert.equal(envelope.ok, true, JSON.stringify(envelope))
      return envelope.value
    }
    await browser.navigate(app.url + (editor ? '/editor/play#key-probe' : '/'))
    if (editor) {
      await wait(`document.querySelector('#state').textContent.includes('试玩运行中')`)
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
      const toolbar = await evaluate(`['#keyInput','#close'].map(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth}})`)
      assert.ok(toolbar.every(rect => rect.left >= 0 && rect.right <= rect.width), JSON.stringify(toolbar))
    }
    else {
      await browser.wait(`!!document.querySelector('.qxsim-play:enabled')`)
      await browser.evaluate(`document.querySelector('.qxsim-play').click()`)
      await wait(`document.querySelector('#state').textContent.includes('试玩运行中')`)
      const stage = await evaluate(`(async () => {
        const viewport = document.querySelector('#stage');
        let writes = 0;
        const observer = new MutationObserver(rows => { writes += rows.length });
        observer.observe(viewport, { attributes: true, attributeFilter: ['style'] });
        const first = document.querySelector('#frame').textContent;
        await new Promise(resolve => setTimeout(resolve, 250));
        observer.disconnect();
        return { writes, first, last: document.querySelector('#frame').textContent,
          width: viewport.getBoundingClientRect().width };
      })()`)
      assert.notEqual(stage.first, stage.last, 'live frames must continue while the viewport stays fixed')
      assert.equal(stage.writes, 0, 'animation frames must not rewrite stage layout')
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
      await wait(`document.querySelector('#stage').getBoundingClientRect().width < ${stage.width}`)
    }
    const focus = () => evaluate(`document.querySelector('${surface}').tabIndex=0; document.querySelector('${surface}').focus()`)
    const logs = async () => (await api('get')).logs.map(row => row.text)
    const until = async predicate => {
      for (let i = 0; i < 100; i++) { if (predicate(await logs())) return; await new Promise(resolve => setTimeout(resolve, 30)) }
      assert.fail(JSON.stringify(await logs()))
    }
    await focus()
    for (const [key, code, name] of bindings) {
      await browser.key(key, code)
      await until(rows => rows.includes(`Keyboard${name}Down`) && rows.includes(`Keyboard${name}Up`))
    }
    assert.equal(await evaluate('document.readyState'), 'complete', 'F5 must reach Lua instead of reloading')
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW' }, browser.sessionId)
    await until(rows => rows.includes('KeyboardMoveForwardKeyDown'))
    await evaluate(`document.querySelector('${button}').click()`)
    await until(rows => rows.includes('KeyboardMoveForwardKeyUp'))
    assert.equal(await evaluate(`document.querySelector('${button}').getAttribute('aria-pressed')`), 'false')
    const before = (await logs()).filter(row => row.startsWith('Keyboard')).length
    await browser.key('j', 'KeyJ')
    const rect = await evaluate(`(() => {
      const stage = document.querySelector('${surface}')
      const r = stage.getBoundingClientRect(), frame = stage.ownerDocument.defaultView.frameElement?.getBoundingClientRect()
      return { x:r.left+r.width/2+(frame?.left || 0), y:r.top+r.height/2+(frame?.top || 0) }
    })()`)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await browser.send('Input.dispatchMouseEvent', { type, ...rect, button: 'left', clickCount: 1 }, browser.sessionId)
    }
    await until(rows => rows.includes('cursor-Click'))
    assert.equal((await logs()).filter(row => row.startsWith('Keyboard')).length, before)
    await evaluate(`document.querySelector('${button}').click()`)
    await focus()
    for (const type of ['mousePressed', 'mouseReleased']) {
      await browser.send('Input.dispatchMouseEvent', { type, ...rect, button: 'right', clickCount: 1 }, browser.sessionId)
    }
    await until(rows => rows.includes('KeyboardSprintKeyUp'))
    const cursorLogs = rows => rows.filter(row => row.startsWith('cursor-'))
    const mouse = (type, x = rect.x) => browser.send('Input.dispatchMouseEvent', { type, x, y: rect.y,
      button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, browser.sessionId)
    for (const reason of ['focus', 'view']) {
      await focus()
      const start = cursorLogs(await logs()).length
      await mouse('mousePressed')
      await mouse('mouseMoved', rect.x + 15)
      await until(rows => cursorLogs(rows).slice(start).includes('cursor-BeginDrag'))
      if (reason === 'focus') await evaluate(`document.querySelector('${button}').focus()`)
      else await evaluate(`document.querySelector('[data-view="log"]').click()`)
      await until(rows => cursorLogs(rows).slice(start).includes('cursor-EndDrag'))
      await mouse('mouseReleased', rect.x + 15) // late native capture/up cannot click after cancel
      assert.deepEqual(cursorLogs(await logs()).slice(start), ['cursor-Down', 'cursor-BeginDrag', 'cursor-Up', 'cursor-EndDrag'])
      if (reason === 'view') await evaluate(`document.querySelector('[data-view="play"]').click()`)
      await focus()
      await mouse('mousePressed'); await mouse('mouseReleased')
      await until(rows => cursorLogs(rows).slice(start).includes('cursor-Click'))
      assert.equal(cursorLogs(await logs()).slice(start).filter(row => row === 'cursor-Up').length, 2)
    }
    if (editor) {
      await evaluate(`document.querySelector('[data-view="log"]').click(); document.querySelector('#caseAsserts').focus()`)
      const count = (await logs()).length
      await browser.key('j', 'KeyJ')
      await new Promise(resolve => setTimeout(resolve, 100))
      assert.equal((await logs()).length, count, 'typing in the log editor must not drive the game')
    }
    assert.equal((await api('get')).logs.some(row => row.level === 'lua-error'), false)
    await api('stop')
  }
})
