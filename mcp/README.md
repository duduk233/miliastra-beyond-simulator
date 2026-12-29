# beyond-simulator-mcp

独立的 MCP stdio server，让 Codex 或其他 MCP client 直接驱动千星沙箱模拟器。它不依赖 DSH；编辑和试玩仍复用 `../studio`、`../client/lua-runtime` 与 `../server`。

新手入门、操作流程与排障集中在[完整使用指南](../docs/user-guide.md)，可直接跳到[连接 AI](../docs/user-guide.md#connect-ai)或[与 AI 配合](../docs/user-guide.md#ai)。本页维护配置与工具契约。

<a id="052-更新"></a>
公开发布说明见 [GitHub Releases](https://github.com/duduk233/miliastra-beyond-simulator/releases)，本页维护当前接入与工具契约。更新或修改字体后重启 MCP 服务；配套 Web 使用兼容版本。

## 安装与自检

推荐 Node.js 22+。源码开发在仓库根统一安装与构建：

```powershell
cd E:\qxqy-lua\simulator
pnpm install --frozen-lockfile
pnpm build
pnpm --filter beyond-simulator-mcp test
```

直接运行时，server 通过 stdin/stdout 使用 MCP JSON-RPC；stdout 只输出协议消息，诊断信息应写到 stderr。工作区默认是启动进程的当前目录，也可以显式指定：

```powershell
node .\mcp\dist\index.js --workspace E:\qxqy-lua --web-url http://127.0.0.1:4173
```

也支持环境变量：

```powershell
$env:QXQY_WORKSPACE = 'E:\qxqy-lua'
$env:QXQY_WEB_URL = 'http://127.0.0.1:4173'
node .\mcp\dist\index.js
```

## Codex 接入

在 Codex 的 MCP 配置中添加一个本地 stdio server。Codex CLI/Desktop 的配置文件通常是 `%USERPROFILE%/.codex/config.toml`，配置如下：

```toml
[mcp_servers.qxqy_simulator]
command = "node"
args = ["E:/qxqy-lua/simulator/mcp/dist/index.js", "--workspace", "E:/qxqy-lua"]
startup_timeout_sec = 120
```

也可以把工作区放进环境变量：

```toml
[mcp_servers.qxqy_simulator.env]
QXQY_WORKSPACE = "E:/qxqy-lua"
QXQY_WEB_URL = "http://127.0.0.1:4173"
```

也可以直接从 npm 安装：

```sh
npm install -g beyond-simulator-mcp
```

包包含核心和 Worker，无需相邻源码。安装到 PATH 后，可把 `command` 设为 `beyond-simulator-mcp` 并仅传 `--workspace` 和工作区绝对路径。更新时再次执行 `npm install -g beyond-simulator-mcp` 并重启客户端。保存配置并重启客户端后，在工具列表中应看到：

- `qxqy_project_open` / `qxqy_project_save`
- `qxqy_studio_get` / `qxqy_studio_patch`
- `qxqy_studio_query` / `qxqy_studio_batch`：[查找控件与批量编辑](#查找控件与批量编辑)
- `qxqy_script_sync`
- `qxqy_studio_import` / `qxqy_studio_export`
- `qxqy_server_logic_get` / `qxqy_server_logic_patch` / `qxqy_server_logic_test`
- `qxqy_studio_play`：`get` 单独传 `args.profile` 可[分析控件数、写入和耗时](../studio/docs/play-profile.md)。
- `qxqy_studio_ui_screenshot` / `qxqy_studio_play_screenshot`
- `qxqy_studio_play_annotate`：[AI 双向批注](../studio/docs/play-annotation.md#ai-双向批注)。`inspect:true` 截图后用 `captureId` 展示批注，把 Web 链接发给用户，按 `reviewId` 读取用户保存的批注。
- `qxqy_studio_play` 的 `video` 动作：[录制、用例导出和时间点批注](../studio/docs/play-video.md#ai-操作)。`save` 可离线写 WebM；`show` 需要同工作区 Web，返回可发给用户的链接。新录像要求 Web 的 `videoLayoutVersion` 至少为 2。若旧版不能读取，先保存草稿再更新并重启宿主，本地仍可 `save`、`frame`。
- `qxqy_studio_load`
- `qxqy_preview_status` / `qxqy_preview_open`

典型调用顺序：

```text
qxqy_project_open({ path: "workspace/flappy-fish/flappy-fish.save.json" })
qxqy_studio_get({ handle: "project-1" })
qxqy_studio_patch({ handle: "project-1", op: { ... , expectedRevision: N } })
qxqy_project_save({ handle: "project-1", expectedRevision: M, path: "workspace/flappy-fish/flappy-fish.save.json" })
qxqy_preview_open({ path: "workspace/flappy-fish/flappy-fish.save.json" })
```

`qxqy_project_open` 返回的 `handle` 是 MCP 进程内的工程句柄。工程级读写和试玩工具必须带它，预览工具无需句柄。上例 N 取读取时的 `version`，M 取修改后的 `version`。显式保存时传 `expectedRevision` 会检查版本和磁盘冲突，新工程需要 `path`，后续可省略路径写回原文件。为兼容旧调用，省略 `expectedRevision` 时沿用原保存行为，新工程默认写入 `qxqy-simulator.save.json`。

`qxqy_studio_import` 传 `handle`、`expectedRevision`、`format`（gia、lua、json 或 archive）、`filename` 和文件原始字节的 base64 `data`。导入后核对 `snapshot`、`warnings`，另存到新路径。`qxqy_studio_export` 的 `gia-changes` 用 `changeIds` 选择改动项，`gia-partial` 用 `controlIds` 选择子树。两者都用相同 `format` 先 list，再向 preview 或 export 传入对应的 `args.expectedRevision`。

截图工具以标准 MCP image content 返回 PNG；`qxqy_studio_play_screenshot` 需要先启动试玩，截图本身不调用 step。传 `inspect:true` 时，同一次截图请求还会返回该帧的运行控件树（与 `get {inspect:true}` 同结构），用于把像素和控件断言放在同一帧。MCP 默认使用手动时钟：等待下一次工具调用、读取状态和截图都不推进游戏时间。

### 工程快照与编辑回执

独立 stdio MCP 默认精简返回。依赖旧版完整快照的调用方，在 `handle` 同级传 `full: true`。WebMCP 和 DSH 编辑器的 `get`、`patch` 仍返回完整快照。

- `qxqy_studio_get` 默认提供 `version`、存档名 `name`、当前资产、选择、画布、存储状态、迁移警告、索引变更、控件树、检视面板、布局、挂载目标和服务端配置。原始控件树 `root`、存档描述 `save`、脚本列表 `scripts` 需显式请求。
- `qxqy_studio_patch` 默认回执包含 `applied`（操作名）、`version`、`selectedId`、`asset`、`name`、`storage`、警告和索引变更。`addScript` 另返回 `scriptId`。用返回的 `version` 继续操作，切换资产或修改存档名时不要自行加一。索引同步预检和执行会保留计划或备份回执。
- 两个工具均支持下表参数，放在 `handle` 同级，勿放入 `op`。参数校验失败时不会执行编辑。

| 参数 | 作用 |
|---|---|
| `fields` | 只取列出的顶层字段。`patch` 总会附带 `version`。字段名见 `tools/list`。 |
| `exclude` | 从默认或所选字段中移除指定项。写操作不可移除 `version`。 |
| `controlIds` | 精确筛选当前资产的 `tree`、`boxes`，保留原顺序，未选后代不会自动加入。 |
| `scriptIds` | 按脚本 ID 筛选 `scripts` 和 `save.assets.scripts`。脚本 ID 是字符串。 |
| `includeScriptSource` | 默认只提供脚本元数据和 `sourceLength`（JS 字符串长度）。设为 `true` 取内联 `source`，不会读取外部 Lua 文件。 |
| `full` | 单独传 `true` 恢复旧版完整结果，含两处内联源码。不能和上述筛选参数组合。 |

```js
const { version } = await qxqy_studio_get({ handle, fields: ['version'] })
const { scripts } = await qxqy_studio_get({ handle, fields: ['scripts'] })
const one = await qxqy_studio_get({ handle, fields: ['scripts'], scriptIds: [scriptId], includeScriptSource: true })
const selected = await qxqy_studio_patch({ handle, fields: ['inspector'], op: { op: 'select', id, expectedRevision: version } })
const layout = await qxqy_studio_get({ handle, fields: ['boxes'], controlIds: [id] })
```

省略 `fields` 时，指定脚本或控件筛选会返回摘要和对应列表。默认快照按紧凑 JSON 的 UTF-8 大小控制在 64 KiB 内，放不下的字段整项省略，列在 `omittedFields`。按提示用 `get` 加 `fields` 补读，避免重复写入。显式 `fields`、`includeScriptSource: true`、`full: true` 允许大结果。预算针对单份快照；协议同时提供等价的 `content[0].text` 和 `structuredContent`，调用方取其中一份即可。

`qxqy_studio_import` 和带 `path` 的 `qxqy_studio_load` 保留外层 `warnings`、`metadata`，`snapshot` 默认只含摘要。`qxqy_studio_export` 的控件预览返回精简 `snapshot`，`qxqy_script_sync` 的 `configure` 返回含 `scriptSync` 的回执。以上入口同样支持顶层 `full: true`。存档、导出文件、截图、试玩、同步计划和备份内容不受快照预算影响。

### 查找控件与批量编辑

三种宿主共享这两个工具。独立 MCP 传 `handle`，WebMCP 和 DSH 省略。两个工具均返回 `storage`，不自动写盘。

`qxqy_studio_query` 在编辑器静态控件中查找，默认查当前资产。`assetType` 可指定 `server-control-template` 或 `client-control-template`，查询不切换资产、选择、画布或版本。`assetType`、`version`、`selectedId` 描述查询的资产，`activeAssetType`、`activeVersion` 描述编辑器当前资产。查看运行时实例用 `qxqy_studio_play` 的 `get`。

- `id`、`guid`、`kind` 精确匹配，`name`、`text` 按不区分大小写的子串匹配。`parentId` 只查直接子控件，`underId` 查全部后代。例如核对按钮四态用 `parentId`，查四态中的所有文字用 `underId` 和 `kind: 'textbox'`。条件同时生效。`id` 是编辑器字符串 ID，`guid` 是数字索引。
- `rows` 按树顺序排列，名称和正文各预览前 120 个字符。`total` 是总命中数；`offset` 从 0 开始，`limit` 默认 20，范围 1–50。续查保持筛选条件，传 `offset: nextOffset`，直至 `nextOffset` 为 `null`。
- `inspect: true` 在唯一命中且本页包含该控件时附带完整 `inspector` 和 `box`。有重名时用 `id` 复查。`limit: 1` 不会把多个命中当作唯一命中。

`qxqy_studio_batch` 每次修改当前一份 UI 资产。提交前核对 `assetType`、`expectedRevision`，都放在 `ops` 同级。跨资产查询后需编辑另一份资产时，先用 `patch` 的 `selectAsset` 和 `activeVersion` 切换，重新核对版本。已知目标和版本时可以直接提交，查找和预演都可省略。单步编辑仍可用 `patch`，与批量操作交替使用。

```js
const found = await qxqy_studio_query({ handle, kind: 'container', name: '主菜单' })
if (found.total !== 1) throw new Error('请先确认主菜单的控件 ID')
const input = { handle, assetType: found.assetType, expectedRevision: found.version, ops: [
  { op: 'add', parentId: found.rows[0].id, kind: 'button', name: '开始按钮', as: 'start' },
  { op: 'add', parentId: '$start', kind: 'textbox', as: 'title' },
  { op: 'set', id: '$title', key: 'text', value: '开始' },
  { op: 'set', id: '$start', key: 'defaultChildId', value: '$title' },
  { op: 'setRects', rows: [{ id: '$start', values: { width: 200, height: 64 } }] },
  { op: 'select', id: '$start' },
], query: { id: '$start', inspect: true } }
const preview = await qxqy_studio_batch({ ...input, dryRun: true })
// 核对 preview.query.box、created、removedCount 和 detachedScriptIds 后提交。
const receipt = await qxqy_studio_batch(input)
const button = receipt.query.inspector
```

`ops` 按序执行 1–100 步，支持 `add`、`addTemplate`、`set`、`setRects`、`reparent`、`moveSibling`、`remove`、`select`、`pick`。按 ID 操作时显式传 `id` 和需要的 `parentId`。`pick` 传画布坐标 `x`、`y`，按这一步的布局选中命中的控件；未命中时保持选择。脚本挂载、切换资产、导出和保存单独调用。

`add`、`addTemplate` 可用 `as` 定义批内唯一别名，后续用 `$别名` 引用。只在控件 ID、父 ID、`setRects` 行 ID、按钮四态子控件 ID 和查询的 `id`、`parentId`、`underId` 中解析别名。已有的 `$` 开头 ID 仍可直接使用，别名不能与其冲突。普通文本原样保留。

可选的 `query` 在全部步骤执行后的副本上查询，和 `qxqy_studio_query` 共用筛选参数，省略 `handle` 与 `assetType`。预演时外层 `selectedId` 保持原值，`query.selectedId` 反映预演后的选择。查询参数错误会取消整批；零命中是正常查询结果。需要根据结果决定是否提交时，先预演再检查 `query`。

`dryRun: true` 在副本上校验，只返回预演结果，正式 ID 以提交回执为准。任一步失败会报告从 1 开始的步骤号，原工程和撤销历史不变。版本冲突时重新查询并核对修改。成功提交只递增一次 `version`；`changed: true` 表示产生了一条撤销记录。需要立即撤销时用 `qxqy_studio_patch({ handle, op: { op: 'undo', expectedRevision: receipt.version } })`，重做用 `redo` 和撤销后的版本。`changed: false` 时没有新增撤销记录。

### 新建控件、绑定按钮四态和挂载脚本

`qxqy_studio_patch` 可以直接在现有工程里添加控件和 Lua 脚本。`tools/list` 中的 `inputSchema.properties.op.properties` 列出操作名、控件种类和参数。如果只看到 `op: {}`，重启更新后的 MCP 服务并让客户端重新加载工具列表。旧服务也可按下例在临时工程验证实际能力。

先用 `qxqy_studio_get` 确认当前资产 `asset.type`、父节点 `tree[].id` 和版本 `version`。以下伪代码在当前树的 `parentId` 下新建预设按钮。每次 `add` 都会选中新节点，记下返回的 `selectedId`，后续显式指定父级。切换资产后也以返回的 `version` 为准。

```js
let snap = await qxqy_studio_get({ handle, fields: ['version', 'asset', 'tree', 'mountTargets'] })
async function patch(op) {
  snap = await qxqy_studio_patch({ handle, op: { ...op, expectedRevision: snap.version } })
  return snap.selectedId
}
const button = await patch({ op: 'add', kind: 'button', parentId, name: '开始' })
for (const key of ['defaultChildId', 'hoverChildId', 'pressedChildId', 'unavailableChildId']) {
  const state = await patch({ op: 'add', kind: 'container', parentId: button, name: key })
  const label = await patch({ op: 'add', kind: 'textbox', parentId: state })
  await patch({ op: 'set', id: label, key: 'text', value: '开始' })
  await patch({ op: 'add', kind: 'image', parentId: state })
  await patch({ op: 'set', id: button, key, value: state })
}
await patch({ op: 'addScript', path: 'test_button.lua', controlId: button,
  controlAsset: snap.asset.type, source: 'function OnStart() print(script.object.name) end' })
```

- **父级和模板**　服务端树中选客户端容器节点 `container` 作为 `parentId`。要做独立按钮模板，把创建按钮那一步换成 `selectAsset`（`assetType: 'client-control-template'`），再 `addTemplate`（`kind: 'button'`）。模板脚本在实例化时启动。`newAsset` 会重置资产。
- **四态**　上面四个键依次对应默认、悬停、按下、不可用。每态绑定一个直接子控件的内部 `id`，允许共用。可用 `select` 选中按钮，从 `inspector.fields` 查看对应槽位的 `options`。详见[预设按钮四态](../studio/docs/control-support.md#预设按钮四态与占位外观2026-11-02)。
- **脚本**　从同一条 `mountTargets` 记录取 `id` 和 `assetType`，分别传给 `controlId` 和 `controlAsset`。用 `fields: ['scripts']` 读取脚本 ID 和挂载状态，已有脚本用 `updateScript` 并传 `scripts[].id`。检查 `scripts[].mounted`，显式调用 `qxqy_project_save` 保存。内联 `source` 随存档保存，`path` 不会自动生成独立文件。`qxqy_script_sync` 用于复制到实机目录，`candidates: []` 不影响挂载和试玩。

`mcp/test/protocol.test.mjs` 通过 stdio 查询工具参数，创建四态按钮模板，在未配置同步目录时保存、重开并实例化，检查挂载脚本的启动日志。

### 配置服务端逻辑

只处理服务端时，用 `qxqy_server_logic_get({handle})` 读配置，`qxqy_server_logic_patch({handle,expectedRevision,changes})` 增量修改，再用 `qxqy_server_logic_test({handle,expectedRevision})` 按新版本独立开局。该工具使用默认进度，保留正在运行的试玩。

先用 `qxqy_studio_get({handle, fields: ['version', 'serverLogic']})` 读取当前配置，再调用 `qxqy_studio_patch`。例如只改默认人数和试玩槽位：

```json
{"handle":"project-1","op":{"op":"patchServerLogic","expectedRevision":3,"changes":{"playerCount":4,"variables":{"saveSlot":2}}}}
```

用实际 `version` 替换 `3`。未提交的分区保留，数组整组替换，详见[服务端增量配置](../server/README.md#增量配置)。执行 `qxqy_studio_play` 的 `start` 时省略人数即可检查工程默认值，完成后 `stop`。用 `qxqy_project_save` 显式写盘。要直接修改浏览器当前标签页，请用 [WebMCP](../web/README.md#webmcp)。

<a id="试玩时钟035"></a>
### 试玩时钟

```text
qxqy_studio_play({ handle: "project-1", action: "start" })
qxqy_studio_play({ handle: "project-1", action: "step", args: { dt: 2 } })
qxqy_studio_play_screenshot({ handle: "project-1" })
qxqy_studio_play_screenshot({ handle: "project-1", inspect: true })
```

上述操作停在游戏第 2 秒；两次调用之间等待多久都不再自动前进。若需连续运行，可显式启动实时时钟：

```text
qxqy_studio_play({ handle: "project-1", action: "start", args: { clockMode: "realtime" } })
```

- `manual`：只有显式 `step` 或用例回放推进时间；不必先 pause。输入回调仍会同步执行。
- `realtime`：Worker 按所选帧率以固定步长自动推进，默认 30 FPS，可选 60 FPS。get/截图不主动 step，但调用间的等待会改变游戏时间。
- `pause/resume` 不切换模式；manual 下 resume 后仍需 step。暂停状态也允许手动 step。
- `device` 重建运行时并保留本局模式，也可显式指定模式；新的 `start` 未指定时恢复 MCP 默认 manual。
- 运行快照和截图回执含 `clockMode` 和目标 `fps`。Web/DSH 的交互试玩页可见时，由页面逐帧驱动，dt 取实测间隔；页面隐藏或没有页面时，回到 Worker 的 realtime 时钟。驱动权与抢占规则见 [Studio README](../studio/README.md#试玩轮询与增量更新2026-11-07)。MCP 句柄不与 Web 页面共用 Worker。

这是模拟器工具策略。异步截图准备不推进 manual 时钟，非法模式在替换 Worker 前拒绝。回归入口：`mcp/test/protocol.test.mjs`、`studio/test/host-clock.test.mjs`，覆盖 stdio → Controller → Worker → Lua。

### 30 / 60 FPS

```text
qxqy_studio_play({ handle: "project-1", action: "start", args: { clockMode: "realtime", fps: 60 } })
qxqy_studio_play({ handle: "project-1", action: "fps", args: { fps: 30 } })
```

- `start` 的 `fps` 仅接受数字 `30` / `60`，省略时为 30；`device` 省略时保留本局帧率。非法值在替换 Worker 前拒绝。
- `start`、`device`、`runCase` 可传 `playerCount`、`viewPlayerIndex` 和 `keyHintDevice`（`auto`、`keyboard`、`controller`）。图标设备只改变显示。`start` 和 `device` 按待载入工程校验人数和视角；需保留临时人数时重新传入。参数校验失败保留原局、按住的输入和历史，见[开局与复演](../studio/README.md#按更新复演)。
- `fps` 动作原地切换，不重启 Lua，不改变暂停状态、时钟模式或已累计的游戏时间。实时逻辑步长为 `1 / fps`，按时间计算的移动和 Tween 时长保持一致。
- `step` 省略 `dt` 时前进所选帧率的一帧；显式 `dt` 按给定秒数前进。默认用例以一个 `dt` 复演，实时试玩中途调帧率或手动使用不同步长时，建议开局启用 `recordUpdates`，见下节。
- Web 预览工具栏、Web/DSH 独立或内嵌试玩底栏均有 30 / 60 FPS 选择，页面的帧驱动目标同步切换；选择记在当前浏览器本地，并在重新试玩、切设备时沿用。刷新预览接回已有 Worker 时以该 Worker 为准。
- `fps` 是目标帧率，实际画面更新受 Lua、场景规模、网络和浏览器负载影响；视频动效仍受素材自身帧率限制。

实现：`studio/play/frame-rate.js`、`studio/host/worker.js`、`studio/play/browser-session.js`。回归：`studio/test/host-clock.test.mjs`（Lua/Tween 时长、单帧、暂停、非法参数）、`studio/test/browser-session.test.mjs`、`studio/test/play-driver.test.mjs`（页面帧驱动、后台交接与抢占）、`web/test/frame-rate-browser.test.mjs`（两个界面入口）。检查验证模拟器合成场景，不构成真机帧率契约。

### 记录指针与更新批次

MCP 的 `start` 和 `device` 默认只记事件时间。需要复演每次更新时，两者都要显式传 `recordUpdates:true`。Web 和 DSH 试玩页自行开局默认开启，重连沿用原局设置。`get` 的紧凑快照只显示最近 100 条输入，`historyCount` 给出本局总数；取完整记录用 `history` 或 `saveCase`。

```text
qxqy_studio_play({ handle, action: "start", args: { clockMode: "manual", recordUpdates: true } })
qxqy_studio_play({ handle, action: "pointer", args: { type: "down", x: 800, y: 450, primaryAction: true } })
qxqy_studio_play({ handle, action: "step", args: { dt: 0 } })
qxqy_studio_play({ handle, action: "pointer", args: { type: "move", x: 1100, y: 420 } })
qxqy_studio_play({ handle, action: "get", args: { probe: { x: 800, y: 450 } } })
qxqy_studio_play({ handle, action: "step", args: { dt: 0.021 } })
qxqy_studio_play({ handle, action: "pointer", args: { type: "up", x: 800, y: 450, primaryAction: true } })
const saved = await qxqy_studio_play({ handle, action: "saveCase" })
qxqy_studio_play({ handle, action: "runCase", args: { case: saved, stopAtUpdate: 1 } })
qxqy_studio_play({ handle, action: "get", args: { inspect: true, compact: true } })
qxqy_studio_play({ handle, action: "runCase", args: { case: saved } })
```

- 例中 `saveCase` 和 `history` 的 `case` 都保留 `updateDts:[0,0.021]` 和三次操作的 `update:0,1,2`。`update:N` 表示完成 N 次更新后；同批事件依次执行，再检查该批断言。用 `args.case` 传 `events`、`asserts` 与可选逐次秒数。给出实测批次会自动记录，旧用例仍接受 `t` / `at`。详见 [Studio 用例](../studio/README.md#按更新复演)和[视频导出](../studio/docs/play-video.md)。
- `args.stopAtUpdate:1` 会停在拖出后、松手前。`stoppedAtUpdate:1`、`lastUpdate:2`、`passed:null` 表示只执行了前段。`get` 的 `cursor.capture` 仍为原按钮，`cursor.dragging:true`。不传停点再次回放同一份 `saved` 可核对完整结果。停点属于本次请求，`saveCase` 在暂停后只能取得实际执行的输入。
- `pointer` 的 `down/move/up/click` 走坐标命中。`primaryAction:true` 仅用于 `down/up/click`，在同一次请求中先发鼠标左键的普通攻击动作。已知动作与指针跨更新时分开发 `key` 和 `pointer`，省略该开关。`wheel` 的 `deltaX/deltaY` 是逻辑画布位移；`cancel` 结束当前捕获，可能触发 Up 和 EndDrag，不触发 Click。`recenter` 只提供锁定或即将回中的实测坐标。每位玩家仅有一个活动指针。
- `probe` 用左下角逻辑坐标，不移动指针。`probe.target` 查该点几何命中；`probe.cursor` 查常驻光标、悬停、按下位置、当前捕获和滚动。隐藏的模板引用内也可能有开启常驻光标的容器。开启逐次记录时，用 `probe.update` 作断言的 `update`。`hit` 可检查 `cursorEnabled`，或加 `cursor:{capture:{name:"预设按钮"},dragging:true}` 只检查指定字段，松手后用 `cursor:{capture:null}`。见[命中与捕获诊断](../studio/README.md#命中与捕获诊断)。
- 检查截图用 `inspect:true` 读取同帧 `cursor` 和可用的 `update`。截图批注和 `video` 的 `frame`、`get` 在 `state` 中保留这些字段。录像 `diff` 比较控件树；若有 `skippedFrames` 或 `changed:null`，先看各时间点的 `controlsAvailable` 和[缺数据说明](../studio/docs/play-video.md#帧状态与对比)。
- 查换图和控件切换可用 `get {controlNames:["Pic","Group","预设按钮"]}`，结果在 `controls`。同名项默认全部返回，`firstPerName:true` 仅取每个名称的首项。用 `controlIds:[12]` 跟踪具体运行时 ID，检查 `pressed`、`acceptsPointer`、`visibleInHierarchy` 和 `showCursor`。图片对照 `imageType`、`imageTypeAccess`、`luaImageType` 和 `imageIssue`，加载结果另查[截图告警](../studio/docs/image-assets.md#缺图诊断)。

<a id="脚本重载与问题边界"></a>
### 脚本重载与检查

非空内联 `scripts[].source` 优先于磁盘 `path`。保存文件后，用 `stop → load → start` 重载对应工程；只改磁盘或另一个进程的工程不会更新当前 handle。原始旧脚本反馈尚未复现，不能直接将源码优先级认定为根因。

- `get {inspect:true}` 可取得运行树；本工具打开完整 JSON，Studio/Web/DSH 支持 GIA 子集，不支持 GIL 整关卡导入。
- 真实新按下需开启常驻光标并命中。按名 `click` 查目标可见性、激活与射线后走程序点击。拖出、拖回或切换控件用 `pointer` 核对[捕获与结算](../studio/docs/control-support.md#光标捕获与结算)。[#4](https://github.com/duduk233/miliastra-beyond-simulator/issues/4) 仍缺原工程及调用参数。浏览器输入传输问题见[输入队列](../studio/docs/browser-input.md#输入队列与请求顺序)。
- `GetChildren` 的引用与顺序见[Runtime 契约](../client/lua-runtime/docs/observed-contract.md#控件字段与调用校验)。逆序逐个调用 Last 可能保持最终顺序，不能据此判定 setter 无效。

### 截图、声音与 Web 预览

`qxqy_studio_ui_screenshot({ handle, scale: 2 })` 与 `qxqy_studio_play_screenshot({ handle, inspect: true, scale: 1.6 })` 支持可选数字 `scale`（1–2，默认 1）。回执 `width/height` 为逻辑画布，`pixelWidth/pixelHeight` 为 PNG 像素尺寸。由原 PNG 左上角换算：`x = imageX / scale, y = height - imageY / scale`。例：1600×900 画布输出 2560×1440，像素 (1280,480) 对应逻辑 (800,600)。`pointer` 传 `origin:"top-left"` 时给 (800,300)。`probe`、用例和[批注](../studio/docs/play-annotation.md#ai-双向批注)使用逻辑单位。

截图会先准备远程静态图片和元件图标，首次可能需要下载，后续复用与 Web/DSH 相同的磁盘缓存。检查 `assetWarnings` 的来源、ID 和 `code`，区分真机问号、空图、错源、解码及边框错误。缓存目录可用 `QXQY_IMAGE_CACHE_DIR` 指定，详见[缺图诊断](../studio/docs/image-assets.md#缺图诊断)。

Lua 2D 音效实例可通过试玩快照的 `audio` 查询（当前玩家 active/recent、sequence/revision）。读取不会消费播放事件。MCP 无浏览器时不输出声音或下载 MP3，存活按 Runtime 时间和目录时长确定。未收录的素材会触发[按需查询](../studio/docs/image-assets.md#按需更新素材目录)。工具 `start` / `device` 默认 `audioMuted: true`，已打开的试玩页保持静音，直到用户点击声音按钮。需要出声时传 `muteAudio: false`。浏览器试玩的实际播放与缓存见 [音频说明](../studio/docs/audio-assets.md)。

如果希望在 Codex 保存 JSON 后立即在浏览器查看，而不导入 DSH，可同时启动 `../web`：

```powershell
cd E:\qxqy-lua\simulator
pnpm start:web --workspace E:\qxqy-lua --open
```

Web 的 `/` 预览页会监听磁盘：启动时还没有存档，会在 Codex 保存后自动打开发现的最新 JSON；已经打开的文件变化时会重新加载。预览正在显示 A 时，保存 B 不会自动切换到 B；使用 `qxqy_preview_open({ path: "B.save.json" })` 明确切换。`/editor` 中的未保存草稿不会自动被替换。详见 [`../web/README.md`](../web/README.md)。

预览连接默认使用 `http://127.0.0.1:4173`；`--web-url` 优先于 `QXQY_WEB_URL`。地址须为 HTTP(S) origin，例如 `http://127.0.0.1:4180`，不含用户名、口令或路径。Web 启用口令时，在 MCP 与 Web 进程环境中设置相同的 `QXQY_WEB_PASSWORD`，MCP 使用用户名 `simulator` 的 HTTP Basic 认证。两边的 `--workspace` 必须指向同一个本地目录，桥接会解析真实路径并在发送打开请求前验证服务身份和工作区；服务端也验证预期工作区。

`qxqy_preview_status()` 返回 Web 确认的 `url`、`version`、`workspace`、`activePath`、`name`、`revision`、`lastError` 与 `lastLoadedAt`。`qxqy_preview_open()` 返回同类回执和 `requestedPath`，只打开磁盘中的文件，不会保存 MCP 中的修改，也不会绕过工作区路径边界。直接指定路径不受自动存档列表的筛选限制，已有存档无需为了预览再次写盘。回执确认的是 Web 服务已加载的状态，浏览器通过现有事件订阅刷新；它不表示某个浏览器标签页已完成渲染。

保存返回的 `preview.status: "not-requested"` 只表示此次调用没有请求 Web 确认；保存本身不访问网络，Web 未启动也能成功。需要确认页面对应内容时，在保存后使用返回路径调用 `qxqy_preview_open`。预览工具支持取消，整个请求默认 4 秒超时；连接、认证、旧版 API 和工作区不一致均返回明确错误。打开超时后可调用 `qxqy_preview_status` 检查实际状态，避免将超时误认为服务端必定未加载。

## 工具边界

### 服务端实体节点图导出

先检查工程和草稿。以下示例中 `handle` 来自独立 MCP 的 `qxqy_project_open`；WebMCP 和 Harness 使用当前会话，省略 `handle`。每步都传 `format`，否则默认选客户端控件。

```js
qxqy_studio_export({ handle, action: 'list', args: { format: 'gia-server' } })
// 从 rows 选择 entityType，N 为本次 list 返回的 revision。按需补充绑定。
const args = { format: 'gia-server', entityType: 'Level', expectedRevision: N }
qxqy_studio_export({ handle, action: 'preview', args })
qxqy_studio_export({ handle, action: 'export', args: { ...args, path: 'exports/level.gia' } })
```

`preview` 返回 `filename`、`selection` 和 `warnings`。核对实体、规则数、节点数和依赖后再导出，每张图用新路径。版本冲突后重新 list。按需传 `referenceGias`（原始文件的 base64 字符串数组）、`notificationBindings`（模拟模板 ID → 目标配置 ID）、`entityBindings`（模拟数字 → 实体名）、`levelGuid` 和可选 `graphId`。缺少绑定时说明具体缺项，不猜编号。若工具目录缺少 `args.entityType`，先保存内存工程，再更新并重连 MCP。见[导出和挂载步骤](../docs/user-guide.md#导出和挂载服务端节点图)。

### 单项 / 部分组合导出

```text
qxqy_studio_export({ handle: "project-1", action: "list" })
qxqy_studio_export({ handle: "project-1", action: "preview", args: { controlIds: ["n1"], expectedRevision: N } })
qxqy_studio_export({ handle: "project-1", action: "export", args: {
  controlIds: ["n1", "n4"], expectedRevision: N, includeScripts: true, path: "exports/selected.gia"
} })
```

`N` 使用 list 返回的客户端 revision；controlIds 用该列表的 Authoring id。默认导出一个部分组合 GIA，保留完整子树、去重父子选择；子控件只在副本中提升为模板。默认包含子树挂载脚本及未挂载模块。path 省略返回 base64；指定时写入工作区内新文件，不覆盖已有文件，不保存工程。也可用 format/assetType 调用原有全量导出。预览为布局快照，不执行 Lua。依赖提示、子控件局部布局及真机验证边界见 [部分导出](../studio/docs/partial-export.md)。

### 实机脚本复制同步

`qxqy_script_sync({ handle, action, args })` 支持 `discover`、`status`、`configure`、`save`、`preview`、`apply`。配置示例：

```json
{ "handle": "project-1", "action": "configure", "args": {
  "expectedRevision": 12,
  "config": { "version": 1, "workspaceDir": "workspace/topo5", "clientImportRoot": "C:/Users/<用户>/AppData/LocalLow/miHoYo/原神/BeyondLocal/<UID>/Beyond_Local_Save_Level/<编辑器ID>/external_lua_file/default_import_file", "clientSubdir": "workspace/topo5" }
} }
```

用户授权更新后，AI 可以直接完成保存、预览与复制：

```json
{ "handle": "project-1", "action": "save", "args": { "path": "game.save.json", "expectedRevision": 13 } }
```

```json
{ "handle": "project-1", "action": "preview" }
```

核对返回的来源、目标和新旧源码，再提交本次选择：

```json
{ "handle": "project-1", "action": "apply", "args": {
  "planId": "预览返回的 id", "scriptIds": ["选定的 rows[].id"], "confirmed": true
} }
```

`save` 后续可省略 path 沿用已加载 / 保存的路径，也可使用已有 `qxqy_project_save`。计划仅在当前 handle 有效，变化或使用后需重新预览。复制前自动备份，回执包含逐文件结果与备份位置；用户无需另到 Web 点击确认。复制内容采用内联源码优先、否则工作区文件；有待处理 `controlGuidChanges` 时，先完成索引引用核对。若改由 Web 操作，仍需加载同一存档并生成自己的计划。见 [完整流程与验证](../studio/docs/script-sync.md)。

### 客户端控件索引校准

真实编辑器导入 GIA 后若重新分配了控件索引，可在 Web/DSH 编辑器修改选中控件的「索引」，或使用当前资产的 `setControlGuid`。`id` 是存档内部控件 ID，`guid` 是用户回传的实际索引；新写入范围及旧值兼容见 [索引规则](../studio/docs/control-guid-sync.md#索引范围与旧数据)。服务端「客户端控件容器」也可单独修改，具体入口与冲突处理见 [服务端容器索引校准](../studio/docs/control-guid-sync.md#服务端容器索引校准)。操作保留内部 ID 和脚本挂载，拒绝工程中重复的控件/脚本索引及客户端模板列表的合成根。

同一批客户端模板导入且结构未改动时，可在客户端资产下附加 `autoFillClientGuids: true`：以指定控件为锚点，按 GIA 原生父先子后顺序填写全部模板及子控件。它不是全体旧 GUID 加固定偏移；服务端界面和脚本不参与，越界或与范围外控件/脚本冲突会整批拒绝。变更账本中的同一 `batchId` 代表同时映射，处理 Lua 引用时不可按数字逐条替换。Web/DSH 有对应的默认关闭复选框及区间预览。规则依据与适用边界见 [模板层序与索引校准](../studio/docs/client-template-order.md#imported-index-calibration)。

先确认当前资产与目标控件一致；需要时调用 `selectAsset`，其 `assetType` 为 `server-control-template` 或 `client-control-template`，然后重新 `get` 读取控件及 revision。

```text
qxqy_studio_get({ handle: "project-1", fields: ["version", "asset", "tree", "controlGuidChanges"] })
qxqy_studio_patch({ handle: "project-1", op: {
  op: "setControlGuid", id: "目标控件内部 id", guid: 1073742200, expectedRevision: N
} })
```

此操作本身不会修改 Lua。用户明确选择全量文本替换时，可通过 Host patch `previewControlGuidSync` 预检，若 `controlGuidSyncPreview.canApply` 为真，再用 `syncControlGuidReferences` 携带 `planId` 和最新 `expectedRevision` 替换全部已登记脚本中的同值十进制文本（包括非索引内容）；文件变化会拒绝过期计划，写前备份，不复制到游戏目录。编辑器另提供「复制提示词给 AI」，包含从已保存存档获取完整映射的方法，AI 默认按语义处理。详见 [Lua 索引同步](../studio/docs/control-guid-sync.md)。

快照与完整存档的 `controlGuidChanges` 按时间保存 `{ id, controlAsset, controlId, controlName, oldGuid, newGuid }`，可附加 `batchId` 和 `scriptSignature`。AI 必须结合控件身份把连续变更解析到最终索引，检查并同步相关 `scripts[].source` 和实际 `.lua` 源文件中的调用、常量、配置表、身份校验及生成器映射。非空内联 `source` 会优先于 `path` 文件执行，不能遗漏其中一份。模板索引、运行时控件 `Id`、图片 ID 和脚本映射 ID 各有含义，AI 语义同步不全局替换同值数字；无法读取或判断的引用保留为未处理。

按[工程快照与编辑回执](#工程快照与编辑回执)中的 `includeScriptSource` 示例逐个读取内联源码。确认引用全部同步，或该变更无 Lua 引用后，才清理对应记录。每次写操作使用当时最新的 revision，随后显式保存完整存档并重启试玩验证受影响流程：

```text
qxqy_studio_patch({ handle: "project-1", op: {
  op: "acknowledgeControlGuidChanges", changeIds: ["已核验的变更记录 id"], expectedRevision: M
} })
qxqy_project_save({ handle: "project-1" })
qxqy_studio_play({ handle: "project-1", action: "start" })
```

确认操作只清理记录，不改写脚本；未处理记录会随完整存档保存，导出时提醒同步引用。完整 AI 检查流程见 [`skill/SKILL.md`](../skill/SKILL.md#5-导入后校准客户端控件索引并同步-lua)。

### 通用限制

- 路径只能是配置工作区内的相对路径；server 会拒绝路径穿越和符号链接逃逸。
- `qxqy_studio_play` 的动作和参数沿用 DSH 模拟器工具契约。
- 未实现或未知的模拟器语义返回明确错误，不会伪造成功。
- 每个工程句柄串行执行操作；不同句柄相互隔离。

## 协议实现

当前使用 MCP stdio 的逐行 JSON-RPC 传输，支持 `initialize`、`ping`、`tools/list`、`tools/call` 以及取消通知，并协商 `2024-11-05` 至 `2025-11-25` 的 legacy MCP 版本。MCP 包不包含 DSH Client UI 或 Skill；可视编辑可使用独立 Web 的 `/editor` 或 DSH 插件。
