# simulator/studio

Authoring JSON、GIA、四平台布局、试玩编排、日志、回放与断言的共享核心。Lua VM 由 [Runtime](../client/lua-runtime/README.md) 实现，变量/信号由 [Server](../server/README.md) 实现；MCP、Web、DSH 复用本模块。

上级：[项目文档树](../README.md#文档树)。

## 专题树

- **控件与渲染**
  - [控件支持矩阵](docs/control-support.md)：11 类控件、文字、旋转、遮罩、滚动及保真边界。
  - [Lua 图片进度填充](#图片填充渲染边界)：试玩和截图的显示规则。
  - [截图批注](docs/play-annotation.md)：同帧截图、点选/框选/箭头标注与 AI 提示词。
  - [按更新复演](#按更新复演)与[命中诊断](#命中与捕获诊断)：保存实际回调批次、逐次更新时长，区分命中、光标开关和捕获对象。
  - [控件数与性能分析](docs/play-profile.md)：按玩家统计实例、同屏图片、写入与耗时，按子树定位刷新峰值。
  - [试玩视频](docs/play-video.md)：录制游戏画面和声音、按用例导出视频、时间点批注与 AI 回读。
  - [浏览器输入](docs/browser-input.md)：键鼠映射、输入队列与焦点释放。
  - 素材：[图片](docs/image-assets.md) · [音频](docs/audio-assets.md) · [界面／全屏动效](docs/ui-vfx-playback.md)。
- **GIA 与脚本交付**
  - [GIA 导出与脚本挂载](#gia-导出与脚本挂载)：整合包、分类文件、脚本包的内容区别。
  - [客户端模板层序](docs/client-template-order.md)：wire 方向与导入索引校准。
  - [部分导出](docs/partial-export.md)：子树、依赖、预览和导出协议。
  - [Lua 索引同步](docs/control-guid-sync.md)：变更映射、文本替换和备份。
  - [实机脚本同步](docs/script-sync.md)：目录绑定、差异计划与复制。

界面集成、语言和字体由 [共用编辑器](../editor-ui/README.md) 管理；MCP 时钟和协议由 [MCP](../mcp/README.md) 管理。

## 实现与验证入口

| 位置 | 职责 |
|---|---|
| `ui/`、`gia/` | 存档、属性、布局、校验和编解码 |
| `ui/control-contract.js`、`ui/control-tools.js` | [AI 控件查询与批量编辑](../mcp/README.md#查找控件与批量编辑)的参数定义、筛选和副本操作 |
| `host/` | Controller、工作区边界、持久 Worker、资源缓存 |
| `host/quick-start-source.js` | Web/DSH 共用教学示例下载、格式校验及路径清理；流程见 [快速上手](../web/README.md#快速上手) |
| `play/session.js`、`play/compile.js` | Authoring → Runtime、输入及运行快照 |
| `play/pixi-renderer.js`、`play/browser-session.js`、`play/browser-input.js` | Web/DSH 共用增量渲染、浏览器帧循环与输入绑定 |
| `play/profile.js`、`play/profile-panel.js` | 运行时采样、分组排行、历史对照和本页报告 |
| `play/annotation.js` | 截图批注：场景命中、位移反算、提示词生成与批注层 |
| `play/video-timeline.js`、`play/video-layout.js`、`host/videos.js` | 录制、按采样还原控件与捕获、时间点批注和跨录像对比 |
| `host/video-render.js`、`host/video-pipeline.js`、`host/video-encoder.js` | 按用例复演、并行绘制、顺序混音和编码 |
| `host-png.js` | 无浏览器的编辑器/试玩 PNG |
| `log/`、`autotest/` | 日志、录制回放与断言 |

在仓库根运行 `pnpm --filter qxqy-studio test`；全仓及浏览器检查见 [验证规则](../AGENTS.md#验证)。

### 扩展 AI 控件操作

`ui/control-contract.js` 由浏览器和 Studio 共用，只依赖浏览器可用的模块。`agent-tools.js` 从这里生成三种宿主的工具参数，`host/agent-tools.js` 按相同定义拒绝未知参数。DSH 从参数类型识别需要解析的 JSON。修改源码后重建对应宿主。

- 新增筛选条件：在 `controlFilters` 中声明 `schema` 和 `compile`。`compile` 在遍历前校验输入并返回匹配函数；引用控件时使用 `ref` 解析批内别名。参见 `parentId`。独立查询、批量预演和提交后查询共用该定义。
- 开放已有编辑操作：在 `batchSteps` 中声明允许的字段及各自的读取函数。参见 `pick`。同名字段复用单步 `patch` 的参数说明。只允许在单个 UI 副本上完成的操作；文件、脚本同步和会话切换由宿主处理。新增编辑语义仍需在 `ui/project.js` 实现，创建和删除分别通过 `allocate` 与 `onRemove` 记录结果。
- 验证：`node --test studio/test/control-tools.test.mjs` 覆盖三端参数、预演、提交和撤销。涉及传输格式时补跑对应宿主的协议测试。

## 存档保存与导入

`host/controller.js` 统一维护存档路径、磁盘哈希和已保存内容。编辑器 `save` 与 `script-sync/save` 共用 `saveArchiveChecked(path, expectedRevision)`：校验编辑版本；已有目标须为本会话关联文件且哈希匹配。成功保存/另存更新关联，省略路径沿用最近成功加载或保存的文件；新工程必须指定路径。

`importData()` 在副本完成验证后提交，成功时解除文件关联、清除脚本复制计划/回执与索引同步计划；`loadArchive()` 成功后再关联加载文件。失败导入保留工程及关联。Web 休眠恢复同一份 Controller 保存状态，见 [Web 会话](../web/README.md#编辑与保存)。底层 `saveArchive()` 仍是直接写盘接口，MCP `qxqy_project_save` 使用该接口，其覆盖行为不等同于带 revision 的编辑器保存。

回归：`test/controller-archive.test.mjs` 验证混合入口、另存、冲突和导入关联；`test/script-sync.test.mjs` 验证计划失效，`web/test/editor.test.mjs` 验证 HTTP 与休眠恢复。

## JSON 画布布局与 GIA 平台槽

只保存四平台 `transformByPlatform`，五种画布从平台参数派生视口。完整存档为 version 4，资产为 `layoutSchemaVersion: 2`；编辑 revision 独立。读取支持 version 1–4，未知未来版本和缺损的新版平台数据拒绝。

旧存档入口迁移规则：已有平台值优先；缺少键鼠/触屏值时取同设备 16:9 画布，再按预设顺序取其他画布；手柄缺值继承对应键鼠/触屏值；完全无来源才用默认值。冲突和补缺通过 `migrationWarnings` 返回。迁移复制输入并移除旧画布表，不自动改写磁盘；五套旧布局不能保证无损转为四平台。

v1–v3 单人档中，省略事件和监听实体、直接写 `PlayerSelf` 变量的旧信号规则迁移为 `Player1` 监听，并返回警告。显式关卡监听、多人档和 v4 仍执行现行校验。

同步关闭只写当前平台；开启时按各平台自身父矩形投影到其余平台。切换宽高比不写参数。GIA 向量已存在时，省略的标量表示 0；只有整向量缺失才采用默认值。

`test/platform-layout.test.mjs` 覆盖迁移、幂等、四平台/五视口、零分量与失败原子性；这些检查验证模拟器布局契约，真机像素一致性未确认。

<a id="2026-09-25-日记-gia-的旋转与初始状态丢失"></a>
<a id="2026-09-25-gia-图元与初始状态"></a>
## GIA 图元与初始状态

按官方7.1.0对照样本读写 Z 旋转、初始可见性及客户端初始激活。文本垂直对齐上/下有样本，居中值1仍为授权推断，导出会提示。官方输入开关样本还覆盖常驻光标、隔离导航、穿透屏蔽、手柄聚焦与射线检测；未知原始非布尔值保留。

来源为完整工作区 `knowledge/ui/05_验证与不确定性.md` §8–9；独立字节回归见 `test/gia-observed-fields.test.mjs`、`test/gia-loss-warnings.test.mjs` 和 `web/test/gia-input-e2e.test.mjs`。单独 UI GIA 的源码与挂载范围见下节；旧日记整合包初始化原因仍待设备日志，不能凭模拟器启动或叠页现象定因。

## GIA 导出与脚本挂载

共享编辑器与工具的导出入口由 `index.js::exportDataRaw` 调用 `gia/codec.js` 实现。格式选择如下：

| 导出入口 | UI 与模板 | 脚本映射、源码及挂载 |
|---|---|---|
| 资产包 GIA 整合包（控件+脚本） | 服务端 `UIControlGroup` 与客户端 `UIControlTemplate` 并列写入，保留模板边界 | 同包写入脚本映射和内联源码，并把挂载写入两棵控件树的 `GenericSlot`；模拟器导入时按资产恢复。 |
| [仅已改动项导出](docs/partial-export.md#仅已改动项导出) | 对照本次打开时的控件和脚本，按分类或单项选择，保留必要父级，生成一个 GIA | 只包含勾选的脚本，目标控件随包时保留挂载。 |
| 当前界面 / 服务器控件模板 GIA | 仅对应服务端 UI | 此入口不打包存档脚本源码；需要整合包或另外交付脚本并核对挂载。 |
| 当前界面 / 客户端控件模板 GIA | 客户端模板及子树 | 写入已登记挂载的映射引用，不附带脚本映射源码；需另行交付所引用脚本。 |
| 脚本包 GIA | 不含 UI | 只含脚本映射（ID、名称、路径、内联源码），不含控件挂载关系。 |
| 单项 / 部分组合 GIA | 选择的客户端子树 | 默认包含子树挂载脚本及已登记未挂载模块，保留挂载；可关闭脚本包含。依赖与子树提升规则见[部分导出](docs/partial-export.md)。 |

导出使用存档登记的源码，不会隐式读取磁盘 `path` 填入缺少的内联内容；仅路径脚本需另外确认文件交付。完整 JSON 存档继续作为工程备份格式。控件与脚本整合包不包含服务端逻辑或脚本同步配置。

### 服务端逻辑 → 实体节点图 GIA（实验性）

**文件身份与玩家身份**：服务端图内部 `filePath` 使用 `114514-{Unix 秒}-{图 ID}-\server.gia`，版本 `7.3.0`。`114514` 是路径中的占位值，不能用来识别玩家或证明作者身份。独立脚本路径也固定使用该值；控件模板及控件脚本整合包按工程 `meta.giaOwnerUid` 取正整数，缺省为 `114514`。服务端图不读取该设置，也无需提供账号 UID。图 ID、关卡实体 GUID、通知配置 ID 和运行时玩家凭证各有用途，不能互换。

选择「导出 → 服务端逻辑 → GIA」，按监听实体分别下载。将 `Level` 图挂到关卡实体，`PlayerSelf` 和 `PlayerN` 图挂到玩家实体；后者用玩家序号过滤。跨实体访问关卡需填目标关卡实体 GUID。模拟器的数字实体值需显式映射，不能当作真机 GUID。导入后按照导出说明配置对应实体的自定义变量、类型和初值。多个图之间的事件执行顺序需在目标工程核对。

- 支持实体创建、变量变化（按名称分支，取变化前后值）、监听信号、设置变量、引用变量及列表项、查询昵称、向指定玩家或全体玩家下发 Lua 信号。全体广播遍历场上玩家，后续动作接循环完成出口。只编译所选实体的启用规则。
- 7.3 异步节点依据 [miliastra-sandbox-plus 4637f69 的节点表](https://github.com/ThaiShangWangQing/miliastra-sandbox-plus/blob/4637f69eaa6d9d349f20aa5a9dbb39c4cb90c9c9/数据/编辑器补充/node_defs.json)。支持随机、主键范围请求，好友凭证回调列表可接指定玩家镜像和昵称请求；镜像、好友凭证、昵称及通知发送结果按事件名过滤，支持读取 `eventName`。请求玩家通知需用 `notificationBindings` 把模板 ID 映射到工程配置 ID。缺少必要绑定、引用试玩凭证字符串或使用不支持的字段时中止导出。异步请求的实际运行效果未验证。
- 信号需先在两边按相同参数顺序和类型定义。另从目标工程导出含监听节点（保留输出参数引脚）和 Lua 下发节点的服务端实体图，作为参考 GIA，可多选。导出器按方向、名称读取工程专属节点 ID，校验参考图中可见的参数引脚。缺失、冲突或占位编号不生成文件。不会修改参考文件或读写 GIL。信号定义、变量组件、挂载关系不随图生成。
- `qxqy_studio_export` 的 `args.format` 用 `gia-server`，`list` 返回各 `entityType` 的 `ruleIds`。`preview` 和 `export` 可传 `expectedRevision`、`entityType`、`graphId`、`levelGuid`、`entityBindings`（如 `{"71031":"PlayerSelf"}`）及 `referenceGias`（base64 数组）。省略图 ID 时在服务端与客户端默认起始 ID 之间随机分配，属于模拟器策略，不能检测外部工程的索引占用。
- **镜像存档**：从原生编辑器导出一张含「镜像存档获取时」的参考实体图，字典键选玩家凭证，值选镜像结构体。导出器核对镜像模板名、条目序号和名称、局内存档结构体及行数，随图带出关联模板、结构体和配套节点。7.3 PC 空模板测试档导入 `QX73_Mirror_V3` 后字典已绑定，模板默认未启用。导入后需核对启用状态及玩家变量 `2_mirror_1`。未提供绑定时只能处理事件名。
- **读取镜像回调**：已有参考实体图带齐镜像模板、结构体与配套节点附件时，可直接复用，无需另建回调。导出器按规则自动绑定字典并生成查询长度（`count`）、获取键列表（`credentials`）、按凭证查询值和拆分结构体（`{fromResult:'mirrors', index:0, field:'key'}`）。7.3 PC 主键查询图导入后回读保留 19 节点、23 连线，未挂载。下标按真机字典键列表顺序解释；与模拟器的顺序一致性未验证。
- **读取存档行**：例如 `{fromResult:'mirrors', index:0, entry:2, row:0, field:'Score'}` 读取第一份镜像第 2 个条目的首行 `Score`。列表取值和拆分节点自动生成。请确保镜像和行下标有效，导出器不会为缺失的记录填默认值。
- **写入镜像**：提供含当前镜像模板的参考实体图后，可在玩家实体上用 `setCustomVariable` 整体设置 `2_mirror_1`。例如 `{主键:17, 数据内容:[{Score:42}]}`，成员名和行数按启用模板核对。可用 `{fromResult:'mirrors', index:0}` 复制整份结果，也可用 `{makeStruct:{主键:17, 数据内容:{fromResult:'mirrors', index:0, entry:2}}}` 复制第 2 个条目的所有行并指定新主键。后者会重建整份镜像，未指定的条目使用默认值。来源与目标的存档结构体须一致，来源行数上限不能超过目标。多行、空列表和回调复制仍需真机验证。
- **本局主键**：先初始化，再用 `{fromVariable:{entityType:'PlayerSelf', name:'2_mirror_1', field:'主键'}}` 读取，或用 `{kind:'modifyStruct', entityType:'PlayerSelf', name:'2_mirror_1', field:'主键', value:18}` 修改。当前仅支持主键。参考图须携带对应拆分或修改节点的定义，无须预接这些节点。
- **玩家通知**：提供含对应基础结构体及配套节点附件的参考实体图即可。可通过绑定发送或领取节点取得这份参考图。发送支持固定内容、`makeStruct` 和直接转发同类型内容（例如 `{fromResult:'contents', index:0}`），目标凭证可取参局玩家。发送结果节点仅提供事件名和结果枚举；读取发送结果的 `configId` 时，从本图同名发送动作提取唯一的目标配置 ID，须避免跨图复用事件名。
- **领取通知**：按结构体匹配，可接事件名、配置 ID、领取玩家、发送者列表和单个发送者。`count` 取发送者列表长度；`{fromResult:'contents', index:0, field:'Text'}` 读取首条内容的 `Text`。通知模板本身仍需在目标工程引用已有基础结构体，发送和请求均需映射配置 ID。试玩池中的凭证、镜像数据和收件箱不导出。引用结构体的附件来自参考图，不能仅凭模拟器配置生成。
- **玩家凭证**：可用凭证列表变量或好友回调结果请求昵称和指定玩家镜像。固定列表按试玩玩家绑定的座位逐项生成实体查询、凭证查询和列表拼装；不写入试玩凭证，没有座位时停止导出。单凭证变化可用 `fromEvent`，列表变化后请用 `fromVariable` 读取当前列表。
- **昵称字典**：将 `{fromResult:'nicknames'}` 写入 `Dict`（`keyType:'PlayerCredential'`、`valueType:'String'`）。`fromVariable` 和 `setCustomVariable` 可用 `key:{fromPlayer:{entityType:'Player1',field:'credential'}}` 查询或更新单项。原生按键修改通过引用进行，建议用 `notify:false`；不要依赖它触发变量变化事件。未绑定结构体的镜像回调仍只能读取事件名。
- **7.3 原生类型**：凭证及其列表变体 23、24，写入 3806/3807，读取 3882/3883，变化 3844/3845，拼装列表 3929。昵称字典写入 3827、读取 3903、按键查值 4232、更新 4178。后七种节点的引脚已与 PC 原生存档样本比对，未做在线收发验证。回归见 `studio/test/server-gia.test.mjs`。
- **导入前保存工作**：7.3 PC 原生编辑器提示导入会清空撤销／还原历史。测试图 `QX73_Server_Full` 导入保存后保留 39 节点、41 连线。已绑定的 `QX73_Mirror_Row` 回读保留 13 节点、14 连线、21 附件，全部连线端点一致，原生编辑器显示 `Score` 接到 `QX73_ScoreValue`。`QX73_Notice_Read` 回读保留 13 节点、16 连线、10 附件，端点一致；原生编辑器已检查发送者列表和 `Text`、`Score` 的连接。这三张图未验证信号重绑定、挂载执行或在线请求。
- **写入图回读**：7.3 PC 测试档转存 `QX73_Write` 并在主界面保存后，回读保留 6 节点、5 条连线、2 组类型绑定。全部连线端点与导出一致；主键 17、`Score` 42、变量名 `2_mirror_1` 和拼装列表的 101 个引脚均保留。导入后需手动启用镜像模板，将图挂到玩家实体。读取玩家自身的 `2_mirror_1` 前须先用设置自定义变量节点初始化。
- **单人试玩**：7.3 PC 在玩家模板上挂载 `QX73_Write`，启用镜像模板且不指定试玩镜像数据。原生编辑器补接读取、拆分和修改后，日志记录 10 个节点执行，`2_mirror_1` 读回值与写入值一致（主键 17、单行 `Score = 42`），拆分输出和修改输入均为 17。导出器生成的三组类型签名与原生样本逐字节一致，读、拆、改引脚及来源节点类型一致。未验证更换主键后的读回或离场持久化。
- **清理试导入的结构体**：先移除测试图和关联模板，确认没有其他引用后再删除临时结构体。核对高级数据管理中所有待应用的改动，执行「全部应用」并保存。7.3 PC 测试档中，列表清空后仅保存仍保留结构体定义；应用并保存后定义和目录引用消失，内部配套节点记录仍可能保留。
- 协议参考：[genshin-ts fc2d38c](https://github.com/josStorer/genshin-ts/tree/fc2d38c77b3f383f7c26879dddcdeacda810148e/src) 的 `gia.proto`、`node_pin_records.ts`、`concrete_map.ts`、`ir_to_gia_transform` 及 `injector/signal_nodes.ts`；对照 [rust2genshin 20e77a9](https://github.com/mzverse/rust2genshin/blob/20e77a9c79c690b3d75a4ad27036c971b46db17a/core/proto/asset.proto)。此入口不支持把节点图反向导入为模拟器规则。

工程使用[模板引用控件](docs/control-support.md#模板引用-gia-导入)时，导出器按原生格式写入目标模板 GUID。建议把引用与目标模板一起导出，转存后核对引用是否指向对应模板。

以上描述当前模拟器的导出与读取行为，不保证任意 GIA 无损往返或游戏导入结果。导入千星沙箱后核对实际脚本映射、挂载与控件索引，并查看导出警告。相关实现为 `exportGia`、`exportCombinedGia`、`exportScriptGia` 和 `withScriptMounts`。

验证入口为 `test/scripts.test.mjs`、`test/partial-export.test.mjs` 和 `test/gia-loss-warnings.test.mjs`，检查整合包还原、脚本挂载、所选子树与源码损失提示；证据范围为源码核对及模拟器合成回归（`evidence_source=observed`、运行端 `simulator`、`device_status=not_required`），不新增游戏真机通过结论。

## 试玩场景与文字对齐

Runtime 保留 Lua `EnumItem` 身份，`play/session.js` 在 scene/paint 边界投影为枚举 `Name`，并纳入增量指纹；PNG/Pixi 消费同一表示。`test/text-alignment.test.mjs` 验证 Lua 赋值、几何、PNG 字形位置和 Pixi anchor，不证明游戏精确字形。

## 图片填充渲染边界

先在图片模板打开「按进度填充」。关闭时 Lua 仍能写入、读回进度，但试玩和试玩 PNG 显示整图。开启时按 `fillType`、方向和 `fillAmount` 裁切。`SetFillHorizontal`、`SetFillVertical`、`SetFillRadial90`、`SetFillRadial180`、`SetFillRadial360` 和字段赋值共用此路径，`fillAmount` 可以用 Tween 变化。`0` 不画图片，`1` 显示整图，`SetFillUnused()` 取消进度裁切。2026-12-07 PC 真机对照中，从关闭填充的 `100001` 图片模板实例化并换成 `100006`，调用 `SetFillRadial360(Top, 0.25)` 后读回 `0.25`，画面仍是整圈。完整工作区证据见 `probes/sibling-order-20260928/rain-layer-probe/README.md`。

径向效果与 [Miliastra-image-editor-webui 的 `maskPreview.ts`](https://github.com/duduk233/Miliastra-image-editor-webui/blob/main/frontend/src/maskPreview.ts) 对齐：90° 从所选角、180° 从所选边的中点、360° 从图片中心朝所选边开始，均顺时针。`play/image-fill.js` 先在归一化图片坐标求裁切区域，再按宽高拉伸；编辑画布、编辑器 PNG、试玩 Pixi 与试玩 PNG 共用。2026-12-05 对齐了用户 Radial90 左下起点 50% 真机对照支持的尺寸行为：拉宽图片时分界随对角线变化。旧版直接用像素角度，非正方形图片会偏离此规则。填充随图片变换，只裁图片本身，不改变子控件、点击范围或遮罩轮廓。编辑画布不执行 Lua，按 Authoring 的 `enableFill` 与参数显示。

GIA 按填充类型分别读写水平、垂直、90°、180°/360° 的方向槽（503/504/506/507），避免导入 Top 起点后回退成 Bottom。已知方向支持 JSON 重载及修改后导出；未知原始方向值保留，明确修改方向才替换。完整导入回归同时修复了编辑画布和编辑器 PNG 的径向裁切遗漏。

TORDER-01 同日六行原生端回传补充了 Radial180 Top 25%、Radial360 Top 13% 的非等比分界测量，并观察到 106030 在 190×70、Radial90 左下 37% 下的 Basic/Stretch 差异与整控件填充边界。原图和数据在完整知识工作区 `probes/transform-order-20261205/`；客户端版本与设备未另行注明。其它进度/起点及切片边界沿用同一预览策略，不由这些样本穷尽证明。

回归：`test/image-fill.test.mjs` 在 Lua VM 中调用填充、变更起点、驱动 Tween，检查增量、非等比尺寸与编辑/试玩 PNG、Pixi；`test/gia-observed-fields.test.mjs` 使用独立字节覆盖方向导入、重载、原始值保留和编辑后导出；`web/test/image-mask-browser.test.mjs` 在 Edge 验证 DOM 图元/素材裁切、只改起点、WebGL 裁切、拉伸素材和反向遮罩组合。结果为 `observed / simulator`，真机范围以上述样本为准。父子变换、嵌套蒙版与 Pixel 羽化的同次回传见[控件支持说明](docs/control-support.md#图片遮罩与羽化)。

## 浏览器图形缓存

<a id="试玩轮询与增量更新2026-11-07"></a>
### 试玩轮询与增量更新

**页面驱动时钟（2026-11-24 起）**：`play/browser-session.js` 在页面可见且处于试玩视图时，每到期的一次显示刷新（`requestAnimationFrame`）发一个 `frame`。Worker 以两次刷新的实测间隔为 dt 推进一次 Lua，再返回场景增量。这样做与 Unity `Update` 和真机 `OnUpdate(dt)` 的方式一致：每个 Lua 帧正好显示一次；页面卡顿时只增大下一帧的 dt，不补发多步。
- dt 上限为 1/3 秒，取 Unity `maximumDeltaTime` 的默认值。这是模拟器策略，真机上限未知。
- 同一时刻只保留一个在途帧请求。
- 目标 30/60 FPS 按截止时间落到最近一次刷新，最多提前 4 ms，因此高刷新率屏上的平均帧率不会因取整而下降。
- 旧 generation 的结果不能覆盖新会话。
- 此前的做法是“Worker 定时器加浏览器定时轮询”：Windows 上 Node 的 33 ms 定时器约 47 ms 才触发一次，与浏览器的 33 ms 轮询互相采样。在 flappy 上实测，约 27% 的画面更新推进了 0 帧或 2 帧。

**驱动权**（`host/worker.js` 中的租约）：同一试玩同时只有一个页面驱动。
- 页面带自己的 `driverId` 调用 `start`、`device` 或 `attach` 即可接管。不带 `driverId` 的工具调用 `start`、`device`、`step` 或 `runCase` 也会接管。
- 失去驱动权的页面，后续发往原 Worker 的输入、帧、观察、回放和停止请求返回 `{ preempted: true }`。页面提示「AI或其他进程开启了试玩，本试玩自动退出」。旧页面断开连接不会把被拒绝的停止请求变成强制退出。
- 新页面 `attach` 或工具 `step` 接管时，Worker 在原视角释放旧页面未结清的输入，顺序和范围见[浏览器策略](docs/browser-input.md#浏览器策略)。若工具在页面仍有按住的键或指针时换到另一位玩家，先释放旧玩家的输入并撤销页面驱动权，防止迟到的松手影响新玩家。网页自身换人会先排空队列并继续驱动。
- 工具的观察与输入（`get`、截图、`key`、`pointer`、`click`）不改变驱动权。
- 嵌入式试玩的父页面停止时也带上 iframe 的 `driverId`。

**后台**：页面隐藏或离开试玩视图时发送 `release`，Lua 改由 Worker 定时器继续推进；页面超过 1 秒没有发帧（崩溃或冻结）时同样交回 Worker。这与 PC 客户端在后台照常运行一致，依据见完整工作区 `knowledge/fact.md` 的 BGTICK 条。隐藏期间页面每分钟发一次 `release` 心跳，避免 Web 编辑器把无请求超过 15 分钟的 Worker 当作闲置清理；心跳同时让被抢占的隐藏页面得知已被接管。页面回到前台后，首帧 dt 为一个目标帧间隔，Worker 已经推进的时间不会重复计入。没有页面驱动时，工具调用 `get` 会先把 Worker 时钟追到当前时间。

1 秒从 Worker 发出页面开局、接管、显示帧、切换视角或回放的成功响应后算起。创建控件、执行 Lua、复演和复制场景的耗时不应让正在等待响应的页面提前交出时钟。`get`、截图和历史查询不续期。工具在实时模式下替换一局时，后台计时也从返回的终点重新开始，清掉上一局不足一帧的余量。见[受控时钟测试](test/play-driver.test.mjs)。

**回放上下文**：用例保存初始视角 `initialViewPlayerIndex`、人数、画布、按键图标设备、语言、初始玩家存档及供视频导出使用的时长 `duration`。旧用例缺视角时从玩家 1 开始。时间与回调批次见[按更新复演](#按更新复演)。

`play/session.js` 的 `tree-v1` revision 只随场景实际变化推进；每个查看端传自己的 `sceneRev`，静止场景返回同版本空增量。缓存只存当前节点及有界变更 ID 历史（最多120次变更、累计10,000个ID），跨版本合并为当前 `changed` / `removed`。首次、过旧/未来版本或切换玩家返回完整 `reset`。浏览器同时传 `sceneSessionId`（快照中的 `audio.sessionId` 标识整局试玩），Worker 重建后标识不匹配即重置，避免跨局同号；只传 revision 的调用者须在新局主动读取完整场景。响应与缓存隔离，多个查看端互不消耗增量。

`compact` 默认截取客户端日志、操作历史和服务端信号/日志尾部各 100 条，可用 `logLimit` 单独调整日志返回条数。`historyCount` 给出从开局到当前的输入事件总数，完整输入由 `history` 或 `saveCase` 读取。每个客户端日志、服务端日志、收发信号记录和异步结果各保留最新 1000 条。待投递消息与录制的回放输入独立保存。服务端 `snapshot({ historyLimit })` 默认读取保留的记录，0 返回空历史。

`playGet(options)` 和 Worker 的 `get` 支持按需读取：

- `{ logsOnly: true }` 只返回 `running`、`paused`、`frame`、`time`、`mountError`、`logs`、`serverLogs`，支持 `compact: true, logLimit: 20`。不与 `inspect`、`view`、`paint`、`probe` 或控件筛选同时使用。
- `{ controlIds: [12], controlNames: ['开始'], outlines: true }` 返回扁平 `controls`。两个数组可单独使用。先按树顺序收集全部精确同名控件，再按请求顺序追加运行时数字 ID，去重并跳过未命中项。名称查询遍历当前树；ID 查询直接定位。仅计算匹配控件和祖先的布局，每项 `children: []`，不展开后代。`inspect: true` 会额外返回完整 `tree`。
- `{ controlNames: ['开始', '返回'], firstPerName: true }` 对每个名称只取树顺序中的首个匹配项，全部找到后停止遍历。显式指定的 ID 仍会返回。回放器按此规则合并同帧的普通控件断言，仅在 Lua 动态查询或比较子树等场景读取整树。
- `visible` 只看控件自身，`activeInHierarchy` 检查自身与祖先是否都激活，`visibleInHierarchy` 再检查这条路径是否都可见。后者不包含遮挡、裁切、透明度和射线判定。例如隐藏 `PicRef` 后，子项 `Pic` 可以同时为 `visible: true`、`activeInHierarchy: true`、`visibleInHierarchy: false`。扁平 `controls` 和完整 `tree` 使用相同判定。
- `raycastTarget` 记录控件的射线开关，没有该字段时为 `null`。`acceptsPointer` 只按控件类型和自身开关判断是否接收指针。容器另查 `disableCursorEventPassthrough` 和 `showCursor`。要判断指定位置实际选中了谁、谁仍在按住或拖动，请看下方的 `probe`。
- JSON 的 `control` 断言和 Lua 断言里的 `query.control('图片')` 都能查询上述状态、`pressed` 和[图片诊断字段](docs/image-assets.md#缺图诊断)。Lua 查询取首个同名项，JSON 的 `null` 对应 Lua `nil`。有多个同名实例时，先查 `controlNames`，再用 `controlIds` 逐个追踪，JSON 断言用 `id` 指定实例。诊断字段仅供模拟器检查，不能直接写进游戏脚本。

`playGet` 还可附 `probe`，详见[命中与捕获诊断](#命中与捕获诊断)。把快照请求附在输入、接管、单步或开局上时，会先校验 `probe` 的两个有限数值、控件筛选和 `logsOnly` 组合。校验失败保留原局、按下状态和历史。仅返回状态的 `light` 路径和 Studio 的 `observe: false` 不读取这些字段。

`play/pixi-renderer.js` 的视窗裁剪按变动节点及其裁剪依赖更新，不逐帧扫描整棵美术树；父尺寸变化、换父、删除、取消裁剪和扁平回退同步维护依赖。Web预览仅在画布尺寸或容器尺寸变化时重新计算CSS视口，避免每帧读取布局。

普通二维分支的 `matrix` 仍相对父级中心，移动父组不必重发所有子图。对 X/Y 倾转分支，`tree-v1` 额外发送 `projectedMatrix`，表示合成三维变换后在最近二维祖先（或画布）坐标中的面。渲染时只变换各自的面和遮罩，父子树仍管理裁切与层序。祖先的深度变化即使没改变自身投影，也会更新投影改变的后代。几何与真机范围见[旋转投影](docs/control-support.md#xy-旋转投影2026-10-12)。

回归：`test/play-snapshot.test.mjs` 验证多查看端、历史预算和截取前不复制；帧驱动、后台交接与抢占见 `test/browser-session.test.mjs`、`test/play-driver.test.mjs`，裁剪复用见 `test/pixi-cache.test.mjs`，浏览器视口见 `web/test/key-input-browser.test.mjs`。性能对照保存在完整工作区 `probes/browser-play-performance-20261107/`：观察的是画面提交率，受传输链路和图形后端影响，不等于显示器呈现帧率；初始化和大组恢复仍可能有尖峰。

<a id="2026-10-18-高频文字更新与缓存残留16"></a>
### 文字更新与资源释放

普通 HUD 原位更新 Text；只有尺寸、底色、裁切等几何变化才重建视觉对象。销毁释放自有 TextStyle，沿 Pixi 引用计数回收纹理，仅清除已失效文字键；不能递归销毁共享图片或池化纹理。

回归入口为 `test/pixi-cache.test.mjs` 与 `web/test/text-churn-browser.test.mjs`，验证文字更新资源复用、隐藏恢复与跨局释放。[#16](https://github.com/duduk233/miliastra-beyond-simulator/issues/16) 的 macOS 原工程、能耗与报告者纹理未释放路径未复现。

清理依赖锁定的 Pixi8.20 内部表，升级时运行上述浏览器回归。

<a id="2026-09-09-复发后的圆形绘制修复"></a>
<a id="2026-09-24-非正方形图元尺寸一致性"></a>
### 圆形纹理与图元尺寸

无填充圆形使用分辨率分档共享纹理/Sprite；删除实例不销毁共享纹理，Graphics 形状与遮罩释放自有 context。圆形/圆环按控件宽高分别生成椭圆，而非 `min(宽,高)` 正圆；填充圆形及圆环使用 ellipse。这是代理图元策略，不推定官方素材拉伸语义；历史黑三角的底层 GPU 触发条件未唯一定位。

回归：`test/pixi-circle.test.mjs`、`test/pixi-cache.test.mjs`、`test/primitive-stretch.test.mjs`，覆盖资源释放、非正方形双轴尺寸及旋转。浏览器渲染检查为 `observed / simulator / not_required`；更新后须重建实际使用的 Web/DSH 宿主、重启并刷新页面，重开 Lua 游戏不会替换渲染代码。

## 按更新复演

`history.case` 和 `saveCase` 可保存每次更新的 `updateDts` 和每条输入的 `update`。先确认由谁开局：

- **Web 和 DSH 试玩页**通过 `createPlaySession.start()` 或 `device()` 开局时默认记录。切换 FPS 保留已有记录；页面重新连接的 `attach` 沿用原局设置。自定义页面可在开局时传 `recordUpdates:false`。
- **Studio 或工具**直接启动时默认只记事件时间，复演按固定步长推进。需要逐次记录时给 `playStart` 或工具 `start`、`device` 传 `recordUpdates:true`。切设备会重开一局。工具直接启动的游戏由网页接管后，不能补回开局以来未记录的步长。
- **开局参数**：共享宿主按即将载入的工程校验 `canvasId`、`playerCount`、`viewPlayerIndex`、`keyHintDevice` 和 `recordUpdates`，并检查时钟和帧率。参数被拒绝时，原玩家进度不提前写盘，原局的拖动、录制和历史保留。`device` 沿用宿主时钟与帧率；要沿用人数等临时设置请重新传入。直接调用 Studio 重开时保留画布、人数覆盖及有效的视角，直至 `playStop()`。

有真机记录时，把脚本实际收到的按放和 `OnUpdate(dt)` 整理成如下 `case`，交给 `runCase` 或[视频导出](docs/play-video.md)。

```json
{
  "canvasId": "pc-16-9",
  "updateDts": [0.016, 0.017, 0, 0.018],
  "events": [
    { "kind": "key", "update": 0, "key": "KeyboardJumpKeyDown" },
    { "kind": "key", "update": 2, "key": "KeyboardJumpKeyUp" },
    { "kind": "pointer", "update": 3, "type": "click", "x": 800, "y": 450, "primaryAction": true }
  ],
  "asserts": [{ "kind": "hit", "update": 4, "x": 800, "y": 450, "equals": "预设按钮", "cursorEnabled": true }]
}
```

- `update:N` 表示已经完成 N 次更新，尚未执行第 N+1 次。0 为启动后第一次更新前。相同序号的事件依原顺序执行，随后检查该批断言。例中 `update:2` 和 `3` 同为 0.033 秒，中间仍执行一次 `dt=0` 的更新。
- `updateDts` 是非负有限秒数数组，给出时完整执行到数组尾部，包含最后一次操作之后的空闲更新。超出采样范围或同时指定的 `t`／`at` 与 `update` 冲突会报错。省略数组则按 `update × dt`，默认 `dt=1/30`。需要序号时请用 `events`、`asserts`，不使用 `queue` 简写。
- 只给 `t`（事件）或 `at`（断言）时，落在首个达到该时间的更新。旧用例默认保留原时间；`runCase` 传 `recordUpdates:true` 或用例含 `update`、`updateDts` 时，保存实际投递批次与运行时逐次累加的时间。长局重新保存时用同一累加值，避免 `update × dt` 的浮点误差积累。外部用例同时指定时间与序号时容差仍为 `1e-9` 秒。遇首个失败断言中止，继续操作时历史只接续已经执行的部分。
- `runCase` 的 `snapshot` 返回实际结束时的 `time`、`frame`、`paused`、画布编号和尺寸，以及客户端日志与服务端状态。只读 Web 预览据此更新试玩摘要；读取 `history`、`saveCase` 或 `serverGet` 不会重置摘要。
- **停在指定更新**：`studio.playRunCase(spec, { stopAtUpdate: 2 })` 或工具 `runCase { case: spec, stopAtUpdate: 2 }`。上例会在抬起跳跃键、尚未执行零时长更新时暂停。可选 0 至 `lastUpdate` 的整数。上限是 `updateDts.length`，没有该数组时取最后一条输入或断言的更新序号，空用例为 0。检查完目标批次才停，若更早出现失败则停在失败处。报告返回 `stoppedAtUpdate` 和 `lastUpdate`；`passed:null` 表示只跑了前段，`false` 表示遇到失败，`true` 表示整段通过。指定停点时自动记录实际更新，暂停不写入输入序列。原用例保持完整；本局历史只有已执行部分。继续或单步会走当前局，要检查原用例的后续动作，请从头回放到下一个停点。
- 旧式步骤数组与 `{queue:[...]}` 未指定人数时都从单人局开始。多人用例用 `playerCount` 和 `initialViewPlayerIndex` 指定起点；工具调用层可用 `args.viewPlayerIndex` 覆盖初始视角。人数和视角接受整数或对应的数字字符串，范围分别为 1–16 和 1–玩家人数。不能用布尔值或数组代替。
- `runCase` 在独立的一局中处理事件，拿到报告后切到对应的结束状态，包括 `passed:false` 的首个失败断言。若参数无效或执行抛错，例如单人局中途切到玩家 2，则保留原局、按住的输入和录制。执行期间两局可同时占用内存。Worker 超时或进程终止无法恢复内存状态。
- [共享宿主](host/controller.js)默认给一次 `runCase` 请求 8 秒墙钟时间，包括完整复演与断言。出现 `play worker timed out` 时，先保存工程和用例，在单独进程中复核。耗时较长的离线复核可在启动宿主前为该进程设置 `QXQY_PLAY_TIMEOUT_MS`，例如 `30000`。这个值也会影响普通试玩请求，截图和存档导出另有限时。
- 逐次记录随更新次数增长，普通快照不携带整个 `updateDts` 数组。长局建议只填写 `update`，由用例时钟补出 `at`。例如 60 Hz 运行 108,000 次更新，定步用例的时间是 1800 秒，运行时逐次累加得到 1799.9999999986917 秒。在固定步长回放的停点从检查面板向原用例追加断言，使用前者；用 `playSaveCase({asserts:spec.asserts})` 把原断言和本局更新历史一起保存，已复演部分的精确定步时间会转为后者。显式提供 `updateDts` 时始终按所给数组校验。大用例还受宿主请求大小、超时与[视频导出限制](docs/play-video.md#精度和限制)约束。
- 浏览器的实际输入记录描述到达模拟器的事件。未记录真机回调时，不能用操作系统发送次数反推游戏实收次数。完整工作区 `probes/tide-input-73-20261227/transfer/callbacks.mjs` 给出键鼠探针和游戏复演示例。实现入口为 `autotest/clock.js`、`autotest/runner.js` 与 `index.js`。

### 在试玩页交换回放用例

打开对应工程，进入「试玩 → 日志 → 自动测用例」。Web 和 DSH 使用同一个[用例面板](play/case-controls.js)。

- **录本局**：编辑框留空或填断言 JSON 数组，再点「保存用例」。当前窗口会保留这次保存时的输入和更新。点「下载 JSON」把用例写成 `play.case.json`，关窗前记得下载。文件可能含初始玩家进度，分享前检查 `initialPlayerSaves`。游戏工程另存。
- **复演文件**：点「导入 JSON」选文件，或把上例这样的对象粘贴进编辑框。导入要求 `events` 数组，可为空；可带 `asserts`、`updateDts` 等字段。若指定格式与版本，应为 `qxqy-autotest` 和 `1`。文件上限 48 MiB，实际请求还受宿主限制。若导入时 JSON、事件或时钟校验失败，保留原用例及本局。项目内的控件、玩家和脚本仍在运行时检验。只运行来源可信的用例，Lua 断言会在回放及视频导出时执行。
- **修改**：完整对象使用自己的输入，点「加入回放断言」会追加到其 `asserts`，不会改写文件。编辑后重新保存或直接回放；导出视频前请先保存。清空编辑框再点「保存用例」可改用本局历史。旧式 `queue` 和步骤数组可先通过工具复演，再用 `saveCase` 提取事件形式。
- **定位一次操作**：在「停在更新」填要查看的序号，再点「回放用例」。报告出现后，从日志页直接点底部「检查控件」，可看到当时的指针和捕获对象。也可以[搜索图片并追加字段断言](docs/image-assets.md#试玩时检查换图)。改填另一序号再回放即可对照。清空序号回放整段。下载与导出视频均沿用已选完整用例。
- **检查失败点**：若断言失败，页面暂停在首次失败的更新，显示期望值和实际值。`hit.cursor` 会定位到首个不符的字段，例如 `hit.cursor.dragging`。`control` 失败时结果附带 `control:{id,name,field}`，控件不存在或字段缺失分别标记 `missing:"control"`、`missing:"field"`，与正常的 `null` 值区分。日志和视频使用同样的定位方式。已保存用例保留完整操作序列；本局历史截至失败点。工具回放未指定停点时沿用工具自己的时钟。

## 命中与捕获诊断

`playGet({ inspect:true, outlines:true, probe:{ x:800, y:450 } })` 返回投影边界和输入命中栈。`probe` 以画布左下角为原点，查询本身不会移动或点击。

- `probe.target` 是该点按布局和射线规则选出的首项，`targetName/targetId` 指向按钮状态图归一化后的接收者。`stack` 给出覆盖该点的控件与原因，遮挡与像素透明度无关。
- `probe.cursor` 是当前玩家的指针状态。`enabledBy` 给出一个开启常驻光标的激活容器及其父项，`enabled=false` 时为空。`x/y` 为当前光标，`hover` 为悬停对象，`press` 为正在按住的起点，`downId` 是最初目标 ID，`capture` 为现在会接续该次操作的对象，`dragging`、`scroll` 表示拖动状态和滚动视窗。三者 `target`、`hover`、`capture` 可以不同。
- 开启逐次记录时，`probe.update` 给出检查时已完成的更新次数。`inspect:true` 在 `tree` 同级直接给出 `cursor` 和可用的 `update`，不需要指定探测点。试玩页进入检查模式时先释放本页的输入，再暂停。面板显示常驻光标来源、指针位置和按下点；点「悬停」「捕获」「滚动视窗」可定位相应控件。工具或回放保留的按下仍能检查。查本页刚才的拖动可看[录制帧](docs/play-video.md#帧状态与对比)。
- 「加入回放断言」默认记录目标名、坐标、时刻、光标开关及可用的更新序号。若检查树中还有同名控件，即使它在别处或已隐藏，标题也会显示接收者编号并把 `targetId` 记入 `hit.id`。实例创建顺序改变时请复核编号；只核对名称可删除 `id`。勾选「同时检查指针状态」会保存该次 `probe.cursor`。断言检查同一更新的全部输入执行后的状态；要单独检查拖出和松手，需在两次操作之间推进一次更新。
- `hit` 的 `equals` 传目标名或 `null`，可用 `id` 消除重名。只传这些字段时结果保持名称或 `null`。传 `cursorEnabled` 或 `cursor` 时，`actual` / `expected` 返回带 `target` 和所选检查项的对象。光标关闭时仍可查到几何目标；已有捕获仍可能完成松手。见[光标捕获与结算](docs/control-support.md#光标捕获与结算)。
- `cursor` 可只写关心的字段。`hover`、`capture`、`scroll`、`enabledBy` 可检查 `id`（正整数）、`name`、`activeInHierarchy`，`enabledBy.parent` 也可检查这三项。`press` 可检查 `x/y`。期望没有对象或没有 `downId` 时明确写 `null`。省略的字段不检查，空对象、未知字段、类型不对或 `cursor.enabled` 与 `cursorEnabled` 冲突会报错。跨版本运行时若 ID 可能变化，可只保留名称和操作状态。
- `pointer` 事件与 `hit` 断言的 `x/y` 需要有限数值，允许画布外的真实位置。`null`、空字符串、布尔值和数组会报错，避免把无效输入解释成原点或顶边的点击。浏览器在[布局切换时](docs/browser-input.md)无法换算抬起点，会用上次有效位置取消操作。

下面的用例在默认 PC 模板上从按钮拖到检测区。第 1 次更新后悬停已换，捕获仍在按钮；第 2 次更新后松手，捕获清空。`dt=0` 让两次检查处在同一时刻的不同更新。

```json
{
  "canvasId": "pc-16-9",
  "updateDts": [0.016, 0],
  "events": [
    { "kind": "pointer", "update": 0, "type": "down", "x": 800, "y": 450 },
    { "kind": "pointer", "update": 1, "type": "move", "x": 500, "y": 590 },
    { "kind": "pointer", "update": 2, "type": "up", "x": 500, "y": 590 }
  ],
  "asserts": [
    { "kind": "hit", "update": 1, "x": 500, "y": 590, "equals": "光标检测区域",
      "cursor": { "hover": { "name": "光标检测区域" }, "capture": { "name": "预设按钮" }, "dragging": true, "press": { "x": 800, "y": 450 } } },
    { "kind": "hit", "update": 2, "x": 500, "y": 590, "equals": "光标检测区域",
      "cursor": { "capture": null, "dragging": false, "press": null } }
  ]
}
```

<a id="2026-10-11-客户端资产编号修复"></a>
## 客户端资产编号

`Info.index` 是资产登记编号，与控件GUID、类型和层序不同。`gia/asset-indices.js` 为新模板根和子控件登记持久 `giaInfoIndex`，`meta.giaNextAssetIndex` 保存高水位；排序、换父级、删除不重编号或复用。无现存编号时从2开始，1留给服务端组，这是模拟器分配策略。

- 旧JSON先保留合法编号，再一次性补缺。无创建历史时按保存树序登记，保留GUID、Lua和属性。
- 未标编号格式版本，且满足独立根共号、每种类型单号、编号组类型一致、无authoring新身份时，才识别旧类型兜底模式。保留每组第一份，从高水位且不低于13补号；保存 `giaAssetIndexSchemaVersion=1` 后不重复迁移。
- 原生模板/子实例合法共号保留；歧义来源不猜改，当前authoring错误不按旧数据迁移。独立和整合导出均校验模板森林、新资产身份和独立根共号。

证据：2026-10-11 用户确认编号补丁恢复官方编辑器属性面板，见完整工作区 `knowledge/ui/05_验证与不确定性.md` §13。`test/gia-asset-indices.test.mjs` 用独立合成 wire 覆盖新增、高水位、原生共号、旧类型迁移与原子性，不等于所有新导出包均经真机回验。层序与批量 GUID 校准见 [客户端模板层序](docs/client-template-order.md)。
