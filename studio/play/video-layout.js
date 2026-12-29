import { inheritVisibility } from './observation.js'
import { VIDEO_LAYOUT_VERSION } from '../constants.js'

// Only the recorder needs the string index. A published track is plain JSON,
// with independent samples for the tree, the painted scene and their motion.
const indexes = new WeakMap()
export const TRACK_BUDGET = 24 * 1024 * 1024

export function releaseLayoutIndex(track) {
  indexes.delete(track)
}

// Preserve traversal order, including siblings that change places. Most runs
// of adjacent controls have consecutive record IDs: 7,8,9,10 becomes 7,-4.
function packOrder(ids) {
  const packed = []
  for (let i = 0; i < ids.length;) {
    let end = i + 1
    while (end < ids.length && ids[end] === ids[end - 1] + 1) end++
    if (end - i > 2) packed.push(ids[i], i - end)
    else for (let k = i; k < end; k++) packed.push(ids[k])
    i = end
  }
  return packed
}

function unpackOrder(packed, limit) {
  if (!Array.isArray(packed)) throw new Error('Invalid video layout order')
  const ids = []
  for (const n of packed) {
    const start = ids.at(-1)
    if (!Number.isSafeInteger(n) || n >= limit || ids.length >= limit ||
        (n < 0 && (start == null || n > -3 || start - n > limit || ids.length - n - 1 > limit))) {
      throw new Error('Invalid video layout order')
    }
    if (n >= 0) ids.push(n)
    else for (let i = 1; i < -n; i++) ids.push(start + i)
  }
  return ids
}

function parseLayoutRecord(text) {
  try {
    const value = typeof text === 'string' && JSON.parse(text)
    if (value && typeof value === 'object') return value
  } catch { /* report which part of the recording could not be read */ }
  throw new Error('Invalid video layout record')
}

function validateLegacyLayout(layout, data, isNode) {
  const [roots, painted] = layout
  if (layout.length !== 2 || !Array.isArray(roots) || !Array.isArray(painted)) {
    throw new Error('Invalid legacy video layout')
  }
  const controls = new Map(), queue = roots.map(pair => [pair, null])
  for (const [pair, parentId] of queue) {
    if (!Array.isArray(pair) || pair.length !== 2 || !isNode(pair[0]) || !Array.isArray(pair[1]) ||
        data[pair[0]].stateId !== undefined || controls.has(data[pair[0]].id)) {
      throw new Error('Invalid legacy video layout tree')
    }
    const { id } = data[pair[0]]
    controls.set(id, { parentId })
    for (const child of pair[1]) queue.push([child, id])
  }
  validateScene(painted, controls, data, isNode)
}

// Paint order may differ from traversal order. Resolve parents against the
// complete captured tree so a reparented layer can still be annotated safely.
function validateScene(keys, controls, data, isNode, motion, sample) {
  const seen = new Set()
  for (const key of keys) {
    const row = data[key], node = controls.get(row?.id)
    if (!isNode(key) || !node || seen.has(row.id) || row.stateId !== undefined ||
        (row.parent ?? null) !== (node.parentId ?? null) ||
        (row.shared && !node.local && !(Number.isFinite(node.anchoredPositionX) && Number.isFinite(node.anchoredPositionY)))) {
      throw new Error('Invalid video layout scene')
    }
    if (motion?.[key]?.[0] > sample) throw new Error('Missing initial video motion sample')
    seen.add(row.id)
  }
}

// Verify a published timeline once, before making it the active review. A
// different cursor need not cause another check of the same tree/scene pair.
export function validateVideoLayouts(track) {
  const version = track.layoutVersion ?? 1
  if (version !== 1 && version !== VIDEO_LAYOUT_VERSION) throw new Error('Unsupported video layout version')
  const { frames, layouts, records, motion } = track
  const validId = id => Number.isSafeInteger(id) && id >= 0 && id < records.length
  const data = records.map(parseLayoutRecord)
  const objectAt = id => validId(id) && !Array.isArray(data[id])
  const isNode = id => objectAt(id) && Number.isSafeInteger(data[id].id) && data[id].id > 0
  const firstUse = new Map()
  const pairs = new Map()
  let at = 0
  for (const row of frames) {
    if (!Number.isFinite(row?.at) || row.at < at || row.at > track.duration + .001 ||
        !Number.isSafeInteger(row.layout) || row.layout < -1 || row.layout >= layouts.length) {
      throw new Error('Invalid video layout frame')
    }
    at = row.at
    if (version !== 1 && (!Number.isSafeInteger(row.sample) || row.sample < 0)) throw new Error('Invalid video motion sample')
    if (row.layout < 0) continue
    const sample = version === 1 ? 0 : row.sample
    if ((firstUse.get(row.layout) ?? Infinity) > sample) firstUse.set(row.layout, sample)
  }
  for (const [index, sample] of firstUse) {
    const layout = parseLayoutRecord(layouts[index])
    if (!Array.isArray(layout)) throw new Error('Invalid video layout references')
    if (version === 1) { validateLegacyLayout(layout, data, isNode); continue }
    const [tree, scene, cursor] = layout
    if (layout.length !== 3 || !validId(tree) || !validId(scene) ||
        (cursor !== null && (!objectAt(cursor) || typeof data[cursor].enabled !== 'boolean'))) {
      throw new Error('Invalid video layout references')
    }
    if (!pairs.has(tree)) pairs.set(tree, new Map())
    const scenes = pairs.get(tree)
    scenes.set(scene, Math.min(scenes.get(scene) ?? Infinity, sample))
  }
  if (version === 1) return
  if (!motion || typeof motion !== 'object' || Array.isArray(motion)) throw new Error('Invalid video motion data')
  let streams = 0
  for (let id = 0; id < records.length; id++) {
    const record = data[id]
    if (record.stateId !== undefined && (!objectAt(record.stateId) || data[record.stateId].id !== undefined ||
        data[record.stateId].enabled !== undefined)) {
      throw new Error('Invalid video layout record')
    }
    if (record.local === undefined && record.shared === undefined) continue
    if (record.local !== undefined && (!Array.isArray(record.local) || record.local.length !== 4 ||
        !record.local.every(Number.isFinite) || record.shared !== undefined)) throw new Error('Invalid video layout box')
    if (record.shared !== undefined && typeof record.shared !== 'boolean') throw new Error('Invalid video layout matrix')
    const stride = record.local !== undefined ? 3 : record.shared ? 5 : 7
    const stream = motion[id]
    if (!Array.isArray(stream) || !stream.length || stream.length % stride || !stream.every(Number.isFinite)) {
      throw new Error('Invalid video motion data')
    }
    for (let i = 0; i < stream.length; i += stride) {
      if (!Number.isSafeInteger(stream[i]) || stream[i] < 0 || (i && stream[i] <= stream[i - stride])) {
        throw new Error('Invalid video motion order')
      }
    }
    streams++
  }
  if (streams !== Object.keys(motion).length) throw new Error('Unknown video motion record')
  // Validate the exact joins used by loadLayout, without retaining expanded
  // orders for a whole route. A scene can borrow only an available anchor.
  for (const [tree, scenes] of pairs) {
    const controls = new Map(), first = Math.min(...scenes.values())
    for (const key of unpackOrder(data[tree], data.length)) {
      const node = data[key]
      if (!isNode(key) || node.stateId === undefined || controls.has(node.id) ||
          (node.parentId != null && !controls.has(node.parentId))) throw new Error('Invalid video layout hierarchy')
      if (motion[key]?.[0] > first) throw new Error('Missing initial video motion sample')
      controls.set(node.id, node)
    }
    for (const [scene, sample] of scenes) {
      validateScene(unpackOrder(data[scene], data.length), controls, data, isNode, motion, sample)
    }
  }
}

// A scrolling scene can move thousands of descendants in one update. Store
// boxes relative to the parent and anchor only when this is exactly reversible.
function relativeBox(box, parent, x, y) {
  if (!box || !Number.isFinite(x) || !Number.isFinite(y)) return null
  const left = (parent?.left ?? 0) + x, bottom = (parent?.bottom ?? 0) + y
  const dx = box.left - left, dy = box.bottom - bottom
  if (left + dx !== box.left || bottom + dy !== box.bottom) return null
  return [dx, dy, box.width, box.height]
}

export function storeLayout(track, { tree, scene, cursor }, previous) {
  const nodes = scene?.nodes
  // An observed empty tree is meaningful. A missing snapshot or a budget cut
  // cannot establish that all controls were removed.
  if (track.size >= TRACK_BUDGET || !Array.isArray(nodes) || !Array.isArray(tree)) return -1
  let index = indexes.get(track)
  if (!index) indexes.set(track, index = new Map())
  const recordsBefore = track.records.length
  const pending = []
  function intern(value) {
    if (track.size >= TRACK_BUDGET) return -1
    const text = JSON.stringify(value)
    const hit = index.get(text)
    if (hit !== undefined) return hit
    track.size += text.length * 2
    const id = track.records.push(text) - 1
    index.set(text, id)
    return id
  }
  // Each record has a fixed stride. Retain the original JS numbers only when
  // they change. Stage writes until both orders and all fields fit the budget.
  function pose(id, values) {
    if (track.size >= TRACK_BUDGET) return
    const stream = track.motion[id]
    if (stream && values.every((v, i) => v === stream[stream.length - values.length + i])) return
    track.size += (stream ? 0 : 64) + (values.length + 1) * 8
    pending.push([id, values])
  }
  const controls = [], anchors = new Map()
  function visit(items, parent) {
    for (const c of items) {
      if (track.size >= TRACK_BUDGET) return
      const { id, name, kind, authoringId, prefabId, instantiated, active, visible, box,
        anchoredPositionX, anchoredPositionY, sizeDeltaX, sizeDeltaY, text, imageId, imageSource, imageType,
        primitive, imageTypeAccess, luaImageType, imageIssue, pressed, interactable, raycastTarget, acceptsPointer,
        showCursor, disableCursorEventPassthrough } = c
      const stateId = intern({ pressed, interactable, raycastTarget, acceptsPointer, showCursor, disableCursorEventPassthrough,
        imageSource, imageType, ...(kind === 'image' ? { primitive, imageTypeAccess, luaImageType, imageIssue } : {}) })
      const local = relativeBox(box, parent?.box, anchoredPositionX, anchoredPositionY)
      const key = intern({ id, name, kind, authoringId, prefabId, instantiated, active, visible, parentId: parent?.id,
        ...(local ? { local } : { box, anchoredPositionX, anchoredPositionY }),
        sizeDeltaX, sizeDeltaY, text: text?.slice(0, 512), imageId, stateId })
      if (local) pose(key, [anchoredPositionX, anchoredPositionY])
      anchors.set(id, c)
      controls.push(key)
      if (c.children?.length) visit(c.children, c)
    }
  }
  visit(tree)
  const painted = []
  for (const { id, parent, z, name, kind, matrix, sourceWidth, sourceHeight } of nodes) {
    if (track.size >= TRACK_BUDGET) break
    const node = { id, parent, z, name, kind, sourceWidth, sourceHeight }
    const { a, b, c, d, tx, ty } = matrix ?? {}
    if ([a, b, c, d, tx, ty].every(Number.isFinite)) {
      const control = anchors.get(id)
      const shared = tx === control?.anchoredPositionX && ty === control?.anchoredPositionY
      const key = intern({ ...node, shared })
      pose(key, shared ? [a, b, c, d] : [a, b, c, d, tx, ty])
      painted.push(key)
    } else painted.push(intern({ ...node, matrix }))
  }
  const layout = JSON.stringify([intern(packOrder(controls)), intern(packOrder(painted)), cursor ? intern(cursor) : null])
  const reused = track.layouts[previous] === layout
  if (!reused) track.size += layout.length * 2
  if (track.size >= TRACK_BUDGET) {
    track.records.length = recordsBefore
    track.size = TRACK_BUDGET
    releaseLayoutIndex(track)
    return -1
  }
  for (const [id, values] of pending) (track.motion[id] ||= []).push(track.frames.length, ...values)
  return reused ? previous : track.layouts.push(layout) - 1
}

// The capture ordinal survives liveEnd dropping frames and assigning new
// timestamps. It is independent of both the Lua frame and the video clock.
function motionAt(track, id, sample, width) {
  const stream = track.motion?.[id], stride = width + 1
  if (!Array.isArray(stream) || stream.length % stride || !Number.isSafeInteger(sample)) throw new Error('Invalid video motion data')
  let lo = 0, hi = stream.length / stride
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (stream[mid * stride] <= sample) lo = mid + 1
    else hi = mid
  }
  if (!lo) throw new Error('Missing video pose')
  return stream.slice((lo - 1) * stride + 1, lo * stride)
}

export function loadLayout(track, layout, sample, compact) {
  if (layout < 0) return compact ? { tree: [] } : { tree: [], scene: { nodes: [] } }
  const [roots, nodes, cursorId] = JSON.parse(track.layouts[layout])
  const read = id => JSON.parse(track.records[id])
  const states = new Map()
  function control(record, parent) {
    const { stateId, ...node } = record
    if (stateId !== undefined) {
      if (!states.has(stateId)) states.set(stateId, read(stateId))
      Object.assign(node, states.get(stateId))
    }
    node.children = []
    return inheritVisibility(node, parent)
  }
  // Legacy layouts have nested [record, children] pairs and absolute boxes.
  // Never infer missing image diagnostics from today's catalog.
  if (Array.isArray(roots)) {
    function legacy(entries, parent) {
      const out = []
      for (const [id, children] of entries) {
        const node = control(read(id), parent)
        if (compact && !node.visibleInHierarchy) continue
        node.children = legacy(children, node)
        out.push(node)
      }
      return out
    }
    const tree = legacy(roots)
    return compact ? { tree } : { tree, scene: { nodes: nodes.map(read) } }
  }
  const tree = [], byId = new Map()
  for (const key of unpackOrder(read(roots), track.records.length)) {
    const { parentId, local, ...record } = read(key)
    const parent = byId.get(parentId)
    if ((parentId != null && !parent) || byId.has(record.id)) throw new Error('Invalid video layout hierarchy')
    const node = control(record, parent)
    byId.set(node.id, node)
    if (compact && !node.visibleInHierarchy) continue
    if (local) {
      const [x, y] = motionAt(track, key, sample, 2)
      node.anchoredPositionX = x
      node.anchoredPositionY = y
      node.box = { left: (parent?.box?.left ?? 0) + x + local[0], bottom: (parent?.box?.bottom ?? 0) + y + local[1],
        width: local[2], height: local[3] }
    }
    ;(parent?.children ?? tree).push(node)
  }
  const cursor = cursorId == null ? undefined : read(cursorId)
  if (compact) return { tree, cursor }
  const painted = unpackOrder(read(nodes), track.records.length).map(key => {
    const { shared, ...node } = read(key)
    if (shared !== undefined) {
      const anchor = byId.get(node.id)
      const [a, b, c, d, tx = anchor?.anchoredPositionX, ty = anchor?.anchoredPositionY] = motionAt(track, key, sample, shared ? 4 : 6)
      if (shared && (tx === undefined || ty === undefined)) throw new Error('Missing video layout anchor')
      node.matrix = { a, b, c, d, tx, ty }
    }
    return node
  })
  return { tree, cursor, scene: { nodes: painted } }
}
