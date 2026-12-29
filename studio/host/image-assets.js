import { DiskAssetStore, defaultAssetCacheDir } from './asset-cache.js'
import { createHash } from 'node:crypto'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { IMAGE_ASSET_PREFIX, IMAGE_CACHE_VERSION, IMAGE_SOURCE, isRemoteImage, imageAssetKey, imageIssue, imagePlaceholder, imageSourceName, staticSpriteRevision, checkStaticSprite, reviewedStaticPreview } from '../assets/catalog.js'
import { PREFAB_SOURCE, PREFAB_CACHE_VERSION, prefabDimensions } from '../assets/prefab-catalog.js'
import { questionIcon, restoreSprite } from '../assets/raster.js'
import { matchesSpriteSize } from '../assets/image-stretch.js'
import { ImageMetadataStore } from './image-metadata.js'

const MAX_BYTES = 20 * 1024 * 1024
const signature = Buffer.from('89504e470d0a1a0a', 'hex')
// Hosts can use separate Store instances for the same cache. Directory
// includes both source and format version. Keep only in-flight operations.
const refreshes = new Map()

class ImageMetadataError extends Error {
  constructor(id, cause) {
    super(`Image ${id} border metadata: ${cause.message}`, { cause })
    this.status = cause.status
  }
}

// Both requests may be writing to disk. Don't release the cold-load lock or
// report completion while either request still owns a cache entry. If both
// fail, report the missing PNG regardless of network or filesystem ordering.
async function readSpritePair(sprite, border) {
  const [image, metadata] = await Promise.allSettled([sprite, border])
  if (image.status === 'rejected') throw image.reason
  return [image.value, metadata.status === 'fulfilled' ? metadata.value : { error: metadata.reason }]
}

const issueText = {
  'unsupported-source': 'Unsupported image source; no preview mapping',
  'source-mismatch': 'Image ID belongs to another source; check SetImage source and ID',
  'unknown-image': 'Image ID is not in the preview catalog',
  'empty-image': 'Empty catalog image; PC 7.3 showed a question mark',
  'device-placeholder': 'PC 7.3 showed a question mark despite a nonempty catalog image',
  'preview-mismatch': 'This preview differs from the PC 7.3 image; no verified replacement is available',
}

function waitForAsset(promise, signal) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export function defaultImageCacheDir() {
  return process.env.QXQY_IMAGE_CACHE_DIR || defaultAssetCacheDir('images')
}

function validatePng(data) {
  if (data.length < 24 || data.length > MAX_BYTES || !data.subarray(0, 8).equals(signature)) throw new Error('Invalid sprite PNG')
  const w = data.readUInt32BE(16), h = data.readUInt32BE(20)
  if (!w || !h || w > 8192 || h > 8192 || w * h > 16_777_216) throw new Error('Sprite PNG exceeds pixel limit')
}

export class ImageAssetStore extends DiskAssetStore {
  constructor({ cacheDir = defaultImageCacheDir(), fetch: fetcher = globalThis.fetch, source,
    imageSource = 'StaticReference' } = {}) {
    const name = imageSourceName(imageSource)
    if (!['StaticReference', 'Prefab'].includes(name)) throw new Error(`Unsupported image source: ${name}`)
    super({ cacheDir, fetch: fetcher, source: source || (name === 'Prefab' ? PREFAB_SOURCE : IMAGE_SOURCE),
      version: name === 'Prefab' ? PREFAB_CACHE_VERSION : IMAGE_CACHE_VERSION, extension: 'png', accepts: id => isRemoteImage(id, name),
      cacheRevision: name === 'StaticReference' ? staticSpriteRevision : undefined, paired: name === 'StaticReference' && 'primary' })
    this.imageSource = name
    this.cacheDir = cacheDir
    this.prefabStore = null
    this.metadataStore = null
  }

  forSource(source) {
    const name = imageSourceName(source)
    if (name === this.imageSource) return this
    if (name === 'Prefab' && this.imageSource === 'StaticReference') {
      return this.prefabStore ||= new ImageAssetStore({ cacheDir: this.cacheDir, imageSource: 'Prefab', fetch: (...args) => this.fetcher(...args) })
    }
    throw Object.assign(new Error(`Unsupported image source: ${name}`), { status: 404 })
  }

  get(id, { imageSource = this.imageSource, ...options } = {}) {
    try {
      const store = this.forSource(imageSource)
      if (store !== this) return store.get(id, options)
      // An explicit refresh is a single operation for both routes. Concurrent
      // previews can still read the previous offline copy if it fails.
      const pending = !options.refresh && this.accepts(id) && refreshes.get(`${this.directory}/${id}`)
      return pending ? pending.catch(() => super.get(id, options)) : super.get(id, options)
    } catch (error) { return Promise.reject(error) }
  }

  // Keep both disk entries and the requested StaticReference ID intact. Match
  // the actual content ETags, never a filename, dimensions or ID alone.
  async preview(id, { imageSource = this.imageSource } = {}) {
    const original = await this.get(id, { imageSource })
    return this.selectPreview(id, original, imageSource)
  }

  async selectPreview(id, original, imageSource = this.imageSource) {
    const match = this.source === IMAGE_SOURCE && reviewedStaticPreview(id, imageSource)
    if (!match || original.etag !== `"${match.restored}"`) return original
    if (match.prefab) {
      const icon = await this.forSource('Prefab').get(match.prefab).catch(() => null)
      if (icon?.etag === `"${match.icon}"`) return icon
    }
    return { ...original, warning: 'preview-mismatch' }
  }

  refresh(id, { imageSource = this.imageSource } = {}) {
    try {
      const store = this.forSource(imageSource)
      if (store !== this) return store.refresh(id)
      if (!this.accepts(id)) throw Object.assign(new Error('Image ID is not in the preview allowlist'), { status: 404 })
      const key = `${this.directory}/${id}`
      if (!refreshes.has(key)) {
        const pending = super.refresh(id).finally(() => refreshes.delete(key))
        refreshes.set(key, pending)
      }
      return refreshes.get(key)
    } catch (error) { return Promise.reject(error) }
  }

  async decode(data, id) {
    validatePng(data)
    const width = data.readUInt32BE(16), height = data.readUInt32BE(20)
    if (this.imageSource === 'StaticReference') checkStaticSprite(id, width, height)
    else {
      const expected = prefabDimensions(id)
      if (width !== expected.width || height !== expected.height) throw new Error('Prefab PNG does not match catalog dimensions')
    }
    return { image: await loadImage(data) }
  }

  staticMetadata() {
    return this.metadataStore ||= new ImageMetadataStore({ cacheDir: this.cacheDir, source: this.source, fetch: (...args) => this.fetcher(...args) })
  }

  async legacyCached(id) {
    // 107201 was replaced without resizing its PNG. Only the corresponding
    // unversioned border can establish which revision was in this cache.
    if (id === 107201 && !await this.staticMetadata().legacyCached(id)) return null
    return super.legacyCached(id)
  }

  metadata(id, { imageSource = this.imageSource, refresh = false } = {}) {
    try {
      const store = this.forSource(imageSource)
      if (store !== this) return store.metadata(id, { refresh })
      if (!this.accepts(id)) throw Object.assign(new Error('Image ID is not in the preview allowlist'), { status: 404 })
      if (this.imageSource === 'Prefab') return Promise.resolve({ meta: null, raw: null })
      const metadata = this.staticMetadata()
      if (refresh) return this.refresh(id).then(() => metadata.get(id))
      const pending = refreshes.get(`${this.directory}/${id}`)
      return pending ? pending.catch(() => {}).then(() => metadata.get(id)) : metadata.get(id)
    } catch (error) { return Promise.reject(error) }
  }

  async stage(id, signal, refresh, write) {
    // Prefab bytes go straight to decode(), shared by downloads and cache hits.
    const download = this.download(`sprite/${id}.png`, MAX_BYTES, signal, refresh)
    if (this.imageSource === 'Prefab') return write(await download)
    const sprite = download.then(async png => {
      validatePng(png)
      return { png, original: await loadImage(png) }
    })
    const restore = ({ png, original }, { raw }) => {
      if (!raw) return png
      // A decodable PNG can still disagree with an individually valid crop.
      let canvas
      try { canvas = restoreSprite(original, raw, createCanvas) }
      catch (error) { throw new ImageMetadataError(id, error) }
      return Buffer.from(canvas.toBuffer('image/png'))
    }
    if (refresh) {
      // Decode and stage the restored PNG before publishing a different
      // border. Even a late decode or temp-file failure keeps the old pair.
      const ready = await sprite
      return this.staticMetadata().refreshForSprite(id, (metadata, undo) => write(restore(ready, metadata), undo))
    }
    // A refresh can be queued behind this cold load. Only external readers
    // should wait for it; waiting here would make the two requests cyclical.
    const [ready, metadata] = await readSpritePair(sprite, this.staticMetadata().get(id))
    if (metadata.error) throw new ImageMetadataError(id, metadata.error)
    return write(restore(ready, metadata))
  }

  async readPreview(id, signal = AbortSignal.timeout(45_000)) {
    signal.throwIfAborted()
    if (this.imageSource === 'Prefab') return { image: await this.get(id), metadata: { meta: null } }
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted()
      let [original, metadata] = await readSpritePair(this.get(id), this.metadata(id))
      if (!metadata.error) {
        try {
          // Another Web, MCP or video process can replace the two files between
          // reads. Observe the writer lock *before* checking both identities: a
          // successful check then describes the pair at that unlocked instant.
          await this.waitForPublication(id, signal)
          const current = await Promise.all([this.stillCurrent(id, original), this.staticMetadata().stillCurrent(id, metadata)])
          if (!current.every(Boolean)) {
            if (attempt < 3) continue
            throw new Error(`Image ${id} kept changing while reading its borders; refresh this image`)
          }
        } catch (error) {
          metadata = { error }
        }
      }
      signal.throwIfAborted()
      return { image: await this.selectPreview(id, original), metadata }
    }
  }

  async prepare(items, signal) {
    signal?.throwIfAborted()
    const images = new Map(), imageMetadata = new Map(), imageEtags = new Map()
    const warnings = [], assets = [], seen = new Set()
    for (const item of items || []) {
      if (item.kind !== 'image' || item.visible === false || item.visibleInHierarchy === false || item.activeInHierarchy === false) continue
      const imageId = item.imageId, imageSource = imageSourceName(item.imageSource)
      const key = imageAssetKey(imageId, imageSource)
      if (seen.has(key)) continue
      seen.add(key)
      const code = imageIssue(imageId, imageSource)
      if (code) {
        warnings.push({ imageId, imageSource, code, error: issueText[code] })
        if (imagePlaceholder(imageId, imageSource)) images.set(key, this.placeholder ||= questionIcon(createCanvas))
      } else if (isRemoteImage(imageId, imageSource)) assets.push([key, { imageId, imageSource }])
    }
    const deadline = AbortSignal.timeout(45_000)
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline
    let cursor = 0
    // Bound both screenshot latency and outstanding downloads. Already shared
    // downloads finish into cache; cancellation does not abort other consumers.
    await Promise.all(Array.from({ length: Math.min(4, assets.length) }, async () => {
      while (cursor < assets.length && !combined.aborted) {
        const [key, asset] = assets[cursor++]
        try {
          const store = this.forSource(asset.imageSource)
          const { image, metadata } = await waitForAsset(store.readPreview(asset.imageId, combined), combined)
          images.set(key, image.image)
          if (metadata.error) throw metadata.error
          if (!matchesSpriteSize(image.image, metadata.meta)) {
            throw new Error(`Restored PNG ${image.image.width}x${image.image.height} does not match border metadata ${metadata.meta.width}x${metadata.meta.height}; refresh this image`)
          }
          imageMetadata.set(key, metadata.meta)
          // The selected preview may be a reviewed replacement. Only expose
          // its content identity after the paired read and size check succeed.
          if (image.etag) imageEtags.set(key, image.etag)
          if (image.warning) warnings.push({ ...asset, code: image.warning, error: issueText[image.warning] })
        }
        catch (error) {
          const code = images.has(key) || error instanceof ImageMetadataError ? 'metadata-failed' : 'load-failed'
          warnings.push({ ...asset, code, error: error.message })
        }
      }
    }))
    for (const [, asset] of assets.slice(cursor)) warnings.push({ ...asset, code: 'load-failed', error: 'Image preparation timed out' })
    signal?.throwIfAborted()
    return { images, imageMetadata, imageEtags, warnings }
  }
}

let shared
export function sharedImageAssets() { return shared ||= new ImageAssetStore() }

// Both carriers register the same route; no arbitrary URL or filesystem input.
export async function serveImageAsset(request, response, store = sharedImageAssets()) {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname !== IMAGE_ASSET_PREFIX.slice(0, -1) && !url.pathname.startsWith(IMAGE_ASSET_PREFIX)) return false
  try {
    if (!['GET', 'HEAD'].includes(request.method)) throw Object.assign(new Error('GET or HEAD required'), { status: 405 })
    const match = url.pathname.match(new RegExp(`^${IMAGE_ASSET_PREFIX}(${IMAGE_CACHE_VERSION}|${PREFAB_CACHE_VERSION})/([0-9]+)\\.(png|json)$`))
    if (!match) throw Object.assign(new Error('Unknown image resource'), { status: 404 })
    const asset = { imageSource: match[1] === PREFAB_CACHE_VERSION ? 'Prefab' : 'StaticReference' }
    if (match[3] === 'json') {
      const { meta } = await store.metadata(Number(match[2]), asset)
      const body = JSON.stringify(meta), etag = `"${createHash('sha256').update(body).digest('hex')}"`
      const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=43200', etag, 'x-content-type-options': 'nosniff' }
      if (request.headers['if-none-match'] === etag) { response.writeHead(304, headers); response.end() }
      else { response.writeHead(200, headers); response.end(request.method === 'HEAD' ? undefined : body) }
      return true
    }
    const { image, metadata } = await store.forSource(asset.imageSource).readPreview(Number(match[2]))
    const headers = { 'content-type': 'image/png', 'cache-control': 'private, max-age=43200',
      etag: image.etag, 'x-content-type-options': 'nosniff' }
    if (asset.imageSource === 'StaticReference') {
      // A cached PNG and an independently cached .json can describe different
      // same-size revisions. Send this PNG's exact normalized grid with it.
      const grid = metadata.error ? 'error' : JSON.stringify(metadata.meta)
      headers['x-qxqy-image-meta'] = grid
      headers.etag = `"${createHash('sha256').update(`${image.etag}:${grid}:${image.warning || ''}`).digest('hex')}"`
      if (metadata.error || !matchesSpriteSize(image.image, metadata.meta)) headers['x-qxqy-image-warning'] = 'metadata-failed'
    }
    if (image.warning) headers['x-qxqy-image-warning'] ??= image.warning
    if (headers['x-qxqy-image-warning']) headers['cache-control'] = 'private, no-cache'
    if (request.headers['if-none-match'] === headers.etag) { response.writeHead(304, headers); response.end() }
    else { response.writeHead(200, { ...headers, 'content-length': image.data.length }); response.end(request.method === 'HEAD' ? undefined : image.data) }
  } catch (error) {
    const headers = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
    if (error instanceof ImageMetadataError) headers['x-qxqy-image-warning'] = 'metadata-failed'
    response.writeHead(error.status || 502, headers)
    response.end(request.method === 'HEAD' ? undefined : error.message)
  }
  return true
}
