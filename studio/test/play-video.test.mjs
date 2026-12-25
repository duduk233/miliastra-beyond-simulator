import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { SimulatorController } from '../host/controller.js'
import { createWebm } from '../host/video-encoder.js'
import { renderVideo } from '../host/video-render.js'
import { serveByteRange } from '../host/http-range.js'
import { sharedAudioAssets } from '../host/audio-assets.js'
import { createStudio } from '../index.js'
import { PassThrough } from 'node:stream'
import { tone } from './fixtures/tone.js'
import { createCanvas } from '@napi-rs/canvas'
import { BufferSource, Input, WEBM } from 'mediabunny'

async function recordingFixture(t, args) {
  const root = await mkdtemp(join(tmpdir(), 'qx-video-'))
  const c = new SimulatorController(root, { clockMode: 'manual' })
  t.after(async () => { await c.dispose(); await rm(root, { recursive: true, force: true }) })
  const video = (op, args = {}) => c.play('video', { op, ...args })
  async function ready(status) {
    const { videoId, total } = status
    while (status.status === 'encoding') {
      await delay(40)
      status = await video('status', { videoId })
    }
    assert.equal(status.status, 'ready', status.error)
    assert.equal(status.frames, total)
    return status
  }
  await c.play('start', args)
  return { root, c, video, ready }
}

test('isolated replay video trims pauses, saves WebM and links annotations to recorded controls and input', { timeout: 60000 }, async t => {
  const { root, c, video, ready } = await recordingFixture(t)
  await video('start', { fps: 30, clicks: true })
  await c.play('step', { dt: .1 })
  await video('pause')
  await c.play('step', { dt: .2 })
  await video('resume')
  await c.play('pointer', { type: 'down', x: 50, y: 50 })
  await c.play('step', { dt: .1 })
  const status = await ready(await video('stop'))
  const { videoId } = status
  assert.equal(status.frames, 6)
  assert.equal(status.duration, .2)
  assert.equal((await c.play('get')).frame, 3)
  const { path } = await video('save', { videoId })
  const bytes = await readFile(join(root, path))
  assert.equal(bytes.readUInt32BE(), 0x1a45dfa3)
  assert.ok(bytes.includes('V_VP8') && bytes.includes('A_OPUS'))
  assert.deepEqual(Buffer.from((await video('chunk', { videoId, offset: 0 })).data, 'base64'), bytes)
  const at = .15
  const frame = await video('frame', { videoId, at })
  assert.ok(frame.state.time >= .3 && frame.state.recent.some(e => e.kind === 'pointer'))
  const edit = { videoId, at, revision: 0, annotations: [{ type: 'point', targetId: 2, text: 'move' }] }
  await video('annotate', edit)
  await assert.rejects(video('annotate', edit), /changed/)
  const { notes } = await video('get', { videoId })
  assert.equal(notes[0].state.videoTime, at)
  assert.equal(notes[0].annotations[0].target.runtimeId, 2)
  await assert.rejects(video('export', { case: { events: [] }, duration: 301 }), /300/)
  await video('export', { case: { events: [] }, duration: 2, fps: 60, audio: false })
  await assert.rejects(video('frame', { videoId, at }), /expired/)
  await video('cancel')
  assert.equal((await video('status')).status, 'idle')
})

test('recording continues from the applied replay prefix and preserves its tick rate and player', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t, { fps: 30 })
  const report = await c.play('runCase', { case: { playerCount: 2, dt: 1/60, keyHintDevice: 'controller',
    events: [{ t: 1/60, kind: 'view', playerIndex: 2 }, { t: 2/60, kind: 'view', playerIndex: 1 }],
    asserts: [{ kind: 'log', at: 1/60, contains: 'fail before second input' }] } })
  assert.equal(report.passed, false)
  assert.equal((await c.play('get')).viewPlayerIndex, 2)
  await video('start', { fps: 60, audio: false })
  await c.play('step')
  await c.play('pointer', { type: 'down', x: 100, y: 90 })
  await c.play('step')
  const spec = await c.play('saveCase')
  assert.equal(spec.keyHintDevice, 'controller')
  assert.equal(spec.dt, 1/60)
  assert.deepEqual(spec.events.map(e => e.kind), ['view', 'pointer'])
  const { videoId } = await ready(await video('stop'))
  const start = await video('frame', { videoId, at: 0 })
  assert.equal(start.state.viewPlayerIndex, 2)
  assert.equal(start.state.frame, 1)
  const end = await video('frame', { videoId, at: .05 })
  assert.equal(end.state.viewPlayerIndex, 2)
  assert.equal(end.state.recent.at(-1).kind, 'pointer')
})

test('saved cases retain idle time and AI markers round-trip through millisecond player timestamps', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t, { fps: 60, playerCount: 2 })
  await c.play('step', { dt: 5 })
  const saved = await c.play('saveCase')
  assert.equal(saved.duration, 5)
  assert.equal((await c.play('history')).case.duration, 5)
  const idle = await video('export', { case: saved, audio: false })
  assert.equal(idle.total, 150)
  await video('cancel', { videoId: idle.videoId })
  await c.play('start', { fps: 60, playerCount: 2 })
  await c.play('step')
  await c.play('view', { playerIndex: 2 })
  const spec = await c.play('saveCase')
  const { videoId, frames } = await ready(await video('export', { case: spec, fps: 60, audio: false }))
  assert.equal(frames, 2)
  const at = 1/60
  assert.equal((await video('frame', { videoId, at })).state.viewPlayerIndex, 2)
  const annotations = [{ type: 'point', targetId: 2, text: 'second frame' }]
  const marked = await video('annotate', { videoId, at, revision: 0, annotations })
  assert.deepEqual(marked.markers, [.017])
  const reopened = await video('frame', { videoId, at: .017 })
  assert.equal(reopened.initial[0].text, 'second frame')
  const removed = await video('annotate', { videoId, at: .017, revision: reopened.revision, annotations: [] })
  assert.deepEqual(removed.markers, [])
  const downsampled = await ready(await video('export', { case: spec, fps: 30, audio: false }))
  assert.equal((await video('frame', { videoId: downsampled.videoId, at: .033 })).state.viewPlayerIndex, 2)
})

test('short segments share a single output clock across pauses', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t, { fps: 60 })
  await video('start', { fps: 30, audio: false })
  for (let i = 0; i < 10; i++) {
    if (i) await video('resume')
    await c.play('step')
    await video('pause')
    await c.play('step')
  }
  const { videoId, duration, frames } = await ready(await video('stop'))
  assert.equal(frames, 5)
  assert.equal(duration, 10/60)
  for (let i = 0; i < 5; i++) {
    const { state } = await video('frame', { videoId, at: i/30 })
    assert.equal(state.frame, i * 4)
  }
})

test('crossing the play limit retains the valid part and blocks late starts without losing the result', { timeout: 60000 }, async t => {
  const { c, video, ready } = await recordingFixture(t)
  await c.play('step', { dt: 299.9 })
  assert.equal((await video('start', { audio: false })).limit, 300)
  await c.play('step', { dt: 1 })
  await video('pause')
  await assert.rejects(video('resume'), /300/)
  const status = await ready(await video('stop'))
  assert.equal(status.frames, 3)
  assert.match(status.warnings.join(' '), /300/)
  await assert.rejects(video('start'), /300/)
  assert.equal((await video('status')).videoId, status.videoId)
})

test('silent 60 fps WebM includes the final frame in its duration', async t => {
  const canvas = createCanvas(64, 32)
  const encoder = await createWebm(64, 32, 60, false, new Set())
  for (let i = 0; i < 12; i++) await encoder.push(canvas, i)
  const input = new Input({ source: new BufferSource(await encoder.finish()), formats: [WEBM] })
  t.after(() => input.dispose())
  assert.equal(await input.getPrimaryAudioTrack(), null)
  assert.equal(await input.getDurationFromMetadata(), .2)
})

test('offline encoder mixes game MP3 audio into a playable Opus stream', async () => {
  const canvas = createCanvas(64, 32), warnings = new Set()
  const encode = async active => {
    const encoder = await createWebm(64, 32, 60, true, warnings, { get: async () => ({ data: tone }) })
    for (let i = 0; i < 12; i++) {
      await encoder.push(canvas, i)
      await encoder.mixUntil({ time: i/60, audio: { active }, effects: [] }, 0, (i+1)/60)
    }
    return encoder.finish()
  }
  const silence = await encode([]), sound = await encode([{ audioId: 1, startedAt: 0 }])
  assert.deepEqual([...warnings], [])
  assert.ok(sound.length > silence.length + 500)
})

test('audio survives a cut shorter than one output frame without adding video frames', async t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path: 'tone.lua',
    source: `function OnStart()
      script.object:AddKeyEventListener(Enum.KeyEventType.KeyboardCraftspersonKey1Down, function() game.PlayAudio2D(10008) end)
    end` })
  const get = t.mock.method(sharedAudioAssets(), 'get', async () => ({ data: tone }))
  const spec = { dt: 1/60, events: [{ t: .05, kind: 'key', payload: { typeName: 'KeyboardCraftspersonKey1Down' } }] }
  const render = segments => renderVideo(studio, { spec, fps: 30, audio: true, segments }, () => {})
  const silence = await render([[0, 1/30]])
  assert.equal(get.mock.callCount(), 0)
  const joined = await render([[0, 1/60], [.3, .3 + 1/60]])
  assert.equal(joined.frames, 1)
  assert.equal(joined.track.duration, 1/30)
  assert.deepEqual(joined.warnings, [])
  assert.equal(get.mock.callCount(), 1)
  assert.ok(joined.data.length > silence.data.length + 100)
})

test('serveByteRange streams 200, 206 byte slices, 304 ETag and 416 errors from memory and disk', async t => {
  const root = await mkdtemp(join(tmpdir(), 'qx-range-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz')
  const callRange = async (req, opts) => {
    const res = new PassThrough()
    let status = 200, headers = {}
    res.writeHead = (code, h = {}) => { status = code; headers = h; return res }
    const chunks = []
    res.on('data', chunk => chunks.push(Buffer.from(chunk)))
    const done = new Promise(resolve => res.on('finish', resolve))
    serveByteRange(req, res, opts)
    await done
    return { status, headers, body: Buffer.concat(chunks).toString('utf8') }
  }
  const full = await callRange({ method: 'GET', headers: {} }, { data: payload, etag: '"v1"', filename: 'clip.webm' })
  assert.equal(full.status, 200)
  assert.equal(full.headers['accept-ranges'], 'bytes')
  assert.match(full.headers['content-disposition'], /clip\.webm/)
  assert.equal(full.body, payload.toString('utf8'))

  const slice = await callRange({ method: 'GET', headers: { range: 'bytes=10-15', 'if-range': '"v1"' } }, { data: payload, etag: '"v1"' })
  assert.equal(slice.status, 206)
  assert.equal(slice.headers['content-range'], `bytes 10-15/${payload.length}`)
  assert.equal(slice.body, 'abcdef')

  const suffix = await callRange({ method: 'GET', headers: { range: 'bytes=-4' } }, { data: payload })
  assert.equal(suffix.status, 206)
  assert.equal(suffix.body, 'wxyz')

  const cached = await callRange({ method: 'GET', headers: { 'if-none-match': '"v1"' } }, { data: payload, etag: '"v1"' })
  assert.equal(cached.status, 304)
  assert.equal(cached.body, '')

  const bad = await callRange({ method: 'GET', headers: { range: 'bytes=999-1000' } }, { data: payload })
  assert.equal(bad.status, 416)
  assert.equal(bad.headers['content-range'], `bytes */${payload.length}`)
})

test('wait:true, empty-stop safety, timestamp-scoped locking, compact/image frame, assertFailures and video diff', { timeout: 60000 }, async t => {
  const { c, video } = await recordingFixture(t)
  // Empty stop keeps recording active instead of silently mutating it into paused.
  await video('start', { fps: 30, audio: false })
  await assert.rejects(video('stop'), /No play time recorded/)
  assert.equal((await video('status')).status, 'recording')
  await c.play('step', { dt: 0.1 })
  const first = await video('stop', { wait: true })
  assert.equal(first.status, 'ready')
  assert.equal(first.frames, 3)

  // Concurrent markers at different timestamps merge cleanly; same timestamp rejects stale revision.
  const png1x1 = createCanvas(4, 4).toBuffer('image/png').toString('base64')
  await video('annotate', { videoId: first.videoId, at: 0, revision: 0, annotatedImage: png1x1,
    annotations: [{ type: 'point', origin: 'top-left', at: { x: 100, y: 100 }, text: 'top-left note' }] })
  await video('annotate', { videoId: first.videoId, at: 0.067, revision: 0,
    annotations: [{ type: 'point', targetId: 2, text: 'other timestamp merges' }] })
  await assert.rejects(video('annotate', { videoId: first.videoId, at: 0, revision: 0,
    annotations: [{ type: 'point', targetId: 2, text: 'stale same timestamp' }] }), /changed/)

  const compactFrame = await video('frame', { videoId: first.videoId, at: 0, compact: true, includeImage: true })
  assert.equal(compactFrame.scene, undefined)
  assert.equal(Buffer.isBuffer(compactFrame.data), true)
  assert.equal(compactFrame.initial[0].at.y, compactFrame.canvasHeight - 100)

  // Modify UI layout, export a second video with a failing assertion and diff against the archived first video.
  const snap = c.get()
  const child = snap.tree.find(row => row.depth > 0) || snap.tree[0]
  c.patch({ op: 'set', id: child.id, key: 'posX', value: 180, expectedRevision: snap.version })
  const second = await video('export', {
    wait: true, fps: 30, duration: 0.1, audio: false,
    case: { events: [], asserts: [{ kind: 'log', at: 0.03, contains: 'missing-expected-log' }] },
  })
  assert.equal(second.status, 'ready')
  assert.equal(second.assertFailures?.length, 1)
  const diff = await video('diff', { baseVideoId: first.videoId, videoId: second.videoId, at: 0 })
  assert.equal(diff.changed, true)
  assert.ok(diff.totalChanges >= 1)
})

test('archive reload preserves ready reviews/videos, read-only abort keeps shared Worker, and blank review invites work', { timeout: 60000 }, async t => {
  const { c, video } = await recordingFixture(t)
  c.saveArchive('game.save.json')
  // Blank 0-annotation review invite + atomic failed submit preservation.
  const shot = await c.playScreenshot({ inspect: true })
  assert.equal(shot.coordinates.origin, 'bottom-left')
  const shown = await c.captures.annotate({ action: 'show', captureId: shot.captureId, annotations: [] }, body => c.reviews.request(body))
  assert.equal(shown.count, 0)
  const validPng = shot.data.toString('base64')
  c.reviews.request({ action: 'submit', reviewId: shown.reviewId, revision: 0, annotatedImage: validPng,
    annotations: [{ type: 'point', at: { x: 80, y: 80 }, text: 'ok' }] })
  assert.throws(() => c.reviews.request({ action: 'submit', reviewId: shown.reviewId, revision: 1, annotatedImage: '',
    annotations: [{ type: 'point', at: { x: -10, y: -10 }, text: 'out of bounds' }] }))
  const fetched = await c.captures.annotate({ action: 'get', reviewId: shown.reviewId, includeImage: true }, body => c.reviews.request(body))
  assert.equal(Buffer.isBuffer(fetched.data), true)
  assert.equal(fetched.annotations.length, 1)

  // Aborting a read-only or page-polled get does not kill the shared play Worker.
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(c.play('get', { driverId: 'tab-1' }, abort.signal))
  assert.equal((await c.play('get')).running, true)

  // Same-path reload retains ready video & review, and active recording never deadlocks openArchive.
  const exported = await video('export', { wait: true, fps: 30, duration: 0.1, audio: false, case: { events: [] } })
  await c.openArchive('game.save.json', { reload: true, discard: true })
  assert.equal((await video('status', { videoId: exported.videoId })).videoId, exported.videoId)
  assert.equal((await c.captures.annotate({ action: 'get', reviewId: shown.reviewId }, body => c.reviews.request(body))).annotations.length, 1)
  await c.play('start')
  await video('start', { fps: 30, audio: false })
  await c.openArchive('game.save.json', { reload: true, discard: true })
  assert.equal((await video('status')).status, 'idle')
})
