import { checkSaveBytes, newSaveRows, saveVariableName, validateValue } from './variables.js'

export function activeTemplate(variables) {
  return variables?.saveTemplates.find(template => template.index === variables.activeTemplateIndex)
}

export function saveSpec(template, entry) {
  return {
    entityType: 'PlayerSelf', name: saveVariableName(template.index, entry.index),
    type: 'StructList', struct: entry.struct, fields: entry.fields, maxRows: entry.maxRows,
  }
}

// Defaults are authoring data: editing a default must not invalidate a player's progress.
function saveSchema(template) {
  return template.entries.map(({ index, struct, maxRows, fields }) => ({
    index, struct, maxRows,
    fields: fields.map(({ name, type, maxLength }) => ({ name, type, ...(maxLength ? { maxLength } : {}) })),
  }))
}

// A template change renames the generated player variables. The entry number
// still identifies the same data, provided its schema only grew.
export function incompatibleEntries(previous, current) {
  return previous.filter(old => {
    const entry = current.find(item => item.index === old.index)
    if (!entry || entry.struct !== old.struct || entry.maxRows < old.maxRows) return true
    return old.fields.some(field => {
      const next = entry.fields.find(item => item.name === field.name)
      return !next || next.type !== field.type || (field.maxLength && !(next.maxLength >= field.maxLength))
    })
  }).map(entry => entry.index)
}

export function readPlayerSave(template, slot, saved, log) {
  if (saved !== undefined) {
    if (!Array.isArray(saved?.schema) || !saved.entries || Array.isArray(saved.entries) || typeof saved.entries !== 'object') {
      throw new Error(`${slot} 局内存档格式无效`)
    }
    const conflicts = incompatibleEntries(saved.schema, template.entries)
    if (conflicts.length) {
      log('warn', `${slot} 局内存档与模板 ${template.index} 不兼容（条目 ${conflicts.join('、')}），本局使用默认值`)
      saved = undefined
    }
  }
  const entries = {}
  for (const entry of template.entries) {
    const spec = saveSpec(template, entry)
    const rows = saved?.entries[saveVariableName(saved.templateIndex, entry.index)]
    // An explicitly saved [] is different from a new player or an added entry.
    entries[spec.name] = rows === undefined ? newSaveRows(entry) : validateValue(spec, rows, `${slot}.${spec.name}`)
  }
  checkSaveBytes(template, entries)
  return entries
}

// Never shorten live lists. Only the serialized copy is subject to both limits.
export function saveEntries(template, values, onTruncate) {
  const entries = {}
  for (const entry of template.entries) {
    const name = saveVariableName(template.index, entry.index)
    const rows = values[name]
    if (rows.length > entry.maxRows) onTruncate?.(name, rows.length, entry.maxRows)
    const lists = entry.fields.filter(field => field.maxLength)
    entries[name] = rows.slice(0, entry.maxRows).map((row, i) => {
      const copy = { ...row }
      for (const field of lists) {
        const list = row[field.name]
        if (list.length <= field.maxLength) continue
        copy[field.name] = list.slice(0, field.maxLength)
        onTruncate?.(`${name}[${i + 1}].${field.name}`, list.length, field.maxLength)
      }
      return copy
    })
  }
  checkSaveBytes(template, entries)
  return entries
}

export function exportPlayerSave(template, values) {
  return { templateIndex: template.index, schema: saveSchema(template), entries: structuredClone(saveEntries(template, values)) }
}
