import { Worker } from 'node:worker_threads'
import { PlayCaptures, PlayReviews } from './reviews.js'
import { PlayVideos } from './videos.js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { createStudio } from '../index.js'
import { renderEditorPng, renderScenePng } from '../host-png.js'
import { resolvePlaySettings } from '../play/session.js'
import { listWorkspaceArchives, resolveWorkspaceFile, resolveWorkspaceOutput, resolveWorkspaceRoot } from './workspace.js'
import { readClientLanguageType } from './client-language.js'
import { ScriptSync, contentHash, discoverScriptDirectories } from './script-sync.js'
import { sharedImageAssets } from './image-assets.js'
import { sharedCatalogs } from './asset-catalogs.js'
import { catalogNeeds, resolveImageBoxes } from '../assets/catalog-sync.js'
import { ControlGuidSync } from './control-guid-sync.js'
import { localFont } from './local-font.js'
import { PlayerSaveStore, readPlayerSaveConfig } from './player-saves.js'
import { DEFAULT_PLAY_FPS, validatePlayFps } from '../play/frame-rate.js'
import { observeOptions, startOptions, validatePlayObservation } from '../play/observation.js'
import { TRACK_BUDGET } from '../play/video-timeline.js'

// Keep the interactive default short, but allow project replay runners to raise
// it for control-heavy pixel-art scenes and long deterministic golden cases.
const PLAY_TIMEOUT_MS = Math.max(1_000, Number(process.env.QXQY_PLAY_TIMEOUT_MS) || 8_000)
const SCREENSHOT_TIMEOUT_MS = 8_000
// Keep save export bounded so a hung Worker cannot block a restart.
const SAVE_TIMEOUT_MS = 5_000
const READ_ONLY_WORKER_ACTIONS = new Set(['get', 'history', 'serverGet', 'exportSaves'])
const CANVAS_COORDINATES = Object.freeze({
  origin: 'bottom-left',
  x: 'right',
  y: 'up',
  fromImageTopLeft: 'y = height - imageY',
})

function screenshotRequest(options, signal) {
  // Older callers pass only an AbortSignal. Scale affects PNG samples, never
  // the logical canvas, the Runtime, or the coordinates saved with a review.
  if (typeof options?.addEventListener === 'function' && 'aborted' in options) {
    signal = options
    options = undefined
  }
  const scale = options?.scale === undefined ? 1 : options.scale
  if (!Number.isFinite(scale) || scale < 1 || scale > 2) throw new Error('screenshot scale must be a number from 1 to 2')
  const coordinates = scale === 1 ? CANVAS_COORDINATES : {
    ...CANVAS_COORDINATES, scale, fromImageTopLeft: 'x = imageX / scale, y = height - imageY / scale',
  }
  return { signal, scale, coordinates }
}

function abortError() {
  const error = new Error('operation aborted')
  error.name = 'AbortError'
  return error
}

function validateClockMode(value) {
  if (value !== 'manual' && value !== 'realtime') throw new Error('clockMode must be manual or realtime')
  return value
}

export class SimulatorController {
  videos = new PlayVideos()
  captures = new PlayCaptures()
  reviews = new PlayReviews()
  constructor(workspacePath = '', { imageAssets = sharedImageAssets(), catalogs = sharedCatalogs(), clockMode = 'realtime' } = {}) {
    localFont()
    // The DSH adapter can begin before its host exposes a workspace.  Keep the
    // controller usable in that state instead of silently binding it to the
    // process cwd; Web and MCP always pass an explicit workspace.
    this.workspacePath = workspacePath ? resolveWorkspaceRoot(workspacePath) : ''
    this.studio = createStudio(undefined, this.workspacePath ? { workspacePath: this.workspacePath } : undefined)
    this.worker = null
    this.pending = new Map()
    this.sequence = 1
    this.lock = Promise.resolve()
    this.archivePath = ''
    this.archiveStamp = ''
    this.savedArchive = ''
    this.savedContentHash = this.studio.contentHash()
    this.exportBaseline = this.studio.exportBaseline()
    this.scriptSync = new ScriptSync(this)
    this.controlGuidSync = new ControlGuidSync(this)
    this.imageAssets = imageAssets
    this.catalogs = catalogs
    this.defaultClockMode = validateClockMode(clockMode)
    this.playClockMode = this.defaultClockMode
    this.playFps = DEFAULT_PLAY_FPS
    this.playerSaves = new PlayerSaveStore()
    // The project/slot a running game belongs to. Kept separate from the
    // authoring project so importing or loading another archive cannot redirect
    // a later stop's save into the newly opened project.
    this.playSaveBinding = null
  }

  /** Serialize calls for one project handle, including worker operations. */
  async exclusive(task) {
    const previous = this.lock
    let release
    this.lock = new Promise((resolve) => { release = resolve })
    await previous
    try {
      return await task()
    } finally {
      release()
    }
  }

  get(options) {
    return this.withStorage(this.studio.get(options), options)
  }

  withStorage(snapshot, options) {
    if (!options?.fields || options.fields.has('storage')) snapshot.storage = this.storageStatus()
    return snapshot
  }

  resolveCatalogs({ needs, force }) {
    if (!this.catalogs) return { additions: {}, failed: [], disabled: true }
    return this.catalogs.resolve({ needs, force: force === true })
  }

  storageStatus() {
    return { path: this.archivePath, dirty: this.savedContentHash !== this.studio.contentHash() }
  }

  exportData(format, assetType, options = {}) {
    return this.studio.exportData(format, assetType, { ...options, baseline: this.exportBaseline })
  }

  importData(format, data, filename, { keepReviews = false } = {}) {
    const prepared = this.prepareImport(format, data, filename)
    return this.commitImport({ ...prepared, keepReviews })
  }

  prepareImport(format, data, filename) {
    // Partial-asset imports can fail after replacing a tree. Commit the prepared
    // Studio only when all validation succeeds, keeping both data and storage.
    const next = createStudio(this.studio.archiveData(), { workspacePath: this.activeWorkspacePath(), restoreSession: true })
    const result = next.importData(format, data, filename)
    return { next, result }
  }

  commitImport({ next, result, path = '', stamp = '', keepReviews = false }) {
    if (keepReviews) {
      this.videos.abortLive()
    } else {
      this.videos.dispose()
      this.captures = new PlayCaptures()
      this.reviews = new PlayReviews()
    }
    this.studio = next
    if (result.metadata?.format === 'qxqy-simulator-save') this.exportBaseline = next.exportBaseline()
    this.archivePath = path
    this.archiveStamp = stamp
    this.savedArchive = path ? JSON.stringify(next.archiveData()) : ''
    this.savedContentHash = path ? next.contentHash() : null
    this.scriptSync.plan = null
    this.scriptSync.lastResult = null
    this.controlGuidSync.plan = null
    // The prepared Studio already computed and validated this exact view.
    return { ...result, snapshot: this.withStorage(result.snapshot) }
  }

  exportAction(action, args = {}) {
    if (action === 'list') return this.studio.exportChoices({ ...args, baseline: this.exportBaseline })
    if (action === 'preview') return this.studio.exportPreview({ ...args, baseline: this.exportBaseline })
    if (action !== 'export') throw new Error(`unknown export action: ${action}`)
    const result = this.exportData(args.format || 'gia-partial', args.assetType || '', args)
    if (!args.path) return result
    if (!this.activeWorkspacePath()) throw new Error('workspace is not bound')
    if (result.files) throw new Error('path requires a single-file export format')
    const absolute = resolveWorkspaceOutput(this.activeWorkspacePath(), args.path)
    mkdirSync(dirname(absolute), { recursive: true })
    // Explicit file output only. Never overwrite a save, source or previous
    // export by accident; agents can choose a new output name.
    const data = Buffer.from(result.data, 'base64')
    writeFileSync(absolute, data, { flag: 'wx' })
    const { data: _data, ...metadata } = result
    return { ...metadata, path: String(args.path).replaceAll('\\', '/'), bytes: data.length }
  }

  scriptSyncAction(action, args = {}, options) {
    if (action === 'discover') return discoverScriptDirectories()
    if (action === 'status') return { config: this.studio.get({ fields: new Set(['scriptSync']) }).scriptSync, lastResult: this.scriptSync.lastResult }
    if (action === 'configure') {
      if (!Number.isInteger(args.expectedRevision)) throw new Error('expectedRevision is required')
      return this.patch({ op: 'setScriptSync', config: args.config, expectedRevision: args.expectedRevision }, options)
    }
    if (action === 'save') {
      return this.saveArchiveChecked(args.path, args.expectedRevision)
    }
    if (action === 'preview') return this.scriptSync.preview()
    if (action === 'apply') return this.scriptSync.apply(args)
    throw new Error(`unknown script sync action: ${action}`)
  }

  assertSavedArchive() {
    if (!this.archivePath || this.savedArchive !== JSON.stringify(this.studio.archiveData())) throw new Error('请先保存当前完整存档，再确认复制')
    const path = resolveWorkspaceFile(this.activeWorkspacePath(), this.archivePath)
    if (contentHash(readFileSync(path)) !== this.archiveStamp) throw new Error('存档文件已变化，请重新加载并检查')
  }

  saveArchiveChecked(path = this.archivePath, expectedRevision) {
    if (!Number.isInteger(expectedRevision)) throw new Error('expectedRevision is required')
    if (typeof path !== 'string' || !path.trim()) throw new Error('save requires a workspace-relative path for a new archive')
    if (expectedRevision !== this.studio.info().version) throw new Error('revision conflict: reload before saving')
    const absolute = resolveWorkspaceOutput(this.activeWorkspacePath(), path)
    if (existsSync(absolute)) {
      const original = this.archivePath ? resolveWorkspaceOutput(this.activeWorkspacePath(), this.archivePath) : ''
      if (absolute !== original) throw new Error('目标文件已存在。请换一个文件名保存，或先用「导出 → 下载完整存档 JSON」备份修改，再打开已有文件。')
      if (contentHash(readFileSync(absolute)) !== this.archiveStamp) throw new Error('磁盘上的存档已被外部修改。请另存为新文件，或先用「导出 → 下载完整存档 JSON」备份修改，再重新打开。')
    }
    return this.saveArchive(path)
  }

  patch(op, options) {
    if (op?.op === 'previewControlGuidSync') return { ...this.get(options), controlGuidSyncPreview: this.controlGuidSync.preview() }
    if (op?.op === 'syncControlGuidReferences') return this.controlGuidSync.apply(op, options)
    return this.withStorage(this.studio.patch(op, options), options)
  }

  listArchives() {
    return listWorkspaceArchives(this.workspacePath)
  }

  prepareArchive(path) {
    const workspacePath = this.activeWorkspacePath()
    if (!workspacePath) throw new Error('workspace is not bound')
    const absolute = resolveWorkspaceFile(workspacePath, path)
    const bytes = readFileSync(absolute)
    const prepared = this.prepareImport('archive', bytes.toString('base64'), basename(absolute))
    return { ...prepared, path: String(path).trim().replaceAll('\\', '/'), stamp: contentHash(bytes) }
  }

  loadArchive(path) {
    return this.commitImport(this.prepareArchive(path))
  }

  // Interactive switches run under the session lock. Validate once, then end
  // the old round and install exactly the bytes that passed validation.
  async openArchive(path, { reload = false, discard = false, keepReviews = false } = {}) {
    if (reload) {
      if (!this.archivePath || path !== this.archivePath) throw new Error('当前存档已切换，请重新选择。')
      if (!discard && this.storageStatus().dirty) return { needsConfirmation: true }
    }
    const prepared = this.prepareArchive(path)
    this.videos.abortLive()
    await this.play('stop')
    return this.commitImport({ ...prepared, keepReviews: Boolean(keepReviews || reload) })
  }

  saveArchive(path = this.archivePath || 'qxqy-simulator.save.json') {
    const requestedPath = String(path).trim()
    const workspacePath = this.activeWorkspacePath()
    if (!workspacePath) throw new Error('workspace is not bound')
    const absolute = resolveWorkspaceOutput(workspacePath, requestedPath)
    mkdirSync(dirname(absolute), { recursive: true })
    const data = Buffer.from(JSON.stringify(this.studio.archiveData(), null, 2) + '\n', 'utf8')
    writeFileSync(absolute, data)
    this.archivePath = requestedPath.replaceAll('\\', '/')
    this.archiveStamp = contentHash(data)
    this.savedArchive = JSON.stringify(this.studio.archiveData())
    this.savedContentHash = this.studio.contentHash()
    const { version, name } = this.studio.info()
    return {
      path: this.archivePath,
      bytes: data.length,
      revision: version,
      name,
    }
  }

  activeWorkspacePath() {
    const { workspace } = this.studio.info()
    return workspace?.bound && workspace.path ? String(workspace.path) : this.workspacePath
  }

  // Bind the new play session to the save config of the project that is being
  // started, and load the seats saved for that project/slot. Returning the
  // config only here keeps replay-style starts from inheriting stale progress.
  startPlaySave(variables) {
    this.playSaveBinding = null
    const config = readPlayerSaveConfig(variables)
    if (!config) return {}
    const workspacePath = this.activeWorkspacePath()
    const loaded = this.playerSaves.load(workspacePath, config)
    this.playSaveBinding = { ...config, workspacePath, revision: loaded.revision }
    return {
      collectSaves: true,
      ...(loaded.seats && Object.keys(loaded.seats).length ? { playerSaves: loaded.seats } : {}),
      ...(loaded.warning ? { saveWarning: loaded.warning } : {}),
    }
  }

  // Persist one exported seat dictionary and return a warning when it was not
  // written (revision conflict, unreadable file, lock held by another session).
  commitPlaySaves(binding, saves) {
    if (!binding || !saves) return ''
    const result = this.playerSaves.save(binding.workspacePath, binding, saves, binding.revision)
    if (result.written) binding.revision = result.revision
    return result.warning || ''
  }

  // Ask the running Worker for the current session's saves without ending it.
  // Used before a restart/device rebuild and on dispose. A Worker error or
  // timeout simply loses this save attempt instead of blocking the transition.
  async exportPlaySaves(timeoutMs = SAVE_TIMEOUT_MS) {
    const binding = this.playSaveBinding
    if (!this.worker || !binding) return ''
    try {
      const value = await this.request('exportSaves', {}, undefined, timeoutMs)
      return value?.warning || this.commitPlaySaves(binding, value?.saves)
    } catch (error) {
      return `局内存档导出失败：${error.message}`
    }
  }

  createWorker() {
    this.workerCatalogRevision = 0
    this.liveCatalogs = {}
    const worker = new Worker(new URL('./worker.js', import.meta.url), {
      type: 'module',
      // The Worker loads a file; a PTC host's --input-type applies only to string input.
      execArgv: [],
      workerData: { localFont: localFont()?.data ?? null },
    })
    worker.on('message', (message) => {
      const pending = this.pending.get(message?.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.ok) pending.resolve(message.value)
      else pending.reject(new Error(message.error || 'play worker failed'))
    })
    worker.on('error', (error) => {
      if (this.worker === worker) this.worker = null
      this.rejectPending(error)
    })
    worker.on('exit', (code) => {
      if (this.worker === worker) this.worker = null
      if (code !== 0) this.rejectPending(new Error(`play worker exited with code ${code}`))
    })
    this.worker = worker
    return worker
  }

  rejectPending(error) {
    for (const pending of this.pending.values()) pending.reject(error)
    this.pending.clear()
  }

  async terminateWorker(reason = new Error('play worker terminated')) {
    const worker = this.worker
    this.playArchive = null
    // Also invalidate a pending recording start that is still awaiting the
    // old play snapshot. Standalone replay exports have their own Worker.
    this.videos.abortLive()
    this.worker = null
    this.rejectPending(reason)
    if (worker) await worker.terminate().catch(() => {})
  }

  async request(action, args, signal, timeoutMs = PLAY_TIMEOUT_MS, { waitForCatalogs = false } = {}) {
    let result = await this.requestWorker(action, args, signal, timeoutMs)
    const catalogs = this.catalogs
    if (!catalogs || !result?.running || !result.audio || action === 'runCase') return result
    const live = args.driverId != null && !waitForCatalogs
    const needs = catalogNeeds(result, live ? this.liveCatalogs : null)
    if (live) {
      catalogs.discover(needs)
      if (catalogs.revision && args.catalogRevision !== catalogs.revision) {
        result.catalogs = catalogs.since(args.catalogRevision)
        result.catalogRevision = catalogs.revision
      }
    } else if (Object.keys(needs).length || this.workerCatalogRevision !== catalogs.revision) {
      const worker = this.worker
      // Tools and PNG captures need a complete first observation. Reproject
      // the scene without repeating the input or restarting any scripts.
      await catalogs.resolve({ needs })
      if (worker === this.worker && this.workerCatalogRevision !== catalogs.revision) {
        result = await this.requestWorker('get', { ...observeOptions(args), driverId: args.driverId }, signal, timeoutMs)
      }
    }
    return result
  }

  requestWorker(action, args, signal, timeoutMs) {
    const worker = this.worker || this.createWorker()
    const id = this.sequence++
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (callback, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        callback(value)
      }
      const preserveWorkerOnAbort = READ_ONLY_WORKER_ACTIONS.has(action)
        || (args?.driverId != null && action !== 'start' && action !== 'device')
      const onAbort = () => {
        this.pending.delete(id)
        finish(reject, abortError())
        if (!preserveWorkerOnAbort) void this.terminateWorker(abortError())
      }
      const timer = setTimeout(() => {
        this.pending.delete(id)
        const error = new Error(`play worker timed out after ${timeoutMs}ms`)
        finish(reject, error)
        void this.terminateWorker(error)
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => finish(resolve, value),
        reject: (error) => finish(reject, error),
      })
      if (signal?.aborted) return onAbort()
      signal?.addEventListener('abort', onAbort, { once: true })
      const catalogs = this.catalogs
      if (catalogs && this.workerCatalogRevision !== catalogs.revision) {
        worker.postMessage({ id, action, args, catalogs: catalogs.since(this.workerCatalogRevision) })
        this.workerCatalogRevision = catalogs.revision
      } else worker.postMessage({ id, action, args })
    })
  }

  // Start and device both replace the running game. Save the old session before
  // its Worker is terminated, then resume the new one from the same project/slot.
  async restartPlay(args, signal, { clockMode: fallbackClockMode, fps: fallbackFps } = {}) {
    const clockMode = validateClockMode(args.clockMode ?? fallbackClockMode)
    const fps = validatePlayFps(args.fps ?? fallbackFps)
    // Validate against the archive that the new Worker will actually open,
    // before exporting saves, interrupting a recording or dropping a drag.
    const archive = this.studio.archiveData()
    resolvePlaySettings(startOptions(args), {
      playerCount: archive.serverLogic?.playerCount, keyHintDevice: archive.assets.server.keyHintDevice,
    })
    const exportWarning = await this.exportPlaySaves()
    await this.terminateWorker()
    this.playClockMode = clockMode
    this.playFps = fps
    this.playArchive = archive
    const { saveWarning: loadWarning, ...saveArgs } = this.startPlaySave(archive?.serverLogic?.variables)
    // Host storage always wins over a caller-supplied seat dictionary.
    const { playerSaves: _ignoredSaves, collectSaves: _ignoredCollect, ...callerArgs } = args
    let value
    try {
      value = await this.request('start', {
        ...callerArgs,
        archive,
        workspacePath: this.activeWorkspacePath(),
        ...saveArgs,
        clockMode,
        fps,
      }, signal)
    } catch (error) {
      this.playSaveBinding = null
      throw error
    }
    const warning = [exportWarning, loadWarning].filter(Boolean).join('；')
    return warning ? { ...value, saveWarning: warning } : value
  }

  // Inspect a fresh round without replacing the play window's Worker or binding
  // a player-save store. The normal Worker timeout also applies to startup Lua.
  async testServerLogic(expectedRevision, signal) {
    if (expectedRevision !== this.studio.info().version) throw new Error('revision conflict: reload before testing')
    const workspacePath = this.activeWorkspacePath()
    const probe = new SimulatorController(workspacePath, { imageAssets: this.imageAssets, catalogs: null })
    try {
      const { playerCount, server, serverLogs, logs } = await probe.request('start', {
        archive: this.studio.archiveData(), workspacePath, clockMode: 'manual', muteAudio: true,
      }, signal)
      return { version: expectedRevision, playerCount, server, serverLogs, logs }
    } finally { await probe.dispose() }
  }

  async play(action, args = {}, signal) {
    if (signal?.aborted) throw abortError()
    // Reject profile commands on the wrong action before it can replace the
    // Worker, terminate a recording or change the driving page.
    if (args.profile !== undefined && action !== 'get') throw new Error('Use profile only with action get')
    // Once posted, a page disconnect cannot undo these Worker operations. We
    // still need the response to distinguish a takeover from a rejected call
    // before changing the recording, FPS or player saves.
    if (args.driverId != null && ['stop', 'runCase', 'fps'].includes(action)) signal = undefined
    if (action === 'video') return this.videos.request(this, args, signal)
    if (this.videos.recording && ['start', 'device', 'stop'].includes(action)) {
      throw new Error('Finish the video recording first (video op:stop or cancel)')
    }
    if (action === 'start' || action === 'device') {
      // These actions replace the Worker itself. Reject a bad snapshot request
      // while the old game and any live recording are still intact.
      validatePlayObservation(args)
      if (!args.language) {
        const language = readClientLanguageType()
        if (language) args = { ...args, language }
      }
    }
    if (action === 'start') {
      return this.restartPlay(args, signal, { clockMode: this.defaultClockMode, fps: DEFAULT_PLAY_FPS })
    }
    if (action === 'device') {
      if (typeof args.canvasId !== 'string' || !args.canvasId.trim()) throw new Error('unknown canvas preset: (empty or invalid)')
      return this.restartPlay(args, signal, { clockMode: this.playClockMode, fps: this.playFps })
    }
    if (action === 'stop') {
      if (!this.worker) {
        this.playSaveBinding = null
        return { running: false, tree: [], logs: [] }
      }
      let value
      try {
        value = await this.request('stop', args, signal)
      } catch (error) {
        // A Worker that failed to stop may still answer export; a timed-out one
        // is already gone, so this stays a cheap best effort.
        await this.exportPlaySaves()
        await this.terminateWorker()
        this.playSaveBinding = null
        throw error
      }
      // A page that already lost the game to a newer driver must not end it or
      // write its saves. A replay exports nothing, so there is no write either.
      if (!value?.preempted) {
        const warning = this.commitPlaySaves(this.playSaveBinding, value?.saves) || value?.saveWarning || ''
        await this.terminateWorker()
        this.playSaveBinding = null
        const { saves: _saves, saveWarning: _warning, ...result } = value || {}
        if (warning) result.saveWarning = warning
        return result
      }
      return value
    }
    if (action === 'capture') {
      const image = await this.playScreenshot(args, signal)
      if (image.preempted) return image
      // JSON transports cannot carry a Node Buffer; MCP/DSH keep the Buffer
      // path through playScreenshot directly.
      return { ...image, data: Buffer.isBuffer(image.data) ? image.data.toString('base64') : image.data }
    }
    if (action === 'release' && !this.worker) return { running: false }
    if (!this.worker) throw new Error('play session has not started')
    if (action === 'runCase') {
      // A rejected case or a stale page hasn't replaced the running game.
      const value = await this.request(action, args, signal)
      if (!value?.preempted) this.videos.abortLive()
      return value
    }
    if (action === 'fps') {
      const fps = validatePlayFps(args.fps)
      const value = await this.request(action, { ...args, fps }, signal)
      if (!value?.preempted) this.playFps = fps
      return value
    }
    if (['frame', 'view', 'get'].includes(action) && args.videoId && this.videos.job?.videoId === args.videoId && this.videos.job.status === 'live') {
      const inspect = args.inspect || this.videos.job.track.size < TRACK_BUDGET
      const frame = await this.request(action, { ...args, inspect, view: true }, signal)
      if (frame.preempted) return frame
      const videoRow = this.videos.observe(args, frame)
      return { ...frame, videoId: args.videoId, videoRow, tree: args.inspect ? frame.tree : [] }
    }
    return this.request(action, args, signal)
  }

  async playScreenshot(options = {}, signal) {
    const request = screenshotRequest(options, signal)
    if (!this.worker) throw new Error('play session has not started')
    const inspect = options?.inspect === true
    const includeScene = options?.scene === true
    const snapshot = await this.request('get', {
      view: true,
      driverId: options?.driverId,
      ...(inspect ? { inspect: true } : {}),
    }, request.signal, SCREENSHOT_TIMEOUT_MS, { waitForCatalogs: true })
    if (snapshot.preempted) return snapshot
    const assets = await this.imageAssets.prepare(snapshot.scene?.nodes, request.signal)
    const image = renderScenePng(snapshot.scene, snapshot.canvasWidth, snapshot.canvasHeight, { ...assets, scale: request.scale })
    const result = {
      data: image.data,
      canvasId: String(snapshot.canvasId || ''),
      frame: Number.isFinite(Number(snapshot.frame)) ? Number(snapshot.frame) : 0,
      time: Number.isFinite(Number(snapshot.time)) ? Number(snapshot.time) : 0,
      clockMode: snapshot.clockMode,
      fps: snapshot.fps,
      paused: !!snapshot.paused,
      playerCount: snapshot.playerCount || 1,
      viewPlayerIndex: snapshot.viewPlayerIndex || 1,
      ...(inspect ? { tree: snapshot.tree, cursor: snapshot.cursor } : {}),
      ...(inspect && snapshot.update !== undefined ? { update: snapshot.update } : {}),
      ...(includeScene ? { scene: snapshot.scene } : {}),
      width: image.width,
      height: image.height,
      pixelWidth: image.pixelWidth,
      pixelHeight: image.pixelHeight,
      coordinates: request.coordinates,
      assetWarnings: [...assets.warnings, ...(snapshot.effects || []).map(effect => ({ animationId: effect.animationId,
        error: 'UI effect video frames are available in browser playback only; omitted from this PNG' }))],
    }
    if (inspect && !includeScene) result.captureId = this.captures.remember({ ...result, scene: snapshot.scene })
    return result
  }

  async uiScreenshot(options = {}, signal) {
    const request = screenshotRequest(options, signal)
    const snapshot = this.studio.get({ fields: new Set(['asset', 'canvas', 'boxes', 'selectedId']) })
    if (this.catalogs) {
      const needs = catalogNeeds(snapshot)
      if (needs.images || needs.prefabs) {
        await this.catalogs.resolve({ needs: { images: needs.images, prefabs: needs.prefabs } })
        snapshot.boxes = resolveImageBoxes(snapshot.boxes)
      }
    }
    const assets = await this.imageAssets.prepare(snapshot.boxes, request.signal)
    const image = renderEditorPng(snapshot, { ...assets, scale: request.scale })
    return {
      data: image.data,
      page: image.page,
      width: image.width,
      height: image.height,
      pixelWidth: image.pixelWidth,
      pixelHeight: image.pixelHeight,
      coordinates: request.coordinates,
      assetWarnings: [...assets.warnings, ...snapshot.boxes.filter(box => ['animation', 'fullscreen'].includes(box.kind) && box.visibleInHierarchy !== false && box.animationId)
        .map(box => ({ animationId: box.animationId, error: 'UI effect video frames are available in browser playback only; omitted from this PNG' }))],
    }
  }

  async dispose() {
    this.videos.dispose()
    // Closing the host is a normal end of play; keep the last session's saves.
    await this.exportPlaySaves()
    this.playSaveBinding = null
    await this.terminateWorker()
  }
}
