import { CONTROL_BATCH_KEYS, CONTROL_BATCH_LIMIT, CORE_KINDS } from '../constants.js'
import { assignGuids } from '../gia/codec.js'
import { nextFreeGuid } from '../gia/guid.js'
import { toJson } from '../json.js'
import { findNode, findParent, walk } from './authoring.js'
import { inspectorDto, layoutTree } from './inspector.js'
import { applyDraftPatch, STATE_NODE_FIELDS } from './project.js'

function requiredString(value, key) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} must be a non-empty string`)
  return value
}

const short = value => value.length > 120 ? `${value.slice(0, 120)}…` : value

export function queryControls(project, input) {
  const { id, guid, kind, underId, offset = 0, limit = 20, inspect = false } = input
  for (const key of ['id', 'name', 'text', 'underId']) {
    if (input[key] !== undefined) requiredString(input[key], key)
  }
  if (kind !== undefined && !CORE_KINDS.includes(kind)) throw new Error('invalid control kind')
  if (guid !== undefined && !Number.isSafeInteger(guid)) throw new Error('guid must be an integer')
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('offset must be a non-negative integer')
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('limit must be 1–50')
  if (typeof inspect !== 'boolean') throw new Error('inspect must be a boolean')

  const name = input.name?.toLowerCase(), text = input.text?.toLowerCase()
  // Match the editor's tree order and legacy GUID display without copying the
  // whole asset, writing IDs or allocating a tree of ancestor paths.
  const guids = assignGuids(project, new Set(), { preserveLegacy: true, writeBack: false })
  if (underId && !guids.has(underId)) throw new Error(`unknown underId: ${underId}`)
  const rows = []
  let total = 0
  function visit(node, parentId, templateId, inScope) {
    const index = guids.get(node.id)
    const label = String(node.text ?? ''), title = String(node.name)
    if (inScope && (!id || node.id === id) && (guid === undefined || index === guid) && (!kind || node.kind === kind)
      && (!name || title.toLowerCase().includes(name)) && (!text || label.toLowerCase().includes(text))) {
      total++
      if (total > offset && rows.length < limit) rows.push({ id: node.id, guid: index, kind: node.kind,
        name: short(title), parentId, templateId, childCount: node.children.length, ...(label ? { text: short(label) } : {}) })
    }
    for (const child of node.children) visit(child, node.id, templateId, inScope || node.id === underId)
  }
  const roots = project.meta.assetType === 'client-control-template' ? project.root.children : [project.root]
  for (const root of roots) visit(root, null, root.id, !underId)
  const result = { assetType: project.meta.assetType, version: project.version, canvasId: project.canvasId,
    selectedId: project.selectedId, total, rows, nextOffset: offset + rows.length < total ? offset + rows.length : null }
  if (inspect && total === 1 && rows.length) {
    const node = findNode(project.root, rows[0].id)
    const { boxes } = layoutTree(project.root, project.canvasId, undefined, project.keyHintDevice)
    result.box = toJson(boxes[node.id])
    result.inspector = toJson(inspectorDto(node, project.canvasId, result.box, guids))
  } else if (inspect && total > 1) result.hint = 'Multiple matches. Query one id to inspect it.'
  return result
}

function resolveStep(step, aliases, ref, reserved) {
  if (!step || typeof step.op !== 'string' || !Object.hasOwn(CONTROL_BATCH_KEYS, step.op)) {
    throw new Error(`unsupported batch operation: ${step?.op}`)
  }
  const keys = CONTROL_BATCH_KEYS[step.op]
  for (const key of Object.keys(step)) {
    if (key !== 'op' && !keys.includes(key)) throw new Error(`unexpected ${step.op} parameter: ${key}`)
  }
  const op = { ...step }
  if (keys.includes('id')) op.id = ref(step.id, 'id')
  if (keys.includes('parentId')) op.parentId = ref(step.parentId, 'parentId')
  if (keys.includes('kind')) {
    if (!CORE_KINDS.includes(step.kind) || step.kind === 'server-container') throw new Error('invalid control kind')
    if (step.name !== undefined) requiredString(step.name, 'name')
    if (step.as !== undefined) {
      const alias = requiredString(step.as, 'as')
      if (alias.startsWith('$') || aliases.has(`$${alias}`) || reserved.has(`$${alias}`)) throw new Error(`invalid or duplicate alias: ${alias}`)
    }
  }
  if (step.op === 'set') {
    requiredString(step.key, 'key')
    if (step.value === undefined) throw new Error('set requires value')
    if (step.value !== null && typeof step.value === 'object') throw new Error('set requires a scalar value or null')
    // Text, paths and other string values remain literal, even if they start with '$'.
    if (STATE_NODE_FIELDS.has(step.key) && step.value) op.value = ref(step.value, 'value')
  }
  if (step.op === 'setRects') {
    if (!Array.isArray(step.rows)) throw new Error('setRects requires rows')
    op.rows = step.rows.map(row => {
      const id = ref(row?.id, 'rows[].id')
      if (Object.keys(row).some(key => !['id', 'values'].includes(key)) || !row.values || typeof row.values !== 'object'
        || Array.isArray(row.values) || !Object.keys(row.values).length) {
        throw new Error(`setRects: expected {id, values} with numeric fields for ${id}`)
      }
      return { id, values: row.values }
    })
  }
  if (step.op === 'moveSibling' && !['up', 'down'].includes(step.direction)) throw new Error('invalid direction')
  return op
}

export function prepareControlBatch(project, { ops, usedGuids, reserved, query, dryRun }) {
  if (!Array.isArray(ops) || !ops.length || ops.length > CONTROL_BATCH_LIMIT) {
    throw new Error(`ops must contain 1–${CONTROL_BATCH_LIMIT} operations`)
  }
  const draft = structuredClone(project)
  const aliases = new Map(), created = [], removed = new Set()
  const ref = (id, key) => {
    requiredString(id, key)
    if (!id.startsWith('$') || reserved.has(id)) return id
    if (!aliases.has(id)) throw new Error(`unknown control reference: ${id}`)
    return aliases.get(id)
  }
  // A preview or rejected batch must not consume IDs in other open projects.
  let next = 1
  const allocate = () => {
    while (reserved.has(`n${next}`)) next++
    const guid = nextFreeGuid(usedGuids)
    usedGuids.add(guid)
    return { id: `n${next++}`, guid }
  }
  for (const [index, step] of ops.entries()) {
    try {
      const op = resolveStep(step, aliases, ref, reserved)
      if (op.op === 'select' && !findNode(draft.root, op.id)) throw new Error(`unknown control: ${op.id}`)
      if (op.op === 'reparent') {
        const parent = findParent(draft.root, op.id)
        if (parent?.kind === 'button' && parent.id !== op.parentId && [...STATE_NODE_FIELDS].some(key => parent[key] === op.id)) {
          throw new Error('unbind the button state before moving its child')
        }
      }
      if (op.op === 'remove') {
        const node = findNode(draft.root, op.id)
        if (!node || node === draft.root) throw new Error(`cannot remove control: ${op.id}`)
        walk(node, child => removed.add(child.id))
      }
      applyDraftPatch(draft, op, { allocate, strict: true })
      if (op.op === 'add' || op.op === 'addTemplate') {
        const { id, guid } = findNode(draft.root, draft.selectedId)
        if (op.as) aliases.set(`$${op.as}`, id)
        created.push({ step: index + 1, id, guid, ...(op.as ? { as: op.as } : {}) })
      }
    } catch (error) {
      throw new Error(`batch step ${index + 1} (${step?.op ?? '?'}): ${error.message}`, { cause: error })
    }
  }
  if (!dryRun) draft.version++
  let view
  if (query !== undefined) {
    if (!query || typeof query !== 'object' || Array.isArray(query)) throw new Error('query must be an object')
    const filters = { ...query }
    for (const key of ['id', 'underId']) if (filters[key] !== undefined) filters[key] = ref(filters[key], key)
    view = queryControls(draft, filters)
  }
  return { draft, created: created.filter(row => !removed.has(row.id)), removed, view }
}
