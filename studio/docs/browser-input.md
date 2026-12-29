# 浏览器键位与指针输入

上级：[Studio](../README.md#专题树)。

Web 预览、Web 编辑器试玩及 DSH 共用试玩页提供「键位」开关（短标签「键位：开／关」，完整说明见按钮提示）。默认开启，当前页面内重开试玩保留开关，刷新页面恢复默认；开关不保存进工程、不修改 Lua 监听器。

开启时，把下表的键鼠绑定转为 `Enum.KeyEventType` 对应的 Down / Up。关闭时停止这层转发，普通光标点击、拖拽、滚轮仍有效；MCP 的显式 `key` 输入不受浏览器开关影响。

## 默认绑定与依据

| 绑定 | 默认物理键 |
|---|---|
| 奇匠 1–10 | 1–9、0 |
| 奇匠 11–22 | U Z Y G H I O P J K L V |
| 奇匠 23–28 | F5–F10 |
| 奇匠 29–35 | 反引号、减号、等号、左方括号、逗号、句点、斜杠 |
| 奇匠 36–43 | 上、下、左、右、右 Ctrl、右 Shift、Backspace、CapsLock |
| 移动／行走切换 | W、S、A、D／左 Ctrl |
| 冲刺／跳跃／落下 | 鼠标右键／Space／X |
| 快捷轮盘／交互／普通攻击 | Tab／F／鼠标左键 |
| 角色技能 1–4 | E、Q、R、T |
| 背包／装备／地图 | B、C、M |

前 58 个绑定来自[官方客户端 API](https://kcnote9o8u33.feishu.cn/wiki/QF4qw7SEUig3q6kY0M3cUYYUnsh) 的 `KeyboardKeyCode` / `KeyEventType` 历史本地 rev223 表（加工稿 Git blob `a60c6404d5cbf3b45a3b71f5e740c92c427fbd9e`），`documented / official_document`。完整工作区当前官方来源查 `knowledge/guide/official-sources.md`。

背包 `InventoryKey`、装备 `EquipmentKey`、地图 `MapKey` 的名称来自用户提供的截图。默认键与事件名见第三方 [7.3 Lua 类型定义](https://github.com/haminpants/miliastra-lua-api/blob/f23402e94eb25a51b3a277c9d9844fdfe09bfa60/library/enums/Enum.d.lua#L234-L236)和 [运行时枚举表](https://github.com/jinruion/miliastra-wonderland-plugin/blob/5dc6468c18fd6a6802f0199ed8789a0c93705281/scripts/miliastra/client/runtime/api.json#L1984-L1986)。例如按 B 触发 `KeyboardInventoryKeyDown`，松开触发 `KeyboardInventoryKeyUp`。2026-12-28 核对的[官网 API](https://act.mihoyo.com/ys/ugc/tutorial/detail/mhtakr07vej4) 还未列出这三项。模拟器已验证按下与抬起，真机事件派发待验；原生 GIA 编号见[按键提示图标](control-support.md#按键提示图标2026-11-05)。

与 [PR #12 的作者回传](https://github.com/duduk233/miliastra-beyond-simulator/pull/12#issuecomment-6220495342) 存在已知差异：回传的奇匠33–35为右方括号、反斜杠、逗号，本地文档表为逗号、句点、斜杠。按用户要求采用文档表，不将第三方回传升级为独立真机验证。

## 浏览器策略

- 共 61 个键鼠绑定、122 个 Down/Up 名称；手柄事件独立。
- 字母按实际输入的 ASCII 字母解释，兼容 Colemak/Dvorak；未支持的字母（如 N）不会回落成另一个物理键。数字、标点、左右修饰键按 `KeyboardEvent.code` 区分。组合输入期间不转发。
- 数字输入的浏览器别名：开启 Num Lock 的小键盘 `0–9`，以及没有报告物理键码却给出单个数字的键盘，转发为与主键盘数字行相同的奇匠事件。不把小键盘的导航键当成数字，不新增真机键位。
- 仅试玩输入页面接收；输入框、文本域、下拉框、可编辑内容及工具栏控件保留浏览器交互，日志页不驱动游戏。Web 预览需要先聚焦画布。
- 按住产生一次 Down，释放使用按下时记录的绑定；浏览器自动重复不生成额外 Down。关闭键位响应仅释放键，不中断光标操作。
- 失焦、页面隐藏、切日志/编辑视图、切玩家和解绑时调用 `releaseInputs()`：释放按键、清除待发 Move、取消活动指针并释放 capture。Cancel 排在已发送的 Down 后，结束按下/拖拽但不触发 Click；迟到的 Up/capture 丢失不重复释放。切玩家先完成旧玩家的释放；重建/停止 Worker 则丢弃旧输入。
- 刷新预览时，旧页面可能来不及发送释放。新 `driverId` 通过 `attach` 接管同一局时，Worker 先按原按下顺序释放旧页面仍按住的键，再按最后收到的位置发送一次 `cancel`。两类事件都记入原玩家当前更新的历史，不主动推进或解除暂停。相同页面只交还时钟、工具自己按住的键和指针，以及回放结尾保留的按下都不会被这一步清掉。`cancel` 仍可能触发脚本绑定在 Up 上的动作。
- 从工具栏点回画布时，焦点移入画布会让原输入框触发 `focusout`。此时保留本次按下。拖动中切到日志页后立即保存或回放，页面会先等前一局的按键释放和指针取消送达。用例中的 `cancel` 与实际拖出画布后带区外坐标的 `up` 分开记录。
- 画布宽或高变成零时，忽略无法换算的新按下、移动和滚轮。已有捕获此时松手，按最后有效位置发送 `cancel`，避免无效坐标经过 JSON 变成原点点击。若画布仍有尺寸，框外位置照常发送，实际命中受[画布边界](control-support.md#命中转发视口与图片遮罩的矩形裁切)限制。
- 拖出画布松手时，历史和 `probe.cursor` 保留实际松手点。浏览器随释放捕获而来的 `lostpointercapture` 和 `pointerleave` 不再追加移动。普通悬停移出时仍发一次 `move`，优先使用真实框外坐标；触摸在框内结束等没有框外位置的离开事件才用 `(-1,-1)` 清理悬停。上一局的离开事件不能改变新回放的指针。
- 物理鼠标左右键分别映射普通攻击和冲刺；触屏合成的鼠标事件不映射。只有开启响应时才在画布上屏蔽右键菜单。组合按键时，浏览器可能把第二个按下或倒数第二个松开编码为 `pointermove`。按 `button` 和 `buttons` 还原左键边沿，右键仍按着也能正常结束左键拖动；后续兼容鼠标事件不会重复触发。
- 只对已接收的键阻止浏览器默认操作；操作系统或浏览器保留、未投递到页面的快捷键无法由模拟器接管。

以上是模拟器宿主策略（`device_status=not_required`），不是新增官方输入时序契约。

## 实现与验证

- `play/key-bindings.js`：默认映射；`play/browser-input.js`：键位开关、按住状态、捕获和队列；`play/browser-session.js`：会话、换人和驱动权。
- `studio/test/browser-session.test.mjs`：文档表全部键位与枚举覆盖、真实 Lua 回调、开关、输入焦点、释放、鼠标组合及指针独立性。
- `web/test/key-input-browser.test.mjs`：Chromium 中用 CDP 输入验证拖出画布、组合鼠标键、工具栏焦点、切页取消后立即保存和回放、按住 W 和鼠标拖动时刷新预览。拖动 `HitRef/Hit` 时隐藏引用、停用引用再恢复、停用子项到松手、关闭唯一常驻光标，分别核对悬停、捕获、结算和回放日志。
- `studio/test/play-driver.test.mjs`：接管时的输入归属、工具切玩家、旧页面迟到的请求、无效观察和回放对原局的影响，以及[慢帧期间的时钟归属](../README.md#试玩轮询与增量更新)。
- `web/test/frame-rate-browser.test.mjs`：预览与编辑器的[逐次更新记录](../README.md#按更新复演)、暂停单步、切换 FPS、刷新接管和[命中断言](../README.md#命中与捕获诊断)。内嵌生命周期见 `embedded-play-browser.test.mjs`。

源码更新后重建 Web/DSH 并重启宿主，刷新已打开页面。模拟器测试不证明上述默认表与任意真机版本或用户改键一致。

证据范围为 Windows / Node 22.23.2 / Edge headless 或 Chrome for Testing 159 + SwiftShader，`observed / simulator / not_required`。

<a id="指针请求乱序2026-10-24"></a>
## 输入队列与请求顺序

并发 Pointer 请求可让 DOM 的 down→up 在 Worker 中变为 up→down，按名点击或直接串行 API 通过不能排除此类浏览器传输缺陷。共享 `play/browser-input.js` 将指针、按键、滚轮和取消事件串行发送，以 generation 丢弃旧会话请求。移动在队列空闲时立即发送；前一请求未返回时，连续移动只更新队尾尚未发送的坐标。按下、松手、按键和滚轮划分移动序列，不能跨事件合并。失焦或取消时清除待发的末次移动。

收到真实 Up 后，即使 Down 还在路上、视图随后失去焦点，同一局已接收的事件仍按序发完。此时本地捕获已释放，不会用 `cancel` 替换已完成的拖动。失焦后新按下不进入队列。上述输入用例覆盖延迟 Down、移动、取消和重启。原始时序证据见完整工作区 `probes/browser-pointer-order-20261024/{input-before,input-fixed-user}.json`。这是浏览器传输层结论，不扩大为真机事件时序；缺少 DOM 坐标的其他点击故障不能据此定因。

## 鼠标动作与坐标

开启键位后，鼠标左键用一条 `pointer` 请求携带 `primaryAction:true`。先在该采样点派发 `KeyboardNormalAttackKeyDown/Up`，再处理对应指针边沿。没有先行 `move` 时，动作回调读到的也是该次位置。这样的请求在历史里只占一条。工具和用例默认只发指针；要同时测试动作时在 `down`、`up` 两条上都设置，或使用一次 `click`，不要另发同名 `key`。两种通道在真机上也可能跨更新，已知不同批次时可分别记录动作和指针。

TIDE73 的 `quick` 两次极短点击均为普攻按下、光标 Down、Up、Click 在同次更新，普攻抬起在下一次更新。可在第 N 批发送 `down`（含 `primaryAction:true`）和 `up`（仅指针），第 N+1 批再发 `KeyboardNormalAttackKeyUp`。`enterPress` 三次移动与按下的间隔均小于 0.2 ms，却分别出现跨更新和同更新。仅凭桌面时间无法可靠还原这些分界，浏览器不会主动延后所有短按。

浏览器用实时画布矩形换算左下原点 UI 坐标，拖出画布时保留区外坐标。Worker 的 `pointer` 可用 `origin:"top-left"`，只翻转逻辑位置 Y；从高倍率原图取点要先把两轴除以 `scale`。历史和用例统一使用左下原点。`wheel` 的 `deltaX/deltaY` 使用逻辑单位，正值增加滚动偏移，横向视窗优先取非零 `deltaX`。`type:"recenter"` 只用于重放已知的系统回中坐标，在锁定或等待回中时生效，不产生额外 Move。缺少系统记录时默认取画布中心。见[捕获和光标开关](control-support.md#光标捕获与结算)及[按更新复演](../README.md#按更新复演)。

每个玩家保留一套悬停、按下、滚动和拖动状态，浏览器一次只接收一个活动指针。第二个同时按下的触点不会另开捕获，Lua 事件默认 `touchId=-1`。切到手机画布不会启用双指。`cancel` 可结束已有的 Up、EndDrag，脚本把操作绑到 Up 时需留意取消路径。

证据：Windows 7.3 单人试玩 TIDE73 的鼠标动作、位置和拖拽记录，完整工作区 `probes/tide-input-73-20261227/transfer/`。浏览器组合键和取消路径另以 Chrome 及合成事件验证。单机的按键合并比例、桌面像素距离、系统回中偏移均不作为通用输入规则。

## 手柄支持边界

浏览器未接入实体手柄。工具 `key` 可注入并录制/回放已有 `Controller*Down/Up` 逻辑键，但不会改变 `game.GetDevice()`、写入摇杆值或触发导航；当前宿主没有摇杆输入入口。手柄图标预览仅改变视觉，完整焦点导航、导航滚动和手柄布局试玩未实现，见[控件支持矩阵](control-support.md)。
