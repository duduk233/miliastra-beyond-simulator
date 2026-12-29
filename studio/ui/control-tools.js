import { assignGuids } from '../gia/codec.js'
import { nextFreeGuid } from '../gia/guid.js'
import { toJson } from '../json.js'
import { findNode, walk } from './authoring.js'
import { batchSteps, controlFilters, CONTROL_BATCH_LIMIT, requiredString } from './control-contract.js'
import { inspectorDto, layoutTree } from './inspector.js'
import { applyDraftPatch } from './project.js'

const short = value => value.length > 120 ? `${value.slice(0, 120)}…` : value

export function queryControls(project, input, ref = requiredString) {
  const { offset = 0, limit = 20, inspect = false } = input
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('offset must be a non-negative integer')
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('limit must be 1–50')
  if (typeof inspect !== 'boolean') throw new Error('inspect must be a boolean')

  // Match the editor's tree order and legacy GUID display without copying the
  // whole asset, writing IDs or allocating a tree of ancestor paths.
  const guids = assignGuids(project, new Set(), { preserveLegacy: true, writeBack: false })
  const filters = []
  for (const [key, filter] of Object.entries(controlFilters)) {
    if (input[key] !== undefined) filters.push(filter.compile(input[key], { ref, guids }))
  }
  const ancestors = new Set()
  const rows = []
  let total = 0
  function visit(node, parentId, templateId) {
    if (filters.every(match => match(node, parentId, ancestors))) {
      total++
      if (total > offset && rows.length < limit) {
        const label = String(node.text ?? '')
        rows.push({ id: node.id, guid: guids.get(node.id), kind: node.kind, name: short(String(node.name)),
          parentId, templateId, childCount: node.children.length, ...(label ? { text: short(label) } : {}) })
      }
    }
    ancestors.add(node.id)
    for (const child of node.children) visit(child, node.id, templateId)
    ancestors.delete(node.id)
  }
  const roots = project.meta.assetType === 'client-control-template' ? project.root.children : [project.root]
  for (const root of roots) visit(root, null, root.id)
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

function resolveStep(step, context) {
  if (!step || typeof step.op !== 'string' || !Object.hasOwn(batchSteps, step.op)) {
    throw new Error(`unsupported batch operation: ${step?.op}`)
  }
  const fields = batchSteps[step.op]
  for (const key of Object.keys(step)) {
    if (key !== 'op' && !Object.hasOwn(fields, key)) throw new Error(`unexpected ${step.op} parameter: ${key}`)
  }
  const op = { op: step.op }
  for (const [key, read] of Object.entries(fields)) op[key] = read(step[key], key, context, step)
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
  const context = { aliases, ref, reserved }
  const onRemove = node => walk(node, child => removed.add(child.id))
  for (const [index, step] of ops.entries()) {
    try {
      const op = resolveStep(step, context)
      const allocate = () => {
        while (reserved.has(`n${next}`)) next++
        const id = `n${next++}`, guid = nextFreeGuid(usedGuids)
        usedGuids.add(guid)
        if (op.as) aliases.set(`$${op.as}`, id)
        created.push({ step: index + 1, id, guid, ...(op.as ? { as: op.as } : {}) })
        return { id, guid }
      }
      applyDraftPatch(draft, op, { allocate, onRemove, strict: true })
    } catch (error) {
      throw new Error(`batch step ${index + 1} (${step?.op ?? '?'}): ${error.message}`, { cause: error })
    }
  }
  if (!dryRun) draft.version++
  let view
  if (query !== undefined) {
    if (!query || typeof query !== 'object' || Array.isArray(query)) throw new Error('query must be an object')
    view = queryControls(draft, query, ref)
  }
  return { draft, created: created.filter(row => !removed.has(row.id)), removed, view }
}
