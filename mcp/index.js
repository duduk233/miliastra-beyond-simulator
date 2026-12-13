#!/usr/bin/env node

import { SimulatorController } from './lib/controller.js'
import { agentPlayArgs } from 'qxqy-studio/play/audio-policy'
import { CANVAS_PRESETS, CORE_KINDS } from '../studio/constants.js'
import { KEY_HINT_DEVICES } from '../studio/key-hints.js'
import { logicChangesSchema } from '../studio/logic-patch.js'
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

const objectSchema = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const handleProperty = {
  handle: {
    type: 'string',
    description: 'qxqy_project_open 返回的工程句柄；项目级读写和试玩工具需要它。',
  },
}

const assetTypes = ['server-control-template', 'client-control-template']
const patchSchema = {
  type: 'object',
  description: '每次提交一个操作，例如 {"op":"add","parentId":"n1","kind":"button","name":"开始","expectedRevision":1}。使用返回快照的 version 继续编辑，冲突时重新 get。',
  required: ['op', 'expectedRevision'],
  additionalProperties: true,
  properties: {
    op: { type: 'string', enum: [
      'selectAsset', 'select', 'pick', 'add', 'addTemplate', 'set', 'setRects', 'reparent', 'moveSibling', 'remove',
      'addScript', 'updateScript', 'removeScript', 'setScriptSync', 'setCanvas', 'setKeyHintDevice',
      'patchServerLogic', 'setServerLogic', 'setControlGuid', 'acknowledgeControlGuidChanges',
      'previewControlGuidSync', 'syncControlGuidReferences', 'renameSave', 'newAsset', 'replace',
    ] },
    expectedRevision: { type: 'integer', description: '当前资产的快照 version。切换资产后重新取值。' },
    assetType: { type: 'string', enum: assetTypes, description: 'selectAsset 切换资产。newAsset 会重置指定资产。' },
    id: { type: 'string', description: '控件用 tree[].id，updateScript/removeScript 用 scripts[].id。' },
    parentId: { type: 'string', description: 'add 或 reparent 的父控件 id。服务端根只接受 container。' },
    kind: { type: 'string', enum: CORE_KINDS.filter(kind => kind !== 'server-container'), description: 'add 新建子控件，addTemplate 在 client-control-template 新建独立模板。两者都返回新控件 selectedId。' },
    name: { type: 'string', description: '新控件、模板或 renameSave 的名称。' },
    key: { type: 'string', description: 'set 的字段名。用 select 选中控件后查看 inspector.fields[].key 和 options。预设按钮默认、悬停、按下、不可用依次为 defaultChildId、hoverChildId、pressedChildId、unavailableChildId。' },
    value: { description: 'set 的字段值。按钮每态填一个直接子控件 id，可共用，传 null 解绑。图文组合可绑定包含 textbox 和 image 的 container。' },
    direction: { type: 'string', enum: ['up', 'down'], description: 'moveSibling 调整同级顺序。' },
    rows: { type: 'array', items: { type: 'object' }, description: 'setRects 使用 [{id,values:{posX,posY,width,height}}]，只传要改的坐标和尺寸。' },
    x: { type: 'number', description: 'pick 的画布 X。' }, y: { type: 'number', description: 'pick 的画布 Y。' },
    canvasId: { type: 'string', enum: Object.keys(CANVAS_PRESETS) },
    device: { type: 'string', enum: KEY_HINT_DEVICES },
    path: { type: 'string', description: 'addScript/updateScript 的工作区相对路径，如 test_button.lua。登记路径不会创建磁盘文件。' },
    source: { type: 'string', description: '存档内联 Lua 源码。非空时优先于 path 文件，无需配置实机同步。' },
    controlId: { type: 'string', description: '挂载用 mountTargets[].id。addScript 可省略以创建模块，updateScript 传空字符串解除挂载。' },
    controlAsset: { type: 'string', enum: assetTypes, description: '挂载时和 controlId 一起传，取同一条 mountTargets[].assetType。' },
    config: { type: 'object', description: 'setScriptSync 的实机同步配置。' },
    changes: { ...logicChangesSchema, description: 'patchServerLogic 增量配置，例如 {"playerCount":3}。未传分区保留，数组整组替换。' },
    logic: { type: 'object', description: 'setServerLogic 整体替换服务端逻辑。' },
    guid: { type: 'integer', description: 'setControlGuid 的目标控件索引。' },
    autoFillClientGuids: { type: 'boolean' },
    changeIds: { type: 'array', items: { type: 'string' } },
    planId: { type: 'string', description: '仅在用户选择全量文本替换后，用 previewControlGuidSync 返回的计划执行 syncControlGuidReferences。' },
    project: { type: 'object', description: 'replace 整体替换当前资产。' },
  },
}

const tools = [
  {
    name: 'qxqy_studio_export',
    description: '导出 GIA/JSON/Lua。list 列出客户端控件与 revision；preview 传 controlIds 预览子树；export 默认 gia-partial，以 controlIds 勾选部分组合。父子同时选自动去重，子控件在副本中提升为独立模板，原存档不变。includeScripts 默认 true（包含挂载脚本和未挂载模块）。支持原有 gia/gia-combined/save 等 format。可选 path 写入工作区新文件，不覆盖已有文件；省略则返回 base64。',
    inputSchema: objectSchema({ ...handleProperty,
      action: { type: 'string', enum: ['list', 'preview', 'export'] },
      args: { type: 'object', properties: {
        format: { type: 'string' }, assetType: { type: 'string' },
        controlIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
        includeScripts: { type: 'boolean' }, expectedRevision: { type: 'integer' },
        canvasId: { type: 'string' }, path: { type: 'string' },
      }, additionalProperties: false },
    }, ['handle', 'action']),
  },
  {
    name: 'qxqy_script_sync',
    description: '实机 Lua 脚本目录同步。即使 discover 返回空列表，仍可用 qxqy_studio_patch 的 addScript/updateScript 在存档内创建、挂载和试玩脚本。configure 需要 config(version:1, workspaceDir, clientImportRoot, clientSubdir) 与 expectedRevision。save 需要 expectedRevision，首次保存另传工作区相对 path。用户授权更新后，先保存完整存档，再 preview 核对来源与目标，最后 apply 传 planId、选定 scriptIds 和 confirmed:true。计划仅在当前 handle 有效，过期需重新预览。返回逐文件结果与备份位置，不代表真机试玩通过。',
    inputSchema: objectSchema({ ...handleProperty, action: { type: 'string', enum: ['discover', 'status', 'configure', 'save', 'preview', 'apply'] }, args: { type: 'object', additionalProperties: true } }, ['handle', 'action']),
  },
  {
    name: 'qxqy_project_open',
    description: '在本 MCP 进程打开工作区存档，或创建一个新的空工程。不会刷新 Web 预览；显示已有存档请调用 qxqy_preview_open。返回后续工具使用的工程句柄；path 必须是工作区内相对路径。',
    inputSchema: objectSchema({
      path: { type: 'string', description: '可选的 qxqy-simulator-save JSON 相对路径；省略则创建空工程。' },
    }),
  },
  {
    name: 'qxqy_project_save',
    description: '把当前工程句柄中的修改保存为工作区内的 qxqy-simulator-save JSON。保存回执只确认写盘；需切换或确认 Web 预览时，随后调用 qxqy_preview_open。path 必须是工作区内相对路径。',
    inputSchema: objectSchema({
      ...handleProperty,
      path: { type: 'string', description: '可选输出路径；省略时沿用最近成功打开或保存的路径，新工程默认 qxqy-simulator.save.json。' },
    }, ['handle']),
  },
  {
    name: 'qxqy_studio_get',
    description: '读取指定工程的无损 Authoring JSON 快照、当前 revision、脚本挂载、画布、服务端逻辑与 controlGuidChanges。若有索引变更记录，必须按控件身份同步存档 Lua source 和相关源文件中的索引引用，核对后再确认清除。写操作前应先获取最新 revision。',
    inputSchema: objectSchema(handleProperty, ['handle']),
  },
  {
    name: 'qxqy_studio_patch',
    description: '编辑工程。add(parentId,kind,name) 新建控件，selectAsset 切换到 client-control-template 后可用 addTemplate 新建模板。set(id,key,value) 修改属性或绑定预设按钮四态，可共用直接子控件。addScript/updateScript(path,source,controlId,controlAsset) 创建或挂载 Lua，无需 script_sync。op 必须包含 expectedRevision。服务端逻辑用 patchServerLogic 增量修改结构体、变量、存档、信号、实体规则和人数，mirrorCenter 可预置玩家凭证、镜像存档和通知。setServerLogic 则整体替换。控件索引用 setControlGuid（id、guid），支持服务端客户端控件容器、客户端控件及模板。修改后必须语义核对并更新 Lua 引用，完成后用 acknowledgeControlGuidChanges（changeIds）确认记录，禁止只改索引或盲目替换全部同值数字。',
    inputSchema: objectSchema({ ...handleProperty, op: patchSchema }, ['handle', 'op']),
  },
  {
    name: 'qxqy_studio_play',
    description: '控制指定工程的 Lua 试玩 Worker。MCP 默认 manual 时钟，仅显式 step/用例回放推进时间；等待、get 和截图不会自动推进。start 可传 clockMode="realtime" 自动运行。start 后才能输入和 step；stop 回收 Worker。工具启动的试玩默认关闭浏览器音效，显式 muteAudio:false 可打开。',
    inputSchema: objectSchema({
      ...handleProperty,
      action: {
        type: 'string',
        enum: ['start', 'device', 'fps', 'view', 'get', 'step', 'pointer', 'key', 'click', 'pause', 'resume', 'stop', 'serverGet', 'serverSet', 'serverSend', 'history', 'saveCase', 'runCase'],
      },
      args: { type: 'object', description: '动作参数。pointer 使用 type/x/y；step 使用 dt（秒），省略时推进当前帧率的一帧；start/device 可传 fps:30|60（start 默认30，device省略则保留），fps 动作用 fps:30|60 原地切换；start/device 使用 canvasId 和可选 clockMode="manual"|"realtime"；device 省略模式时保留当前模式，start 省略时恢复 manual；pause/resume 不改变时钟模式；start/device 默认 muteAudio:true，传 false 才让浏览器出声；start 可用 playerCount(1-16)，view 用 playerIndex 切换视角；serverSet 使用 entityType/name/value。', additionalProperties: true },
    }, ['handle', 'action']),
  },
  {
    name: 'qxqy_studio_ui_screenshot',
    description: '获取当前编辑器舞台 PNG，用于检查静态 UI 布局和控件图元；不会启动或步进试玩。',
    inputSchema: objectSchema(handleProperty, ['handle']),
  },
  {
    name: 'qxqy_studio_play_screenshot',
    description: '获取当前试玩 Runtime 画面的 PNG；必须先 start，截图不调用 step。默认 manual 模式保持当前帧；显式 realtime 模式在调用之间仍自动运行。回执含 frame/time/clockMode/fps。',
    inputSchema: objectSchema(handleProperty, ['handle']),
  },
  {
    name: 'qxqy_studio_load',
    description: '列出工作区内的 qxqy-simulator-save JSON，或把指定相对路径载入本 MCP 进程的已有工程句柄。不会刷新 Web 预览；显示已有存档请调用 qxqy_preview_open，无需再次保存。',
    inputSchema: objectSchema({
      ...handleProperty,
      path: { type: 'string', description: '省略时列出存档；传入工作区内相对路径时载入该存档。' },
    }),
  },
  {
    name: 'qxqy_preview_status',
    description: '查询独立 Web 预览服务的版本、工作区、当前存档和加载错误。连接到 --web-url / QXQY_WEB_URL（默认 http://127.0.0.1:4173），必须与 MCP 使用同一工作区。无需工程句柄。',
    inputSchema: objectSchema({}),
  },
  {
    name: 'qxqy_preview_open',
    description: '让独立 Web 预览打开或重新加载已保存的存档，返回 Web 确认的路径、名称和 revision；不会保存 MCP 内未落盘的修改。path 为工作区内相对路径，不受自动列表筛选限制。需要已启动同一工作区的 Web 服务，无需工程句柄。',
    inputSchema: objectSchema({ path: { type: 'string', description: '已保存的 qxqy-simulator-save JSON 工作区相对路径。' } }, ['path']),
  },
]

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

  const controller = controllerFor(args.handle)
  return controller.exclusive(async () => {
    if (name === 'qxqy_project_save') return {
      ...controller.saveArchive(args.path),
      preview: { status: 'not-requested', message: 'Saved to disk. Call qxqy_preview_open with the returned path to switch or confirm the Web preview.' },
    }
    if (name === 'qxqy_studio_get') return controller.get()
    if (name === 'qxqy_studio_export') return controller.exportAction(args.action, args.args || {})
    if (name === 'qxqy_script_sync') return controller.scriptSyncAction(args.action, args.args || {})
    if (name === 'qxqy_studio_patch') return controller.patch(args.op)
    if (name === 'qxqy_studio_play') return controller.play(args.action, agentPlayArgs(args.action, args.args || {}), signal)
    if (name === 'qxqy_studio_ui_screenshot') return controller.uiScreenshot(signal)
    if (name === 'qxqy_studio_play_screenshot') return controller.playScreenshot(signal)
    if (name === 'qxqy_studio_load') {
      return args.path ? controller.loadArchive(args.path) : controller.listArchives()
    }
    throw new Error(`unknown tool: ${name}`)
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
