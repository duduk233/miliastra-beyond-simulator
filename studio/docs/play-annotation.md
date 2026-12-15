# 试玩截图批注

上级：[Studio](../README.md#专题树)。

试玩页的「批注」先暂停当前帧，再通过一次 `capture` 请求取得同一帧的 PNG、运行控件树和 `tree-v1` 场景。批注层据此提供点选、框选、箭头位移和文字说明，并生成可复制给 AI 的提示词。实现入口为 `play/annotation.js`，页面接入在 `dsh-plugin/lib/play.html`，Web 静态文件由 `scripts/build.mjs web` 生成。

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
- **箭头**：记录起点、终点和 `deltaCanvas`；按目标父级世界矩阵反算 `deltaLocal` 和 `suggestedAnchoredPosition`。
- 坐标统一为画布像素、原点左下、`x` 向右、`y` 向上，不受浏览器缩放影响。
- 文本批注直接在画布内的浮动输入框编辑；失去选中后显示为画布气泡，点击气泡可继续编辑。
- 工具按钮位于顶部操作栏，默认使用框选；右侧保留批注列表、目标控件、提示词和截图预览。
- 提示词默认直接显示在右侧，同时输出 Markdown 和 `qxqy-play-annotation-v1` JSON 块。
- 「复制 PNG」只写系统剪贴板，不自动下载；失败时提示检查权限。右侧截图缩略图支持右键另存为 PNG。

## 提示词边界

提示词会显式提醒：`instantiated:true` 是运行期实例，不能按运行期 Id 或 `authoringId` 直接修改，应定位模板 `prefabId` 或 Lua 创建代码。箭头位移是意图和建议值；父级缩放、旋转或 Grid 滚动偏移仍需 AI 读取 `inspector.fields` 后复核。

## 验证

- `test/annotation.test.mjs`：父子矩阵命中和位移反算、提示词字段。
- `mcp/test/protocol.test.mjs`：截图工具 `inspect:true` 同帧返回运行树。
- 浏览器侧检查：框选/点选/箭头、候选切换、画布内文本、提示词和返回后恢复运行。
