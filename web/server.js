#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, realpathSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, timingSafeEqual } from 'node:crypto'
import { WebSession } from './lib/session.js'
import { EditorSessions } from './lib/editor-sessions.js'
import { PlayVideos } from '../studio/host/videos.js'
import { serveByteRange } from '../studio/host/http-range.js'
import { resolveWorkspaceRoot } from 'qxqy-studio/host/workspace'
import { serveImageAsset, sharedImageAssets } from 'qxqy-studio/host/image-assets'
import { serveAudioAsset, sharedAudioAssets } from 'qxqy-studio/host/audio-assets'
import { serveUIVfxAsset, sharedUIVfxAssets } from 'qxqy-studio/host/ui-vfx-assets'
import { localFont, serveLocalFont } from 'qxqy-studio/host/local-font'
import { createUpdateChecker } from 'qxqy-studio/host/updates'
import { systemLanguage, localLanguageRequest } from 'qxqy-studio/host/system-language'
import manifest from './package.json' with { type: 'json' }

const moduleDir = fileURLToPath(new URL('.', import.meta.url))
const publicDir = resolve(moduleDir, 'public')
const staticFiles = new Map([
  ['/', 'editor.html'],
  ['/index.html', 'editor.html'],
  ['/play-renderer.js', 'play-renderer.js'],
  ['/editor', 'editor.html'],
  ['/editor/', 'editor.html'],
  ['/editor.js', 'editor.js'],
  ['/editor.css', 'editor.css'],
  ['/editor/play', 'play.html'],
  ['/editor/play.js', 'play.js'],
  ['/editor/play.css', 'play.css'],
  ['/editor/play-renderer.js', 'play-renderer.js'],
])

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
}

function parseArgs(argv = process.argv.slice(2)) {
  const valueAfter = (name, fallback = '') => {
    const index = argv.indexOf(name)
    return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
  }
  return {
    workspace: valueAfter('--workspace', process.env.QXQY_WORKSPACE || process.cwd()),
    initialPath: valueAfter('--file'),
    host: valueAfter('--host', '127.0.0.1'),
    port: Number(valueAfter('--port', '4173')),
    open: argv.includes('--open'),
  }
}

function headers(contentType, frameAncestors = "'none'") {
  return {
    'cache-control': 'no-store',
    'content-type': contentType,
    'content-security-policy': `default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; frame-ancestors ${frameAncestors}`,
    'x-content-type-options': 'nosniff',
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, headers('application/json; charset=utf-8'))
  response.end(JSON.stringify(value))
}

function sendPng(response, image) {
  response.writeHead(200, {
    ...headers('image/png'),
    'content-length': image.data.length,
    'x-qxqy-width': String(image.width || 0),
    'x-qxqy-height': String(image.height || 0),
  })
  response.end(image.data)
}

async function readBody(request, limit = 1024 * 1024) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > limit) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function openBrowser(url) {
  const command = process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
  spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref()
}

export async function createWebServer(options = {}) {
  options = { ...options, imageAssets: options.imageAssets || sharedImageAssets(), audioAssets: options.audioAssets || sharedAudioAssets(), uiVfxAssets: options.uiVfxAssets || sharedUIVfxAssets() }
  const host = options.host || '127.0.0.1'
  const password = options.password ?? process.env.QXQY_WEB_PASSWORD ?? ''
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host)
  if (localFont() && !loopback) throw new Error('QXQY_FONT_PATH requires a loopback-only Web host')
  if (!loopback && !password) throw new Error('QXQY_WEB_PASSWORD is required when listening outside loopback')
  const digest = value => createHash('sha256').update(value).digest()
  const passwordDigest = digest(password)
  const session = new WebSession(options)
  await session.initialize()
  const editors = new EditorSessions(session.workspace, options)
  const publishedVideos = new Map()
  const MAX_PUBLISHED_VIDEOS = 5
  function touchPublished(videoId) {
    const existing = publishedVideos.get(videoId)
    if (!existing) return null
    publishedVideos.delete(videoId)
    publishedVideos.set(videoId, existing)
    return existing
  }
  function publishVideo(body) {
    const existing = touchPublished(body.videoId)
    if (existing) return existing.importReview(session.workspace, body)
    const entry = new PlayVideos()
    const status = entry.importReview(session.workspace, body)
    publishedVideos.set(body.videoId, entry)
    while (publishedVideos.size > MAX_PUBLISHED_VIDEOS) {
      const [oldestId, oldest] = publishedVideos.entries().next().value
      publishedVideos.delete(oldestId)
      oldest.dispose()
    }
    return status
  }
  function findMediaSource(videoId) {
    const direct = touchPublished(videoId)?.mediaSource(videoId)
    if (direct) return direct
    for (const pv of publishedVideos.values()) {
      const hit = pv.mediaSource(videoId)
      if (hit) return hit
    }
    const previewHit = session.controller.videos.mediaSource(videoId)
    if (previewHit) return previewHit
    for (const row of editors.sessions.values()) {
      const videos = row.videos || row.controller?.videos
      const hit = videos?.mediaSource(videoId)
      if (hit) {
        row.touched = Date.now()
        return hit
      }
    }
    return null
  }
  function resolveReadyJob(videoId) {
    const direct = touchPublished(videoId)?.findReadyJob(videoId)
    if (direct) return direct
    for (const pv of publishedVideos.values()) {
      const hit = pv.findReadyJob(videoId)
      if (hit) return hit
    }
    const previewHit = session.controller.videos.findReadyJob(videoId)
    if (previewHit) return previewHit
    for (const row of editors.sessions.values()) {
      const videos = row.videos || row.controller?.videos
      const hit = videos?.findReadyJob(videoId)
      if (hit) {
        row.touched = Date.now()
        return hit
      }
    }
    return null
  }
  function findVideosOwner(videoId, allowArchived = false) {
    const published = touchPublished(videoId)
    if (published && (published.job?.videoId === videoId || (allowArchived && published.findReadyJob(videoId)))) return published
    if (allowArchived) {
      for (const pv of publishedVideos.values()) {
        if (pv.findReadyJob(videoId)) return pv
      }
    }
    if (session.controller.videos.job?.videoId === videoId || (allowArchived && session.controller.videos.findReadyJob(videoId))) {
      return session.controller.videos
    }
    for (const row of editors.sessions.values()) {
      const videos = row.videos || row.controller?.videos
      if (videos?.job?.videoId === videoId || (allowArchived && videos?.findReadyJob(videoId))) {
        row.touched = Date.now()
        return videos
      }
    }
    return null
  }
  const checkUpdates = options.checkUpdates || createUpdateChecker({ packageName: manifest.name, currentVersion: manifest.version })
  const readLanguage = options.systemLanguage || systemLanguage
  const eventStreams = new Set()
  const unsubscribe = session.subscribe((event) => {
    const message = `event: state\ndata: ${JSON.stringify(event)}\n\n`
    for (const response of eventStreams) response.write(message)
  })

  const server = createServer(async (request, response) => {
    const requestUrl = new URL(request.url || '/', 'http://localhost')
    const abort = new AbortController()
    request.once('aborted', () => abort.abort())
    try {
      if (request.method === 'GET' && requestUrl.pathname === '/health') {
        sendJson(response, 200, { status: 'ok' })
        return
      }
      if (password) {
        const authorization = String(request.headers.authorization || '')
        const value = authorization.startsWith('Basic ') ? Buffer.from(authorization.slice(6), 'base64').toString('utf8') : ''
        const valid = value.startsWith('simulator:') && timingSafeEqual(digest(value.slice(10)), passwordDigest)
        if (!valid) {
          response.setHeader('www-authenticate', 'Basic realm="QXQY Simulator", charset="UTF-8"')
          sendJson(response, 401, { ok: false, error: 'Authentication required' })
          return
        }
      }
      if (!password && loopback) {
        const hostname = new URL(`http://${request.headers.host}`).hostname
        if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
          sendJson(response, 403, { ok: false, error: 'Local Host required' })
          return
        }
      }
      const videoMediaMatch = requestUrl.pathname.match(/^\/editor\/api\/video\/([^/]+)\.webm$/)
      if (videoMediaMatch) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          serveByteRange(request, response, { size: 0 })
          return
        }
        const source = findMediaSource(decodeURIComponent(videoMediaMatch[1]))
        if (!source) {
          sendJson(response, 404, { ok: false, error: 'Video not found' })
          return
        }
        serveByteRange(request, response, {
          ...source,
          filename: requestUrl.searchParams.get('download') === '1' ? source.filename : undefined,
        })
        return
      }
      if (request.method === 'POST') {
        if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) {
          sendJson(response, 415, { ok: false, error: 'application/json required' })
          return
        }
        if (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host) {
          sendJson(response, 403, { ok: false, error: 'Cross-origin requests are not allowed' })
          return
        }
      }
      if (await serveImageAsset(request, response, options.imageAssets)) return
      if (await serveAudioAsset(request, response, options.audioAssets)) return
      if (await serveUIVfxAsset(request, response, options.uiVfxAssets)) return
      if (await serveLocalFont(request, response, { settingsEnabled: loopback })) return
      if (request.method === 'GET' && staticFiles.has(requestUrl.pathname)) {
        const filename = staticFiles.get(requestUrl.pathname)
        const data = readFileSync(resolve(publicDir, filename))
        // Only the play page can be embedded, and only by our same-origin editor.
        response.writeHead(200, headers(mimeTypes[extname(filename)] || 'application/octet-stream', requestUrl.pathname === '/editor/play' ? "'self'" : "'none'"))
        response.end(data)
        return
      }
      if (request.method === 'GET' && requestUrl.pathname === '/api/state') {
        if (requestUrl.searchParams.get('refresh') === '1') session.archives(true)
        sendJson(response, 200, { ok: true, value: await session.currentState(abort.signal) })
        return
      }
      if (request.method === 'GET' && requestUrl.pathname === '/api/preview') {
        sendJson(response, 200, { ok: true, value: session.previewStatus() })
        return
      }
      if (request.method === 'GET' && requestUrl.pathname === '/api/editor.png') {
        sendPng(response, await session.editorScreenshot(abort.signal))
        return
      }
      if (request.method === 'GET' && requestUrl.pathname === '/api/events') {
        response.writeHead(200, {
          ...headers('text/event-stream; charset=utf-8'),
          connection: 'keep-alive',
        })
        response.write(`event: state\ndata: ${JSON.stringify({ type: 'connected', generation: session.openGeneration })}\n\n`)
        eventStreams.add(response)
        request.once('close', () => eventStreams.delete(response))
        return
      }
      if (request.method === 'POST' && ['/api/open', '/editor/api/review', '/editor/api/video'].includes(requestUrl.pathname)) {
        const review = requestUrl.pathname === '/editor/api/review'
        const video = requestUrl.pathname === '/editor/api/video'
        const body = await readBody(request, video ? 48 * 1024 * 1024 : review ? 32 * 1024 * 1024 : undefined)
        if (body.expectedWorkspace !== undefined) {
          const expected = resolveWorkspaceRoot(body.expectedWorkspace)
          const same = process.platform === 'win32'
            ? expected.toLowerCase() === session.workspace.toLowerCase()
            : expected === session.workspace
          if (!same) throw new Error(`Web workspace mismatch: ${session.workspace}`)
        }
        if (video) {
          if (body.op === 'publish' && body.expectedWorkspace) {
            sendJson(response, 200, { ok: true, value: publishVideo(body) })
            return
          }
          if (!body.videoId || !['get', 'frame', 'status', 'chunk', 'annotate', 'diff'].includes(body.op)) throw new Error('Invalid video review request')
          const videos = findVideosOwner(body.videoId, body.op === 'diff')
          if (!videos) throw new Error('Unknown or expired videoId')
          let value = await videos.request(null, body, abort.signal, resolveReadyJob)
          if (Buffer.isBuffer(value?.data)) value = { ...value, data: value.data.toString('base64') }
          sendJson(response, 200, { ok: true, value })
          return
        }
        let value = review ? editors.reviews.request(body) : await session.open(body.path, body.expectedWorkspace === undefined ? 'manual' : 'mcp-preview')
        if (Buffer.isBuffer(value?.data)) value = { ...value, data: value.data.toString('base64') }
        sendJson(response, 200, { ok: true, value })
        return
      }
      if (request.method === 'POST' && requestUrl.pathname.startsWith('/api/preview/')) {
        const action = requestUrl.pathname.slice('/api/preview/'.length)
        const body = await readBody(request)
        sendJson(response, 200, { ok: true, value: await session.previewAction(action, body) })
        return
      }
      if (request.method === 'POST' && requestUrl.pathname.startsWith('/editor/api/')) {
        const action = requestUrl.pathname.slice('/editor/api/'.length)
        const body = await readBody(request, action === 'play' ? 48 * 1024 * 1024 : 8 * 1024 * 1024)
        const value = action === 'locale' ? (localLanguageRequest(request) ? await readLanguage() : { language: '', source: 'browser' })
          : action === 'updates' ? await checkUpdates() : await editors.call(action, body, abort.signal)
        sendJson(response, 200, { ok: true, value })
        return
      }
      if (request.method === 'POST' && requestUrl.pathname === '/api/view') {
        sendJson(response, 200, { ok: true, value: await session.setView(await readBody(request)) })
        return
      }
      if (request.method === 'POST' && requestUrl.pathname === '/api/play') {
        // Match editor play: long recordings and annotated frame PNGs need media body headroom.
        const body = await readBody(request, 48 * 1024 * 1024)
        sendJson(response, 200, { ok: true, value: await session.play(body.action, body.args || {}, abort.signal, body.generation) })
        return
      }
      sendJson(response, 404, { ok: false, error: 'not found' })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: error?.message || String(error) })
    }
  })

  const port = Number.isFinite(Number(options.port)) ? Number(options.port) : 4173
  try {
    await new Promise((resolveListen, reject) => {
      server.once('error', reject)
      server.listen(port, host, resolveListen)
    })
  } catch (error) {
    unsubscribe()
    await session.dispose()
    await editors.dispose()
    throw error
  }
  const address = server.address()
  const actualPort = typeof address === 'object' && address ? address.port : port
  const url = `http://${host.includes(':') ? `[${host}]` : host}:${actualPort}`

  return {
    url,
    session,
    server,
    async close() {
      unsubscribe()
      for (const response of eventStreams) response.end()
      eventStreams.clear()
      for (const pv of publishedVideos.values()) pv.dispose()
      publishedVideos.clear()
      await session.dispose()
      await editors.dispose()
      await new Promise((resolveClose) => server.close(resolveClose))
    },
  }
}

async function main() {
  const options = parseArgs()
  const app = await createWebServer(options)
  process.stdout.write(`QXQY Simulator Web: ${app.url}\n`)
  if (options.open) openBrowser(app.url)
  const shutdown = () => { void app.close().finally(() => process.exit(0)) }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

// npm installs the bin as a symlink, so argv[1] keeps the link path while the ESM
// loader resolves import.meta.url to the real path. Both sides must go through
// realpath, otherwise the guard never holds and the process exits silently with 0.
function isDirectRun() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectRun()) {
  main().catch((error) => {
    process.stderr.write(`${error?.stack || error}\n`)
    process.exitCode = 1
  })
}
