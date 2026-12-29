import test from 'node:test'
import assert from 'node:assert/strict'
import { browserFixture } from './browser-fixture.mjs'
import { captureDownloads } from './browser-helper.mjs'
import { createStudio } from '../../studio/index.js'
import { tone } from '../../studio/test/fixtures/tone.js'
import { setTimeout as delay } from 'node:timers/promises'

async function play(app, sessionId, action, args) {
  const response = await fetch(`${app.url}/editor/api/play`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, action, args }) })
  const result = await response.json()
  assert.equal(result.ok, true, result.error)
  return result.value
}

test('play video: record the stage, pause, play back, mark a timed frame and export a replay',
  { skip: !process.env.QXQY_BROWSER, timeout: 90000 }, async t => {
    const studio = createStudio()
    studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'tone.lua',
      source: `function OnStart()
        script.object:AddKeyEventListener(Enum.KeyEventType.KeyboardCraftspersonKey1Down, function() game.PlayAudio2D(10008) end)
      end` })
    const { app, browser } = await browserFixture(t, { studio })
    await captureDownloads(browser)
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      const fetchAsset = window.fetch
      window.fetch = (...args) => String(args[0]).includes('10008')
        ? Promise.resolve(new Response(Uint8Array.from(atob('${tone.toString('base64')}'), c => c.charCodeAt(0)), {headers:{'Content-Type':'audio/mpeg'}}))
        : fetchAsset(...args)
    ` }, browser.sessionId)
    const { evaluate, wait } = browser
    const click = id => evaluate(`document.getElementById('${id}').click()`)
    await browser.navigate(`${app.url}/editor/play#recording`)
    await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
    await click('saveCase')
    await wait(`document.querySelector('#caseHint').textContent.includes('已保存')`)
    await click('videoToggle')
    await wait(`document.querySelector('#videoPanel').open && !document.querySelector('#videoStart').disabled`)
    await click('videoStart')
    await wait(`videoToggle.dataset.live`)
    await play(app, 'recording', 'key', { key: 'KeyboardCraftspersonKey1Down' })
    await wait(`document.querySelector('#videoToggle').textContent.includes('0:02')`)
    await click('videoPause')
    assert.equal(await evaluate(`document.querySelector('#videoPause').textContent`), '继续录制')
    await click('videoPause')
    await click('videoStop')
    await wait(`document.querySelector('#videoPreview').readyState >= 2 && document.querySelector('#videoInfo').textContent`)
    assert.equal(await evaluate(`Number.isFinite(document.querySelector('#videoPreview').duration)`), true)
    await click('videoDownload')
    await wait('exportDownloads.length === 1')
    assert.equal(await evaluate(`(async () => {
      const context = new AudioContext()
      try {
        const audio = await context.decodeAudioData(Uint8Array.from(exportDownloads[0].bytes).buffer)
        return audio.getChannelData(0).some(sample => Math.abs(sample) > .01)
      } finally { await context.close() }
    })()`), true, 'the downloaded game mix contains the synthetic Lua sound even while speakers are muted')
    await evaluate(`document.querySelector('#videoPreview').currentTime = .25`)
    await wait(`!document.querySelector('#videoPreview').seeking`)
    await click('videoMark')
    await wait(`document.querySelector('.anno-overlay')`)
    await evaluate(`(() => {
      document.querySelector('[data-tool="point"]').click()
      const svg = document.querySelector('.anno-svg'), rect = svg.getBoundingClientRect()
      svg.dispatchEvent(new PointerEvent('pointerdown', {button:0, clientX:rect.left+rect.width/2, clientY:rect.top+rect.height/2}))
    })()`)
    await evaluate(`document.querySelector('.anno-update').click()`)
    await wait(`document.querySelector('#videoPanel').open && document.querySelector('#videoMarks button')`)
    const liveId = await evaluate(`videoInfo.textContent.split(' ')[1]`)
    const read = await fetch(`${app.url}/editor/api/video`, { method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({ op:'get', videoId:liveId }) }).then(r => r.json())
    assert.equal(read.value.notes[0].state.videoTime, .25)
    assert.equal(read.value.notes[0].annotations[0].type, 'point')
    await evaluate(`videoPreview.currentTime = 0; videoMarks.firstChild.click()`)
    await wait('!videoPreview.seeking && Math.abs(videoPreview.currentTime-.25)<.01')
    const first = await evaluate(`document.querySelector('#videoDownload').href`)
    await click('videoExport')
    await wait(`videoDownload.href !== ${JSON.stringify(first)} && videoPreview.readyState >= 2 && videoInfo.textContent`)
    assert.equal(await evaluate(`document.querySelector('#videoError').textContent`), '')
    assert.equal(await evaluate(`videoEncoding.hidden && videoCancel.hidden && videoInfo.textContent.includes('导出耗时')`), true)
    const videoId = await evaluate(`videoInfo.textContent.split(' ')[1]`)
    await browser.navigate(`${app.url}/editor/play?video=1#${videoId}`)
    await wait(`videoPreview.readyState >= 2 && videoInfo.textContent.includes('${videoId}') && videoFps.parentElement.hidden`)
    assert.deepEqual(browser.errors, [])
  })

test('replay export shows estimated time, ignores late progress after cancellation and surfaces encoder failures',
  { skip: !process.env.QXQY_BROWSER, timeout: 60000 }, async t => {
    const { app, browser } = await browserFixture(t)
    const { evaluate, wait } = browser
    await browser.navigate(`${app.url}/editor/play#export-progress`)
    await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
    await evaluate('videoToggle.click()')
    await wait('videoPanel.open && !videoExport.disabled')
    // Hold one status response across a cancel and retry. No dependence on
    // CPU speed, update cadence or a real 2,000-frame video in this UI test.
    await evaluate(`(() => {
      const original = window.fetch, send = value => Response.json({ok:true, value})
      let job = 0
      window.cancelledIds = []
      window.fetch = async (url, options) => {
        const {action, args} = typeof options?.body === 'string' ? JSON.parse(options.body) : {}
        if (action !== 'video') return original(url, options)
        if (args.op === 'export') {
          ++job
          return send({status:'encoding',videoId:'job'+job,frames:500,total:2000,
            exportStats:{elapsedMs:24000, framesPerSecond:20, remainingMs:75000}})
        }
        if (args.op === 'cancel') { cancelledIds.push(args.videoId); return send({status:'idle'}) }
        if (args.op === 'status' && args.videoId === 'job1') return new Promise(resolve => {
          window.releaseOld = () => resolve(send({status:'encoding',videoId:'job1',frames:1800,total:2000}))
        })
        if (args.op === 'status') return send({status:'failed',videoId:'job'+job,error:'Test encoder failed'})
        throw Error('Unexpected video operation '+args.op)
      }
      videoExport.click()
    })()`)
    await wait(`typeof window.releaseOld === 'function' && !videoEncoding.hidden`)
    assert.equal(await evaluate('videoMeter.value'), 25)
    assert.match(await evaluate('videoEstimate.textContent'), /1:15/)
    assert.match(await evaluate('videoElapsed.textContent'), /0:24/)
    assert.match(await evaluate('videoRate.textContent'), /20\.0/)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 680, deviceScaleFactor: 1, mobile: false }, browser.sessionId)
    await evaluate(`window.dispatchEvent(new CustomEvent('qxqy-ui-language-change', {detail:'en'}))`)
    assert.equal(await evaluate(`videoEstimate.textContent`), 'About 1:15 remaining')
    assert.equal(await evaluate('videoPanel.scrollWidth <= videoPanel.clientWidth'), true)
    await evaluate('videoClose.click()')
    await wait(`!videoPanel.open && videoToggle.textContent.includes('25%')`)
    await evaluate('videoToggle.click(); videoCancel.click(); videoCancel.click()')
    await wait('videoEncoding.hidden && !videoExport.disabled && videoCancel.hidden')
    assert.deepEqual(await evaluate('cancelledIds'), ['job1'])
    await evaluate('videoExport.click()')
    await wait('!videoEncoding.hidden && !videoCancel.hidden')
    await evaluate('releaseOld()')
    await wait(`videoError.textContent.includes('Test encoder failed') && videoEncoding.hidden && !videoExport.disabled`)
    assert.equal(await evaluate(`videoCancel.hidden && !videoToggle.dataset.progress`), true)
    await evaluate('videoExport.click()')
    await wait('!videoEncoding.hidden && !videoCancel.hidden')
    await evaluate('videoClose.click()')
    await wait(`!videoNotice.hidden && videoNotice.textContent.includes('Export failed')`)
    assert.equal(await evaluate('videoPanel.open'), false)
    await evaluate('videoToggle.click()')
    await wait(`videoPanel.open && videoError.textContent.includes('Test encoder failed')`)
    assert.deepEqual(browser.errors, [])
  })

test('driver takeover keeps a playable local download without offering stale timeline actions',
  { skip: !process.env.QXQY_BROWSER, timeout: 60000 }, async t => {
    const { app, browser } = await browserFixture(t)
    const { evaluate, wait } = browser
    await captureDownloads(browser)
    await browser.navigate(`${app.url}/editor/play#takeover`)
    await wait(`document.querySelector('#state')?.textContent.includes('试玩运行中')`)
    await evaluate('videoToggle.click()')
    await wait('videoPanel.open && !videoStart.disabled')
    await evaluate('videoSound.checked = false; videoStart.click()')
    await wait(`videoToggle.textContent.includes('0:01')`)
    await play(app, 'takeover', 'start', { driverId: 'next' })
    await wait('videoPanel.open && !videoToggle.dataset.live && videoPreview.readyState >= 2')
    assert.equal(await evaluate('videoMark.hidden && videoCopy.hidden && videoNotes.hidden'), true)
    assert.match(await evaluate('videoInfo.textContent'), /下载/)
    await evaluate('videoDownload.click()')
    await wait('exportDownloads.length === 1')
    assert.deepEqual(await evaluate('exportDownloads[0].bytes.slice(0,4)'), [0x1a, 0x45, 0xdf, 0xa3])
    assert.equal((await play(app, 'takeover', 'get', { driverId: 'next' })).running, true)
    assert.deepEqual(browser.errors, [])
  })

test('a 1/60 s AI marker can be reopened and saved in the browser without creating another marker',
  { skip: !process.env.QXQY_BROWSER, timeout: 60000 }, async t => {
    const { app, browser } = await browserFixture(t)
    const { evaluate, wait } = browser
    const video = args => play(app, 'timing', 'video', args)
    const at = 1/60
    const { videoId } = await video({ op: 'export', fps: 60, duration: .2, audio: false,
      case: { dt: at, playerCount: 2, events: [{ kind: 'view', t: at, playerIndex: 2 }] } })
    while ((await video({ op: 'status', videoId })).status === 'encoding') await delay(40)
    await video({ op: 'annotate', videoId, at, revision: 0, annotations: [{ type: 'point', targetId: 2, text: 'player two' }] })
    await browser.navigate(`${app.url}/editor/play?video=1#${videoId}`)
    await wait('videoPreview.readyState >= 2 && videoMarks.children.length === 1')
    await wait('!videoNext.hidden && !videoNext.disabled')
    assert.equal(await evaluate('videoPrev.disabled'), true)
    await evaluate('videoNext.click()')
    await wait(`!videoPreview.seeking && videoPosition.textContent.includes('0.017 s (2 / 12)')`)
    await evaluate('videoNext.click()')
    await wait(`!videoPreview.seeking && videoPosition.textContent.includes('0.033 s (3 / 12)')`)
    await evaluate('videoPrev.click()')
    await wait(`!videoPreview.seeking && videoPosition.textContent.includes('0.017 s (2 / 12)')`)
    await evaluate('videoPrev.click()')
    await wait('!videoPreview.seeking && videoPreview.currentTime === 0')
    await evaluate('videoMarks.firstChild.click()')
    await wait('!videoPreview.seeking && videoPreview.currentTime > 0')
    await evaluate('videoMark.click()')
    await wait(`document.querySelector('.anno-item')`)
    assert.match(await evaluate(`document.querySelector('.anno-title').textContent`), /P2/)
    assert.match(await evaluate(`document.querySelector('.anno-item').textContent`), /player two/)
    await evaluate(`document.querySelector('.anno-update').click()`)
    await wait('videoPanel.open')
    const result = await video({ op: 'get', videoId })
    assert.equal(result.revision, 2)
    assert.deepEqual(result.markers, [.017])
    assert.equal(result.notes[0].state.viewPlayerIndex, 2)
    assert.deepEqual(browser.errors, [])
  })
