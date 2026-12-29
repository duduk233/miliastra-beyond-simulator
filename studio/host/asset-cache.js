import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const hash = data => createHash('sha256').update(data).digest('hex')
const LOCK_TTL = 60_000
const LOCK_WAIT = 30_000
// Stores sharing a path can have independent network policies. Share only
// invalidation, so a post-refresh request cannot join a pre-refresh disk read.
const readersByPath = new Map()
// The two files in a sprite can be replaced by another process. Keep an
// identity for the bytes we read, without exposing local paths in responses.
const generations = new WeakMap()
async function generation(path) {
  const { dev, ino, size, mtimeNs } = await stat(path, { bigint: true })
  return `${dev}:${ino}:${size}:${mtimeNs}`
}

export async function readAssetBytes(response, limit) {
  const tooLarge = size => new Error(`Asset response too large (at least ${size} bytes, limit: ${limit} bytes)`)
  const declared = Number(response.headers.get('content-length'))
  if (declared > limit) throw tooLarge(declared)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > limit) throw tooLarge(size)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function defaultAssetCacheDir(kind) {
  return join(process.platform === 'win32' ? (process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'))
    : process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches')
      : (process.env.XDG_CACHE_HOME || join(homedir(), '.cache')), 'beyond-simulator', kind)
}

// Shared by images and audio. Derived stores own validation/conversion, while
// persistence, cold-load locks, request coalescing and failure cooldown stay here.
export class DiskAssetStore {
  constructor({ cacheDir, source, version, extension, accepts, cacheRevision, paired = false, fetch: fetcher = globalThis.fetch, timeout = 12_000 }) {
    this.directory = join(resolve(cacheDir), version, hash(source).slice(0, 12))
    Object.assign(this, { source, extension, accepts, cacheRevision, paired, fetcher, timeout })
    this.pending = new Map()
    this.failures = new Map()
    this.active = 0
    this.waiters = []
  }

  async limited(task) {
    if (this.active >= 4) await new Promise(resolve => this.waiters.push(resolve))
    else this.active++
    try { return await task() } finally {
      const next = this.waiters.shift()
      if (next) next()
      else this.active--
    }
  }

  async download(path, limit, signal, refresh) {
    const response = await this.fetcher(new URL(path, this.source), { signal, redirect: 'error', cache: refresh ? 'no-cache' : 'default' })
    if (!response.ok) throw Object.assign(new Error(`Asset source returned HTTP ${response.status}`), { status: response.status })
    return readAssetBytes(response, limit)
  }

  async cached(path, id) {
    try {
      const stamp = this.paired && await generation(path)
      const data = await readFile(path)
      if (stamp) generations.set(data, { path, stamp })
      return { data, ...await this.decode(data, id), etag: `"${hash(data)}"` }
    } catch (error) {
      if (error.code === 'ENOENT') return null
      if (error.code === 'EACCES' || error.code === 'EPERM') throw error
      return null
    }
  }

  async stillCurrent(id, entry) {
    const read = generations.get(entry.data)
    if (!read) return true
    const path = this.cachePath(id)
    // A successful refresh can supersede a legacy file without removing it.
    if (read.path !== path && await this.cached(path, id)) return false
    try { return read.stamp === await generation(read.path) }
    catch (error) { if (error.code === 'ENOENT') return false; throw error }
  }

  async waitForPublication(id, signal) {
    const path = this.cachePath(id)
    const deadline = Date.now() + LOCK_WAIT
    const unconfirmed = () => new Error(`Cannot confirm both files for image ${id}; refresh this image`)
    for (;;) {
      signal.throwIfAborted()
      let info
      try { info = await stat(`${path}.lock`) }
      catch (error) { if (error.code === 'ENOENT') break; throw error }
      // A crashed writer may have replaced only the border. Keep the restored
      // PNG in Basic mode and leave recovery to the next explicit refresh.
      if (Date.now() - info.mtimeMs > LOCK_TTL || Date.now() >= deadline) throw unconfirmed()
      await delay(80, undefined, { signal })
    }
    try { await stat(`${path}.unpaired`) }
    catch (error) { if (error.code === 'ENOENT') return; throw error }
    throw unconfirmed()
  }

  legacyCached(id) {
    return this.cached(join(this.directory, `${id}.${this.extension}`), id)
  }

  cachePath(id) {
    const revision = this.cacheRevision?.(id)
    return join(this.directory, `${id}${revision ? `.v${revision}` : ''}.${this.extension}`)
  }

  // Most assets consist of one file. A sprite can also stage its decoded
  // PNG while its matching metadata is still being validated under lock.
  // Pass an optional undo function with the bytes, before publishing a
  // companion. A failure releasing its lock can reject stage() after rename.
  async stage(id, signal, refresh, write) {
    return write(await this.produce(id, signal, refresh))
  }

  async load(id, refresh = false, validate, cooldown) {
    // A revised asset can reuse an unversioned entry if it still passes
    // today's decoder. Never replace the copy used by an older installation.
    const path = this.cachePath(id)
    const hit = !refresh && (await this.cached(path, id) || (this.cacheRevision?.(id) && await this.legacyCached(id)))
    if (hit) return hit
    // A second host can repair the shared disk entry at any time. Back off
    // only the network request, without extending the deadline on each read.
    if (cooldown) throw cooldown.error
    await mkdir(this.directory, { recursive: true })
    const lockPath = `${path}.lock`
    // Only the primary file owns a two-file publication. A retry may take
    // over a stale lock and then fail while offline. Preserve the uncertain
    // state across hosts until a complete pair has actually been published.
    const unpaired = this.paired === 'primary' && `${path}.unpaired`
    const deadline = Date.now() + LOCK_WAIT
    let lock, rollbackErrors
    while (!lock) {
      try { lock = await open(lockPath, 'wx') } catch (error) {
        if (error.code !== 'EEXIST') throw error
        const ready = !refresh && await this.cached(path, id)
        if (ready) return ready
        try {
          if (Date.now() - (await stat(lockPath)).mtimeMs > LOCK_TTL) {
            if (unpaired) await rename(lockPath, unpaired)
            else await rm(lockPath, { force: true })
          }
        }
        catch (error) { if (error.code !== 'ENOENT') throw error }
        if (Date.now() > deadline) throw new Error('Timed out waiting for asset cache writer')
        await delay(80)
      }
    }
    const temp = `${path}.${randomUUID()}.tmp`
    try {
      const ready = !refresh && await this.cached(path, id)
      if (ready) return ready
      const abort = new AbortController()
      const timer = setTimeout(() => abort.abort(), this.timeout)
      let entry, rollback
      try {
        try {
          await this.stage(id, abort.signal, refresh, async (data, undo) => {
            const decoded = await this.decode(data, id)
            if (validate) await validate(decoded)
            await writeFile(temp, data, { flag: 'wx' })
            if (this.paired) generations.set(data, { path, stamp: await generation(temp) })
            entry = { data, ...decoded, etag: `"${hash(data)}"` }
            rollback = undo
          })
        } finally { clearTimeout(timer); abort.abort() }
        await rename(temp, path)
      } catch (error) {
        try { await rollback?.() }
        catch (cause) {
          rollbackErrors = [error, cause]
          throw new AggregateError(rollbackErrors, `Asset ${id} publish and rollback both failed`)
        }
        throw error
      }
      if (unpaired) await rm(unpaired, { force: true })
      if (refresh) {
        for (const pending of readersByPath.get(path) ?? []) pending.delete(id)
        readersByPath.delete(path)
      }
      return entry
    } finally {
      try {
        try { await rm(temp, { force: true }) }
        finally {
          await lock.close()
          if (rollbackErrors && unpaired) await rename(lockPath, unpaired)
          else await rm(lockPath, { force: true })
        }
      } catch (error) {
        // If marking failed, leave the lock in place. A cleanup error must
        // not hide why the two files can no longer be used together.
        if (!rollbackErrors) throw error
        throw new AggregateError([...rollbackErrors, error], `Asset ${id} publish, rollback and cleanup failed`)
      }
    }
  }

  get(id, { refresh = false, validate } = {}) {
    if (!this.accepts(id)) return Promise.reject(Object.assign(new Error('Asset ID is not in the preview allowlist'), { status: 404 }))
    if (this.pending.has(id)) return this.pending.get(id)
    const path = this.cachePath(id)
    const failure = this.failures.get(id)
    const cooldown = !refresh && failure?.until > Date.now() && failure
    const promise = this.limited(() => this.load(id, refresh, validate, cooldown)).then(value => {
      if (this.pending.get(id) === promise) this.failures.delete(id)
      return value
    }, error => {
      if (!refresh && !cooldown && this.pending.get(id) === promise) this.failures.set(id, { until: Date.now() + 60_000, error })
      throw error
    }).finally(() => {
      if (this.pending.get(id) !== promise) return
      this.pending.delete(id)
      const readers = readersByPath.get(path)
      if (readers?.delete(this.pending) && !readers.size) readersByPath.delete(path)
    })
    this.pending.set(id, promise)
    if (!refresh) {
      const readers = readersByPath.get(path) ?? new Set()
      readers.add(this.pending)
      readersByPath.set(path, readers)
    }
    return promise
  }

  async refresh(id, validate) {
    if (!this.accepts(id)) throw Object.assign(new Error('Asset ID is not in the preview allowlist'), { status: 404 })
    // A refresh with its own validation must not join another writer whose
    // result bypasses that check. Ordinary concurrent refreshes can coalesce.
    do { await this.pending.get(id)?.catch(() => {}) } while (validate && this.pending.has(id))
    this.failures.delete(id)
    // Failed refresh preserves the previous offline copy.
    return this.get(id, { refresh: true, validate })
  }
}
