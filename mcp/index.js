#!/usr/bin/env node

import { SimulatorController } from './lib/controller.js'
import { agentTools } from '../studio/agent-tools.js'
import { runProjectTool } from '../studio/host/agent-tools.js'
import { diffControlTrees } from '../studio/host/videos.js'
import { videoFrame } from '../studio/play/video-timeline.js'
import { listWorkspaceArchives, resolveWorkspaceRoot } from './lib/workspace.js'
import { createPreviewClient } from './lib/preview.js'
import manifest from './package.json' with { type: 'json' }

const SERVER_NAME = 'beyond-simulator-mcp'
const SERVER_VERSION = manifest.version
const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]

function negotiateProtocolVersion(requested) {
  return SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
    ? requested
    : SUPPORTED_PROTOCOL_VERSIONS[0]
}

function workspaceFromArgs() {
  const index = process.argv.indexOf('--workspace')
  return index >= 0 && process.argv[index + 1]
    ? process.argv[index + 1]
    : process.env.QXQY_WORKSPACE || process.cwd()
}

const workspaceRoot = resolveWorkspaceRoot(workspaceFromArgs())
const webUrlIndex = process.argv.indexOf('--web-url')
const preview = createPreviewClient({
  workspace: workspaceRoot,
  webUrl: webUrlIndex >= 0 ? process.argv[webUrlIndex + 1] : process.env.QXQY_WEB_URL,
  password: process.env.QXQY_WEB_PASSWORD || '',
})
const projects = new Map()
let nextHandle = 1
const requests = new Map()
const tools = agentTools('mcp')

function jsonText(value) {
  const text = JSON.stringify(value, null, 2)
  return text === undefined ? 'null' : text
}

function toolError(error) {
  return {
    isError: true,
    content: [{ type: 'text', text: jsonText({ error: error?.message || String(error) }) }],
  }
}

function controllerFor(handle) {
  const id = String(handle || '').trim()
  const controller = projects.get(id)
  if (!controller) throw new Error(`unknown project handle: ${id || '(empty)'}`)
  return controller
}

function projectSummary(handle, controller, openedPath = '') {
  const snapshot = controller.get()
  return {
    handle,
    workspace: workspaceRoot,
    path: openedPath ? openedPath.replaceAll('\\', '/') : '',
    name: snapshot.save?.name || '',
    revision: snapshot.version,
    activeAssetType: snapshot.asset?.type || '',
  }
}

async function callTool(name, args = {}, signal) {
  if (name === 'qxqy_preview_status') return preview.status(signal)
  if (name === 'qxqy_preview_open') return preview.open(args.path, signal)
  if (name === 'qxqy_project_open') {
    const handle = `project-${nextHandle++}`
    const controller = new SimulatorController(workspaceRoot, { clockMode: 'manual' })
    try {
      const path = String(args.path || '').trim()
      if (path) controller.loadArchive(path)
      projects.set(handle, controller)
      return projectSummary(handle, controller, path)
    } catch (error) {
      await controller.dispose()
      throw error
    }
  }

  if (name === 'qxqy_studio_load' && !args.handle && !args.path) {
    return listWorkspaceArchives(workspaceRoot)
  }

  if (name === 'qxqy_studio_play' && !String(args.handle || '').trim() &&
      args.action === 'video' && args.args?.videoId &&
      ['get', 'frame', 'status', 'diff'].includes(args.args?.op)) {
    return preview.video(args.args, signal)
  }

  const controller = controllerFor(args.handle)
  return controller.exclusive(async () => {
    if (name === 'qxqy_studio_play' && args.action === 'video' && args.args?.videoId) {
      const { op, videoId } = args.args
      const job = controller.videos.job
      if (op === 'show') {
        if (job?.videoId === videoId) {
          await controller.play('video', { op: 'show', videoId }, signal)
          await preview.status(signal)
          const saved = await controller.play('video', { op: 'save', videoId }, signal)
          const result = await preview.video({ ...saved, op: 'publish', track: job.track }, signal)
          job.published = true
          return result
        }
        const webPreview = await preview.status(signal)
        const webStatus = await preview.video({ op: 'status', videoId }, signal)
        if (webStatus?.status === 'ready' && Number(webStatus.bytes) > 0) {
          return { ...webStatus, url: `${webPreview.url}/editor/play?video=1#${videoId}` }
        }
        if (webStatus?.status === 'ready') {
          throw new Error('Live browser video has no server WebM bytes and is only available in the browser tab that recorded it')
        }
        if (webStatus?.status === 'encoding') {
          throw new Error(`Expected a ready videoId (currently encoding ${webStatus.frames}/${webStatus.total} frames; pass wait:true to status)`)
        }
        throw new Error('Expected a ready videoId')
      }
      if (op === 'diff') {
        const baseJob = controller.videos.findReadyJob(args.args.baseVideoId)
        const targetJob = controller.videos.findReadyJob(videoId)
        if (!baseJob && targetJob) {
          const webBase = await preview.video({ op: 'status', videoId: args.args.baseVideoId }, signal)
          if (webBase?.status !== 'ready') throw new Error('Expected a ready baseVideoId')
          const times = args.args.at != null
            ? [Number(args.args.at)]
            : (webBase.markers?.length ? webBase.markers : [Math.min(webBase.duration, targetJob.track.duration)])
          const frames = []
          const allChanges = []
          for (const requestedAt of times) {
            const baseAt = args.args.at != null ? requestedAt : Math.min(requestedAt, webBase.duration)
            const targetAt = args.args.at != null ? requestedAt : Math.min(requestedAt, targetJob.track.duration)
            const baseFrame = await preview.video({ op: 'frame', videoId: args.args.baseVideoId, at: baseAt }, signal)
            const targetFrame = videoFrame(targetJob.track, targetAt)
            const changes = diffControlTrees(baseFrame.tree, targetFrame.tree)
            const canonicalAt = baseFrame.state.videoTime
            frames.push({ at: canonicalAt, baseTime: baseFrame.state.time, targetTime: targetFrame.state.time, changes: changes.slice(0, 200), truncated: changes.length > 200 })
            for (const item of changes) if (allChanges.length < 500) allChanges.push({ at: canonicalAt, ...item })
          }
          const totalChanges = frames.reduce((sum, f) => sum + f.changes.length, 0)
          return { baseVideoId: args.args.baseVideoId, videoId, changed: totalChanges > 0, totalChanges, frames, changes: allChanges }
        }
        if (!baseJob || !targetJob) return preview.video(args.args, signal)
        if (baseJob.published && args.args.at == null) {
          const webBase = await preview.video({ op: 'status', videoId: baseJob.videoId }, signal).catch(() => null)
          if (webBase?.markers?.length) {
            return controller.play('video', { ...args.args, markers: webBase.markers }, signal)
          }
        }
        return controller.play('video', args.args, signal)
      }
      // Web owns edits after publication. Browser recordings can also be
      // reviewed by their explicit ID without switching the active project.
      if (['frame', 'annotate', 'get', 'status'].includes(op) && (job?.published || job?.videoId !== videoId)) {
        return preview.video(args.args, signal)
      }
    }
    const value = await runProjectTool(controller, name, args, signal, 'mcp', body => preview.review(body, signal))
    if (name === 'qxqy_project_save') return {
      ...value,
      preview: { status: 'not-requested', message: 'Saved to disk. Call qxqy_preview_open with the returned path to switch or confirm the Web preview.' },
    }
    return value
  })
}

function contentFor(value) {
  if (value && Buffer.isBuffer(value.data)) {
    const { data, ...metadata } = value
    return {
      content: [
        { type: 'text', text: jsonText(metadata) },
        { type: 'image', data: data.toString('base64'), mimeType: 'image/png' },
      ],
      structuredContent: metadata,
    }
  }
  const result = { content: [{ type: 'text', text: jsonText(value) }] }
  if (value && typeof value === 'object' && !Array.isArray(value)) result.structuredContent = value
  return result
}

async function handleRequest(request) {
  const method = request?.method
  const params = request?.params || {}
  if (method === 'initialize') {
    return {
      protocolVersion: negotiateProtocolVersion(params.protocolVersion),
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions: 'The Web preview is a separate process. qxqy_project_open and qxqy_studio_load only change this MCP process and do not update the browser. Save handle edits with qxqy_project_save, then call qxqy_preview_open with its returned path to switch or confirm the Web preview. Existing saved files, including externally generated saves, can be previewed directly without rewriting them. qxqy_preview_status checks the Web version, workspace and active file. Start Web with the same --workspace and configure --web-url / QXQY_WEB_URL if it is not at http://127.0.0.1:4173. Saving succeeds independently of Web connectivity.',
    }
  }
  if (method === 'ping') return {}
  if (method === 'tools/list') return { tools }
  if (method === 'tools/call') {
    const name = String(params.name || '')
    if (!tools.some((tool) => tool.name === name)) throw new Error(`unknown tool: ${name || '(empty)'}`)
    return contentFor(await callTool(name, params.arguments || {}, params.signal))
  }
  throw Object.assign(new Error(`method not found: ${method || '(empty)'}`), { code: -32601 })
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function sendError(id, error, code = -32603) {
  send({ jsonrpc: '2.0', id: id ?? null, error: { code, message: error?.message || String(error) } })
}

async function dispatch(request) {
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    sendError(request?.id, new Error('invalid JSON-RPC request'), -32600)
    return
  }
  if (request.method === 'notifications/initialized' || request.method === 'notifications/cancelled') {
    if (request.method === 'notifications/cancelled') {
      const cancelled = requests.get(request.params?.requestId)
      cancelled?.abort()
    }
    return
  }
  if (request.id === undefined || request.id === null) return
  const abort = new AbortController()
  requests.set(request.id, abort)
  try {
    const result = await handleRequest({ ...request, params: { ...(request.params || {}), signal: abort.signal } })
    send({ jsonrpc: '2.0', id: request.id, result })
  } catch (error) {
    if (error?.code === -32601) sendError(request.id, error, -32601)
    else if (request.method === 'tools/call') send({ jsonrpc: '2.0', id: request.id, result: toolError(error) })
    else sendError(request.id, error)
  } finally {
    requests.delete(request.id)
  }
}

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  input += chunk
  let newline
  while ((newline = input.indexOf('\n')) >= 0) {
    const line = input.slice(0, newline).trim()
    input = input.slice(newline + 1)
    if (!line) continue
    try {
      void dispatch(JSON.parse(line))
    } catch {
      sendError(null, new Error('invalid JSON'), -32700)
    }
  }
})

async function dispose() {
  await Promise.all([...projects.values()].map((controller) => controller.dispose()))
  projects.clear()
}

process.once('SIGINT', () => { void dispose().finally(() => process.exit(0)) })
process.once('SIGTERM', () => { void dispose().finally(() => process.exit(0)) })
process.stdin.on('end', () => { void dispose() })
