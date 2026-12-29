import { imageAssetUrl, imageMetadataUrl, imageAssetKey, imagePlaceholder, imageSourceName, isRemoteImage } from './catalog.js'
import { questionIcon } from './raster.js'
import { matchesSpriteSize, resolveImageType } from './image-stretch.js'
import { t } from '../i18n.js'

const STORAGE_KEY = 'qxqy-image-refresh'
const entries = new Map()
const metadataEntries = new Map()
const pairedMetadata = new WeakMap()
const mismatchedPreviews = new WeakSet()
const revisions = new Map()
const listeners = new Set()
const MAX_PIXELS = 16_777_216
let initialized = false
let placeholder

// Shared by the authoring field and the paused play inspector. A null grid
// means there is no slicing; undefined means we don't yet have a usable grid.
export function imageTypeHint(issue, type, meta) {
  if (issue === 'unsupported-source') return t('此图片源暂不支持预览。')
  if (issue === 'source-mismatch') return t('图片源与 ID 不匹配，请检查静态引用和元件。')
  if (issue === 'unknown-image') return t('当前目录未收录此图片 ID。')
  if (issue === 'empty-image') return t('元件目录无图，7.3 PC 实测显示问号。')
  if (issue === 'device-placeholder') return t('目录有图，但 7.3 PC 实测显示问号。')
  if (meta?.previewWarning) return t(meta.previewWarning)
  return type === 'Stretch' && meta !== undefined && resolveImageType(meta, type) === 'Basic'
    ? t('此素材没有切片边框，拉伸仍按整图缩放。') : ''
}

function notify(key, revision) {
  revisions.set(key, revision)
  entries.delete(key)
  metadataEntries.delete(key)
  for (const listener of listeners) listener(key)
}

const storedKey = key => /^\d+$/.test(key) ? imageAssetKey(Number(key)) : key

function initialize() {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  try {
    for (const [key, revision] of Object.entries(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'))) revisions.set(storedKey(key), revision)
  } catch { /* Storage may be disabled by the carrier. */ }
  window.addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY) return
    try {
      for (const [rawKey, rev] of Object.entries(JSON.parse(event.newValue || '{}'))) {
        const key = storedKey(rawKey)
        if (revisions.get(key) !== rev) notify(key, rev)
      }
    } catch { /* Ignore unrelated/malformed stored data. */ }
  })
}

export function subscribeImageRefresh(listener) {
  initialize()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function refreshBrowserImage(id, source) {
  initialize()
  notify(imageAssetKey(id, source), Date.now())
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(revisions))) } catch {}
}

// Keep untranslated messages in the shared cache. Both the properties panel
// and paused play can change language without reloading the image.
function metadataError(id, status) {
  const message = status ? `图片 ${id} 元数据加载失败：HTTP ${status}` : `图片 ${id} 元数据加载失败，请刷新素材`
  return Object.assign(new Error(message), { issue: 'metadata-failed' })
}

function fetchMetadata(id, source) {
  initialize()
  const key = imageAssetKey(id, source)
  const entry = metadataEntries.get(key)
  if (entry) return entry
  const promise = fetch(imageMetadataUrl(id, revisions.get(key), source), { signal: AbortSignal.timeout(30_000) }).then(async response => {
    if (!response.ok) throw metadataError(id, response.status)
    return response.json()
  }).catch(error => { if (metadataEntries.get(key) === promise) metadataEntries.delete(key); throw error })
  metadataEntries.set(key, promise)
  return promise
}

export async function loadBrowserImageMetadata(id, source, decoded) {
  if (imageSourceName(source) !== 'StaticReference' || !isRemoteImage(id, source)) return null
  // The inspector shares the visible control's PNG, including its HTTP cache
  // revision. Only a hidden control or an older host needs the JSON route.
  const image = await (decoded ?? entries.get(imageAssetKey(id, source))?.promise)
  const header = pairedMetadata.get(image)
  if (header === 'error') throw metadataError(id)
  let meta
  try { meta = header === undefined ? await fetchMetadata(id, source) : JSON.parse(header) }
  catch (error) { throw error.issue ? error : metadataError(id) }
  if (meta) {
    if (image && !matchesSpriteSize(image, meta)) {
      throw new Error(`图片 ${id} 尺寸 ${image.width}x${image.height} 与边框 ${meta.width}x${meta.height} 不一致，请刷新素材`)
    }
    if (mismatchedPreviews.has(image)) return { ...meta, previewWarning: '这份预览图与 7.3 PC 实测画面不同，请在真机核对。' }
  }
  return meta
}

export async function loadBrowserImageAsset(id, source) {
  if (imagePlaceholder(id, source)) {
    placeholder ||= questionIcon((width, height) => Object.assign(document.createElement('canvas'), { width, height }))
    return { image: placeholder, meta: null, error: '' }
  }
  const image = await loadBrowserImage(id, source)
  // Old offline caches contain PNG only. Keep the image visible in Basic mode
  // while explicitly reporting unresolved metadata, not "zero-border" support.
  try {
    const meta = await loadBrowserImageMetadata(id, source, image)
    return { image, meta, error: '', issue: meta?.previewWarning ? 'preview-mismatch' : null }
  } catch (error) { return { image, meta: undefined, error: error.message, issue: 'metadata-failed' } }
}

export function loadBrowserImage(id, source) {
  initialize()
  if (!isRemoteImage(id, source)) return Promise.reject(new Error('Image source/ID is not in the preview allowlist'))
  const assetKey = imageAssetKey(id, source)
  const cached = entries.get(assetKey)
  if (cached && (!cached.failed || Date.now() < cached.retryAt)) {
    entries.delete(assetKey); entries.set(assetKey, cached)
    return cached.promise
  }
  const entry = { pixels: 0, failed: false }
  entry.promise = new Promise((resolve, reject) => {
    const image = new Image()
    let objectUrl
    const timer = setTimeout(() => { image.src = ''; finish(new Error('图片加载超时')) }, 45_000)
    function finish(error) {
      clearTimeout(timer)
      image.onload = image.onerror = null
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      if (error) { entry.failed = true; entry.retryAt = Date.now() + 60_000; reject(error); return }
      entry.pixels = image.width * image.height
      // This LRU only retains decoded DOM images. Active controls/textures hold
      // their own references; the browser owns durable HTTP caching.
      let pixels = [...entries.values()].reduce((n, row) => n + row.pixels, 0)
      for (const [key, row] of entries) {
        if (pixels <= MAX_PIXELS && entries.size <= 128) break
        if (key === assetKey) continue
        if (!row.pixels && !row.failed) continue
        entries.delete(key); pixels -= row.pixels
      }
      resolve(image)
    }
    image.onload = () => finish()
    image.onerror = () => finish(new Error(`图片 ${id} 加载失败，可在属性面板刷新素材`))
    const url = imageAssetUrl(id, revisions.get(assetKey), source)
    if (imageSourceName(source) === 'Prefab') image.src = url
    else {
      // The host pairs the grid and any diagnostic with this response.
      fetch(url, { signal: AbortSignal.timeout(45_000) }).then(async response => {
        if (!image.onload) return
        if (!response.ok && response.headers.get('x-qxqy-image-warning') === 'metadata-failed') {
          return finish(metadataError(id, response.status))
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const blob = await response.blob()
        if (!image.onload) return
        const meta = response.headers.get('x-qxqy-image-meta')
        if (meta !== null) pairedMetadata.set(image, meta)
        if (response.headers.get('x-qxqy-image-warning') === 'preview-mismatch') mismatchedPreviews.add(image)
        objectUrl = URL.createObjectURL(blob)
        image.src = objectUrl
      }).catch(() => image.onerror?.())
    }
  })
  entries.set(assetKey, entry)
  return entry.promise
}
