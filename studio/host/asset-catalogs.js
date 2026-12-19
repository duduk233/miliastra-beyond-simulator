import { defaultAssetCacheDir } from './asset-cache.js'
import { CatalogCache } from './catalog-cache.js'
import { errorReason } from './diagnostics.js'
import { parseVfxCatalog } from './ui-vfx-assets.js'
import { catalogKinds, installCatalogs, knownAsset } from '../assets/catalog-sync.js'

function parseImages(json, prefab) {
  if (!json?.imageData || typeof json.imageData !== 'object') throw new Error('Invalid image catalog: expected imageData')
  if (prefab && (json.schemaVersion !== 2 || json.rendering?.imageSource !== 'Prefab')) throw new Error('Unsupported Prefab catalog')
  const rows = []
  for (const [index, [key, item]] of Object.entries(json.imageData).entries()) {
    if (item?.img === null) continue
    const { id, img, border, width, height } = item || {}
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== key) throw new Error(`Invalid sprite entry: ID at imageData entry ${index + 1}`)
    if (img !== `sprite/${id}.png`) throw new Error(`Invalid sprite entry: expected img sprite/${id}.png`)
    if (prefab) {
      if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192) || width * height > 16_777_216) throw new Error(`Invalid Prefab dimensions for ID ${id}`)
      rows.push({ id, width, height })
    } else {
      if (id < 100001) throw new Error(`Invalid static image ID ${id}: minimum 100001`)
      if (border !== `border/${id}.json`) throw new Error(`Invalid static image entry: expected border/${id}.json`)
      rows.push({ id })
    }
  }
  return rows
}

function parseAudio(json) {
  if (!Array.isArray(json?.data)) throw new Error('Invalid audio catalog: expected data array')
  return json.data.map((item, index) => {
    const id = Number(item?.id), duration = Number(item?.duration)
    if (!Number.isSafeInteger(id) || id <= 0 || (item.id !== id && item.id !== String(id))) throw new Error(`Invalid audio ID at data[${index}]`)
    if (item.path !== `audio/${id}.mp3`) throw new Error(`Invalid audio path: expected audio/${id}.mp3`)
    if (!['string', 'number'].includes(typeof item.duration) || !Number.isFinite(duration) || duration <= 0) throw new Error(`Invalid duration for audio ID ${id}: expected positive seconds`)
    return { id, duration }
  })
}

const parsers = { images: json => parseImages(json, false), prefabs: json => parseImages(json, true), audio: parseAudio, uivfx: parseVfxCatalog }

// The host's allowlists are module-wide. A second controller or server in the
// same process must also send previously installed rows to its fresh workers.
const additions = {}
const changedAt = new Map()
let revision = 0

export class AssetCatalogs {
  constructor({ cacheDir = process.env.QXQY_CATALOG_CACHE_DIR || defaultAssetCacheDir('catalogs'), fetch } = {}) {
    this.caches = new Map(catalogKinds.map(kind => [kind, new CatalogCache({
      cacheDir, url: `https://oss.070077.xyz/${kind}/data.json`, fetch, parse: parsers[kind],
      // Audio also carries search metadata, exceeding the default 2 MiB.
      maxBytes: kind === 'audio' ? 8 * 1024 * 1024 : undefined,
    })]))
    this.cooldown = new Map()
    this.pending = new Map()
    this.manualRefresh = null
    this.nextRefreshAt = 0
  }

  get revision() { return revision }

  since(previous = 0) {
    if (!Number.isSafeInteger(previous) || previous > revision) previous = 0
    const delta = {}
    for (const [kind, version] of changedAt) {
      if (version > previous) delta[kind] = additions[kind]
    }
    return delta
  }

  async load(kind, ids, force) {
    const cache = this.caches.get(kind)
    let rows
    try { rows = await cache.resolve({ ids, force, throwOnFailure: true }) }
    catch (error) {
      // Even a first, unsuccessful manual refresh can have a usable disk copy.
      if (cache.local) this.install(kind, cache.local.rows)
      throw error
    }
    this.install(kind, rows)
    if (ids.some(id => !knownAsset(kind, id))) this.cooldown.set(kind, Date.now() + 60_000)
  }

  install(kind, rows) {
    // Keep built-in timing and checked media. Only additions cross process boundaries.
    const added = rows.filter(row => !knownAsset(kind, row.id))
    if (added.length) {
      installCatalogs({ [kind]: added })
      additions[kind] = [...(additions[kind] || []), ...added]
      changedAt.set(kind, ++revision)
    }
  }

  // A live driver just signals demand. Do not enqueue one promise per frame
  // while an unknown effect stays visible or a sound is still in history.
  discover(needs) {
    for (const kind of Object.keys(needs)) {
      if (this.pending.has(kind) || this.cooldown.get(kind) > Date.now()) continue
      void this.lookup(kind, needs[kind], false).catch(() => {})
    }
  }

  lookup(kind, ids, force) {
    if (!force && this.pending.has(kind)) return this.pending.get(kind)
    const pending = this.load(kind, ids, force).catch(error => {
      this.cooldown.set(kind, Date.now() + 60_000)
      if (!force) console.warn(`[asset-catalogs] ${kind} auto refresh failed; kept previous catalog: ${errorReason(error, this.caches.get(kind).timeout)}`)
      throw error
    }).finally(() => {
      if (pending === this.pending.get(kind)) this.pending.delete(kind)
    })
    this.pending.set(kind, pending)
    return pending
  }

  async resolve({ needs = {}, force = false } = {}) {
    if (!force) return this.resolveKinds(needs, false)
    // All editor and preview sessions in this host share the same refresh.
    if (this.manualRefresh) return this.manualRefresh
    const remaining = this.nextRefreshAt - Date.now()
    if (remaining > 0) return { additions: this.since(), failed: [], reasons: {}, retryAfterSeconds: Math.ceil(remaining / 1000) }
    this.manualRefresh = this.resolveKinds(needs, true)
    try {
      const result = await this.manualRefresh
      if (!result.failed.length) this.nextRefreshAt = Date.now() + 60_000
      return result
    } finally { this.manualRefresh = null }
  }

  async resolveKinds(needs, force) {
    const failed = []
    const reasons = {}
    await Promise.all(catalogKinds.map(async kind => {
      const ids = Array.isArray(needs?.[kind]) ? needs[kind].filter(id => Number.isSafeInteger(id) && id > 0 && !knownAsset(kind, id)) : []
      if (!force && (!ids.length || this.cooldown.get(kind) > Date.now())) return
      try { await this.lookup(kind, ids, force) } catch (error) {
        failed.push(kind)
        reasons[kind] = errorReason(error, this.caches.get(kind).timeout)
      }
    }))
    return { additions: this.since(), failed, reasons }
  }
}

let shared
export function sharedCatalogs() {
  if (process.env.QXQY_ASSET_CATALOG === 'builtin') return null
  return shared ||= new AssetCatalogs()
}
