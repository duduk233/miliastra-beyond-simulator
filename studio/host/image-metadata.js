import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { DiskAssetStore } from './asset-cache.js'
import { IMAGE_SOURCE, builtInStaticImage, isRemoteImage, staticSpriteRevision, checkStaticSprite } from '../assets/catalog.js'
import { normalizeImageMeta } from '../assets/image-stretch.js'
import { spriteFrame } from '../assets/raster.js'

export class ImageMetadataStore extends DiskAssetStore {
  constructor({ cacheDir, source = IMAGE_SOURCE, fetch: fetcher = globalThis.fetch }) {
    super({ cacheDir, source, fetch: fetcher, version: 'border-v1', extension: 'json', accepts: id => isRemoteImage(id), cacheRevision: staticSpriteRevision, paired: 'companion' })
  }
  decode(data, id) {
    const raw = JSON.parse(data.toString('utf8'))
    if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw new Error('Invalid image metadata')
    // All built-in remote sprites have a frame, even those with zero borders.
    // A cached 404 must not make a trimmed sprite look like a complete canvas.
    if (raw === null && builtInStaticImage(id)) throw new Error(`Missing 7.3 sprite metadata for ${id}`)
    if (raw) spriteFrame(raw)
    const meta = normalizeImageMeta(raw)
    checkStaticSprite(id, meta?.width, meta?.height, meta?.border)
    return { raw, meta }
  }
  async produce(id, signal, refresh) {
    try { return await this.download(`border/${id}.json`, 128 * 1024, signal, refresh) }
    catch (error) { if (error.status === 404 && !builtInStaticImage(id)) return Buffer.from('null'); throw error }
  }

  // The caller holds the PNG writer lock until success or rollback. Snapshot
  // only the current version under the metadata lock, never the legacy file.
  async refreshForSprite(id, stageSprite) {
    const path = this.cachePath(id)
    await this.refresh(id, async metadata => {
      let previous
      try { previous = await readFile(path) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
      await stageSprite(metadata, async () => {
        if (!previous) return rm(path, { force:true })
        // Publication may have failed before replacing the old metadata.
        // Leave that file (including its identity) alone in that case.
        try { if (previous.equals(await readFile(path))) return }
        catch (error) { if (error.code !== 'ENOENT') throw error }
        const temp = `${path}.${randomUUID()}.tmp`
        try {
          await writeFile(temp, previous, { flag:'wx' })
          await rename(temp, path)
        } finally { await rm(temp, { force:true }) }
      })
    })
  }
}
