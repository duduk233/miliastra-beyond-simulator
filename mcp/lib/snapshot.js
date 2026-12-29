import { SNAPSHOT_FIELDS } from '../../studio/agent-tools.js'

const summary = ['version', 'asset', 'selectedId', 'canvasId', 'keyHintDevice', 'storage', 'name',
  'migrationWarnings', 'controlGuidChanges', 'clientGuidAutofill']
const overview = [...summary, 'tree', 'inspector', 'canvas', 'boxes', 'mountTargets', 'serverLogic']
const budget = 64 * 1024

function stringList(key, value, allowed) {
  if (value === undefined) return
  if (!Array.isArray(value) || !value.length || value.some(item => typeof item !== 'string' || !item.trim())) {
    throw new Error(`${key} must be a non-empty array of non-empty strings`)
  }
  if (allowed) for (const item of value) {
    if (!allowed.includes(item)) throw new Error(`unknown snapshot field in ${key}: ${item}`)
  }
  return new Set(value)
}

// Validate output options before dispatch: a bad field must never turn a
// successful edit into a tool error that a caller might retry.
export function snapshotOptions(name, input) {
  const patch = name === 'qxqy_studio_patch'
  const read = name === 'qxqy_studio_get'
  const configure = name === 'qxqy_script_sync' && input.action === 'configure'
  const preview = name === 'qxqy_studio_export' && input.action === 'preview'
  const load = name === 'qxqy_studio_import' || (name === 'qxqy_studio_load' && input.path)
  if (!patch && !read && !configure && !preview && !load) return
  if (input.full !== undefined && typeof input.full !== 'boolean') throw new Error('full must be a boolean')
  if (input.full) {
    if (['fields', 'exclude', 'includeScriptSource', 'scriptIds', 'controlIds'].some(key => input[key] !== undefined)) {
      throw new Error('full:true cannot be combined with snapshot filters')
    }
    return
  }
  if (load || preview) return { nested: true, fields: new Set(preview ? overview : summary) }
  if (configure) return { fields: new Set([...summary, 'scriptSync']) }

  const { includeScriptSource = false } = input
  if (typeof includeScriptSource !== 'boolean') throw new Error('includeScriptSource must be a boolean')
  const scriptIds = stringList('scriptIds', input.scriptIds)
  const controlIds = stringList('controlIds', input.controlIds)
  const exclude = stringList('exclude', input.exclude, SNAPSHOT_FIELDS)
  const requested = stringList('fields', input.fields, SNAPSHOT_FIELDS)
  const fields = requested ?? new Set(read && !scriptIds && !includeScriptSource && !controlIds ? overview : summary)
  if (!requested) {
    if (includeScriptSource || scriptIds) fields.add('scripts')
    if (controlIds) { fields.add('tree'); fields.add('boxes') }
    if (patch && input.op?.op === 'setScriptSync') fields.add('scriptSync')
    if (patch && input.op?.op === 'addScript') fields.add('scriptId')
  }
  if (patch && exclude?.has('version')) throw new Error('patch always returns version')
  if (patch) fields.add('version')
  for (const key of exclude ?? []) fields.delete(key)
  if (!fields.size) throw new Error('no snapshot fields selected')
  if ((includeScriptSource || scriptIds) && !fields.has('scripts') && !fields.has('save')) {
    throw new Error('select scripts or save to request script data')
  }
  if (controlIds && !fields.has('tree') && !fields.has('boxes')) throw new Error('controlIds requires tree or boxes')
  return { fields, includeScriptSource, scriptIds, controlIds, explicit: Boolean(requested), op: patch && input.op }
}

// Keep both MCP representations valid and identical. Drop whole optional
// sections, never individual rows or a prefix of a serialized JSON string.
function bounded(snapshot, nested) {
  const result = {}
  const omittedFields = []
  let remaining = budget - 1024 // room for the omission notice
  for (const [key, value] of Object.entries(snapshot)) {
    const bytes = Buffer.byteLength(JSON.stringify({ [key]: value }))
    if (bytes > remaining) omittedFields.push(key)
    else {
      result[key] = value
      remaining -= bytes
    }
  }
  if (omittedFields.length) {
    result.omittedFields = omittedFields
    result.hint = nested ? 'Request full:true for the complete snapshot.'
      : 'Use qxqy_studio_get with fields to read omitted sections; use full:true for the complete result.'
  }
  return result
}

export function snapshotResult(value, options) {
  if (!options) return value
  const { fields, nested, op, explicit, includeScriptSource } = options
  const snapshot = nested ? value.snapshot : value
  if (!snapshot) return value // script and server graph previews have no UI snapshot
  const result = {}
  for (const key of fields) {
    if (key === 'name' && snapshot.save) result.name = snapshot.save.name
    else if (Object.hasOwn(snapshot, key)) result[key] = snapshot[key]
  }
  if (op && !explicit) {
    result.applied = op.op
    if (typeof op.id === 'string') result.id = op.id
    if (op.op === 'set') result.key = op.key
  }
  const output = explicit || includeScriptSource ? result : bounded(result, nested)
  // A sync plan / backup receipt belongs to this operation, not to the snapshot.
  if (snapshot.controlGuidSyncPreview) output.controlGuidSyncPreview = snapshot.controlGuidSyncPreview
  if (snapshot.controlGuidSyncResult) output.controlGuidSyncResult = snapshot.controlGuidSyncResult
  return nested ? { ...value, snapshot: output } : output
}
