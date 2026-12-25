import { createScriptSyncPanel, SCRIPT_SYNC_CSS } from './script-sync.js'
import { createScriptPage, SCRIPT_PAGE_CSS } from './script-page.js'
import { createLogicPage, LOGIC_PAGE_CSS } from './logic-page.js'
import { UI_WORKBENCH_CSS } from './ui-workbench.js'
import { createComparison, visibleControls, COMPARISON_CSS } from './comparison.js'
import { createTools } from './tools.js'
import { Search, Eye, EyeOff, Monitor, Smartphone, Plus, X, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Square, Layers, Image, Type, MousePointer2, Grid2X2, Link2, Keyboard, Sparkles, Maximize, RectangleHorizontal, Text, Copy, Check, Package, Trash2 } from 'lucide'
import { createToolbar } from './toolbar.js'
import { createWorkspacePicker } from './workspace-picker.js'
import { EDITOR_LAYOUT_CSS } from './layout.js'
import { createControlGuidSyncPanel } from './control-guid-sync.js'
import { createPlayLauncher } from './play-launcher.js'
import { createImagePreview, createImageTypeField } from './image-preview.js'
import { createPlaySurface } from './play-surface.js'
import { PRIMITIVE_POINTS } from '../studio/assets/primitives.js'
import { imageFillClip } from '../studio/play/image-fill.js'
import { createUIVfxComponents } from './ui-vfx-preview.js'
import { createColorField } from './color-field.js'
import { controlTransformStyle } from './control-transform.js'
import { createTextPreview } from './text-preview.js'
import { textAnchor } from '../studio/play/text-alignment.js'
import { BUTTON_RADIUS, outlineWidth } from '../studio/ui/visual-rules.js'
import { invertMatrix } from '../studio/ui/layout.js'
import { createKeyHintPreview } from './key-hint-preview.js'
import { createMaskedControls } from './mask-preview.js'
import { GUID_MIN, GUID_MAX, isValidGuid } from '../studio/gia/guid.js'
import { isRemoteImage, imageAssetKey } from '../studio/assets/catalog.js'
import { refreshBrowserImage } from '../studio/assets/browser.js'
import { catalogNeeds, installCatalogs, resolveImageBoxes } from '../studio/assets/catalog-sync.js'
import { loadBrowserFont } from '../studio/play/browser-font.js'
import { createFontSettings } from './font-settings.js'
import { createFooter } from './footer.js'
import { createPartialExportDialog, PARTIAL_EXPORT_CSS } from './partial-export.js'
import { createServerExportDialog } from './server-export.js'
import { createQuickStart, QUICK_START_CSS, QUICK_START_ID } from './quick-start.js'
import { t, createUseLocale } from '../studio/i18n.js'
import { watchTheme } from '../studio/theme.js'
import { browserAudioMutedByDefault } from '../studio/play/audio-policy.js'

const SLIDER_DEBOUNCE_MS = 150
const LOGIC_SECTIONS = ['rules', 'variables', 'signalSchemas', 'mirrorCenter']
const logicSectionJsonCache = new WeakMap()
function logicSectionJson(value) {
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  let cached = logicSectionJsonCache.get(value)
  if (cached === undefined) {
    cached = JSON.stringify(value)
    logicSectionJsonCache.set(value, cached)
  }
  return cached
}

function suggestedArchivePath(snap) {
  return snap.storage?.path || snap.quickStart?.savePath || 'qxqy-simulator.save.json'
}

const BACKDROP_STORAGE_KEY = 'qxqy-stage-backdrop'
const STAGE_BACKDROPS = [
  ['checker', '底纹：透明棋盘格'],
  ['starry', '底纹：星海深蓝'],
  ['gray', '底纹：中性灰'],
  ['dark', '底纹：纯黑'],
  ['light', '底纹：纯白'],
]
const VALID_BACKDROPS = new Set(STAGE_BACKDROPS.map(([key]) => key))
function readStoredBackdrop() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'checker'
  try {
    const value = window.localStorage.getItem(BACKDROP_STORAGE_KEY)
    return VALID_BACKDROPS.has(value) ? value : 'checker'
  } catch { return 'checker' }
}
function writeStoredBackdrop(value) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  try { window.localStorage.setItem(BACKDROP_STORAGE_KEY, value) } catch {}
}

const ZOOM_PRESETS = [
  ['fit', '适应'],
  ['0.25', '25%'],
  ['0.5', '50%'],
  ['0.75', '75%'],
  ['1', '100%'],
  ['2', '200%'],
  ['4', '400%'],
  ['8', '800%'],
]

export function createEditor(React, { api, playUrl, readOnly = false, subscribePreview, saveToWorkspace = false, version = '', quickStart = null, connectTools = null }) {
    const e = React.createElement
    const ScriptSyncPanel = createScriptSyncPanel(React)
    const ScriptPage = createScriptPage(React)
    const { ServerLogicPage, cloneServerLogic, logicDraftIssues, sanitizeLogic } = createLogicPage(React)
    const { icon } = createTools(React)
    const Toolbar = createToolbar(React)
    const WorkspacePicker = createWorkspacePicker(React)
    const ControlGuidSyncPanel = createControlGuidSyncPanel(React)
    const usePlayLauncher = createPlayLauncher(React)
    const ImagePreview = createImagePreview(React)
    const PlaySurface = createPlaySurface(React)
    const { Effects: UIVfxEffects, Picker: UIVfxPicker } = createUIVfxComponents(React)
    const TextPreview = createTextPreview(React)
    const KeyHintPreview = createKeyHintPreview(React)
    const MaskedControls = createMaskedControls(React)
    const { useComparison, Board } = createComparison(React)
    const ImageTypeField = createImageTypeField(React)
    const ColorField = createColorField(React)
    const FontSettings = createFontSettings(React)
    const Footer = createFooter(React)
    const PartialExportDialog = createPartialExportDialog(React)
    const ServerExportDialog = createServerExportDialog(React)
    const useLocale = createUseLocale(React)
    const useQuickStart = createQuickStart(React)

    const STYLE_ID = 'qxqy-simulator-style'
    const CSS = PARTIAL_EXPORT_CSS + QUICK_START_CSS + `
.qxsim-save-overlay{position:absolute;inset:0;z-index:30;display:grid;place-items:center;background:#0006}.qxsim-save-dialog{width:min(440px,92vw);padding:24px;border:1px solid var(--line);border-radius:12px;background:var(--panel);box-shadow:0 16px 56px #0006}dialog.qxsim-modal.qxsim-save-dialog{padding:0;width:min(440px,92vw);border-radius:12px}dialog.qxsim-modal.qxsim-server-export-dialog{width:min(540px,94vw)}dialog.qxsim-modal.qxsim-font-dialog{width:min(680px,94vw)}dialog.qxsim-modal.qxsim-save-dialog>form{padding:24px;display:flex;flex-direction:column}.qxsim-save-dialog h2{margin:0 0 14px;font-size:17px;font-weight:650}.qxsim-save-dialog p{margin:0 0 12px;color:var(--muted);line-height:1.6}.qxsim-save-dialog label{display:flex;flex-direction:column;gap:6px;margin:0 0 14px;color:var(--text);font-size:12.5px;font-weight:550}.qxsim-save-dialog label :is(small,span:not(.qxsim-field-label)){color:var(--muted);font-size:11.5px;font-weight:400;line-height:1.5}.qxsim-save-dialog :is(input:not([type=checkbox]):not([type=radio]):not([type=file]),select){width:100%;min-width:0;height:36px;margin:0;padding:0 10px;border:1px solid var(--line);border-radius:7px;outline:0;background:var(--input);color:var(--text);font-size:13px;transition:border-color .14s ease,box-shadow .14s ease}.qxsim-save-dialog select{padding-right:28px;cursor:pointer}.qxsim-save-dialog input[type=file]{width:100%;margin:0;padding:7px 10px;border:1px dashed var(--line);border-radius:7px;outline:0;background:var(--panel2);color:var(--text);font-size:12px;cursor:pointer;transition:border-color .14s ease,box-shadow .14s ease}.qxsim-save-dialog input[type=file]::file-selector-button{margin-right:10px;padding:4px 10px;border:1px solid var(--line);border-radius:5px;background:var(--panel);color:var(--text);font:inherit;font-weight:550;cursor:pointer}.qxsim-save-dialog :is(input:not([type=checkbox]):not([type=radio]),select):hover:not(:disabled){border-color:color-mix(in srgb,var(--blue) 48%,var(--line))}.qxsim-save-dialog :is(input:not([type=checkbox]):not([type=radio]),select):focus{border-color:var(--blue);box-shadow:0 0 0 3px color-mix(in srgb,var(--blue) 22%,transparent);outline:0}.qxsim-save-dialog footer{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;padding-top:14px;border-top:1px solid var(--lineSoft)}.qxsim-save-dialog [role=alert]{padding:9px 11px;margin:0 0 12px;border:1px solid color-mix(in srgb,var(--danger) 40%,var(--line));border-radius:7px;background:color-mix(in srgb,var(--danger) 8%,var(--panel));color:var(--danger);font-size:12px;line-height:1.5;overflow-wrap:anywhere}.qxsim-save-dialog [role=status]{padding:9px 11px;margin:0 0 12px;border:1px solid var(--line);border-radius:7px;background:var(--panel2);color:var(--text);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.qxsim-editor-body{display:flex;flex:1;flex-direction:column;min-height:0}
.qxsim-play-overlay{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:var(--bg);color:var(--text)}.qxsim-play-overlay[open]{display:flex;flex-direction:column}.qxsim-play-overlay::backdrop{background:#0008}.qxsim-play-header{display:flex;align-items:center;justify-content:space-between;flex-shrink:0;gap:12px;padding:4px 12px;border-bottom:1px solid var(--line);background:var(--panel)}.qxsim-play-overlay iframe{display:block;flex:1;width:100%;min-height:0;border:0;background:var(--bg)}.qxsim-play-error{padding:8px 12px;color:var(--danger);overflow-wrap:anywhere}html[data-windows-titlebar] .qxsim-play-overlay{top:40px;height:calc(100% - 40px)}
.qxsim-footer{display:flex;align-items:center;gap:12px;flex-shrink:0;min-height:32px;padding:4px 10px;border-top:1px solid var(--line);background:var(--panel);font-size:11px}.qxsim-footer .spacer{flex:1}.qxsim-footer button{border:0;background:transparent;color:var(--muted);font:inherit;cursor:pointer}.qxsim-footer a,.qxsim-modal a{color:var(--blue);text-decoration:none}.qxsim-footer button:hover,.qxsim-footer a:hover{color:var(--blue);text-decoration:underline}.qxsim-modal{width:min(620px,94vw);max-height:90vh;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:24px;background:var(--panel);color:var(--text);font:inherit;box-shadow:0 16px 60px #0006}.qxsim-modal::backdrop{background:#0008}.qxsim-modal h2{margin:0 0 16px;font-size:17px}.qxsim-modal p{overflow-wrap:anywhere;line-height:1.6}.qxsim-modal footer{display:flex;justify-content:flex-end;margin-top:20px}
.qxsim{--blue:#477cf0;--danger:#e75a6a;--action-primary:#2b63d3;--action-primary-hover:#2255bd;--action-primary-pressed:#1c459c;--action-focus:#477cf0;position:relative;display:flex;flex:1 1 0;align-self:stretch;flex-direction:column;width:100%;height:100%;min-width:0;min-height:0;max-height:none;container-type:inline-size;color:var(--text);background:var(--bg);font:13px/1.4 Inter,"Microsoft YaHei UI","Microsoft YaHei",sans-serif;overflow:hidden;color-scheme:inherit}
.qxsim[data-theme=dark]{--bg:#0f141e;--panel:#161c28;--panel2:#1e2636;--input:#121823;--line:#2b3548;--lineSoft:#222b3a;--text:#edf2fa;--muted:#94a2b8;--hover:#232d3f;--workspace:#0d121b;--toolbarA:#18202e;--toolbarB:#141a25;--status:#161c28;--button:#1a2231;--shadow:#0006;--action-focus:#91b6ff;--blue-text:#8ab4ff;--warn-text:#f3c169;--teal-text:#4fd1c5;--purple-text:#c49bff}
.qxsim[data-theme=light]{--bg:#eef1f6;--panel:#ffffff;--panel2:#f3f6fb;--input:#f6f8fc;--line:#cfd7e3;--lineSoft:#e3e8f0;--text:#162032;--muted:#55637a;--hover:#eaeff7;--workspace:#ebeff5;--toolbarA:#ffffff;--toolbarB:#f3f6fb;--status:#f6f8fc;--button:#f6f8fc;--shadow:#12203818;--blue-text:#2456bd;--warn-text:#9a6308;--teal-text:#0f766e;--purple-text:#7e22ce}
.qxsim *{box-sizing:border-box}.qxsim button,.qxsim input,.qxsim textarea,.qxsim select{font:inherit;color:inherit}.qxsim button{cursor:pointer}.qxsim button:disabled{opacity:.42;cursor:default}
.qxsim-control,.qxsim-iconbtn,.qxsim-action{height:32px;border:1px solid var(--line);background:var(--input);border-radius:6px}.qxsim-control{min-width:156px;padding:0 28px 0 9px}.qxsim-control.zoom{min-width:78px}.qxsim-iconbtn{width:32px}.qxsim-action{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:0 11px;white-space:nowrap;font-weight:550}.qxsim-action,.qxsim-iconbtn{transition:background-color .14s ease,border-color .14s ease,box-shadow .14s ease;touch-action:manipulation}.qxsim-action:not(:disabled):hover,.qxsim-iconbtn:not(:disabled):hover{border-color:var(--blue);background:var(--hover)}.qxsim-action:not(:disabled):active,.qxsim-iconbtn:not(:disabled):active{background:color-mix(in srgb,var(--blue) 16%,var(--input));box-shadow:inset 0 1px 3px #0002}.qxsim-action.primary{color:#fff;border-color:var(--action-primary);background:var(--action-primary);box-shadow:0 1px 2px #173d8426}.qxsim-action.primary:not(:disabled):hover{color:#fff;border-color:var(--action-primary-hover);background:var(--action-primary-hover);box-shadow:0 2px 5px #173d8433}.qxsim-action.primary:not(:disabled):active{border-color:var(--action-primary-pressed);background:var(--action-primary-pressed);box-shadow:inset 0 2px 4px #0003}.qxsim-action.danger{color:var(--danger)}.qxsim-action.danger:not(:disabled):hover{border-color:var(--danger);background:color-mix(in srgb,var(--danger) 10%,var(--input))}
.qxsim :is(button,select,summary):focus-visible{outline:2px solid var(--action-focus);outline-offset:2px}.qxsim :is(.qxsim-action,.qxsim-iconbtn):disabled{opacity:1;color:var(--muted);background:var(--panel2);border-color:var(--line);box-shadow:none;cursor:not-allowed}.qxsim .qxsim-action[aria-busy=true]{cursor:wait}.qxsim .qxsim-action.primary[aria-busy=true]{color:#fff;background:var(--action-primary);border-color:var(--action-primary)}.qxsim-action[aria-busy=true]:before{content:"";display:inline-block;flex:0 0 12px;width:12px;height:12px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:qxsim-button-spin .7s linear infinite}@keyframes qxsim-button-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.qxsim .qxsim-action,.qxsim .qxsim-iconbtn{transition:none}.qxsim-action[aria-busy=true]:before{animation:none}}
.qxsim-main{position:relative;display:grid;grid-template-columns:clamp(220px,17cqi,280px) minmax(360px,1fr) clamp(310px,22cqi,356px);flex:1;min-height:0}.qxsim-tree,.qxsim-inspector{min-height:0;background:var(--panel)}.qxsim-tree{display:flex;flex-direction:column;border-right:1px solid var(--line)}.qxsim-inspector{display:flex;flex-direction:column;border-left:1px solid var(--line)}.qxsim-pane-head{height:44px;flex:0 0 44px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-bottom:1px solid var(--lineSoft)}.qxsim-pane-title{font-weight:650;font-size:13px}.qxsim-muted{color:var(--muted);font-size:10px}.qxsim-asset-switch{display:grid;grid-template-columns:1fr 1fr;gap:3px;margin:8px 8px 0;padding:3px;border:1px solid var(--line);border-radius:18px;background:var(--input)}.qxsim-asset-switch button{height:29px;min-width:0;border:0;border-radius:15px;background:transparent;color:var(--muted);font-weight:600;white-space:nowrap}.qxsim-asset-switch button.active{color:#fff;background:linear-gradient(#4f86ff,#3c6ed8);box-shadow:0 2px 7px #1d4b9f55}.qxsim-template-tag{padding:1px 5px;border:1px solid currentColor;border-radius:8px;color:#9cc2ff;font-size:9px}.qxsim-template-id{color:var(--muted);font:9px ui-monospace,Consolas,monospace}.qxsim-palette-head{display:flex;align-items:center;justify-content:space-between;gap:4px;margin:0 0 4px;color:var(--muted);font-size:10px}.qxsim-palette-head>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.qxsim-add-mode{display:flex;flex:0 0 auto;gap:2px;padding:1px;border:1px solid var(--line);border-radius:10px;background:var(--input)}.qxsim-add-mode button{height:18px;padding:0 6px;border:0;border-radius:8px;background:transparent;color:var(--muted);font-size:9px}.qxsim-add-mode button.active{color:var(--text);background:var(--hover)}
.qxsim-search{height:32px;margin:8px;display:flex;align-items:center;gap:7px;padding:0 9px;border:1px solid var(--line);border-radius:16px;background:var(--input);color:var(--muted)}.qxsim-search input{min-width:0;flex:1;border:0;outline:0;background:transparent}.qxsim-search button{border:0;background:transparent;color:var(--muted)}.qxsim-tree-scroll{flex:1;min-height:0;overflow:auto;padding:3px 6px 8px}.qxsim-row{position:relative;height:32px;display:flex;align-items:center;gap:6px;padding-right:7px;border:1px solid transparent;border-radius:4px;cursor:pointer;white-space:nowrap;overflow:hidden}.qxsim-row.template-root{height:38px;margin-top:5px;border-top-color:var(--lineSoft);background:color-mix(in srgb,var(--blue) 5%,transparent)}.qxsim-row.template-root:first-child{margin-top:0}.qxsim-row:not(.template-root):before{content:"";position:absolute;left:13px;top:-6px;bottom:16px;border-left:1px solid var(--lineSoft);pointer-events:none}.qxsim-row:hover{background:var(--hover)}.qxsim-row.active{background:linear-gradient(90deg,#3569cf,#315a9f);border-color:#4d7ee4;color:#fff}.qxsim-chevron{width:9px;color:var(--muted);font-size:9px}.qxsim-kind{width:19px;height:19px;display:inline-grid;place-items:center;flex:0 0 19px;border:1px solid currentColor;border-radius:3px;font-size:9px}.qxsim-row-label{min-width:0;overflow:hidden;text-overflow:ellipsis}.qxsim-row-end{margin-left:auto;display:flex;align-items:center;gap:4px;flex:0 0 auto}.qxsim-row.canvas-hidden .qxsim-row-label{opacity:.45}.qxsim-eye{width:20px;height:20px;display:grid;place-items:center;border:0;border-radius:4px;background:transparent;color:var(--muted);font-size:12px;line-height:1}.qxsim-eye:hover{background:var(--hover);color:var(--text)}.qxsim-row.active .qxsim-eye{color:#d7e6ff}.qxsim-row.active .qxsim-eye:hover{background:#ffffff24;color:#fff}.qxsim-eye.off{opacity:.55}.qxsim-incomplete{color:#e4a743;font-size:9px}.qxsim-tree-foot{flex:0 0 auto;padding:5px;border-top:1px solid var(--lineSoft)}.qxsim-hierarchy{margin-bottom:5px;padding:5px;border:1px solid var(--line);border-radius:6px;background:color-mix(in srgb,var(--input) 78%,transparent)}.qxsim-hierarchy-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:3px;font-size:10px}.qxsim-hierarchy-head strong{font-weight:650}.qxsim-hierarchy-head span{max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}.qxsim-parent-row{display:grid;grid-template-columns:minmax(0,1fr) 24px 24px;gap:3px}.qxsim-parent-row select,.qxsim-parent-row button{height:24px;min-width:0;border:1px solid var(--line);border-radius:4px;background:var(--button)}.qxsim-parent-row select{padding:0 5px}.qxsim-hierarchy-note{margin-top:3px;color:var(--muted);font-size:9px;line-height:1.3}.qxsim-add{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px}.qxsim-add button{height:22px;padding:0 4px;border:1px solid var(--line);border-radius:4px;background:var(--button);color:var(--muted);font-size:11px;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.qxsim-add button:hover{color:var(--text);border-color:var(--blue)}
.qxsim-center{min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:var(--workspace)}.qxsim-workspace{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:34px 22px 20px;overflow:auto;background-color:var(--workspace);background-image:radial-gradient(#ffffff0b 1px,transparent 1px),linear-gradient(135deg,#ffffff09 25%,transparent 25%,transparent 75%,#00000008 75%);background-size:4px 4px,24px 24px}.qxsim-stage-shell{position:relative;flex:0 0 auto;max-width:100%;filter:drop-shadow(0 12px 24px #0004)}.qxsim-stage-label{position:absolute;left:0;right:0;top:-27px;display:flex;align-items:center;gap:7px;color:var(--muted);font-size:10px}.qxsim-stage-label b{padding:2px 7px;border:1px solid var(--line);border-radius:9px;background:var(--panel);color:var(--text);font-weight:600}.qxsim-stage{position:relative;max-width:100%;background-color:#28313e;background-image:linear-gradient(45deg,#ffffff08 25%,transparent 25%),linear-gradient(-45deg,#ffffff08 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ffffff08 75%),linear-gradient(-45deg,transparent 75%,#ffffff08 75%),radial-gradient(circle at 50% 45%,#466f9b38,transparent 48%);background-position:0 0,0 8px,8px -8px,-8px 0,0 0;background-size:16px 16px,16px 16px,16px 16px,16px 16px,100% 100%;border:0;outline:0;overflow:hidden;touch-action:none;user-select:none}.qxsim-stage:before,.qxsim-stage:after{content:"";position:absolute;pointer-events:none;opacity:.12}.qxsim-stage:before{left:50%;top:0;bottom:0;border-left:1px dashed #cfe9ff}.qxsim-stage:after{top:50%;left:0;right:0;border-top:1px dashed #cfe9ff}
.qxsim-box{position:absolute;box-sizing:border-box;border:1px solid #cbd5e180;overflow:visible;display:flex;align-items:center;justify-content:center;white-space:pre-wrap;pointer-events:none;transform:rotate(var(--rotation,0deg));transform-origin:center}.qxsim-box.container{border-color:#4ea5e66b;background:transparent}.qxsim-box.textbox,.qxsim-box.textwindow{overflow:hidden}.qxsim-box.cursor{border-style:dashed;background:#4a8eb519}.qxsim-box.reference{border-style:dashed;background:#7365c219}.qxsim-box.grid{background-image:linear-gradient(#6a92bd26 1px,transparent 1px),linear-gradient(90deg,#6a92bd26 1px,transparent 1px);background-size:20px 20px}.qxsim-box.keyhint{border-radius:4px;background:#2b3441b8}.qxsim-box.animation,.qxsim-box.fullscreen{border-style:dotted}.qxsim-box.button{border-radius:6px;background:#202020;box-shadow:inset 0 0 0 1px #ffffff14}.qxsim-box.selected{z-index:2;border:1.5px solid #3b82f6;box-shadow:inset 0 0 0 1px #ffffffd9,0 0 0 1px #ffffffd9,0 0 0 2px #09132680}.qxsim-box.dynamic{border-style:dashed}.qxsim-box.pressed{filter:brightness(.72);transform:rotate(var(--rotation,0deg)) scale(.98)}.qxsim-box-label{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 4px;border-radius:3px;color:#e7edf5;background:#111925a8;text-shadow:0 1px 2px #000;font-size:10px}.qxsim-box.fullscreen>.qxsim-box-label{position:absolute;left:5px;top:5px}.qxsim-handle{position:absolute;width:7px;height:7px;border:1px solid #fff;background:#3b82f6;box-shadow:0 0 0 1px #09132680}.qxsim-handle.hollow{border:1.5px solid #3b82f6;background:#fff;box-shadow:0 0 0 1px #09132680}.qxsim-handle.tl{left:-4px;top:-4px}.qxsim-handle.tr{right:-4px;top:-4px}.qxsim-handle.bl{left:-4px;bottom:-4px}.qxsim-handle.br{right:-4px;bottom:-4px}
.qxsim-status{min-height:30px;display:flex;align-items:center;gap:10px;padding:5px 10px;border-top:1px solid var(--line);background:var(--status);color:var(--muted);font-size:10px}.qxsim-status .spacer{flex:1}.qxsim-community{color:inherit;text-decoration:none;white-space:nowrap}.qxsim-community:hover{color:var(--text);text-decoration:underline}.qxsim-status.error{color:var(--danger)}
.qxsim-inspector-head{padding:9px 11px 8px;border-bottom:1px solid var(--lineSoft)}.qxsim-inspector-line{display:flex;align-items:center;gap:7px}.qxsim-inspector-line strong{font-size:15px}.qxsim-node-id{margin-top:2px;color:var(--muted);font-size:10px}.qxsim-node-id code{color:#4f7fe9}.qxsim-tabs{display:grid;grid-template-columns:1fr 1fr;gap:3px;margin:7px 9px 5px;padding:3px;border:1px solid var(--line);border-radius:17px;background:var(--input)}.qxsim-tabs button{height:28px;border:0;border-radius:14px;background:transparent;color:var(--muted)}.qxsim-tabs button.active{color:#fff;background:linear-gradient(#4c83ff,#3d70dc)}.qxsim-inspector-scroll{flex:1;min-height:0;overflow:auto;padding:0 7px 9px;scrollbar-color:color-mix(in srgb,var(--muted) 55%,transparent) transparent}
.qxsim-section{margin:5px 0;border:1px solid var(--line);border-radius:6px;background:var(--panel2);overflow:hidden}.qxsim-section summary{height:34px;display:flex;align-items:center;gap:7px;padding:0 9px;font-weight:650;cursor:pointer;list-style:none}.qxsim-section summary::-webkit-details-marker{display:none}.qxsim-section summary:before{content:"›";color:var(--muted)}.qxsim-section[open] summary:before{transform:rotate(90deg)}.qxsim-section summary:after{content:"≡";margin-left:auto;color:var(--muted)}.qxsim-section-body{padding:8px 9px 9px;border-top:1px solid var(--lineSoft)}.qxsim-field{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}.qxsim-field:last-child{margin-bottom:0}.qxsim-field-label{display:flex;align-items:center;gap:5px;color:var(--muted);font-size:11px}.qxsim-field small{color:var(--muted)}.qxsim-field input[type=text],.qxsim-field input[type=number],.qxsim-field textarea,.qxsim-field select{width:100%;min-width:0;border:1px solid var(--line);border-radius:5px;outline:0;background:var(--input);padding:5px 7px}.qxsim-field input:focus,.qxsim-field textarea:focus,.qxsim-field select:focus{border-color:var(--blue);box-shadow:0 0 0 2px #4075e52e}.qxsim-field select,.qxsim-field input[type=number]{height:31px}.qxsim-field textarea{resize:vertical}.qxsim-note{padding:7px 8px;border-left:2px solid #dea943;background:color-mix(in srgb,#dea943 10%,var(--panel2));color:var(--muted)}
.qxsim-switch-row{min-height:32px;display:flex;align-items:center;gap:8px;margin-bottom:4px}.qxsim-switch{position:relative;width:40px;height:22px;margin-left:auto;flex:0 0 40px}.qxsim-switch input{position:absolute;opacity:0}.qxsim-switch-track{position:absolute;inset:0;border:1px solid var(--line);border-radius:12px;background:color-mix(in srgb,var(--muted) 28%,var(--input))}.qxsim-switch-track:after{content:"";position:absolute;left:3px;top:3px;width:14px;height:14px;border-radius:50%;background:var(--muted);box-shadow:0 1px 3px #0006;transition:.15s}.qxsim-switch input:checked+.qxsim-switch-track{border-color:#5688f4;background:#477cec}.qxsim-switch input:checked+.qxsim-switch-track:after{left:21px;background:#fff}.qxsim-pair{display:grid;grid-template-columns:42px minmax(0,1fr) minmax(0,1fr);gap:5px;align-items:end;margin-bottom:7px}.qxsim-pair-name{padding-bottom:7px;color:var(--muted);font-size:11px}.qxsim-pair .qxsim-field{margin:0}.qxsim-pair .qxsim-field-label{font-size:10px}.qxsim-axis{display:grid;place-items:center;width:17px;height:17px;border-radius:3px;font-size:10px}.qxsim-axis.x{color:#ff9aa6;background:#6c2733}.qxsim-axis.y{color:#a9e178;background:#2f5726}.qxsim-axis.w,.qxsim-axis.h{color:#8bc7ff;background:#294762}.qxsim-color-row{display:grid;grid-template-columns:34px 1fr;gap:6px}.qxsim-color-swatch{position:relative;width:34px;height:31px;border:1px solid var(--line);border-radius:5px;overflow:hidden;background:#fff}.qxsim-color-swatch input{position:absolute;inset:-8px;width:50px;height:47px;padding:0;border:0;cursor:pointer}.qxsim-percent{display:grid;grid-template-columns:minmax(0,1fr) 58px;gap:7px;align-items:center}.qxsim-percent input[type=range]{width:100%;accent-color:var(--blue)}.qxsim-percent output{height:30px;display:grid;place-items:center;border:1px solid var(--line);border-radius:5px;background:var(--input)}.qxsim-subfields{margin:2px 0 8px 8px;padding:7px 0 2px 9px;border-left:2px solid color-mix(in srgb,var(--blue) 55%,var(--line))}.qxsim-state-field{margin:8px 0}.qxsim-state-label{display:flex;align-items:center;gap:6px;margin-bottom:4px;color:var(--muted);font-size:11px}.qxsim-unsupported{min-height:31px;display:flex;align-items:center;padding:5px 8px;border:1px dashed var(--line);border-radius:5px;background:color-mix(in srgb,var(--muted) 8%,var(--input));color:var(--muted)}.qxsim-state-ref{display:grid;grid-template-columns:32px minmax(0,1fr);height:54px;border:1px dashed var(--line);border-radius:6px;background:color-mix(in srgb,var(--input) 72%,transparent);overflow:hidden}.qxsim-state-ref button{border:0;border-right:1px solid var(--line);background:transparent;color:var(--muted);font-size:22px}.qxsim-state-ref button:hover{color:var(--blue);background:var(--hover)}.qxsim-state-ref select{min-width:0;border:0;outline:0;background:transparent;padding:0 7px}.qxsim-script-actions{display:flex;justify-content:flex-end}.qxsim-script-actions button{height:30px;padding:0 10px;border:1px solid #4779e6;border-radius:5px;color:#fff;background:#2e5cab}.qxsim-empty{padding:22px 10px;text-align:center;color:var(--muted)}

.qxsim-color-editor{margin-bottom:8px}.qxsim-color-editor:last-child{margin-bottom:0}.qxsim-alpha-row{display:grid;grid-template-columns:minmax(0,1fr) 88px;gap:7px;align-items:center}.qxsim-alpha-row input[type=range]{width:100%;min-width:0;margin:0;accent-color:var(--blue)}.qxsim-alpha-value{position:relative}.qxsim-alpha-value input[type=number]{padding-right:23px;appearance:textfield;-moz-appearance:textfield}.qxsim-alpha-value input::-webkit-inner-spin-button,.qxsim-alpha-value input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}.qxsim-alpha-value>span{position:absolute;right:8px;top:50%;transform:translateY(-50%);color:var(--muted);pointer-events:none}.qxsim-field .qxsim-color-error{color:var(--danger)}
.qxsim-toolbar-center{min-width:0}.qxsim-device-switch{display:flex;flex:0 0 auto;gap:2px;padding:2px;border:1px solid var(--line);border-radius:9px;background:var(--input)}.qxsim-device-switch button{height:26px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--muted);font-size:11px;font-weight:600;white-space:nowrap}.qxsim-device-switch button:hover{color:var(--text)}.qxsim-device-switch button.active{color:#fff;background:linear-gradient(#4f86ff,#3c6ed8);box-shadow:0 1px 5px #1d4b9f44}.qxsim-control.ratio{width:150px;min-width:0;padding-right:22px;text-overflow:ellipsis}.qxsim-platform-tag{padding:2px 7px;border:1px solid var(--line);border-radius:9px;background:var(--panel);color:var(--text);font-weight:600;font-size:10px}
` + EDITOR_LAYOUT_CSS + UI_WORKBENCH_CSS + COMPARISON_CSS + SCRIPT_PAGE_CSS + LOGIC_PAGE_CSS + SCRIPT_SYNC_CSS

    const KIND_META = {
      'server-container': [Layers, '客户端控件容器'], container: [Square, '容器节点'], textbox: [Type, '文本框'], cursor: [MousePointer2, '光标检测区域'], reference: [Link2, '模板引用控件'], grid: [Grid2X2, '网格视窗'], image: [Image, '图片'], button: [RectangleHorizontal, '预设按钮'], textwindow: [Text, '文本视窗'], keyhint: [Keyboard, '按键提示'], animation: [Sparkles, '界面动效'], fullscreen: [Maximize, '全屏动效'],
    }
    const CONTROL_TYPES = [
      ['container', '容器节点'], ['textbox', '文本框'], ['cursor', '光标检测'],
      ['reference', '模板引用'], ['grid', '网格视窗'], ['button', '预设按钮'],
      ['textwindow', '文本视窗'], ['keyhint', '按键提示'], ['image', '图片'],
      ['animation', '界面动效'], ['fullscreen', '全屏动效'],
    ]
    const TYPE_KEYS = {
      container: ['isolateNavigation', 'disableKeyEventPassthrough', 'disableCursorEventPassthrough', 'showCursor'],
      textbox: ['fontSize', 'adaptiveFontSize', 'minimumFontSize', 'fontColor', 'bgColor', 'enableOutline', 'outlineColor', 'horizontalAlignment', 'verticalAlignment', 'text'],
      cursor: [],
      reference: ['referencedPrefabId'],
      grid: ['itemPrefabId', 'raycastTarget', 'interactable', 'showScrollBar', 'scrollDirection', 'layoutConstraint', 'layoutConstraintFixedCount', 'cellSizeX', 'cellSizeY', 'spacingX', 'spacingY', 'padding1X', 'padding1Y', 'padding2X', 'padding2Y', 'previewCount'],
      image: ['imageSource', 'imageId', 'imageColor', 'enableMask', 'enableSoftEdge', 'softEdgeMode', 'softEdgeWidthX', 'softEdgeWidthY', 'horizontalSoftRange', 'verticalSoftRange', 'enableFill', 'fillType', 'fillHorizontalType', 'fillVerticalType', 'fillRadial90Type', 'fillRadialType', 'fillAmount', 'reverseMaskArea'],
      button: ['raycastTarget', 'interactable', 'defaultChildId', 'hoverChildId', 'pressedChildId', 'unavailableChildId', 'clickAudioId'],
      textwindow: ['interactable', 'showScrollBar', 'fontSize', 'adaptiveFontSize', 'minimumFontSize', 'fontColor', 'bgColor', 'enableOutline', 'outlineColor', 'horizontalAlignment', 'verticalAlignment', 'text'],
      keyhint: ['keyboardKeyCode', 'controllerKeyCode'],
      animation: ['animationId', 'playSoundEffect', 'layer'],
      fullscreen: ['animationId', 'playSoundEffect'],
    }

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.appendChild(style)
    }
    function useHostTheme() {
      const [theme, setTheme] = React.useState({ value: 'light' })
      React.useLayoutEffect(() => watchTheme((value, mode) => setTheme({ value, mode }), true), [])
      return theme.value
    }
    function argb(value, fallback) {
      const v = Number(value == null ? fallback : value) >>> 0
      return `rgba(${(v >>> 16) & 255},${(v >>> 8) & 255},${v & 255},${((v >>> 24) & 255) / 255})`
    }
    function shape(primitive, color) {
      if (primitive === 'sprite') return { background: 'transparent' }
      if (primitive === 'circle') return { borderRadius: '50%', background: color }
      if (primitive === 'ring') return { borderRadius: '50%', background: color, maskImage: 'radial-gradient(ellipse closest-side,transparent 80%,#000 80%)' }
      const points = PRIMITIVE_POINTS[primitive]
      if (points) return { background: color, clipPath: `polygon(${Array.from({ length: points.length / 2 }, (_, i) => `${(points[2*i]+.5)*100}% ${(points[2*i+1]+.5)*100}%`).join(',')})` }
      if (primitive === 'missing') return { background: '#4822285c', border: '1px dashed #ff7481' }
      return { background: color }
    }
    const callApi = api
    function downloadBase64(result) {
      let binary
      try {
        binary = atob(result.data)
      } catch {
        throw new Error(t('导出内容解码失败，请重试或刷新页面'))
      }
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType || 'application/octet-stream' }))
      const link = document.createElement('a')
      link.href = url; link.download = result.filename || 'qxqy-export'
      link.rel = 'noopener'
      link.style.display = 'none'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }
    async function fileBase64(file) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      let binary = ''
      const chunk = 0x8000
      for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
      return btoa(binary)
    }
    const optionValue = (option) => typeof option === 'object' ? option.value : option
    const optionLabel = (option) => t(typeof option === 'object' ? option.label : option)

    const DEVICE_GROUPS = [
      { key: 'KEYBOARD', label: 'PC', title: 'PC KEYBOARD 画布：1600×900 / 2100×900' },
      { key: 'TOUCHSCREEN', label: '手机', title: '手机 TOUCHSCREEN 画布：1280×720 / 1560×720 / 1280×960' },
    ]
    // 预设 id 即比例编码（pc-16-9 → 16:9，mobile-19.5-9 → 19.5:9）。
    function presetRatio(preset) {
      return String(preset.id || '').split('-').slice(1).join(':')
    }
    function ratioText(width, height) {
      const gcd = (a, b) => (b ? gcd(b, a % b) : a)
      const d = gcd(Math.round(width), Math.round(height)) || 1
      return `${Math.round(width) / d}:${Math.round(height) / d}`
    }

    function PercentField({ field, commit, registerFlush }) {
      const serverPercent = Math.round(Number(field.value || 0) * 100)
      const [percent, setPercent] = React.useState(serverPercent)
      const rangeRef = React.useRef(null)
      const pending = React.useRef(null)
      const inFlight = React.useRef(0)
      const lastFlushed = React.useRef(null)
      const latest = React.useRef({ key: field.key, serverPercent, commit, readonly: !!field.readonly })
      latest.current = { key: field.key, serverPercent, commit, readonly: !!field.readonly }
      React.useEffect(() => {
        if (!pending.current && inFlight.current === 0) setPercent(serverPercent)
      }, [serverPercent])
      function sendCommit(nextPercent) {
        if (pending.current) {
          clearTimeout(pending.current.timer)
          pending.current = null
        }
        const { key, commit: save } = latest.current
        inFlight.current += 1
        Promise.resolve(save(key, nextPercent / 100)).finally(() => { inFlight.current -= 1 })
      }
      function flush() {
        if (pending.current) sendCommit(pending.current.percent)
      }
      React.useEffect(() => {
        const el = rangeRef.current
        const onNativeChange = event => {
          if (latest.current.readonly) return
          const raw = Number(event.currentTarget.value)
          if (!Number.isFinite(raw)) return
          const nextPercent = Math.max(0, Math.min(100, Math.round(raw)))
          setPercent(nextPercent)
          if (pending.current || nextPercent !== latest.current.serverPercent) {
            sendCommit(nextPercent)
            lastFlushed.current = nextPercent
            queueMicrotask(() => { if (lastFlushed.current === nextPercent) lastFlushed.current = null })
          }
        }
        el?.addEventListener('change', onNativeChange)
        const unregister = registerFlush?.({ flush, isPending: () => Boolean(pending.current) })
        return () => {
          el?.removeEventListener('change', onNativeChange)
          unregister?.()
          flush()
        }
      }, [registerFlush])
      function onSlide(event) {
        if (field.readonly) return
        const raw = Number(event.target.value)
        if (!Number.isFinite(raw)) return
        const nextPercent = Math.max(0, Math.min(100, Math.round(raw)))
        setPercent(nextPercent)
        if (lastFlushed.current === nextPercent) {
          lastFlushed.current = null
          return
        }
        if (pending.current) clearTimeout(pending.current.timer)
        pending.current = { percent: nextPercent, timer: setTimeout(flush, SLIDER_DEBOUNCE_MS) }
      }
      return e('label', { className: 'qxsim-field' },
        e('span', { className: 'qxsim-field-label' }, t(field.label)),
        e('span', { className: 'qxsim-percent' },
          e('input', { ref: rangeRef, type: 'range', min: 0, max: 100, value: percent, disabled: !!field.readonly, onChange: onSlide, onBlur: flush }),
          e('output', null, `${percent}%`)))
    }

    function DraftField({ field, commit, axis, registerFlush }) {
      const initial = field.value == null ? '' : String(field.value)
      const [draft, setDraft] = React.useState(initial)
      React.useEffect(() => setDraft(field.value == null ? '' : String(field.value)), [field.value, field.type])
      if (field.type === 'note') return e('div', { className: 'qxsim-note' }, t(field.value || field.label))
      if (field.readonly && (field.evidence === 'N' || field.evidence === 'U')) return e('div', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t(field.label)), e('div', { className: 'qxsim-unsupported' }, field.value == null ? t('尚无可编辑值') : String(field.value)))
      if (field.type === 'bool') return e('div', { className: 'qxsim-switch-row' }, e('span', null, t(field.label)), e('label', { className: 'qxsim-switch' }, e('input', { type: 'checkbox', checked: !!field.value, disabled: !!field.readonly, onChange: (event) => commit(field.key, event.target.checked) }), e('span', { className: 'qxsim-switch-track' })))
      if (field.type === 'enum') {
        const options = [...(field.options || [])]
        const current = String(field.value ?? '')
        if (!options.some((option) => String(optionValue(option)) === current)) {
          options.unshift({ value: field.value ?? '', label: t`未识别选项 ${field.unknownValue ?? (current || t('空'))}（保留原值）` })
        }
        return e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t(field.label)), e('select', { value: current, disabled: !!field.readonly, onChange: (event) => commit(field.key, event.target.value) }, options.map((option) => e('option', { key: String(optionValue(option)), value: optionValue(option) }, optionLabel(option)))))
      }
      if (field.type === 'percent') return e(PercentField, { field, commit, registerFlush })
      if (field.type === 'color') return e(ColorField, { field, commit, registerFlush })
      const inputProps = { value: draft, disabled: !!field.readonly, readOnly: !!field.readonly, onChange: (event) => setDraft(event.target.value), onBlur: () => { if (!field.readonly) commit(field.key, draft) }, onKeyDown: (event) => { if (event.key === 'Enter' && field.type !== 'text') event.currentTarget.blur(); if (event.key === 'Escape') setDraft(field.value == null ? '' : String(field.value)) } }
      return e('label', { className: 'qxsim-field', 'data-quick-start-target': field.key === 'text' ? 'text' : undefined }, e('span', { className: 'qxsim-field-label' }, axis ? e('b', { className: `qxsim-axis ${axis.toLowerCase()}` }, axis) : null, t(field.label)), field.type === 'text' ? e('textarea', { ...inputProps, rows: 4 }) : e('input', { ...inputProps, type: field.type === 'number' ? 'number' : 'text', step: field.type === 'number' ? 'any' : undefined }))
    }
    function Section({ title, open = true, children }) { return e('details', { className: 'qxsim-section', open }, e('summary', null, title), e('div', { className: 'qxsim-section-body' }, children)) }
    function mapFields(fields) { const out = {}; for (const field of fields || []) out[field.key] = field; return out }
    function Pair({ label, x, y, xAxis = 'X', yAxis = 'Y', commit, registerFlush }) { return e('div', { className: 'qxsim-pair' }, e('div', { className: 'qxsim-pair-name' }, label), e(DraftField, { field: x, axis: xAxis, commit, registerFlush }), e(DraftField, { field: y, axis: yAxis, commit, registerFlush })) }
    function NodeReferenceField({ field, commit, createStateChild }) {
      return e('div', { className: 'qxsim-state-field' },
        e('div', { className: 'qxsim-state-label' }, t(field.label)),
        e('div', { className: 'qxsim-state-ref' },
          e('button', { title: t`新建并绑定${t(field.label)}图片`, onClick: () => createStateChild(field.key, t(field.label)) }, '+'),
          e('select', { value: String(field.value ?? ''), 'aria-label': t(field.label), onChange: (event) => commit(field.key, event.target.value) }, (field.options || []).map((option) => e('option', { key: String(optionValue(option)), value: optionValue(option) }, optionLabel(option))))))
    }
    const anchorGrid = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right']
    function AnchorPicker({ field, commit }) {
      return e('div', { className: 'qxsim-anchor-picker' },
        e('div', { role: 'group', 'aria-label': t(field.label) }, anchorGrid.map(value => {
          const option = field.options.find(item => item.value === value)
          if (!option) return null
          const label = t(option.label)
          return e('button', { key: value, title: label, 'aria-label': label, 'aria-pressed': field.value === value,
            disabled: field.readonly, onClick: () => { if (value !== field.value) commit(field.key, value) } })
        })), e(DraftField, { field, commit }))
    }
    function BaseInspector({ inspector, assetType, commit, registerFlush, createStateChild, restoreFields }) {
      const boundCommit = React.useCallback((key, value) => commit(key, value, inspector.id, assetType), [commit, inspector.id, assetType])
      const f = mapFields(inspector.fields)
      const renderField = (field) => field?.type === 'node'
        ? e(NodeReferenceField, { key: field.key, field, commit: boundCommit, createStateChild })
        : field ? e(DraftField, { key: field.key, field, commit: boundCommit, registerFlush }) : null
      let typeFields = (TYPE_KEYS[inspector.kind] || []).map((key) => f[key]).filter(Boolean).map(renderField)
      let typeSections = null
      if (inspector.kind === 'image') {
        const fillDirection = f.fillType?.value === 'Horizontal' ? f.fillHorizontalType
          : f.fillType?.value === 'Vertical' ? f.fillVerticalType
            : f.fillType?.value === 'Radial90' ? f.fillRadial90Type : f.fillRadialType
        const maskFields = [
          renderField(f.enableMask),
          renderField(f.enableSoftEdge),
          f.enableSoftEdge?.value ? e('div', { className: 'qxsim-subfields', key: 'soft-fields' }, renderField(f.softEdgeMode), e(Pair, { label: t('羽化宽度'), x: f.softEdgeWidthX, y: f.softEdgeWidthY, commit: boundCommit, registerFlush }), e(Pair, { label: t('羽化范围'), x: f.horizontalSoftRange, y: f.verticalSoftRange, commit: boundCommit, registerFlush })) : null,
          renderField(f.enableFill),
          f.enableFill?.value ? e('div', { className: 'qxsim-subfields', key: 'fill-fields' }, renderField(f.fillType), renderField(fillDirection), renderField(f.fillAmount)) : null,
          renderField(f.reverseMaskArea),
        ]
        typeSections = e(React.Fragment, null,
          e(Section, { title: t('图片设置') }, renderField(f.imageSource), renderField(f.imageId),
            e(ImageTypeField, { imageId: f.imageId?.value, imageSource: f.imageSource?.value, value: f.imageType?.value, commit: boundCommit }), renderField(f.imageColor)),
          e(Section, { title: t('遮罩设置') }, maskFields))
      }
      const typeTitle = inspector.kind === 'textbox' ? t('文本框设置') : inspector.kind === 'button' ? t('按钮设置') : t`${t(inspector.label)}设置`
      return e(React.Fragment, null,
        e(Section, { title: t('节点信息'), open: false }, e(DraftField, { field: f.name, commit: boundCommit, registerFlush })),
        e(Section, { title: t('变换') }, f.posX ? e(Pair, { label: t('位置'), x: f.posX, y: f.posY, commit: boundCommit, registerFlush }) : null,
          f.width ? e(Pair, { label: t('大小'), x: f.width, y: f.height, xAxis: 'W', yAxis: 'H', commit: boundCommit, registerFlush }) : null,
          (f.rotationX || f.rotationY || f.rotationZ) && e('div', { className: 'qxsim-pair qxsim-rotation' },
            e('div', { className: 'qxsim-pair-name' }, t('旋转')), ['X', 'Y', 'Z'].map(axis => f['rotation' + axis] ? e(DraftField, { key: axis, axis, field: f['rotation' + axis], commit: boundCommit, registerFlush }) : null)),
          renderField(f.syncAllDevices), restoreFields),
        (f.anchorType || f.anchorMinX || f.anchorMaxX || f.pivotX) && e(Section, { title: t('锚点') },
          f.anchorType && e(AnchorPicker, { field: f.anchorType, commit: boundCommit }),
          f.anchorMinX ? e(Pair, { label: 'Min', x: f.anchorMinX, y: f.anchorMinY, commit: boundCommit, registerFlush }) : null,
          f.anchorMaxX ? e(Pair, { label: 'Max', x: f.anchorMaxX, y: f.anchorMaxY, commit: boundCommit, registerFlush }) : null,
          f.pivotX ? e(Pair, { label: t('中心'), x: f.pivotX, y: f.pivotY, commit: boundCommit, registerFlush }) : null),
        e(Section, { title: t('创建设置') }, f.active ? e(DraftField, { field: f.active, commit: boundCommit, registerFlush }) : null, f.visible ? e(DraftField, { field: f.visible, commit: boundCommit, registerFlush }) : null),
        typeSections || (typeFields.length ? e(Section, { title: typeTitle }, typeFields) : null),
        f.canControllerFocus ? e(Section, { title: t('手柄导航'), open: false }, e(DraftField, { field: f.canControllerFocus, commit: boundCommit, registerFlush })) : null,
        f.incomplete ? e(Section, { title: t('实现状态') }, e(DraftField, { field: f.incomplete, commit: boundCommit, registerFlush })) : null)
    }
    const memoize = typeof React.memo === 'function' ? React.memo : (fn => fn)
    const TreeRow = memoize(function TreeRow({
      id, guid, kind, name, label, depth, childCount, incomplete,
      template, active, canvasHidden, selfHidden, closed, searching,
      onSelect, onToggleBranch, onToggleVisible,
    }) {
      const meta = KIND_META[kind] || [Square, label]
      const displayGuid = guid ?? id
      const toggleLabel = closed ? t`展开 ${name}` : t`收起 ${name}`
      return e('div', {
        className: `qxsim-row${template ? ' template-root' : ''}${active ? ' active' : ''}${canvasHidden ? ' canvas-hidden' : ''}`,
        style: { paddingLeft: 6 + depth * 14 },
        title: `${t(meta[1])} / ${name} / GUID ${displayGuid}`,
        onClick: () => onSelect(id),
      },
      childCount && !searching
        ? e('button', {
          className: 'qxsim-chevron', type: 'button', title: toggleLabel, 'aria-label': toggleLabel,
          'aria-expanded': !closed, onClick: event => onToggleBranch(event, id),
        }, icon(closed ? ChevronRight : ChevronDown, 14))
        : e('span', { className: 'qxsim-chevron' }),
      e('span', { className: 'qxsim-kind' }, icon(meta[0], 15)),
      e('div', { className: 'qxsim-row-name' }, e('span', { className: 'qxsim-row-label' }, name), template && e('span', { className: 'qxsim-template-id' }, t('模板'), ` #${displayGuid}`)),
      e('span', { className: 'qxsim-row-end' }, incomplete ? e('span', { className: 'qxsim-incomplete' }, t('暂不支持')) : null,
        e('button', {
          className: `qxsim-eye${selfHidden ? ' off' : ''}`, type: 'button',
          title: selfHidden ? t('在画布上显示（不影响控件初始可见性）') : t('在画布上隐藏（不影响控件初始可见性）'),
          'aria-label': t`${name}画布可见性`, 'aria-pressed': !selfHidden,
          onClick: event => onToggleVisible(event, id),
        }, icon(selfHidden ? EyeOff : Eye, 15))))
    })
    function buildLogicBaseline(serverLogic) {
      const base = cloneServerLogic(serverLogic)
      const json = {}
      for (const key of LOGIC_SECTIONS) json[key] = logicSectionJson(base[key])
      return { source: serverLogic, base, json }
    }
    function ControlGuidEditor({ inspector, autofill, onSave, onClient }) {
      const label = inspector.kind === 'server-container' ? t('服务端控件索引') : t('客户端控件索引')
      const [draft, setDraft] = React.useState(String(inspector.guid ?? ''))
      const [automatic, setAutomatic] = React.useState(false)
      const [copied, setCopied] = React.useState(false)
      const guidInput = React.useRef(null)
      React.useEffect(() => {
        if (!copied) return
        const timer = setTimeout(() => setCopied(false), 1500)
        return () => clearTimeout(timer)
      }, [copied])
      async function copyGuid() {
        try { await navigator.clipboard.writeText(draft.trim()); setCopied(true) }
        catch { guidInput.current?.select() }
      }
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      React.useEffect(() => { setDraft(String(inspector.guid ?? '')); setAutomatic(false); setError('') }, [inspector.id, inspector.guid])
      const canAutofill = autofill?.count > 1 && autofill.selectedOffset >= 0
      const firstGuid = /^[0-9]+$/.test(draft.trim()) ? Number(draft) - (autofill?.selectedOffset || 0) : NaN
      const lastGuid = firstGuid + (autofill?.count || 0) - 1
      const validRange = isValidGuid(firstGuid) && isValidGuid(lastGuid)
      async function submit(event) {
        event.preventDefault()
        const value = draft.trim()
        if (!/^[0-9]+$/.test(value) || !isValidGuid(value)) {
          setError(t`索引范围：${GUID_MIN}–${GUID_MAX}`)
          return
        }
        setBusy(true); setError('')
        try { await onSave(inspector.id, Number(value), automatic && canAutofill) }
        catch (reason) { setError(reason?.message || String(reason)) }
        finally { setBusy(false) }
      }
      const copyLabel = copied ? t('已复制') : t('复制 GUID')
      return e('form', { onSubmit: submit, 'data-quick-start-target': 'control-guid' },
        e('div', { className: 'qxsim-guid-row' },
          e('span', { title: label }, 'GUID'),
          e('input', { ref: guidInput, type: 'text', inputMode: 'numeric', 'aria-label': label, title: label, value: draft, disabled: busy, onChange: (event) => { setDraft(event.target.value); setCopied(false); setError('') }, onKeyDown: (event) => { if (event.key === 'Escape') { setDraft(String(inspector.guid)); setError('') } } }),
          e('button', { type: 'button', className: 'qxsim-iconbtn', 'aria-label': copyLabel, title: copyLabel, onClick: copyGuid }, icon(copied ? Check : Copy, 14)),
          e('button', { type: 'submit', className: 'qxsim-action', disabled: busy || (!automatic && draft.trim() === String(inspector.guid)) || (automatic && !validRange) }, busy ? t('保存中') : t('修改'))),
        autofill ? e('label', { className: 'qxsim-guid-auto' },
          e('input', { type: 'checkbox', checked: automatic && canAutofill, disabled: busy || !canAutofill, onChange: event => setAutomatic(event.target.checked) }),
          t('自动修改其他控件 GUID'), !canAutofill ? e('small', null, t('无其他客户端控件')) : null)
          : e('button', { type: 'button', className: 'qxsim-guid-link', onClick: onClient }, t('去客户端自动修改其他控件 GUID')),
        automatic && canAutofill ? e('div', { className: 'qxsim-note', 'aria-label': t('自动填充索引预览') },
          t`以当前控件为基准，按 GIA 导入顺序填充 ${autofill.count} 个控件（${autofill.templateCount} 个模板及其子控件）。`,
          e('div', null, validRange ? t`索引范围：${firstGuid}–${lastGuid}` : t('索引范围超出有效范围，请检查输入。')),
          e('div', null, t('适用于整批导入后未增删、重排的模板。服务端界面和脚本索引需单独填写。'))) : null,
        error ? e('div', { role: 'alert', className: 'qxsim-note' }, t(error)) : null)
    }
    function ControlScriptTab({ snap, addScriptMounted, mountScriptTo, unmountScript, openScript }) {
      const mountedScripts = [], otherScripts = []
      for (const script of snap.scripts || []) {
        const here = script.controlId === snap.selectedId && (script.controlAsset || 'server-control-template') === snap.asset.type
        if (here) mountedScripts.push(script)
        else otherScripts.push(script)
      }
      return e(React.Fragment, null,
        e(Section, { title: t('挂载到该控件的脚本') },
          mountedScripts.length ? mountedScripts.map((script) => e('div', { key: script.id, className: 'qxsim-script-list-row' },
            e('button', { className: 'qxsim-script-asset', onClick: () => openScript(script.id) },
              e('strong', null, script.path || t('(未命名脚本)')),
              e('small', null, t`脚本 ${script.id}`)),
            e('button', { className: 'qxsim-iconbtn', title: t('解除挂载（保留脚本）'), onClick: () => unmountScript(script.id) }, '⤫')))
            : e('div', { className: 'qxsim-note' }, t('该控件尚未挂载脚本。脚本挂载到客户端控件后才会在试玩时生效。'))),
        e(Section, { title: t('挂载已有脚本'), open: false },
          otherScripts.length ? e('label', { className: 'qxsim-field' },
            e('span', { className: 'qxsim-field-label' }, t('选择脚本挂载到该控件')),
            e('select', { value: '', 'aria-label': t('选择脚本挂载到该控件'), onChange: (event) => { const id = event.target.value; event.target.value = ''; if (id) mountScriptTo(id) } },
              e('option', { value: '' }, t('选择脚本…')),
              otherScripts.map((script) => e('option', { key: script.id, value: script.id }, `${script.path || t('(未命名脚本)')} / ${script.id}${script.mounted ? t`（当前挂载于 ${t(script.assetLabel)} / ${script.controlName}，将移动到此控件）` : t('（未挂载）')}`))))
            : e('div', { className: 'qxsim-note' }, t('存档内还没有其他脚本，可点击下方按钮新建。')),
          e('div', { className: 'qxsim-script-actions', style: { marginTop: 8 } }, e('button', { onClick: () => addScriptMounted(snap.selectedId) }, t('＋ 新建脚本并挂载到此控件')))))
    }
    function parentContainer(root, selectedId) {
      let selected = null; let parent = null
      function walk(node, p) { if (node.id === selectedId) { selected = node; parent = p }; for (const child of node.children || []) walk(child, node) }
      walk(root, null)
      if (selected?.kind === 'container') return selected.id
      if (selected?.kind === 'server-container') return selected.children?.find((child) => child.kind === 'container')?.id || selected.id
      while (parent && parent.kind !== 'container') { let next = null; function find(node) { for (const child of node.children || []) { if (child === parent) next = node; find(child) } }; find(root); parent = next }
      return parent?.id || root.children?.find((child) => child.kind === 'container')?.id
    }
    function childParent(root, selectedId) {
      let selected = null
      function walk(node) { if (node.id === selectedId) selected = node; for (const child of node.children || []) walk(child) }
      walk(root)
      if (selected && selected.kind !== 'server-container') return selected.id
      return parentContainer(root, selectedId)
    }
    function renderControl(item, snap, canvasWidth, canvasHeight, zoom, fontFamily, selectionOnly = false) {
      const box = item; const kind = item.kind
      const textKind = kind === 'textbox' || kind === 'textwindow'
      const left = box.renderLeft ?? box.left; const bottom = box.renderBottom ?? box.bottom
      const width = box.renderWidth ?? box.width; const height = box.renderHeight ?? box.height
      const rotationZ = box.renderRotationZ ?? item.rotationZ ?? 0
      const style = { left: `${left / canvasWidth * 100}%`, bottom: `${bottom / canvasHeight * 100}%`, width: `${width / canvasWidth * 100}%`, height: `${height / canvasHeight * 100}%`, '--rotation': `${-Number(rotationZ)}deg`, fontSize: Math.max(8, Math.min(40, Number(item.fontSize || 12))), color: textKind ? argb(item.fontColor, 0xffffffff) : '#fff' }
      Object.assign(style, controlTransformStyle(box, canvasWidth, canvasHeight))
      if (selectionOnly) return e('div', { className: 'qxsim-box selected qxsim-selection', 'data-selection-id': item.id,
        style: { ...style, background: 'transparent', zIndex: 2 } },
        ['tl', 'tr', 'bl', 'br'].map(pos => e('i', { key: pos, className: `qxsim-handle ${pos}${kind === 'container' ? ' hollow' : ''}` })))
      if (textKind && fontFamily) style.fontFamily = fontFamily
      const filledPrimitive = kind === 'image' && item.primitive !== 'sprite' && item.enableFill
      if (kind === 'image' && !filledPrimitive) Object.assign(style, shape(item.primitive, argb(item.imageColor, 0xffffffff)))
      else if (filledPrimitive) {
        // Keep shape clipping on the artwork and progress clipping on its
        // wrapper, so a radial cut also works on triangles, stars and rings.
        style.background = 'transparent'
        const clip = imageFillClip(item, 1, 1)
        if (clip?.kind === 'empty') style.clipPath = 'inset(50%)'
        else if (clip?.kind === 'rect') style.clipPath = `inset(${(clip.y + .5) * 100}% ${(0.5 - clip.x - clip.width) * 100}% ${(0.5 - clip.y - clip.height) * 100}% ${(clip.x + .5) * 100}%)`
        else if (clip?.kind === 'polygon') style.clipPath = `polygon(${Array.from({ length: clip.points.length / 2 }, (_, i) => `${(clip.points[i * 2] + .5) * 100}% ${(clip.points[i * 2 + 1] + .5) * 100}%`).join(',')})`
      }
      else if (textKind) {
        const anchor = textAnchor(item)
        style.background = argb(item.bgColor, 0x00ffffff)
        style.justifyContent = anchor.x === 1 ? 'flex-end' : anchor.x === 0.5 ? 'center' : 'flex-start'
        style.alignItems = anchor.y === 1 ? 'flex-end' : anchor.y === 0.5 ? 'center' : 'flex-start'
        if (item.enableOutline && !item.textLayout?.richLines) {
          style.WebkitTextStroke = `${outlineWidth(item.textLayout?.fontSize ?? item.fontSize ?? 12) * zoom}px ${argb(item.outlineColor, 0xff000000)}`
          style.paintOrder = 'stroke fill'
        }
      }
      else if (kind === 'container') style.background = 'transparent'
      else if (kind === 'button') style.borderRadius = `${BUTTON_RADIUS * zoom}px`
      else if (kind === 'keyhint') { style.background = 'transparent'; style.border = 'none' }
      const content = kind === 'keyhint' ? e(KeyHintPreview, { item, zoom }) : kind === 'image' && item.primitive === 'sprite' ? e(ImagePreview, { key: imageAssetKey(item.imageId, item.imageSource), item }) : textKind ? e(TextPreview, { item, zoom, fontFamily }) : kind === 'image' && item.primitive === 'missing' ? e('span', { className: 'qxsim-box-label' }, t`缺少图片 ${item.imageId || ''}`) : kind !== 'container' && kind !== 'image' ? e('span', { className: 'qxsim-box-label' }, item.name || t(KIND_META[kind]?.[1]) || kind) : null
      return e('div', { key: item.id, 'data-control-id': item.id, className: `qxsim-box ${kind}${item.instantiated ? ' dynamic' : ''}${item.pressed ? ' pressed' : ''}`, style }, filledPrimitive
        ? e('div', { style: { position: 'absolute', inset: 0, ...shape(item.primitive, argb(item.imageColor, 0xffffffff)) } }, content) : content)
    }

    // Percentage-sized children need the full canvas aspect ratio inside the frame.
    const stageFrame = { border: 0 }
    function artwork(boxes, snap, canvasWidth, canvasHeight, zoom, fontFamily) {
      return e(PlaySurface, { boxes, canvasWidth, canvasHeight, fontFamily,
        fallback: () => e(MaskedControls, { boxes, canvasWidth, canvasHeight,
          renderControl: item => renderControl(item, snap, canvasWidth, canvasHeight, zoom, fontFamily) }) })
    }
    function ExportPreview({ snapshot, fontFamily, backdrop = 'checker' }) {
      const ref = React.useRef(null)
      const [size, setSize] = React.useState({ width: 560, height: 300 })
      React.useEffect(() => {
        const observer = new ResizeObserver(entries => setSize({ width: entries[0].contentRect.width, height: entries[0].contentRect.height }))
        observer.observe(ref.current)
        return () => observer.disconnect()
      }, [])
      const { width: cw, height: ch } = snapshot.canvas
      const width = Math.max(1, Math.min(size.width, size.height * cw / ch))
      const boxes = snapshot.boxes.filter(box => box.kind !== 'server-container' && box.visible && box.visibleInHierarchy !== false)
      return e('div', { ref, className: 'qxsim-export-canvas' },
        e('div', { className: 'qxsim-stage', 'data-backdrop': backdrop, 'data-export-preview-id': snapshot.selectedId, style: { ...stageFrame, width: `${width}px`, aspectRatio: `${cw}/${ch}` } },
          artwork(boxes, snapshot, cw, ch, width / cw, fontFamily)))
    }
    function SaveDialog({ savePath, setSavePath, saving, error, onClose, onSubmit }) {
      const dialogRef = React.useRef(null)
      const downOnSelf = React.useRef(false)
      React.useLayoutEffect(() => {
        const el = dialogRef.current
        if (el && !el.open) el.showModal?.()
      }, [])
      return e('dialog', {
        ref: dialogRef,
        className: 'qxsim-modal qxsim-save-dialog',
        'aria-label': t('保存到工作区'),
        onCancel: event => { event.preventDefault(); if (!saving) onClose() },
        onMouseDown: event => { downOnSelf.current = event.target === event.currentTarget },
        onClick: event => {
          if (saving || !downOnSelf.current || event.target !== event.currentTarget) return
          const r = event.currentTarget.getBoundingClientRect()
          if (r.width > 0 && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) onClose()
        },
      },
        e('form', { onSubmit: event => { event.preventDefault(); onSubmit() } },
          e('h2', null, t('保存到工作区')),
          e('label', null, t('存档相对路径'), e('input', { autoFocus: true, required: true, value: savePath, disabled: saving, onChange: event => setSavePath(event.target.value) })),
          error ? e('div', { role: 'alert' }, t(error)) : null,
          e('footer', null,
            e('button', { className: 'qxsim-action', type: 'button', disabled: saving, onClick: onClose }, t('取消')),
            e('button', { className: 'qxsim-action primary', type: 'submit', disabled: saving || !savePath.trim() }, saving ? t('保存中…') : t('保存')))))
    }

    function SimulatorView({ sessionId }) {
      const locale = useLocale()
      const theme = useHostTheme()
      const [snap, setSnap] = React.useState(null); const snapRef = React.useRef(null); const queueRef = React.useRef(Promise.resolve())
      const [error, setError] = React.useState('')
      const [fontFamily, setFontFamily] = React.useState(null)
      const [fontSettingsOpen, setFontSettingsOpen] = React.useState(false)
      React.useEffect(() => {
        let active = true
        loadBrowserFont().then(family => { if (active) setFontFamily(family) }, reason => {
          if (active) setError(reason?.message || t('本地字体加载失败'))
        })
        return () => { active = false }
      }, [])
      const playLauncher = usePlayLauncher({ embed: readOnly, sessionId, api: callApi, onError: setError, playUrl: (id, attach) => {
        const url = new URL(playUrl(id), window.location.href)
        if (readOnly) url.searchParams.set('preview', attach ? 'attach' : 'start')
        if (tutorial.active) url.searchParams.set('quickStart', QUICK_START_ID)
        return url.href
      } })
      const [savePath, setSavePath] = React.useState(null)
      const [saving, setSaving] = React.useState(false)
      const [refreshingImage, setRefreshingImage] = React.useState(false)
      const [refreshingCatalogs, setRefreshingCatalogs] = React.useState(false)
      const catalogChecks = React.useRef(new Map())
      const [notice, setNotice] = React.useState(''); const fileInputRef = React.useRef(null)
      const [exportWarnings, setExportWarnings] = React.useState([])
      const [exportMode, setExportMode] = React.useState('')
      const [exported, setExported] = React.useState('')
      const [syncStatus, setSyncStatus] = React.useState('')
      React.useEffect(() => { setExportMode(''); setExported(''); setSyncStatus('') }, [sessionId])
      const [picker, setPicker] = React.useState(null)
      const [reloading, setReloading] = React.useState(false)
      const [reloadNotice, setReloadNotice] = React.useState('')
      const [projectKey, resetProject] = React.useReducer(key => key + 1, 0)
      React.useEffect(() => {
        if (!reloadNotice) return
        const timer = setTimeout(() => setReloadNotice(''), 4500)
        return () => clearTimeout(timer)
      }, [reloadNotice, projectKey])
      const [syncDraft, setSyncDraft] = React.useState(false)
      const [pane, setPane] = React.useState('properties')
      const [adding, setAdding] = React.useState(false)
      const [page, setPage] = React.useState('ui'); const [inspectorTab, setInspectorTab] = React.useState('base')
      const [tutorialLocation, setTutorialLocation] = React.useState(null)
      const [zoom, setZoom] = React.useState('fit'); const [hiddenCanvasIds, setHiddenCanvasIds] = React.useState({}); const [search, setSearch] = React.useState(''); const [addMode, setAddMode] = React.useState('template')
      const [backdrop, setBackdrop] = React.useState(readStoredBackdrop)
      const changeBackdrop = React.useCallback((next) => {
        setBackdrop(next)
        writeStoredBackdrop(next)
      }, [])
      const [cleanPreview, setCleanPreview] = React.useState(false)
      const [tempCleanPreview, setTempCleanPreview] = React.useState(false)
      const [selectionHidden, setSelectionHidden] = React.useState(false)
      const [nudgePreview, setNudgePreview] = React.useState(null)
      const nudgeRef = React.useRef(null)
      const [collapsedByAsset, setCollapsedByAsset] = React.useState({})
      const query = search.trim().toLowerCase()
      const treeList = React.useRef(null)
      const revealRow = React.useRef(false)
      React.useEffect(() => { setCollapsedByAsset({}) }, [sessionId])
      React.useLayoutEffect(() => {
        if (!revealRow.current || query || !treeList.current?.clientHeight) return
        treeList.current.querySelector('.qxsim-row.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        revealRow.current = false
      }, [snap, query, page, pane])
      const [selectedScriptId, setSelectedScriptId] = React.useState('')
      const [scriptDraft, setScriptDraft] = React.useState(null)
      const [logicDraft, setLogicDraft] = React.useState({ version: 1, rules: [], dirty: false })
      const projectEpoch = React.useRef(0)
      const pendingFlushes = React.useRef(new Set())
      const registerFlush = React.useCallback((entry) => {
        const item = typeof entry === 'function' ? { flush: entry, isPending: () => false } : entry
        pendingFlushes.current.add(item)
        return () => pendingFlushes.current.delete(item)
      }, [])
      const flushPendingCommits = React.useCallback(() => {
        for (const item of [...pendingFlushes.current]) item.flush()
      }, [])
      const hasPendingCommits = React.useCallback(() => {
        for (const item of pendingFlushes.current) {
          if (item.isPending?.()) return true
        }
        return false
      }, [])
      const logicBaseline = React.useMemo(() => buildLogicBaseline(snap?.serverLogic), [snap?.serverLogic])
      const logicBaselineRef = React.useRef(logicBaseline)
      logicBaselineRef.current = logicBaseline
      function getLogicBaseline(serverLogic = snapRef.current?.serverLogic) {
        if (logicBaselineRef.current.source === serverLogic) return logicBaselineRef.current
        const built = buildLogicBaseline(serverLogic)
        logicBaselineRef.current = built
        return built
      }
      const draftDirty = Boolean(logicDraft.dirty || scriptDraft?.dirty || syncDraft)
      const hasDraft = React.useRef(false)
      React.useLayoutEffect(() => { hasDraft.current = draftDirty }, [draftDirty])
      React.useEffect(() => {
        if (readOnly || browserAudioMutedByDefault()) return
        const onBeforeUnload = (event) => {
          const pending = hasPendingCommits()
          if (pending) flushPendingCommits()
          if (!snapRef.current?.storage?.dirty && !hasDraft.current && !pending) return
          event.preventDefault()
          event.returnValue = ''
        }
        window.addEventListener('beforeunload', onBeforeUnload)
        return () => window.removeEventListener('beforeunload', onBeforeUnload)
      }, [readOnly, hasPendingCommits, flushPendingCommits])
      const comparison = useComparison(snap, hiddenCanvasIds, setHiddenCanvasIds, patch, setNotice)
      const visible = React.useMemo(() => snap && visibleControls(snap.boxes, snap.tree, hiddenCanvasIds),
        [snap?.boxes, snap?.tree, hiddenCanvasIds])
      function accept(next, { replaceProject = false, keepPage = false, revealSelection = false } = {}) {
        const previous = snapRef.current
        snapRef.current = next; setSnap(next)
        if (replaceProject) {
          projectEpoch.current += 1
          pendingFlushes.current.clear()
          localHistory.current = { undo: [], redo: [] }
          // Different files (or two versions of one file) can share IDs and revisions.
          resetProject(); setSyncDraft(false); setReloadNotice('')
          revealRow.current = false
          comparison.reset()
          catalogChecks.current.clear()
          setSavePath(null); setExportMode(''); setExported(''); setSyncStatus('')
          setScriptDraft(null); setSearch(''); setHiddenCanvasIds({}); setCollapsedByAsset({}); setInspectorTab('base')
          setPane(next.inspector ? 'properties' : 'tree'); setAdding(false); setExportWarnings([])
          if (!keepPage) setPage('ui')
        } else if (revealSelection || (previous?.asset.type === next.asset.type && previous.selectedId !== next.selectedId)) {
          // Reveal only the path to the new selection. Editing a property or switching
          // between assets should not reopen a branch the user just collapsed.
          const type = next.asset.type
          revealRow.current = true
          setCollapsedByAsset(current => {
            if (!current[type]?.size) return current
            const ancestors = next.tree.find(row => row.id === next.selectedId)?.ancestorIds || []
            if (!ancestors.some(id => current[type].has(id))) return current
            const collapsed = new Set(current[type])
            for (const id of ancestors) collapsed.delete(id)
            return { ...current, [type]: collapsed }
          })
        }
        if (next?.scripts) {
          setSelectedScriptId((prev) => next.scripts.some((row) => row.id === prev) ? prev : (next.scripts[0]?.id || ''))
        }
        setLogicDraft((prev) => (!replaceProject && prev?.dirty ? prev : cloneServerLogic(next?.serverLogic)))
        return next
      }
      const reload = React.useCallback(async () => { try { setError(''); accept(await callApi(sessionId, 'get')) } catch (reason) { setError(reason?.message || String(reason)) } }, [sessionId])
      React.useEffect(() => { void reload(); return subscribePreview?.(reload) }, [reload])
      const initialPreview = React.useRef(true)
      React.useEffect(() => {
        if (!readOnly || !snap || !initialPreview.current) return
        initialPreview.current = false
        if (snap.previewRunning) void playLauncher.open(async () => {}, { attach: true })
      }, [snap])
      React.useEffect(() => {
        if (page !== 'ui' || !visible) return
        const needs = catalogNeeds({ boxes: visible.boxes })
        for (const kind of Object.keys(needs)) {
          if (catalogChecks.current.get(kind) > Date.now()) delete needs[kind]
          else catalogChecks.current.set(kind, Date.now() + 60_000)
        }
        if (Object.keys(needs).length) void syncCatalogs(needs)
      }, [page, visible])

      async function syncCatalogs(needs, force = false) {
        if (force) { setRefreshingCatalogs(true); setError(''); setNotice(t('正在刷新素材目录…')) }
        try {
          const { additions, failed, reasons = {}, disabled, retryAfterSeconds } = await callApi(sessionId, 'asset-catalogs', { needs, force })
          installCatalogs(additions)
          const current = snapRef.current
          if (current && Object.keys(additions).length) {
            snapRef.current = { ...current, boxes: resolveImageBoxes(current.boxes) }
            setSnap(snapRef.current)
          }
          if (force) {
            if (disabled) setNotice(t('当前仅使用内置素材目录'))
            else if (retryAfterSeconds) setNotice(t`素材目录刚刚刷新过，请在 ${retryAfterSeconds} 秒后重试`)
            else if (failed.length) {
              const details = failed.map(kind => reasons[kind] ? `${kind}: ${reasons[kind]}` : kind)
              setNotice('')
              setError(`${t('素材目录刷新失败，已保留原目录')} (${details.join('; ')})`)
            }
            else setNotice(t('素材目录已刷新'))
          }
        } catch (error) {
          if (force) { setNotice(''); setError(error.message) }
          else console.warn('[asset-catalogs] Auto refresh request failed:', Object.keys(needs), error.message)
        } finally { if (force) setRefreshingCatalogs(false) }
      }
      // Agent requests share the editor's queue, but keep the revision observed by
      // the caller instead of rebasing the change onto a newer UI edit.
      React.useEffect(() => connectTools?.(task => {
        flushPendingCommits()
        const run = () => task({
          request: (action, body) => callApi(sessionId, action, body),
          hasDraft: hasDraft.current,
          accept,
        })
        const result = queueRef.current.then(run, run)
        queueRef.current = result.catch(() => {})
        return result
      }), [sessionId, flushPendingCommits])
      function patch(op, assetType = '') {
        const run = async () => {
          const current = snapRef.current
          if (!current) throw new Error('editor is not ready')
          try {
            if (assetType && current.asset?.type !== assetType) throw new Error(t('当前资产已切换，请重新选择控件后修改索引'))
            const change = typeof op === 'function' ? op(current) : op
            if (!change) return current
            const next = await callApi(sessionId, 'patch', { op: { ...change, expectedRevision: current.version } })
            setError(''); return accept(next, { revealSelection: ['select', 'pick', 'reparent'].includes(change.op) })
          } catch (reason) {
            setError(reason?.message || String(reason))
            if (/revision conflict/.test(String(reason?.message || reason))) await reload()
            throw reason
          }
        }
        queueRef.current = queueRef.current.then(run, run); return queueRef.current
      }
      async function changeControlGuid(id, guid, assetType, automatic = false) {
        await saveScriptDraft()
        await patch({ op: 'setControlGuid', id, guid, autoFillClientGuids: automatic }, assetType)
        setNotice(t('控件索引已修改。请选择上方「全量替换脚本索引」或「复制提示词给 AI」。'))
      }
      async function copyGuidChanges() {
        flushPendingCommits()
        await saveScriptDraft()
        await saveLogicDraft()
        await queueRef.current
        const current = snapRef.current
        if (!current.storage?.path) {
          if (saveToWorkspace && current.workspace?.bound) openSave()
          throw new Error(t('请先保存完整存档，再复制提示词；AI 需要读取这次实际修改的存档。'))
        }
        await callApi(sessionId, 'save', { path: current.storage.path, expectedRevision: current.version })
        accept(await callApi(sessionId, 'get'))
        const changes = current.controlGuidChanges || []
        const prompt = [t('请完成模拟器控件索引与 Lua 引用同步。'),
          t`工作区：${current.workspace?.path || t('请先核对工作区')}`,
          t`最新完整存档：${current.storage.path}（编辑器已保存）`,
          t`Lua 文件：${(current.scripts || []).map(row => row.path || t`内联脚本 ${row.id}`).join('、') || t('暂无')}`,
          t('先从上述文件重新加载最新存档，不要使用另一个 MCP/Web 进程里的旧工程。'),
          t`获取新旧映射：读取该 JSON 顶层的 controlGuidChanges 数组，当前共 ${changes.length} 条，必须读取全部记录。oldGuid 是旧索引，newGuid 是新索引；controlAsset + controlId 标识控件，controlName 是名称，id 是记录编号，batchId 是批次。`,
          t('获取脚本：读取 assets.scripts 数组；每项的 source 是存档内源码，path 是脚本文件路径（相对路径以工作区为基准）。'),
          t('按控件身份和变更顺序核对全部 Lua 脚本的索引常量、配置表与调用，修改存档中的 source 及相关 Lua 源文件和生成器映射，避免重建后覆盖。不要全局替换同值数字，也不要改运行时实例 ID 或图片资源 ID。'),
          t('同一 batchId 是同时映射，须按原值一次性应用，不能逐条替换导致索引串改。'),
          t('检查旧索引引用并重新试玩；仅在引用全部同步或明确没有引用后，用 acknowledgeControlGuidChanges 的 changeIds 清除已核对记录，保存完整存档。未判断的记录继续保留。'),
          t('完成后告知用户重新载入这个存档，再通过「实机脚本同步」更新游戏文件；不要重新导入 GIA，也不要擅自复制到游戏目录。')].join('\n')
        try { await navigator.clipboard.writeText(prompt); setNotice(t('存档已保存，提示词已复制，包含完整映射的读取方式。粘贴给 AI；处理后重新载入存档。')) }
        catch { setNotice(t('存档已保存。剪贴板不可用，可从下方文本框手动复制提示词。')) }
        return prompt
      }
      const patchRef = React.useRef(patch)
      patchRef.current = patch
      const commit = React.useCallback((key, value, id = snapRef.current?.inspector?.id, targetAsset = snapRef.current?.asset?.type) => {
        if (!id) return Promise.resolve()
        setSelectionHidden(false)
        const epoch = projectEpoch.current
        return patchRef.current(current => {
          if (projectEpoch.current !== epoch) return null
          const baseValue = current.inspector?.id === id
            ? current.inspector.fields.find(field => field.key === key)?.value
            : current.boxes?.find(box => box.id === id)?.[key]
          return { op: 'set', id, key, value: typeof value === 'function' ? value(baseValue) : value }
        }, targetAsset).catch(() => {})
      }, [])

      React.useEffect(() => {
        setSelectionHidden(false)
        setNudgePreview(null)
      }, [snap?.selectedId, snap?.asset?.type])

      React.useEffect(() => {
        const flushNudge = () => {
          const pending = nudgeRef.current
          if (!pending) return
          clearTimeout(pending.timer)
          nudgeRef.current = null
          const { id, assetType: targetAsset, canvasId, values } = pending
          void patchRef.current(current => {
            if (current.asset?.type !== targetAsset || current.canvasId !== canvasId) return null
            return { op: 'setRects', rows: [{ id, values }] }
          }, targetAsset).catch(() => {}).finally(() => {
            setNudgePreview(prev => prev?.id === id ? null : prev)
          })
        }
        const unregister = registerFlush({ flush: flushNudge, isPending: () => Boolean(nudgeRef.current) })
        return () => {
          unregister()
          flushNudge()
        }
      }, [registerFlush])

      React.useEffect(() => {
        if (page !== 'ui') {
          setTempCleanPreview(false)
          return
        }
        const isEditable = target => Boolean(
          target?.closest?.('input,textarea,select,[contenteditable=true],[contenteditable=""],[role=slider],.monaco-editor'),
        )
        const hasOpenModal = () => Boolean(
          savePath !== null || picker || exportMode || fontSettingsOpen || playLauncher.overlay
          || document.querySelector('dialog[open],.qxsim-save-dialog'),
        )
        const onKeyDown = event => {
          if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
          if (isEditable(event.target) || hasOpenModal()) return
          if ((event.key === '`' || event.code === 'Backquote') && !event.shiftKey) {
            event.preventDefault()
            setTempCleanPreview(true)
            return
          }
          if (event.key === 'Escape') {
            if (!comparison.mode && !document.querySelector('.qxsim-popover:not([hidden])')) {
              setSelectionHidden(true)
            }
            return
          }
          if (readOnly) return
          const step = event.shiftKey ? 10 : 1
          const delta = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, step],
            ArrowDown: [0, -step],
          }[event.key]
          if (!delta) return
          const current = snapRef.current
          if (!current) return
          const box = current.boxes?.find(item => item.id === current.selectedId)
          const row = current.tree?.find(item => item.id === current.selectedId)
          if (!box || box.kind === 'server-container' || box.kind === 'fullscreen'
            || (current.asset?.type === 'server-control-template' && row?.parentId === current.root?.id)) return
          event.preventDefault()
          setSelectionHidden(false)
          const parent = current.boxes?.find(item => item.id === row?.parentId)
          const inv = parent?.renderMatrix && invertMatrix(parent.renderMatrix)
          const localDx = inv ? inv.a * delta[0] + inv.c * delta[1] : delta[0]
          const localDy = inv ? inv.b * delta[0] + inv.d * delta[1] : delta[1]
          const prev = nudgeRef.current
          const sameTarget = prev && prev.id === box.id && prev.assetType === current.asset?.type && prev.canvasId === current.canvasId
          if (prev && !sameTarget) {
            clearTimeout(prev.timer)
            const old = prev
            nudgeRef.current = null
            void patchRef.current({ op: 'setRects', rows: [{ id: old.id, values: old.values }] }, old.assetType).catch(() => {})
          } else if (prev) {
            clearTimeout(prev.timer)
          }
          const baseValues = sameTarget ? prev.values : { posX: box.posX, posY: box.posY }
          const roundCoord = n => Math.round(n * 1000) / 1000
          const values = {
            posX: roundCoord(baseValues.posX + localDx),
            posY: roundCoord(baseValues.posY + localDy),
          }
          setNudgePreview({ id: box.id, values })
          const targetAsset = current.asset?.type
          const canvasId = current.canvasId
          const id = box.id
          const timer = setTimeout(() => {
            if (!nudgeRef.current || nudgeRef.current.id !== id) return
            nudgeRef.current = null
            void patchRef.current(cur => {
              if (cur.asset?.type !== targetAsset || cur.canvasId !== canvasId) return null
              return { op: 'setRects', rows: [{ id, values }] }
            }, targetAsset).catch(() => {}).finally(() => {
              setNudgePreview(cur => cur?.id === id ? null : cur)
            })
          }, SLIDER_DEBOUNCE_MS)
          nudgeRef.current = { id, assetType: targetAsset, canvasId, values, timer }
        }
        const onKeyUp = event => {
          if (event.key === '`' || event.code === 'Backquote') setTempCleanPreview(false)
        }
        const onBlur = () => setTempCleanPreview(false)
        window.addEventListener('keydown', onKeyDown)
        window.addEventListener('keyup', onKeyUp)
        window.addEventListener('blur', onBlur)
        return () => {
          window.removeEventListener('keydown', onKeyDown)
          window.removeEventListener('keyup', onKeyUp)
          window.removeEventListener('blur', onBlur)
        }
      }, [page, readOnly, comparison.mode, savePath, picker, exportMode, fontSettingsOpen, playLauncher.overlay])
      async function refreshSelectedImage() {
        const { imageId, imageSource } = snapRef.current?.boxes?.find(item => item.id === snapRef.current.selectedId) || {}
        if (!isRemoteImage(imageId, imageSource)) return
        setRefreshingImage(true)
        try {
          await callApi(sessionId, 'image-refresh', { imageId, imageSource })
          refreshBrowserImage(imageId, imageSource)
          setNotice(t`图片 ${imageId} 已重新下载；同源试玩页会同步刷新。`)
        } catch (error) { setError(error.message) }
        finally { setRefreshingImage(false) }
      }
      async function createStateChild(key, label) {
        const buttonId = snapRef.current?.inspector?.id
        if (!buttonId) return
        try {
          const added = await patch({ op: 'add', kind: 'image', parentId: buttonId, name: t`${t(label)}图片` })
          await patch({ op: 'set', id: buttonId, key, value: added.selectedId })
          setNotice(t`${t(label)}已创建并绑定；可在控件树中继续编辑图片。`)
        } catch {}
      }
      React.useEffect(() => {
        const entry = snap?.scripts?.find((row) => row.id === selectedScriptId)
        setScriptDraft((prev) => {
          if (prev && entry && prev.id === entry.id && prev.dirty) return prev
          if (!entry) return null
          return { id: entry.id, path: entry.path, source: entry.source, controlId: entry.controlId, controlAsset: entry.controlAsset, dirty: false }
        })
      }, [snap, selectedScriptId])
      function updateDraft(fields) {
        setScriptDraft(prev => {
          if (!prev) return prev
          const next = { ...prev, ...fields }
          const entry = snapRef.current.scripts.find(script => script.id === next.id)
          next.dirty = ['path', 'source', 'controlId', 'controlAsset'].some(key => next[key] !== entry?.[key])
          return next
        })
      }
      const localHistory = React.useRef({ undo: [], redo: [] })
      React.useEffect(() => {
        localHistory.current = { undo: [], redo: [] }
      }, [snap?.version, sessionId])
      function updateLogicDraft(next, restoring = false) {
        if (!restoring) {
          const history = localHistory.current
          history.undo.push(logicDraft)
          if (history.undo.length > 50) history.undo.shift()
          history.redo.length = 0
        }
        const { base, json } = getLogicBaseline()
        const dirty = next.enabled !== base.enabled
          || next.playerCount !== base.playerCount
          || LOGIC_SECTIONS.some(key => logicSectionJson(next[key]) !== json[key])
        setLogicDraft({ ...next, dirty })
      }
      function historyAction(direction) {
        if (readOnly || scriptDraft?.dirty || syncDraft) return
        const history = localHistory.current
        if (history[direction].length) {
          history[direction === 'undo' ? 'redo' : 'undo'].push(logicDraft)
          updateLogicDraft(history[direction].pop(), true)
        } else if (!logicDraft.dirty) void patch({ op: direction }).catch(() => {})
      }
      React.useEffect(() => {
        const key = event => {
          if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey) || event.target.closest?.('input,textarea,[contenteditable=true],.monaco-editor')) return
          const k = event.key.toLowerCase()
          if (k !== 'z' && k !== 'y') return
          event.preventDefault()
          historyAction(k === 'y' || event.shiftKey ? 'redo' : 'undo')
        }
        window.addEventListener('keydown', key)
        return () => window.removeEventListener('keydown', key)
      })
      async function saveScriptDraft() {
        const draft = scriptDraft
        if (!draft || !draft.dirty) return
        await patch({ op: 'updateScript', id: draft.id, path: draft.path, source: draft.source, controlId: draft.controlId, controlAsset: draft.controlAsset })
        setScriptDraft(prev => prev === draft ? { ...prev, dirty: false } : prev)
      }
      async function saveLogicDraft({ silent = false } = {}) {
        const draft = logicDraft
        if (!draft || !draft.dirty) return
        const issues = logicDraftIssues(draft)
        if (issues.length) {
          const message = issues[0]
          if (!silent) setError(message)
          throw new Error(message)
        }
        const next = await patch({ op: 'setServerLogic', logic: sanitizeLogic(draft) })
        setLogicDraft(prev => prev === draft ? cloneServerLogic(next.serverLogic) : prev)
        setNotice(t('服务端逻辑已保存到当前存档'))
      }
      function saveLogicDraftSilently() {
        void saveLogicDraft({ silent: true }).catch(() => {})
      }
      async function leavePage(nextPage) {
        flushPendingCommits()
        if (scriptDraft?.dirty) {
          try { await saveScriptDraft() } catch { return }
        }
        if (page !== nextPage) setNotice('')
        saveLogicDraftSilently()
        setPage(nextPage)
      }
      async function addScript(fields = {}) {
        const next = await patch({ op: 'addScript', ...fields })
        const created = next.scripts?.[next.scripts.length - 1]
        if (created) setSelectedScriptId(created.id)
        setNotice(fields.controlId ? t('已新建脚本并挂载到该控件') : t('已新建脚本，可编辑路径、源码和挂载目标'))
        return created
      }
      function removeScript(id) {
        if (scriptDraft?.id === id) setScriptDraft(null)
        void patch({ op: 'removeScript', id }).then(() => setNotice(t('脚本已删除'))).catch(() => {})
      }
      function unmountScript(id) {
        void patch({ op: 'updateScript', id, controlId: '' }).then(() => setNotice(t('已解除挂载，脚本仍保留在存档中'))).catch(() => {})
      }
      function mountScriptTo(id) {
        const controlId = snapRef.current?.selectedId || ''
        const controlAsset = snapRef.current?.asset?.type || ''
        if (!controlId) return
        setScriptDraft((prev) => (prev && prev.id === id ? { ...prev, controlId, controlAsset } : prev))
        void patch({ op: 'updateScript', id, controlId, controlAsset })
          .then(() => setNotice(t('已挂载到当前控件')))
          .catch(() => {})
      }
      async function selectAsset(assetType) {
        if (snapRef.current?.asset?.type === assetType) return
        flushPendingCommits()
        try {
          const next = await patch({ op: 'selectAsset', assetType })
          setSearch(''); setAddMode(assetType === 'client-control-template' ? 'template' : 'child')
          setNotice(t`已切换到存档内的${t(next.asset.label)}`)
        } catch {}
      }
      const tutorialStepIdRef = React.useRef(null)
      const selectRow = React.useCallback((id) => {
        flushPendingCommits()
        setSelectionHidden(false)
        void patchRef.current({ op: 'select', id }).then(() => setPane(tutorialStepIdRef.current === 'select-control' ? 'tree' : 'properties')).catch(() => {})
      }, [flushPendingCommits])
      async function openClientGuids() {
        await selectAsset('client-control-template')
        setPane(snapRef.current.inspector ? 'properties' : 'tree')
        setInspectorTab('base')
      }
      function addControl(kind, label) {
        const current = snapRef.current
        if (!current) return
        const isTemplate = current.asset?.type === 'client-control-template' && addMode === 'template'
        const op = isTemplate
          ? { op: 'addTemplate', kind, name: t`${t(label)}模板` }
          : { op: 'add', kind, parentId: childParent(current.root, current.selectedId), name: label }
        void patch(op).then(() => setNotice(isTemplate ? t`已新增${t(label)}模板` : t`已添加${t(label)}子控件`)).catch(() => {})
      }
      async function exportFile(format, arg = '', options = {}) {
        try {
          flushPendingCommits()
          await queueRef.current.catch(() => {})
          await saveScriptDraft()
          await saveLogicDraft()
          const result = await callApi(sessionId, 'export', { format, assetType: arg, ...options })
          setExportWarnings(result.warnings || [])
          downloadBase64(result)
          if (format === 'gia-combined') setExported(result.filename)
          setError(''); setNotice(result.warnings?.length ? t`已导出 ${result.filename}；请查看上方导出说明。` : t`已导出 ${result.filename}`)
        } catch (reason) { setError(reason?.message || String(reason)); if (['gia-partial', 'gia-changes', 'gia-server'].includes(format)) throw reason }
      }
      async function openPartialExport(format) {
        try {
          flushPendingCommits()
          await queueRef.current
          await saveScriptDraft()
          await saveLogicDraft()
          setError(''); setExportMode(format)
        } catch (reason) { setError(reason?.message || String(reason)) }
      }
      function loadWorkspaceArchive(path, { reload = false, confirmed = false } = {}) {
        if (!path) return
        flushPendingCommits()
        const load = async () => {
          const current = snapRef.current
          // A click can commit the previous field on blur. Check after that patch.
          if (reload && current.storage?.path !== path) throw new Error(t('当前存档已切换，请重新选择。'))
          if (reload && !confirmed && (current.storage.dirty || hasDraft.current)) {
            setPicker('reload')
            return
          }
          const { snapshot, needsConfirmation } = await callApi(sessionId, 'load-archive', { path, reload, discard: confirmed })
          if (needsConfirmation) { setPicker('reload'); return }
          accept(snapshot, { replaceProject: true, keepPage: reload }); setError('')
          setNotice('')
          if (reload) {
            const pending = snapshot.controlGuidChanges?.length || 0
            setReloadNotice(pending || current.controlGuidChanges?.length
              ? t`已从磁盘重载 ${path}，待同步索引 ${pending} 项` : t`已从磁盘重载 ${path}`)
          }
          setPicker(picker === 'guide' ? 'starting' : null)
        }
        const result = queueRef.current.then(load, load)
        queueRef.current = result.catch(() => {})
        return result
      }
      async function reloadArchive() {
        if (reloading) return
        setReloading(true); setReloadNotice('')
        try { await loadWorkspaceArchive(snap.storage.path, { reload: true }) }
        catch (reason) { setError(t`重载失败，已保留当前编辑内容。${t(reason?.message || String(reason))}`) }
        finally { setReloading(false) }
      }
      async function importFile(file) {
        if (!file) return
        const format = file.name.toLowerCase().endsWith('.gia') ? 'gia' : file.name.toLowerCase().endsWith('.json') ? 'json' : file.name.toLowerCase().endsWith('.lua') ? 'lua' : ''
        if (!format) { setError(t('仅支持 .json、.gia 或 .lua 文件')); return }
        try {
          flushPendingCommits()
          await queueRef.current.catch(() => {})
          const result = await callApi(sessionId, 'import', { format, filename: file.name, data: await fileBase64(file) })
          accept(result.snapshot, { replaceProject: true }); setError('')
          setNotice([t`已导入 ${file.name}`, ...(result.warnings || []).map(warning => t(warning))].join('\n'))
        } catch (reason) { setError(t`导入 ${file.name} 失败：${t(reason?.message || String(reason))}`) }
        finally { if (fileInputRef.current) fileInputRef.current.value = '' }
      }
      function startPlay() {
        void playLauncher.open(async () => {
          flushPendingCommits()
          await queueRef.current.catch(() => {})
          await saveScriptDraft()
          await saveLogicDraft()
          await queueRef.current
          setError('')
        })
      }
      async function saveWorkspace() {
        if (saving || !savePath?.trim()) return
        setSaving(true)
        try {
          flushPendingCommits()
          await saveScriptDraft()
          await saveLogicDraft()
          await queueRef.current.catch(() => {})
          const current = snapRef.current
          const result = await callApi(sessionId, 'save', { path: savePath.trim(), expectedRevision: current.version })
          accept(await callApi(sessionId, 'get'))
          setNotice(t`已保存到 ${result.path}`)
          setError('')
          setSavePath(null)
        } catch (reason) { setError(reason?.message || String(reason)) }
        finally { setSaving(false) }
      }
      React.useEffect(() => {
        if (snap?.inspector?.kind === 'server-container') setInspectorTab('base')
      }, [snap?.inspector?.kind])
      async function prepareTutorial() {
        flushPendingCommits()
        await queueRef.current
        await saveScriptDraft()
        await saveLogicDraft()
      }
      function openSave() {
        setError('')
        setSavePath(suggestedArchivePath(snapRef.current))
      }
      async function locateTutorial(step) {
        await prepareTutorial()
        if (step.assetType && snapRef.current?.asset?.type !== step.assetType) {
          await patch({ op: 'selectAsset', assetType: step.assetType })
          setSearch(''); setAddMode(step.assetType === 'client-control-template' ? 'template' : 'child')
        }
        if (step.page) setPage(step.page)
        if (step.page === 'ui') {
          setInspectorTab('base')
          setPane(step.target === 'tree' || !snapRef.current.inspector ? 'tree' : 'properties')
          if (step.id === 'select-control') setSearch('')
        }
        setTutorialLocation({ ...step })
      }
      React.useEffect(() => {
        if (!tutorialLocation) return
        const step = tutorialLocation
        const frame = requestAnimationFrame(() => {
          const root = [...document.querySelectorAll('[data-qxsim-session-id]')].find(node => node.dataset.qxsimSessionId === sessionId)
          const target = root?.querySelector(`[data-quick-start-target="${step.target}"]`) || root?.querySelector(`[data-quick-start-target="${step.fallback}"]`)
          if (target) {
            for (let parent = target.parentElement; parent && parent !== root; parent = parent.parentElement) if (parent.tagName === 'DETAILS') parent.open = true
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
          }
        })
        return () => cancelAnimationFrame(frame)
      }, [tutorialLocation, page])
      const tutorial = useQuickStart({ sessionId, info: quickStart, snap, page, locate: locateTutorial, exported, syncStatus,
        openWorkspace: () => setPicker('guide'), prepare: prepareTutorial,
        suspended: Boolean(picker) || savePath !== null || Boolean(exportMode) || fontSettingsOpen || Boolean(playLauncher.overlay) })
      tutorialStepIdRef.current = tutorial.step?.id || null
      React.useEffect(() => {
        if (picker !== 'starting') return
        setPicker(null)
        tutorial.start()
      }, [picker])
      const assetType = snap?.asset?.type || ''
      const assetTypeRef = React.useRef(assetType)
      assetTypeRef.current = assetType
      const clientTemplates = assetType === 'client-control-template'
      const collapsed = assetType ? collapsedByAsset[assetType] : undefined
      const filteredRows = React.useMemo(() => {
        if (!snap) return []
        if (query) return snap.tree.filter(row => `${row.name} ${row.label} ${t(row.label)}`.toLowerCase().includes(query))
        if (collapsed?.size) return snap.tree.filter(row => !row.ancestorIds.some(id => collapsed.has(id)))
        return snap.tree
      }, [snap?.tree, query, collapsed, locale])
      const hasCollapsed = React.useMemo(
        () => Boolean(snap && collapsed?.size && snap.tree.some(row => row.childCount && collapsed.has(row.id))),
        [snap?.tree, collapsed],
      )
      const selectedRow = React.useMemo(
        () => snap?.tree.find((row) => row.id === snap.selectedId) || null,
        [snap?.tree, snap?.selectedId],
      )
      const parentCandidates = React.useMemo(
        () => clientTemplates && selectedRow && snap
          ? snap.tree.filter((row) => row.id !== selectedRow.id && !(row.ancestorIds || []).includes(selectedRow.id))
          : [],
        [clientTemplates, snap?.tree, selectedRow],
      )
      const toggleCanvasVisible = React.useCallback((event, id) => {
        event.stopPropagation()
        setHiddenCanvasIds((prev) => {
          const next = { ...prev }
          if (next[id]) delete next[id]
          else next[id] = true
          return next
        })
      }, [])
      const toggleBranch = React.useCallback((event, id) => {
        event.stopPropagation()
        const type = assetTypeRef.current
        if (!type) return
        setCollapsedByAsset(current => {
          const ids = new Set(current[type])
          if (ids.has(id)) ids.delete(id)
          else ids.add(id)
          return { ...current, [type]: ids }
        })
      }, [])
      if (!snap) return e('div', { className: 'qxsim', 'data-qxqy-font-ui': '', 'data-theme': theme, 'data-qxsim-session-id': sessionId }, e('div', { className: 'qxsim-status error' }, error ? t(error) : t('正在载入千星沙箱…')))
      const canvasWidth = snap.canvas.width; const canvasHeight = snap.canvas.height
      const activeRatio = ratioText(canvasWidth, canvasHeight)
      const devicePresets = (snap.canvas.presets || []).filter((preset) => preset.platform === snap.canvas.platform)
      function switchDevice(groupKey) {
        if (!snap || snap.canvas.platform === groupKey) return
        const candidates = (snap.canvas.presets || []).filter((preset) => preset.platform === groupKey)
        if (!candidates.length) return
        // 换设备时保持当前屏幕比例，没有同比例预设才落到该设备第一个画布。
        const target = candidates.find((preset) => presetRatio(preset) === activeRatio) || candidates[0]
        void patch({ op: 'setCanvas', canvasId: target.id }).then(() => setNotice(t`已切换到${t(target.label)}`)).catch(() => {})
      }
      const canInspectorScript = !readOnly && Boolean(snap.inspector && snap.inspector.kind !== 'server-container')
      const canEditControlGuid = !readOnly && Boolean(snap.inspector && (snap.inspector.kind !== 'server-container' || snap.asset?.type === 'server-control-template'))
      const { excluded: canvasHiddenIds, boxes: renderBoxes } = visible
      const selectionBox = snap.boxes.find(box => box.id === snap.selectedId && box.kind !== 'server-container' && !canvasHiddenIds.has(box.id))
      const hideSelection = cleanPreview || tempCleanPreview || selectionHidden
      function renderStage(boxes, scale, handlers, label, previewById = null) {
        const ghost = handlers && comparison.mode && comparison.ghost
        const activeSelectionBox = selectionBox && (previewById?.[selectionBox.id] || selectionBox)
        return e(React.Fragment, null,
          label && e('div', { className: 'qxsim-stage-label' }, e('b', null, clientTemplates ? t('Lua 模板预览') : t('界面控件组')),
            e('span', { className: 'qxsim-platform-tag' }, snap.canvas.platform), e('span', null, t`${activeRatio} / ${canvasWidth}×${canvasHeight} / 左下原点`),
            activeSelectionBox?.visibleInHierarchy === false && !hideSelection && e('span', null, t('初始状态隐藏，仅显示选框'))),
          e('div', { className: 'qxsim-stage', 'data-backdrop': backdrop, style: { ...stageFrame, width: '100%', aspectRatio: `${canvasWidth} / ${canvasHeight}` }, ...handlers },
            e(UIVfxEffects, { key: `${sessionId}:${snap.asset?.type}:${snap.asset?.currentTemplateId}`, boxes, canvasWidth, canvasHeight }),
            artwork(boxes, snap, canvasWidth, canvasHeight, scale, fontFamily),
            !hideSelection && handlers && activeSelectionBox && renderControl(activeSelectionBox, snap, canvasWidth, canvasHeight, scale, fontFamily, true),
            !hideSelection && ghost && activeSelectionBox && e('div', { className: 'qxsim-ab-ghost', style: controlTransformStyle({ ...ghost, centerX: ghost.posX, centerY: ghost.posY }, canvasWidth, canvasHeight) })))
      }
      const toggleAllLabel = hasCollapsed ? t('展开所有层级') : t('收起所有层级')
      function toggleAll() {
        const ids = hasCollapsed ? new Set() : new Set(snap.tree.filter(row => row.childCount).map(row => row.id))
        setCollapsedByAsset(current => ({ ...current, [assetType]: ids }))
      }
      const selectedParentId = selectedRow?.parentId || snap.root.id
      const deleteLabel = clientTemplates && selectedRow?.depth === 0 ? t('删除当前模板') : t('删除当前控件')
      const showSave = saveToWorkspace && (snap.storage?.dirty || scriptDraft?.dirty || logicDraft.dirty)
      const scriptPage = e(ScriptPage, { snap, draft: scriptDraft, updateDraft, notice, onExport: exportFile, removeScript,
        selectScript: id => { void saveScriptDraft().then(() => { setNotice(''); setSelectedScriptId(id) }).catch(() => {}) },
        saveScript: () => void saveScriptDraft().then(() => setNotice(t('Lua 脚本已保存到当前存档'))).catch(() => {}),
        addScript: () => void saveScriptDraft().then(() => addScript()).catch(() => {}) })
      const syncPanel = e(ScriptSyncPanel, { snap, patch, onStatus: setSyncStatus, onDraft: setSyncDraft, forceOpen: Boolean(tutorial.active && tutorialLocation?.target?.startsWith('sync-')), defaultPath: suggestedArchivePath(snap), request: (action, body) => callApi(sessionId, action, body),
        refresh: async () => accept(await callApi(sessionId, 'get')), prepare: async () => { await prepareTutorial(); return snapRef.current } })
      return e('div', { className: 'qxsim', 'data-qxqy-font-ui': '', lang: locale === 'zh' ? 'zh-CN' : 'en', 'data-theme': theme, 'data-qxsim-session-id': sessionId },
        !readOnly && tutorial.dialog,
        picker && picker !== 'starting' ? e(WorkspacePicker, { workspace: snap.workspace, currentPath: snap.storage?.path, dirty: showSave || syncDraft, reload: picker === 'reload',
          list: () => callApi(sessionId, 'archives'), onLoad: path => loadWorkspaceArchive(path, { reload: picker === 'reload', confirmed: true }), onClose: () => setPicker(null) }) : null,
        playLauncher.overlay,
        exportMode === 'gia-server' ? e(ServerExportDialog, { logic: snap.serverLogic, fileBase64,
          onClose: () => setExportMode(''), onExport: options => exportFile('gia-server', '', options) })
        : exportMode ? e(PartialExportDialog, { sessionId, api: callApi, format: exportMode,
          initialId: clientTemplates ? snap.selectedId : '',
          onClose: () => setExportMode(''),
          onExport: options => exportFile(exportMode, exportMode === 'gia-partial' ? 'client-control-template' : '', options),
          renderPreview: snapshot => e(ExportPreview, { snapshot, fontFamily, backdrop }) }) : null,
        fontSettingsOpen ? e(FontSettings, { onClose: () => setFontSettingsOpen(false) }) : null,
        page === 'script' && error ? e('div', { className: 'qxsim-status error', role: 'alert' }, t(error)) : null,
        savePath !== null ? e(SaveDialog, { savePath, setSavePath, saving, error, onClose: () => setSavePath(null), onSubmit: () => void saveWorkspace() }) : null,
        !readOnly && e('input', { ref: fileInputRef, hidden: true, type: 'file', accept: '.json,.gia,.lua,application/json,application/octet-stream,text/plain', onChange: event => void importFile(event.target.files?.[0]) }),
        e(Toolbar, { readOnly, snap, page, onPage: leavePage, onWorkspace: () => setPicker('open'), onImport: () => fileInputRef.current?.click(),
          historyButtons: !readOnly && ['undo', 'redo'].map((direction, i) => e('button', { key: direction, className: 'qxsim-action',
            title: i ? t('重做') + ' Ctrl+Y' : t('撤销') + ' Ctrl+Z', 'aria-label': i ? t('重做') : t('撤销'),
            disabled: !!(scriptDraft?.dirty || syncDraft || (!localHistory.current[direction].length && (logicDraft.dirty || !snap.editHistory?.[i ? 'canRedo' : 'canUndo']))),
            onClick: () => historyAction(direction) }, i ? '↷' : '↶')),
          onExport: exportFile, onPartial: openPartialExport, onSave: showSave ? openSave : null, onPlay: startPlay,
          opening: playLauncher.opening, onRefresh: reload, onReloadArchive: reloadArchive, reloading, reloadNotice, onFont: () => setFontSettingsOpen(true),
          refreshingCatalogs, onCatalogs: () => syncCatalogs({}, true) }),
        tutorial.guide,
        e('div', { className: 'qxsim-editor-body', key: `project-${projectKey}`, inert: reloading },
        !readOnly && e(ControlGuidSyncPanel, { snap, patch, prepare: saveScriptDraft, copy: copyGuidChanges,
          onScripts: () => leavePage('script'), onError: setError, reloadArchive, reloading }),
        exportWarnings.length ? e('details', { className: 'qxsim-export-warnings' },
          e('summary', null, t`上次导出说明（${exportWarnings.length} 项，请核对导入后的效果）`),
          e('button', { className: 'qxsim-action', onClick: () => setExportWarnings([]) }, t('关闭导出说明')),
          e('ul', null, exportWarnings.map((warning, index) => e('li', { key: index }, t(warning))))) : null,
        readOnly && !snap.storage?.path ? e('div', { className: 'qxsim-empty' }, snap.previewError ? t(snap.previewError) : t('等待工作区存档')) :
        page === 'ui' ? e('div', { className: 'qxsim-main', 'data-pane': pane },
          e('div', { className: 'qxsim-pane-switch' },
            [['properties', '属性'], ['tree', '层级']].map(([id, label]) => e('button', { key: id, 'aria-pressed': pane === id, onClick: () => setPane(id) }, t(label)))),
          e('aside', { className: 'qxsim-tree', 'data-quick-start-target': 'tree' },
            e('div', { className: 'qxsim-pane-head' }, e('div', { className: 'qxsim-pane-title' }, t('控件树')),
              e('span', { className: 'qxsim-muted', title: clientTemplates ? t`${snap.asset.templateCount} 个模板 / ${snap.tree.length} 个控件` : t`${snap.tree.length} 个节点` }, snap.tree.length),
              !query && snap.tree.some(row => row.childCount) && e('button', { type: 'button', className: 'qxsim-tree-toggle-all', title: toggleAllLabel,
                'aria-label': toggleAllLabel, onClick: toggleAll }, icon(hasCollapsed ? ChevronsUpDown : ChevronsDownUp, 16)),
              !readOnly && e('button', { className: 'qxsim-action qxsim-add-toggle', 'aria-expanded': adding, onClick: () => setAdding(!adding) }, icon(adding ? X : Plus, 14), t('添加'))),
            e('div', { className: 'qxsim-asset-switch', 'aria-label': t('编辑资源类型') },
              e('button', { className: clientTemplates ? '' : 'active', title: t('编辑存档内的服务端 UI 控件'), onClick: () => void selectAsset('server-control-template') }, t('UI控件-服务端')),
              e('button', { className: clientTemplates ? 'active' : '', title: t('编辑存档内的客户端控件模板'), onClick: () => void selectAsset('client-control-template') }, t('UI控件-客户端'))),
            e('label', { className: 'qxsim-search' }, icon(Search), e('input', { value: search, placeholder: clientTemplates ? t('搜索模板或控件') : t('搜索控件'), onChange: (event) => setSearch(event.target.value) }), search ? e('button', { onClick: () => setSearch('') }, '×') : null),
            e('div', { className: 'qxsim-tree-scroll', ref: treeList }, filteredRows.length ? filteredRows.map((row) => e(TreeRow, {
              key: row.id,
              id: row.id,
              guid: row.guid,
              kind: row.kind,
              name: row.name,
              label: row.label,
              depth: row.depth,
              childCount: row.childCount,
              incomplete: Boolean(row.incomplete),
              template: Boolean(clientTemplates && row.depth === 0),
              active: row.id === snap.selectedId,
              canvasHidden: canvasHiddenIds.has(row.id),
              selfHidden: Boolean(hiddenCanvasIds[row.id]),
              closed: Boolean(collapsed?.has(row.id)),
              searching: Boolean(query),
              locale,
              onSelect: selectRow,
              onToggleBranch: toggleBranch,
              onToggleVisible: toggleCanvasVisible,
            })) : e('div', { className: 'qxsim-empty' }, t('没有匹配的控件'))),
            !readOnly && e('div', { className: 'qxsim-tree-foot', hidden: !adding && !(clientTemplates && selectedRow) },
              clientTemplates && selectedRow ? e('div', { className: 'qxsim-hierarchy' }, e('div', { className: 'qxsim-hierarchy-head' }, e('strong', null, t('层级与模板边界')), e('span', null, selectedRow.name)), e('div', { className: 'qxsim-parent-row' }, e('select', { 'aria-label': t('父级控件'), value: selectedParentId, onChange: (event) => void patch({ op: 'reparent', id: selectedRow.id, parentId: event.target.value }).then(() => setNotice(event.target.value === snap.root.id ? t('已提升为可实例化顶层模板') : t('已调整控件父级'))).catch(() => {}) }, e('option', { value: snap.root.id }, t('顶层模板（可实例化）')), parentCandidates.map((row) => e('option', { key: row.id, value: row.id }, `${'　'.repeat(row.depth)}${row.name}`))), e('button', { title: t('在同级中上移'), disabled: selectedRow.siblingIndex <= 0, onClick: () => void patch({ op: 'moveSibling', id: selectedRow.id, direction: 'up' }).catch(() => {}) }, '↑'), e('button', { title: t('在同级中下移'), disabled: selectedRow.siblingIndex >= selectedRow.siblingCount - 1, onClick: () => void patch({ op: 'moveSibling', id: selectedRow.id, direction: 'down' }).catch(() => {}) }, '↓')), e('div', { className: 'qxsim-hierarchy-note' }, selectedRow.depth === 0 ? t('该节点会写入独立 UIControlTemplate，可直接作为 prefabId。') : t`当前为第 ${selectedRow.depth} 层子控件，不会单独成为 prefabId。`)) : null,
              adding && e('div', { className: 'qxsim-palette-head' }, e('span', { title: clientTemplates && addMode === 'template' ? t('新增独立可实例化模板') : t`添加到${selectedRow ? selectedRow.name : t('当前控件')}` }, clientTemplates && addMode === 'template' ? t('新增顶层模板') : t`添加到${selectedRow ? `“${selectedRow.name}”` : t('当前控件')}`), clientTemplates ? e('span', { className: 'qxsim-add-mode' }, e('button', { className: addMode === 'template' ? 'active' : '', onClick: () => setAddMode('template') }, t('顶层')), e('button', { className: addMode === 'child' ? 'active' : '', onClick: () => setAddMode('child') }, t('子控件'))) : null),
              adding && e('div', { className: 'qxsim-add' }, CONTROL_TYPES.filter(([kind]) => clientTemplates || kind !== 'container').map(([kind, label]) => e('button', { key: kind, title: `${clientTemplates && addMode === 'template' ? t('新增') : t('添加')}${t(label)}`, onClick: () => addControl(kind, t(label)) }, icon(KIND_META[kind][0], 13), t(label)))))),
          e('main', { className: 'qxsim-center' }, e('div', { className: 'qxsim-toolbar-center' },
            e('div', { className: 'qxsim-device-switch', role: 'group', 'aria-label': t('目标设备'), 'data-quick-start-target': 'device' },
              DEVICE_GROUPS.map((group) => e('button', { key: group.key, className: snap.canvas.platform === group.key ? 'active' : '', title: t(group.title), onClick: () => switchDevice(group.key) }, icon(group.key === 'KEYBOARD' ? Monitor : Smartphone, 14), t(group.label)))),
            e('select', { className: 'qxsim-control ratio', 'aria-label': t('屏幕比例'), value: snap.canvasId, onChange: (event) => void patch({ op: 'setCanvas', canvasId: event.target.value }).catch(() => {}) },
              devicePresets.map((preset) => e('option', { key: preset.id, value: preset.id }, `${presetRatio(preset)} / ${preset.width}×${preset.height}`))),
            e('select', { className: 'qxsim-control', 'aria-label': t('按键图标预览'), title: t('按键图标预览'), value: snap.keyHintDevice || 'auto', onChange: event => void patch({ op: 'setKeyHintDevice', device: event.target.value }).catch(() => {}) },
              [['auto', '按键：跟随画布'], ['keyboard', '按键：键鼠'], ['controller', '按键：手柄']].map(([value, label]) => e('option', { key: value, value }, t(label)))),
            e('div', { className: 'qxsim-stage-tools' },
              e('div', { className: 'qxsim-backdrop-pills', role: 'group', 'aria-label': t('舞台底纹') },
                STAGE_BACKDROPS.map(([id, label]) => {
                  const text = t(label)
                  return e('button', {
                    key: id,
                    type: 'button',
                    className: 'qxsim-backdrop-pill',
                    'data-backdrop-swatch': id,
                    title: text,
                    'aria-label': text,
                    'aria-pressed': backdrop === id,
                    onClick: () => changeBackdrop(id),
                  })
                })),
              e('button', {
                type: 'button',
                className: 'qxsim-iconbtn qxsim-clean-preview',
                'aria-label': t('纯净预览'),
                'aria-pressed': cleanPreview || tempCleanPreview,
                title: t('纯净预览（隐藏选框，按住 ` 键临时预览）'),
                onClick: () => setCleanPreview(prev => !prev),
              }, icon(cleanPreview || tempCleanPreview ? EyeOff : Eye, 15))),
            e('select', { className: 'qxsim-control zoom', 'aria-label': t('画布缩放'), value: String(zoom), onChange: (event) => setZoom(event.target.value) },
              !ZOOM_PRESETS.some(([value]) => value === String(zoom))
                ? e('option', { key: 'custom', value: String(zoom) }, `${Math.round(Number(zoom) * 100)}%`)
                : null,
              ZOOM_PRESETS.map(([value, label]) => e('option', { key: value, value }, value === 'fit' ? t(label) : label)))),
            e(Board, {
              snap,
              comparison,
              boxes: renderBoxes,
              renderStage,
              zoom,
              onZoomChange: setZoom,
              readOnly,
              nudgePreview,
              onRevealSelection: () => setSelectionHidden(false),
              onHideSelection: () => setSelectionHidden(true),
              onPick: (point, id) => {
                flushPendingCommits()
                setPane('properties'); setSearch('')
                if (!id) {
                  setSelectionHidden(true)
                  return
                }
                setSelectionHidden(false)
                void patch({ op: 'select', id }).catch(() => {})
              },
            }),
            error || snap.previewError ? e('div', { className: 'qxsim-status error', role: 'alert' }, '⚠ ', t(error || snap.previewError)) : e('div', { className: 'qxsim-status' }, e('span', null, t`● ${t(snap.asset?.label) || t('控件')}编辑`), e('span', null, notice || (selectedRow ? t`当前：${selectedRow.name}` : '')), e('span', { className: 'spacer' }), e('span', null, clientTemplates ? t('GIA 导出后可在 Lua 中按 prefabId 实例化') : t('字段在失焦或 Enter 时提交')))),
          e('aside', { className: 'qxsim-inspector', 'data-quick-start-target': 'inspector' }, snap.inspector ? e(React.Fragment, null,
            e('div', { className: 'qxsim-inspector-head' },
              e('div', { className: 'qxsim-inspector-line' },
                e('span', { className: 'qxsim-kind' }, icon(KIND_META[snap.inspector.kind]?.[0] || Square, 15)),
                e('strong', null, t(snap.inspector.label)), selectedRow?.name && selectedRow.name !== t(snap.inspector.label) && e('span', { className: 'qxsim-selected-name', title: selectedRow.name }, selectedRow.name),
                clientTemplates && selectedRow?.depth === 0 && e('span', { className: 'qxsim-template-tag' }, t('可实例化'))),
              canEditControlGuid ? e(ControlGuidEditor, { key: `${snap.asset.type}:${snap.inspector.id}`, inspector: snap.inspector, autofill: snap.clientGuidAutofill, onClient: openClientGuids, onSave: (id, guid, automatic) => changeControlGuid(id, guid, snap.asset.type, automatic) })
                : e('div', { className: 'qxsim-node-id' }, t('控件 GUID '), e('code', null, snap.inspector.guid ?? snap.inspector.id))),
            e('div', { className: 'qxsim-tabs', style: canInspectorScript ? undefined : { gridTemplateColumns: '1fr' } },
              e('button', { className: inspectorTab === 'base' ? 'active' : '', onClick: () => setInspectorTab('base') }, t('基础属性')),
              canInspectorScript ? e('button', { className: inspectorTab === 'script' ? 'active' : '', onClick: () => setInspectorTab('script') }, t('脚本')) : null),
            e('div', { className: 'qxsim-inspector-scroll' }, canInspectorScript && inspectorTab === 'script'
              ? e(ControlScriptTab, { snap, addScriptMounted: (controlId) => void addScript({ controlId, controlAsset: snap.asset?.type }).then(() => leavePage('script')), mountScriptTo, unmountScript, openScript: (id) => { setSelectedScriptId(id); leavePage('script') } })
               : e(readOnly ? 'div' : React.Fragment, readOnly ? { inert: true } : null, e(BaseInspector, { key: `${snap.asset.type}:${snap.inspector.id}`, inspector: snap.inspector, assetType: snap.asset.type, commit, registerFlush, createStateChild, restoreFields: comparison.fields }),
                 !readOnly && ['animation', 'fullscreen'].includes(snap.inspector.kind) ? e(UIVfxPicker, { key: snap.selectedId,
                   item: snap.boxes.find(item => item.id === snap.selectedId), commit: (key, value) => patch({ op: 'set', key, value }) }) : null,
                !readOnly && snap.boxes?.some(item => item.id === snap.selectedId && isRemoteImage(item.imageId, item.imageSource)) ? e('div', { className: 'qxsim-section-body' },
                  e('button', { className: 'qxsim-action', disabled: refreshingImage, onClick: refreshSelectedImage }, refreshingImage ? t('正在刷新素材…') : t('↻ 重新下载此素材')),
                  e('p', { className: 'qxsim-muted' }, t('白名单图片按需缓存；刷新会重新访问素材源。'))) : null)),
            !readOnly && e('div', { className: 'qxsim-tree-foot' },
              clientTemplates && selectedRow && e('button', { className: 'qxsim-action qxsim-export-single', title: t('导出当前客户端控件及其子树'), onClick: () => {
                void exportFile('gia-partial', 'client-control-template', { controlIds: [selectedRow.id], includeScripts: true }).catch(() => {})
              } }, icon(Package), t('导出此控件')),
              e('button', { className: 'qxsim-action danger', title: deleteLabel, 'aria-label': deleteLabel, onClick: () => void patch({ op: 'remove' }).catch(() => {}) }, icon(Trash2))))
          : e('div', { className: 'qxsim-empty' }, t('请选择一个控件')))) : page === 'script' ? e(React.Fragment, null, syncPanel, scriptPage) : e(ServerLogicPage, { draft: logicDraft, setDraft: updateLogicDraft, saveLogic: () => void saveLogicDraft().catch(() => {}), notice, error })),
        e(Footer, { version, request: action => callApi(sessionId, action), onQuickStart: readOnly ? null : tutorial.open }))
    }


  return { SimulatorView, ensureStyle, removeStyle: () => document.getElementById(STYLE_ID)?.remove() }
}
