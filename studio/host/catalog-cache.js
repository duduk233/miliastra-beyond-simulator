import { join } from 'node:path'
import { DiskAssetStore, readAssetBytes } from './asset-cache.js'

const CATALOG_ID = 'catalog'
const HOUR = 60 * 60 * 1000

// One fixed remote directory listing per URL, normalized by the caller's parse().
// The disk copy keeps the original JSON so a restart never trusts unverified rows.
export class CatalogCache extends DiskAssetStore {
  constructor({ cacheDir, url, parse, fetch: fetcher = globalThis.fetch, timeout = 15_000,
    maxBytes = 2 * 1024 * 1024, maxAge = 12 * HOUR, failureCooldown = 60_000 } = {}) {
    if (!cacheDir) throw new TypeError('CatalogCache requires cacheDir')
    if (typeof parse !== 'function') throw new TypeError('CatalogCache requires parse(json)')
    const source = new URL(url).href
    super({ cacheDir, source, fetch: fetcher, version: 'catalog-v1', extension: 'json', accepts: id => id === CATALOG_ID, timeout })
    this.url = source
    this.parse = parse
    this.maxBytes = maxBytes
    this.maxAge = maxAge
    this.failureCooldown = failureCooldown
    this.file = join(this.directory, `${CATALOG_ID}.${this.extension}`)
    this.local = null
    this.pendingRequest = null
  }

  decode(data) {
    const envelope = JSON.parse(data.toString('utf8'))
    if (envelope?.format !== 1 || envelope.url !== this.url || typeof envelope.body !== 'string'
      || !Number.isFinite(envelope.fetchedAt)) throw new Error('Invalid catalog cache')
    const rows = this.parse(JSON.parse(envelope.body))
    if (!Array.isArray(rows) || !rows.length) throw new Error('Empty catalog')
    const ids = new Set()
    for (const row of rows) {
      if (!Number.isSafeInteger(row?.id) || row.id <= 0) throw new Error(`Invalid catalog ID at row ${ids.size + 1}`)
      if (ids.has(row.id)) throw new Error(`Duplicate catalog ID ${row.id}`)
      ids.add(row.id)
    }
    return { rows, ids, fetchedAt: envelope.fetchedAt, envelope }
  }

  // Called by DiskAssetStore.load under its file lock. Re-read the published
  // copy first so concurrent processes do not both download the same update.
  async produce(_id, signal) {
    const cached = await this.cached(this.file)
    if (cached && !this.fetchManual && Date.now() - cached.fetchedAt < this.maxAge) return cached.data
    // Reading the shared copy under the lock consumes the same request budget.
    // A fetcher that subscribes to abort now would miss an earlier timeout.
    signal.throwIfAborted()
    const etag = cached?.envelope?.etag
    const headers = etag ? { 'if-none-match': etag } : {}
    const response = await this.fetcher(this.url, { signal, redirect: 'error', headers, cache: 'no-cache' })
    if (response.status === 304) {
      if (!cached) throw new Error('Catalog returned 304 without a cached copy')
      return Buffer.from(JSON.stringify({ ...cached.envelope, fetchedAt: Date.now() }))
    }
    if (!response.ok) throw Object.assign(new Error(`Catalog source returned HTTP ${response.status}`), { status: response.status })
    const body = await readAssetBytes(response, this.maxBytes)
    return Buffer.from(JSON.stringify({ format: 1, url: this.url, etag: response.headers.get('etag') || null,
      fetchedAt: Date.now(), body: body.toString('utf8') }))
  }

  request(manual) {
    if (this.pendingRequest) return this.pendingRequest
    this.fetchManual = manual
    this.pendingRequest = this.load(CATALOG_ID, true).finally(() => { this.pendingRequest = null })
    return this.pendingRequest
  }

  remember({ rows, ids, fetchedAt }) {
    // Keep only the index in memory. The signed-off source JSON and the
    // encoded cache buffer are needed only while validating or writing.
    this.local = { rows, ids, fetchedAt }
  }

  // ids only decides whether the local snapshot is sufficient. Rows always
  // contain the whole normalized catalog, including when a refresh still
  // does not know some requested ids.
  async resolve({ force = false, ids = [], throwOnFailure = force } = {}) {
    // A different host can publish additions during this process's lifetime.
    // On a miss, consult its copy before applying our own freshness window.
    if (!force && this.local && ids.length && ids.every(id => this.local.ids.has(id))) return this.local.rows
    const cached = await this.cached(this.file)
    if (cached) this.remember(cached)
    const local = this.local
    if (!force) {
      if (ids.length && local && ids.every(id => local.ids.has(id))) return local.rows
      if (local && Date.now() - local.fetchedAt < this.maxAge) return local.rows
      const failure = this.failures.get(CATALOG_ID)
      if (failure && failure.until > Date.now()) return local?.rows ?? []
    }
    try {
      const value = await this.request(force)
      this.failures.delete(CATALOG_ID)
      this.remember(value)
      return value.rows
    } catch (error) {
      this.failures.set(CATALOG_ID, { until: Date.now() + this.failureCooldown, error })
      if (throwOnFailure) throw error
      return local?.rows ?? []
    }
  }
}
