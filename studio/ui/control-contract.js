// Shared by the editor bundle and Studio. Keep this module free of host I/O,
// layout and codec imports; only the JSON schemas cross the tool boundary.
import { CORE_KINDS, STATE_NODE_FIELDS } from '../constants.js'

export function requiredString(value, key) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} must be a non-empty string`)
  return value
}

function contains(key, description) {
  return {
    schema: { type: 'string', description },
    compile(value) {
      const needle = requiredString(value, key).toLowerCase()
      return node => String(node[key] ?? '').toLowerCase().includes(needle)
    },
  }
}

function controlId(key, description, match) {
  return {
    schema: { type: 'string', description },
    compile(value, { ref, guids }) {
      const id = ref(value, key)
      if (key !== 'id' && !guids.has(id)) throw new Error(`unknown ${key}: ${id}`)
      return (node, parentId, ancestors) => match(id, node, parentId, ancestors)
    },
  }
}

// Compile each supplied filter once, before walking the asset. The same rules
// serve standalone queries and queries against a private batch draft.
export const controlFilters = {
  id: controlId('id', '编辑器控件内部 ID。', (id, node) => node.id === id),
  parentId: controlId('parentId', '只查该控件的直接子控件。', (id, node, parentId) => parentId === id),
  underId: controlId('underId', '只查该控件的全部后代。', (id, node, parentId, ancestors) => ancestors.has(id)),
  name: contains('name', '名称包含，不区分大小写。'),
  text: contains('text', '静态文本包含，不区分大小写。'),
  guid: {
    schema: { type: 'integer', description: '控件索引。' },
    compile(value, { guids }) {
      if (!Number.isSafeInteger(value)) throw new Error('guid must be an integer')
      return node => guids.get(node.id) === value
    },
  },
  kind: {
    schema: { type: 'string', enum: CORE_KINDS },
    compile(value) {
      if (!CORE_KINDS.includes(value)) throw new Error('invalid control kind')
      return node => node.kind === value
    },
  },
}

export const CONTROL_BATCH_LIMIT = 100

const id = (value, key, { ref }) => ref(value, key)
function coordinate(value, key) {
  if (!Number.isFinite(value)) throw new Error(`${key} must be a finite number`)
  return value
}

const create = {
  kind(value) {
    if (!CORE_KINDS.includes(value) || value === 'server-container') throw new Error('invalid control kind')
    return value
  },
  name: value => value === undefined ? undefined : requiredString(value, 'name'),
  as(value, key, { aliases, reserved }) {
    if (value === undefined) return
    const alias = requiredString(value, key)
    if (alias.startsWith('$') || aliases.has(`$${alias}`) || reserved.has(`$${alias}`)) throw new Error(`invalid or duplicate alias: ${alias}`)
    return alias
  },
}

// Positive list of draft-only UI edits. Each entry declares all accepted
// parameters and resolves references only where the value denotes a control.
export const batchSteps = {
  select: { id },
  pick: { x: coordinate, y: coordinate },
  add: { parentId: id, ...create },
  addTemplate: create,
  set: {
    id, key: requiredString,
    value(value, key, { ref }, step) {
      if (value === undefined) throw new Error('set requires value')
      if (value !== null && typeof value === 'object') throw new Error('set requires a scalar value or null')
      return STATE_NODE_FIELDS.has(step.key) && value ? ref(value, key) : value
    },
  },
  setRects: {
    rows(value, key, { ref }) {
      if (!Array.isArray(value)) throw new Error('setRects requires rows')
      return value.map(row => {
        const id = ref(row?.id, 'rows[].id')
        if (Object.keys(row).some(k => !['id', 'values'].includes(k)) || !row.values || typeof row.values !== 'object'
          || Array.isArray(row.values) || !Object.keys(row.values).length) {
          throw new Error(`setRects: expected {id, values} with numeric fields for ${id}`)
        }
        return { id, values: row.values }
      })
    },
  },
  reparent: { id, parentId: id },
  moveSibling: {
    id,
    direction(value) {
      if (!['up', 'down'].includes(value)) throw new Error('invalid direction')
      return value
    },
  },
  remove: { id },
}
