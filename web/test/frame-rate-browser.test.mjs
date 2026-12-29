import test from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../../studio/index.js'
import { browserFixture } from './browser-fixture.mjs'
import { captureDownloads } from './browser-helper.mjs'

test('the play page imports a drag without running it, preserves the selected case on errors and downloads its clock', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  const { app, browser } = await browserFixture(t, { studio: createStudio() })
  await captureDownloads(browser)
  const { evaluate, wait } = browser
  const click = id => evaluate(`document.getElementById('${id}').click()`)
  const api = async action => {
    const result = await fetch(app.url + '/editor/api/play', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'case-file', action, args: { light: true } }) }).then(r => r.json())
    assert(result.ok, result.error)
    return result.value
  }
  const load = raw => evaluate(`(() => {
    const input = document.getElementById('caseFile'), files = new DataTransfer()
    files.items.add(new File([${JSON.stringify(JSON.stringify(raw))}], 'drag.case.json', {type:'application/json'}))
    input.files = files.files
    input.dispatchEvent(new Event('change'))
  })()`)
  const edit = raw => evaluate(`(() => {
    const input = document.getElementById('caseAsserts')
    input.value = ${JSON.stringify(JSON.stringify(raw))}
    input.dispatchEvent(new Event('input'))
  })()`)
  const download = async count => {
    await click('downloadCase')
    await wait(`exportDownloads.length === ${count}`)
    const { name, bytes } = await evaluate(`exportDownloads.at(-1)`)
    assert.match(name, /\.case\.json$/)
    return JSON.parse(Buffer.from(bytes))
  }
  const check = { kind: 'hit', x: 500, y: 590, equals: '光标检测区域' }
  const drag = { name: 'drag', canvasId: 'pc-16-9', dt: 1/60, updateDts: [.016, 0, .02],
    events: [ { kind: 'pointer', type: 'down', update: 0, x: 800, y: 450, primaryAction: true },
      { kind: 'pointer', type: 'move', update: 1, x: 500, y: 590 },
      { kind: 'pointer', type: 'up', update: 2, x: 500, y: 590, primaryAction: true }, { kind: 'pause', update: 3 } ],
    asserts: [ { ...check, update: 1, cursor: { capture: { name: '预设按钮' }, dragging: true } },
      { ...check, update: 2, cursor: { capture: null, dragging: false } } ] }
  await browser.navigate(app.url + '/editor/play#case-file')
  await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  await click('pause')
  await wait(`document.querySelector('#pause').dataset.paused === 'true'`)
  await evaluate(`document.querySelector('[data-view="log"]').click()`)
  const before = (await api('history')).case
  assert.equal(await evaluate(`!!document.querySelector('#importCase')`), true)
  await load(drag)
  await wait(`document.querySelector('#caseHint').textContent.includes('已导入')`)
  assert.deepEqual((await api('history')).case, before)
  const original = await download(1)
  assert.deepEqual(original.updateDts, drag.updateDts)
  assert.deepEqual(original.events.map(e => [e.t, e.update, e.payload.primaryAction]),
    [[0,0,true],[.016,1,undefined],[.016,2,true],[.016+.02,3,undefined]])
  for (const bad of [{ format: 'qxqy-save', events: [] }, { ...drag, updateDts: [.016] }]) {
    await load(bad)
    await wait(`!document.querySelector('#caseError').hidden && !document.querySelector('#runCase').disabled`)
    assert.deepEqual(await evaluate(`JSON.parse(document.querySelector('#caseAsserts').value)`), drag)
    assert.deepEqual((await api('history')).case, before)
  }
  assert.deepEqual(await download(2), original)
  const stopAt = value => evaluate(`document.getElementById('caseStopAt').value = ${JSON.stringify(value)}`)
  await stopAt('1')
  await click('runCase')
  await wait(`document.querySelector('#caseHint').textContent.includes('已停在更新 1 / 3')`)
  await wait(`document.querySelector('#pause').dataset.paused === 'true' && document.querySelector('#frame').textContent === 'Frame 1'`)
  const prefix = (await api('history')).case
  assert.deepEqual(prefix.updateDts, [.016])
  assert.deepEqual(prefix.events, original.events.slice(0, 2))
  // Open directly from the log: no movement or probe click should be needed
  // to see who owns an interrupted drag, even if the pointer is offstage.
  await click('inspectToggle')
  await wait(`!!document.querySelector('#probePointer [data-role="capture"]')`)
  assert.match(await evaluate(`document.querySelector('#probePointer').textContent`), /拖动中.*悬停.*光标检测区域.*捕获.*预设按钮/)
  assert.equal(await evaluate(`document.querySelector('#probeOption').hidden`), true)
  await click('inspectToggle')
  await evaluate(`document.querySelector('[data-view="log"]').click()`)
  for (const invalid of ['-1', '0.5', '4', 'x']) {
    await stopAt(invalid)
    await click('runCase')
    await wait(`!document.querySelector('#caseError').hidden && !document.querySelector('#runCase').disabled`)
    assert.deepEqual((await api('history')).case, prefix)
  }
  assert.deepEqual(await download(3), original)
  await stopAt('2')
  await click('runCase')
  await wait(`document.querySelector('#caseHint').textContent.includes('已停在更新 2 / 3')`)
  assert.deepEqual((await api('history')).case.updateDts, [.016, 0])
  await stopAt('')
  await click('runCase')
  await wait(`document.querySelector('#caseHint').textContent.includes('回放通过')`)
  const replay = (await api('history')).case
  assert.deepEqual(replay.updateDts, drag.updateDts)
  assert.deepEqual(replay.events, original.events)
  const wrong = structuredClone(drag)
  wrong.asserts[1].cursor.dragging = true
  await edit(wrong)
  assert.equal(await evaluate(`document.querySelector('#downloadCase').disabled`), true)
  await click('runCase')
  await wait(`document.querySelector('#caseHint').textContent.includes('回放失败')`)
  assert.match(await evaluate(`document.querySelector('#caseHint').textContent`), /更新 2/)
  assert.match(await evaluate(`document.querySelector('#caseError').textContent`), /hit.cursor.dragging.*true.*false/)
  await wait(`document.querySelector('#pause').dataset.paused === 'true' && document.querySelector('#frame').textContent.includes('Frame 2')`)
  assert.deepEqual((await api('history')).case.updateDts, [.016, 0])
  // The saved case includes the failed check and the unexecuted tail. In a
  // movie, updates 1 and 2 share one time but only 2 should be marked.
  await click('videoToggle')
  await wait('videoPanel.open && !videoExport.disabled')
  await evaluate(`videoSound.checked = false; videoFps.value = '60'; videoExport.click()`)
  await wait(`videoAsserts.children.length === 1 && videoPreview.readyState >= 2`)
  assert.match(await evaluate(`videoAsserts.firstChild.textContent`), /0\.016 s.*更新 2.*hit.cursor.dragging.*true.*false/)
  assert.equal(await evaluate(`videoAsserts.firstChild.title === document.querySelector('.assert-fail').title`), true)
  await click('videoClose')
  await wait('!videoPanel.open')
  await edit(wrong)
  await click('videoToggle')
  await wait('videoPanel.open && !videoExport.disabled')
  await click('videoExport')
  await wait(`videoError.textContent.includes('请先保存')`)
  await click('videoClose')
  await wait('!videoPanel.open')
  await edit([])
  await click('saveCase')
  await wait(`document.querySelector('#caseHint').textContent.includes('已保存')`)
  const live = await download(4)
  assert.deepEqual(live.asserts, [])
  assert.deepEqual(live.events, original.events.slice(0, 3))
  await edit({ ...drag, asserts: [{ kind: 'log', update: 1, contains: 'MissingJump' }] })
  await click('runCase')
  await wait(`document.querySelector('#caseError').textContent.includes('MissingJump')`)
  assert.match(await evaluate(`document.querySelector('#caseHint').textContent`), /更新 1/)
  await load(original)
  await wait(`document.querySelector('#caseHint').textContent.includes('已导入')`)
  assert.deepEqual(await download(5), original)
  // A user can inspect as soon as the result appears, before the next display
  // refresh. The prior game was running: opening and closing must not add an
  // extra pause/resume or allow the interrupted drag to advance.
  await click('pause')
  await wait(`document.querySelector('#pause').dataset.paused === 'false'`)
  await stopAt('0')
  await evaluate(`(() => {
    const hint = document.querySelector('#caseHint')
    const observer = new MutationObserver(() => {
      if (!hint.textContent.includes('已停在更新 0 / 3')) return
      observer.disconnect()
      document.querySelector('#inspectToggle').click()
    })
    observer.observe(hint, { childList: true })
  })()`)
  await click('runCase')
  await wait(`!!document.querySelector('#probePointer [data-role="capture"]')`)
  assert.deepEqual((await api('history')).case.events, original.events.slice(0, 1))
  await click('inspectToggle')
  await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`)
  const rest = (await api('history')).case
  assert.deepEqual(rest.events, original.events.slice(0, 1))
  assert.deepEqual(rest.updateDts, [])
  assert.equal((await api('get')).paused, true)
  // After half an hour the accumulated clock differs from the portable
  // fixed-step timestamp by more than the JSON consistency tolerance.
  const update = 108000
  const long = { dt: 1/60, events: [{kind:'pointer', type:'down', x:800, y:450, update}] }
  await edit(long)
  await stopAt(String(update))
  await click('runCase')
  await wait(`caseHint.textContent.includes('已停在更新 ${update} / ${update}')`)
  assert.ok(Math.abs((await api('get')).time - 1800) > 1e-9)
  await click('inspectToggle')
  await wait(`!!probeNodes.querySelector('[data-node="14"]')`)
  await evaluate(`probeNodes.querySelector('[data-node="14"]').click();addImage.click()`)
  assert.equal(await evaluate(`addImage.disabled`), true, await evaluate('probeImageHint.textContent'))
  await evaluate(`(() => { const stage=document.querySelector('#stage'), r=stage.getBoundingClientRect();
    stage.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2})) })()`)
  await wait('!addHit.hidden')
  await click('addHit')
  const revised = await evaluate('JSON.parse(caseAsserts.value)')
  assert.deepEqual(revised.events,long.events)
  assert.equal(revised.asserts.length,7)
  assert.ok(revised.asserts.every(a=>a.at===1800 && a.update===update))
  await evaluate(`document.querySelector('[data-view="log"]').click()`)
  await stopAt('')
  await click('runCase')
  await wait(`caseHint.textContent.includes('回放通过，7 条断言')`)
  assert.equal((await download(6)).asserts.length,7)
  assert.deepEqual(browser.errors, [])
})

test('the inspector distinguishes a reference child from a same-name Hit moved away from the probe', {
  skip: !process.env.QXQY_BROWSER, timeout: 45_000,
}, async t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  studio.patch({ op: 'addScript', controlAsset: 'server-control-template', controlId: 'n1', path: 'two-hits.lua', source: `
    function OnStart()
      local root = script.object
      local ref = root:GetChild('HitRef')
      ref:SetVisible(true)
      ref:SetAsLastSibling()
      ref:GetChild('Hit').raycastTarget = true
      local other = game.InstantiateClientUIControl(ref.referencedPrefabIndex, root)
      other.raycastTarget = true
      other:SetAsLastSibling()
      root:AddKeyEventListener(Enum.KeyEventType.KeyboardMoveForwardKeyDown, function()
        other:SetAnchoredPosition(500, 0)
      end)
    end` })
  const { app, browser } = await browserFixture(t, { studio })
  const { evaluate, wait } = browser
  const spec = { updateDts: [.016], events: [{ kind: 'key', key: 'KeyboardMoveForwardKeyDown', update: 0 }] }
  await browser.navigate(app.url + '/editor/play#two-hits')
  await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  await evaluate(`document.querySelector('[data-view="log"]').click();
    caseAsserts.value = ${JSON.stringify(JSON.stringify(spec))}; caseAsserts.dispatchEvent(new Event('input'));
    caseStopAt.value = '1'; runCase.click()`)
  await wait(`caseHint.textContent.includes('已停在更新 1 / 1')`)
  await evaluate(`inspectToggle.click()`)
  await wait(`probeNodes.childElementCount > 0`)
  await evaluate(`(() => { const r = stage.getBoundingClientRect();
    stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, clientX:r.left+r.width/2, clientY:r.top+r.height/2 })) })()`)
  await wait(`!addHit.hidden`)
  const target = await evaluate(`probeStack.querySelector('[data-reason="target"]').dataset.node`)
  assert.equal(await evaluate(`[...probeStack.children].filter(row => row.textContent.includes('Hit #')).length`), 1)
  await evaluate(`addHit.click()`)
  const recorded = await evaluate(`JSON.parse(caseAsserts.value)`)
  assert.equal(recorded.asserts[0].equals, 'Hit')
  assert.equal(studio.playRunCase(recorded).passed, true)
  const swapped = studio.playRunCase({ ...recorded, events: [] })
  assert.equal(swapped.passed, false, 'omitting the switch must expose the other instance')
  assert.equal(swapped.results[0].actual.target, 'Hit')
  assert.equal(swapped.results[0].expected.id, target)
  assert.notEqual(swapped.results[0].actual.id, target)
  assert.ok(await evaluate(`probeTitle.textContent.endsWith('Hit #${target}')`))
  assert.deepEqual(browser.errors, [])
})

test('preview and shared Web/DSH controls switch FPS in place, step one frame and remember the selection', {
  skip: !process.env.QXQY_BROWSER, timeout: 60_000,
}, async t => {
  const { app, browser } = await browserFixture(t, { studio: createStudio(), file: 'clock.save.json' })
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
  for (const editor of [false, true]) {
    const endpoint = editor ? '/editor/api/play' : '/api/play'
    const doc = editor ? 'document' : `document.querySelector('iframe').contentDocument`
    const scope = code => code.replaceAll('document.', doc + '.')
    const evaluate = code => browser.evaluate(scope(code))
    const wait = code => browser.wait(scope(code))
    const fpsSelect = '#fpsSel'
    const readout = '#frame'
    const api = async (action, args = {}) => {
      const envelope = await (await fetch(app.url + endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 'frame-rate-test', action, args }) })).json()
      assert.equal(envelope.ok, true, JSON.stringify(envelope))
      return envelope.value
    }
    await browser.navigate(app.url + (editor ? '/editor/play#frame-rate-test' : '/'))
    if (editor) await wait(`document.querySelector('#state').textContent.includes('试玩运行中')`)
    else {
      await browser.wait(`!!document.querySelector('.qxsim-play:enabled')`)
      await browser.evaluate(`document.querySelector('.qxsim-play').click()`)
      await wait(`document.querySelector('#state').textContent.includes('试玩运行中')`)
    }
    assert.equal((await api('get', { light: true })).fps, editor ? 60 : 30,
      'both entry points share the browser preference')
    await evaluate(`document.querySelector('#pause').click()`)
    await wait(`document.querySelector('#pause').dataset.paused === 'true'`)
    const before = await api('get', { light: true })
    await evaluate(`document.querySelector('#inspectToggle').click()`)
    const previousInputs = (await api('history')).events.length
    await wait(`!!document.querySelector('#probeNodes button')`)
    async function inspectCentre() {
      await evaluate(`(() => { const stage = document.querySelector('#stage'), r = stage.getBoundingClientRect();
        stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, clientX:r.left+r.width/2, clientY:r.top+r.height/2 })) })()`)
      await wait(`!!document.querySelector('#probeStack [data-reason="target"]')`)
    }
    await inspectCentre()
    assert.match(await evaluate(`document.querySelector('#probeTitle').textContent`), /预设按钮/)
    assert.match(await evaluate(`document.querySelector('#probeCursor')?.textContent || ''`), /常驻光标.*容器节点/)
    assert.ok(await evaluate(`!!document.querySelector('#probeOverlay polygon')`))
    await evaluate(`document.querySelector('#addHit').click()`)
    assert.equal(await evaluate(`JSON.parse(document.querySelector('#caseAsserts').value)[0].equals`), '预设按钮')
    assert.equal((await api('history')).events.length, previousInputs)
    const recorded = await api('saveCase', { asserts: await evaluate(`JSON.parse(document.querySelector('#caseAsserts').value)`) })
    assert.equal(recorded.asserts[0].id, undefined, 'a unique name remains portable across runtime ID changes')
    assert.equal(recorded.asserts[0].cursorEnabled, true)
    assert.equal(recorded.asserts[0].cursor, undefined)
    assert.equal(recorded.asserts[0].update, before.frame)
    assert.equal(recorded.updateDts.length, before.frame)
    const runner = createStudio()
    try { assert.equal(runner.playRunCase(recorded).passed, true) } finally { runner.playStop() }
    await evaluate(`document.querySelector('#inspectToggle').click()`)
    const bounds = await evaluate(`(() => { const r = document.querySelector('${fpsSelect}').getBoundingClientRect();
      return { left:r.left, right:r.right, bottom:r.bottom, width:innerWidth, height:innerHeight }; })()`)
    assert.ok(bounds.left >= 0 && bounds.right <= bounds.width && bounds.bottom <= bounds.height, JSON.stringify(bounds))
    for (const fps of [30, 60]) {
      await evaluate(`(() => { const select = document.querySelector('${fpsSelect}');
        select.value = '${fps}'; select.dispatchEvent(new Event('change')); })()`)
      await wait(`!document.querySelector('${fpsSelect}').disabled && document.querySelector('${fpsSelect}').value === '${fps}'`)
      const current = await api('get', { light: true })
      assert.equal(current.fps, fps)
      assert.equal(current.paused, true)
      assert.equal(current.time, before.time)
      assert.equal(current.frame, before.frame, 'switching must keep the current game')
    }
    await evaluate(`document.querySelector('#step').click()`)
    await wait(`document.querySelector('${readout}').textContent.includes('Frame ${before.frame + 1}')`)
    const stepped = await api('get', { light: true })
    assert.equal(stepped.frame, before.frame + 1)
    assert.ok(Math.abs(stepped.time - before.time - 1 / 60) < 1e-9)
    const afterStep = (await api('history')).case
    assert.deepEqual(afterStep.updateDts, [...recorded.updateDts, 1 / 60])
    assert.equal(afterStep.events.at(-1).update, before.frame)
    try {
      const replay = runner.playRunCase(afterStep)
      assert.equal(replay.frame, stepped.frame)
      assert.equal(replay.snapshot.time, stepped.time)
    } finally { runner.playStop() }
    if (editor) {
      // The inspector releases the page's own actions. An externally held
      // gesture can be inspected without replacing or moving the pointer.
      const probe = { x: 800, y: 450 }
      await api('pointer', { type: 'down', ...probe })
      const held = await api('pointer', { type: 'move', x: 500, y: 590, probe, controlNames: ['图片'] })
      assert.equal(held.probe.cursor.hover.name, '光标检测区域')
      assert.equal(held.probe.cursor.capture.name, '预设按钮')
      await evaluate(`document.querySelector('#inspectToggle').click()`)
      await wait(`!!document.querySelector('#probeNodes button')`)
      await inspectCentre()
      const details = () => evaluate(`document.querySelector('#probeDetails').textContent`)
      assert.match(await evaluate(`document.querySelector('#probePointer')?.textContent || ''`), /拖动中.*500.*590.*800.*450.*悬停.*光标检测区域.*捕获.*预设按钮/)
      await evaluate(`document.querySelector('#probePointer [data-role="hover"]').click()`)
      assert.match(await details(), /光标检测区域/)
      await evaluate(`document.querySelector('#probePointer [data-role="capture"]').click()`)
      assert.match(await details(), /pressed  true/)
      await evaluate(`document.querySelector('#probeNodes [data-node="${held.controls[0].id}"]').click()`)
      const image = await details()
      for (const text of ['imageType  null', 'luaImageType  Basic', 'raycastTarget  null', 'imageIssue  null']) {
        assert.ok(image.includes(text), text)
      }
      await evaluate(`document.querySelector('#assertCursor').click(); document.querySelector('#addHit').click()`)
      const checked = await api('saveCase', { asserts: await evaluate(`JSON.parse(document.querySelector('#caseAsserts').value)`) })
      assert.deepEqual(checked.asserts.at(-1).cursor, held.probe.cursor)
      assert.equal(checked.events.length, held.historyCount)
      try { assert.equal(runner.playRunCase(checked).passed, true) } finally { runner.playStop() }
      await evaluate(`document.querySelector('#inspectToggle').click()`)
      await api('pointer', { type: 'up', x: 500, y: 590 })
      await evaluate(`document.querySelector('#stop').click()`)
      await wait(`!document.querySelector('#restart').classList.contains('hidden')`)
      await evaluate(`document.querySelector('#restart').click()`)
      await wait(`document.querySelector('#state').textContent.includes('试玩运行中')`)
      assert.equal((await api('get', { light: true })).fps, 60)
    } else {
      await browser.navigate(app.url + '/')
      await wait(`document.querySelector('#pause').dataset.paused === 'true'`)
      const attached = await api('get', { light: true })
      assert.equal(attached.fps, 60)
      assert.equal(attached.time, stepped.time)
      assert.deepEqual((await api('history')).case.updateDts, afterStep.updateDts)
      assert.equal(await evaluate(`document.querySelector('#fpsSel').value`), '60')
      await evaluate(`document.querySelector('#close').click()`)
      await browser.wait(`!document.querySelector('iframe')`)
      await browser.evaluate(`document.querySelector('.qxsim-play').click()`)
      await wait(`document.querySelector('#state').textContent.includes('试玩运行中')`)
      assert.equal((await api('get', { light: true })).paused, false)
    }
    await api('stop')
  }
})
