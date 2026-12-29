import test from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../../studio/index.js'
import { browserFixture } from './browser-fixture.mjs'

test('a real browser drag keeps its original Hit through a reference switch and records the actual callback batches', {
  skip: !process.env.QXQY_BROWSER, timeout: 45_000,
}, async t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  studio.patch({ op:'addScript', path:'switch.lua', controlId:'n1', controlAsset:'server-control-template', source:`
    local tick=0
    function OnStart()
      script:EnableUpdate(true)
      local root=script.object
      local gate=assert(root:FindChild('GroupRef/Group'))
      local ref=assert(root:GetChild('HitRef'))
      local area=assert(ref:GetChild('Hit'))
      local button=assert(root:GetChild('预设按钮'))
      root.showCursor=false
      gate.showCursor=true
      ref:SetAsLastSibling()
      ref:SetVisible(true)
      -- Its outer edges extend into the non-interactive margins of the stage.
      area:SetSizeDelta(2000,1300)
      area.raycastTarget=true
      button:SetSizeDelta(360,180)
      for name,object in pairs({A=area,B=button}) do
        for _,kind in ipairs({'Down','Up','Click','Enter','Exit','BeginDrag','Drag','EndDrag'}) do
          object:AddCursorEventListener(Enum.CursorEventType['Cursor'..kind],function(e)
            print(name..kind,tick,e.dragging,string.format('%.3f,%.3f',e:GetUIPos()),string.format('%.3f,%.3f',e:GetPressUIPos()))
          end)
        end
      end
      root:AddKeyEventListener(Enum.KeyEventType.KeyboardMoveForwardKeyDown,function() ref:SetVisible(false) end)
      root:AddKeyEventListener(Enum.KeyEventType.KeyboardMoveBackwardKeyDown,function() ref:SetActive(false) end)
      root:AddKeyEventListener(Enum.KeyEventType.KeyboardMoveLeftKeyDown,function() area:SetActive(false) end)
      root:AddKeyEventListener(Enum.KeyEventType.KeyboardMoveRightKeyDown,function()
        ref:SetActive(true); ref:SetVisible(true); area:SetActive(true)
      end)
      root:AddKeyEventListener(Enum.KeyEventType.KeyboardJumpKeyDown,function() gate.showCursor=false end)
    end
    function OnUpdate() tick=tick+1 end` })
  const { app, browser } = await browserFixture(t, { studio })
  const sessionId = 'switch-test', probe = {x:800,y:450}
  const api = async (action,args = {}) => {
    const response = await fetch(`${app.url}/editor/api/play`, { method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({sessionId, action, args}) })
    const envelope = await response.json()
    assert.equal(envelope.ok,true,envelope.error)
    return envelope.value
  }
  const phases = state => state.logs.map(row => row.text.split('\t')[0])
  const until = async (phase, from = 0) => {
    let state
    for (let i=0; i<100; i++) {
      state = await api('get',{probe, compact:true})
      if (typeof phase === 'function' ? phase(state) : phases(state).slice(from).includes(phase)) return state
      await new Promise(resolve => setTimeout(resolve,30))
    }
    assert.fail(JSON.stringify(state.logs))
  }
  await browser.send('Emulation.setDeviceMetricsOverride', { width:1280,height:900,deviceScaleFactor:1,mobile:false }, browser.sessionId)
  await browser.navigate(`${app.url}/editor/play#${sessionId}`)
  await browser.wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  const point = await browser.evaluate(`(() => {
    const stage=document.querySelector('#stage'); stage.tabIndex=0; stage.focus()
    const r=document.querySelector('#cv').getBoundingClientRect()
    return { x:r.left+r.width/2, y:r.top+r.height/2, top:r.top, bottom:r.bottom, left:r.left, right:r.right, width:r.width, height:r.height }
  })()`)
  const mouse = (type, dx, held) => browser.send('Input.dispatchMouseEvent', { type, x:point.x+dx, y:point.y,
    button:type==='mouseMoved' && !held ? 'none' : 'left', buttons:held ? 1 : 0, clickCount:1 }, browser.sessionId)
  await mouse('mouseMoved',0,false)
  const start = await until('AEnter')
  assert.equal(start.probe.cursor.enabledBy.parent.name,'GroupRef')
  await mouse('mousePressed',0,true)
  await mouse('mouseMoved',25,true)
  await until('ADrag')
  await browser.key('w','KeyW')
  const switched = await until('BEnter')
  assert.equal(switched.probe.target.targetName,'预设按钮')
  assert.equal(switched.probe.cursor.hover.name,'预设按钮')
  assert.equal(switched.probe.cursor.capture.name,'Hit')
  await mouse('mouseMoved',40,true)
  await mouse('mouseReleased',40,false)
  const outside = await until('AEndDrag')
  assert.deepEqual(phases(outside), ['AEnter','ADown','ABeginDrag','ADrag','AExit','BEnter','ADrag','AUp','AEndDrag'])
  assert.equal(outside.probe.cursor.capture,null)

  // A disabled reference suppresses callbacks. If restored while still held,
  // its original child can resume and receive Up, Click and EndDrag, in order.
  await browser.key('d','KeyD')
  const shown = await until('AEnter',outside.logs.length)
  await mouse('mousePressed',40,true)
  await mouse('mouseMoved',0,true)
  await until('ADrag',shown.logs.length)
  await browser.key('s','KeyS')
  const disabled = await until('BEnter',shown.logs.length)
  assert.equal(disabled.probe.cursor.capture.id,switched.probe.cursor.capture.id)
  assert.equal(disabled.probe.cursor.capture.activeInHierarchy,false)
  assert.equal(disabled.probe.cursor.hover.name,'预设按钮')
  await mouse('mouseMoved',20,true)
  await browser.key('d','KeyD')
  const restored = await until('AEnter',disabled.logs.length)
  assert.equal(restored.probe.cursor.capture.activeInHierarchy,true)
  assert.equal(restored.probe.cursor.dragging,true)
  await mouse('mouseMoved',40,true)
  await mouse('mouseReleased',40,false)
  const clicked = await until('AEndDrag',restored.logs.length)
  assert.deepEqual(phases(clicked).slice(outside.logs.length),['BExit','AEnter','ADown','ABeginDrag','ADrag',
    'BEnter','BExit','AEnter','ADrag','AUp','AClick','AEndDrag'])
  assert.equal(clicked.probe.cursor.capture,null)

  // The oversized Hit still contains the release in local coordinates, but
  // its clipped part must neither click nor retain hover after leaving play.
  // Even the decorative 1px frame is outside the actual Pixi surface.
  let reentered = clicked
  for (const [x,y] of [[point.x,point.top-10], [point.x,point.top-.5], [point.left-.5,point.y],
    [point.x,point.bottom+.5], [point.right+.5,point.y]]) {
    await mouse('mousePressed',40,true)
    for (const type of ['mouseMoved','mouseReleased']) {
      await browser.send('Input.dispatchMouseEvent', { type, x, y, button:'left',
        buttons:type==='mouseMoved' ? 1 : 0, clickCount:1 }, browser.sessionId)
    }
    const offstage = await until('AEndDrag',reentered.logs.length)
    assert.deepEqual(phases(offstage).slice(reentered.logs.length),['ADown','AExit','ABeginDrag','ADrag','AUp','AEndDrag'])
    assert.equal(offstage.probe.cursor.capture,null)
    assert.equal(offstage.probe.cursor.hover,null)
    const up = offstage.history.filter(e=>e.payload.type==='up').at(-1)
    assert.ok(Math.abs(up.payload.x-(x-point.left)*offstage.canvasWidth/point.width)<.01)
    assert.ok(Math.abs(up.payload.y-(point.bottom-y)*offstage.canvasHeight/point.height)<.01)
    await mouse('mouseMoved',40,false)
    reentered = await until('AEnter',offstage.logs.length)
    // A later pointerleave must not append a fake (-1,-1) move in between.
    assert.deepEqual(reentered.history.slice(-2).map(e=>e.payload.type),['up','move'])
  }

  // A captured release can arrive while the stage has no measurable area.
  // JSON must not turn division by zero into a real click at the origin.
  await mouse('mousePressed',40,true)
  await mouse('mouseMoved',20,true)
  const lastPoint = await until('ADrag',reentered.logs.length)
  const stage = `document.querySelector('#stage')`
  assert.equal(await browser.evaluate(`(() => { const s=${stage}; s.style.scale='0'; return s.getBoundingClientRect().width })()`),0)
  await mouse('mouseReleased',10,false)
  const collapsed = await until('AEndDrag',lastPoint.logs.length)
  assert.deepEqual(phases(collapsed).slice(lastPoint.logs.length),['AUp','AEndDrag','AExit'])
  assert.equal(collapsed.probe.cursor.capture,null)
  const end = collapsed.history.filter(e=>e.kind==='pointer' && ['up','cancel'].includes(e.payload.type)).at(-1)
  assert.deepEqual(end.payload,{type:'cancel',x:lastPoint.probe.cursor.x,y:lastPoint.probe.cursor.y})
  await browser.evaluate(`${stage}.style.removeProperty('scale')`)
  await mouse('mouseMoved',40,false)
  const back = await until('AEnter',collapsed.logs.length)

  // Deactivate the child itself through release. The newly hovered button
  // must not acquire the old press, but it can start its own next gesture.
  await mouse('mousePressed',40,true)
  await mouse('mouseMoved',25,true)
  await until('ADrag',back.logs.length)
  await browser.key('a','KeyA')
  const childOff = await until('BEnter',back.logs.length)
  assert.equal(childOff.probe.cursor.capture.activeInHierarchy,false)
  await mouse('mouseReleased',40,false)
  const cleared = await until(state => state.probe.cursor.press === null)
  assert.deepEqual(phases(cleared).slice(back.logs.length),['ADown','ABeginDrag','ADrag','BEnter'])
  assert.equal(cleared.probe.cursor.capture,null)
  await mouse('mousePressed',40,true)
  await mouse('mouseMoved',0,true)
  await until('BDrag')
  await browser.key(' ','Space')
  const locked = await until('BExit',cleared.logs.length)
  assert.equal(locked.probe.cursor.enabled,false)
  assert.equal(locked.probe.cursor.capture.name,'预设按钮')
  await mouse('mouseReleased',0,false)
  const released = await until('BEndDrag')
  assert.deepEqual(phases(released).slice(cleared.logs.length),['BDown','BBeginDrag','BDrag','BExit','BUp','BEndDrag'])
  for (const row of released.logs.slice(-3)) assert.match(row.text,/\ttrue\t-0\.625,-0\.625\t/)
  const saved = await api('saveCase')
  const replay = studio.playRunCase(saved)
  assert.deepEqual(replay.snapshot.logs,released.logs)
  assert.equal(replay.frame,saved.updateDts.length)
  assert.equal(replay.snapshot.time,saved.duration)
  assert.deepEqual(studio.playSaveCase(),saved)
  await browser.evaluate(`document.querySelector('#inspectToggle').click()`)
  await browser.wait(`!!document.querySelector('#probeNodes button')`)
  await browser.evaluate(`(() => { const stage=document.querySelector('#stage'),r=stage.getBoundingClientRect();
    stage.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2})) })()`)
  await browser.wait(`!!document.querySelector('#probeStack [data-reason="target"]')`)
  assert.match(await browser.evaluate(`document.querySelector('#probeCursor').textContent`), /常驻光标.*关闭/)
  await browser.evaluate(`document.querySelector('#addHit').click()`)
  const checks = await browser.evaluate(`JSON.parse(document.querySelector('#caseAsserts').value)`)
  assert.equal(checks[0].equals,'预设按钮')
  assert.equal(checks[0].cursorEnabled,false)
  const inspected = await api('saveCase',{asserts:checks})
  assert.equal(checks[0].update,inspected.updateDts.length)
  assert.equal(studio.playRunCase(inspected).passed,true)
  await browser.evaluate(`document.querySelector('[data-view="log"]').click(); document.querySelector('#saveCase').click()`)
  await browser.wait(`document.querySelector('#caseHint').textContent.includes('已保存')`)
  await browser.evaluate(`document.querySelector('#runCase').click()`)
  await browser.wait(`document.querySelector('#caseHint').textContent.includes('回放通过')`)
  assert.deepEqual((await api('get')).logs,released.logs)
  assert.deepEqual(browser.errors,[])
  await api('stop')
})

test('preview and shared play pages deliver keys, honor toggles and release pointer transactions on focus/view changes', {
  skip: !process.env.QXQY_BROWSER, timeout: 90_000,
}, async t => {
  const studio = createStudio()
  const bindings = [
    ['0', 'Digit0', 'CraftspersonKey10'], ['j', 'KeyY', 'CraftspersonKey19'],
    ['F5', 'F5', 'CraftspersonKey23'], [',', 'Comma', 'CraftspersonKey33'],
    [' ', 'Space', 'JumpKey'], ['f', 'KeyF', 'InteractKey'],
    ['e', 'KeyE', 'CharacterSkill1Key'], ['q', 'KeyQ', 'CharacterSkill2Key'],
    ['r', 'KeyR', 'CharacterSkill3Key'], ['t', 'KeyT', 'CharacterSkill4Key'],
    ['b', 'KeyB', 'InventoryKey'], ['c', 'KeyC', 'EquipmentKey'], ['m', 'KeyM', 'MapKey'],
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
  const { app, browser } = await browserFixture(t, { studio, file: 'keys.save.json' })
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
    for (const back of [false, true]) {
      await focus()
      const initial = await logs()
      const start = cursorLogs(initial).length
      await mouse('mousePressed')
      await mouse('mouseMoved', rect.x + 160)
      await until(rows => cursorLogs(rows).slice(start).includes('cursor-BeginDrag'))
      if (back) await mouse('mouseMoved', rect.x)
      await mouse('mouseReleased', back ? rect.x : rect.x + 160)
      await until(rows => cursorLogs(rows).slice(start).includes('cursor-EndDrag'))
      assert.deepEqual((await logs()).slice(initial.length), ['KeyboardNormalAttackKeyDown', 'cursor-Down', 'cursor-BeginDrag',
        'KeyboardNormalAttackKeyUp', 'cursor-Up',
        ...(back ? ['cursor-Click'] : []), 'cursor-EndDrag'])
    }
    // Leave the actual canvas, not just the button. Pointer capture must
    // deliver the real off-canvas sample before any subsequent pointerleave.
    const height = await evaluate(`document.querySelector('${surface}').getBoundingClientRect().height`)
    const y = Math.floor(rect.y - height/2 - 10)
    const beforeExit = await api('get',{compact:true})
    await mouse('mousePressed')
    for (const type of ['mouseMoved','mouseReleased']) {
      await browser.send('Input.dispatchMouseEvent', {type,x:rect.x,y,button:'left',buttons:type==='mouseMoved' ? 1 : 0,clickCount:1},browser.sessionId)
    }
    await until(rows => rows.slice(beforeExit.logs.length).includes('cursor-EndDrag'))
    const afterExit = await api('get',{probe:{x:800,y:450}})
    assert.deepEqual(afterExit.logs.slice(beforeExit.logs.length).map(l=>l.text),[
      'KeyboardNormalAttackKeyDown','cursor-Down','cursor-BeginDrag','KeyboardNormalAttackKeyUp','cursor-Up','cursor-EndDrag'])
    const releases = afterExit.history.slice(beforeExit.historyCount).filter(e=>e.payload.type==='up')
    assert.equal(releases.length,1)
    assert.equal(releases[0].payload.primaryAction,true)
    assert.ok(releases[0].payload.y > afterExit.canvasHeight)
    assert.ok(Math.abs(releases[0].payload.y-(rect.y+height/2-y)*afterExit.canvasHeight/height) < 1)
    assert.equal(afterExit.probe.cursor.capture,null)
    // Mouse chords only generate pointerdown/up on the first/last button.
    // Left release must finish a drag even while the sprint button stays down.
    for (const rightFirst of [false, true]) {
      await focus()
      const initial = await logs()
      const edge = (button, pressed, buttons, x = rect.x) => browser.send('Input.dispatchMouseEvent', {
        type: pressed ? 'mousePressed' : 'mouseReleased', button, buttons, x, y:rect.y, clickCount:1,
      }, browser.sessionId)
      if (rightFirst) await edge('right',true,2)
      await edge('left',true,rightFirst ? 3 : 1)
      if (!rightFirst) await edge('right',true,3)
      await browser.send('Input.dispatchMouseEvent', { type:'mouseMoved', x:rect.x+160, y:rect.y, button:'left', buttons:3 }, browser.sessionId)
      await edge('left',false,2,rect.x+160)
      await until(rows => rows.slice(initial.length).includes('KeyboardNormalAttackKeyUp'))
      const held = (await logs()).slice(initial.length)
      await edge('right',false,0)
      await until(rows => rows.slice(initial.length).includes('KeyboardSprintKeyUp'))
      const press = ['KeyboardNormalAttackKeyDown','cursor-Down']
      rightFirst ? press.unshift('KeyboardSprintKeyDown') : press.push('KeyboardSprintKeyDown')
      assert.deepEqual(held,[...press,'cursor-BeginDrag','KeyboardNormalAttackKeyUp','cursor-Up','cursor-EndDrag'])
      assert.deepEqual((await logs()).slice(initial.length),[...held,'KeyboardSprintKeyUp'])
    }
    for (const reason of ['focus', 'view']) {
      await focus()
      const start = cursorLogs(await logs()).length
      await mouse('mousePressed')
      await mouse('mouseMoved', rect.x + 15)
      await until(rows => cursorLogs(rows).slice(start).includes('cursor-BeginDrag'))
      if (reason === 'focus') await evaluate(`document.querySelector('${button}').focus()`)
      else {
        // Save immediately on switching tabs, before the queued button release
        // and pointer cancellation have made their HTTP round trips.
        await evaluate(`document.querySelector('[data-view="log"]').click(); document.querySelector('#saveCase').click()`)
        await wait(`document.querySelector('#caseHint').textContent.includes('已保存')`)
      }
      await until(rows => cursorLogs(rows).slice(start).includes('cursor-EndDrag'))
      await mouse('mouseReleased', rect.x + 15) // late native capture/up cannot click after cancel
      assert.deepEqual(cursorLogs(await logs()).slice(start), ['cursor-Down', 'cursor-BeginDrag', 'cursor-Up', 'cursor-EndDrag'])
      if (reason === 'view') {
        const expected = await logs()
        await evaluate(`document.querySelector('#runCase').click()`)
        await wait(`document.querySelector('#caseHint').textContent.includes('回放通过')`)
        const replay = await api('get',{probe:{x:800,y:450}})
        assert.deepEqual(replay.logs.map(row=>row.text), expected)
        assert.deepEqual(replay.history.slice(-2).map(e => e.payload.typeName ?? e.payload.type),['KeyboardNormalAttackKeyUp','cancel'])
        assert.equal(replay.probe.cursor.capture,null)
        await evaluate(`document.querySelector('[data-view="play"]').click()`)
      }
      await focus()
      await mouse('mousePressed'); await mouse('mouseReleased')
      await until(rows => cursorLogs(rows).slice(start).includes('cursor-Click'))
      assert.equal(cursorLogs(await logs()).slice(start).filter(row => row === 'cursor-Up').length, 2)
    }
    // Moving focus back from a toolbar field happens *during* pointerdown.
    // It must not cancel the first gesture on the canvas.
    const fromToolbar = (await logs()).length
    await evaluate(`document.querySelector('#fpsSel').focus()`)
    await mouse('mousePressed'); await mouse('mouseReleased')
    await until(rows => rows.slice(fromToolbar).includes('cursor-Up'))
    assert.deepEqual((await logs()).slice(fromToolbar), ['KeyboardNormalAttackKeyDown','cursor-Down',
      'KeyboardNormalAttackKeyUp','cursor-Up','cursor-Click'])
    if (editor) {
      await evaluate(`document.querySelector('[data-view="log"]').click(); document.querySelector('#caseAsserts').focus()`)
      const count = (await logs()).length
      await browser.key('j', 'KeyJ')
      await new Promise(resolve => setTimeout(resolve, 100))
      assert.equal((await logs()).length, count, 'typing in the log editor must not drive the game')
    } else {
      // On reload the preview keeps its Worker, but the document that owned
      // DOM capture may vanish before its blur/cancel requests reach the host.
      await evaluate(`document.querySelector('#pause').click()`)
      await wait(`document.querySelector('#pause').dataset.paused === 'true'`)
      await focus()
      const start = (await logs()).length
      const key = type => browser.send('Input.dispatchKeyEvent', { type, key:'w', code:'KeyW' }, browser.sessionId)
      await mouse('mousePressed')
      await key('keyDown')
      await mouse('mouseMoved', rect.x + 15)
      await until(rows => rows.slice(start).includes('cursor-BeginDrag'))
      const probe = { x:800, y:450 }
      const held = await api('get', { probe })
      assert.equal(held.probe.cursor.dragging, true)
      await browser.navigate(app.url + '/?reconnected')
      await wait(`location.search === '?reconnected' && document.querySelector('#pause').dataset.paused === 'true'`)
      const attached = await api('get', { probe })
      assert.equal(attached.frame, held.frame)
      assert.equal(attached.time, held.time)
      assert.equal(attached.probe.cursor.capture, null)
      assert.equal(attached.probe.cursor.press, null)
      assert.deepEqual(attached.logs.slice(start).map(row => row.text), [
        'KeyboardNormalAttackKeyDown','cursor-Down','KeyboardMoveForwardKeyDown','cursor-BeginDrag',
        'KeyboardNormalAttackKeyUp','KeyboardMoveForwardKeyUp','cursor-Up','cursor-EndDrag',
      ])
      await mouse('mouseReleased', rect.x + 15)
      await key('keyUp')
      await mouse('mousePressed'); await mouse('mouseReleased')
      await until(rows => rows.slice(start).includes('cursor-Click'))
      const saved = await api('saveCase')
      assert.equal(saved.events.slice(held.historyCount).filter(e => e.payload.type === 'cancel').length, 1)
      const after = (await api('get')).logs
      assert.deepEqual(after.slice(attached.logs.length).map(row => row.text), [
        'KeyboardNormalAttackKeyDown','cursor-Down','KeyboardNormalAttackKeyUp','cursor-Up','cursor-Click',
      ])
      try { assert.deepEqual(studio.playRunCase(saved).snapshot.logs, after) } finally { studio.playStop() }
    }
    assert.equal((await api('get')).logs.some(row => row.level === 'lua-error'), false)
    await api('stop')
  }
})
