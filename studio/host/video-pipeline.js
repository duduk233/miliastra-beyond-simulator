import { availableParallelism, freemem } from 'node:os'
import { Worker, workerData } from 'node:worker_threads'
import { createVideoTintCache, renderScenePng } from '../host-png.js'
import { drawClick } from '../play/video-timeline.js'
import { sharedImageAssets } from './image-assets.js'
import { localFont } from './local-font.js'
import { createWebm } from './video-encoder.js'

function createPainter(count, prepared) {
  const tintCache = createVideoTintCache(Math.floor(64 * 1024 * 1024 / count), Math.floor(1024 / count))
  return async ({ scene, width, height, point }) => {
    tintCache.beginFrame()
    const assets = await sharedImageAssets().prepare(scene.nodes)
    prepared?.()
    const canvas = renderScenePng(scene, width, height, { ...assets, tintCache, returnCanvas: true })
    const ctx = canvas.getContext('2d')
    if (point) drawClick(ctx, point, height)
    const data = ctx.getImageData(0, 0, width, height).data
    return { data, warnings: assets.warnings }
  }
}

// One outstanding frame per painter. The coordinator drains them in submission
// order, so an expensive frame cannot cause an unbounded queue of later images.
function lane(options, catalogs) {
  const font = options.painters ? (workerData?.localFont ?? localFont()?.data) : null
  const worker = new Worker(new URL('./worker.js', import.meta.url), {
    execArgv: [], workerData: { ...options, catalogs, localFont: font ?? null },
  })
  let pending, failure
  function fail(error) {
    failure = error
    pending?.prepared?.()
    pending?.reject(error)
    pending = null
  }
  worker.on('error', fail)
  worker.on('exit', code => fail(new Error(`Video pipeline worker exited (${code})`)))
  worker.on('message', value => {
    if (!pending) return
    if (value.error) return fail(new Error(value.error))
    if (value.prepared) return pending.prepared()
    pending.resolve(value)
    pending = null
  })
  return {
    send(frame, transfer, prepared) {
      if (failure) throw failure
      if (pending) throw new Error('Video pipeline worker busy')
      const result = new Promise((resolve, reject) => { pending = { resolve, reject, prepared } })
      // Errors surface when the ordered consumer reaches this frame. On early
      // exit, dispose can terminate a lane whose result will never be awaited.
      result.catch(() => {})
      try { worker.postMessage(frame, transfer) }
      catch (error) { fail(error); throw error }
      return result
    },
    close: () => worker.terminate(),
  }
}

// This entry is shared by the source tree and every bundled worker.js.
export function startVideoLane(port, { painters, codec }) {
  const paint = painters && createPainter(painters, () => port.postMessage({ prepared: true }))
  const warnings = new Set()
  let encoder, pixels
  port.on('message', async frame => {
    try {
      if (paint) {
        const result = await paint(frame)
        // Native ImageData owns external memory that Node cannot transfer.
        const data = result.data.slice()
        port.postMessage({ data, warnings: result.warnings }, [data.buffer])
      } else {
        encoder ||= await createWebm(...codec, warnings)
        for (const args of frame.mix) await encoder.mixUntil(...args)
        if (frame.pts !== undefined) {
          pixels = frame.data ?? pixels
          await encoder.push(pixels, frame.pts)
        }
        const data = frame.finish && await encoder.finish()
        port.postMessage({ data, warnings: [...warnings] }, data ? [data.buffer] : [])
        warnings.clear()
      }
    } catch (error) {
      encoder?.dispose()
      port.postMessage({ error: error.message || String(error) })
    }
  })
}

// Leave a CPU for replay and another for encoding. Reserve 512 MiB for replay
// and the codec, then allow 512 MiB per isolate, decoded assets and canvases.
// This is an admission heuristic; the OS or container can change its limits.
export function videoPainterCount(threads = availableParallelism(), memory = process.availableMemory?.() ?? freemem(),
  cap = process.env.QXQY_VIDEO_PAINTERS) {
  const limit = /^[1-4]$/.test(cap) ? Number(cap) : 4
  return Math.max(1, Math.min(limit, threads - 2, Math.floor(memory / (512 * 1024 * 1024)) - 1))
}

export function videoPipeline(frames, catalogs, codec, warnings, progress, count = videoPainterCount()) {
  const lanes = [], queue = []
  let next = 0, encoder, remote, pending, picture, last, prepared, mix = []

  async function consume() {
    if (!pending) return
    const { result, pts } = pending
    const value = await result
    for (const warning of value.warnings) warnings.add(warning)
    if ((pts + 1) % 10 === 0) progress(pts + 1)
    pending = null
  }

  async function drain() {
    const { picture, pts, mix } = queue.shift()
    const result = await picture
    for (const item of result.warnings) warnings.add(`${item.imageSource}:${item.imageId} [${item.code}]: ${item.error}`)
    if (remote) {
      await consume()
      // A repeated picture reuses the encoder's previous transferred buffer.
      const data = picture === last ? null : result.data
      pending = { pts, result: remote.send({ mix, pts, data }, data ? [data.buffer] : []) }
      last = picture
    } else {
      encoder ||= await createWebm(...codec, warnings)
      for (const args of mix) await encoder.mixUntil(...args)
      await encoder.push(result.data, pts)
      if ((pts + 1) % 10 === 0) progress(pts + 1)
    }
  }

  async function flush(finish) {
    while (queue.length) await drain()
    await consume()
    if (remote) {
      const result = await remote.send({ mix, finish })
      for (const warning of result.warnings) warnings.add(warning)
      mix = []
      return result.data
    }
    encoder ||= await createWebm(...codec, warnings)
    for (const args of mix) await encoder.mixUntil(...args)
    mix = []
    if (finish) return encoder.finish()
  }

  return {
    async push(frame, pts) {
      if (!lanes.length) {
        if (!encoder && frames >= 10 && frame.scene.nodes.length >= 200 && count >= 2) {
          try {
            for (let i = 0; i < count; i++) lanes.push(lane({ painters: count }, catalogs))
            remote = lane({ codec }, catalogs)
          } catch {
            // No frame or audio interval was consumed. A host that cannot
            // allocate the whole pool can still use the serial implementation.
            await Promise.all(lanes.splice(0).map(painter => painter.close()))
            warnings.add('Could not start parallel video workers. Using serial rendering.')
          }
        }
        if (!remote) lanes.push({ send: createPainter(1) })
      }
      if (frame && remote) {
        // Keep preview reads in replay order and the existing four-request
        // asset limit. Only rasterization and readback overlap across lanes.
        await prepared
        let release
        prepared = new Promise(resolve => { release = resolve })
        picture = lanes[next++ % lanes.length].send(frame, undefined, release)
      } else if (frame) picture = lanes[0].send(frame)
      queue.push({ picture, pts, mix })
      mix = []
      if (queue.length >= lanes.length) await drain()
    },
    async mixUntil({ time, audio, effects }, offset, end) {
      mix.push([{ time, audio: { active: audio.active }, effects }, offset, end])
      // A variable clock can contain arbitrarily many updates per picture.
      if (mix.length >= 32) await flush(false)
    },
    finish: () => flush(true),
    async dispose() {
      encoder?.dispose()
      await Promise.all([remote?.close(), ...lanes.map(l => l.close?.())])
    },
  }
}
