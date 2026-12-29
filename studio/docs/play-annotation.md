# 试玩截图批注

上级：[Studio](../README.md#专题树)。

试玩页底部状态栏的「截图批注」先暂停当前帧，再通过一次 `capture` 请求取得同一帧的 PNG、运行控件树和 `tree-v1` 场景。批注层据此提供点选、框选、箭头位移和文字说明，并生成可复制给 AI 的提示词。实现入口为 `play/annotation.js`，页面接入在 `dsh-plugin/lib/play.html`，Web 静态文件由 `scripts/build.mjs web` 生成。

## AI 双向批注

1. 试玩时调用 `qxqy_studio_play_screenshot`，传 `inspect:true`。回执含 `captureId`、同帧控件树与 `cursor`，开启逐次记录时另有 `update`。停止试玩后仍可使用这帧，每个工程会话保留最近 3 次检查截图。
2. 调用 `qxqy_studio_play_annotate`，独立 MCP 两次调用都带同一个 `handle`。例如：

```json
{
  "action": "show",
  "captureId": "截图回执中的 ID",
  "annotations": [
    { "type": "box", "targetId": 2, "text": "标题靠近顶部" },
    { "type": "arrow", "targetId": 3, "delta": { "x": 0, "y": 24 }, "text": "建议向上移 24 px" },
    { "type": "point", "at": { "x": 300, "y": 180 }, "text": "这里可以放提示" }
  ]
}
```

优先用运行树数字 `id`；`authoringId` 仅在唯一时可用。自由框选用 `rect:{x,y,w,h}`，箭头可用 `from`、`to` 和 `referenceId`；坐标默认以画布左下角为原点。一次 0–100 条（传空数组 `[]` 可发送空白画面邀请用户圈选），每条文字最多 4000 字符。

**高倍率截图**：截图工具的 `scale` 为 1–2，默认 1。`width/height`、控件树、批注坐标和位移始终使用逻辑画布单位。`pixelWidth/pixelHeight` 表示 PNG 像素数。若从原图左上角量取位置，先将位置和宽高各除以 `coordinates.scale`（省略时为 1），再在该条批注传 `origin:"top-left"`，工具负责翻转纵坐标。举例：1600×900 画布输出 2 倍 PNG，图上 (500,300) 可写为 `{"type":"point","origin":"top-left","at":{"x":250,"y":150}}`，对应画布左下原点的 (250,750)。合成批注图按原 PNG 尺寸绘制。

3. WebMCP 在编辑器内打开批注，已有批注窗口时仅返回新链接。独立 MCP 需要同工作区的 Web 服务，返回完整 `url`；DSH 返回同站相对链接。将链接交给用户，注意其中包含临时访问凭据。批注页显示捕获帧，无须切换当前存档，不接管试玩。
4. 修改后点击「更新批注」，在弹窗中点击「复制回复」，再回到原对话粘贴并发送。回复中包含 `reviewId`，请勿公开分享。浏览器拒绝复制时可手动复制弹窗中的文字。更新不会自动发消息或修改工程。AI 调用同一工具，传 `action:"get"` 和 `reviewId`（可选 `includeImage:true` 同时获取合成批注帧 PNG）读取最近保存的版本。`submitted:false` 表示用户尚未更新过批注。关闭时不会自动保存，多窗口编辑时会阻止覆盖较新的版本。

批注暂存在内存：Web 服务与每个 DSH 工程各保留最近 8 份，重启即失效。切换工程后请重新截图。需长期留存时下载批注 PNG 或复制提示词。

## 数据契约

```jsonc
{
  "data": "PNG base64",
  "tree": [/* controlSnapshot，同 get {inspect:true} */],
  "scene": { "format": "tree-v1", "nodes": [/* ... */] },
  "width": 1600,
  "height": 900,
  "frame": 12,
  "time": 0.4,
  "paused": true
}
```

- `tree` 用于识别控件身份、`authoringId`、`prefabId`、`instantiated` 和当前布局。
- `cursor` 记录拍摄时的[悬停、捕获、按下位置和滚动](../README.md#命中与捕获诊断)。页面进入批注前会释放本页输入；需保留拖动中的状态时，可以用工具按下、移出后立即截取检查帧，再执行松手。`captureId` 用于找回截图，`cursor.capture.id` 才是接收后续指针事件的控件 ID。
- `scene` 用于画面命中；节点 `matrix` 是父级局部矩阵，命中前必须沿 `parent` 链合成世界矩阵。
- `capture` 只观察当前帧，不调用 `step`；批注页进入前暂停，关闭后按进入前状态恢复。
- 同一实现也服务于 `qxqy_studio_play_screenshot { inspect: true }`，但该工具默认不返回 `scene`。
- 回读批注时查看 `state.cursor`、`state.update` 以及 `annotations[].target` 中实际记录的按下态、射线、层级显隐和[图片字段](image-assets.md#缺图诊断)。候选控件和参照控件只提供定位信息。视频帧若 `state.controlsAvailable:false`，请用画布坐标批注，详见[帧状态与对比](play-video.md#帧状态与对比)。

## 批注语义

- **点选**：命中画布点最上层的可见绘制控件，记录 `targetId` 和所有候选。
- **框选**：记录框选矩形，主目标取框内最上层控件，同时保留相交候选供切换。
- 框选或点选后，在选区旁选择「文字」或「箭头」。两种说明共用一条批注，可单独移除箭头。
- 箭头从选区中心或点选处出发，点击落点完成。默认在 14 个屏幕像素内吸附附近控件，可关闭吸附。取消勾选「提示词中注明参照」可保留位移并省略参照控件。按目标父级世界矩阵反算 `deltaLocal` 和 `suggestedAnchoredPosition`。
- 坐标统一为画布像素、原点左下、`x` 向右、`y` 向上，不受浏览器缩放影响。
- 文本批注直接在画布内的浮动输入框编辑；失去选中后显示为画布气泡，点击气泡可继续编辑。
- 右侧「批注」用于选择控件、核对位移。「提示词预览」优先显示修改要求，展开可查看随提示词复制的定位说明和 `qxqy-play-annotation-v1` JSON 数据。
- 顶栏和右键菜单提供「复制批注 PNG」「下载批注 PNG」与「下载原图」。复制和下载的批注图包含编号、选框、点位、箭头和文字，下载文件名为 `qxqy-frame-帧号-annotated.png`。顶栏「复制原图」只将原始截图写入剪贴板。按 Esc 收起菜单。

## 提示词边界

提示词会显式提醒：`instantiated:true` 是运行期实例，不能按运行期 Id 或 `authoringId` 直接修改，应定位模板 `prefabId` 或 Lua 创建代码。箭头位移是意图和建议值；父级缩放、旋转或 Grid 滚动偏移仍需 AI 读取 `inspector.fields` 后复核。

## 验证

- `test/annotation.test.mjs`：父子矩阵命中和位移反算、提示词字段。
- `mcp/test/protocol.test.mjs`：截图工具 `inspect:true` 同帧返回运行树。
- 浏览器侧检查：框选/点选/箭头、候选切换、画布内文本、提示词和返回后恢复运行。
