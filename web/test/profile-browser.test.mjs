import test from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../../studio/index.js'
import { browserFixture } from './browser-fixture.mjs'
import { captureDownloads } from './browser-helper.mjs'

test('play profiler samples, pauses, exports bounded JSON and inspects an instance', {
  skip: !process.env.QXQY_BROWSER, timeout: 45000,
}, async t => {
  const { app, browser } = await browserFixture(t, { studio:createStudio() })
  const { evaluate, wait } = browser
  await captureDownloads(browser)
  await browser.navigate(app.url + '/editor/play#profile-test')
  const click = selector => evaluate(`document.querySelector('${selector}').click()`)
  await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  await click('#profileToggle')
  await wait(`!profilePanel.hidden && !profileQuick.hidden && !profileStart.disabled && profileQuick.querySelector('dd')`)
  assert.equal(await evaluate('profilePanel.querySelector("section").hidden'), true)
  const first = await evaluate('profileQuick.querySelector("span").textContent')
  await wait(`+document.querySelector('#frame').textContent.split(' ')[1] > ${Number(first.match(/#(\d+)/)[1])}`)
  assert.equal(await evaluate('profileQuick.querySelector("span").textContent'), first, 'one shot must not keep polling')
  await click('#profileRefresh')
  await wait(`profileQuick.querySelector('span').textContent !== ${JSON.stringify(first)}`)
  await click('#profileStart')
  await wait(`document.querySelector('#profileFrame').max > 2 && document.querySelector('#profileBrowser').textContent`)
  // The default project has a constant number of on-screen images. Select the
  // first peak while playing, without rewinding the running game to that frame.
  await evaluate(`profileTrend.value='2';profileTrend.dispatchEvent(new Event('change'));profilePeak.click()`)
  await wait(`!profileFrame.disabled && profileFrame.value === profileFrame.min`)
  assert.equal(await evaluate(`+profileFrame.max > +profileFrame.value && pause.dataset.paused === 'true'`), true)
  assert.equal(await evaluate(`!profileSelection.hidden && profileSelection.textContent.endsWith('#' + profileFrame.min)`), true)
  await evaluate(`profileFrame.value=profileFrame.max;profileFrame.dispatchEvent(new Event('change'))`)
  await wait(`profilePanel.querySelector('output').textContent.startsWith('#' + profileFrame.max + ' ')`)
  assert.equal(await evaluate('profileSelection.hidden'), true)
  await click('#profileBase')
  await evaluate(`profileGroup.value='subtree'; profileGroup.dispatchEvent(new Event('change'))`)
  await wait(`profileLimit.textContent.includes('子树') && profileRanks.querySelector('button')`)
  assert.equal(await evaluate(`profileOrder.querySelector('[value=dirtyImages]').disabled`),false)
  await evaluate(`profileOrder.value='dirtyImages';profileOrder.dispatchEvent(new Event('change'));profileTrend.value='4';profileTrend.dispatchEvent(new Event('change'))`)
  assert.match(await evaluate(`profilePeak.textContent`), /峰值 \d+\s+#\d+/)
  await evaluate(`profileFilter.value='no_such_subtree'; profileFilter.dispatchEvent(new Event('input'))`)
  assert.equal(await evaluate(`profileRanks.querySelectorAll('details').length`),0)
  await evaluate(`profileFilter.value=''; profileFilter.dispatchEvent(new Event('input'))`)
  await browser.send('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:false }, browser.sessionId)
  await evaluate(`window.dispatchEvent(new CustomEvent('qxqy-ui-language-change',{detail:'en'}))`)
  await wait(`document.querySelector('#profileToggle').textContent === 'Profile'`)
  assert.equal(await evaluate(`document.querySelector('#profilePanel').offsetWidth === document.querySelector('#workspace').clientWidth`),true)
  assert.equal(await evaluate('profilePanel.scrollWidth <= profilePanel.clientWidth'), true)
  assert.equal(await evaluate('profileGroup.value'), 'subtree')
  assert.equal(await evaluate('profileOrder.value'), 'dirtyImages')
  assert.match(await evaluate('profileLimit.textContent'), /subtrees/)
  assert.equal(await evaluate('shell.getBoundingClientRect().bottom <= profilePanel.getBoundingClientRect().top + 1'),true)
  await browser.send('Emulation.setDeviceMetricsOverride', { width:900, height:620, deviceScaleFactor:1, mobile:false }, browser.sessionId)
  await wait('shell.getBoundingClientRect().right <= profilePanel.getBoundingClientRect().left + 1')
  assert.equal(await evaluate(`document.querySelector('.backdrop-pills').getBoundingClientRect().right < annotate.getBoundingClientRect().left`),true)
  await evaluate(`(() => { const s=document.querySelector('#profileFrame'); s.value=s.min; s.dispatchEvent(new Event('change')) })()`)
  await wait(`document.querySelector('#profilePanel output').textContent.startsWith('#' + document.querySelector('#profileFrame').min + ' ')`)
  await click('#profileExport')
  await wait(`exportDownloads.length === 1`)
  const report = JSON.parse(Buffer.from(await evaluate(`exportDownloads[0].bytes`)))
  assert.ok(report.profile.history.length > 1)
  assert.ok(report.browser.length > 0)
  assert.ok(report.baseline.frame > report.profile.sample.frame)
  assert.equal(report.profile.history[0].frame,report.profile.sample.frame)
  assert.ok(report.profile.groups.type.total > 0)
  assert.ok(report.profile.groups.subtree.rows[0].count > 1)
  await click('#profileRanks summary')
  await click('#profileRanks button')
  await wait(`document.querySelector('#probeDetails').textContent && document.querySelector('#profilePanel').hidden`)
  assert.deepEqual(browser.errors, [])
})

test('a paused step fills in the scene timing even if a profile read beats the next scene request', {
  skip: !process.env.QXQY_BROWSER, timeout: 35000,
}, async t => {
  const { app, browser } = await browserFixture(t)
  const { evaluate, wait } = browser
  await browser.navigate(app.url + '/editor/play#profile-step')
  await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  await evaluate('pause.click()')
  await wait(`pause.dataset.paused === 'true'`)
  await evaluate('profileToggle.click()')
  await wait('!profileQuick.hidden && !profileStart.disabled')
  await evaluate(`profileStart.click();profileSection.value='2';profileSection.dispatchEvent(new Event('change'))`)
  const sceneTime = `[...profilePanel.querySelectorAll('tr')].find(row => row.cells[0].textContent === '场景生成')?.cells[1].textContent`
  await wait(`!profileFrame.disabled && Number.isFinite(Number(${sceneTime}))`)
  const at = await evaluate('+profileFrame.max')
  await evaluate(`(() => {
    const original = window.fetch
    window.fetch = async (url, options) => {
      if (typeof options?.body === 'string' && JSON.parse(options.body).action === 'frame') {
        window.fetch = original
        await new Promise(done => { window.releaseScene = done })
      }
      return original(url, options)
    }
  })()`)
  await wait(`typeof window.releaseScene === 'function'`)
  await evaluate('step.click()')
  await wait(`document.querySelector('#frame').textContent === 'Frame ${at + 1}'`)
  await evaluate(`profileGroup.value='type';profileGroup.dispatchEvent(new Event('change'))`)
  await wait(`+profileFrame.max === ${at + 1} && ${sceneTime} === '–'`)
  await evaluate('releaseScene()')
  await wait(`Number.isFinite(Number(${sceneTime}))`)
  assert.equal(await evaluate('+profileFrame.max'), at + 1)
  assert.deepEqual(browser.errors, [])
})

test('a failed count retries, closing queues behind a delayed start and old exports cannot leak across reopening', {
  skip: !process.env.QXQY_BROWSER, timeout: 35000,
}, async t => {
  const { app, browser } = await browserFixture(t)
  const { evaluate, wait } = browser
  await captureDownloads(browser)
  await browser.navigate(app.url + '/editor/play#profile-retry')
  await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  await evaluate('pause.click()')
  await wait(`pause.dataset.paused === 'true'`)
  await evaluate(`(() => {
    const original = window.fetch
    window.ops = []
    window.fetch = async (url, options) => {
      const p = typeof options?.body === 'string' && JSON.parse(options.body).args?.profile
      if (!p) return original(url, options)
      ops.push(p.op || 'read')
      if (ops.length === 1) return Response.json({ok:false, error:'connection lost'})
      if (p.op === 'start' && !window.sendStart) await new Promise(done => { window.sendStart = done })
      const result = await original(url, options)
      if (p.group === 'all') await new Promise(done => { window.deliverExport = done })
      return result
    }
    profileToggle.click()
  })()`)
  await wait(`!profileRetry.hidden && profileError.textContent.includes('connection lost')`)
  assert.equal(await evaluate('profileStart.disabled'), true)
  await evaluate('profileRetry.click()')
  await wait(`profileRetry.hidden && !profileQuick.hidden && !profileStart.disabled && !profileError.textContent`)
  await evaluate('profileStart.click(); profileStart.click(); profileClose.click(); profileToggle.click()')
  assert.deepEqual(await evaluate('ops'), ['snapshot', 'snapshot', 'start'])
  await evaluate('sendStart()')
  await wait(`!profileQuick.hidden && !profileStart.disabled`)
  assert.deepEqual(await evaluate('ops.slice(3)'), ['stop', 'snapshot'])
  await evaluate('profileStart.click()')
  await wait(`!profilePanel.querySelector('section').hidden`)
  await evaluate('profileExport.click()')
  await wait(`typeof window.deliverExport === 'function'`)
  await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }, browser.sessionId)
  await wait(`profilePanel.hidden && document.activeElement === stage`)
  await evaluate('profileToggle.click()')
  await wait(`!profileQuick.hidden && !profileStart.disabled`)
  await evaluate('deliverExport(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  assert.deepEqual(await evaluate('[exportDownloads.length, profileError.textContent, pause.dataset.paused]'), [0, '', 'true'])
  assert.deepEqual(browser.errors, [])
})

test('a paused page can inspect a tool capture, switch to its own capture and close it without ending play', {
  skip: !process.env.QXQY_BROWSER, timeout: 30000,
}, async t => {
  const { app, browser } = await browserFixture(t)
  const { evaluate, wait } = browser
  await browser.navigate(app.url + '/editor/play#profile-owner')
  await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
  await evaluate('pause.click()')
  await wait(`pause.dataset.paused === 'true'`)
  const tool = async op => {
    const reply = await fetch(app.url + '/editor/api/play', { method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({ sessionId:'profile-owner', action:'get', args:{ profile: { op } } }) })
    const result = await reply.json()
    assert.equal(result.ok,true,result.error)
    return result.value
  }
  const first = await tool('start')
  assert.equal(first.paused,true)
  await evaluate('profileToggle.click()')
  await wait('profileStart.disabled && profileError.textContent.includes("只读")')
  await evaluate('profileClose.click()')
  assert.equal((await tool('read')).profile.enabled,true)
  await evaluate('profileToggle.click()')
  await wait('!profilePanel.hidden && profileError.textContent.includes("只读")')
  await tool('stop')
  await wait('!profileStart.disabled && !profileQuick.hidden')
  await evaluate('profileStart.click()')
  await wait('!profilePanel.querySelector("section").hidden')
  const cannotStop = await tool('stop')
  assert.equal(cannotStop.writable,false)
  assert.equal(cannotStop.profile.enabled,true)
  await evaluate('videoToggle.click()')
  await wait('videoPanel.open')
  await evaluate('videoClose.click()')
  await wait('!videoPanel.open && !profilePanel.hidden && !profileFrame.disabled')
  await evaluate('inspectToggle.click()')
  await wait('profilePanel.hidden && !probePanel.hidden')
  const last = await tool('read')
  assert.equal(last.profile.enabled,false)
  assert.equal(last.frame,first.frame)
  assert.equal(last.sessionId,first.sessionId)
  assert.deepEqual(browser.errors, [])
})
