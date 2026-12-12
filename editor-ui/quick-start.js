import { t } from '../studio/i18n.js'
import { ArrowLeft, ArrowRight, Box, Check, ChevronRight, Download, FolderOpen, Gamepad2, Layers, Package, RefreshCw, ScanLine, X } from 'lucide'
import { createTools } from './tools.js'

export const QUICK_START_ID = 'simulator-guide-v7'
export const quickStartStorageKey = sessionId => `qxqy-quick-start:${QUICK_START_ID}:${sessionId}`

export const QUICK_START_CSS = `
.qxsim-footer .qxsim-quick-button{min-height:28px;padding:4px 10px;border:1px solid color-mix(in srgb,var(--blue) 45%,var(--line));border-radius:6px;color:var(--blue);background:color-mix(in srgb,var(--blue) 8%,var(--panel));font-weight:650;transition:background-color .14s,border-color .14s}.qxsim-footer .qxsim-quick-button:not(:disabled):hover{color:var(--blue);border-color:var(--blue);background:color-mix(in srgb,var(--blue) 15%,var(--panel));text-decoration:none}.qxsim-footer .qxsim-quick-button:not(:disabled):active{background:color-mix(in srgb,var(--blue) 22%,var(--panel))}
.qxsim-modal.qxsim-quick-welcome{width:min(448px,94vw);padding:24px;border-radius:16px;overflow:auto;max-height:92vh}
.qxsim-quick-welcome h2{font-size:20px;margin:12px 0 6px;line-height:1.4}.qxsim-quick-welcome>p{font-size:13px;color:var(--muted);margin:0 0 16px;line-height:1.6}
.qxsim-quick-eyebrow,.qxsim-quick-route,.qxsim-quick-route span,.qxsim-quick-feedback{display:flex;align-items:center;gap:7px}
.qxsim-quick-eyebrow{color:var(--accent);font-size:13px;font-weight:650}.qxsim-quick-route{justify-content:space-between;margin:18px 0;gap:4px;font-size:12px}
.qxsim-quick-route span{flex-direction:column;min-width:0;text-align:center}.qxsim-quick-route span svg{box-sizing:content-box;color:var(--accent);background:var(--tint);padding:10px;border-radius:12px}.qxsim-quick-route>svg{align-self:flex-start;margin-top:12px;color:var(--muted);flex:none}
.qxsim-quick-meter{display:flex;gap:4px;margin:0 0 9px}.qxsim-quick-meter i{flex:1;height:3px;border-radius:2px;background:var(--line)}.qxsim-quick-meter i.done{background:var(--blue)}.qxsim-quick-meter i.current{background:linear-gradient(to right,var(--blue) var(--part),var(--line) var(--part))}
.qxsim-quick-feedback{font-size:12px;font-weight:600;color:var(--accent);margin-top:8px;overflow-wrap:anywhere}.qxsim-quick-feedback svg{flex:none}
.qxsim-quick-layer{position:absolute;inset:0;z-index:20;pointer-events:none;overflow:hidden}.qxsim-quick-shade{position:absolute;inset:0;width:100%;height:100%;fill:#07131c55}.qxsim-quick-spot{position:absolute;border:2px solid var(--blue);border-radius:6px;box-shadow:0 0 0 3px color-mix(in srgb,var(--blue) 22%,transparent);box-sizing:border-box}
.qxsim-quick-guide{position:absolute;box-sizing:border-box;width:310px;max-width:calc(100% - 24px);padding:14px 16px;border:1px solid color-mix(in srgb,var(--blue) 32%,var(--line));border-radius:12px;background:var(--panel);color:var(--text);box-shadow:0 8px 28px #10244624,0 2px 5px #1024460f;pointer-events:auto;font-size:12px;overflow-wrap:anywhere}
.qxsim-quick-guide.external{width:min(456px,calc(100% - 24px));padding:16px 20px;border-top:3px solid var(--blue);box-shadow:0 14px 44px #0004;font-size:13px}.qxsim-quick-context{display:inline-block;margin-bottom:8px;padding:3px 8px;border:1px solid color-mix(in srgb,var(--blue) 45%,var(--line));border-radius:5px;background:color-mix(in srgb,var(--blue) 10%,var(--panel));color:var(--blue);font-size:11px;font-weight:650}.qxsim-quick-guide.external h2{font-size:16px}.qxsim-quick-guide .qxsim-quick-tasks{margin:8px 0 0;padding-left:20px;font-size:inherit;line-height:1.65}.qxsim-quick-tasks li+li{margin-top:4px}.qxsim-quick-tasks strong{color:var(--blue);font-weight:650}.qxsim-quick-guide .qxsim-quick-continue{margin-top:10px;padding-top:8px;border-top:1px solid var(--line);color:var(--muted);font-size:11px;line-height:1.55}
.qxsim-quick-guide{display:flex;flex-direction:column}.qxsim-quick-guide>*{flex-shrink:0}.qxsim-quick-guide>.qxsim-quick-body{flex:0 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.qxsim-quick-top{display:flex;align-items:center;gap:6px;margin-bottom:8px}.qxsim-quick-top select{width:0;flex:1;min-width:0;min-height:28px;border:1px solid var(--line);border-radius:6px;background:var(--panel2);color:var(--text);font:inherit;padding:3px 6px;cursor:pointer}.qxsim-quick-top select:not(:disabled):hover{border-color:var(--blue)}.qxsim-quick-top select option{background:var(--panel);color:var(--text)}
.qxsim-quick-progress{display:flex;justify-content:space-between;gap:8px;color:var(--muted);font-size:11px;margin-bottom:4px}.qxsim-quick-progress span:last-child{flex-shrink:0;color:var(--blue);font-weight:650}
.qxsim-quick-controls>.qxsim-quick-previous{flex:0 0 auto}.qxsim-quick-controls>.qxsim-action{min-width:0;min-height:34px;height:auto;white-space:normal;text-align:center;font-size:12px;line-height:1.45;padding:6px 10px}.qxsim-quick-controls>[data-quick-next]{flex:1;font-weight:650}
.qxsim .qxsim-quick-link{min-height:28px;padding:4px 8px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--muted);font-size:11px;cursor:pointer;touch-action:manipulation}.qxsim .qxsim-quick-link:not(:disabled):hover{color:var(--text);background:var(--hover);border-color:var(--line)}.qxsim .qxsim-quick-link:not(:disabled):active{background:color-mix(in srgb,var(--blue) 14%,var(--panel))}.qxsim .qxsim-quick-link:disabled{opacity:1;color:var(--muted);cursor:not-allowed}.qxsim-quick-top>.qxsim-quick-link{flex:0 0 28px;width:28px;font-size:17px;line-height:1;padding:0}.qxsim-quick-guide h2{font-size:14px;line-height:1.45;margin:0 0 4px}.qxsim-quick-guide p{margin:0;color:var(--muted);line-height:1.6}.qxsim-quick-guide details{margin-top:6px;color:var(--muted);font-size:11px}.qxsim-quick-guide summary{cursor:pointer}.qxsim-quick-guide ol{padding-left:18px;line-height:1.65;margin:4px 0 0}.qxsim-quick-controls{display:flex;align-items:stretch;justify-content:space-between;gap:8px;margin-top:10px}.qxsim-quick-back{display:block;margin-top:6px;align-self:flex-start}.qxsim-quick-error{color:var(--danger);font-size:12px;line-height:1.5;margin-top:8px;overflow-wrap:anywhere}.qxsim-quick-arrow{position:absolute;width:8px;height:8px;background:var(--panel);border:solid color-mix(in srgb,var(--blue) 36%,var(--line));border-width:1px 0 0 1px;transform:rotate(45deg)}
.qxsim-modal.qxsim-quick-welcome footer{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:0}.qxsim-quick-welcome footer>.qxsim-action{height:auto;min-height:44px;white-space:normal;line-height:1.5;padding:8px 10px;border-radius:8px}.qxsim-quick-welcome footer>.qxsim-action.primary{grid-column:1 / -1;font-weight:650}.qxsim-quick-welcome footer>.qxsim-quick-link{grid-column:1 / -1;justify-self:center}.qxsim-quick-welcome [role=alert]{padding:10px 12px;margin-bottom:10px;border:1px solid color-mix(in srgb,var(--danger) 40%,var(--line));border-radius:6px;background:color-mix(in srgb,var(--danger) 7%,var(--panel))}
.qxsim-quick-top select{border:0;font-weight:600;color:var(--accent);background:var(--tint);min-height:32px}.qxsim-quick-guide .qxsim-quick-link,.qxsim-quick-controls .qxsim-action,.qxsim-quick-welcome .qxsim-action{display:flex;gap:6px;align-items:center;justify-content:center}.qxsim-quick-guide svg,.qxsim-quick-welcome footer svg{flex:none}
.qxsim-quick-guide .qxsim-quick-previous{width:38px;padding:0}.qxsim-quick-guide .qxsim-quick-back{margin:6px auto -5px}.qxsim-quick-guide .qxsim-quick-tasks{padding-left:18px}.qxsim-quick-tasks li::marker{color:var(--muted)}.qxsim-quick-tasks strong{color:var(--accent)}
@container(max-width:460px){.qxsim-modal.qxsim-quick-welcome{padding:18px}.qxsim-quick-welcome footer>.qxsim-action{font-size:12px;padding:6px}.qxsim-quick-welcome footer>.qxsim-action:not(.primary) svg{display:none}.qxsim-quick-route{font-size:11px}.qxsim-quick-guide.external{padding:12px 14px}}
@media(prefers-reduced-motion:no-preference){.qxsim-quick-welcome[open],.qxsim-quick-guide{animation:qxsim-guide-in .15s ease-out}@keyframes qxsim-guide-in{from{opacity:0}to{opacity:1}}}
`

// Deliver one finished game, rather than tour the editor's features.
// External steps are user-confirmed; the guide cannot observe the game editor.
const STAGES = [
  { id: 'play', label: '先试玩这个游戏', steps: [
    { id: 'debug', label: '模拟器', page: 'ui', target: 'play', next: '去导出',
      title: '先试玩这份游戏', actions: ['点右上角「试玩」，在试玩窗口试试操作。', '玩完点「返回编辑」，再回来导出。'],
      detailsTitle: '以后换成你自己的游戏', details: ['模拟器是可以让 AI 直接操作的外置沙箱。告诉 AI 你想做什么奇域，让它制作并保存完整 .save.json，再从「工作区存档」打开。', '中间是界面，控件树和属性随窗口宽度切换位置。试玩遇到问题，把「日志」报错发给 AI 修改。'] },
  ] },
  { id: 'import', label: '导出并导入千星沙箱', steps: [
    { id: 'export', label: '下载整合包', target: 'export', next: '已下载，去千星沙箱 →',
      title: '把控件和脚本打成一个包',
      actions: ['点「导出」，选择第一行「资产包GIA整合包（控件+脚本）」。', '在下载列表中找到 .gia 文件，下一步要把它放进千星沙箱。'] },
    { id: 'import', label: '放入资产目录', external: true, next: '已放入 GIA →',
      title: '切换到千星沙箱，打开资产目录', why: '这一步要在千星沙箱和系统文件夹中完成，不是在模拟器里导入。',
      actions: ['在千星沙箱中新建或打开你要放入游戏的存档。', '打开系统菜单，点击「资产导入导出工具」，切到「导入与转存」页签。', '点击右下角「加载外部资产」。弹出「外部资产加载」窗口后，先点击其中的「打开目录」。', '在打开的系统文件夹中，复制放入刚从模拟器下载的 .gia 文件。放好后返回引导，下一步再加载。'] },
    { id: 'transfer', label: '转存这份游戏', external: true, next: '已转存资产 →',
      title: '现在，加载并转存刚放入的资产', why: '文件放进目录后，还需要点击加载和转存，才会成为当前存档的资产。',
      actions: ['回到千星沙箱的「外部资产加载」弹窗，点击弹窗内的「加载外部资产」。', '等待加载完成，看到文件添加成功的提示后，在「导入与转存」中找到这份游戏的资产。', '点击选中该资产，再点击右下角「转存所选资产」。', '如果弹出页签选择窗口，选择要存放的页签并确认，等待资产转存成功。'] },
    { id: 'layout', label: '让界面显示出来', external: true, next: '已加入布局，去核对索引 →',
      title: '点击「添加界面控件」，把游戏放进布局', why: '资产转存成功后，还要把导入的客户端控件容器加到实际使用的界面布局。',
      actions: ['打开「界面控件组管理」，点击左上角「界面布局」页签。', '在左侧选中要使用的布局，例如「游戏布局」。', '点击左下角「添加界面控件」按钮，在弹出的列表里展开「自定义模板」。', '点击本次导入的客户端控件容器。看到它出现在左侧「布局详情 → 自定义」中，就完成了这一步。'] },
  ] },
  { id: 'indices', label: '校准客户端控件索引', steps: [
    { id: 'game-index', label: '复制客户端模板索引', external: true, next: '已记下索引，回模拟器 →',
      title: '找到导入的客户端模板，复制实际索引', why: '这里重点校准 Lua 中引用的客户端控件模板及其子控件，尤其是用于实例化的模板索引；不是布局索引，也不是逐个重编号服务端界面。',
      actions: ['在千星沙箱打开「界面控件组库 → 客户端控件模板」，找到本次导入、Lua 中用到的模板。', '选中要核对的模板；如果 Lua 还引用了它的子控件，再进入模板选中对应子控件。', '在右侧面板顶部、控件名称下方找到「索引」数值，点击数值旁边的复制图标。', '记下模板和控件名称。示例先核对 RectTemplate、CircleTemplate、TriangleTemplate，不要复制「游戏布局」或客户端控件容器的索引来替代模板索引。'] },
    { id: 'select-control', label: '选中对应客户端模板', page: 'ui', assetType: 'client-control-template', target: 'tree', next: '已选中对应控件 →',
      title: '选中刚才记下的同名控件', why: '已切到「UI控件-客户端」。要核对子控件，就展开对应模板。下一步会打开它的属性。' },
    { id: 'indices', label: '修改客户端控件索引', page: 'ui', assetType: 'client-control-template', target: 'control-guid', fallback: 'tree',
      next: '检查 Lua 引用',
      title: '核对 GUID（客户端控件索引）',
      actions: ['索引相同就直接继续。不同则粘贴实机索引，点「修改」。', '同批导入且结构未变时，可先勾选「自动修改其他控件 GUID」。'] },
    { id: 'references', label: '让代码使用新索引', page: 'ui', assetType: 'client-control-template', target: 'guid-sync', fallback: 'control-guid', next: '去找脚本目录',
      title: '让 Lua 用上新的 GUID',
      actions: ['在「Lua 索引同步」提示中，点击「复制提示词给 AI」，粘贴给当前项目的 AI。', '等 AI 处理并保存后，点击「AI 已处理，重新载入存档」，检查结果。'],
      detailsTitle: '也可以直接替换', details: ['「全量替换脚本索引」会替换已登记脚本中的同值数字，可能改到非索引内容。使用后检查代码并试玩。'] },
  ] },
  { id: 'paths', label: '绑定真机路径', steps: [
    { id: 'find-script', label: '找到导入的脚本', external: true, next: '已打开脚本所在目录 →',
      title: '再切到千星沙箱，找到这个游戏的脚本', why: '从已经导入的脚本映射打开目录，才能找到当前账号、当前存档实际使用的位置。',
      actions: ['点击顶部「窗口」菜单，打开「客户端脚本资源管理器」。', '在左侧展开「客户端脚本映射」，点击本次导入的页签；未分类时点击「未分类页签」。', '在右侧按「名称」和「文件路径」找到本游戏的脚本，示例入口是 workspace/flappy-fish/main.lua。', '双击对应的脚本行，打开它所在的系统目录；不要选左侧的「脚本外部资产」。'],
      detailsTitle: '示例该找哪个脚本？', details: ['示例的入口是 workspace/flappy-fish/main.lua，另外还有 draws.lua 和 motion.lua。自己的游戏找对应入口脚本即可。'] },
    { id: 'find-path', label: '复制导入根目录', external: true, next: '已复制路径，回模拟器 →',
      title: '沿这个目录找到 default_import_file', why: '我们需要的是关卡的脚本导入根目录，不是单个 Lua 文件或项目子文件夹。',
      actions: ['在刚打开的系统文件夹中，通过地址栏或上一级按钮，找到名为 default_import_file 的文件夹。', '进入 default_import_file，点击文件管理器地址栏，复制该文件夹的完整路径。', '确认路径以 default_import_file 结尾，再切回模拟器。下一步将它粘贴到「千星沙箱脚本文件夹」。'] },
    { id: 'paths', label: '项目脚本位置', page: 'script', target: 'sync-workspaceDir',
      title: '回到模拟器，填写项目脚本文件夹', why: '已为你打开「实机脚本同步」。代码已在存档里的可留空；自己的游戏填项目在工作区内的相对目录。' },
    { id: 'client-root', label: '游戏脚本位置', page: 'script', target: 'sync-clientImportRoot',
      title: '把刚复制的完整路径粘贴到这里', why: '填入「千星沙箱脚本文件夹」，结尾应为 default_import_file。也可点「发现本机目录」选择刚才的账号和关卡。' },
    { id: 'client-subdir', label: '对齐脚本映射', page: 'script', target: 'sync-clientSubdir',
      title: '保留导入时的项目子文件夹', why: '这一项通常留空，保留导入时的路径。下方会显示实际复制位置，确认脚本回到刚才找到的目录。' },
    { id: 'archive', label: '存档位置', page: 'script', target: 'sync-archive',
      title: '给这份工程留一个存档位置', why: '填写工作区内的 .save.json 相对路径。可以沿用当前值，下一步会把工程和目录绑定一起保存。' },
    { id: 'settings', label: '保存路径设置', page: 'script', target: 'sync-settings',
      next: '已保存设置，去更新脚本 →',
      title: '保存脚本位置', why: '点「保存设置」，将目录和存档一起保存。这一步不会复制脚本。' },
  ] },
  { id: 'update', label: '更新脚本并实机试玩', steps: [
    { id: 'sync', label: '查看这次脚本更新', page: 'script', target: 'sync-actions', next: '核对更新清单',
      title: '先看差异，暂不写入', actions: ['点击「保存存档并查看更新」。', '核对「复制到」的路径，展开「对比更新前后的代码」。'] },
    { id: 'copy', label: '确认写入游戏目录', page: 'script', target: 'sync-confirm', fallback: 'sync-actions', next: '去千星沙箱试玩',
      title: '核对路径，勾选脚本，再确认复制',
      actions: ['在脚本更新清单中勾选本次要更新的文件。', '点击清单底部高亮的「确认复制 N 个脚本」，等待「脚本已复制到千星沙箱」提示。内容都相同时可以直接继续。'],
      detailsTitle: '还没出现更新清单？', details: ['先完成目录绑定并保存设置，再点击「保存存档并查看更新」。'] },
    { id: 'game-play', label: '在千星沙箱验证', external: true,
      title: '最后，回千星沙箱保存关卡并重新试玩', why: '现在体验导入后的游戏，确认界面、操作和脚本都正常。以后让 AI 修改玩法，再重复「查看更新 → 确认复制」，已有脚本无需重新导入 GIA。',
      actions: ['回到千星沙箱，保存当前关卡，让脚本更新进入这份存档。', '启动游戏内试玩，实际检查画面、操作和刚修改的功能。', '如果出现问题，保留日志或截图交给 AI 处理；确认正常后，回这里完成引导。'],
      detailsTitle: '以后继续修改游戏', details: ['告诉 AI：「把这次脚本修改同步到已绑定的千星沙箱目录。」', '新增脚本还需在游戏中关联映射；改变 UI 结构则需更新 GIA。'] },
  ] },
]
const STEPS = STAGES.flatMap((stage, stageIndex) => stage.steps.map((step, stageStep) => ({ ...step, stageIndex, stageStep })))
const GAP = 10
const MIN_CARD = 140

function readProgress(sessionId) {
  try {
    const value = JSON.parse(localStorage.getItem(quickStartStorageKey(sessionId)) || '{}')
    return { active: Boolean(value.active), step: Math.max(0, Math.min(STEPS.length, Math.floor(Number(value.step) || 0))), collapsed: Boolean(value.collapsed) }
  } catch { return { active: false, step: 0, collapsed: false } }
}

const clamp = (n, min, max) => Math.max(min, Math.min(n, max))

function overlapArea(a, b) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
}

// Pure placement used by the coach card: hug the target edge, keep clear of open
// menus, and stay above the footer. Coordinates are relative to the editor root.
export function placeGuideCard({ target, width, height, cardWidth, cardHeight, top = 10, bottom = height - 10, avoid = [] }) {
  const maxX = Math.max(top, width - cardWidth - top)
  const maxY = Math.max(top, bottom - cardHeight)
  if (!target) {
    return {
      x: clamp(width - cardWidth - 18, top, maxX),
      y: clamp(bottom - cardHeight, top, maxY),
      side: '', height: cardHeight, maxHeight: Math.max(MIN_CARD, bottom - top),
    }
  }
  const center = target.x + target.width / 2
  const align = center > width * 0.62 ? 'end' : center < width * 0.38 ? 'start' : 'center'
  const alignedX = () => align === 'end' ? target.x + target.width - cardWidth
    : align === 'start' ? target.x : center - cardWidth / 2
  const topChrome = target.y < 88
  const bottomChrome = target.y + target.height > bottom - 72
  const order = topChrome ? ['below', 'left', 'right', 'above']
    : bottomChrome ? ['above', 'left', 'right', 'below']
      : ['right', 'below', 'left', 'above']
  const candidates = order.map((side, rank) => {
    let x, y, room
    if (side === 'below') {
      x = alignedX(); y = target.y + target.height + GAP; room = bottom - y
    } else if (side === 'above') {
      x = alignedX(); room = target.y - GAP - top; y = target.y - GAP - Math.max(MIN_CARD, Math.min(cardHeight, Math.max(0, room)))
    } else if (side === 'right') {
      x = target.x + target.width + GAP; y = target.y + target.height / 2 - cardHeight / 2; room = bottom - top
    } else {
      x = target.x - cardWidth - GAP; y = target.y + target.height / 2 - cardHeight / 2; room = bottom - top
    }
    return { side, x, y, room, rank }
  })
  // A long menu can make every side of its trigger unusable. Give the card
  // second-choice anchors around the menu itself so both stay readable.
  avoid.forEach((area, index) => {
    candidates.push(
      { side: 'left', x: area.x - cardWidth - GAP, y: area.y, room: bottom - top, rank: 20 + index },
      { side: 'right', x: area.x + area.width + GAP, y: area.y, room: bottom - top, rank: 21 + index },
      { side: 'below', x: alignedX(), y: area.y + area.height + GAP, room: bottom - area.y - area.height - GAP, rank: 22 + index },
      { side: 'above', x: alignedX(), room: area.y - GAP - top, y: area.y - GAP - Math.max(MIN_CARD, Math.min(cardHeight, area.y - GAP - top)), rank: 23 + index })
  })
  let best = null
  candidates.forEach(({ side, x, y, room, rank }) => {
    const available = Math.max(MIN_CARD, room)
    const cardHeightUsed = Math.max(MIN_CARD, Math.min(cardHeight, room || MIN_CARD))
    const placed = {
      x: clamp(x, top, maxX),
      y: clamp(y, top, Math.max(top, bottom - cardHeightUsed)),
      width: cardWidth, height: cardHeightUsed,
    }
    const clamped = Math.abs(placed.x - x) + Math.abs(placed.y - y)
    const hidden = Math.max(0, cardHeight - cardHeightUsed)
    const score = overlapArea(placed, target) * 3000
      + avoid.reduce((sum, area) => sum + overlapArea(placed, area) * 2000, 0)
      + clamped * 3 + rank * 14 + hidden * 12
    if (!best || score < best.score) best = {
      x: placed.x, y: placed.y, width: cardWidth, side, height: cardHeightUsed, maxHeight: available, score,
    }
  })
  return best
}

// Arrow points at the highlighted edge: above the card when the card sits
// below the target, below the card when the card sits above it.
export function guideArrow({ target, placed, cardWidth }) {
  const cx = target.x + target.width / 2, cy = target.y + target.height / 2
  const { x, y, side } = placed
  if (side === 'left' || side === 'right') return {
    top: clamp(cy - y - 4, 14, Math.max(14, placed.height - 22)),
    [side === 'right' ? 'left' : 'right']: -5,
    transform: `rotate(${side === 'right' ? -45 : 135}deg)`,
  }
  return {
    left: clamp(cx - x - 4, 14, Math.max(14, cardWidth - 22)),
    [side === 'below' ? 'top' : 'bottom']: -5,
    transform: `rotate(${side === 'below' ? 45 : 225}deg)`,
  }
}

function visibleRect(target, root) {
  if (!target || !target.getClientRects().length) return null
  let { left, right, top, bottom } = target.getBoundingClientRect()
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent), rect = parent.getBoundingClientRect()
    if (parent === root || /(auto|scroll|hidden|clip)/.test(style.overflowX)) { left = Math.max(left, rect.left); right = Math.min(right, rect.right) }
    if (parent === root || /(auto|scroll|hidden|clip)/.test(style.overflowY)) { top = Math.max(top, rect.top); bottom = Math.min(bottom, rect.bottom) }
    if (parent === root) break
  }
  const base = root.getBoundingClientRect()
  return right - left > 2 && bottom - top > 2 ? { x: left - base.left, y: top - base.top, width: right - left, height: bottom - top } : null
}

// Open export menus must stay readable: the card treats them as obstacles even
// when they render in a portal outside the editor root.
function openMenuRects(root) {
  const base = root.getBoundingClientRect()
  return [...document.querySelectorAll('[data-quick-start-target="export-menu"]')].map(node => {
    if (!node.getClientRects().length) return null
    const rect = node.getBoundingClientRect()
    const left = Math.max(rect.left, base.left), right = Math.min(rect.right, base.right)
    const top = Math.max(rect.top, base.top), bottom = Math.min(rect.bottom, base.bottom)
    return right - left > 2 && bottom - top > 2 ? { x: left - base.left, y: top - base.top, width: right - left, height: bottom - top } : null
  }).filter(Boolean)
}

function actionText(React, text) {
  return t(text).split(/(「[^」]+」)/g).map((part, index) => part.startsWith('「')
    ? React.createElement('strong', { key: index }, part) : part)
}

export function createQuickStart(React) {
  const e = React.createElement
  const { icon } = createTools(React)
  const route = [[Gamepad2, '试玩'], [Package, '导入'], [ScanLine, '校准'], [FolderOpen, '绑定'], [RefreshCw, '更新']]
  let welcomeOpened = false

  function Welcome({ info, onStart, onExample, onWorkspace, onClose }) {
    const ref = React.useRef(null)
    const [busy, setBusy] = React.useState(''), [error, setError] = React.useState('')
    const busyRef = React.useRef(false)
    React.useEffect(() => {
      const dialog = ref.current, previous = document.activeElement
      const cancel = event => { event.preventDefault(); if (!busyRef.current) onClose() }
      dialog.addEventListener('cancel', cancel); dialog.showModal()
      return () => { dialog.removeEventListener('cancel', cancel); dialog.close(); if (previous?.isConnected) previous.focus() }
    }, [])
    async function start(task, action) {
      if (busyRef.current) return
      busyRef.current = true; setBusy(action); setError('')
      try { await task() } catch (reason) { setError(reason?.message || String(reason)); busyRef.current = false; setBusy('') }
    }
    return e('dialog', { ref, className: 'qxsim-modal qxsim-quick-welcome', 'aria-label': t('快速上手'), 'aria-modal': true },
      e('div', { className: 'qxsim-quick-eyebrow' }, icon(Box, 18), t('快速上手')),
      e('h2', null, t('把一个游戏带进千星沙箱')),
      e('div', { className: 'qxsim-quick-route' }, route.map(([symbol, label], i) => e(React.Fragment, { key: label },
        i > 0 && icon(ChevronRight, 14), e('span', null, icon(symbol, 20), t(label))))),
      e('p', null, info?.open ? t('示例会在独立副本里打开。也可以直接用自己的工程。') : t('从当前工程开始，或打开工作区里的存档。')),
      error ? e('div', { className: 'qxsim-quick-error', role: 'alert' }, t(error)) : null,
      e('footer', null,
        info?.open ? e('button', { className: 'qxsim-action primary', disabled: Boolean(busy), 'aria-busy': busy === 'example' || undefined, onClick: () => void start(onExample, 'example') }, !busy && icon(Download), busy === 'example' ? t('正在打开…') : error ? t('重试打开示例') : t('下载示例，开始实操')) : null,
        e('button', { className: `qxsim-action${info?.open ? '' : ' primary'}`, disabled: Boolean(busy), 'aria-busy': busy === 'current' || undefined, onClick: () => void start(onStart, 'current') }, !busy && icon(Layers), busy === 'current' ? t('正在打开…') : t('用当前存档继续')),
        onWorkspace ? e('button', { className: 'qxsim-action', disabled: Boolean(busy), onClick: onWorkspace }, icon(FolderOpen), t('打开工作区存档')) : null,
        e('button', { className: 'qxsim-quick-link', disabled: Boolean(busy), onClick: onClose }, t('稍后再看'))))
  }

  function Coach({ step, index, page, selection, error, busy, goTo, collapse, back, example, locate, feedback, blocked }) {
    const layerRef = React.useRef(null), cardRef = React.useRef(null)
    const [layout, setLayout] = React.useState(null)
    const stage = STAGES[step?.stageIndex]
    React.useLayoutEffect(() => {
      const root = layerRef.current?.closest('[data-qxsim-session-id]'), card = cardRef.current
      if (!root || !card) return
      let frame = 0, watched = null
      const resize = new ResizeObserver(entries => {
        if (watched && entries.some(entry => entry.target === root)) {
          const visible = visibleRect(watched, root)
          if (!visible) watched.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
        schedule()
      })
      function measure() {
        const target = step?.target && (root.querySelector(`[data-quick-start-target="${step.target}"]`) || root.querySelector(`[data-quick-start-target="${step.fallback}"]`))
        if (target !== watched) { if (watched) resize.unobserve(watched); if (target) resize.observe(target); watched = target }
        const width = root.clientWidth, height = root.clientHeight
        const base = root.getBoundingClientRect()
        const footer = root.querySelector('.qxsim-footer')
        const footerTop = footer ? footer.getBoundingClientRect().top - base.top : height
        const nav = root.querySelector('.qxsim-editor-nav')
        const navBottom = (nav?.getBoundingClientRect().bottom ?? base.top) - base.top
        const body = card.querySelector('.qxsim-quick-body')
        const cardWidth = Math.max(1, card.offsetWidth)
        const cardHeight = Math.ceil(card.offsetHeight + Math.max(0, (body?.scrollHeight || 0) - (body?.clientHeight || 0)))
        const top = 10
        const bottom = Math.max(top + 96, Math.min(footerTop - 8, height - 10))
        let next
        if (step?.external) {
          const y = clamp(navBottom + 16, top, Math.max(top, bottom - 120))
          next = { r: null, w: width, h: height, x: clamp((width - cardWidth) / 2, top, Math.max(top, width - cardWidth - top)), y,
            side: '', width: cardWidth, height: cardHeight, cardMaxHeight: Math.max(MIN_CARD, bottom - y) }
        } else {
          let r = visibleRect(target, root)
          const avoid = openMenuRects(root)
          // The export menu is part of the step: highlight the whole menu and
          // anchor the card to its bottom edge so the arrow points at the menu.
          if (r && step?.target === 'export' && avoid.length) {
            const left = Math.min(r.x, ...avoid.map(area => area.x))
            const topEdge = Math.min(r.y, ...avoid.map(area => area.y))
            const right = Math.max(r.x + r.width, ...avoid.map(area => area.x + area.width))
            const bottomEdge = Math.max(r.y + r.height, ...avoid.map(area => area.y + area.height))
            r = { x: left, y: topEdge, width: right - left, height: bottomEdge - topEdge }
          }
          const placed = placeGuideCard({ target: r, width, height, cardWidth, cardHeight, top, bottom, avoid })
          next = { r, w: width, h: height, ...placed, cardMaxHeight: Math.max(MIN_CARD, placed.maxHeight) }
          if (r) next.arrow = guideArrow({ target: r, placed, cardWidth })
        }
        setLayout(old => JSON.stringify(old) === JSON.stringify(next) ? old : next)
      }
      function schedule() { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure) }
      resize.observe(root); resize.observe(card)
      const mutations = new MutationObserver(schedule)
      mutations.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open', 'aria-expanded', 'data-quick-start-target'] })
      root.addEventListener('scroll', schedule, true)
      window.addEventListener('scroll', schedule, true)
      document.addEventListener('click', schedule, true)
      root.addEventListener('toggle', schedule, true)
      window.addEventListener('resize', schedule)
      measure()
      return () => {
        cancelAnimationFrame(frame); resize.disconnect(); mutations.disconnect()
        root.removeEventListener('scroll', schedule, true)
        window.removeEventListener('scroll', schedule, true)
        document.removeEventListener('click', schedule, true)
        root.removeEventListener('toggle', schedule, true)
        window.removeEventListener('resize', schedule)
      }
    }, [step, page, selection])
    const r = step ? layout?.r : null
    const hole = r ? `M${r.x},${r.y}h${r.width}v${r.height}h${-r.width}Z` : ''
    const nextLabel = t(blocked || (step ? step.next || (index === STEPS.length - 1 ? '完成导览' : '下一步 →') : '开始创作')).replace(/\s*→$/, '')
    return e('div', { className: 'qxsim-quick-layer', ref: layerRef },
      step?.external && layout ? e('svg', { className: 'qxsim-quick-shade', 'aria-hidden': true, style: { fill: '#07131c22' } }, e('rect', { width: '100%', height: '100%' })) : null,
      r ? e(React.Fragment, null,
        e('svg', { className: 'qxsim-quick-shade', 'aria-hidden': true }, e('path', { fillRule: 'evenodd', d: `M0,0H${layout.w}V${layout.h}H0Z${hole}` })),
        e('div', { className: 'qxsim-quick-spot', 'data-quick-highlight': step.target, 'aria-hidden': true, style: { left: r.x, top: r.y, width: r.width, height: r.height } })) : null,
      r ? e('div', { style: { position: 'absolute', left: layout.x, top: layout.y, width: layout.width, height: layout.height } }, e('i', { className: 'qxsim-quick-arrow', style: layout.arrow, 'aria-hidden': true })) : null,
      e('section', { ref: cardRef, className: `qxsim-quick-guide${step?.external ? ' external' : ''}`, 'aria-label': t('快速上手导览'), 'data-quick-stage': stage?.id, 'data-quick-step': step?.id || 'complete', style: { left: layout?.x ?? 12, top: layout?.y ?? 12, visibility: layout ? 'visible' : 'hidden', maxHeight: layout?.cardMaxHeight ?? 'calc(100% - 56px)', overflowY: 'auto' }, onKeyDown: event => { if (event.key === 'Escape') { event.stopPropagation(); collapse() } } },
        e('div', { className: 'qxsim-quick-top' },
          e('select', { 'aria-label': t('导览阶段'), value: step?.stageIndex ?? STAGES.length, disabled: busy, onChange: event => goTo(STEPS.findIndex(row => row.stageIndex === Number(event.target.value))) },
            ...STAGES.map((row, i) => e('option', { key: row.id, value: i }, `${i + 1}/${STAGES.length} ${t(row.label)}`)),
            !step ? e('option', { value: STAGES.length, disabled: true }, t('完成导览')) : null),
          e('button', { className: 'qxsim-quick-link', title: t('收起引导'), 'aria-label': t('收起引导'), disabled: busy, onClick: collapse }, icon(X))),
        e('div', { className: 'qxsim-quick-meter', 'aria-hidden': true }, STAGES.map((item, i) => e('i', { key: item.id,
          className: !step || i < step.stageIndex ? 'done' : i === step.stageIndex ? 'current' : '',
          style: { '--part': `${step ? (step.stageStep + 1) / stage.steps.length * 100 : 100}%` } }))),
        step && stage.steps.length > 1 ? e('div', { className: 'qxsim-quick-progress' }, e('span', null, t(step.label)), e('span', null, `${step.stageStep + 1} / ${stage.steps.length}`)) : null,
        e('div', { key: step?.id || 'complete', className: 'qxsim-quick-body', 'aria-live': 'polite' },
          step?.external ? e('div', { className: 'qxsim-quick-context' }, t('现在切换到千星沙箱操作')) : null,
          e('h2', null, t(step?.title || '继续和 AI 制作你的奇域')),
          (!step || step.why) && e('p', null, actionText(React, step?.why || '有模拟器问题都可以直接问你的 AI。')),
          step?.actions ? e('ol', { className: 'qxsim-quick-tasks', 'aria-label': t('请按顺序操作') }, step.actions.map((line, i) => e('li', { key: i }, actionText(React, line)))) : null,
          step?.details ? e('details', null, e('summary', null, t(step.detailsTitle || '游戏里还要做什么？')), e('ol', null, step.details.map(line => e('li', { key: line }, t(line))))) : null,
          feedback && e('div', { className: 'qxsim-quick-feedback', role: 'status' }, icon(Check, 15), feedback)),
        step?.target && !r ? e('button', { className: 'qxsim-quick-link', onClick: locate, disabled: busy }, t('定位到这里')) : null,
        step?.external ? e('div', { className: 'qxsim-quick-continue' },
          t('在千星沙箱完成这一步后，再回来继续。')) : null,
        e('div', { className: 'qxsim-quick-controls' },
          index > 0 && e('button', { className: 'qxsim-action qxsim-quick-previous', 'aria-label': t('上一步'), title: t('上一步'), disabled: busy, onClick: () => goTo(index - 1) }, icon(ArrowLeft)),
          e('button', { className: 'qxsim-action primary', disabled: busy || Boolean(blocked), 'aria-busy': busy || undefined, 'data-quick-next': '', onClick: () => step ? goTo(index + 1) : collapse() }, nextLabel, !blocked && icon(ArrowRight))),
        back ? e('button', { className: 'qxsim-quick-link qxsim-quick-back', disabled: busy, onClick: back }, t('返回原工程')) : null,
        example ? e('button', { className: 'qxsim-quick-link qxsim-quick-back', disabled: busy, onClick: example }, t('打开示例存档')) : null,
        error ? e('div', { className: 'qxsim-quick-error', role: 'alert' }, t(error)) : null))
  }

  return function useQuickStart({ sessionId, info, snap, page, locate, prepare, openWorkspace, suspended, syncStatus, exported }) {
    const [welcome, setWelcome] = React.useState(() => {
      if (!info?.autoOpen || welcomeOpened || readProgress(sessionId).active) return false
      welcomeOpened = true; return true
    })
    const [progress, setProgress] = React.useState(() => readProgress(sessionId))
    const [error, setError] = React.useState(''), [busy, setBusy] = React.useState(false)
    const restored = React.useRef(false), busyRef = React.useRef(false)
    const active = Boolean(snap?.quickStart) || progress.active
    const showWelcome = welcome && !snap?.quickStart
    const step = STEPS[progress.step]
    const noChanges = !snap?.controlGuidChanges?.length
    const guideStep = React.useMemo(() => {
      if (step?.id === 'references' && noChanges) return { ...step, title: '没有待同步的 GUID', why: '可以直接去找脚本目录。', actions: null, details: null, target: '', fallback: '' }
      if (step?.id === 'copy' && (syncStatus === 'same' || syncStatus === 'copied')) {
        return { ...step, title: '可以回千星沙箱试玩了', actions: null, details: null, target: 'sync-result' }
      }
      if (step?.id === 'copy' && syncStatus === 'ready') return { ...step, details: null }
      return step
    }, [step, noChanges, syncStatus])
    const reviewed = ['ready', 'same', 'copied'].includes(syncStatus)
    const feedback = { export: exported && t('已生成 {0}', exported),
      settings: syncStatus === 'saved' && t('脚本位置已保存'),
      sync: syncStatus === 'same' ? t('内容相同，无需更新') : reviewed && t('已生成更新清单'),
      copy: syncStatus === 'same' ? t('内容相同，无需更新') : syncStatus === 'copied' && t('脚本已复制到千星沙箱') }[step?.id]
    const blocked = { export: !exported && '请先导出整合包', settings: !['saved', 'ready', 'same', 'copied'].includes(syncStatus) && '请先保存设置',
      sync: !reviewed && '请先查看更新', copy: !feedback && (reviewed ? '请先确认复制' : '请先查看更新') }[step?.id]
    function update(change) {
      setProgress(previous => {
        const next = change(previous)
        try { localStorage.setItem(quickStartStorageKey(sessionId), JSON.stringify(next)) } catch { /* Optional local progress. */ }
        return next
      })
    }
    React.useEffect(() => { restored.current = false; setProgress(readProgress(sessionId)) }, [sessionId])
    React.useEffect(() => {
      if (!snap || restored.current) return
      restored.current = true
      if (active && !progress.collapsed && step) void run(() => locate(step))
    }, [Boolean(snap), sessionId])
    async function run(task) {
      if (busyRef.current) return
      busyRef.current = true; setBusy(true); setError('')
      try { await task() } catch (reason) { setError(reason?.message || String(reason)) }
      finally { busyRef.current = false; setBusy(false) }
    }
    async function goTo(index) {
      if (STEPS[index]) await locate(STEPS[index])
      else await prepare()
      update(p => ({ ...p, active: true, step: index, collapsed: false }))
    }
    const collapse = () => update(p => ({ ...p, active: true, collapsed: true }))
    return {
      guide: active && !showWelcome && !progress.collapsed && !suspended ? e(Coach, { key: progress.step, step: guideStep, index: progress.step, page, selection: snap?.selectedId, error, busy, collapse, feedback, blocked,
        goTo: index => void run(() => goTo(index)), locate: () => void run(() => locate(step)),
        back: snap?.quickStart && info?.back ? () => void run(async () => { await prepare(); await info.back(snap.quickStart.originalId) }) : null,
        example: !snap?.quickStart && info?.open ? () => setWelcome(true) : null }) : null,
      active: active && !progress.collapsed,
      step: active && !progress.collapsed ? step : null,
      start: () => void run(() => goTo(0)),
      open: () => active ? void run(() => goTo(progress.step)) : setWelcome(true),
      dialog: showWelcome ? e(Welcome, { info, onClose: () => setWelcome(false),
        onStart: async () => { await goTo(0); setWelcome(false) },
        onExample: async () => { await prepare(); await info.open(sessionId) },
        onWorkspace: openWorkspace ? () => { setWelcome(false); openWorkspace() } : null }) : null,
    }
  }
}
