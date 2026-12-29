import { CANVAS_PRESETS, CORE_KINDS } from './constants.js'
import { batchSteps, controlFilters, CONTROL_BATCH_LIMIT } from './ui/control-contract.js'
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
const screenshotScale = { type: 'number', minimum: 1, maximum: 2,
  description: 'PNG 绘制倍率，1–2，默认 1。画布和批注仍用原尺寸。像素换算：x = imageX / scale，y = height - imageY / scale。' }

const assetTypes = ['server-control-template', 'client-control-template']
export const SNAPSHOT_FIELDS = [
  'version', 'name', 'asset', 'selectedId', 'canvasId', 'keyHintDevice', 'storage', 'migrationWarnings',
  'controlGuidChanges', 'clientGuidAutofill', 'tree', 'inspector', 'boxes', 'canvas', 'mountTargets',
  'serverLogic', 'scripts', 'scriptSync', 'save', 'root', 'meta', 'layoutSchemaVersion', 'editHistory', 'workspace',
]
const fieldList = { type: 'array', minItems: 1, items: { type: 'string', enum: SNAPSHOT_FIELDS } }
const idList = { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } }
const full = { type: 'boolean', description: '显式返回旧版完整快照，含内联源码。单独使用，可能非常大。' }
const snapshotSchema = {
  full,
  fields: { ...fieldList, description: '只取指定顶层字段，如 ["version","tree"]。写入始终返回 version。显式选取不限制大小。' },
  exclude: { ...fieldList, description: '移除不需要的顶层字段。' },
  includeScriptSource: { type: 'boolean', description: '读取内联 Lua 全文，默认关闭。可用 scriptIds 限定脚本。' },
  scriptIds: { ...idList, description: '筛选 scripts 或 save.assets.scripts 的脚本 id。' },
  controlIds: { ...idList, description: '只筛选当前资产 tree 和 boxes 的控件 id，不含后代。' },
}
const batchNames = Object.keys(batchSteps)
const patchSchema = {
  type: 'object',
  description: '每次提交一个操作，例如 {"op":"add","parentId":"n1","kind":"button","name":"开始","expectedRevision":1}。使用返回快照的 version 继续编辑，冲突时重新 get。',
  required: ['op', 'expectedRevision'],
  additionalProperties: true,
  properties: {
    op: { type: 'string', enum: [
      'selectAsset', ...batchNames,
      'addScript', 'updateScript', 'removeScript', 'setScriptSync', 'setCanvas', 'setKeyHintDevice',
      'patchServerLogic', 'setServerLogic', 'setControlGuid', 'acknowledgeControlGuidChanges', 'undo', 'redo',
      'previewControlGuidSync', 'syncControlGuidReferences', 'renameSave', 'newAsset', 'replace',
    ] },
    expectedRevision: { type: 'integer', description: '当前资产的快照 version。切换资产后重新取值。' },
    assetType: { type: 'string', enum: assetTypes, description: 'selectAsset 切换资产。newAsset 会重置指定资产。' },
    id: { type: 'string', description: '控件用 tree[].id，updateScript/removeScript 用 scripts[].id。' },
    parentId: { type: 'string', description: 'add 或 reparent 的父控件 id。服务端根只接受 container。' },
    kind: { type: 'string', enum: CORE_KINDS.filter(kind => kind !== 'server-container'), description: 'add 新建子控件，addTemplate 在 client-control-template 新建独立模板。两者都返回新控件 selectedId。' },
    name: { type: 'string', description: '新控件、模板或 renameSave 的名称。' },
    key: { type: 'string', description: 'set 的字段名。用 qxqy_studio_query 的 id 和 inspect:true 查看 inspector.fields[].key 和 options。预设按钮默认、悬停、按下、不可用依次为 defaultChildId、hoverChildId、pressedChildId、unavailableChildId。' },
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

const stepFields = {
  ...patchSchema.properties,
  as: { type: 'string', description: '为本批新控件起别名，如 label，后续步骤用 $label 引用。' },
}
const batchProperties = { op: { type: 'string', enum: batchNames } }
for (const fields of Object.values(batchSteps)) {
  for (const key of Object.keys(fields)) {
    if (!Object.hasOwn(stepFields, key)) throw new Error(`missing batch field schema: ${key}`)
    batchProperties[key] = stepFields[key]
  }
}

const queryFields = {
  ...Object.fromEntries(Object.entries(controlFilters).map(([key, filter]) => [key, filter.schema])),
  offset: { type: 'integer', description: '从 0 开始，续查传上次的 nextOffset。' },
  limit: { type: 'integer', description: '每页 1–50 条，默认 20。' }, inspect: { type: 'boolean' },
}
export const controlToolProperties = {
  qxqy_studio_query: { assetType: { type: 'string', enum: assetTypes, description: '默认当前资产。' }, ...queryFields },
  qxqy_studio_batch: {
    assetType: { type: 'string', enum: assetTypes, description: '必须与当前资产一致。' }, expectedRevision: revision,
    dryRun: { type: 'boolean', description: '预演后仍用当前 version 提交。' },
    ops: { type: 'array', minItems: 1, maxItems: CONTROL_BATCH_LIMIT, items: objectSchema(batchProperties, ['op']),
      description: `1–${CONTROL_BATCH_LIMIT} 步，支持 ${batchNames.join('、')}。控件目标显式给 id 或 parentId，pick 传画布 x、y。例：[{"op":"add","parentId":"n1","kind":"textbox","as":"label"},{"op":"set","id":"$label","key":"text","value":"开始"}]。` },
    query: { ...objectSchema(queryFields), description: '可选，在本批执行后的资产上查询，预演也可用。参数同 studio_query，省略 assetType，支持别名，如 {"id":"$label","inspect":true}。' },
  },
}

// Browser-safe definitions. Only stdio addresses projects by handle. WebMCP and
// DSH act on an existing session, so opening another project replaces its data.
export function agentTools(host) {
  const mcp = host === 'mcp'
  const web = host === 'web'
  const snapshot = mcp ? snapshotSchema : {}
  const legacySnapshot = mcp ? { full } : {}
  const project = (properties = {}, required = []) => mcp
    ? objectSchema({ handle: { type: 'string', description: 'qxqy_project_open 返回的工程句柄。' }, ...properties }, ['handle', ...required])
    : objectSchema(properties, required)
  const tools = [
    {
      name: 'qxqy_studio_import',
      description: '导入 base64 编码的 GIA、JSON 或 Lua。archive 仅接受完整存档。成功后返回 snapshot 并解除原存档路径关联，再保存时需指定新路径。',
      inputSchema: project({ ...legacySnapshot, expectedRevision: revision, format: { type: 'string', enum: ['gia', 'json', 'archive', 'lua'] },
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
        ...legacySnapshot,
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
      inputSchema: project({ ...legacySnapshot, action: { type: 'string', enum: ['discover', 'status', 'configure', 'save', 'preview', 'apply'] }, args: { type: 'object', additionalProperties: true } }, ['action']),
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
      name: 'qxqy_studio_query',
      ...(mcp ? { annotations: { readOnlyHint: true } } : {}),
      description: '只读查找编辑器控件。可跨资产，按名称、静态文字、种类、ID、索引或祖先组合筛选，按树顺序分页。inspect:true 且唯一命中时返回 inspector 和 box，不改变选择。返回查询资产的 assetType/version 和当前资产的 activeAssetType/activeVersion。',
      inputSchema: project(controlToolProperties.qxqy_studio_query),
    },
    {
      name: 'qxqy_studio_batch',
      description: '在当前资产原子执行一批 UI 编辑，失败整批取消并报告步骤号。先 query 确认当前资产和版本。dryRun:true 只校验并预览新增控件、删除数量和解除挂载的脚本 ID。提交只更新一次版本，changed:true 时可用 patch 的 undo 一步撤销。不会写盘。',
      inputSchema: project(controlToolProperties.qxqy_studio_batch, ['assetType', 'expectedRevision', 'ops']),
    },
    {
      name: 'qxqy_studio_get',
      description: (mcp ? '默认读取工程摘要、控件树、布局和检视信息。超出预算的字段见 omittedFields。只查版本用 fields:["version"]，脚本列表用 fields:["scripts"]。'
        : '读取指定工程的无损 Authoring JSON 快照、当前 revision、脚本挂载、画布、服务端逻辑与 controlGuidChanges。') + '若有索引变更记录，必须按控件身份同步存档 Lua source 和相关源文件中的索引引用，核对后再确认清除。写操作前应先获取最新 revision。',
      inputSchema: project(snapshot),
    },
    {
      name: 'qxqy_studio_patch',
      description: (mcp ? '默认只返回编辑回执，含 version、selectedId，addScript 另有 scriptId。需要检视面板在 op 外传 fields:["inspector"]。' : '') +
        '编辑工程。add(parentId,kind,name) 新建控件，selectAsset 切换到 client-control-template 后可用 addTemplate 新建模板。set(id,key,value) 修改属性或绑定预设按钮四态，可共用直接子控件。addScript/updateScript(path,source,controlId,controlAsset) 创建或挂载 Lua，无需 script_sync。op 必须包含 expectedRevision。服务端逻辑用 patchServerLogic 增量修改结构体、变量、存档、信号、实体规则和人数，mirrorCenter 可预置玩家凭证、镜像存档和通知。setServerLogic 则整体替换。控件索引用 setControlGuid（id、guid），支持服务端客户端控件容器、客户端控件及模板。修改后必须语义核对并更新 Lua 引用，完成后用 acknowledgeControlGuidChanges（changeIds）确认记录，禁止只改索引或盲目替换全部同值数字。',
      inputSchema: project({ op: patchSchema, ...snapshot }, ['op']),
    },
    {
      name: 'qxqy_studio_play',
      description: `控制当前工程的 Lua 试玩、性能分析、录制、回放视频、时间点批注与回归对比。start 默认 ${mcp ? 'manual' : 'realtime'} 时钟；manual 仅 step 或回放推进时间。画布坐标默认左下角原点（x 向右、y 向上）；pointer 传 origin:"top-left" 可翻转 Y。高倍率截图先将两轴像素除以 scale。get 单独传 profile 可统计控件和同屏图片。video 的 stop/export/status 传 wait:true（或 waitMs）可限时等待编码，encoding 时查 frames/total 和 exportStats；frame 支持 compact:true 过滤隐藏节点并省略 scene 以节省 Token、includeImage:true 返回该时间点的合成批注图；op:"diff" 对比 baseVideoId 与 videoId 在指定 at 或批注时间点的控件差异。`,
      inputSchema: {
        ...project({
          action: {
            type: 'string',
            enum: ['start', 'device', 'fps', 'view', 'get', 'step', 'pointer', 'key', 'click', 'pause', 'resume', 'stop', 'serverGet', 'serverSet', 'serverSend', 'history', 'saveCase', 'runCase', 'video'],
          },
          args: {
            type: 'object',
            description: 'pointer 用 type/x/y（可选 origin:"top-left"|"bottom-left"）。key 用 key 或 typeName。step 用 dt（秒），省略推进一帧。start/device 可传 canvasId、clockMode（manual|realtime）、muteAudio（默认 true）。start/device/fps 可传 fps（30|60）。start 可传 playerCount（1–16）。get/start 可传 inspect:true、outlines:true、probe:{x,y}。view 用 playerIndex。serverSet 用 entityType/name/value，serverSend 用 name/params/target，runCase 用 case。video 用 op:start/pause/resume/stop 按试玩时间录制，或 op:export + case + duration(秒，最多300)；stop/export/status 可传 wait:true 或 waitMs 直接等待就绪；ready 后 save 写工作区 WebM，show 打开可批注页面，frame + at(秒) 读控件（可选 compact:true、includeImage:true），annotate + at + revision + annotations(0–100条) 更新时间点，get 读全部批注，diff + baseVideoId + videoId(+可选 at) 对比回归差异，cancel 释放。',
            additionalProperties: true,
            properties: {
              profile: { type: 'object', description: 'action:get 单独传 profile。snapshot 单次统计，start 清空并连续深度采样，read 查询，stop 释放。控件按当前玩家统计，更新墙钟含所有玩家。深度采样有额外开销。writable:false 时只读。', properties: {
                op: { type: 'string', enum: ['snapshot', 'start', 'read', 'stop'] }, frame: { type: 'integer', minimum: 0 },
                group: { type: 'string', enum: ['parent', 'subtree', 'type', 'script', 'resource', 'all'], description: '默认按直接父级。subtree 含自身与全部后代，嵌套子树有重叠。排行保留最近 60 帧。' },
                history: { type: 'integer', minimum: 0, maximum: 300 }, summary: { type: 'boolean', description: 'false 省略统计和趋势。' },
                budgetMs: { type: 'number', exclusiveMinimum: 0, description: '慢更新阈值，默认 1000/60 毫秒。' },
              } },
              op: { type: 'string', enum: ['start', 'pause', 'resume', 'stop', 'export', 'status', 'save', 'show', 'frame', 'annotate', 'get', 'diff', 'cancel'], description: 'action:"video" 的子操作。' },
              videoId: { type: 'string', description: 'stop 或 export 返回的视频 ID。' },
              baseVideoId: { type: 'string', description: 'video op:"diff" 的基准视频 ID。' },
              at: { type: 'number', description: '视频时间点（秒），用于 frame、annotate 或 diff。' },
              wait: { type: 'boolean', description: 'video stop/export/status 设为 true 时阻塞等待编码完成（默认最多 20s）。' },
              waitMs: { type: 'integer', description: 'video stop/export/status 等待编码毫秒上限（50–30000）。' },
              compact: { type: 'boolean', description: 'video frame 设为 true 时省略 scene 并过滤隐藏控件。查 state.cursor、state.update 和 state.controlsAvailable；缺记录时 diff 跳过该帧并计入 skippedFrames。' },
              includeImage: { type: 'boolean', description: 'video frame 设为 true 且该时间点有合成批注图时返回 PNG 图像。' },
              origin: { type: 'string', enum: ['bottom-left', 'top-left'], description: 'pointer 坐标原点；默认 bottom-left。传 top-left 只翻转位置 Y，高倍率截图先把 x、y 都除以 scale。' },
              type: { type: 'string', enum: ['down', 'move', 'up', 'click', 'wheel', 'cancel', 'recenter'], description: 'pointer 事件类型；recenter 仅供回放实测的系统回中位置，锁定或等待回中时生效，不派发 Move。' },
              primaryAction: { type: 'boolean', description: 'pointer 的 down、up 或 click 先在同一采样点派发鼠标左键普通攻击动作。默认关闭；开启时避免重复发送对应的 key。' },
              x: { type: 'number', description: '逻辑画布 X 坐标。' },
              y: { type: 'number', description: '逻辑画布 Y 坐标（默认左下原点；origin:"top-left" 时为左上原点）。' },
              deltaX: { type: 'number', description: 'wheel 的横向位移，单位为逻辑画布像素，默认 0。横向视窗在此值为 0 时使用 deltaY。' },
              deltaY: { type: 'number', description: 'wheel 的纵向位移，单位为逻辑画布像素，正值增加滚动偏移，默认 0。origin 不影响位移方向。' },
              key: { type: 'string', description: '按键枚举名（与 typeName 等价）。' },
              typeName: { type: 'string', description: '按键枚举名（与 key 等价）。' },
              name: { type: 'string', description: 'click 控件名、serverGet/serverSet 变量名或 serverSend 信号名。' },
              dt: { type: 'number', description: 'step 推进秒数，省略则推进 1/fps 秒。' },
              canvasId: { type: 'string', enum: Object.keys(CANVAS_PRESETS), description: '画布预设 ID。' },
              keyHintDevice: { type: 'string', enum: KEY_HINT_DEVICES, description: 'start、device 或 runCase 时使用的按键图标设备，不改变输入绑定。' },
              clockMode: { type: 'string', enum: ['manual', 'realtime'], description: '试玩时钟模式。' },
              recordUpdates: { type: 'boolean', description: 'start、device 或 runCase 时记录每次更新的 dt 和事件的更新序号，随 history.case 和 saveCase 返回。开启后 probe.update 给出当前已完成的更新次数。' },
              stopAtUpdate: { type: 'integer', minimum: 0, description: '仅用于 runCase，与 case 同级。执行完第 N 次更新后的输入和断言即暂停，0 为首次更新前。提前暂停时 passed:null，失败时 false，完整通过时 true。用 get 的 inspect:true 查看 cursor 和 update。' },
              muteAudio: { type: 'boolean', description: '是否静音浏览器试玩音频（Agent 默认 true）。' },
              fps: { type: 'integer', enum: [30, 60], description: '试玩或导出视频帧率（30 或 60）。' },
              playerCount: { type: 'integer', minimum: 1, maximum: 16, description: '试玩玩家人数（1–16）。' },
              viewPlayerIndex: { type: 'integer', minimum: 1, maximum: 16, description: 'start、device 或 runCase 的初始观察玩家（1–playerCount）。' },
              playerIndex: { type: 'integer', description: 'view 切换观察的玩家编号（1–playerCount）。' },
              inspect: { type: 'boolean', description: '同时返回运行控件树 tree、当前指针 cursor 及已记录的更新序号 update。' },
              logsOnly: { type: 'boolean', description: '只读客户端、服务端日志和帧信息，不与控件或画面查询组合。' },
              controlIds: { type: 'array', items: { type: 'integer', minimum: 1 }, description: '按运行时数字 id 返回扁平 controls，无需 inspect。' },
              controlNames: { type: 'array', items: { type: 'string' }, description: '按控件名精确匹配，返回同名控件到 controls，含继承可见性。图片可查显式 imageType、Lua 读值 luaImageType、权限 imageTypeAccess 和目录问题 imageIssue。' },
              firstPerName: { type: 'boolean', description: '每个名称只返回树顺序中的第一个匹配项，不影响 controlIds。' },
              outlines: { type: 'boolean', description: '为完整树或指定控件附带变换轮廓。' },
              probe: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, description: '左下角原点的命中检测坐标 {x,y}。返回 target/stack 和独立的 cursor，含常驻光标来源、悬停、捕获、按下点与拖动状态。' },
              entityType: { type: 'string', description: 'serverGet/serverSet 实体类型（如 Level、PlayerSelf、Player1）。' },
              value: { description: 'serverSet 变量值。' },
              params: { type: 'array', items: {}, description: 'serverSend 信号参数列表。' },
              target: { type: 'string', description: 'serverSend 目标（默认 PlayerSelf）。' },
              case: { oneOf: [{ type: 'object' }, { type: 'array' }], description: 'runCase、saveCase 或 video op:"export" 的自动化用例。events 和 asserts 可用 update（已完成的更新次数），同批依次执行事件再检查断言。updateDts 可提供逐次更新秒数，省略时用 dt。hit 用 x/y 和 equals（目标名或 null），可选 cursorEnabled 或 cursor 部分字段，如 {capture:{name:"开始"},dragging:true}，释放后可检查 {capture:null}。' },
              duration: { type: 'number', description: 'video op:"export" 导出时长（秒，0–300）。' },
              audio: { type: 'boolean', description: '录制/导出视频是否混入游戏音频（默认 true）。' },
              clicks: { type: 'boolean', description: '导出视频是否高亮点击位置。' },
              markAsserts: { type: 'boolean', description: 'video op:"export" 默认记录失败断言的时间点；传 false 跳过断言。' },
              revision: { type: 'integer', description: 'video op:"annotate" 的乐观锁版本号（不同时间点可自动无冲突合并）。' },
              annotations: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '0–100 条时间点批注，传空数组 [] 删除该时间点标记。' },
            },
          },
        }, ['action']),
        required: ['action'],
      },
    },
    {
      name: 'qxqy_studio_ui_screenshot',
      description: '获取当前编辑器舞台 PNG，用于检查静态 UI 布局和控件图元；不会启动或步进试玩。画布原点在左下角，width/height 为画布尺寸，pixelWidth/pixelHeight 为 PNG 尺寸。',
      inputSchema: project({ scale: screenshotScale }),
    },
    {
      name: 'qxqy_studio_play_screenshot',
      description: '获取当前试玩画面的 PNG。必须先 start，截图不调用 step。manual 模式保持当前帧，realtime 模式在调用之间仍自动运行。回执含 frame/time/clockMode/fps 和左下角画布坐标换算 coordinates；width/height 为画布尺寸，pixelWidth/pixelHeight 为 PNG 尺寸。inspect:true 时同帧返回运行控件树、cursor、可用的 update 和 captureId。',
      inputSchema: project({
        scale: screenshotScale,
        inspect: { type: 'boolean', description: '同时返回运行树和指针状态，cursor.capture 为实际捕获对象，captureId 用于 qxqy_studio_play_annotate。默认 false，避免大工程回执过大。' },
      }),
    },
    {
      name: 'qxqy_studio_play_annotate',
      description: '用 inspect:true 试玩截图的 captureId 创建原生可编辑批注（annotations 支持 0–100 条，省略或空数组可打开空白帧邀请用户圈选）。show 后向用户展示 url，提醒用户点击「更新批注」，再把弹窗中的回复发回原对话。get 按 reviewId 读取（submitted:true 表示用户已更新；传 includeImage:true 可同时获取用户保存的合成批注 PNG 或原图）。不会修改工程。',
      inputSchema: project({
        action: { type: 'string', enum: ['show', 'get'] }, captureId: { type: 'string' }, reviewId: { type: 'string' },
        includeImage: { type: 'boolean', description: 'get 时设为 true 可同时返回合成批注 PNG（或原始截图）。' },
        annotations: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '0–100 条 {type:point|box|arrow, targetId:运行树数字 id, text}，省略或传 [] 打开空白截图供用户标注。可改用 at:{x,y} 或 rect:{x,y,w,h}。箭头加 delta:{x,y} 或 to:{x,y}，可选 referenceId。用原画布左下角坐标，向右向上为正；高倍率截图先按 coordinates 换算。' },
      }, ['action']),
    },
    {
      name: 'qxqy_studio_load',
      description: '省略 path 列出工作区存档。传入 path 则加载存档并返回 snapshot。' + (web ? '加载时须带 expectedRevision，先保存当前修改。' : mcp ? '加载时须带 handle。不会刷新 Web 预览。' : ''),
      inputSchema: { ...project({ path, expectedRevision: revision, ...legacySnapshot }), required: [] },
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
