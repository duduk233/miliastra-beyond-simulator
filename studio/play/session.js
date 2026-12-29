import { createRuntime, walkControls as walk, luaFieldAccess, gridMetrics, layoutGrid, controlSize, gridBindings, sameGridBindings } from 'qxqy-lua-runtime'
import { createServer, luaValueFromJson, luaValueToJson, normalizePlayerCount, normalizePlayerIndex } from 'qxqy-server'
import { compileProject } from './compile.js'
import { BUTTON_STATE_KEYS, buttonStateVisibility, PAINT_KINDS } from '../ui/visual-rules.js'
import { paintGeometry, scrollInfo } from './paint-geometry.js'
import { PlayProfile } from './profile.js'
import { assertLosslessJson } from '../json.js'
import { CANVAS_PRESETS, imagePrimitive } from '../constants.js'
import {
  applyMatrix,
  canvasBox,
  composeRectSpace,
  computeRect,
  depthClip,
  invertMatrix,
  projectRectSpace,
  rectScenePose,
} from '../ui/layout.js'
import { pointerNumber, recordEvent, validatePointerType } from '../autotest/format.js'
import { mouseKeyEventName } from './key-bindings.js'
import { inheritVisibility, validatePlayObservation, validateProbePoint } from './observation.js'
import { textWindowMetrics, clamp } from './scroll.js'
import { textLayout } from './text-layout.js'
import { rectClipPolygon, scrollBarGeometry } from './scroll-geometry.js'
import { audioDuration } from '../assets/audio-catalog.js'
import { uiVfxAsset } from '../assets/ui-vfx-catalog.js'
import { imageIssue, imageSourceName, imageTypeAccess } from '../assets/catalog.js'
import { centerMaskMatrix, hidesMaskImage, imageMaskSpec } from './image-mask.js'
import { randomUUID } from 'node:crypto'
import { KEY_HINT_DEVICES, keyHintCode, resolveKeyHint } from '../key-hints.js'

function viewportMetrics(control) {
  return control.kind === 'grid' ? gridMetrics(control) : textWindowMetrics(control, ...controlSize(control))
}

function prepareScroll(session) {
  for (const control of session.runtime.scrollControls || []) {
    const metrics = viewportMetrics(control)
    if (control.kind === 'grid') layoutGrid(control, metrics)
    const scroll = scrollInfo(control, metrics)
    const key = JSON.stringify(scroll)
    if (control._scrollKey !== key) {
      control._scrollKey = key
      control._scroll = scroll
      control.markPlayDirty()
    }
  }
}

function scrollFields(control) {
  return {
    ...(control._scroll ? { scroll: control._scroll } : {}),
    ...(control.parent?._gridItems?.includes(control) ? { clipToParent: true } : {}),
  }
}

function setScrollOffset(control, offset) {
  const max = control._scroll?.max || 0
  if (control.kind === 'grid') control.setGridOffset(offset)
  else control._scrollOffset = clamp(offset, max)
  control.markPlayDirty()
}

const CANVAS_PRESET_LIST = Object.freeze(
  Object.values(CANVAS_PRESETS).map((preset) => Object.freeze({
    id: preset.id,
    label: preset.label,
    platform: preset.platform,
    width: preset.width,
    height: preset.height,
  })),
)

function playRect(parentBox, control) {
  const cell = control._gridCell
  if (!cell) return computeRect(parentBox, control)
  return computeRect({ width: cell.width, height: cell.height,
    left: parentBox.left + cell.x - cell.width / 2,
    bottom: parentBox.top + cell.y - cell.height / 2 }, control)
}

// A flat selection may omit the parent that hides a live template instance.
// Use the same inherited flags as a traversal from the complete root.
function snapshotRect(parentBox, control) {
  return inheritVisibility(playRect(parentBox, control), parentBox, control)
}

export function runtimeLayout(session) {
  prepareScroll(session)
  const rootBox = canvasBox({ width: session.runtime.canvasWidth, height: session.runtime.canvasHeight })
  const boxes = new Map()
  function rec(control, parentBox) {
    const box = snapshotRect(parentBox, control)
    boxes.set(control.Id, box)
    for (const child of control.children) rec(child, box)
  }
  for (const root of session.runtime.roots) rec(root, rootBox)
  return boxes
}

// Layout boxes intentionally remain in their untransformed RectTransform
// space: anchors resolve against a parent's rect, not its scaled visual size.
// This companion map applies every ancestor's scale/rotation for painting and
// pointer hit testing.
export function runtimeTransforms(session, boxes = runtimeLayout(session)) {
  const transforms = new Map()
  function rec(control, parentSpace) {
    const box = boxes.get(control.Id)
    if (!box) return
    const space = composeRectSpace(parentSpace, box, control)
    transforms.set(control.Id, projectRectSpace(space))
    for (const child of control.children) rec(child, space)
  }
  for (const root of session.runtime.roots) rec(root, null)
  return transforms
}

function projectedOutline(box, matrix) {
  return [[box.left, box.bottom], [box.right, box.bottom], [box.right, box.top], [box.left, box.top]]
    .map(([x, y]) => applyMatrix(matrix, x, y))
}

export function controlSnapshot(control, boxes, transforms, shallow = false) {
  const box = boxes.get(control.Id)
  const image = control.kind === 'image'
  const access = image ? luaFieldAccess(control, 'imageType') : null
  // 快照 JSON 键沿用编辑器契约（id/prefabId），取自 Lua API 的 Id/prefabIndex 字段。
  return {
    id: control.Id,
    prefabId: control.prefabIndex,
    authoringId: control.authoringId,
    name: control.name,
    kind: control.kind,
    typeofName: control.typeofName,
    instantiated: !control.authoringId,
    active: !!control.active,
    visible: !!control.visible,
    activeInHierarchy: !!box?.activeInHierarchy,
    visibleInHierarchy: !!box?.visibleInHierarchy,
    // A decorative image with no raycast field passes the pointer through.
    // Containers and text windows use different local eligibility switches.
    raycastTarget: control.raycastTarget ?? null,
    acceptsPointer: acceptsPlayPointer(control),
    ...(control.kind === 'container' ? {
      showCursor: control.showCursor === true,
      disableCursorEventPassthrough: control.disableCursorEventPassthrough === true,
    } : {}),
    interactable: control.interactable !== false,
    pressed: control.pressed === true,
    ...(control._scroll ? { scrollOffset: control._scroll.offset, scrollMax: control._scroll.max } : {}),
    ...(control.kind === 'grid' ? { itemCount: control.itemCount, scrollProgress: control.scrollProgress } : {}),
    anchoredPositionX: control.anchoredPositionX,
    anchoredPositionY: control.anchoredPositionY,
    sizeDeltaX: control.sizeDeltaX,
    sizeDeltaY: control.sizeDeltaY,
    localScaleX: control.localScaleX,
    localScaleY: control.localScaleY,
    localScaleZ: control.localScaleZ,
    localRotationZ: control.localRotationZ,
    text: control.kind === 'textbox' || control.kind === 'textwindow' ? (control.text ?? '') : null,
    fontSize: control.kind === 'textbox' || control.kind === 'textwindow' ? control.fontSize : null,
    adaptiveFontSize: control.kind === 'textbox' || control.kind === 'textwindow' ? control.adaptiveFontSize === true : null,
    minimumFontSize: control.kind === 'textbox' || control.kind === 'textwindow' ? control.minimumFontSize : null,
    fontColor: control.kind === 'textbox' || control.kind === 'textwindow' ? control.fontColor : null,
    bgColor: control.kind === 'textbox' || control.kind === 'textwindow' ? control.bgColor : null,
    enableOutline: control.kind === 'textbox' || control.kind === 'textwindow' ? control.enableOutline === true : null,
    outlineColor: control.kind === 'textbox' || control.kind === 'textwindow' ? control.outlineColor : null,
    imageId: image ? (control.imageId ?? 0) : null,
    imageSource: image ? imageSourceName(control.imageSource) : null,
    imageType: image && control.imageType != null ? enumName(control.imageType) : null,
    // Keep the stored choice separate from a Lua read and from availability.
    // Inspection does not load the PNG or guess whether a slice is visible.
    ...(image ? {
      imageTypeAccess: access,
      luaImageType: access ? enumName(control.luaFieldValue('imageType')) : null,
      imageIssue: imageIssue(control.imageId, control.imageSource),
    } : {}),
    ...(control.kind === 'keyhint' ? {
      keyboardKeyCode: keyHintCode(control.keyboardKeyCode, 'keyboard'),
      controllerKeyCode: keyHintCode(control.controllerKeyCode, 'controller'),
    } : {}),
    primitive: control.kind === 'image' ? imagePrimitive(control.imageId, control.imageSource) : null,
    imageColor: control.kind === 'image' ? control.imageColor : null,
    enableMask: control.kind === 'image' ? control.enableMask === true : null,
    hideImage: control.kind === 'image' ? control.hideImage === true : null,
    enableSoftEdge: control.kind === 'image' ? control.enableSoftEdge === true : null,
    softEdgeMode: control.kind === 'image' ? control.softEdgeMode : null,
    softEdgeWidthX: control.kind === 'image' ? control.softEdgeWidthX : null,
    softEdgeWidthY: control.kind === 'image' ? control.softEdgeWidthY : null,
    horizontalSoftRange: control.kind === 'image' ? control.horizontalSoftRange : null,
    verticalSoftRange: control.kind === 'image' ? control.verticalSoftRange : null,
    enableFill: control.kind === 'image' ? control.enableFill === true : null,
    fillType: control.kind === 'image' ? control.fillType : null,
    fillHorizontalType: control.kind === 'image' ? control.fillHorizontalType : null,
    fillVerticalType: control.kind === 'image' ? control.fillVerticalType : null,
    fillRadial90Type: control.kind === 'image' ? control.fillRadial90Type : null,
    fillRadialType: control.kind === 'image' ? control.fillRadialType : null,
    reverseMaskArea: control.kind === 'image' ? control.reverseMaskArea === true : null,
    fillAmount: control.kind === 'image' ? control.fillAmount : null,
    box: box ? {
      left: box.left,
      bottom: box.bottom,
      width: box.width,
      height: box.height,
    } : null,
    ...(transforms && box ? { outline: projectedOutline(box, transforms.get(control.Id)) } : {}),
    children: shallow ? [] : control.children.map((c) => controlSnapshot(c, boxes, transforms)),
  }
}

// Runtime IDs have an index. Names are mutable and non-unique: look them up
// in current tree order so the first match agrees with control assertions.
function selectedControls(rt, ids = [], names = [], outlines, firstPerName) {
  const selected = new Set()
  if (names.length) {
    const wanted = new Set(names)
    function visit(c) {
      if (wanted.has(c.name)) {
        selected.add(c)
        if (firstPerName) wanted.delete(c.name)
      }
      for (const child of c.children) {
        if (!wanted.size) break
        visit(child)
      }
    }
    for (const root of rt.roots) {
      if (!wanted.size) break
      visit(root)
    }
  }
  for (const id of ids) {
    const c = rt.controlsById.get(id)
    if (c) selected.add(c)
  }
  const canvas = canvasBox({ width: rt.canvasWidth, height: rt.canvasHeight })
  const boxes = new Map(), spaces = new Map(), transforms = outlines ? new Map() : undefined
  function layout(c) {
    if (boxes.has(c.Id)) return boxes.get(c.Id)
    const parent = c.parent && layout(c.parent)
    const box = snapshotRect(parent || canvas, c)
    boxes.set(c.Id, box)
    if (outlines) {
      const space = composeRectSpace(c.parent ? spaces.get(c.parent.Id) : null, box, c)
      spaces.set(c.Id, space)
      transforms.set(c.Id, projectRectSpace(space))
    }
    return box
  }
  return Array.from(selected, c => {
    layout(c)
    return controlSnapshot(c, boxes, transforms, true)
  })
}

function emptyPlayerView() {
  return {
    pointerDownControl: null,
    pointerDownPosition: null,
    pointerPress: null,
    pointerLocked: false,
    pointerCenter: null,
    pointerLastPosition: null,
    pointerDragging: false,
    pointerHoverControl: null,
    pointerScroll: null,
    hoveredControl: null,
    viewCache: null,
  }
}

function createPlayerRuntime(compiled, templateBundle, scripts, language) {
  const rt = createRuntime({
    canvasWidth: compiled.canvasWidth,
    canvasHeight: compiled.canvasHeight,
    device: compiled.device,
    audioDuration,
    imageTypeAccess,
    ...(language ? { language } : {}),
  })
  rt.keyHintDevice = compiled.keyHintDevice
  for (const template of [...(compiled.templates || []), ...(templateBundle?.templates || [])]) {
    if (Number.isSafeInteger(template.prefabIndex) && template.prefabIndex > 0) {
      rt.registerTemplate(template.prefabIndex, template)
    }
  }
  for (const script of scripts) {
    const path = script.path || script.id
    const source = script.source || ''
    if (path && source) rt.registerScriptFile(path, source)
  }
  return rt
}

const VIEW_FIELDS = [
  'pointerDownControl', 'pointerDownPosition', 'pointerPress', 'pointerLocked', 'pointerCenter', 'pointerLastPosition', 'pointerDragging',
  'pointerHoverControl', 'pointerScroll', 'hoveredControl', 'viewCache',
]

function bindCurrentView(session) {
  Object.defineProperty(session, 'runtime', {
    configurable: true,
    enumerable: true,
    get() { return session.runtimes[session.viewPlayerIndex - 1] },
  })
  for (const key of VIEW_FIELDS) {
    Object.defineProperty(session, key, {
      configurable: true,
      enumerable: true,
      get() { return session.views[session.viewPlayerIndex - 1][key] },
      set(value) { session.views[session.viewPlayerIndex - 1][key] = value },
    })
  }
}

function validateKeyHintDevice(keyHintDevice) {
  if (!KEY_HINT_DEVICES.includes(keyHintDevice)) throw new Error(`unknown key hint preview device: ${keyHintDevice}`)
}

// Resolve before ending the old game. A fresh Worker has no sticky overrides;
// a direct Studio restart retains explicit choices until playStop.
export function resolvePlaySettings(options, defaults = {}) {
  if (options.recordUpdates != null && typeof options.recordUpdates !== 'boolean') throw new TypeError('recordUpdates must be a boolean')
  if (options.canvasId != null && typeof options.canvasId !== 'string') throw new TypeError('canvasId must be a string')
  const canvasId = options.canvasId?.trim() || defaults.canvasId || ''
  if (canvasId && !Object.hasOwn(CANVAS_PRESETS, canvasId)) {
    throw new Error(`unknown canvas preset: ${canvasId} (available: ${Object.keys(CANVAS_PRESETS).join(', ')})`)
  }
  const override = options.playerCount == null || options.playerCount === ''
    ? defaults.override ?? null : normalizePlayerCount(options.playerCount)
  const playerCount = override ?? normalizePlayerCount(defaults.playerCount)
  const viewPlayerIndex = options.viewPlayerIndex == null || options.viewPlayerIndex === ''
    ? (defaults.viewPlayerIndex <= playerCount ? defaults.viewPlayerIndex : 1)
    : normalizePlayerIndex(options.viewPlayerIndex, playerCount)
  const keyHintDevice = options.keyHintDevice ?? defaults.keyHintDevice ?? 'auto'
  validateKeyHintDevice(keyHintDevice)
  return { canvasId, override, playerCount, viewPlayerIndex, keyHintDevice }
}

export function startPlay(project, { templatesProject = null, scripts = [], sceneScripts = null, templateScripts = null, serverConfig = null, canvasId = '', playerCount = 1, viewPlayerIndex = 1, language = '', keyHintDevice = project.keyHintDevice || 'auto' } = {}) {
  validateKeyHintDevice(keyHintDevice)
  const sceneList = sceneScripts || scripts
  const templateList = templateScripts || scripts
  const compiled = compileProject(project, sceneList, canvasId)
  compiled.keyHintDevice = keyHintDevice
  const templateBundle = templatesProject ? compileProject(templatesProject, templateList, canvasId) : null
  const count = normalizePlayerCount(playerCount)
  const view = normalizePlayerIndex(viewPlayerIndex, count)
  const server = createServer({ playerCount: count, viewPlayerIndex: view })
  if (serverConfig) server.loadConfig({ ...serverConfig, playerCount: count, viewPlayerIndex: view })
  server.initializeEntities()
  const runtimes = []
  for (let i = 0; i < count; i += 1) runtimes.push(createPlayerRuntime(compiled, templateBundle, scripts, language))
  server.attachRuntimes(runtimes)
  for (const rt of runtimes) rt.addRoot(compiled.root)
  server.flush()
  const session = {
    audioSessionId: randomUUID(),
    runtimes,
    views: runtimes.map(runtime => ({ runtime, ...emptyPlayerView() })),
    playerCount: count,
    viewPlayerIndex: view,
    initialViewPlayerIndex: view,
    server,
    initialPlayerSaves: server.initialPlayerSaves,
    compiled,
    mountError: runtimes.find((rt) => rt.mountErrors[0])?.mountErrors[0] || null,
    debugPaused: false,
    history: { events: [] },
    recording: true,
  }
  bindCurrentView(session)
  const savedView = session.viewPlayerIndex
  for (let i = 1; i <= count; i += 1) {
    session.viewPlayerIndex = i
    prepareButtonStates(session)
  }
  session.viewPlayerIndex = savedView
  return session
}

export function setPlayView(session, playerIndex) {
  if (!session) throw new Error('play session has not started')
  const next = normalizePlayerIndex(playerIndex, session.playerCount)
  if (next === session.viewPlayerIndex) return next
  remember(session, { kind: 'view', payload: { playerIndex: next } })
  session.viewPlayerIndex = next
  session.viewCache = null
  if (session.server) session.server.setViewPlayerIndex(next)
  return next
}

function remember(session, event) {
  if (!session?.recording || !session.history) return
  recordEvent(session.history, { ...event, source: event.source || 'user' }, session.runtime.clock.time)
}

function historyRows(session) {
  return session?.history?.events || []
}

function enumName(value) {
  // Authoring starts with enum names; a documented Lua assignment stores an
  // EnumItem. Keep Runtime identity intact, but publish one stable scene DTO
  // representation for both PNG and Pixi renderers and their visual caches.
  return typeof value === 'string' ? value : value?.Name
}

function imageFillFields(control) {
  return {
    // RAIN-LAYER: Lua can change/read progress even on a non-filled image.
    fillType: control.enableFill ? enumName(control.fillType) : 'Unused',
    fillHorizontalType: enumName(control.fillHorizontalType),
    fillVerticalType: enumName(control.fillVerticalType),
    fillRadial90Type: enumName(control.fillRadial90Type),
    fillRadialType: enumName(control.fillRadialType),
    fillAmount: control.fillAmount,
  }
}

function compactPaint(control, box, transform) {
  const item = {
    id: control.Id,
    kind: control.kind,
    name: control.name,
    ...transform,
    pressed: control.pressed === true,
    ...scrollFields(control),
  }
  if (control.kind === 'image') {
    item.imageSource = imageSourceName(control.imageSource)
    item.imageType = control.imageType == null ? null : enumName(control.imageType)
    item.primitive = imagePrimitive(control.imageId, item.imageSource)
    item.imageColor = control.imageColor
    item.imageId = control.imageId
    Object.assign(item, imageFillFields(control))
  }
  if (control.kind === 'textbox' || control.kind === 'textwindow') {
    item.text = control.text ?? ''
    item.fontSize = control.fontSize
    item.adaptiveFontSize = control.adaptiveFontSize === true
    item.minimumFontSize = control.minimumFontSize
    item.textLayout = textLayout(control, box.width, box.height)
    item.fontColor = control.fontColor
    item.bgColor = control.bgColor
    item.enableOutline = control.enableOutline === true
    item.outlineColor = control.outlineColor
    item.horizontalAlignment = enumName(control.horizontalAlignment)
    item.verticalAlignment = enumName(control.verticalAlignment)
  }
  if (control.kind === 'keyhint') item.keyHint = resolveKeyHint(control, control.runtime.device, control.runtime.keyHintDevice)
  return item
}

export function paintList(session, boxes = runtimeLayout(session)) {
  const out = []
  function rec(control, parentSpace, clips = [], masks = []) {
    const box = boxes.get(control.Id)
    if (!box || control.visible === false || !box.activeInHierarchy) return
    const space = composeRectSpace(parentSpace, box, control)
    const matrix = projectRectSpace(space)
    const transform = paintGeometry(box, matrix)
    const clip = depthClip(space, box)
    const spec = control.kind === 'image' && control.enableMask === true
      ? imageMaskSpec({ ...visualFields(control, box), id: control.Id, depthClip: clip }, centerMaskMatrix(matrix, box.centerX, box.centerY)) : null
    const nextMasks = spec ? [...masks, spec] : masks
    const paint = () => out.push({
      ...compactPaint(control, box, transform),
      ...(clip ? { depthClip: clip } : {}),
      ...(clips.length ? { clipPolygons: clips } : {}),
      ...(nextMasks.length ? { masks: nextMasks } : {}),
    })
    if (PAINT_KINDS.has(control.kind) && control.kind !== 'grid' && !hidesMaskImage(control)) paint()
    const children = control.children || []
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const itemClips = control._gridItems?.includes(children[i])
        ? [...clips, rectClipPolygon(box.width, box.height, transform.matrix)]
        : clips
      rec(children[i], space, itemClips, nextMasks)
    }
    if (control.kind === 'grid') paint()
  }
  for (const root of session.runtime.roots) rec(root, null)
  return out
}

function visualFields(control, box) {
  const fields = {
    kind: control.kind,
    name: control.name,
    sourceWidth: box.width,
    sourceHeight: box.height,
    pressed: control.pressed === true,
    ...scrollFields(control),
  }
  if (control.kind === 'image') {
    fields.imageSource = imageSourceName(control.imageSource)
    fields.imageType = control.imageType == null ? null : enumName(control.imageType)
    fields.primitive = imagePrimitive(control.imageId, fields.imageSource)
    fields.imageColor = control.imageColor
    fields.imageId = control.imageId
    Object.assign(fields, imageFillFields(control), {
      enableMask: control.enableMask === true,
      hideImage: control.hideImage === true,
      enableSoftEdge: control.enableSoftEdge === true,
      softEdgeMode: enumName(control.softEdgeMode) || 'Percentage',
      softEdgeWidthX: control.softEdgeWidthX,
      softEdgeWidthY: control.softEdgeWidthY,
      horizontalSoftRange: control.horizontalSoftRange,
      verticalSoftRange: control.verticalSoftRange,
      reverseMaskArea: control.reverseMaskArea === true,
    })
  }
  if (control.kind === 'textbox' || control.kind === 'textwindow') {
    fields.text = control.text ?? ''
    fields.fontSize = control.fontSize
    fields.adaptiveFontSize = control.adaptiveFontSize === true
    fields.minimumFontSize = control.minimumFontSize
    fields.textLayout = textLayout(control, box.width, box.height)
    fields.fontColor = control.fontColor
    fields.bgColor = control.bgColor
    fields.enableOutline = control.enableOutline === true
    fields.outlineColor = control.outlineColor
    fields.horizontalAlignment = enumName(control.horizontalAlignment)
    fields.verticalAlignment = enumName(control.verticalAlignment)
  }
  if (control.kind === 'keyhint') fields.keyHint = resolveKeyHint(control, control.runtime.device, control.runtime.keyHintDevice)
  return fields
}

function sceneFingerprint(node) {
  const m = node.matrix
  const p = node.projectedMatrix
  return [
    node.parent, node.z, node.group ? 1 : 0,
    m.a, m.b, m.c, m.d, m.tx, m.ty,
    p ? [p.a, p.b, p.c, p.d, p.tx, p.ty].join(',') : '',
    node.depthClip,
    node.kind, node.name, node.sourceWidth, node.sourceHeight, node.pressed,
    node.primitive, node.imageColor, node.imageId, node.imageSource, node.imageType,
    node.fillType, node.fillHorizontalType, node.fillVerticalType, node.fillRadial90Type, node.fillRadialType, node.fillAmount,
    node.enableMask, node.hideImage, node.enableSoftEdge, node.softEdgeMode, node.softEdgeWidthX, node.softEdgeWidthY,
    node.horizontalSoftRange, node.verticalSoftRange, node.reverseMaskArea,
    node.text, node.fontSize, node.fontColor, node.bgColor,
    node.adaptiveFontSize, node.minimumFontSize, JSON.stringify(node.textLayout),
    node.enableOutline, node.outlineColor, node.horizontalAlignment, node.verticalAlignment,
    JSON.stringify(node.scroll), node.clipToParent, JSON.stringify(node.keyHint),
  ].join('\t')
}

function sceneNode(control, parentId, box, pose, z, paintedChildren) {
  const clip = PAINT_KINDS.has(control.kind) && depthClip(pose.spatial, box, true)
  // tree-v1 z is the stored front-to-back tree position, not Lua's numeric
  // sibling index. Keep this wire convention; renderers negate the position.
  return {
    id: control.Id,
    parent: parentId,
    z,
    group: paintedChildren >= 16,
    matrix: pose.matrix,
    // Optional tree-v1 override in the nearest planar ancestor's coordinates.
    // A tilted node's hierarchy carrier stays untransformed; its face doesn't.
    ...(pose.spatial ? { projectedMatrix: projectRectSpace(pose.spatial) } : {}),
    ...(clip ? { depthClip: clip } : {}),
    ...visualFields(control, box),
  }
}

function collectSceneNodes(session) {
  const rootBox = canvasBox({ width: session.runtime.canvasWidth, height: session.runtime.canvasHeight })
  const include = new Set()
  const childCounts = new Map()
  const spaces = new Map()
  const boxes = new Map()
  function mark(control, parentBox, parentActive) {
    const box = playRect(parentBox, control)
    box.activeInHierarchy = parentActive && control.active !== false
    boxes.set(control.Id, box)
    if (control.visible === false || !box.activeInHierarchy) return false
    const children = control.children || []
    let keep = PAINT_KINDS.has(control.kind)
    let paintedChildren = 0
    for (let i = 0; i < children.length; i += 1) {
      if (mark(children[i], box, box.activeInHierarchy)) {
        keep = true
        paintedChildren += 1
      }
    }
    if (!keep) return false
    include.add(control.Id)
    childCounts.set(control.Id, paintedChildren)
    return true
  }
  function emit(control, parentId, parentBox, parentSpace, z) {
    if (!include.has(control.Id)) return
    const box = boxes.get(control.Id)
    const pose = rectScenePose(box, control, parentBox, parentSpace)
    if (pose.spatial) spaces.set(control.Id, pose.spatial)
    nodes.push(sceneNode(control, parentId, box, pose, z, childCounts.get(control.Id) || 0))
    const children = control.children || []
    for (let i = 0; i < children.length; i += 1) emit(children[i], control.Id, box, pose.spatial, i)
  }
  const nodes = []
  for (let i = 0; i < session.runtime.roots.length; i += 1) {
    mark(session.runtime.roots[i], rootBox, true)
    emit(session.runtime.roots[i], null, null, null, i)
  }
  return { nodes, childCounts, spaces }
}

function clearPlayDirty(control) {
  const walkKids = control._playChildDirty === true || control._playDeepDirty === true
  control._playDirty = false
  control._playChildDirty = false
  control._playDeepDirty = false
  if (!walkKids) return
  const children = control.children
  for (let i = 0; i < children.length; i += 1) clearPlayDirty(children[i])
}

function collectDirtyScene(session, cache) {
  const rootBox = canvasBox({ width: session.runtime.canvasWidth, height: session.runtime.canvasHeight })
  const changed = []
  const removed = []
  let count = cache.count
  const pendingRemoved = session.runtime._playRemoved || []
  for (let i = 0; i < pendingRemoved.length; i += 1) {
    const id = pendingRemoved[i]
    if (!cache.fingerprints.has(id)) continue
    removed.push(id)
    cache.fingerprints.delete(id)
    cache.childCounts.delete(id)
    cache.spaces.delete(id)
    count -= 1
  }
  session.runtime._playRemoved = []

  function removeTree(control) {
    if (cache.fingerprints.has(control.Id)) {
      removed.push(control.Id)
      cache.fingerprints.delete(control.Id)
      cache.childCounts.delete(control.Id)
      cache.spaces.delete(control.Id)
      count -= 1
    }
    const children = control.children
    for (let i = 0; i < children.length; i += 1) removeTree(children[i])
  }

  function rec(control, parentBox, parentSpace, parentId, z, forceDeep) {
    const layoutDirty = forceDeep || control._playDeepDirty === true
    const dirty = layoutDirty || control._playDirty === true
    if (!dirty && !control._playChildDirty) return

    if (control.active === false || control.visible === false) {
      removeTree(control)
      return
    }

    const box = playRect(parentBox, control)
    const pose = rectScenePose(box, control, parentId == null ? null : parentBox, parentSpace)
    const previousSpace = cache.spaces.get(control.Id) || null
    // A depth-only change (e.g. scaleZ) can leave this face unchanged but alter
    // a tilted descendant. Track the full pose separately from the wire hash.
    const spaceChanged = pose.spatial === null ? previousSpace !== null
      : !previousSpace || pose.spatial.some((v, i) => v !== previousSpace[i])
    const deep = layoutDirty || spaceChanged
    let paintedChildren = cache.childCounts.get(control.Id) || 0
    if (deep || control._playChildDirty) {
      paintedChildren = 0
      const children = control.children
      for (let i = 0; i < children.length; i += 1) {
        rec(children[i], box, pose.spatial, control.Id, i, deep)
        if (cache.fingerprints.has(children[i].Id)) paintedChildren += 1
      }
    }

    const include = PAINT_KINDS.has(control.kind) || paintedChildren > 0
    if (!include) {
      if (cache.fingerprints.has(control.Id)) {
        removed.push(control.Id)
        cache.fingerprints.delete(control.Id)
        cache.childCounts.delete(control.Id)
        cache.spaces.delete(control.Id)
        count -= 1
      }
      return
    }

    const prevCount = cache.childCounts.get(control.Id)
    cache.childCounts.set(control.Id, paintedChildren)
    if (pose.spatial) cache.spaces.set(control.Id, pose.spatial)
    else cache.spaces.delete(control.Id)
    const groupChanged = (paintedChildren >= 16) !== ((prevCount || 0) >= 16)
    if (!dirty && !spaceChanged && !groupChanged && cache.fingerprints.has(control.Id)) return

    const item = sceneNode(control, parentId, box, pose, z, paintedChildren)
    const fp = sceneFingerprint(item)
    if (cache.fingerprints.get(item.id) === fp) return
    if (!cache.fingerprints.has(item.id)) count += 1
    cache.fingerprints.set(item.id, fp)
    changed.push(item)
  }

  for (let i = 0; i < session.runtime.roots.length; i += 1) {
    rec(session.runtime.roots[i], rootBox, null, null, i, false)
  }
  cache.count = count
  return { changed, removed, count }
}

// Retain only changed IDs, not a copy of every historical scene. Slow viewers
// merge against the current nodes; viewers beyond either budget receive a reset.
const SCENE_HISTORY_REVISIONS = 120
const SCENE_HISTORY_IDS = 10_000

function sceneView(session, sceneRev) {
  const nextRevision = () => (session.sceneRevision = (session.sceneRevision || 0) + 1)
  let cache = session.viewCache
  const fresh = !cache
  if (!cache) {
    const { nodes, childCounts, spaces } = collectSceneNodes(session)
    const rev = nextRevision()
    cache = session.viewCache = {
      rev, baseRev: rev, history: [], historyIds: 0,
      nodes: new Map(nodes.map(node => [node.id, node])),
      fingerprints: new Map(nodes.map(node => [node.id, sceneFingerprint(node)])),
      childCounts, spaces, count: nodes.length,
    }
    session.runtime._playRemoved = []
  } else {
    const { changed, removed } = collectDirtyScene(session, cache)
    if (changed.length || removed.length) {
      for (const id of removed) cache.nodes.delete(id)
      for (const node of changed) cache.nodes.set(node.id, node)
      cache.rev = nextRevision()
      const ids = [...new Set([...removed, ...changed.map(node => node.id)])]
      cache.history.push({ revision: cache.rev, ids })
      cache.historyIds += ids.length
      while (cache.history.length > SCENE_HISTORY_REVISIONS || cache.historyIds > SCENE_HISTORY_IDS) {
        const oldest = cache.history.shift()
        cache.baseRev = oldest.revision
        cache.historyIds -= oldest.ids.length
      }
    }
  }
  for (const root of session.runtime.roots) clearPlayDirty(root)
  const header = { format: 'tree-v1', revision: cache.rev, count: cache.count }
  const prevRev = Number(sceneRev)
  if (fresh || !Number.isSafeInteger(prevRev) || prevRev < cache.baseRev || prevRev > cache.rev) {
    return { ...header, reset: true, nodes: structuredClone([...cache.nodes.values()]) }
  }
  const ids = new Set()
  for (const delta of cache.history) {
    if (delta.revision > prevRev) for (const id of delta.ids) ids.add(id)
  }
  const changed = [], removed = []
  for (const id of ids) {
    if (cache.nodes.has(id)) changed.push(cache.nodes.get(id))
    else removed.push(id)
  }
  return { ...header, reset: false, changed: structuredClone(changed), removed }
}

export function playSnapshot(session, options = {}) {
  validatePlayObservation(options, true)
  const { inspect, probe, outlines, logLimit, view, paint, sceneRev, sceneSessionId,
    compact, logsOnly, controlIds, controlNames, firstPerName } = options
  const rt = session.runtime
  const count = Number.isInteger(logLimit) ? Math.max(1, Math.min(logLimit, 1000)) : 100
  if (options.profile) {
    const { profile, profileOwner = null } = options
    session.audioSessionId ||= randomUUID()
    if ((profile.sessionId != null && profile.sessionId !== session.audioSessionId) ||
        (profile.player != null && profile.player !== session.viewPlayerIndex)) throw new Error('Profile session or player changed')
    const owner = rt.profile?.owner
    const writable = !rt.profile || owner === profileOwner
    if (profile.op === 'start' && writable) rt.profile = new PlayProfile(rt, profileOwner, snapshotRect)
    if (profile.op === 'stop' && writable) rt.profile = null
    const capture = rt.profile ?? (profile.op === 'snapshot' ? new PlayProfile(rt, null, snapshotRect) : null)
    return { sessionId: session.audioSessionId, viewPlayerIndex: session.viewPlayerIndex || 1, playerCount: session.playerCount || 1,
      canvasId: session.compiled?.canvasId || '', canvasWidth: rt.canvasWidth, canvasHeight: rt.canvasHeight, frame: rt.clock.frame,
      time: rt.clock.time, paused: !!session.debugPaused, writable,
      profile: capture ? { ...capture.report(profile), enabled: !!rt.profile } : { enabled: false } }
  }
  const clientLogs = () => (compact ? rt.logs.slice(-count) : rt.logs)
    .map(l => ({ source: 'client', level: l.level, text: l.text, time: l.time }))
  const targeted = controlIds !== undefined || controlNames !== undefined
  if (logsOnly) {
    const payload = {
      time: rt.clock.time, frame: rt.clock.frame, paused: !!session.debugPaused,
      mountError: session.mountError || rt.mountErrors[0] || null,
      logs: clientLogs(), serverLogs: session.server?.snapshotLogs(compact ? count : Infinity) ?? [],
    }
    assertLosslessJson(payload)
    return payload
  }
  prepareButtonStates(session)
  prepareScroll(session)
  // Direct Runtime consumers/tests may compose a session without startPlay.
  // Give those sessions a stable output identity too, never undefined in JSON.
  session.audioSessionId ||= randomUUID()
  const compiled = session.compiled
  const [w, h] = [rt.canvasWidth, rt.canvasHeight]
  if (session.server) session.server.setClock(rt.clock.time)
  const history = historyRows(session)
  const serverSnapshot = session.server ? session.server.snapshot({ historyLimit: compact ? 100 : Infinity, logLimit: compact ? count : Infinity }) : { vars: {}, inbound: [], outbound: [], logs: [] }
  const payload = {
    canvasId: compiled.canvasId,
    platform: compiled.platform,
    device: rt.device,
    keyHintDevice: rt.keyHintDevice || 'auto',
    canvasWidth: w,
    canvasHeight: h,
    canvasPresets: CANVAS_PRESET_LIST,
    playerCount: session.playerCount || 1,
    viewPlayerIndex: session.viewPlayerIndex || 1,
    players: Array.from({ length: session.playerCount || 1 }, (_, i) => ({
      index: i + 1,
      label: `玩家${i + 1}`,
      entityType: `Player${i + 1}`,
    })),
    time: rt.clock.time,
    frame: rt.clock.frame,
    paused: !!session.debugPaused,
    levelTimePaused: !!rt.clock.paused,
    audio: { sessionId: session.audioSessionId, playerIndex: session.viewPlayerIndex || 1, ...rt.audioSnapshot() },
    effects: uiVfxSnapshot(session),
    mountError: session.mountError || rt.mountErrors[0] || null,
    logs: clientLogs(),
    tree: [],
    paint: [],
    scene: null,
    server: serverSnapshot,
    historyCount: history.length,
    history: (compact ? history.slice(-100) : history).map((row) => ({
      t: row.t,
      ...(row.update !== undefined ? { update:row.update } : {}),
      source: row.source || 'user',
      kind: row.kind,
      payload: row.payload || {},
    })),
  }
  if (probe) payload.probe = inspectPoint(session, probe.x, probe.y)
  // Include the actual pointer with the inspected tree, even for an offstage
  // drag. No scene export or second geometric hit is needed to see its owner.
  if (inspect) payload.cursor = payload.probe?.cursor ?? cursorSnapshot(session)
  if ((view || inspect) && session.history?.updateDts) payload.update = session.history.updateDts.length
  if (targeted) payload.controls = selectedControls(rt, controlIds, controlNames, outlines, firstPerName)
  if (inspect || paint) {
    const boxes = runtimeLayout(session)
    if (inspect) {
      const transforms = outlines ? runtimeTransforms(session, boxes) : undefined
      payload.tree = rt.roots.map((r) => controlSnapshot(r, boxes, transforms))
    }
    if (paint) payload.paint = paintList(session, boxes)
  }
  if (view) {
    const start = rt.profile && performance.now()
    payload.scene = sceneView(session, sceneSessionId && sceneSessionId !== session.audioSessionId ? undefined : sceneRev)
    if (rt.profile) rt.profile.samples.at(-1).sceneMs ??= performance.now() - start
  }
  // payload 全部由本次调用新建（无共享可变对象），只做无损校验，不再 parse/stringify 克隆。
  assertLosslessJson(payload)
  return payload
}

// Non-consuming side channel: independent instances and logical timestamps survive
// scene deltas, browser attachment, pauses and repeated screenshot/get calls.
export function uiVfxSnapshot(session) {
  const configured = control => control._uiAnimation?.playing && control.animationId != null && String(control.animationId).trim() !== '' && Number(control.animationId) !== 0
  if (![...(session.runtime.uiAnimations || [])].some(configured)) return []
  const boxes = runtimeLayout(session), matrices = runtimeTransforms(session, boxes), out = []
  const visit = (control, masks = []) => {
    const box = boxes.get(control.Id), matrix = matrices.get(control.Id)
    if (!box || !matrix || !box.activeInHierarchy) return
    // ANIM84 / FX89: hiding the playing effect itself does not clear it.
    const hidden = control.visible === false
    if (hidden && !control._uiAnimation?.startedVisible) return
    const ownMask = control.kind === 'image' && control.enableMask === true
      ? imageMaskSpec({ ...control, id: control.Id, sourceWidth: box.width, sourceHeight: box.height }, centerMaskMatrix(matrix, box.centerX, box.centerY)) : null
    const next = ownMask ? [...masks, ownMask] : masks
    const state = control._uiAnimation
    if (configured(control)) {
      const asset = uiVfxAsset(control.animationId, control.kind)
      const audioPath = asset?.audio.length ? asset.audio[(control.Id + state.generation - 1) % asset.audio.length] : null
      out.push({ id: control.Id, kind: control.kind, animationId: control.animationId ?? null,
        generation: state.generation, startedAt: state.startedAt, playSoundEffect: control.playSoundEffect !== false,
        audioPath, layer: control.kind === 'fullscreen' ? 'BelowAllControls' : enumName(control.layer) || 'AboveAllControls',
        matrix: centerMaskMatrix(matrix, box.centerX, box.centerY), masks: next })
    }
    if (hidden) return
    for (const child of [...control.children].reverse()) {
      const clip = control._gridItems?.includes(child) ? { id: `viewport:${control.Id}`, matrix: centerMaskMatrix(matrix, box.centerX, box.centerY),
        width: box.width, height: box.height, featherX: 0, featherY: 0 } : null
      visit(child, clip ? [...next, clip] : next)
    }
  }
  for (const root of session.runtime.roots) visit(root)
  return out
}

export function stepPlay(session, dt = 1 / 30) {
  const runtimes = session.runtimes || (session.runtime ? [session.runtime] : [])
  const start = runtimes.some(rt => rt.profile) ? performance.now() : null
  for (const [index, rt] of runtimes.entries()) {
    rt.step(dt)
    refreshStationaryPointer(session.views?.[index] ?? session)
  }
  if (session.server) {
    session.server.setClock(session.runtime.clock.time)
    session.server.flush()
  }
  // A shared clock advances once for all players. Also retain the actual
  // prefix during replay, when user event recording is temporarily disabled.
  session.history?.updateDts?.push(dt)
  if (start !== null) {
    const elapsed = performance.now() - start
    for (const rt of runtimes) rt.profile?.sample(elapsed)
  }
}

export function injectPlayKey(session, typeName) {
  remember(session, { kind: 'key', payload: { typeName: String(typeName) } })
  const lastId = session.runtime.lastControlId
  const order = session.runtime.injectKey(typeName, { trackCursorOrder: !!session.pointerLastPosition && measuredPc(session.runtime) })
  // New instances take part in the next raycast pass. Existing ones can
  // already lose hover when this key toggles visibility, activation or order.
  refreshStationaryPointer(session, lastId, order?.size ? order : null)
  session.server?.flush()
}

export function findPlayControl(session, name) {
  let hit = null
  for (const root of session.runtime.roots) {
    walk(root, (c) => {
      if (!hit && c.name === name) hit = c
    })
  }
  return hit
}

export function injectPlayClick(session, name) {
  remember(session, { kind: 'click', payload: { name: String(name) } })
  const c = findPlayControl(session, name)
  if (!c?.alive || !c.activeInHierarchy) return
  for (let ancestor = c; ancestor; ancestor = ancestor.parent) {
    if (!ancestor.visible) return
  }
  if (c && acceptsPlayPointer(c) && (c.kind === 'button' || c.kind === 'cursor')) {
    c.SimulateCursorClick()
    session.server?.flush()
  }
}

function prepareButtonStates(session) {
  // A virtualized row can keep its object while changing its data. Drop the
  // visual press before painting that new binding, even while still held.
  const down = session.pointerDownControl
  if (down?.alive && down.pressed && capturedControl(session) !== down) {
    setPressed(session, down, false)
  }
  for (const control of session.runtime.buttonControls || []) refreshButtonState(session, control)
}

function refreshButtonState(session, control) {
  if (!control || control.kind !== 'button') return
  for (const [child, visible] of buttonStateVisibility(control, session.hoveredControl === control)) {
    if (child.active === true && child.visible === visible) continue
    child.active = true
    child.visible = visible
    if (typeof child.markPlayDirty === 'function') child.markPlayDirty(true)
  }
}

function normalizeButtonHit(control) {
  if (!control) return null
  const parent = control.parent
  if (parent?.kind === 'button') {
    const ids = Object.values(BUTTON_STATE_KEYS).map((key) => parent[key]).filter(Boolean)
    if (ids.includes(control.authoringId)) return parent
  }
  return control
}

function acceptsPlayPointer(control) {
  if (control.kind === 'container' && control.disableCursorEventPassthrough) return true
  if (control.kind === 'button') return control.raycastTarget !== false
  if (control.kind === 'cursor' || control.kind === 'grid') return control.raycastTarget !== false
  if (control.kind === 'textwindow') return control.interactable !== false
  // 容器/装饰图/文本默认穿透，与真机一致；只有显式开启射线才接收。
  return control.raycastTarget === true
}

function pointerRecursesInto(control) {
  return control.kind === 'image' || control.kind === 'container' || control.kind === 'grid' || control.kind === 'textwindow' || control.kind === 'reference' || control.kind === 'button'
}

function clipsPlayChildren(control) {
  // HIT74: both normal and inverted image masks clip clicks to the rect,
  // including the transparent corners of a circular image.
  return control.kind === 'grid' || control.kind === 'textwindow' || (control.kind === 'image' && control.enableMask)
}

function subtreeCanHit(control, memo) {
  // Most animated backgrounds consist entirely of decorative leaves. Do
  // not allocate a map entry per sprite on every stationary hit test.
  if (!control.children.length) return acceptsPlayPointer(control)
  const id = control.Id
  const cached = memo.get(id)
  if (cached !== undefined) return cached
  let can = acceptsPlayPointer(control)
  if (!can && pointerRecursesInto(control)) {
    const children = control.children
    for (let i = 0; i < children.length; i += 1) {
      if (subtreeCanHit(children[i], memo)) {
        can = true
        break
      }
    }
  }
  memo.set(id, can)
  return can
}

export function inspectPoint(session, x, y) {
  validateProbePoint(x, y)
  const stack = []
  hitPlayControl(session, x, y, stack)
  const target = stack.find(row => row.reason === 'target') || null
  // The point is a geometric query, not a synthetic move. Report the live
  // pointer separately: a capture may still finish while the gate is closed.
  const updates = session.history?.updateDts
  return { x, y, target, stack, cursor: cursorSnapshot(session), ...(updates ? { update: updates.length } : {}) }
}

function cursorSnapshot(session) {
  const rt = session.runtime, container = rt.activeCursorContainer()
  const identity = c => c ? { id: c.Id, name: c.name, activeInHierarchy: c.activeInHierarchy } : null
  const press = session.pointerDownPosition
  return {
    enabled: !!container,
    enabledBy: container ? { ...identity(container), parent: identity(container.parent) } : null,
    x: rt.cursor.x, y: rt.cursor.y,
    hover: identity(rt.resolveCursorTarget(session.pointerHoverControl)),
    downId: session.pointerDownControl?.Id ?? null,
    press: press ? { x: press.x, y: press.y } : null,
    capture: identity(capturedControl(session)),
    dragging: !!session.pointerDragging,
    scroll: identity(session.pointerScroll?.control),
  }
}

function measuredPc(rt) {
  return rt.device === 'KeyboardAndMouse' && rt.canvasWidth === 1600 && rt.canvasHeight === 900
}

// PC approximation, not a claim about the game's internal camera. Single-
// precision viewport coordinates and inverse orthographic scale account for
// the observed opposite outcomes on exact borders. Keep the caller's original
// sample for Lua positions, deltas, dragging, scrolling and input history.
function rayPosition(position, size) {
  const normalized = Math.fround(position / size)
  return size / 2 + Math.fround((normalized - .5) / Math.fround(1 / size))
}

export function hitPlayControl(session, x, y, trace = null, lastId = Infinity, hoverOrder = null) {
  prepareButtonStates(session)
  prepareScroll(session)
  const rootBox = canvasBox({ width: session.runtime.canvasWidth, height: session.runtime.canvasHeight })
  // A captured drag can leave the stage. Keep its real coordinates for Lua,
  // but never click the invisible extension of an oversized control. Test
  // the original sample before PC ray rounding can move it back to the edge.
  const outside = x < 0 || y < 0 || x > rootBox.width || y > rootBox.height
  if (outside && !trace) return null
  if (measuredPc(session.runtime)) {
    x = rayPosition(x, session.runtime.canvasWidth)
    y = rayPosition(y, session.runtime.canvasHeight)
  }
  const memo = new Map()
  let winner = null
  function rec(control, parentBox, parentSpace, blocked = '') {
    if (control._fromTemplate && control.Id > lastId) return null
    if (!blocked && (control.active === false || control.visible === false)) blocked = 'hidden'
    if (!trace && (blocked || !subtreeCanHit(control, memo))) return null
    const box = playRect(parentBox, control)
    const space = composeRectSpace(parentSpace, box, control)
    const inverse = invertMatrix(projectRectSpace(space))
    const local = inverse && applyMatrix(inverse, x, y)
    const inside = local && local.x >= box.left && local.x <= box.right && local.y >= box.bottom && local.y <= box.top
    // A layout host forwards the pointer to its children even when the pointer is
    // outside its own rect: on device only a mask clips raycasts, so a zero-size
    // anchor container must not swallow hits on children that overflow it. The
    // control itself is still accepted only inside its own rect, and scroll
    // viewports keep clipping the content they mask.
    if (!trace && !inside && (!pointerRecursesInto(control) || clipsPlayChildren(control))) return null
    function collect(bar = false) {
      const target = normalizeButtonHit(control)
      const reason = blocked || (!acceptsPlayPointer(control) && !bar ? 'pass' : winner ? 'covered' : 'target')
      if (reason === 'target') winner = target
      trace.push({ id: control.Id, name: control.name, kind: control.kind, reason, targetId: target.Id, targetName: target.name,
        outline: projectedOutline(box, projectRectSpace(space)) })
    }
    let onBar = false
    if (inside && scrollUsable(control)) {
      const bar = scrollBarGeometry(control._scroll, box.width, box.height)?.track
      const bx = local.x - box.centerX, by = box.centerY - local.y
      if (bar && bx >= bar.x && bx <= bar.x + bar.width && by >= bar.y && by <= bar.y + bar.height) {
        if (!trace) return control
        onBar = true
        collect(true)
      }
    }
    if (trace || pointerRecursesInto(control)) {
      const childBlock = blocked || (!pointerRecursesInto(control) ? 'parent' : !inside && clipsPlayChildren(control) ? 'clipped' : '')
      const children = hoverOrder?.get(control) ?? control.children
      for (let i = 0; i < children.length; i += 1) {
        // A sibling from the previous order may have been moved or destroyed.
        if (hoverOrder && children[i].parent !== control) continue
        const child = rec(children[i], box, space, childBlock)
        if (child) return child
      }
    }
    if (!inside) return null
    if (trace) {
      if (!onBar) collect()
      return null
    }
    return acceptsPlayPointer(control) ? control : null
  }
  // Later roots paint over earlier ones; hit testing must match that cover order.
  for (let i = session.runtime.roots.length - 1; i >= 0; i -= 1) {
    const hit = rec(session.runtime.roots[i], rootBox, null, outside ? 'clipped' : '')
    if (hit) return hit
  }
  return null
}

function pointerData(session, x, y, { dragging = false, press = null, previous = null } = {}) {
  const pressPos = press || { x, y }
  const prevPos = previous || { x, y }
  return session.runtime.makeCursorEventData({
    x,
    y,
    pressX: pressPos.x,
    pressY: pressPos.y,
    deltaX: x - prevPos.x,
    deltaY: y - prevPos.y,
    dragging,
  })
}

function setPressed(session, control, pressed) {
  if (control.kind === 'grid' || control.kind === 'textwindow') return
  control.pressed = pressed
  if (typeof control.markPlayDirty === 'function') control.markPlayDirty()
  refreshButtonState(session, control)
}

function scrollEnabled(control) {
  if (!control?.alive || !control.activeInHierarchy || control.interactable === false || control.raycastTarget === false) return false
  for (let node = control; node; node = node.parent) if (node.visible === false) return false
  return true
}

function scrollUsable(control) {
  return control?._scroll?.max > 0 && scrollEnabled(control)
}

function scrollTarget(hit) {
  for (let node = hit; node; node = node.parent) if (scrollUsable(node)) return node
  return null
}

function scrollPoint(session, control, x, y) {
  const boxes = runtimeLayout(session)
  const box = boxes.get(control.Id)
  const matrix = runtimeTransforms(session, boxes).get(control.Id)
  const inverse = matrix && invertMatrix(matrix)
  if (!box || !inverse) return null
  const point = applyMatrix(inverse, x, y)
  return { x: point.x - box.centerX, y: box.centerY - point.y, width: box.width, height: box.height }
}

function validScrollCapture({ control, bindings }) {
  if (!scrollEnabled(control) || !sameGridBindings(control, bindings)) return false
  // While locked there may be no hit test, and a Lua callback may resize a
  // viewport after layout. Cancellation must not depend on taking a snapshot.
  const { width, height, max } = viewportMetrics(control)
  return width > 0 && height > 0 && max > 0
}

function cancelLostScroll(session, x, y, previous) {
  if (session.pointerScroll && !validScrollCapture(session.pointerScroll)) {
    finishCapture(session, null, x, y, previous, true)
  }
}

// Only this PC preset has a measured sampling grid (2560 x 1440 at 1600 x
// 900 UI). Do not snap browser input or assume that grid for other devices.
function pointerUnit(rt) {
  return measuredPc(rt) ? 900 / 1440 : 1
}

function capturedControl(session) {
  const original = session.pointerDownControl
  const control = session.runtime.resolveCursorTarget(original)
  const press = session.pointerDownPosition
  if (!control || !press || !sameGridBindings(control, press.bindings, original)) return null
  return control
}

function updateHover(session, hit, x, y, previous) {
  const old = session.runtime.resolveCursorTarget(session.pointerHoverControl)
  const next = session.runtime.resolveCursorTarget(hit)
  if (old !== next) {
    // TIDE73 V–VIII, X: GetPressUIPos starts at (0,0) on PC. Only a
    // physical press (including empty space) replaces the hover history.
    const press = session.pointerPress ?? (measuredPc(session.runtime) ? { x:0, y:0 } : null)
    const data = pointerData(session, x, y, { previous, press, dragging:session.pointerDragging })
    old?.emitCursor('CursorExit', data)
    next?.emitCursor('CursorEnter', data)
  }
  session.pointerHoverControl = next
  const previousButton = session.hoveredControl
  session.hoveredControl = next?.kind === 'button' ? next : null
  if (previousButton !== session.hoveredControl) {
    if (previousButton?.alive) refreshButtonState(session, previousButton)
    if (session.hoveredControl) refreshButtonState(session, session.hoveredControl)
  }
  // A stationary hover pass or an Enter/Exit callback can invalidate the
  // viewport. Cancel once, before a later reappearance can revive the press.
  cancelLostScroll(session, x, y, previous)
}

function dragCaptured(session, x, y, previous) {
  if (!previous || (x === previous.x && y === previous.y)) return
  const press = session.pointerDownPosition
  const down = capturedControl(session)
  // Scrolling can recycle the pressed row on the very first move. The drag
  // still belongs to its viewport, even though no row can receive callbacks.
  if (!press || (!down && !session.pointerScroll)) return
  if (!session.pointerDragging && Math.hypot(x - press.x, y - press.y) >= 5 * pointerUnit(session.runtime)) {
    if (!session.pointerScroll) down.emitCursor('CursorBeginDrag', pointerData(session, x, y, { press, previous }))
    session.pointerDragging = true
  }
  if (session.pointerDragging && !session.pointerScroll) {
    capturedControl(session)?.emitCursor('CursorDrag', pointerData(session, x, y, { press, previous, dragging:true }))
  }
}

function finishCapture(session, hit, x, y, previous, cancelled = false) {
  const down = capturedControl(session)
  const { pointerScroll:scroll, pointerDragging:dragging, pointerDownPosition:press } = session
  // Sample the release target once, before Up can change visibility, raycast
  // or layout. Check slot, grid binding and activation afresh for each event.
  const click = !cancelled && down === hit && (!scroll || (!scroll.bar && !dragging && validScrollCapture(scroll)))
  if (down) {
    const data = pointerData(session, x, y, { dragging, press, previous })
    down.emitCursor('CursorUp', data)
    if (click) capturedControl(session)?.emitCursor('CursorClick', data)
    if (dragging && !scroll) capturedControl(session)?.emitCursor('CursorEndDrag', data)
  }
  if (session.pointerDownControl?.alive) setPressed(session, session.pointerDownControl, false)
  session.pointerDownControl = null
  session.pointerScroll = null
  session.pointerDownPosition = null
  session.pointerDragging = false
}

function centerCursor(session) {
  const rt = session.runtime
  rt.cursor.x = session.pointerCenter?.x ?? rt.canvasWidth / 2
  rt.cursor.y = session.pointerCenter?.y ?? rt.canvasHeight / 2
}

function lockPointer(session, edge) {
  const rt = session.runtime, unit = pointerUnit(rt)
  // Locked physical mouse positions stay near the center. Captured event
  // data instead uses a point one reference pixel outside the canvas.
  centerCursor(session)
  rt.cursorRecenterPending = false
  const outside = { x:-unit, y:-unit }
  if (edge === 'down') session.pointerPress = outside
  if (edge === 'up' || edge === 'cancel') finishCapture(session, null, -unit, -unit, outside, true)
  updateHover(session, null, -unit, -unit, outside)
  session.pointerLastPosition = outside
  session.pointerLocked = true
}

function refreshStationaryPointer(session, lastId, hoverOrder) {
  const previous = session.pointerLastPosition
  const rt = session.runtime
  if (!previous) {
    if (rt.cursorEventsEnabled()) session.pointerCenter = null
    rt.cursorRecenterPending = false
    return
  }
  if (!rt.cursorEventsEnabled()) {
    if (!session.pointerLocked) lockPointer(session)
    else cancelLostScroll(session, previous.x, previous.y, previous)
    return
  }
  // A transient lock has no intermediate Exit. Sample its displacement on
  // the next update, unless a newer real pointer sample superseded it.
  const recenter = rt.cursorRecenterPending && lastId === undefined
  if (recenter) {
    rt.cursorRecenterPending = false
    centerCursor(session)
  }
  if (recenter || session.pointerLocked) session.pointerCenter = null
  const { x, y } = rt.cursor
  const hit = normalizeButtonHit(hitPlayControl(session, x, y, null, lastId, hoverOrder))
  updateHover(session, hit, x, y, previous)
  if (session.pointerLocked || recenter) dragCaptured(session, x, y, previous)
  session.pointerLocked = false
  session.pointerLastPosition = { x, y }
}

export function injectPlayPointer(session, type, x, y, options = {}) {
  const result = dispatchPlayPointer(session, type, x, y, options)
  session.server?.flush()
  return result
}

function dispatchPlayPointer(session, type, x, y, options) {
  const px = pointerNumber(x, 'pointer.x')
  const py = pointerNumber(y, 'pointer.y')
  validatePointerType(type, options.primaryAction)
  const deltaX = type === 'wheel' ? pointerNumber(options.deltaX ?? 0, 'pointer.deltaX') : 0
  const deltaY = type === 'wheel' ? pointerNumber(options.deltaY ?? 0, 'pointer.deltaY') : 0
  const primaryAction = options.primaryAction === true
  if (!options.silent) remember(session, { kind: 'pointer', payload: { type, x: px, y: py,
    ...(primaryAction ? { primaryAction } : {}), ...(type === 'wheel' ? { deltaX, deltaY } : {}) } })
  if (type === 'click') {
    dispatchPlayPointer(session, 'down', px, py, { silent: true, primaryAction })
    return dispatchPlayPointer(session, 'up', px, py, { silent: true, primaryAction })
  }
  if (type === 'recenter') {
    // An optional OS warp sample from a recording, not another Move. It is
    // valid only for the current lock or a pending same-callback relock.
    const rt = session.runtime, locked = !rt.cursorEventsEnabled()
    if (locked || rt.cursorRecenterPending) {
      session.pointerCenter = { x:px, y:py }
      if (locked) centerCursor(session)
    }
    return null
  }
  if (primaryAction) {
    // Sample GetCursorUIPos before the mouse action. Do not raycast, change
    // pointerLastPosition or settle hover until the associated pointer edge.
    const rt = session.runtime, enabled = rt.cursorEventsEnabled()
    if (enabled) { rt.cursor.x = px; rt.cursor.y = py }
    else centerCursor(session)
    rt.injectKey(mouseKeyEventName(0, type === 'down' ? 'Down' : 'Up'))
  }
  if (!session.runtime.cursorEventsEnabled()) {
    lockPointer(session, type)
    return null
  }
  session.pointerLocked = false
  session.pointerCenter = null
  session.runtime.cursorRecenterPending = false
  session.runtime.cursor.x = px
  session.runtime.cursor.y = py
  const previousPos = session.pointerLastPosition || { x:px, y:py }
  if (type === 'cancel') {
    finishCapture(session, null, px, py, previousPos, true)
    updateHover(session, null, px, py, previousPos)
    session.pointerLastPosition = session.pointerPress = null
    return null
  }
  cancelLostScroll(session, px, py, previousPos)
  if (type === 'wheel') {
    const hit = hitPlayControl(session, px, py)
    const control = scrollTarget(hit)
    if (control) {
      const delta = control._scroll.horizontal ? (deltaX || deltaY) : deltaY
      setScrollOffset(control, control._scroll.offset + delta)
      cancelLostScroll(session, px, py, previousPos)
    }
    return hit
  }
  const hit = normalizeButtonHit(hitPlayControl(session, px, py))
  session.pointerLastPosition = { x:px, y:py }
  if (type === 'move') {
    updateHover(session, hit, px, py, previousPos)
    const scrolling = session.pointerScroll
    if (scrolling) {
      const point = scrollPoint(session, scrolling.control, px, py)
      if (point) {
        const current = scrolling.control._scroll
        const distance = current.horizontal ? point.x - scrolling.start.x : point.y - scrolling.start.y
        const travel = scrollBarGeometry(current, point.width, point.height)?.travel || 0
        const amount = scrolling.bar ? (travel ? distance * current.max / travel : 0) : -distance
        setScrollOffset(scrolling.control, scrolling.offset + amount)
        // Changing offsets may synchronously bind rows and run arbitrary Lua.
        cancelLostScroll(session, px, py, previousPos)
      }
    }
    dragCaptured(session, px, py, previousPos)
    return hit
  }
  if (type === 'down') {
    // The raw injection API can replace a Down without an intervening Up.
    // There is still only one pressed control per player.
    const prior = session.pointerDownControl
    if (prior?.alive && prior !== hit) setPressed(session, prior, false)
    session.pointerDownControl = hit
    session.pointerDownPosition = { x: px, y: py, bindings: gridBindings(hit) }
    session.pointerPress = { x:px, y:py }
    session.pointerDragging = false
    session.pointerScroll = null
    const control = scrollTarget(hit)
    if (control) {
      const point = scrollPoint(session, control, px, py)
      const geometry = point && scrollBarGeometry(control._scroll, point.width, point.height)
      const contains = (r) => point.x >= r.x && point.x <= r.x + r.width && point.y >= r.y && point.y <= r.y + r.height
      const bar = geometry && contains(geometry.track)
      if (bar && !contains(geometry.thumb)) {
        const position = control._scroll.horizontal ? point.x - geometry.track.x - geometry.thumb.width / 2 : point.y - geometry.track.y - geometry.thumb.height / 2
        setScrollOffset(control, geometry.travel ? position / geometry.travel * control._scroll.max : 0)
        prepareScroll(session)
      }
      // The viewport may recycle its own children during this drag. Only the
      // bindings enclosing the viewport determine ownership of the scroll.
      if (point) session.pointerScroll = { control, bindings: gridBindings(control), start: point, offset: control._scroll.offset, bar: !!bar }
    }
    if (hit) {
      setPressed(session, hit, true)
      hit.emitCursor('CursorDown', pointerData(session, px, py))
    }
    updateHover(session, session.runtime.cursorEventsEnabled() ? hit : null, px, py, session.pointerPress)
    return hit
  }
  finishCapture(session, hit, px, py, previousPos)
  updateHover(session, session.runtime.cursorEventsEnabled() ? hit : null, px, py, previousPos)
  return hit
}

export function setPlayVar(session, entityType, name, value) {
  if (!session?.server) throw new Error('play session has no server')
  const decoded = luaValueFromJson(value)
  const result = session.server.setVar(entityType, name, decoded, { playerIndex: session.viewPlayerIndex })
  session.server.flush()
  remember(session, { kind: 'serverSet', payload: { entityType, name, value: decoded, playerIndex: session.viewPlayerIndex } })
  return result
}

export function getPlayVar(session, entityType, name) {
  if (!session?.server) throw new Error('play session has no server')
  return luaValueToJson(session.server.getVar(entityType, name, { playerIndex: session.viewPlayerIndex }))
}

export function sendPlaySignal(session, name, params = [], target = 'PlayerSelf') {
  if (!session?.server) throw new Error('play session has no server')
  const decoded = luaValueFromJson(params)
  remember(session, { kind: 'serverSend', payload: { name, params: decoded, target, playerIndex: session.viewPlayerIndex } })
  const entry = session.server.sendToClient(name, decoded, { target, playerIndex: session.viewPlayerIndex })
  session.server.flush()
  return entry
}

export function playAdapter(session) {
  return {
    probe: (x, y) => inspectPoint(session, x, y),
    snapshot: (options) => playSnapshot(session, options),
    step: (dt) => stepPlay(session, dt),
    pointer: (type, x, y, options) => injectPlayPointer(session, type, x, y, options),
    key: (typeName) => injectPlayKey(session, typeName),
    click: (name) => injectPlayClick(session, name),
    view: (playerIndex) => setPlayView(session, playerIndex),
    pause: () => {
      remember(session, { kind: 'pause', payload: {} })
      session.debugPaused = true
    },
    resume: () => {
      remember(session, { kind: 'resume', payload: {} })
      session.debugPaused = false
    },
    serverSet: (entityType, name, value) => setPlayVar(session, entityType, name, value),
    serverSend: (signalName, params, target) => sendPlaySignal(session, signalName, params, target),
  }
}

export function stopPlay(session) {
  if (session?.server) session.server.destroy()
  const runtimes = session?.runtimes || (session?.runtime ? [session.runtime] : [])
  for (const rt of runtimes) rt.destroy()
}
