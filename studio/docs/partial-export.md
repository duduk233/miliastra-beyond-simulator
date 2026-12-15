# 单项、部分组合与已改动项 GIA 导出

## 仅已改动项导出

「导出 → 仅已改动项导出」按服务端控件模板、客户端控件模板和 Lua 脚本列出本次新建或打开完整工程后的修改。保存工程和导出不会重置比较起点；重新打开完整存档会重置。切换画布、选择控件或将值改回原样不会产生改动。删除项、空脚本和仅可写入 JSON 的设置列为只读。

默认选中可导出项。分类复选框控制整组，标题切换展开状态，点名称预览单个控件或脚本片段。子控件需要父级定位，因此选中子控件时一并保留祖先，取消已改动的父级会取消依赖它的子项。只写入选中的脚本；目标控件不在包内时需在导入后重新挂载。GIA 交付选中的资产，不会删除目标工程中其他对象。

[新存档预置的模板与引用](control-support.md#模板引用-gia-导入)属于初始内容。仅修改引用时，预览和导出会提示目标模板在所选范围外。首次转存用整合包，后续只导出改动时请核对目标关卡已有对应模板。

Web 与 Desktop 的 `export-list`、`export-preview`、`export` 传 `format: 'gia-changes'`。后两者还需传 `changeIds` 和清单的 `expectedRevision`。`studio/gia/changed-export.js` 在副本上筛选两棵树和脚本，再按实际选中类别使用现有 GIA 编码器。旧工具的 `save-gia` 多文件接口会保留服务端引用的默认客户端模板。

## 界面

- 「UI控件-客户端」选中控件后，点击属性栏底部「导出此控件」，把该控件及其完整子树导出为 GIA。
- 顶部「导出 → 部分组合导出」打开客户端控件勾选列表。点击名称查看当前项独立导出的静态预览；勾选决定最终范围。支持全选、清除、包含脚本开关、取消和 Escape。
- 父子同时选择只保留父节点，子树不会重复写入；输出根顺序沿用编辑器树顺序，不按点击顺序或 GUID 排序。预览和导出不修改原项目的选择、父级、四平台参数、GUID、资产编号或 revision。
- 选中子控件时仅在副本中提升为独立 `UIControlTemplate`，保留四平台局部变换。原父级的缩放、旋转、遮罩和显隐不被烘焙进副本，界面预览与此规则一致；导出说明提示该边界。

## 文件与依赖

复用客户端 GIA 的多 `UIControlTemplate` + 子控件附件结构，不把所有控件塞进服务端树。单项和部分组合均输出一个 `.gia`，不改变原来的全资产导出行为。

默认包含所选子树的挂载脚本及已登记的未挂载模块，脚本映射写入同一 GIA 的附件，GenericSlot 保留挂载；不带其他子树的挂载脚本。取消「包含挂载脚本及未挂载模块」时，副本不写脚本映射和挂载槽。未挂载模块一并包含是宿主策略：不能凭 Lua 字符串可靠静态推断动态 `require`。

已知 `referencedPrefabId` / `itemPrefabId` 指向范围外时提示依赖，不静默勾选额外模板。未知二进制引用保持原样并提示无法判断；Lua 中动态创建的模板也不自动推断。仅登记 path、没有内联 source 的脚本提示核对游戏内文件；导出不执行 Lua、不隐式读盘填充源码。

## 共用 API / AI 工具

Studio 提供：

```js
studio.exportChoices() // 客户端 revision、树顺序的 rows（id / guid / parentId / ancestorIds / 控件数）
studio.exportPreview({ controlIds: ['n1'], includeScripts: true, expectedRevision: revision })
studio.exportData('gia-partial', 'client-control-template', {
  controlIds: ['n1', 'n4'], includeScripts: true, expectedRevision: revision,
})
```

范围中的 ID 是 Authoring `id`，不是名称或数值 GUID；资产固定为客户端模板列表，不受编辑器当前服务端页影响。空数组、未知 ID、错误类型、过期客户端 revision 均拒绝，不回退导出全部。

Web / DSH HTTP 共用 `export-list`、`export-preview`、`export`（`format: 'gia-partial'`，其余参数同上）。其他 `export` 格式继续兼容。

MCP / DSH 工具统一为 `qxqy_studio_export`，动作 `list` / `preview` / `export`，后两项参数放 `args`。MCP 另传 `handle`。`export` 支持已有 `format` / `assetType`；省略 format 为 `gia-partial`，省略 path 返回原有 base64 结果。显式 path 写入工作区内新文件，拒绝路径越界与覆盖已有文件；不会保存工程存档。回执含 `selection` 与 `warnings`，写盘回执另含 `path` / `bytes`。

## 验证边界

`evidence_source=observed`，运行端 `simulator`；界面/选择策略 `device_status=not_required`，新增部分 GIA 的真机导入 `device_status=pending`。沿用已有 GIA 结构不代表新增子树组合已在游戏内验收。

- `studio/test/partial-export.test.mjs`：固定身份与四平台参数、根/兄弟顺序、父子去重、子控件提升、源码/挂载范围、无脚本、失败原子性和旧导出兼容。
- `web/test/partial-export.test.mjs`：真实 HTTP；配置 `QXQY_BROWSER` 后，以生产编辑器验证属性栏单项下载、勾选窗口、红色图元预览、部分组合文件内容和 Escape 取消。
- `mcp/test/protocol.test.mjs`：stdio list / preview / base64 / 工作区写盘及防覆盖/越界。
- `dsh-plugin/test/lifecycle.test.mjs`：同一会话的 AI 工具 list/export 与 HTTP preview，组件重启后工具仍可用。

源码更新后重建 Web/MCP/DSH 并重启宿主；仅刷新新前端而沿用旧后端会报 Unknown editor action。

模拟器证据范围为 Windows x64 / Node22.23.2 / Edge；实际编辑器覆盖下载、勾选、预览缩放、中英文与Escape，仓库外安装覆盖DSH/Web/MCP写盘。安装矩阵见 [分发验收](../../DISTRIBUTION.md#验收入口与证据范围)，这些结论不是当前包重新验收或真机导入证明。
