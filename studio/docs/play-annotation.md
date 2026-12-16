# 试玩截图批注

上级：[Studio](../README.md#专题树)。

试玩页底部状态栏的「截图批注」先暂停当前帧，再通过一次 `capture` 请求取得同一帧的 PNG、运行控件树和 `tree-v1` 场景。批注层据此提供点选、框选、箭头位移和文字说明，并生成可复制给 AI 的提示词。实现入口为 `play/annotation.js`，页面接入在 `dsh-plugin/lib/play.html`，Web 静态文件由 `scripts/build.mjs web` 生成。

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
- `scene` 用于画面命中；节点 `matrix` 是父级局部矩阵，命中前必须沿 `parent` 链合成世界矩阵。
- `capture` 只观察当前帧，不调用 `step`；批注页进入前暂停，关闭后按进入前状态恢复。
- 同一实现也服务于 `qxqy_studio_play_screenshot { inspect: true }`，但该工具默认不返回 `scene`。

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
