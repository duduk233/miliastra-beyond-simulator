// Loaded only in a disposable replay Worker. No devices, child processes or
// system codecs. Both streams use elapsed time after removing pauses.
import { setImmediate } from 'node:timers/promises'
import { sharedAudioAssets } from './audio-assets.js'
import { sharedUIVfxAssets } from './ui-vfx-assets.js'

const RATE = 48000
const MAX_SINGLE_CLIP_CACHE_BYTES = 64 * 1024 * 1024
const MAX_TOTAL_AUDIO_CACHE_BYTES = 128 * 1024 * 1024

export async function createWebm(width, height, fps, sound, warnings, audioStore = sharedAudioAssets()) {
  const { LibAV } = await import('@libav.js/variant-webm')
  const av = await LibAV({ noworker: true })
  const cache = new Map()
  let terminated = false
  function dispose() {
    if (terminated) return
    terminated = true
    cache.clear()
    try { av.terminate() } catch {}
  }

  let video, audio, mux, file, src, scale, converted, previous
  try {
    await av.av_log_set_level(av.AV_LOG_ERROR)
    video = await av.ff_init_encoder('libvpx', {
      ctx: { width, height, pix_fmt: av.AV_PIX_FMT_YUV420P, bit_rate: 4_000_000, gop_size: fps * 2 },
      time_base: [1, fps], options: { deadline: 'realtime', 'cpu-used': '8', 'lag-in-frames': '0' },
    })
    audio = sound && await av.ff_init_encoder('libopus', {
      ctx: { sample_fmt: av.AV_SAMPLE_FMT_FLT, channels: 2, channel_layout: 3, sample_rate: RATE, bit_rate: 96000 },
      time_base: [1, RATE],
    })
    const streams = [[video[1], 1, fps]]
    if (audio) streams.push([audio[1], 1, RATE])
    ;[mux,, file] = await av.ff_init_muxer({ filename: 'play.webm', open: true }, streams)
    if (await av.avformat_write_header(mux, 0) < 0) throw new Error('WebM header failed')
    src = await av.av_frame_alloc()
    converted = await av.av_frame_alloc()
    scale = await av.sws_getContext(width, height, av.AV_PIX_FMT_RGBA, width, height, av.AV_PIX_FMT_YUV420P, 2, 0, 0, 0)
    if (!scale) throw new Error('Cannot prepare WebM color conversion')
  } catch (error) {
    dispose()
    throw error
  }

  let samples = 0, filled = 0, bytes = 0, cacheBytes = 0
  const pcm = sound && new Float32Array(audio[4] * 2)

  async function encode(encoder, frames, fin = false) {
    const [, context, frame, packet] = encoder
    const packets = await av.ff_encode_multi(context, frame, packet, frames, fin)
    for (const p of packets) {
      p.stream_index = encoder === video ? 0 : 1
      // VP8 may omit packet duration. WebM then ends at the last frame's
      // start, which also makes a single-frame silent clip unseekable.
      if (encoder === video) p.duration = 1 // codec time base is 1/fps
      bytes += p.data.length
      if (bytes > 128 * 1024 * 1024) throw new Error('Video exceeds 128 MiB. Export a shorter segment.')
    }
    await av.ff_write_multi(mux, packet, packets)
  }

  async function decode(key) {
    if (cache.has(key)) return cache.get(key)
    try {
      const { data } = await (typeof key === 'string' ? sharedUIVfxAssets() : audioStore).get(key)
      const { MPEGDecoder } = await import('mpg123-decoder')
      const decoder = new MPEGDecoder()
      await decoder.ready
      try {
        const clip = decoder.decode(data)
        if (!clip.samplesDecoded) throw new Error('No decoded samples')
        const clipBytes = clip.samplesDecoded * clip.channelData.length * 4
        if (clipBytes <= MAX_SINGLE_CLIP_CACHE_BYTES) {
          cacheBytes += clipBytes
          if (cacheBytes > MAX_TOTAL_AUDIO_CACHE_BYTES) { cache.clear(); cacheBytes = clipBytes }
          cache.set(key, clip)
        }
        return clip
      } finally { decoder.free() }
    } catch (error) {
      warnings.add(`Audio ${key}: ${error.message}`)
      cache.set(key, null)
      return null
    }
  }

  async function flushAudio() {
    await encode(audio, [{ pts: samples, data: pcm, channels: 2, channel_layout: 3, sample_rate: RATE, format: av.AV_SAMPLE_FMT_FLT }])
    samples += audio[4]; filled = 0; pcm.fill(0)
  }

  async function mixUntil(snapshot, offset, outputEnd) {
    const count = Math.round(outputEnd * RATE) - (samples + filled)
    if (count <= 0) return
    const voices = []
    const rows = [...snapshot.audio.active, ...snapshot.effects.filter(e => e.audioPath && e.playSoundEffect)]
    for (const row of rows.slice(-64)) {
      const clip = await decode(row.audioPath ?? row.audioId)
      if (clip) voices.push({ clip, start: (snapshot.time + offset - row.startedAt) * clip.sampleRate })
    }
    for (let i = 0; i < count; i++) {
      for (const { clip, start } of voices) {
        const position = start + i * clip.sampleRate / RATE
        const j = Math.floor(position), f = position - j
        if (j < 0 || j >= clip.samplesDecoded) continue
        for (let ch = 0; ch < 2; ch++) {
          const channel = clip.channelData[ch] || clip.channelData[0]
          pcm[filled * 2 + ch] += channel[j] * (1 - f) + (channel[j + 1] || 0) * f
        }
      }
      if (++filled === audio[4]) await flushAudio()
    }
  }

  return {
    mixUntil,
    dispose,
    async push(canvas, pts) {
      // The pipeline only repeats immutable readbacks. Canvas callers may
      // repaint the same surface, so they must always take a new readback.
      const data = canvas instanceof Uint8ClampedArray ? canvas : canvas.getContext('2d').getImageData(0, 0, width, height).data
      if (previous !== data) {
        if (data.length !== width * height * 4) throw new Error('Invalid WebM frame size')
        await av.ff_copyin_frame(src, { format: av.AV_PIX_FMT_RGBA, width, height, data, layout: [{ offset: 0, stride: width * 4 }] })
        await av.av_frame_unref(converted)
        if (await av.sws_scale_frame(scale, converted, src) < 0) throw new Error('WebM frame conversion failed')
        previous = data
      }
      // ff_encode_multi consumes the frame. Clone its header and reference
      // the same YUV planes; even a held scene gets a packet at every PTS.
      const dst = await av.av_frame_clone(converted)
      if (!dst) throw new Error('WebM frame allocation failed')
      await av.AVFrame_pts_s(dst, pts); await av.AVFrame_ptshi_s(dst, 0)
      await encode(video, [dst])
      // In-process LibAV may only yield to microtasks. Give Node a turn to
      // release native canvas buffers, even on an entirely cached scene.
      await setImmediate()
    },
    async finish() {
      try {
        await encode(video, [], true)
        if (audio) {
          if (filled) await flushAudio()
          await encode(audio, [], true)
        }
        if (await av.av_write_trailer(mux) < 0) throw new Error('WebM finalization failed')
        await av.ff_free_muxer(mux, file)
        return await av.readFile('play.webm')
      } finally {
        dispose()
      }
    },
  }
}
