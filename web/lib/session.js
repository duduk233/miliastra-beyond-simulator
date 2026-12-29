import { statSync } from 'node:fs'
import manifest from '../package.json' with { type: 'json' }
import { CANVAS_PRESETS, VIDEO_LAYOUT_VERSION } from 'qxqy-studio/constants'
import { SimulatorController } from 'qxqy-studio/host/controller'
import {
  listWorkspaceArchives,
  resolveWorkspaceFile,
  resolveWorkspaceRoot,
} from 'qxqy-studio/host/workspace'

const ASSET_TYPES = new Set(['server-control-template', 'client-control-template'])
const PLAY_ACTIONS = new Set([
  'start', 'device', 'fps', 'view', 'get', 'step', 'pointer', 'key', 'click', 'pause', 'resume', 'stop',
  'serverGet', 'serverSet', 'serverSend', 'history', 'saveCase', 'runCase', 'frame', 'attach', 'release',
  'capture', 'video',
])
function normalizePath(value) {
  return String(value || '').trim().replaceAll('\\', '/')
}

function fileStamp(workspace, path) {
  const stat = statSync(resolveWorkspaceFile(workspace, path))
  return `${stat.size}:${stat.mtimeMs}`
}

const stateOptions = {
  fields: new Set(['version', 'selectedId', 'save', 'asset', 'canvas', 'tree', 'workspace']),
  includeScriptSource: false,
}
const revisionOnly = { fields: new Set(['version']) }

function playSummary(previous, value, action) {
  const stopped = action === 'stop' || value?.running === false
  const logs = Array.isArray(value?.logs) ? value.logs.slice(-100) : previous.logs
  return {
    running: !stopped,
    paused: stopped ? false : Boolean(value?.paused),
    canvasId: String(value?.canvasId || previous.canvasId || ''),
    width: Number(value?.canvasWidth || previous.width || 0),
    height: Number(value?.canvasHeight || previous.height || 0),
    frame: Number(value?.frame || 0),
    time: Number(value?.time || 0),
    fps: value?.fps ?? previous.fps ?? 30,
    logs,
  }
}

export class WebSession {
  constructor({ workspace, initialPath = '', watchIntervalMs = 700, discoveryIntervalMs = 5000, imageAssets, catalogs } = {}) {
    this.workspace = resolveWorkspaceRoot(workspace)
    this.controller = new SimulatorController(this.workspace, { imageAssets, catalogs })
    this.initialPath = normalizePath(initialPath)
    this.watchIntervalMs = Math.max(100, Number(watchIntervalMs) || 700)
    this.activePath = ''
    this.activeStamp = ''
    this.lastLoadedAt = ''
    this.lastError = ''
    this.listeners = new Set()
    this.playState = {
      running: false,
      paused: false,
      canvasId: '',
      width: 0,
      height: 0,
      frame: 0,
      time: 0,
      logs: [],
    }
    this.timer = null
    this.refreshing = false
    this.discoveryIntervalMs = Math.max(100, Number(discoveryIntervalMs) || 5000)
    this.archiveCache = null
    this.archiveCacheTime = 0
    this.openGeneration = 0
    this.disposed = false
  }

  async initialize() {
    const archives = this.archives().archives
    const path = this.initialPath || archives[0]?.path || ''
    if (path) {
      try { await this.open(path, 'startup') } catch { /* Keep the page available to show the error and retry. */ }
    }
    this.timer = setInterval(() => { void this.refreshFromDisk() }, this.watchIntervalMs)
    return this.state()
  }

  archives(force = false) {
    if (force || !this.archiveCache || Date.now() - this.archiveCacheTime >= this.discoveryIntervalMs) {
      this.archiveCache = listWorkspaceArchives(this.workspace)
      this.archiveCacheTime = Date.now()
    }
    return this.archiveCache
  }

  previewStatus() {
    const { version, name } = this.controller.studio.info()
    return {
      service: 'beyond-simulator-web',
      version: manifest.version,
      videoLayoutVersion: VIDEO_LAYOUT_VERSION,
      workspace: this.workspace,
      activePath: this.activePath,
      lastLoadedAt: this.lastLoadedAt,
      lastError: this.lastError,
      revision: this.activePath ? version : null,
      name: this.activePath ? name : '',
    }
  }

  state() {
    const listing = this.archives()
    const snapshot = this.controller.get(stateOptions)
    return {
      ...this.previewStatus(),
      archives: listing.archives,
      discovery: listing.discovery,
      snapshot: { ...snapshot, scriptCount: snapshot.save.assets.scripts.length },
      play: this.playState,
    }
  }

  recordError(error) {
    const message = error?.message || String(error)
    const changed = message !== this.lastError
    this.lastError = message
    if (changed) this.emit({ type: 'error', error: message })
  }

  async open(path, reason = 'manual', expectedGeneration = this.openGeneration) {
    const requestedPath = normalizePath(path)
    if (!requestedPath) throw new Error('path is required')
    return this.controller.exclusive(async () => {
      if (this.disposed || (reason === 'external-change' && expectedGeneration !== this.openGeneration)) return this.state()
      try {
        // Stamp before reading: a concurrent disk write must trigger another reload.
        const stamp = fileStamp(this.workspace, requestedPath)
        const keepReviews = Boolean(this.activePath && requestedPath === this.activePath)
        const value = await this.controller.openArchive(requestedPath, { keepReviews })
        this.playState = playSummary(this.playState, { running: false, logs: [] }, 'stop')
        this.activePath = requestedPath
        this.activeStamp = stamp
        this.initialPath = ''
        this.openGeneration++
        this.lastLoadedAt = new Date().toISOString()
        this.lastError = ''
        this.archiveCache = null
        this.emit({ type: 'archive', reason, path: requestedPath, revision: value.snapshot.version, generation: this.openGeneration })
        return this.state()
      } catch (error) {
        this.recordError(error)
        throw error
      }
    })
  }

  async refreshFromDisk() {
    if (this.refreshing || this.disposed) return false
    this.refreshing = true
    try {
      // Startup with an empty workspace leaves activePath blank. The preview
      // promises that a later Codex/MCP save will appear on its own, so keep
      // scanning until the first archive exists. After that, only the open
      // file is watched; switching archives stays manual.
      if (!this.activePath) {
        const newest = this.initialPath || this.archives().archives[0]?.path || ''
        if (!newest) return false
        await this.open(newest, 'external-change')
        return true
      }
      const nextStamp = fileStamp(this.workspace, this.activePath)
      if (nextStamp === this.activeStamp && !this.lastError) return false
      await this.open(this.activePath, 'external-change')
      return true
    } catch (error) {
      this.recordError(error)
      return false
    } finally {
      this.refreshing = false
    }
  }

  async setView({ assetType, canvasId } = {}) {
    if (assetType && !ASSET_TYPES.has(assetType)) throw new Error(`unknown asset type: ${assetType}`)
    if (canvasId && !CANVAS_PRESETS[canvasId]) throw new Error(`unknown canvas preset: ${canvasId}`)
    await this.controller.exclusive(async () => {
      if (assetType) this.controller.patch({ op: 'selectAsset', assetType }, revisionOnly)
      if (canvasId) {
        const revision = this.controller.studio.info().version
        this.controller.patch({ op: 'setCanvas', canvasId, expectedRevision: revision }, revisionOnly)
      }
    })
    this.emit({ type: 'view' })
    return this.state()
  }

  checkGeneration(generation) {
    if (generation !== undefined && generation !== this.openGeneration) throw new Error('预览存档已切换')
  }

  async previewAction(action, body) {
    if (action === 'archives') return this.controller.listArchives()
    if (action === 'asset-catalogs') return this.controller.resolveCatalogs(body)
    if (action === 'load-archive') {
      await this.open(body.path)
      return { snapshot: this.controller.get() }
    }
    return this.controller.exclusive(() => {
      this.checkGeneration(body.generation)
      let snapshot
      if (action === 'patch') {
        const op = body.op
        if (!['select', 'pick', 'selectAsset', 'setCanvas', 'setKeyHintDevice'].includes(op?.op)) throw new Error('只读预览')
        snapshot = this.controller.patch(op)
      } else if (action === 'get') snapshot = this.controller.get()
      else throw new Error('只读预览')
      return { ...snapshot, previewError: this.lastError, previewRunning: this.playState.running }
    })
  }

  async play(action, args = {}, signal, generation) {
    if (!PLAY_ACTIONS.has(action)) throw new Error(`unknown play action: ${action || '(empty)'}`)
    const value = await this.controller.exclusive(() => {
      // Opening the next archive already stopped the previous embedded worker.
      if (action === 'stop' && generation !== undefined && generation !== this.openGeneration) return { preempted: true }
      this.checkGeneration(generation)
      return this.controller.play(action, args, signal)
    })
    // A replay reports the last executed snapshot, including early failures.
    // History, exported cases and variable reads have no playback clock.
    const snapshot = action === 'runCase' ? value?.snapshot : value
    if (value?.preempted || action === 'video' ||
        (typeof snapshot?.running !== 'boolean' && !Number.isFinite(snapshot?.frame))) return value
    this.playState = playSummary(this.playState, snapshot, action)
    this.emit({ type: 'play', action, frame: this.playState.frame })
    // Match the DSH standalone play page: return only the worker snapshot.
    // Editor tree / archive listing stay on /api/state, not the frame polling path.
    return value
  }

  async currentState(_signal) {
    return this.state()
  }

  editorScreenshot(signal) {
    return this.controller.uiScreenshot(signal)
  }

  playScreenshot(options = {}, signal) {
    return this.controller.exclusive(() => this.controller.playScreenshot(options, signal))
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(event) {
    for (const listener of this.listeners) listener(event)
  }

  async dispose() {
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.listeners.clear()
    await this.controller.exclusive(() => this.controller.dispose())
  }
}
