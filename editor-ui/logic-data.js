import { t } from '../studio/i18n.js'
import { VAR_TYPES, DICT_KEY_TYPES, SAVE_FIELD_TYPES, MAX_LIST_LENGTH, defaultForType, estimateEntryBytes, SAVE_BYTE_BUDGET, saveVariableName } from '../server/variables.js'
import { createTools } from './tools.js'
import { incompatibleEntries } from '../server/player-saves.js'
import { ArrowUpRight, LockKeyhole, Trash2 } from 'lucide'

const typeNames = {
  Int: '整数', Float: '浮点数', String: '字符串', Bool: '布尔值', Vector3: '三维向量', Entity: '实体', Guid: 'GUID',
  PrefabId: '元件ID', ConfigId: '配置ID', Faction: '阵营', Struct: '结构体', Dict: '字典',
}
export function typeName(type) {
  if (type?.endsWith('List')) return t`${typeName(type.slice(0, -4))}列表`
  return t(typeNames[type] || type || '')
}
export const isList = type => type?.endsWith('List')
export const isStruct = type => type === 'Struct' || type === 'StructList'
export const needsStruct = spec => isStruct(spec.type) || (spec.type === 'Dict' && isStruct(spec.valueType))
export function nextName(rows, prefix) {
  const names = new Set(rows.map(row => row.name))
  let n = 1
  while (names.has(prefix + n)) n++
  return prefix + n
}
export function entrySpec(variables, entry) {
  const schema = variables.saveStructs?.find(item => item.name === entry.struct)
  return { ...entry, fields: schema?.fields || [] }
}
export function playerSaveDefs(variables, all = false) {
  return variables.saveTemplates.flatMap(template => !all && template.index !== variables.activeTemplateIndex ? [] :
    template.entries.map(entry => ({ ...entrySpec(variables, entry), entityType: 'PlayerSelf', type: 'StructList',
      template: template.index, name: saveVariableName(template.index, entry.index) })))
}
// Full-load estimate for one entry. Returns null instead of blocking the form
// while a draft field is still incomplete.
function entryBytes(entry) {
  try { return estimateEntryBytes(entry) } catch { return null }
}
function defaultText(value) {
  return value === undefined ? '' : JSON.stringify(value)
}
const DICT_EDITABLE_VALUES = new Set(['Int', 'Float', 'String', 'Bool', 'Entity', 'Guid', 'PrefabId', 'ConfigId', 'Faction'])
function plainDict(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}
function nextDictKey(value, keyType) {
  let n = 1
  while (Object.hasOwn(value, keyType === 'String' ? `key${n}` : String(n))) n++
  return keyType === 'String' ? `key${n}` : String(n)
}
export function schemaUses(vars, name, save) {
  if (save) return vars.saveTemplates.flatMap(template => template.entries.filter(entry => entry.struct === name)
    .map(entry => `${template.name} · ${saveVariableName(template.index, entry.index)}`))
  const uses = vars.defs.filter(def => def.struct === name).map(def => `${def.entityType}.${def.name}`)
  for (const schema of vars.structs) for (const field of schema.fields) {
    if (field.struct === name) uses.push(`${schema.name}.${field.name}`)
  }
  return uses
}

// References use names on disk. Only rewrite on a unique rename, never merge two types.
export function renameSchema(vars, key, index, name) {
  const catalog = vars[key]
  const old = catalog[index].name
  if ([...vars.structs, ...vars.saveStructs].some(schema => schema !== catalog[index] && schema.name === name)) return null
  const renamed = catalog.map((schema, i) => i === index ? { ...schema, name } : schema)
  const rename = spec => spec.struct === old ? { ...spec, struct: name } : spec
  if (key === 'saveStructs') return { ...vars, saveStructs: renamed,
    saveTemplates: vars.saveTemplates.map(template => ({ ...template, entries: template.entries.map(rename) })) }
  return { ...vars, defs: vars.defs.map(rename), structs: renamed.map(schema => ({ ...schema, fields: schema.fields.map(rename) })) }
}

export function createDataForms(React) {
  const e = React.createElement
  const { icon } = createTools(React)
  function Field({ label, children, wide }) {
    return e('div', { className: `qxsim-field${wide ? ' wide' : ''}` }, e('span', { className: 'qxsim-field-label' }, label), children)
  }
  function Numeric({ value, label, onChange, min, max, step = 1 }) {
    // Clamp the upper bound while typing so 4-digit list limits stop at 1000;
    // the lower bound waits for blur so typing "12" is not cut to "1".
    function update(raw) {
      if (raw === '') return onChange('')
      let next = Number(raw)
      if (!Number.isFinite(next)) return
      if (max !== undefined && next > max) next = max
      onChange(next)
    }
    function settle(event) {
      const raw = event.target.value
      if (raw === '') return
      const next = Number(raw)
      if (!Number.isFinite(next)) return
      if (min !== undefined && next < min) onChange(min)
      else if (max !== undefined && next > max) onChange(max)
    }
    return e('input', { type: 'number', min, max, step, value: value ?? '', 'aria-label': label,
      onChange: event => update(event.target.value), onBlur: settle })
  }
  function TypeSelect({ value, onChange, types = VAR_TYPES, label, emptyLabel }) {
    return e('select', { value, 'aria-label': label, onChange: event => onChange(event.target.value) },
      emptyLabel ? e('option', { value: '' }, emptyLabel) : null,
      types.map(type => e('option', { key: type, value: type }, `${type === 'Dict' ? t('字典（键值对）') : typeName(type)} · ${type}`)))
  }
  function TypeFields({ spec, onChange, structs, label = t('类型'), save = false }) {
    function changeType(type) {
      const next = { name: spec.name, type, default: defaultForType(type) }
      if (spec.entityType) next.entityType = spec.entityType
      if (type === 'Dict') Object.assign(next, { keyType: 'String', valueType: 'Int' })
      if (isStruct(type)) next.struct = structs[0]?.name || ''
      if (save && isList(type)) next.maxLength = Math.min(spec.maxLength || 10, MAX_LIST_LENGTH)
      onChange(next)
    }
    function changeValueType(valueType) {
      const next = { ...spec, valueType, default: {} }
      if (isStruct(valueType)) next.struct = spec.struct || structs[0]?.name || ''
      else delete next.struct
      onChange(next)
    }
    return e('div', { className: 'qxsim-type-fields' },
      e(TypeSelect, { value: spec.type, label, types: save ? SAVE_FIELD_TYPES : VAR_TYPES, onChange: changeType }),
      spec.type === 'Dict' ? e(React.Fragment, null,
        e(Field, { label: t('字典键类型') }, e(TypeSelect, { value: spec.keyType, label: t('字典键类型'), types: DICT_KEY_TYPES, onChange: keyType => onChange({ ...spec, keyType, default: {} }) })),
        e(Field, { label: t('字典值类型') }, e(TypeSelect, { value: spec.valueType, label: t('字典值类型'), types: VAR_TYPES.filter(type => type !== 'Dict'), onChange: changeValueType }))) : null,
      needsStruct(spec) ? e('select', { value: spec.struct || '', 'aria-label': t('对应结构体'), onChange: event => onChange({ ...spec, struct: event.target.value, default: defaultForType(spec.type) }) },
        e('option', { value: '', disabled: true }, t('选择基础结构体')), structs.map(item => e('option', { key: item.name, value: item.name }, item.name))) : null)
  }
  function DefaultInput({ spec, label, onChange }) {
    const { type } = spec
    const value = spec.default === undefined ? defaultForType(type) : spec.default
    if (type === 'Bool') return e('select', { value: String(value), 'aria-label': label, onChange: event => onChange(event.target.value === 'true') },
      e('option', { value: 'true' }, t('是')), e('option', { value: 'false' }, t('否')))
    if (type === 'String') return e('input', { type: 'text', value, 'aria-label': label, onChange: event => onChange(event.target.value) })
    if (type === 'Vector3') return e('div', { className: 'qxsim-vector3' }, ['x', 'y', 'z'].map(axis =>
      e(Numeric, { key: axis, label: `${label} ${axis.toUpperCase()}`, step: 'any', value: value[axis] ?? 0, onChange: n => onChange({ ...value, [axis]: n }) })))
    if (!isList(type) && !isStruct(type) && type !== 'Dict') return e(Numeric, { value, label, step: type === 'Float' ? 'any' : 1, onChange })
    if (type === 'Dict') return e(DictDefault, { spec, label, onChange })
    return e(JsonDefault, { value, type, label, onChange })
  }
  function DictDefault({ spec, label, onChange }) {
    const value = plainDict(spec.default)
    const rows = Object.entries(value)
    const editable = DICT_EDITABLE_VALUES.has(spec.valueType)
    function rename(oldKey, nextKey) {
      if (nextKey !== oldKey && Object.hasOwn(value, nextKey)) return
      onChange(Object.fromEntries(rows.map(([key, item]) => [key === oldKey ? nextKey : key, item])))
    }
    function add() {
      onChange({ ...value, [nextDictKey(value, spec.keyType)]: defaultForType(spec.valueType) })
    }
    return e('div', { className: 'qxsim-dict' },
      editable ? e(React.Fragment, null,
        rows.length ? rows.map(([key, item], i) => e('div', { className: 'qxsim-dict-row', key: i },
          e('input', { type: 'text', value: key, 'aria-label': `${t('字典键')} ${i + 1}`, inputMode: spec.keyType === 'String' ? undefined : 'numeric',
            onChange: event => rename(key, event.target.value) }),
          e('span', { className: 'qxsim-dict-sep', 'aria-hidden': true }, ':'),
          e(DefaultInput, { spec: { type: spec.valueType, default: item }, label: `${t('字典值')} ${i + 1}`, onChange: next => onChange({ ...value, [key]: next }) }),
          e('button', { className: 'qxsim-iconbtn', title: t('删除字典项'), 'aria-label': `${t('删除字典项')} ${i + 1}`,
            onClick: () => { const next = { ...value }; delete next[key]; onChange(next) } }, icon(Trash2, 15)))) :
          e('p', { className: 'qxsim-dict-empty' }, t('字典还没有初始条目。')),
        e('div', { className: 'qxsim-dict-actions' },
          e('button', { className: 'qxsim-action', onClick: add }, t('＋ 添加字典项')),
          e('span', { className: 'qxsim-dict-kind' }, t`键类型：${typeName(spec.keyType)} · 值类型：${typeName(spec.valueType)}`))) :
        e('span', { className: 'qxsim-dict-kind' }, t`键类型：${typeName(spec.keyType)} · 值类型：${typeName(spec.valueType)}`),
      e('div', { className: 'qxsim-dict-json' },
        e('span', { className: 'qxsim-dict-json-label' }, t('字典 JSON')),
        e(JsonDefault, { value: spec.default, type: 'Dict', label, onChange })))
  }
  function JsonDefault({ value, type, label, onChange }) {
    const invalid = typeof value === 'string'
    const text = invalid ? value : JSON.stringify(value)
    const [input, setInput] = React.useState(text)
    React.useEffect(() => setInput(text), [type, text])
    function commit() {
      if (text === input) return
      let parsed
      try { parsed = JSON.parse(input) } catch { parsed = null }
      const valid = isList(type) ? Array.isArray(parsed) : parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      onChange(valid ? parsed : input)
    }
    return e('input', { type: 'text', value: input, 'aria-invalid': invalid || undefined, 'aria-label': label, spellCheck: false,
      onChange: event => setInput(event.target.value), onBlur: commit, onKeyDown: event => { if (event.key === 'Enter') event.currentTarget.blur() } })
  }
  function SchemaName({ schema, onRename }) {
    const [text, setText] = React.useState(schema.name)
    const [error, setError] = React.useState('')
    React.useEffect(() => { setText(schema.name); setError('') }, [schema.name])
    return e(Field, { label: t('结构体名称') }, e('input', { type: 'text', value: text, 'aria-label': t('结构体名称'),
      onChange: event => setText(event.target.value), onKeyDown: event => { if (event.key === 'Enter') event.currentTarget.blur() },
      onBlur: () => {
        const name = text.trim()
        if (!name || !onRename(name)) { setText(schema.name); setError(name ? t('结构体名称重复') : t('结构体名称不能为空')) }
        else { setError(''); setText(name) }
      } }), error && e('small', { className: 'qxsim-logic-error', role: 'alert' }, error))
  }
  function SchemaForm({ schema, save, vars, onRename, onChange, uses }) {
    const rows = schema.fields
    const structs = vars.structs.filter(item => save || item !== schema)
    const update = (i, next) => onChange({ ...schema, fields: rows.map((field, j) => i === j ? next : field) })
    const add = () => onChange({ ...schema, fields: [...rows, { name: nextName(rows, 'Field'), type: 'Int', default: 0 }] })
    return e('div', { className: 'qxsim-var-card' },
      e(SchemaName, { schema, onRename }),
      e('div', { className: 'qxsim-section-heading' }, e('strong', null, t('结构体成员')), e('span', null, `${rows.length} / 50`)),
      e('div', { className: `qxsim-data-grid qxsim-members${save ? ' save' : ''}` },
        e('div', { className: 'qxsim-data-head' }, [t('成员名'), t('数据类型'), t('默认值'), ...(save ? [t('列表长度上限')] : []), ''].map((label, i) => e('span', { key: i }, label))),
        rows.map((field, i) => e('div', { className: 'qxsim-data-row qxsim-var-fieldrow', key: i },
          e('input', { type: 'text', value: field.name, 'aria-label': `${t('成员名')} ${i + 1}`, onChange: event => update(i, { ...field, name: event.target.value }) }),
          e(TypeFields, { spec: field, structs, save, label: `${t('成员类型')} ${i + 1}`, onChange: next => update(i, next) }),
          e(DefaultInput, { spec: field, label: `${t('成员默认值')} ${i + 1}`, onChange: value => update(i, { ...field, default: value }) }),
          save ? isList(field.type) ? e(Numeric, { min: 1, max: MAX_LIST_LENGTH, value: field.maxLength, label: `${t('列表长度上限')} ${i + 1}`, onChange: maxLength => update(i, { ...field, maxLength }) }) : e('span', { className: 'qxsim-muted' }, '—') : null,
          e('button', { className: 'qxsim-iconbtn', title: t('删除成员'), 'aria-label': `${t('删除成员')} ${i + 1}`, onClick: () => onChange({ ...schema, fields: rows.filter((_, j) => i !== j) }) }, icon(Trash2, 15))))),
      e('button', { className: 'qxsim-action', disabled: rows.length >= 50, onClick: add }, t('＋ 添加成员')),
      e('div', { className: 'qxsim-section-heading' }, e('strong', null, t('引用位置')), e('span', null, uses.length)),
      uses.map((name, index) => e('div', { key: index, className: 'qxsim-schema-use' }, name)))
  }
  function VariableForm({ def, vars, onChange, openSchemas }) {
    return e('div', { className: 'qxsim-var-card' }, e('div', { className: 'qxsim-logic-fields' },
      e(Field, { label: t('变量名') }, e('input', { type: 'text', value: def.name, 'aria-label': t('变量名'), onChange: event => onChange({ ...def, name: event.target.value }) })),
      e(Field, { label: t('数据类型') }, e(TypeFields, { spec: def, structs: vars.structs, onChange })),
      e(Field, { label: t('默认值'), wide: true }, e(DefaultInput, { spec: def, label: t('默认值'), onChange: value => onChange({ ...def, default: value }) }))),
    needsStruct(def) ? e('button', { className: 'qxsim-action', onClick: () => openSchemas(def.struct) }, icon(ArrowUpRight), t('基础结构体')) : null)
  }
  function SaveVariables({ vars, def, openTemplate, openSchemas }) {
    const fields = def ? (def.fields || entrySpec(vars, def).fields) : []
    const bytes = def ? entryBytes(def) : null
    const openStruct = () => { if (def?.struct) openSchemas?.(def.struct) }
    const metric = (label, value, hint, over = false) => e('div', { className: 'qxsim-metric', 'data-over': over || undefined },
      e('span', null, label), e('strong', null, value), e('small', null, hint))
    return e('div', { className: 'qxsim-var-card qxsim-save-detail' },
      e('div', { className: 'qxsim-section-heading' }, icon(LockKeyhole), e('strong', null, t('局内存档变量')), e('span', null, t('由存档模板生成，只读'))),
      def ? e(React.Fragment, null,
        e('div', { className: 'qxsim-data-meta' },
          e('div', { className: 'qxsim-data-meta-item' }, e('span', null, t('变量名')), e('code', null, def.name)),
          e('div', { className: 'qxsim-data-meta-item' }, e('span', null, t('数据类型')), e('span', null, t('局内存档结构体列表'))),
          e('div', { className: 'qxsim-data-meta-item' }, e('span', null, t('对应结构体')), e('code', null, def.struct || t('未选择结构体'))),
          e('button', { className: 'qxsim-action', onClick: openStruct, disabled: !def.struct }, icon(ArrowUpRight), t('编辑存档结构体'))),
        e('div', { className: 'qxsim-metrics' },
          metric(t('长度'), def.maxRows, t('配置行数')),
          metric(t('成员数量'), fields.length, t('每行字段数')),
          metric(t('数据量'), bytes ?? '…', t('满载估算字节'), bytes !== null && bytes > SAVE_BYTE_BUDGET)),
        e('div', { className: 'qxsim-section-heading' }, e('strong', null, t('结构体成员')), e('span', null, t`${fields.length} 个`)),
        fields.length ? e('div', { className: 'qxsim-data-grid qxsim-save-members' },
          e('div', { className: 'qxsim-data-head' }, [t('成员名'), t('数据类型'), t('默认值'), t('列表长度上限')].map((label, i) => e('span', { key: i }, label))),
          fields.map((field, i) => e('div', { className: 'qxsim-data-row', key: `${i}:${field.name}` },
            e('code', null, field.name),
            e('span', null, typeName(field.type)),
            e('code', { className: 'qxsim-default-value', title: defaultText(field.default) }, defaultText(field.default)),
            e('span', null, isList(field.type) ? field.maxLength ?? '—' : '—')))) :
          e('p', { className: 'qxsim-muted' }, t('该结构体还没有成员。')),
        e('div', { className: 'qxsim-detail-actions' },
          e('button', { className: 'qxsim-action', onClick: openTemplate }, icon(ArrowUpRight), t('查看存档模板')))) :
        e('div', { className: 'qxsim-logic-empty qxsim-save-empty' }, icon(LockKeyhole, 26), e('strong', null, t('暂无可显示的局内存档变量')),
          e('button', { className: 'qxsim-action', onClick: openTemplate }, icon(ArrowUpRight), t('查看存档模板'))))
  }
  function SaveTemplate({ template, vars, onChange, onConfigure, openSchemas, Switch }) {
    const { entries } = template
    const [compareIndex, setCompareIndex] = React.useState(0)
    const active = template.index === vars.activeTemplateIndex
    const expanded = entries.map(entry => entrySpec(vars, entry))
    const previous = vars.saveTemplates.find(item => item.index === compareIndex)
    const conflicts = previous && incompatibleEntries(previous.entries.map(entry => entrySpec(vars, entry)), expanded)
    const sizes = expanded.map(entryBytes)
    const bytes = sizes.includes(null) ? null : sizes.reduce((sum, n) => sum + n, 0)
    function add() {
      let index = 1
      while (entries.some(item => item.index === index)) index++
      onChange({ ...template, entries: [...entries, { index, struct: vars.saveStructs[0]?.name || '', maxRows: 1 }].sort((a, b) => a.index - b.index) })
    }
    const update = (entry, fields) => onChange({ ...template, entries: entries.map(row => row === entry ? { ...row, ...fields } : row) })
    return e('div', { className: 'qxsim-var-card' },
      e('div', { className: 'qxsim-save-run' },
        e(Field, { label: t('存档模板名称') }, e('input', { type: 'text', 'aria-label': t('存档模板名称'), value: template.name, onChange: event => onChange({ ...template, name: event.target.value }) })),
        e(Field, { label: t('存档槽位') }, e(Numeric, { min: 1, max: 50, label: t('存档槽位'), value: vars.saveSlot, onChange: saveSlot => onConfigure({ saveSlot }) })),
        e(Switch, { label: t('启用局内存档'), checked: active, onChange: enabled => onConfigure({ activeTemplateIndex: enabled ? template.index : 0 }) })),
      e('div', { className: 'qxsim-section-heading' }, e('strong', null, t('局内存档数据')), e('span', null, `${entries.length} / 100`)),
      e('div', { className: 'qxsim-data-grid qxsim-template-grid' },
        e('div', { className: 'qxsim-data-head' }, [t('序号'), t('对应结构体'), t('成员数量'), t('长度'), t('数据量'), t('变量名'), ''].map((label, i) => e('span', { key: i }, label))),
        entries.map((entry, i) => e('div', { className: 'qxsim-data-row qxsim-save-entry', key: entry.index, 'data-conflict': conflicts?.includes(entry.index) },
          e('span', { className: 'qxsim-entry-index' }, entry.index),
          e('select', { value: entry.struct, 'aria-label': `${t('对应结构体')} ${entry.index}`, onChange: event => update(entry, { struct: event.target.value }) },
            e('option', { value: '', disabled: true }, t('选择局内存档结构体')), vars.saveStructs.map(item => e('option', { key: item.name, value: item.name }, item.name))),
          e('span', { className: 'qxsim-entry-members', title: t('每行字段数') },
            e('small', { className: 'qxsim-entry-label' }, t('成员数量')), expanded[i].fields.length),
          e('span', { className: 'qxsim-entry-length', title: t('配置行数') },
            e('small', { className: 'qxsim-entry-label' }, t('长度')),
            e(Numeric, { min: 1, max: MAX_LIST_LENGTH, value: entry.maxRows, label: `${t('长度')} ${entry.index}`, onChange: maxRows => update(entry, { maxRows }) })),
          e('span', { className: 'qxsim-entry-bytes', title: t('满载估算字节') },
            e('small', { className: 'qxsim-entry-label' }, t('数据量')), sizes[i] ?? '…'),
          e('code', { className: 'qxsim-entry-name' }, saveVariableName(template.index, entry.index)),
          e('button', { className: 'qxsim-iconbtn', 'aria-label': t('删除条目'), title: t('删除条目'), onClick: () => onChange({ ...template, entries: entries.filter(item => item !== entry) }) }, icon(Trash2, 15)))),
        !entries.length && e('p', { className: 'qxsim-data-empty' }, t('暂无局内存档变量'))),
      e('div', { className: 'qxsim-data-foot' },
        e('div', { className: 'qxsim-save-size', 'data-over': bytes > SAVE_BYTE_BUDGET }, t`满载估算 ${bytes ?? '…'} / ${SAVE_BYTE_BUDGET} 字节`,
          e('progress', { value: bytes || 0, max: SAVE_BYTE_BUDGET })),
        e('button', { className: 'qxsim-action', onClick: () => openSchemas(entries[0]?.struct) }, icon(ArrowUpRight), t('编辑存档结构体')),
        e('button', { className: 'qxsim-action', onClick: add, disabled: entries.length >= 100 || !vars.saveStructs.length }, t('＋ 添加局内存档数据'))),
      vars.saveTemplates.length > 1 && e('div', { className: 'qxsim-template-compare' },
        e(Field, { label: t('对比模板') }, e('select', { value: compareIndex, 'aria-label': t('对比模板'), onChange: event => setCompareIndex(Number(event.target.value)) },
          e('option', { value: 0 }, t('选择原模板')), vars.saveTemplates.filter(row => row !== template).map(row => e('option', { key: row.index, value: row.index }, `${row.index}. ${row.name}`)))),
        previous && e('output', { 'data-conflict': !!conflicts.length }, conflicts.length ? t`不兼容的条目：${conflicts.join('、')}` : t('对比通过：结构相同或仅有新增'))),
      vars.projectId && e('div', { className: 'qxsim-schema-use' }, t('项目 ID'), ' · ', vars.projectId))
  }
  return { Field, Numeric, TypeSelect, SchemaForm, VariableForm, SaveVariables, SaveTemplate }
}
