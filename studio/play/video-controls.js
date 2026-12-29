import { fixWebmDuration } from '@fix-webm-duration/fix'
import { BufferTarget, CanvasSource, MediaStreamAudioTrackSource, Output, WebMOutputFormat,
  canEncodeAudio, canEncodeVideo } from 'mediabunny'
import { openPlayAnnotation } from './annotation.js'
import { browserAudioMutedByDefault } from './audio-policy.js'
import { drawClick } from './video-timeline.js'
import { failureText } from './case-controls.js'
import { subscribeLocale, t } from '../i18n.js'

function failureLabel(fail, at) {
  const update = Number.isSafeInteger(fail?.update) ? `  ${t('更新 {0}', fail.update)}` : ''
  return `⚠ ${at.toFixed(3)} s${update}  ${failureText(fail || {})}`
}

// The stage consists of an isolated Pixi surface and pairs of multiply/add
// effect planes. Composite only these game layers; never request screen access.
function paintStage(renderer, ctx, click) {
  const { width: w, height: h } = ctx.canvas
  const bg = ctx.createRadialGradient(w/2, h*.42, 0, w/2, h*.42, Math.hypot(w/2, h*.58))
  bg.addColorStop(0, '#123a6b'); bg.addColorStop(.72, '#061934'); bg.addColorStop(1, '#071426')
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h)
  const planes = renderer.effectHost?.querySelectorAll('canvas[data-ui-vfx]') || []
  function effects(z) {
    for (const plane of planes) {
      const s = plane.style
      if (s.display === 'none' || Number(s.zIndex) !== z) continue
      const width = parseFloat(s.width)*w/100, height = parseFloat(s.height)*h/100
      ctx.save()
      ctx.translate(parseFloat(s.left)*w/100 + width/2, parseFloat(s.top)*h/100 + height/2)
      const m = new DOMMatrix(s.transform)
      ctx.transform(m.a, m.b, m.c, m.d, 0, 0)
      ctx.globalCompositeOperation = s.mixBlendMode === 'multiply' ? 'multiply' : 'lighter'
      ctx.drawImage(plane, -width/2, -height/2, width, height)
      ctx.restore()
    }
  }
  effects(-1)
  // WebGL's back buffer may have been discarded after compositing.
  renderer.app.render()
  ctx.drawImage(renderer.canvas, 0, 0, w, h)
  effects(1)
  drawClick(ctx, click, h)
}

const $ = id => document.getElementById(id)
const stamp = time => `${Math.floor(time/60)}:${String(Math.floor(time%60)).padStart(2, '0')}`
const SVG_NS = 'http://www.w3.org/2000/svg'

// Explicit sample times keep short clips seekable even when the browser's
// MediaRecorder would still be buffering its first group of pictures.
async function stageRecorder(canvas, fps, audio, onError) {
  const { width, height } = canvas
  try {
    if (window.VideoEncoder && (!audio || (window.AudioEncoder && window.MediaStreamTrackProcessor)) &&
        await canEncodeVideo('vp8', { width, height }) && (!audio || await canEncodeAudio('opus'))) {
      const target = new BufferTarget()
      const output = new Output({ target, format: new WebMOutputFormat() })
      try {
        const video = new CanvasSource(canvas, { codec: 'vp8', bitrate: 5_000_000, latencyMode: 'realtime', keyFrameInterval: 1 })
        output.addVideoTrack(video)
        const sound = audio && new MediaStreamAudioTrackSource(audio, { codec: 'opus', bitrate: 96000 })
        if (sound) { output.addAudioTrack(sound); sound.errorPromise.catch(onError) }
        let bytes = 0, pending, last = -1
        target.onwrite = (_, end) => { bytes = Math.max(bytes, end) }
        await output.start()
        return {
          get bytes() { return bytes },
          add(at) {
            if (pending) return false
            last = at
            pending = video.add(at, 1/fps).catch(onError).finally(() => { pending = null })
            return true
          },
          pause: () => sound?.pause(), resume: () => sound?.resume(),
          async finish(duration) {
            sound?.pause()
            await pending
            const tail = Math.max(0, duration - 1/fps)
            if (last < 0 || (duration - last > 2/fps && tail > last)) await video.add(tail, 1/fps)
            await output.finalize()
            return new Blob([target.buffer], { type: 'video/webm' })
          },
          dispose() { if (output.state === 'started') void output.cancel().catch(() => {}) },
        }
      } catch (err) {
        if (output.state === 'started') void output.cancel().catch(() => {})
        throw err
      }
    }
  } catch { /* Fall back to MediaRecorder when WebCodecs initialization fails. */ }
  if (!window.MediaRecorder || !canvas.captureStream) throw new Error(t('浏览器不支持录制'))
  const mimeType = ['video/webm;codecs=vp8' + (audio ? ',opus' : ''), 'video/webm', 'video/mp4'].find(type => MediaRecorder.isTypeSupported(type))
  if (!mimeType) throw new Error(t('浏览器不支持录制'))
  const stream = canvas.captureStream(fps)
  if (audio) stream.addTrack(audio)
  const chunks = []
  let bytes = 0, recorder
  const dispose = () => {
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    for (const track of stream.getTracks()) track.stop()
  }
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000 })
    const done = new Promise(resolve => { recorder.onstop = resolve })
    recorder.ondataavailable = ({ data }) => { if (data.size) { chunks.push(data); bytes += data.size } }
    recorder.onerror = e => onError(e.error)
    recorder.start(1000)
    return {
      // captureStream only emits a frame when the 2D canvas is painted.
      needsPaint: true, get bytes() { return bytes }, add() { return true }, dispose,
      pause: () => recorder.pause(), resume: () => recorder.resume(),
      async finish(duration) {
        if (recorder.state !== 'inactive') recorder.stop()
        await done
        if (bytes < 256) throw new Error(t('没有可保存的视频帧'))
        const blob = new Blob(chunks, { type: recorder.mimeType })
        return blob.type.startsWith('video/webm') ? fixWebmDuration(blob, duration*1000, { logger: false }) : blob
      },
    }
  } catch (e) { dispose(); throw e }
}

export function mountVideoControls({ play, renderer, api, getCase, videoId: reviewId, videoUrl }) {
  const panel = $('videoPanel'), preview = $('videoPreview'), result = $('videoResult')
  const compareVideo = $('videoCompare'), compareToggle = $('videoCompareToggle'), stageBox = $('videoStage')
  const trackBar = $('videoTrackBar'), trackFill = $('videoTrackFill'), trackPins = $('videoTrackPins')
  const historyRow = $('videoHistoryRow'), historyClipsHost = $('videoHistoryClips'), assertsHost = $('videoAsserts')
  const prev = $('videoPrev'), next = $('videoNext'), position = $('videoPosition')
  const call = (op, args = {}) => api('video', { op, ...args })
  const abort = new AbortController()
  const { signal } = abort
  let live, current, framesAt = [], marking = false, disposed = false, timer, finishing, busy = false, encoding
  let pausedPlayForPanel = false, panelDismissedDuringExport = false, clipSeq = 0, noticeKey = ''
  const historyClips = []
  const localSampleTimes = new Map()
  preview.tabIndex = 0
  panel.tabIndex = -1

  const options = () => ({ audio: $('videoSound').checked, clicks: $('videoClicks').checked, fps: Number($('videoFps').value) })
  function button(id, icon, label) {
    const b = document.createElement('button')
    b.id = id; b.type = 'button'; b.hidden = true
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('class', 'ico')
    svg.setAttribute('aria-hidden', 'true')
    const use = document.createElementNS(SVG_NS, 'use')
    use.setAttribute('href', `#${icon}`)
    svg.append(use)
    const span = document.createElement('span')
    span.className = 'lbl opt'
    span.dataset.i18n = label
    span.textContent = t(label)
    b.append(svg, span)
    b._use = use
    b._label = span
    $('pause').before(b)
    return b
  }
  const toggle = button('videoToggle', 'i-video', '录制')
  const pause = button('videoPause', 'i-pause', '暂停录制')
  const stop = button('videoStop', 'i-stop', '结束录制')
  const notice = document.createElement('span')
  notice.id = 'videoNotice'
  notice.className = 'video-notice'
  notice.hidden = true
  $('pause').before(notice)
  toggle.hidden = false

  function setNotice(key = '') {
    noticeKey = key
    notice.hidden = !key
    notice.textContent = key ? t(key) : ''
    toggle.title = key ? t(key) : ''
  }

  function restoreToggleLabel() {
    delete toggle.dataset.progress
    const label = reviewId ? '视频批注' : '录制'
    toggle._label.dataset.i18n = label
    toggle._label.textContent = t(label)
  }

  function renderEncoding() {
    if (!encoding) return
    const { frames, total, exportStats: stats } = encoding
    const percent = total > 0 ? Math.min(99, Math.floor(frames * 100 / total)) : 0
    $('videoEncoding').hidden = false
    $('videoEncodingLabel').textContent = !total ? t('正在准备导出…')
      : frames === total ? t('正在完成导出…') : t('正在导出回放')
    $('videoFrames').textContent = total ? t('已处理 {0} / {1} 帧', frames, total) : ''
    const meter = $('videoMeter')
    if (total) {
      meter.value = 100 * frames / total
      meter.setAttribute('aria-valuetext', $('videoFrames').textContent)
    } else {
      meter.removeAttribute('value')
      meter.removeAttribute('aria-valuetext')
    }
    $('videoElapsed').textContent = stats ? t('已用 {0}', stamp(stats.elapsedMs / 1000)) : ''
    $('videoRate').textContent = stats?.framesPerSecond > 0
      ? t('导出速度 {0} 帧/秒', stats.framesPerSecond.toFixed(stats.framesPerSecond < 1 ? 2 : 1)) : ''
    $('videoEstimate').textContent = stats?.remainingMs > 0
      ? t('预计还需 {0}', stamp(Math.ceil(stats.remainingMs / 1000))) : ''
    if (!panel.open) {
      toggle.dataset.progress = '1'
      delete toggle._label.dataset.i18n
      toggle._label.textContent = total ? `${percent}%` : '…'
      toggle.title = [$('videoFrames').textContent, $('videoEstimate').textContent].filter(Boolean).join('  ')
    }
  }

  function resetEncoding() {
    clearTimeout(timer)
    encoding = null
    panelDismissedDuringExport = false
    restoreToggleLabel()
    toggle.title = noticeKey ? t(noticeKey) : ''
    $('videoEncoding').hidden = true
    $('videoCancel').hidden = true
    $('videoProgress').textContent = ''
    lock(false)
  }

  function syncState() {
    if (disposed || reviewId) return
    $('videoStart').disabled = busy || !play?.running
    $('videoExport').disabled = busy || (!play?.running && !getCase?.())
    for (const id of ['videoSound', 'videoClicks', 'videoFps']) $(id).disabled = busy
  }

  function open() {
    if (panel.open || disposed) return
    if (!live && noticeKey) setNotice('')
    void play?.releaseInputs()
    if (!live && play?.running && !play.snapshot?.paused) {
      pausedPlayForPanel = true
      void play.act('pause').catch(() => {})
    }
    syncState()
    panel.showModal()
    const focusTarget = !result.hidden ? preview : !$('videoStart').disabled ? $('videoStart') : panel
    focusTarget.focus?.({ preventScroll: true })
  }

  function error(e) {
    if (disposed) return
    $('videoError').textContent = t(e?.message || String(e))
    open()
  }
  function lock(value) {
    busy = value
    syncState()
  }
  function task(fn) {
    return async () => {
      $('videoError').textContent = ''
      try { await fn() } catch (e) { error(e) }
    }
  }

  function buildFramesAt(data) {
    if (!data) return []
    if (!data.bytes) {
      if (data.frameTimes?.length) return data.frameTimes
      const local = localSampleTimes.get(data.videoId)
      if (local?.length) return local
      return []
    }
    if (data.frames > 0 && data.fps > 0) {
      return Array.from({ length: data.frames }, (_, i) => Math.round(i * 1000 / data.fps) / 1000)
    }
    return []
  }

  function previousClip() {
    if (historyClips.length < 2) return null
    const idx = historyClips.findIndex(c => c.videoId === current?.videoId)
    if (idx > 0) return historyClips[idx - 1]
    return historyClips.find(c => c.videoId !== current?.videoId) || null
  }

  function syncCompare() {
    if (!compareVideo || !compareToggle) return
    const other = compareToggle.checked ? previousClip() : null
    if (!other) {
      compareVideo.pause()
      compareVideo.hidden = true
      stageBox?.classList.remove('ab-compare')
      return
    }
    stageBox?.classList.add('ab-compare')
    compareVideo.hidden = false
    if (compareVideo.dataset.videoId !== other.videoId) {
      compareVideo.dataset.videoId = other.videoId
      compareVideo.src = other.src
      compareVideo.addEventListener('loadedmetadata', () => {
        if (!compareVideo.hidden && Number.isFinite(compareVideo.duration)) {
          compareVideo.currentTime = Math.min(compareVideo.duration, preview.currentTime)
        }
      }, { once: true, signal })
    } else if (Number.isFinite(compareVideo.duration)) {
      compareVideo.currentTime = Math.min(compareVideo.duration, preview.currentTime)
    }
  }

  function renderHistoryClips() {
    if (!historyRow || !historyClipsHost) return
    historyRow.hidden = historyClips.length < 2
    if (historyClips.length < 2) {
      if (compareToggle) compareToggle.checked = false
      syncCompare()
      return
    }
    historyClipsHost.replaceChildren(...historyClips.map(clip => {
      const b = document.createElement('button')
      b.type = 'button'
      const kindLabel = t(clip.kind === 'live' ? '录制' : '导出')
      const dur = clip.duration > 0 ? ` ${clip.duration.toFixed(1)}s` : ''
      b.textContent = `#${clip.seq} ${kindLabel}${dur}`
      if (clip.videoId === current?.videoId) b.setAttribute('aria-current', 'true')
      b.onclick = () => void activateClip(clip)
      return b
    }))
    syncCompare()
  }

  function rememberClip({ videoId, src, downloadHref, downloadName, isBlob = false, localOnly = false }) {
    const idx = historyClips.findIndex(c => c.videoId === videoId)
    if (idx >= 0) {
      const existing = historyClips[idx]
      if (existing.isBlob && existing.src !== src) URL.revokeObjectURL(existing.src)
      Object.assign(existing, { src, downloadHref, downloadName, isBlob, localOnly })
    } else {
      historyClips.push({
        videoId, src, downloadHref, downloadName, isBlob, localOnly,
        kind: isBlob ? 'live' : 'export', seq: ++clipSeq, duration: 0, data: null,
      })
      while (historyClips.length > 3) {
        const evicted = historyClips.shift()
        if (evicted.isBlob) URL.revokeObjectURL(evicted.src)
        localSampleTimes.delete(evicted.videoId)
      }
    }
    renderHistoryClips()
  }

  function clearPreview() {
    preview.pause(); preview.removeAttribute('src'); preview.load()
    if (compareVideo) { compareVideo.pause(); compareVideo.hidden = true }
    stageBox?.classList.remove('ab-compare')
    current = null
    framesAt = []
    $('videoInfo').textContent = ''
    $('videoMarks').replaceChildren()
    if (assertsHost) { assertsHost.replaceChildren(); assertsHost.hidden = true }
    if (trackPins) trackPins.replaceChildren()
    if (trackBar) trackBar.hidden = true
    $('videoDownload').removeAttribute('href')
    position.textContent = ''
    prev.hidden = next.hidden = true
    for (const id of ['videoMark', 'videoNotes', 'videoCopy']) $(id).hidden = true
    result.hidden = true
  }

  function frameIndex() {
    if (!framesAt.length) return 0
    const tSec = Math.floor(preview.currentTime * 1000 + 0.05) / 1000
    let lo = 0, hi = framesAt.length - 1, ans = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (framesAt[mid] <= tSec + 1e-6) { ans = mid; lo = mid + 1 }
      else hi = mid - 1
    }
    return ans
  }

  function currentDuration() {
    const d = Number(current?.duration)
    if (d > 0) return d
    return Number.isFinite(preview.duration) && preview.duration > 0 ? preview.duration : 0
  }

  function updatePosition() {
    if (!current) return
    position.textContent = `${preview.currentTime.toFixed(3)} s`
    const totalFrames = framesAt.length
    prev.hidden = next.hidden = totalFrames <= 1
    let frameAt = preview.currentTime
    if (totalFrames > 1) {
      const index = frameIndex()
      frameAt = framesAt[index]
      position.textContent += ` (${index + 1} / ${totalFrames})`
      prev.disabled = preview.readyState < 2 || preview.seeking || index === 0
      next.disabled = preview.readyState < 2 || preview.seeking || index >= totalFrames - 1
    }
    const dur = currentDuration()
    if (trackBar && trackFill) {
      trackBar.hidden = !(dur > 0)
      trackFill.style.width = dur > 0 ? `${Math.min(100, Math.max(0, preview.currentTime / dur * 100))}%` : '0%'
    }
    const curAt = Math.round(Math.min(dur || Infinity, preview.currentTime) * 1000) / 1000
    let hitNote = false
    for (const b of $('videoMarks').children) {
      const match = typeof b._at === 'number' && (Math.abs(b._at - curAt) < 0.0015 || Math.abs(b._at - frameAt) < 0.0015)
      if (match) { hitNote = true; b.setAttribute('aria-current', 'true') }
      else b.removeAttribute('aria-current')
    }
    if (trackPins) {
      for (const pin of trackPins.children) {
        if (!pin._isNote) continue
        const match = Math.abs(pin._at - curAt) < 0.0015 || Math.abs(pin._at - frameAt) < 0.0015
        if (match) pin.setAttribute('aria-current', 'true')
        else pin.removeAttribute('aria-current')
      }
    }
    const markKey = hitNote ? '编辑当前帧批注' : '批注当前帧'
    if ($('videoMark').dataset.i18n !== markKey) {
      $('videoMark').dataset.i18n = markKey
      $('videoMark').textContent = t(markKey)
    }
  }

  function seek(at) {
    preview.pause()
    preview.currentTime = at
    if (compareVideo && !compareVideo.hidden) {
      compareVideo.pause()
      compareVideo.currentTime = Number.isFinite(compareVideo.duration) ? Math.min(compareVideo.duration, at) : at
    }
    updatePosition()
  }

  prev.onclick = () => {
    const index = frameIndex()
    if (index > 0) seek(framesAt[index - 1])
  }
  next.onclick = () => {
    const index = frameIndex()
    if (index < framesAt.length - 1) seek(framesAt[index + 1])
  }
  for (const event of ['loadedmetadata', 'loadeddata', 'timeupdate', 'seeking', 'seeked', 'pause']) {
    preview.addEventListener(event, updatePosition, { signal })
  }
  preview.addEventListener('play', () => {
    if (compareVideo && !compareVideo.hidden) {
      if (Number.isFinite(compareVideo.duration)) compareVideo.currentTime = Math.min(compareVideo.duration, preview.currentTime)
      void compareVideo.play().catch(() => {})
    }
  }, { signal })
  preview.addEventListener('pause', () => {
    if (compareVideo && !compareVideo.hidden) {
      compareVideo.pause()
      if (Number.isFinite(compareVideo.duration)) compareVideo.currentTime = Math.min(compareVideo.duration, preview.currentTime)
    }
  }, { signal })
  for (const event of ['seeking', 'seeked']) {
    preview.addEventListener(event, () => {
      if (compareVideo && !compareVideo.hidden && Number.isFinite(compareVideo.duration)) {
        compareVideo.currentTime = Math.min(compareVideo.duration, preview.currentTime)
      }
    }, { signal })
  }
  preview.addEventListener('ratechange', () => {
    if (compareVideo) compareVideo.playbackRate = preview.playbackRate
  }, { signal })
  compareToggle?.addEventListener('change', syncCompare, { signal })
  trackBar?.addEventListener('click', e => {
    const dur = currentDuration()
    const rect = trackBar.getBoundingClientRect()
    if (rect.width > 0 && dur > 0) {
      seek(Math.max(0, Math.min(dur, (e.clientX - rect.left) / rect.width * dur)))
    }
  }, { signal })

  panel.addEventListener('keydown', e => {
    if (result.hidden || e.altKey || e.ctrlKey || e.metaKey) return
    const target = e.target
    const tag = target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    if (e.code === 'Space' || e.key === ' ') {
      const onActionBtn = (tag === 'BUTTON' || tag === 'A') && target !== $('videoClose')
      if (onActionBtn) return
      e.preventDefault()
      if (preview.paused) void preview.play().catch(() => {})
      else preview.pause()
      return
    }
    if (e.key === ',' || (e.key === 'ArrowLeft' && preview.paused)) {
      if (!prev.hidden && !prev.disabled) { e.preventDefault(); prev.click() }
      return
    }
    if (e.key === '.' || (e.key === 'ArrowRight' && preview.paused)) {
      if (!next.hidden && !next.disabled) { e.preventDefault(); next.click() }
    }
  }, { signal })

  function renderNotesData(data) {
    current = data
    framesAt = buildFramesAt(data)
    const clip = historyClips.find(c => c.videoId === data.videoId)
    if (clip) {
      clip.duration = data.duration || clip.duration
      clip.localOnly = !!data.localOnly
      clip.data = data
    }
    if (data.localOnly) {
      for (const id of ['videoMark', 'videoNotes', 'videoCopy']) $(id).hidden = true
      $('videoMarks').replaceChildren()
      if (trackPins) trackPins.replaceChildren()
      if (assertsHost) { assertsHost.replaceChildren(); assertsHost.hidden = true }
      $('videoInfo').textContent = t('视频已保留在本窗口，请先下载。时间轴暂不可用，无法批注。')
      renderHistoryClips()
      updatePosition()
      return
    }
    for (const id of ['videoMark', 'videoNotes', 'videoCopy']) $(id).hidden = false
    const dur = Number(data.duration) || 0
    const notesList = data.notes || []
    $('videoMarks').replaceChildren(...notesList.map(({ state, annotations }) => {
      const b = document.createElement('button')
      b.type = 'button'
      const at = Number(state.videoTime || 0)
      b._at = Math.round(at * 1000) / 1000
      b.textContent = `${at.toFixed(3)} s  ${annotations.map(a => a.text || a.target?.name || a.type).join(' / ')}`
      b.onclick = () => seek(at)
      return b
    }))
    if (trackPins) {
      trackPins.replaceChildren()
      for (const { state, annotations } of notesList) {
        const at = Number(state.videoTime || 0)
        const pin = document.createElement('button')
        pin.type = 'button'
        pin.className = 'video-pin'
        pin._at = Math.round(at * 1000) / 1000
        pin._isNote = true
        pin.style.left = `${dur > 0 ? Math.min(100, Math.max(0, at / dur * 100)) : 0}%`
        pin.title = `${at.toFixed(3)} s  ${annotations.map(a => a.text || a.target?.name || a.type).join(' / ')}`
        pin.onclick = e => { e.stopPropagation(); seek(at) }
        trackPins.append(pin)
      }
      for (const fail of data.assertFailures || []) {
        const at = Number(fail?.at ?? fail?.failedAt ?? 0)
        const pin = document.createElement('button')
        pin.type = 'button'
        pin.className = 'video-pin assert-fail'
        pin._at = Math.round(at * 1000) / 1000
        pin.style.left = `${dur > 0 ? Math.min(100, Math.max(0, at / dur * 100)) : 0}%`
        pin.title = failureLabel(fail, at)
        pin.onclick = e => { e.stopPropagation(); seek(at) }
        trackPins.append(pin)
      }
    }
    if (assertsHost) {
      const failures = data.assertFailures || []
      assertsHost.hidden = !failures.length
      assertsHost.replaceChildren(...failures.map(fail => {
        const at = Number(fail?.at ?? fail?.failedAt ?? 0)
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'video-assert-btn'
        b.title = b.textContent = failureLabel(fail, at)
        b.onclick = () => seek(at)
        return b
      }))
    }
    const warnings = data.warnings?.length ? ' ' + data.warnings.map(w => t(w)).join(' ') : ''
    const elapsed = data.exportStats?.elapsedMs
    const timing = elapsed == null ? '' : '  ' + t('导出耗时 {0}', elapsed < 1000 ? `${elapsed} ms` : stamp(elapsed / 1000))
    $('videoInfo').textContent = `videoId: ${data.videoId}  ${Number(data.duration || 0).toFixed(2)} s  ${data.fps} FPS${timing}${warnings}`
    renderHistoryClips()
    updatePosition()
  }

  async function notes() {
    if (!current?.videoId) return
    const videoId = current.videoId
    const data = await call('get', { videoId })
    if (current?.videoId !== videoId || disposed) return
    renderNotesData(data)
  }

  async function activateClip(clip) {
    if (disposed || clip.videoId === current?.videoId) return
    $('videoError').textContent = ''
    preview.pause()
    current = clip.data ? { ...clip.data, localOnly: clip.localOnly } : { videoId: clip.videoId, localOnly: clip.localOnly }
    framesAt = buildFramesAt(current)
    preview.src = clip.src
    preview.muted = play ? (play.audio?.muted ?? true) : browserAudioMutedByDefault()
    $('videoDownload').href = clip.downloadHref
    $('videoDownload').download = clip.downloadName
    result.hidden = false
    if (clip.localOnly) {
      renderNotesData({ ...current, localOnly: true })
      return
    }
    try {
      await notes()
    } catch {
      clip.localOnly = true
      renderNotesData({ ...current, localOnly: true })
    }
  }

  function showUrl(src, downloadHref, videoId, { isBlob = false, ext = 'webm', localOnly = false, autoOpen = true } = {}) {
    if (disposed) return
    clearPreview()
    current = { videoId, localOnly }
    framesAt = buildFramesAt(current)
    const downloadName = `play-${videoId}.${ext}`
    preview.src = src
    preview.muted = play ? (play.audio?.muted ?? true) : browserAudioMutedByDefault()
    $('videoDownload').href = downloadHref
    $('videoDownload').download = downloadName
    rememberClip({ videoId, src, downloadHref, downloadName, isBlob, localOnly })
    result.hidden = false
    $('videoProgress').textContent = ''
    updatePosition()
    if (autoOpen) open()
  }

  function show(blob, videoId, { autoOpen = true } = {}) {
    if (disposed) return
    const blobUrl = URL.createObjectURL(blob)
    const ext = blob.type.startsWith('video/mp4') ? 'mp4' : 'webm'
    showUrl(blobUrl, blobUrl, videoId, { isBlob: true, ext, autoOpen })
  }

  async function receive(status) {
    if (disposed) return
    if (status.status === 'encoding') {
      encoding = status
      lock(true); $('videoCancel').hidden = false
      renderEncoding()
      clearTimeout(timer)
      timer = setTimeout(task(async () => {
        let next
        try {
          next = await call('status', { videoId: status.videoId })
        } catch (e) {
          if (disposed || encoding !== status) return
          resetEncoding()
          throw e
        }
        // receive() clears the active job before reporting an encoder error.
        // Only a stale transport response may be ignored after cancellation.
        if (encoding === status) await receive(next)
      }), panel.open && !document.hidden ? 500 : 1500)
      return
    }
    const autoOpen = !encoding || !panelDismissedDuringExport || panel.open
    resetEncoding()
    if (status.status === 'failed') {
      if (autoOpen) throw new Error(t(status.error))
      // Do not interrupt a resumed playtest with a modal error.
      setNotice('回放导出失败，点录制查看')
      return
    }
    if (status.status !== 'ready') return
    if (current?.videoId === status.videoId) return notes()
    if (!status.bytes) {
      if (reviewId) throw new Error(t('Live video is only available in its browser window'))
      return
    }
    if (typeof videoUrl === 'function') {
      showUrl(videoUrl(status.videoId, false), videoUrl(status.videoId, true), status.videoId, { autoOpen })
      await notes()
      if (!autoOpen) setNotice('回放视频已就绪')
      return
    }
    const parts = []
    lock(true)
    try {
      for (let offset = 0; !disposed && offset < status.bytes;) {
        $('videoProgress').textContent = `${t('正在加载…')} ${Math.min(99, Math.floor(offset * 100 / status.bytes))}%`
        const chunk = await call('chunk', { videoId: status.videoId, offset })
        const bin = atob(chunk.data)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        parts.push(bytes); offset += bytes.length
      }
      if (disposed) return
      show(new Blob(parts, { type: 'video/webm' }), status.videoId, { autoOpen })
      await notes()
      if (!autoOpen) setNotice('回放视频已就绪')
    } finally { lock(false) }
  }

  toggle.onclick = task(async () => {
    if (live) {
      $('videoProgress').textContent = live.paused
        ? t('录制已暂停，点击顶栏「继续录制」或「结束录制」')
        : `${t('正在录制…')} ${stamp(live.time())}`
      open()
      return
    }
    if (encoding) {
      panelDismissedDuringExport = false
      restoreToggleLabel()
    }
    open()
    if (current?.localOnly && !play?.running) return
    if (!busy) {
      const status = await call('status', { videoId: reviewId })
      if (!busy) await receive(status)
    }
  })

  function notifyParentVideoClosed() {
    if (reviewId && window.parent !== window) {
      window.parent.postMessage({ closedVideo: reviewId }, location.origin === 'null' ? '*' : location.origin)
    }
  }

  $('videoClose').onclick = () => panel.close()
  panel.onclose = () => {
    preview.pause()
    compareVideo?.pause()
    if (encoding) {
      panelDismissedDuringExport = true
      renderEncoding()
    }
    if (!marking && pausedPlayForPanel) {
      pausedPlayForPanel = false
      if (!play?.preempted && play?.running && play.snapshot?.paused) {
        void play.act('resume').catch(() => {})
      }
    }
    if (reviewId && !marking) notifyParentVideoClosed()
  }

  $('videoCancel').onclick = task(async () => {
    const videoId = encoding?.videoId
    if (!videoId) return
    clearTimeout(timer)
    encoding = null
    $('videoCancel').hidden = true
    try { await call('cancel', { videoId }) }
    finally { if (!disposed) resetEncoding() }
    if (!disposed) $('videoProgress').textContent = t('已取消导出')
  })
  $('videoExport').onclick = task(async () => {
    if (busy) return
    panelDismissedDuringExport = false
    lock(true)
    try {
      const saved = getCase?.({ exporting: true })
      $('videoProgress').textContent = ''
      encoding = { status: 'preparing' }
      renderEncoding()
      const spec = saved || await api('saveCase', { driverId: play.driverId })
      if (disposed) return
      if (spec.preempted) throw new Error(t('AI或其他进程开启了试玩，本试玩自动退出'))
      const status = await call('export', { ...options(), case: spec, fromPlay: !!play?.running })
      if (disposed) return
      clearPreview()
      await receive(status)
    } catch (e) { if (!disposed) resetEncoding(); throw e }
  })
  $('videoMark').onclick = task(async () => {
    preview.pause()
    compareVideo?.pause()
    if (preview.readyState < 2 || preview.seeking) throw new Error(t('请等待画面加载'))
    const at = Math.min(currentDuration() || Infinity, preview.currentTime)
    const canvas = document.createElement('canvas')
    canvas.width = preview.videoWidth; canvas.height = preview.videoHeight
    canvas.getContext('2d').drawImage(preview, 0, 0)
    const videoId = current.videoId
    const frame = await call('frame', { videoId, at })
    marking = true
    panel.close()
    openPlayAnnotation({ ...frame, data: canvas.toDataURL(),
      onVideoSave: (annotations, annotatedImage) => call('annotate', {
        videoId, at: frame.state.videoTime, revision: frame.revision, annotations,
        ...(annotatedImage ? { annotatedImage } : {}),
      }),
      onClose() { marking = false; open(); void notes().catch(error) },
    })
  })
  $('videoNotes').onclick = task(async () => {
    await notes()
    const a = document.createElement('a')
    a.download = `play-${current.videoId}.json`
    a.href = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2)], { type: 'application/json' }))
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  })
  $('videoCopy').onclick = task(async () => {
    await notes()
    const lines = (current.notes || []).map(({ state, annotations }) => {
      const who = state?.viewPlayerIndex ? ` [P${state.viewPlayerIndex}]` : ''
      const summary = annotations.map(a => {
        const target = a.target?.name ? `${a.target.name}(${a.target.kind})` : a.type
        return a.text ? `${target}: ${a.text}` : target
      }).join('；')
      return `- ${Number(state?.videoTime || 0).toFixed(3)}s${who} ${summary}`
    })
    const reply = [`请查看试玩视频批注 (videoId: ${current.videoId}, qxqy_studio_play action:video op:get)`, ...lines].join('\n')
    try { await navigator.clipboard.writeText(reply); $('videoProgress').textContent = t('已复制') }
    catch { window.prompt(t('请手动复制'), reply) }
  })

  const unsubscribeLocale = subscribeLocale(() => {
    if (encoding) renderEncoding()
    if (noticeKey) {
      notice.textContent = t(noticeKey)
      toggle.title = t(noticeKey)
    }
    if (current) renderNotesData(current)
  })

  const disposeAll = () => {
    disposed = true
    unsubscribeLocale()
    abort.abort()
    clearTimeout(timer)
    clearPreview()
    for (const clip of historyClips) if (clip.isBlob) URL.revokeObjectURL(clip.src)
    historyClips.length = 0
    localSampleTimes.clear()
  }

  if (reviewId) {
    const app = document.querySelector('.app')
    app?.classList.add('video-review-mode')
    for (const sel of ['.device', '.view-tabs', '#quickStartHint', '.views', 'footer.status']) {
      document.querySelector(sel)?.classList.add('hidden')
    }
    for (const id of ['keyInput', 'audio', 'pause', 'step', 'stop', 'restart']) $(id)?.classList.add('hidden')
    $('videoFps').parentElement.hidden = true
    panel.querySelector('small').hidden = true
    toggle._label.className = 'lbl'
    toggle._label.dataset.i18n = '视频批注'
    toggle._label.textContent = t('视频批注')
    $('videoHeading').dataset.i18n = '视频批注'
    $('videoHeading').textContent = t('视频批注')
    const closeBtn = $('close')
    if (closeBtn) {
      closeBtn.onclick = () => {
        if (window.parent !== window) notifyParentVideoClosed()
        else if (history.length > 1) history.back()
        else window.close()
      }
    }
    toggle.click()
    return {
      get active() { return false },
      get busy() { return marking || panel.open },
      syncState() {},
      dispose: disposeAll,
    }
  }

  if (!browserAudioMutedByDefault()) {
    addEventListener('beforeunload', e => {
      if (live || finishing || historyClips.some(c => c.localOnly)) {
        e.preventDefault()
        e.returnValue = ''
      }
    }, { signal })
  }

  function release(rec) {
    cancelAnimationFrame(rec.raf)
    rec.recorder?.dispose()
    rec.silence?.stop()
    rec.silence?.disconnect()
    if (rec.destination) play.audio.mix.disconnect(rec.destination)
    rec.audio?.stop()
    for (const id of ['playerCountSel', 'deviceSel', 'keyHintSel', 'runCase']) $(id).disabled = false
    delete toggle.dataset.live
    delete toggle.dataset.paused
    toggle._use.setAttribute('href', '#i-video')
    restoreToggleLabel()
    setNotice('')
    pause.hidden = stop.hidden = true
  }
  function finish() {
    if (!live) return finishing
    const rec = live
    live = null
    const duration = Math.max(.001, rec.time())
    localSampleTimes.set(rec.videoId, rec.samples.map(([ms]) => ms / 1000))
    finishing = (async () => {
      let finalized = false
      try {
        const blob = await rec.recorder.finish(duration)
        // The Blob belongs to this window even if another driver has already
        // taken over the game and discarded the host's annotation timeline.
        show(blob, rec.videoId)
        await call('liveEnd', { videoId: rec.videoId, duration, samples: rec.samples })
        finalized = true
        if (!disposed) await notes()
      } catch (e) {
        if (current?.videoId === rec.videoId) {
          renderNotesData({ ...current, duration, localOnly: !finalized })
        } else error(e)
        if (!finalized) void call('cancel', { videoId: rec.videoId }).catch(() => {})
      } finally { release(rec); lock(false); finishing = null }
    })()
    return finishing
  }
  pause.onclick = () => {
    if (!live) return
    if (live.paused) {
      live.recorder.resume(); live.start = performance.now(); live.paused = false; live.reset = true
      live.autoPausedByHidden = false
      delete toggle.dataset.paused
      setNotice('')
      $('videoProgress').textContent = ''
    } else {
      live.elapsed = live.time(); live.paused = true; live.recorder.pause()
      toggle.dataset.paused = '1'
    }
    const label = live.paused ? '继续录制' : '暂停录制'
    pause._use.setAttribute('href', live.paused ? '#i-play' : '#i-pause')
    pause._label.dataset.i18n = label
    pause._label.textContent = t(label)
    toggle._label.textContent = `${live.paused ? 'Ⅱ' : '●'} ${stamp(live.time())}`
  }
  stop.onclick = finish
  $('videoStart').onclick = task(async () => {
    if (busy || !play.running) return
    const { audio, clicks, fps } = options()
    const canvas = document.createElement('canvas')
    canvas.width = play.snapshot.canvasWidth; canvas.height = play.snapshot.canvasHeight
    const ctx = canvas.getContext('2d', { alpha: false })
    const rec = { elapsed: 0, samples: [], row: 0 }
    for (const id of ['playerCountSel', 'deviceSel', 'keyHintSel', 'runCase']) $(id).disabled = true
    lock(true)
    try {
      if (audio) {
        play.audio.unlock()
        const context = play.audio.ensureContext()
        await context.resume().catch(() => {})
        rec.destination = context.createMediaStreamDestination()
        play.audio.mix.connect(rec.destination)
        // Otherwise Chromium can stop supplying audio packets after the last
        // voice ends. Keep the capture branch clocked through silent gaps.
        rec.silence = context.createConstantSource()
        rec.silence.offset.value = 0
        rec.silence.connect(rec.destination)
        rec.silence.start()
        rec.audio = rec.destination.stream.getAudioTracks()[0]
      }
      if (pausedPlayForPanel) {
        pausedPlayForPanel = false
        if (!play.preempted && play.running && play.snapshot?.paused) {
          await play.act('resume').catch(() => {})
        }
      }
      const status = await call('liveStart', { fps, driverId: play.driverId })
      rec.videoId = status.videoId
      rec.recorder = await stageRecorder(canvas, fps, rec.audio, e => {
        if (live === rec) { error(e); void finish() }
      })
      clearPreview()
      rec.time = () => rec.elapsed + (rec.paused ? 0 : (performance.now() - rec.start)/1000)
      let next = 0, first = true, painted
      const draw = now => {
        if (live !== rec) return
        if (rec.time() >= 3600 || rec.recorder.bytes >= 256 * 1024 * 1024) { void finish(); return }
        if (now >= next && !rec.paused) {
          const at = first ? 0 : rec.time()
          try {
            const click = clicks && rec.clickUntil > now ? rec.click : null
            // Reuse the composed frame while the stage is static. Reading the
            // WebGL buffer back every tick can stall both play and audio.
            const dynamic = click || renderer.effectHost?.querySelector('canvas[data-ui-vfx]')
            if (first || rec.recorder.needsPaint || dynamic || painted !== renderer.visualRevision) {
              paintStage(renderer, ctx, click)
              painted = dynamic ? null : renderer.visualRevision
            }
            if (rec.recorder.add(at) && rec.samples.at(-1)?.[1] !== rec.row) rec.samples.push([Math.round(at * 1000), rec.row])
          } catch (e) { error(e); void finish(); return }
          first = false
          next = (now - next > 1000/fps ? now : next) + 1000/fps
        }
        toggle._label.textContent = `${rec.paused ? 'Ⅱ' : '●'} ${stamp(rec.time())}`
        rec.raf = requestAnimationFrame(draw)
      }
      rec.start = performance.now(); live = rec
      pause.hidden = stop.hidden = false
      pause._use.setAttribute('href', '#i-pause')
      pause._label.dataset.i18n = '暂停录制'
      pause._label.textContent = t('暂停录制')
      delete toggle._label.dataset.i18n
      delete toggle.dataset.paused
      toggle._use.setAttribute('href', '#i-record')
      toggle.dataset.live = '1'
      setNotice('')
      panel.close()
      draw(rec.start)
    } catch (e) {
      live = null
      if (rec.videoId) await call('cancel', { videoId: rec.videoId }).catch(() => {})
      release(rec); lock(false); throw e
    }
  })
  renderer.canvas.parentElement.addEventListener('pointerdown', e => {
    if (!live || live.paused) return
    const rect = renderer.canvas.getBoundingClientRect()
    live.click = { x: (e.clientX - rect.left)/rect.width*play.snapshot.canvasWidth, y: (rect.bottom-e.clientY)/rect.height*play.snapshot.canvasHeight }
    live.clickUntil = performance.now() + 280
  }, { signal })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && live && !live.paused) {
      live.autoPausedByHidden = true
      pause.click()
    } else if (!document.hidden && live && live.paused && live.autoPausedByHidden) {
      const msgKey = '切入后台已自动暂停录制，点击「继续录制」恢复'
      setNotice(msgKey)
      $('videoProgress').textContent = t(msgKey)
    }
  }, { signal })
  syncState()
  return {
    get active() { return !!live || !!finishing },
    get busy() { return marking || panel.open },
    syncState,
    presented(snapshot) {
      if (live && snapshot.videoId === live.videoId && snapshot.videoRow >= 0) live.row = snapshot.videoRow
    },
    frameArgs(args) {
      if (!live || live.paused) return args
      const reset = live.reset
      live.reset = false
      return { ...args, ...(reset ? { sceneRev: 0 } : {}), videoId: live.videoId, videoTime: live.time() }
    },
    finish,
    dispose() {
      if (live) {
        void call('cancel', { videoId: live.videoId }).catch(() => {})
        release(live); live = null
      }
      disposeAll()
    },
  }
}
