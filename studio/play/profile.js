import { profileKindFields } from 'qxqy-lua-runtime'
import { imageAssetKey, imageSourceName } from '../assets/catalog.js'
import { CORE_KINDS, IMAGE_PRIMITIVES } from '../constants.js'
import { applyMatrix, canvasBox, composeRectSpace, hasPlaneArea, projectRectSpace } from '../ui/layout.js'
import { rectClipPolygon, intersectClipPolygons } from './scroll-geometry.js'

const HISTORY = 300, DETAILS = 60, GROUPS = 40, IDS = 16
const categories = {
  position: /position/i, rotation: /rotation/i, size: /sizeDelta/i, scale: /scale/i,
  color: /color/i, visibility: /active|visible/i, image: /^SetImage$/,
  hierarchy: /parent|sibling/i, text: /text|font/i, fill: /fill/i, anchors: /anchor|pivot/i,
}
// The Lua bridge admits only a finite set of control field and method names.
const categoriesByKey = new Map()
function category(key) {
  if (!categoriesByKey.has(key)) categoriesByKey.set(key, Object.keys(categories).find(k => categories[k].test(key)) || 'other')
  return categoriesByKey.get(key)
}
const short = value => String(value ?? '').slice(0, 96)
function localState(c, source) {
  const values = [c.name, c.active, c.visible, c.anchoredPositionX, c.anchoredPositionY, c.sizeDeltaX, c.sizeDeltaY,
    c.anchorMinX, c.anchorMinY, c.anchorMaxX, c.anchorMaxY, c.pivotX, c.pivotY, c.localScaleX, c.localScaleY,
    c.localScaleZ, c.localRotationX, c.localRotationY, c.localRotationZ, c.canControllerFocus, c.imageId,
    c.imageType, c.pressed, c.itemCount, c.parent?.Id, source]
  for (const key of profileKindFields(c.kind)) values.push(c[key])
  return values
}

function intersects(box, space, screen) {
  const m = projectRectSpace(space)
  const { x, y } = applyMatrix(m, box.centerX, box.centerY)
  const dx = (Math.abs(m.a) * box.width + Math.abs(m.c) * box.height) / 2
  const dy = (Math.abs(m.b) * box.width + Math.abs(m.d) * box.height) / 2
  if (x + dx <= 0 || y + dy <= 0 || x - dx >= screen[2].x || y - dy >= screen[2].y) return false
  if (box.width > 0 && box.height > 0 && x >= dx && y >= dy && x + dx <= screen[2].x && y + dy <= screen[2].y &&
      hasPlaneArea(m)) return 2 * Math.abs(m.a * m.d - m.b * m.c) * box.width * box.height >= 1e-8
  m.tx = x; m.ty = y
  const poly = intersectClipPolygons([rectClipPolygon(box.width, box.height, m), screen])
  let area = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    area += a.x * b.y - a.y * b.x
  }
  return Math.abs(area) >= 1e-8
}

function add(map, key, id, writes, changed, dirty, inside) {
  let row = map.get(key)
  if (!row) {
    row = { key, count: 0, writes: 0, changed: 0, dirty: 0, inside: 0, ids: [], hot: [] }
    map.set(key, row)
  }
  row.count++
  row.writes += writes
  row.changed += +changed
  row.dirty += +dirty
  row.inside += +inside
  if (row.ids.length < IDS) row.ids.push(id)
  if ((writes || changed) && row.hot.length < IDS) row.hot.push({ id, writes, changed })
}

function rank(map) {
  const rows = Array.from(map.values())
  if (rows.length <= GROUPS) return { total: rows.length, rows: rows.sort((a, b) => b.count - a.count) }
  const keep = new Set()
  const fields = ['count', 'writes', 'changed', 'dirty', 'inside']
  if (rows[0].images !== undefined) fields.push('images', 'dirtyImages')
  for (const field of fields) {
    const scores = rows.filter(row => row[field] > 0).sort((a, b) => b[field] - a[field])
    for (const row of scores.slice(0, GROUPS)) keep.add(row)
  }
  return { total: rows.length, rows: [...keep] }
}

function stats(samples) {
  const result = {}
  for (const key of new Set(samples.flatMap(Object.keys))) {
    if (key === 'frame' || key === 'time') continue
    const rows = samples.filter(s => Number.isFinite(s[key])).sort((a, b) => a[key] - b[key])
    if (!rows.length) continue
    const peak = rows.find(s => s[key] === rows.at(-1)[key])
    result[key] = { n: rows.length, mean: rows.reduce((sum, s) => sum + s[key], 0) / rows.length,
      peak: peak[key], frame: peak.frame, time: peak.time, p95: rows[Math.ceil(rows.length * .95) - 1][key] }
  }
  return result
}

// One collector per runtime. No scene reads: polling must never consume dirty
// flags or invalidate another observer's revision. Details hold only values.
export class PlayProfile {
  constructor(rt, owner, rect) {
    this.rt = rt
    this.owner = owner
    this.rect = rect
    this.previous = new WeakMap()
    this.canvas = canvasBox({ width: rt.canvasWidth, height: rt.canvasHeight })
    this.samples = []
    this.details = new Map()
    this.reset()
    this.sample()
  }

  reset() {
    this.writes = new Map()
    this.scripts = new Map()
    this.counts = Object.fromEntries([...Object.keys(categories), 'other'].map(key => [key, 0]))
    this.gridReuses = this.createdCount = this.destroyedCount = this.luaMs = 0
  }

  created() { this.createdCount++ }
  destroyed() { this.destroyedCount++ }

  invalidate(control) {
    const row = this.previous.get(control)
    if (row) row.invalid = true
  }

  write(control, key, script) {
    this.counts[category(key)]++
    this.writes.set(control.Id, (this.writes.get(control.Id) || 0) + 1)
    const path = script?.path ? `${short(script.path)} #${script.scriptMappingId}` : '?'
    let targets = this.scripts.get(path)
    if (!targets) this.scripts.set(path, targets = new Map())
    targets.set(control.Id, (targets.get(control.Id) || 0) + 1)
  }

  sample(updateMs) {
    const start = performance.now()
    const { canvasWidth: w, canvasHeight: h, clock } = this.rt
    const screen = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
    const s = { frame: clock.frame, time: clock.time, total: this.rt.controlsById.size,
      dynamic: 0, dynamicImages: 0, dynamicBasic: 0, images: 0, basic: 0, static: 0, prefab: 0, unknown: 0,
      visible: 0, hidden: 0, visibleImages: 0, inside: 0, insideBasic: 0,
      dirty: 0, dirtyImages: 0, changed: 0, reappeared: 0 }
    const groups = { parent: new Map(), subtree: new Map(), type: new Map(), resource: new Map(), script: new Map() }
    if (updateMs != null) Object.assign(s, { updateMs, luaMs: this.luaMs,
      created: this.createdCount, destroyed: this.destroyedCount, gridReuses: this.gridReuses, written: this.writes.size,
      writes: Object.values(this.counts).reduce((a, b) => a + b, 0), ...this.counts })
    for (const [path, targets] of this.scripts) {
      for (const [id, count] of targets) add(groups.script, path, id, count, false, false, false)
    }
    const layoutStart = performance.now()
    const layout = [], branches = []
    // Retain the last local state per live instance, independently of scene
    // consumption. New parent box identity propagates moves, tilt and hiding
    // through the whole subtree. Sibling shifts can occur without a setter on
    // the shifted node, so always compare the actual Lua index during the walk.
    const walk = (c, parentBox, parentSpace, parent, index) => {
      let row = this.previous.get(c)
      if (!row) {
        row = { c, invalid: true, index, visible: false, inside: false }
        this.previous.set(c, row)
      }
      row.changed = row.index !== index
      row.index = index
      row.parent = parent
      if (row.invalid) {
        const source = c.kind === 'image' ? imageSourceName(c.imageSource) : ''
        const state = localState(c, source)
        if (row.state && state.some((v, i) => v !== row.state[i])) row.changed = true
        row.state = state
        row.key = `#${c.Id} ${short(c.name)}`
        if (c.kind === 'image') {
          row.source = source
          row.basic = source === 'StaticReference' && Object.hasOwn(IMAGE_PRIMITIVES, c.imageId)
          row.resourceKey = short(imageAssetKey(c.imageId, source))
        }
      }
      if (row.invalid || row.parentBox !== parentBox || row.cell !== c._gridCell) {
        const box = this.rect(parentBox, c)
        if (row.box && !row.visible && box.visibleInHierarchy) s.reappeared++
        row.visible = box.visibleInHierarchy
        row.parentBox = parentBox
        row.cell = c._gridCell
        row.box = box
        row.space = row.visible ? composeRectSpace(parentSpace, box, c) : null
        row.inside = c.kind === 'image' && row.visible && !(c.enableMask && c.hideImage) &&
          !!(c.imageColor >>> 24) && intersects(box, row.space, screen)
        row.invalid = false
      }
      row.branch = null
      if (c.children.length) {
        row.branch = { key: row.key, count: 0, images: 0, writes: 0, changed: 0, dirty: 0, dirtyImages: 0, inside: 0, ids: [c.Id], hot: [] }
        groups.subtree.set(row.key, row.branch)
        if (parent) branches.push(row)
      }
      layout.push(row)
      for (let i = 0; i < c.children.length; i++) walk(c.children[i], row.box, row.space, row.branch, c.children.length - 1 - i)
    }
    for (const root of this.rt.roots) walk(root, this.canvas, null, null, -1)
    s.layoutMs = performance.now() - layoutStart
    for (const { c, changed, visible, inside, basic, source, parent, branch, resourceKey } of layout) {
      const id = c.Id, dirty = !!c._playDirty
      const writes = this.writes.get(id) || 0
      if (changed) s.changed++
      if (dirty) s.dirty++
      if (c._runtimeCreated) s.dynamic++
      s[visible ? 'visible' : 'hidden']++
      if (c.kind === 'image') {
        s.images++
        if (c._runtimeCreated) s.dynamicImages++
        if (basic && c._runtimeCreated) s.dynamicBasic++
        s[basic ? 'basic' : source === 'StaticReference' ? 'static' : source === 'Prefab' ? 'prefab' : 'unknown']++
        if (dirty) s.dirtyImages++
        if (visible) s.visibleImages++
        if (inside) { s.inside++; if (basic) s.insideBasic++ }
        add(groups.resource, resourceKey, id, writes, changed, dirty, inside)
      }
      add(groups.parent, parent?.key ?? '/', id, writes, changed, dirty, inside)
      add(groups.type, c.kind, id, writes, changed, dirty, inside)
      const subtree = branch ?? parent
      if (subtree) {
        subtree.count++
        subtree.images += +(c.kind === 'image')
        subtree.dirtyImages += +(dirty && c.kind === 'image')
        subtree.writes += writes
        subtree.changed += +changed
        subtree.dirty += +dirty
        subtree.inside += +inside
      }
    }
    // Fold each branch into its parent once, regardless of nesting depth. Do
    // not retain runtime or ancestor links in the historical ranking objects.
    for (let i = branches.length - 1; i >= 0; i--) {
      const { parent, branch } = branches[i]
      for (const key of ['count', 'images', 'dirtyImages', 'writes', 'changed', 'dirty', 'inside']) parent[key] += branch[key]
    }
    s.resources = groups.resource.size
    for (const kind of CORE_KINDS) s[`type:${kind}`] = groups.type.get(kind)?.count || 0
    for (const row of groups.script.values()) {
      delete row.changed; delete row.dirty; delete row.inside
      for (const target of row.hot) delete target.changed
    }
    s.sharedImages = s.images - s.resources
    this.details.set(s.frame, Object.fromEntries(Object.entries(groups).map(([key, map]) => [key, rank(map)])))
    if (this.details.size > DETAILS) this.details.delete(this.details.keys().next().value)
    this.samples.push(s)
    if (this.samples.length > HISTORY) this.samples.shift()
    this.reset()
    s.sampleMs = performance.now() - start
  }

  report({ frame, group = 'parent', history = 0, budgetMs = 1000 / 60, summary = true }) {
    const sample = frame == null ? this.samples.at(-1) : this.samples.find(s => s.frame === frame)
    const detail = this.details.get(sample?.frame)
    return { enabled: true, latest: this.samples.at(-1).frame, sample: sample ? { ...sample } : null,
      ...(summary ? { stats: stats(this.samples), budgetMs, slow: this.samples.filter(s => s.updateMs > budgetMs).length,
        trend: this.samples.map(s => [s.frame, s.updateMs ?? null, s.inside, s.writes ?? null, s.dirtyImages, s.changed, s.sampleMs]) } : {}),
      ...(history ? { history: this.samples.slice(-history).map(s => ({ ...s })) } : {}),
      ...(group === 'all' ? { groups: structuredClone(detail || null) } : { group, ranking: structuredClone(detail?.[group] || null) }) }
  }
}
