import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { DiskAssetStore, defaultAssetCacheDir } from './asset-cache.js'
import { validateMp3 } from './audio-assets.js'
import { UI_VFX_SOURCE, UI_VFX_VERSION, UI_VFX_PREFIX, uiVfxMedia, validateVfxRow } from '../assets/ui-vfx-catalog.js'

const types = { webm: 'video/webm', png: 'image/png', mp3: 'audio/mpeg' }
const limits = { video: 8 * 1024 * 1024, icon: 4 * 1024 * 1024, audio: 8 * 1024 * 1024 }
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function normalizePath(value) {
  if (typeof value !== 'string') throw new Error('Invalid UI effect media path')
  return value.replace(/^\//, '')
}

// The live catalog has no durations or hashes. Normalize only fixed paths,
// dimensions and scope; media stays untouched until a browser or host requests it.
export function parseVfxCatalog(json) {
  if (!Array.isArray(json?.data) || !json.data.length) throw new Error('Invalid UI effect catalog')
  return json.data.map(item => {
    const id = Number(item.id)
    if (item.id !== id && item.id !== String(id)) throw new Error('Invalid UI effect ID')
    if (!Array.isArray(item.audioPath)) throw new Error(`Invalid UI effect audio list: ${id}`)
    const audio = item.audioPath.map(normalizePath)
    if (item.hasAudio != null && item.hasAudio !== (audio.length > 0)) {
      throw new Error(`Inconsistent UI effect audio flag: ${id}`)
    }
    const row = { id, scope: item.scope, width: item.width, height: item.height, loop: item.isLoop,
      video: normalizePath(item.path), icon: normalizePath(item.icon), audio, duration: null }
    validateVfxRow(row)
    return row
  })
}

function webm(data) {
  if (data.length < 32 || data.readUInt32BE(0) !== 0x1a45dfa3) return false
  return data.subarray(0, 64).includes(Buffer.from('webm'))
}

function png(data) {
  if (data.length < 33 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) return false
  if (data.readUInt32BE(8) !== 13 || data.subarray(12, 16).toString() !== 'IHDR') return false
  const width = data.readUInt32BE(16), height = data.readUInt32BE(20)
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 16_777_216
}

function mediaOk(kind, data) {
  if (kind === 'video') return webm(data)
  if (kind === 'icon') return png(data)
  validateMp3(data)
  return true
}

const hash = data => createHash('sha256').update(data).digest('hex')

class MediaStore extends DiskAssetStore {
  constructor(kind, options, media) {
    const extension = { video: 'webm', icon: 'png', audio: 'mp3' }[kind]
    super({ ...options, version: `${UI_VFX_VERSION}/${kind}`, extension,
      accepts: id => /^[0-9]+(?:_[0-9]+)?$/.test(String(id)) && !!media(`${kind}/${id}.${extension}`) })
    this.kind = kind
    this.media = media
  }

  meta(id) {
    const meta = this.media(`${this.kind}/${id}.${this.extension}`)
    if (!meta) throw new Error('UI effect media is not in the catalog')
    return meta
  }

  // DiskAssetStore already computes the SHA-256 as its quoted ETag. Compare
  // it to the built-in inventory or the digest of the first verified download.
  async cached(path) {
    const value = await super.cached(path)
    if (!value) return null
    const id = basename(path, `.${this.extension}`)
    try {
      const meta = this.meta(id)
      const expected = meta.dynamic ? JSON.parse(await readFile(`${path}.json`, 'utf8')) : meta
      if (value.data.length !== expected.bytes || value.etag !== `"${expected.sha256}"`) return null
      if (meta.dynamic && (value.data.length > limits[this.kind] || !mediaOk(this.kind, value.data))) return null
      return value
    } catch { return null }
  }

  decode() { return {} }
  async produce(id, signal, refresh) {
    const meta = this.meta(id)
    const data = await this.download(`${this.kind}/${id}.${this.extension}`, limits[this.kind], signal, refresh)
    if (meta.dynamic) {
      if (!mediaOk(this.kind, data)) throw new Error('UI effect media has an invalid signature')
      const digest = { bytes: data.length, sha256: hash(data) }
      await writeFile(join(this.directory, `${id}.${this.extension}.json`), JSON.stringify(digest))
    } else if (data.length !== meta.bytes || hash(data) !== meta.sha256) {
      throw new Error('UI effect media failed integrity check')
    }
    return data
  }
}

export class UIVfxAssetStore {
  constructor({ cacheDir = process.env.QXQY_UI_VFX_CACHE_DIR || defaultAssetCacheDir('ui-vfx'),
    source = process.env.QXQY_UI_VFX_SOURCE || UI_VFX_SOURCE, fetch: fetcher = globalThis.fetch, timeout = 12_000, media = uiVfxMedia } = {}) {
    this.stores = Object.fromEntries(['video', 'icon', 'audio'].map(kind => [kind, new MediaStore(kind, { cacheDir, source, fetch: fetcher, timeout }, media)]))
  }
  get(path, { retry = false } = {}) {
    const match = /^(video|icon|audio)\/([0-9]+(?:_[0-9]+)?)\.(webm|png|mp3)$/.exec(path)
    if (!match) return Promise.reject(Object.assign(new Error('Unknown UI effect resource'), { status: 404 }))
    const store = this.stores[match[1]]
    if (store.extension !== match[3] || !store.accepts(match[2])) return Promise.reject(Object.assign(new Error('Unknown UI effect resource'), { status: 404 }))
    // An explicit replay can bypass a previous failure, while retaining a
    // validated offline copy and coalescing any download already in flight.
    if (retry) store.failures.delete(match[2])
    return store.get(match[2])
  }
}
let shared
export function sharedUIVfxAssets() { return shared ||= new UIVfxAssetStore() }

export async function serveUIVfxAsset(request, response, store = sharedUIVfxAssets()) {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname !== UI_VFX_PREFIX.slice(0, -1) && !url.pathname.startsWith(UI_VFX_PREFIX)) return false
  try {
    if (!['GET', 'HEAD'].includes(request.method)) throw Object.assign(new Error('GET or HEAD required'), { status: 405 })
    const prefix = `${UI_VFX_PREFIX}${UI_VFX_VERSION}/`
    const path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : ''
    const asset = await store.get(path, { retry: url.searchParams.get('retry') === '1' }), size = asset.data.length
    if (response.destroyed) return true
    const headers = { 'content-type': types[path.split('.').at(-1)], 'cache-control': 'private, max-age=43200',
      etag: asset.etag, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' }
    if (request.headers['if-none-match'] === asset.etag) { response.writeHead(304, headers); response.end(); return true }
    let start = 0, end = size - 1, status = 200
    if (request.headers.range && (!request.headers['if-range'] || request.headers['if-range'] === asset.etag)) {
      const parts = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range)
      if (!parts || (!parts[1] && !parts[2])) throw Object.assign(new Error('Invalid byte range'), { status: 416, size })
      if (!parts[1]) start = Math.max(0, size - Number(parts[2]))
      else { start = Number(parts[1]); end = parts[2] ? Math.min(size - 1, Number(parts[2])) : end }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) throw Object.assign(new Error('Unsatisfiable byte range'), { status: 416, size })
      headers['content-range'] = `bytes ${start}-${end}/${size}`
      status = 206
    }
    response.writeHead(status, { ...headers, 'content-length': end - start + 1 })
    response.end(request.method === 'HEAD' ? undefined : asset.data.subarray(start, end + 1))
  } catch (error) {
    if (!response.destroyed && !response.headersSent) {
      response.writeHead([404, 405, 416].includes(error.status) ? error.status : 502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store',
        ...(error.status === 416 ? { 'content-range': `bytes */${error.size}` } : {}) })
      response.end(request.method === 'HEAD' ? undefined : 'UI effect resource unavailable')
    }
  }
  return true
}
