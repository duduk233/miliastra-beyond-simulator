import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, relative } from 'node:path'
import { SimulatorController as SharedSimulatorController } from 'qxqy-studio/host/controller'
import { agentTools } from '../../studio/agent-tools.js'
import { runProjectTool } from '../../studio/host/agent-tools.js'
import { serveByteRange } from '../../studio/host/http-range.js'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { listWorkspaceArchives, resolveWorkspaceArchive } from './workspace-archives.js'
import { serveImageAsset } from 'qxqy-studio/host/image-assets'
import { serveAudioAsset } from 'qxqy-studio/host/audio-assets'
import { serveUIVfxAsset } from 'qxqy-studio/host/ui-vfx-assets'
import { localFont, serveLocalFont } from 'qxqy-studio/host/local-font'
import { createUpdateChecker } from 'qxqy-studio/host/updates'
import { systemLanguage, localLanguageRequest } from 'qxqy-studio/host/system-language'
import { createQuickStartSource } from 'qxqy-studio/host/quick-start-source'
import manifest from '../../package.json' with { type: 'json' }

export const name = 'qxqy-simulator'
export const inject = ['tools', 'webServer']

const API_PREFIX = '/qxqy-simulator/api'
const PLAY_PATH = '/qxqy-simulator/play'
const PLAY_RENDERER_PATH = '/qxqy-simulator/play-renderer.js'
// Pixel-art-heavy QXQY saves can exceed 2 MiB before base64 transport.
// Keep the local import endpoint comfortably above the current paper-theater bundle.
const MAX_BODY_BYTES = 8 * 1024 * 1024
const MAX_MEDIA_BODY_BYTES = 48 * 1024 * 1024
const MAX_SESSIONS = 32
const SCREENSHOT_TIMEOUT_MS = 60_000
function screenshotNote(value) {
  const { width, height, pixelWidth = width, pixelHeight = height, coordinates, assetWarnings } = value
  const mapping = coordinates?.fromImageTopLeft ?? 'y = height - imageY'
  return `画布 ${width}×${height}，PNG ${pixelWidth}×${pixelHeight}（左下角原点，图像左上角换算 ${mapping}）`
    + (assetWarnings?.length ? `\n素材警告：${JSON.stringify(assetWarnings)}` : '')
}

// DSH only adapts session-specific concerns (touch bookkeeping, JSON-string
// tool arguments and its localized workspace errors).  The Studio controller
// owns the actual worker lifecycle and play protocol for every host.
export class SimulatorController extends SharedSimulatorController {
  constructor(workspacePath = '') {
    super(workspacePath)
    this.touchedAt = Date.now()
    this.quickStart = null
  }

  touch() {
    this.touchedAt = Date.now()
  }

  withStorage(snapshot, options) {
    const result = super.withStorage(snapshot, options)
    if (this.quickStart) result.quickStart = this.quickStart
    return result
  }

  get(options) {
    this.touch()
    return super.get(options)
  }

  patch(op, options) {
    this.touch()
    // 宿主可能以 JSON 字符串递参；在控制器入口统一收敛，工具层与 HTTP 层共用。
    return super.patch(jsonParam(op), options)
  }

  exportData(format, assetType, options = {}) {
    this.touch()
    return super.exportData(format, assetType, options)
  }

  commitImport(prepared) {
    this.touch()
    if (!this.archivePath || prepared.path !== this.archivePath) this.quickStart = null
    return super.commitImport(prepared)
  }

  listArchives() {
    this.touch()
    return listWorkspaceArchives(this.studio.info().workspace.path)
  }

  prepareArchive(path) {
    this.touch()
    const workspace = this.studio.info().workspace.path
    const abs = resolveWorkspaceArchive(workspace, path)
    return super.prepareArchive(relative(realpathSync(workspace), abs))
  }

  async play(action, rawArgs = {}, signal) {
    this.touch()
    return super.play(action, jsonParam(rawArgs) || {}, signal)
  }

  async requestScreenshot(options = {}, signal) {
    const image = await super.playScreenshot(options, signal)
    return {
      ...image,
      capturedAt: new Date().toISOString(),
    }
  }

  async requestUiScreenshot(options, signal) {
    this.touch()
    const image = await super.uiScreenshot(options, signal)
    return {
      ...image,
      capturedAt: new Date().toISOString(),
    }
  }
}

function sessionIdOf(value) {
  const id = String(value || '').trim()
  if (!id || id.length > 256) throw new Error('sessionId is required')
  return id
}

// 宿主可能把 type:'json' 参数按 JSON 字符串原样递给 execute（不同 dsh-tools 版本行为不一）。
// 统一在这里收敛：对象原样返回，字符串尝试解析，解析失败视为未提供。
export function jsonParam(value) {
  if (value === null || value === undefined) return undefined
  if (typeof value !== 'string') return value
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

function toolSessionId(exec) {
  return sessionIdOf(exec?.agent?.id)
}

export function headerWorkspace(header) {
  const cwd = header?.cwd
  return typeof cwd === 'string' && cwd ? cwd : ''
}

// 会话创建时的工作区（DSH Session.header.cwd）。读取失败或宿主未提供时返回空串，
// 编辑器保持「未绑定」，不再回退到插件进程启动目录。
export function sessionWorkspace(exec) {
  return headerWorkspace(exec?.agent?.session?.header)
}

export async function lookupSessionWorkspace(sessionId, services = {}) {
  const live = services.sessions?.get?.(sessionId)
  const liveCwd = headerWorkspace(live?.header)
  if (liveCwd) return liveCwd
  const persistence = services.sessionPersistence
  try {
    // Current Harness exposes header-only stat; inspect belonged to older
    // hosts. Cold history views need the cwd before an Agent is activated.
    if (typeof persistence?.stat === 'function') {
      return headerWorkspace((await persistence.stat(sessionId))?.header)
    }
    if (typeof persistence?.inspect !== 'function') return ''
    const inspection = await persistence.inspect(sessionId)
    return headerWorkspace(inspection?.meta)
  } catch {
    return ''
  }
}

function createRegistry() {
  const sessions = new Map()
  const source = createQuickStartSource()
  const pending = new Map()
  const shutdown = new AbortController()
  let disposed = false
  const controllersOf = row => [row.original, row.lesson].filter(Boolean)
  function prune() {
    if (sessions.size < MAX_SESSIONS) return
    const oldest = [...sessions.entries()].filter(([id, row]) => !pending.has(id) && !controllersOf(row).some(c => c.worker || c.pending.size || c.videos.job?.status === 'encoding'))
      .sort((a, b) => a[1].touchedAt - b[1].touchedAt)[0]
    if (oldest) {
      sessions.delete(oldest[0])
      void Promise.all(controllersOf(oldest[1]).map(c => c.dispose()))
    }
  }
  function orderedControllers(sessionId) {
    const result = []
    const seen = new Set()
    const pushRow = (row) => {
      if (!row) return
      for (const c of [row[row.active], ...controllersOf(row)]) {
        if (c && !seen.has(c)) {
          seen.add(c)
          result.push({ row, controller: c })
        }
      }
    }
    if (sessionId && sessions.has(sessionId)) pushRow(sessions.get(sessionId))
    for (const row of sessions.values()) pushRow(row)
    return result
  }
  function getRow(sessionId, workspacePath = '') {
    if (disposed) throw new Error('simulator plugin has been disposed')
    const id = sessionIdOf(sessionId)
    let row = sessions.get(id)
    if (!row) {
      prune()
      row = { original: new SimulatorController(workspacePath), lesson: null, active: 'original' }
      sessions.set(id, row)
    } else if (workspacePath) {
      for (const controller of controllersOf(row)) controller.studio.setWorkspace(workspacePath)
    }
    row.touchedAt = Date.now()
    return row
  }
  return {
    get(sessionId, workspacePath = '') {
      const row = getRow(sessionId, workspacePath)
      const controller = row[row.active]
      controller.touch()
      return controller
    },
    findMediaSource(videoId, sessionId = '') {
      if (!videoId || disposed) return null
      for (const { row, controller } of orderedControllers(String(sessionId || '').trim())) {
        const source = controller.videos.mediaSource(videoId)
        if (source) {
          controller.touch()
          row.touchedAt = Date.now()
          return source
        }
      }
      return null
    },
    findVideoJob(videoId, sessionId = '') {
      if (!videoId || disposed) return null
      for (const { row, controller } of orderedControllers(String(sessionId || '').trim())) {
        const job = controller.videos.findReadyJob(videoId)
        if (job) {
          controller.touch()
          row.touchedAt = Date.now()
          return job
        }
      }
      return null
    },
    findControllerByVideo(videoId, sessionId = '', allowArchived = false) {
      if (!videoId || disposed) return null
      for (const { row, controller } of orderedControllers(String(sessionId || '').trim())) {
        if (controller.videos.job?.videoId === videoId || (allowArchived && controller.videos.findReadyJob(videoId))) {
          controller.touch()
          row.touchedAt = Date.now()
          return controller
        }
      }
      return null
    },
    quickStartInfo: source.info,
    async openQuickStart(sessionId, workspacePath, signal) {
      const id = sessionIdOf(sessionId), row = getRow(id, workspacePath)
      if (row.active === 'lesson' && row.lesson.quickStart) return row.lesson.get()
      if (pending.has(id)) return pending.get(id)
      const task = (async () => {
        let lesson = row.lesson
        if (lesson && !lesson.quickStart) throw new Error('教学副本已用于其他工程，请先保存并重新启动宿主')
        if (!lesson) {
          const data = await source.load(AbortSignal.any([shutdown.signal, ...(signal ? [signal] : [])]))
          if (disposed) throw new Error('simulator plugin has been disposed')
          lesson = new SimulatorController(row.original.activeWorkspacePath())
          try {
            lesson.importData('json', data, 'flappy-fish.save.json')
            lesson.quickStart = { ...source.info, originalId: id,
              savePath: `tutorials/flappy-fish-${createHash('sha256').update(id).digest('hex').slice(0, 8)}.save.json` }
          } catch (error) { await lesson.dispose(); throw error }
        }
        try {
          await row[row.active].play('stop')
          if (disposed || signal?.aborted) throw new Error('示例打开已取消')
        } catch (error) { if (lesson !== row.lesson) await lesson.dispose(); throw error }
        row.lesson = lesson
        row.active = 'lesson'
        row.touchedAt = Date.now()
        return lesson.get()
      })().finally(() => pending.delete(id))
      pending.set(id, task)
      return task
    },
    async backQuickStart(sessionId, workspacePath) {
      const id = sessionIdOf(sessionId), row = getRow(id, workspacePath)
      await pending.get(id)
      await row[row.active].play('stop')
      if (disposed) throw new Error('simulator plugin has been disposed')
      row.active = 'original'
      row.touchedAt = Date.now()
      return row.original.get()
    },
    async dispose() {
      disposed = true
      shutdown.abort()
      await Promise.allSettled(pending.values())
      const controllers = [...sessions.values()].flatMap(controllersOf)
      sessions.clear()
      await Promise.all(controllers.map((controller) => controller.dispose()))
    },
  }
}

function sendJson(response, status, body) {
  const text = JSON.stringify(body)
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(text)
}

function loadPlayHtml() {
  if (!playHtmlCache) {
    const candidates = [
      new URL('./play.html', import.meta.url),
      new URL('../lib/play.html', import.meta.url),
    ]
    const hit = candidates.find((url) => existsSync(url))
    if (!hit) throw new Error('standalone play page is missing')
    playHtmlCache = readFileSync(hit, 'utf8')
    const scriptHashes = [...playHtmlCache.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
      .filter(([, body]) => body.trim().length > 0)
      .map(([, body]) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`)
    const scriptSrc = ["'self'", ...scriptHashes].join(' ')
    playHtmlCsp = `default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src ${scriptSrc}; object-src 'none'; frame-ancestors 'self'`
  }
  return playHtmlCache
}

let playHtmlCache = null
let playHtmlCsp = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; frame-ancestors 'self'"

function loadPlayRenderer() {
  // The browser page must consume the bundled ESM output: bare `pixi.js`
  // imports in lib/ are only source code and are not browser-resolvable.
  if (!playRendererCache) {
    const candidates = [
      new URL('../dist/play-renderer.js', import.meta.url),
      new URL('./play-renderer.js', import.meta.url),
    ]
    const hit = candidates.find((url) => existsSync(url))
    if (!hit) throw new Error('standalone play renderer bundle is missing; run npm run build')
    playRendererCache = readFileSync(hit, 'utf8')
  }
  return playRendererCache
}

let playRendererCache = null

function registerRoute(ctx, route) {
  // Harness 0.3 supplies an authenticated Peer on required routes. Older
  // hosts invoke the handler with just request and response. A shared-session
  // viewer has no grant to read or write the owner's local project.
  const guarded = {
    ...route,
    auth: 'required',
    handler(request, response, peer) {
      if (peer !== undefined && peer?.principal?.kind !== 'owner') {
        sendJson(response, 403, { ok: false, value: null, error: 'Simulator requires the Harness owner' })
        return
      }
      return route.handler(request, response)
    },
  }
  // Unlike tools.register(), webServer.register() returns a plain disposer.
  // Own it in this activation so restart, dependency reload and failed startup
  // all remove the old handler before registering a new session registry.
  return ctx.effect(() => ctx.webServer.register(guarded), `qxqy-simulator: ${route.kind} ${route.path}`)
}

function registerPlayPage(ctx) {
  registerRoute(ctx, {
    kind: 'prefix',
    path: PLAY_PATH,
    handler(request, response) {
      const path = new URL(request.url, 'http://localhost').pathname.replace(/\/$/, '')
      if (request.method !== 'GET' || path !== PLAY_PATH) {
        response.statusCode = request.method === 'GET' ? 404 : 405
        response.setHeader('content-type', 'text/plain; charset=utf-8')
        response.end(request.method === 'GET' ? 'not found' : 'GET required')
        return
      }
      const html = loadPlayHtml()
      response.statusCode = 200
      response.setHeader('content-type', 'text/html; charset=utf-8')
      response.setHeader('cache-control', 'no-store')
      response.setHeader('content-security-policy', playHtmlCsp)
      response.setHeader('x-content-type-options', 'nosniff')
      response.end(html)
    },
  })
}

function registerPlayRenderer(ctx) {
  registerRoute(ctx, {
    kind: 'exact',
    path: PLAY_RENDERER_PATH,
    handler(request, response) {
      if (request.method !== 'GET') {
        response.statusCode = 405
        response.setHeader('content-type', 'text/plain; charset=utf-8')
        response.end('GET required')
        return
      }
      try {
        response.statusCode = 200
        response.setHeader('content-type', 'text/javascript; charset=utf-8')
        response.setHeader('cache-control', 'no-store')
        response.setHeader('x-content-type-options', 'nosniff')
        response.end(loadPlayRenderer())
      } catch (error) {
        response.statusCode = 500
        response.setHeader('content-type', 'text/plain; charset=utf-8')
        response.end(error?.message || String(error))
      }
    },
  })
}

function readBody(request, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(new Error('request body is too large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : {})
      } catch {
        reject(new Error('invalid JSON body'))
      }
    })
    request.on('error', reject)
  })
}

function registerTools(ctx, registry) {
  const screenshots = {}
  for (const { name, description, inputSchema } of agentTools('dsh')) {
    // DSH transports screenshots through its attachments service below.
    if (name.endsWith('_screenshot')) {
      // DSH's value schema does not support minimum/maximum. The shared
      // controller also checks the numeric range before preparing any assets.
      screenshots[name] = Object.fromEntries(Object.entries(inputSchema.properties).map(
        ([key, { type, description }]) => [key, { type, description }]))
      continue
    }
    const parameters = {}
    const jsonKeys = []
    for (const [key, field] of Object.entries(inputSchema.properties)) {
      const json = ['object', 'array'].includes(field.type)
      if (json) jsonKeys.push(key)
      const spec = json ? { type: 'json', description: field.description || key } : field
      parameters[key] = inputSchema.required.includes(key) ? { ...spec, required: true } : spec
    }
    ctx.tools.register(defineTool({
      name, description, parameters,
      output: {
        schema: { type: 'json' },
        render: (_args, value) => {
          if (value?.image) {
            const { image, ...rest } = value
            return [
              { type: 'text', text: JSON.stringify(rest, null, 2) },
              { type: 'image', attachment: image },
            ]
          }
          if (typeof value?.imageBase64 === 'string') {
            const { imageBase64: _omitted, ...rest } = value
            return [{ type: 'text', text: JSON.stringify(rest, null, 2) }]
          }
          return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
        },
      },
      timeoutMs: name === 'qxqy_studio_play' ? 35_000 : 10_000,
      isConcurrencySafe: () => false,
      async execute(input, exec) {
        const controller = registry.get(toolSessionId(exec), sessionWorkspace(exec))
        const normalized = { ...input }
        for (const key of jsonKeys) {
          if (key in input) normalized[key] = jsonParam(input[key])
        }
        if (input.query !== undefined && !normalized.query) throw new Error('query must be a JSON object')
        const value = await controller.exclusive(() => runProjectTool(controller, name, normalized, exec.signal, 'dsh'))
        if (name === 'qxqy_studio_play' && input.action === 'video' && normalized.args?.op === 'show') {
          value.url = `/qxqy-simulator/play?video=1#${value.videoId}/${encodeURIComponent(toolSessionId(exec))}`
        }
        if (name === 'qxqy_studio_play_annotate' && input.action === 'show') {
          value.url = `/qxqy-simulator/play?review=1#${value.reviewId}/${encodeURIComponent(toolSessionId(exec))}`
        }
        if (Buffer.isBuffer(value?.data)) {
          const { data, ...metadata } = value
          const attachments = ctx.get?.('attachments')
          if (attachments?.saveImage) {
            const ref = await attachments.saveImage({
              data,
              mediaType: 'image/png',
              name: `qxqy-${name}-${metadata.reviewId || metadata.state?.frame || 'image'}.png`,
            })
            return {
              ...metadata,
              image: {
                attachmentId: ref.attachmentId,
                mediaType: ref.mediaType,
                bytes: ref.bytes,
                width: ref.width,
                height: ref.height,
                ...(ref.name === undefined ? {} : { name: ref.name }),
              },
            }
          }
          return { ...metadata, imageBase64: data.toString('base64'), mimeType: 'image/png' }
        }
        return value
      },
    }))
  }

  ctx.tools.register(defineTool({
    name: 'qxqy_studio_play_screenshot',
    description: '获取当前试玩 Runtime 画面的 PNG。Host 与独立试玩页共用 Runtime scene 树（同级先出现的子节点在上）再画成 PNG，不需要打开试玩页或切换标签。传 inspect:true 时同时返回运行控件树。仅在需要观察运行时画面、动画或交互结果时调用；若要看编辑器舞台，请改用 qxqy_studio_ui_screenshot。不会步进时间，也不替代 get {inspect:true} 的结构化断言。',
    parameters: screenshots.qxqy_studio_play_screenshot,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => {
        const text = `试玩截图：${value.canvasId || 'unknown'}，Frame ${value.frame ?? 0}，${screenshotNote(value)}`
        const content = [{ type: 'text', text }]
        if (value.image) content.push({ type: 'image', attachment: value.image })
        if (value.tree) content.push({ type: 'text', text: JSON.stringify({ captureId: value.captureId, tree: value.tree }, null, 2) })
        return content
      },
    },
    timeoutMs: SCREENSHOT_TIMEOUT_MS + 1_000,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const controller = registry.get(toolSessionId(exec), sessionWorkspace(exec))
      const captured = await controller.exclusive(() => controller.requestScreenshot({ inspect: args?.inspect === true, scale: args?.scale }, exec.signal))
      const attachments = ctx.get?.('attachments')
      if (!attachments?.saveImage) throw new Error('Harness attachment service is unavailable; cannot return screenshot to AI')
      const ref = await attachments.saveImage({
        data: captured.data,
        mediaType: 'image/png',
        name: `qxqy-play-${captured.canvasId || 'canvas'}-f${captured.frame}.png`,
      })
      const { data, ...metadata } = captured
      return {
        ...metadata,
        image: {
          attachmentId: ref.attachmentId,
          mediaType: ref.mediaType,
          bytes: ref.bytes,
          width: ref.width,
          height: ref.height,
          ...(ref.name === undefined ? {} : { name: ref.name }),
        },
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'qxqy_studio_ui_screenshot',
    description: '获取当前编辑器舞台的 PNG。Host 根据 boxes 在进程内渲染，不需要打开或保持“模拟器”标签。用于检查静态 UI 布局、选中项和控件图元；不含完整 Chrome DOM 工具栏/检视器。若要看 Lua Runtime 试玩画面，请改用 qxqy_studio_play_screenshot。',
    parameters: screenshots.qxqy_studio_ui_screenshot,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => {
        const page = value.page || '模拟器'
        const text = `编辑器截图：${page}，${screenshotNote(value)}`
        const content = [{ type: 'text', text }]
        if (value.image) content.push({ type: 'image', attachment: value.image })
        return content
      },
    },
    timeoutMs: SCREENSHOT_TIMEOUT_MS + 1_000,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const controller = registry.get(toolSessionId(exec), sessionWorkspace(exec))
      const captured = await controller.exclusive(() => controller.requestUiScreenshot({ scale: args?.scale }, exec.signal))
      const attachments = ctx.get?.('attachments')
      if (!attachments?.saveImage) throw new Error('Harness attachment service is unavailable; cannot return screenshot to AI')
      const ref = await attachments.saveImage({
        data: captured.data,
        mediaType: 'image/png',
        name: `qxqy-ui-${captured.page || 'editor'}.png`,
      })
      const { data, ...metadata } = captured
      return {
        ...metadata,
        image: {
          attachmentId: ref.attachmentId,
          mediaType: ref.mediaType,
          bytes: ref.bytes,
          width: ref.width,
          height: ref.height,
          ...(ref.name === undefined ? {} : { name: ref.name }),
        },
      }
    },
  }))
}

function registerApi(ctx, registry, checkUpdates) {
  registerRoute(ctx, {
    kind: 'prefix',
    path: API_PREFIX,
    async handler(request, response) {
      const url = new URL(request.url, 'http://localhost')
      const action = url.pathname.slice(API_PREFIX.length).replace(/^\/+/, '')
      const videoMediaMatch = action.match(/^video\/([^/]+)\.webm$/)
      if (videoMediaMatch) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          serveByteRange(request, response, { size: 0 })
          return
        }
        const source = registry.findMediaSource(decodeURIComponent(videoMediaMatch[1]), url.searchParams.get('sessionId') || '')
        if (!source) {
          sendJson(response, 404, { ok: false, value: null, error: 'Video not found' })
          return
        }
        serveByteRange(request, response, {
          ...source,
          filename: url.searchParams.get('download') === '1' ? source.filename : undefined,
        })
        return
      }
      if (request.method !== 'POST') {
        sendJson(response, 405, { ok: false, value: null, error: 'POST required' })
        return
      }
      if (action === 'health') {
        sendJson(response, 200, { ok: true, value: { status: 'ok' }, error: null })
        return
      }
      const abort = new AbortController()
      request.once('aborted', () => abort.abort())
      try {
        const bodyLimit = ['video', 'review', 'play'].includes(action) ? MAX_MEDIA_BODY_BYTES : MAX_BODY_BYTES
        const body = await readBody(request, bodyLimit)
        if (action === 'locale') {
          sendJson(response, 200, { ok: true, value: localLanguageRequest(request) ? await systemLanguage() : { language: '', source: 'browser' }, error: null })
          return
        }
        if (action === 'video') {
          const videoArgs = body.args && typeof body.args === 'object' ? body.args : body
          if (!videoArgs.videoId || !['get', 'frame', 'status', 'chunk', 'annotate', 'diff'].includes(videoArgs.op)) {
            throw new Error('Invalid video review request')
          }
          let controller = registry.findControllerByVideo(videoArgs.videoId, body.sessionId || '', videoArgs.op === 'diff')
          if (!controller && body.sessionId) {
            const workspacePath = await lookupSessionWorkspace(body.sessionId, {
              sessions: ctx.get?.('sessions'),
              sessionPersistence: ctx.get?.('sessionPersistence'),
            })
            controller = registry.get(body.sessionId, workspacePath)
          }
          if (!controller) throw new Error('Unknown or expired videoId')
          let value = await controller.exclusive(() =>
            controller.videos.request(controller, videoArgs, abort.signal, id => registry.findVideoJob(id, body.sessionId || '')))
          if (Buffer.isBuffer(value?.data)) value = { ...value, data: value.data.toString('base64') }
          sendJson(response, 200, { ok: true, value, error: null })
          return
        }
        const workspacePath = await lookupSessionWorkspace(body.sessionId, {
          sessions: ctx.get?.('sessions'),
          sessionPersistence: ctx.get?.('sessionPersistence'),
        })
        if (action === 'quick-start-info' || action === 'quick-start-open' || action === 'quick-start-back') {
          const value = action === 'quick-start-info' ? registry.quickStartInfo
            : action === 'quick-start-open' ? await registry.openQuickStart(body.sessionId, workspacePath, abort.signal)
              : await registry.backQuickStart(body.sessionId, workspacePath)
          sendJson(response, 200, { ok: true, value, error: null })
          return
        }
        const controller = registry.get(body.sessionId, workspacePath)
        let value
        if (action === 'updates') value = await checkUpdates()
        else if (action === 'asset-catalogs') value = await controller.resolveCatalogs(body)
        else if (action === 'image-refresh') {
          await controller.imageAssets.refresh(body.imageId, { imageSource: body.imageSource })
          value = { imageId: body.imageId, imageSource: body.imageSource || 'StaticReference', refreshed: true }
        } else value = await controller.exclusive(() => {
          if (action === 'get') return controller.get()
          if (action === 'review' && ['open', 'submit'].includes(body.action)) return controller.reviews.request(body)
          if (action === 'patch') return controller.patch(body.op)
          if (action === 'export-list') return controller.exportAction('list', body)
          if (action === 'export-preview') return controller.exportAction('preview', body)
          if (action === 'export') return controller.exportData(body.format, body.assetType, body)
          if (action === 'import') return controller.importData(body.format, body.data, body.filename)
          if (action === 'archives') return controller.listArchives()
          if (action === 'load-archive') return controller.openArchive(body.path, body)
          if (action === 'save') return controller.saveArchiveChecked(body.path, body.expectedRevision)
          if (action === 'script-sync') return controller.scriptSyncAction(body.action, body.args || {})
          if (action === 'script-sync-apply') return controller.scriptSync.apply(body)
          if (action === 'play') return controller.play(body.action, body.args || {}, abort.signal)
          throw new Error('unknown API action')
        })
        if (Buffer.isBuffer(value?.data)) value = { ...value, data: value.data.toString('base64') }
        sendJson(response, 200, { ok: true, value, error: null })
      } catch (error) {
        sendJson(response, 400, { ok: false, value: null, error: error?.message || String(error) })
      }
    },
  })
}

export function apply(ctx) {
  localFont()
  const registry = createRegistry()
  // Install cleanup before registration can throw, and let Cordis await workers.
  ctx.effect(() => () => registry.dispose(), 'qxqy-simulator: dispose sessions')
  registerTools(ctx, registry)
  registerApi(ctx, registry, createUpdateChecker({ packageName: manifest.name, currentVersion: manifest.version }))
  registerPlayPage(ctx)
  registerPlayRenderer(ctx)
  registerRoute(ctx, { kind: 'prefix', path: '/qxqy-assets', handler: (request, response) => serveImageAsset(request, response) })
  registerRoute(ctx, { kind: 'prefix', path: '/qxqy-audio', handler: (request, response) => serveAudioAsset(request, response) })
  registerRoute(ctx, { kind: 'prefix', path: '/qxqy-vfx', handler: (request, response) => serveUIVfxAsset(request, response) })
  registerRoute(ctx, { kind: 'prefix', path: '/qxqy-font', handler: serveLocalFont })
}
