import { CANVAS_PRESETS, CORE_KINDS } from './constants.js'
import { KEY_HINT_DEVICES } from './key-hints.js'
import { logicChangesSchema } from './logic-patch.js'

const objectSchema = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const revision = { type: 'integer', description: '最近一次读取或修改返回的 version，冲突时重新读取。' }
const path = { type: 'string', description: '工作区相对路径，如 game.save.json。' }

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

// Browser-safe definitions. Only stdio addresses projects by handle. WebMCP and
// DSH act on an existing session, so opening another project replaces its data.
export function agentTools(host) {
  const mcp = host === 'mcp'
  const web = host === 'web'
  const project = (properties = {}, required = []) => mcp
    ? objectSchema({ handle: { type: 'string', description: 'qxqy_project_open 返回的工程句柄。' }, ...properties }, ['handle', ...required])
    : objectSchema(properties, required)
  const tools = [
    {
      name: 'qxqy_studio_import',
      description: '导入 base64 编码的 GIA、JSON 或 Lua。archive 仅接受完整存档。成功后返回 snapshot 并解除原存档路径关联，再保存时需指定新路径。',
      inputSchema: project({ expectedRevision: revision, format: { type: 'string', enum: ['gia', 'json', 'archive', 'lua'] },
        data: { type: 'string', description: '文件原始字节的 base64，不带 data URL 前缀。' }, filename: { type: 'string' } }, ['expectedRevision', 'format', 'data']),
    },
    {
      name: 'qxqy_server_logic_get',
      description: '读取已提交的服务端逻辑、version、存档路径和草稿状态。修改前先读取。',
      inputSchema: project(),
    },
    {
      name: 'qxqy_server_logic_patch',
      description: '增量修改服务端配置，不写盘。changes.mirrorCenter 可配置镜像池、玩家凭证和通知。仅更新提供的分区，数组整组替换。',
      inputSchema: project({ expectedRevision: revision, changes: { ...logicChangesSchema, description: '可传 playerCount、variables、signalSchemas、rules、mirrorCenter 等分区。' } }, ['expectedRevision', 'changes']),
    },
    {
      name: 'qxqy_server_logic_test',
      description: '用默认进度和工程人数独立试玩到开局，返回变量、信号、日志和镜像中心回调 server.centerResults。不读写玩家进度，不影响当前试玩。',
      inputSchema: project({ expectedRevision: revision }, ['expectedRevision']),
    },
    {
      name: 'qxqy_studio_export',
      description: '导出 GIA/JSON/Lua。list 取 rows 和 revision，再 preview 或 export。默认 gia-partial 用 controlIds 选客户端子树，includeScripts 默认 true。gia-changes 用 changeIds 选改动项。gia-combined 导出整合包，gia-server 按 entityType 导出服务端实体节点图，save 导出含 serverLogic 的完整 JSON。path 写工作区新文件，省略则返回 base64。',
      inputSchema: project({
        action: { type: 'string', enum: ['list', 'preview', 'export'] },
        args: { type: 'object', description: 'format、assetType、controlIds 或 changeIds、includeScripts、expectedRevision（list 返回的 revision）、canvasId、path。', properties: {
          format: { type: 'string' }, assetType: { type: 'string' },
          entityType: { type: 'string' }, graphId: { type: 'integer' }, levelGuid: { type: 'integer' },
          entityBindings: { type: 'object', description: '将模拟 Entity 数字映射为 Level、PlayerSelf 或指定玩家。' },
          notificationBindings: { type: 'object', description: '将模拟通知模板 ID 映射为目标工程的玩家通知配置 ID。' },
          referenceGias: { type: 'array', items: { type: 'string' }, description: '目标工程参考实体图 base64，提供信号节点、镜像模板或通知基础结构体及配套附件。镜像和通知绑定、查询、拼装和拆分自动生成。' },
          controlIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
          changeIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
          includeScripts: { type: 'boolean' }, expectedRevision: { oneOf: [{ type: 'integer' }, { type: 'string' }] },
          canvasId: { type: 'string' }, path: { type: 'string' },
        }, additionalProperties: false },
      }, ['action']),
    },
    {
      name: 'qxqy_script_sync',
      description: '实机 Lua 目录同步。无需配置即可用 addScript/updateScript 试玩。configure 传 config(version:1, workspaceDir, clientImportRoot, clientSubdir) 与 expectedRevision。save 传 expectedRevision，首次保存另传 path。用户授权后先保存完整存档，再 preview 核对来源与目标，最后 apply 传 planId、选定 scriptIds 和 confirmed:true。计划只在当前会话和工程有效。',
      inputSchema: project({ action: { type: 'string', enum: ['discover', 'status', 'configure', 'save', 'preview', 'apply'] }, args: { type: 'object', additionalProperties: true } }, ['action']),
    },
    {
      name: 'qxqy_project_open',
      description: mcp ? '在本 MCP 进程打开工作区存档，省略 path 新建空工程。返回后续工具使用的 handle。不会刷新 Web 预览。'
        : '在当前会话打开工作区存档，省略 path 新建空工程。会替换当前工程，先保存修改。返回 snapshot。',
      inputSchema: mcp ? objectSchema({ path }) : objectSchema({ path, expectedRevision: revision }, ['expectedRevision']),
    },
    {
      name: 'qxqy_project_save',
      description: '将当前完整工程保存为工作区 JSON。省略 path 写回原文件。' + (mcp ? '旧调用省略 expectedRevision 时新工程默认 qxqy-simulator.save.json。切换预览用 qxqy_preview_open。' : '新工程必须指定 path。'),
      inputSchema: project({ path, expectedRevision: revision }, mcp ? [] : ['expectedRevision']),
    },
    {
      name: 'qxqy_studio_get',
      description: '读取指定工程的无损 Authoring JSON 快照、当前 revision、脚本挂载、画布、服务端逻辑与 controlGuidChanges。若有索引变更记录，必须按控件身份同步存档 Lua source 和相关源文件中的索引引用，核对后再确认清除。写操作前应先获取最新 revision。',
      inputSchema: project(),
    },
    {
      name: 'qxqy_studio_patch',
      description: '编辑工程。add(parentId,kind,name) 新建控件，selectAsset 切换到 client-control-template 后可用 addTemplate 新建模板。set(id,key,value) 修改属性或绑定预设按钮四态，可共用直接子控件。addScript/updateScript(path,source,controlId,controlAsset) 创建或挂载 Lua，无需 script_sync。op 必须包含 expectedRevision。服务端逻辑用 patchServerLogic 增量修改结构体、变量、存档、信号、实体规则和人数，mirrorCenter 可预置玩家凭证、镜像存档和通知。setServerLogic 则整体替换。控件索引用 setControlGuid（id、guid），支持服务端客户端控件容器、客户端控件及模板。修改后必须语义核对并更新 Lua 引用，完成后用 acknowledgeControlGuidChanges（changeIds）确认记录，禁止只改索引或盲目替换全部同值数字。',
      inputSchema: project({ op: patchSchema }, ['op']),
    },
    {
      name: 'qxqy_studio_play',
      description: `控制当前工程的 Lua 试玩。start 默认 ${mcp ? 'manual' : 'realtime'} 时钟。manual 仅 step 或回放推进时间。start 后才能输入，stop 回收 Worker。serverSend 向客户端发信号。修改配置后重新 start。`,
      inputSchema: project({
        action: {
          type: 'string',
          enum: ['start', 'device', 'fps', 'view', 'get', 'step', 'pointer', 'key', 'click', 'pause', 'resume', 'stop', 'serverGet', 'serverSet', 'serverSend', 'history', 'saveCase', 'runCase'],
        },
        args: { type: 'object', description: 'pointer 用 type/x/y。step 用 dt（秒），省略推进一帧。start/device 可传 canvasId、clockMode（manual 或 realtime）、muteAudio（默认 true）。start/device/fps 可传 fps（30 或 60）。start 可传 playerCount（1–16）。get/start 可传 inspect:true。view 用 playerIndex。serverSet 用 entityType/name/value，serverSend 用 name/params/target，runCase 用 case。', additionalProperties: true },
      }, ['action']),
    },
    {
      name: 'qxqy_studio_ui_screenshot',
      description: '获取当前编辑器舞台 PNG，用于检查静态 UI 布局和控件图元；不会启动或步进试玩。',
      inputSchema: project(),
    },
    {
      name: 'qxqy_studio_play_screenshot',
      description: '获取当前试玩画面的 PNG。必须先 start，截图不调用 step。manual 模式保持当前帧，realtime 模式在调用之间仍自动运行。回执含 frame/time/clockMode/fps；inspect:true 时同一帧额外返回运行控件树。',
      inputSchema: project({
        inspect: { type: 'boolean', description: '同时返回运行控件树与用于 qxqy_studio_play_annotate 的 captureId；默认 false，避免大工程回执过大。' },
      }),
    },
    {
      name: 'qxqy_studio_play_annotate',
      description: '用 inspect:true 试玩截图的 captureId 创建原生可编辑批注。show 后向用户展示 url，提醒用户点击「更新批注」，再把弹窗中的回复发回原对话。get 按 reviewId 读取，submitted:true 表示用户已更新过批注。不会修改工程。',
      inputSchema: project({
        action: { type: 'string', enum: ['show', 'get'] }, captureId: { type: 'string' }, reviewId: { type: 'string' },
        annotations: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '1–100 条 {type:point|box|arrow, targetId:运行树数字 id, text}。可改用 at:{x,y} 或 rect:{x,y,w,h}。箭头加 delta:{x,y} 或 to:{x,y}，可选 referenceId。画布左下原点，向右向上为正。' },
      }, ['action']),
    },
    {
      name: 'qxqy_studio_load',
      description: '省略 path 列出工作区存档。传入 path 则加载存档并返回 snapshot。' + (web ? '加载时须带 expectedRevision，先保存当前修改。' : mcp ? '加载时须带 handle。不会刷新 Web 预览。' : ''),
      inputSchema: { ...project({ path, expectedRevision: revision }), required: [] },
    },
  ]
  if (host === 'dsh') return tools
  return [...tools,
    {
      name: 'qxqy_preview_status',
      description: '查询独立 Web 预览 / 的版本、工作区、当前存档和加载错误。' + (mcp ? '连接到 --web-url / QXQY_WEB_URL，必须与 MCP 使用同一工作区。' : ''),
      inputSchema: objectSchema({}),
    },
    {
      name: 'qxqy_preview_open',
      description: '让独立 Web 预览 / 打开或重新加载已保存的存档，返回 Web 确认的路径、名称和 revision。不会保存内存修改或切换编辑器工程。',
      inputSchema: objectSchema({ path: { type: 'string', description: '已保存的 qxqy-simulator-save JSON 工作区相对路径。' } }, ['path']),
    },
  ]
}
