import { t } from '../studio/i18n.js'
import { createTools } from './tools.js'
import { isList, isStruct, playerSaveDefs, typeName } from './logic-data.js'
import { defaultForType, dictValueSchema, MAX_LIST_LENGTH } from '../server/variables.js'
import { paramLabel, signalDefault } from './logic-signals.js'
import { PLAYER_SLOTS } from '../server/index.js'
import { ArrowDown, ArrowUp, ArrowUpRight, Box, Braces, Cable, ListOrdered, Plus, Radio, Trash2, Variable, Zap } from 'lucide'

const eventLabels = { signal: '监听信号', entityCreated: '实体创建时', customVariableChanged: '自定义变量变化时' }
const actions = { setCustomVariable: '设置自定义变量', modifyStruct: '修改结构体', sendClientScriptSignal: '发送客户端脚本信号' }
const isChange = rule => rule.event === 'customVariableChanged'
const isCreation = rule => rule.event === 'entityCreated'
const isSignal = rule => !isCreation(rule) && !isChange(rule)
export const ruleFolder = rule => rule.entityType
export const eventName = rule => t(eventLabels[rule.event || 'signal'])
export function ruleName(rule) {
  if (isCreation(rule)) return entityLabel(rule.entityType)
  if (isChange(rule) && rule.name) return `${rule.entityType} · ${rule.name}`
  return (isSignal(rule) && rule.signalName) || eventName(rule)
}

function entityLabel(id) {
  if (id === 'Level') return t('Level 关卡')
  if (id === 'PlayerSelf') return t('PlayerSelf 当前玩家')
  if (id === 'AllPlayers') return t('AllPlayers 全部玩家')
  return t('Player{0} 玩家{0}', id.slice(6))
}
function valueKind(value) {
  if (value?.makeStruct) return 'makeStruct'
  if (value?.fromVariable) return 'variable'
  if (value?.fromEvent) return value.fromEvent
  return value?.fromSignalParam !== undefined ? 'param' : 'literal'
}
function parseValue(text) {
  const raw = text.trim()
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return raw }
}
export function newRule(event) {
  return { id: `${event}-${Date.now().toString(36)}`, enabled: true, event, entityType: 'PlayerSelf', signalName: '', name: '',
    actions: [{ kind: 'setCustomVariable', entityType: 'PlayerSelf', name: '', value: 0 }] }
}
export function saveRule(rule) {
  const { event, entityType } = rule
  const trigger = isSignal(rule) ? { entityType, signalName: rule.signalName.trim() } : { event, entityType, ...(isChange(rule) ? { name: rule.name } : {}) }
  return { id: rule.id, ...(rule.enabled === false ? { enabled: false } : {}), ...trigger, actions: rule.actions.map(action => {
    if (action.kind === 'sendClientScriptSignal') return { ...action, signalName: action.signalName.trim() }
    const next = { ...action }
    if (!next.variableType) delete next.variableType
    if (next.notify !== false) delete next.notify
    return next
  }) }
}

export function createGraph(React, { Field, Numeric, TypeSelect, Switch }) {
  const e = React.createElement
  const { icon } = createTools(React)
  const option = (value, label) => e('option', { key: value, value }, label)
  function Entity({ value, label, onChange, choices, selfLabel }) {
    return e('select', { value, 'aria-label': label, onChange: event => onChange(event.target.value) },
      !choices.includes(value) && value && e('option', { value, disabled: true }, `${entityLabel(value)} · ${t('未参局')}`),
      choices.map(id => option(id, id === 'PlayerSelf' && selfLabel ? selfLabel : entityLabel(id))))
  }
  function Literal({ value, label, onChange }) {
    const text = JSON.stringify(value) ?? 'null'
    const [draft, setDraft] = React.useState(text)
    React.useEffect(() => setDraft(text), [text])
    return e('textarea', { className: 'qxsim-logic-json', value: draft, spellCheck: false, 'aria-label': t`${label}字面量`,
      onBlur: () => { if (draft !== text) onChange(parseValue(draft)) }, onChange: event => setDraft(event.target.value) })
  }
  function NodeLabel({ title, glyph, kind = 'query' }) {
    return e('div', { className: 'qxsim-pin-title', 'data-kind': kind }, icon(glyph, 14), title)
  }
  function SignalField({ name, schemas, listen, onSelect, openSignals }) {
    const title = t(listen ? '监听信号名' : '客户端信号名')
    const legacy = name && !schemas.some(item => item.name === name)
    return e(Field, { label: title }, e('select', { value: name, 'aria-label': title, disabled: !schemas.length,
      onChange: event => onSelect(event.target.value) },
      !name && e('option', { value: '', disabled: true }, t(schemas.length ? '选择信号' : '暂无信号定义')),
      legacy && e('option', { value: name, disabled: true }, `${name} · ${t('未定义')}`),
      schemas.map(item => option(item.name, item.name))),
    (!schemas.length || legacy) && e('button', { className: 'qxsim-action', onClick: openSignals }, icon(ArrowUpRight, 14), t('前往信号定义')))
  }
  function DictKey({ spec, value, onChange, label }) {
    const keys = Object.keys(spec.default || {})
    const id = React.useId()
    return e('div', { className: 'qxsim-logic-fields wide' },
      e(Field, { label }, e('select', { 'aria-label': label, value: value === undefined ? 'whole' : 'key',
        onChange: event => onChange(event.target.value === 'key' ? keys[0] ?? (spec.keyType === 'String' ? '' : '0') : undefined) },
      option('whole', t('整个字典')), option('key', t('指定键')))),
      value !== undefined && e(Field, { label: `${t('字典键')} · ${typeName(spec.keyType)}` },
        e('input', { type: 'text', list: id, 'aria-label': t('字典键'), value, onChange: event => onChange(event.target.value) }),
        e('datalist', { id }, keys.map(key => option(key, key)))))
  }
  function Graph({ rule, ruleIndex, active, vars, signalSchemas, playerCount, openSignals, onChange }) {
    const schema = isSignal(rule) && signalSchemas.find(item => item.name === rule.signalName)
    const levelOnly = !isSignal(rule) && rule.entityType === 'Level'
    const selfLabel = isSignal(rule) && rule.entityType === 'Level' ? t('信号来源玩家') : undefined
    const seats = PLAYER_SLOTS.slice(0, playerCount)
    const entities = ['PlayerSelf', 'Level', ...seats]
    const targets = ['PlayerSelf', 'AllPlayers', ...seats]
    const choices = levelOnly ? entities.slice(1) : entities
    const specs = [...vars.defs.map(def => def.struct ? { ...def, fields: vars.structs.find(item => item.name === def.struct)?.fields || [] } : def), ...playerSaveDefs(vars, true)]
    const available = entity => specs.filter(def => def.entityType === (entity === 'Level' ? 'Level' : 'PlayerSelf'))
    const find = ref => available(ref.entityType).find(item => item.name === ref.name)
    const matching = available(rule.entityType)
    const eventSpec = isChange(rule) && find(rule)
    const scalarEvent = isChange(rule) && !isList(eventSpec?.type) && !['Struct', 'Dict'].includes(eventSpec?.type)
    const change = fields => onChange({ ...rule, ...fields })
    const replace = (i, next) => change({ actions: rule.actions.map((action, j) => i === j ? next : action) })
    const isActive = def => !def.template || def.template === vars.activeTemplateIndex
    const variableOptions = defs => [option('', t('选择变量')), ...defs.map(def =>
      e('option', { key: def.name, value: def.name, disabled: !isActive(def) }, `${def.name} · ${def.struct || typeName(def.type)}${isActive(def) ? '' : ` · ${t('未启用')}`}`))]
    function setEvent(event, entityType = rule.entityType) {
      const updated = rule.actions.map(action => {
        const source = event !== 'signal' && entityType === 'Level' ? 'Level' : 'PlayerSelf'
        const clean = value => {
          if (value?.makeStruct) return { makeStruct: Object.fromEntries(Object.entries(value.makeStruct).map(([key, input]) => [key, clean(input)])) }
          if ((event !== 'signal' && value?.fromSignalParam !== undefined) || (event !== 'customVariableChanged' && value?.fromEvent)) return 0
          if (value?.fromVariable?.entityType === 'PlayerSelf' && source === 'Level') return { fromVariable: { ...value.fromVariable, entityType: 'Level' } }
          return value
        }
        if (action.kind === 'sendClientScriptSignal') return event === 'entityCreated'
          ? { kind: 'setCustomVariable', entityType: source, name: '', value: 0 }
          : { ...action, target: source === 'Level' && action.target === 'PlayerSelf' ? 'AllPlayers' : action.target, params: action.params.map(clean) }
        return { ...action, entityType: action.entityType === 'PlayerSelf' ? source : action.entityType, value: clean(action.value) }
      })
      const options = available(entityType).filter(isActive)
      change({ event, entityType, name: options.find(item => item.name === rule.name)?.name || options[0]?.name || '', actions: updated })
    }
    function newAction(kind) {
      if (kind === 'sendClientScriptSignal') return { kind, target: levelOnly ? 'AllPlayers' : 'PlayerSelf', signalName: '', params: [] }
      if (kind === 'modifyStruct') {
        const def = specs.find(row => isActive(row) && row.entityType === choices[0] && isStruct(row.type)) || specs.find(row => isActive(row) && isStruct(row.type) && choices.includes(row.entityType))
        return makeModification(def?.entityType || choices[0], def)
      }
      return { kind, entityType: choices[0], name: '', value: 0 }
    }
    function makeModification(entityType, def) {
      const field = def?.fields[0]
      return { kind: 'modifyStruct', entityType, name: def?.name || '', ...(isList(def?.type) ? { index: 0 } : {}), field: field?.name || '', value: field ? defaultForType(field.type) : 0 }
    }
    function move(index, by) {
      const reordered = rule.actions.slice()
      reordered.splice(index + by, 0, ...reordered.splice(index, 1))
      change({ actions: reordered })
    }
    function query(ref, update, label) {
      const source = find(ref)
      const def = source?.type === 'Dict' && ref.key !== undefined ? dictValueSchema(source) : source
      const indexed = ref.index !== undefined
      const split = def?.type === 'Struct' || (indexed && def?.type === 'StructList')
      return e('div', { className: 'qxsim-query-chain' },
        e(NodeLabel, { title: t('获取自定义变量'), glyph: Variable }),
        e('div', { className: 'qxsim-logic-fields' },
          e(Entity, { label: t('读取实体'), value: ref.entityType, choices, selfLabel, onChange: entityType => update({ entityType, name: available(entityType).find(isActive)?.name || '' }) }),
          e('select', { value: ref.name, 'aria-label': t`${label}读取变量`, onChange: event => update({ entityType: ref.entityType, name: event.target.value }) }, variableOptions(available(ref.entityType)))),
        source?.type === 'Dict' && e(DictKey, { spec: source, value: ref.key, label: t('字典取值'), onChange: key => update(key === undefined
          ? { entityType: ref.entityType, name: ref.name } : { ...ref, key }) }),
        isList(def?.type) && e('div', { className: 'qxsim-query-step' },
          e('select', { value: indexed ? 'item' : 'list', 'aria-label': t('列表取值'), onChange: event => update({ entityType: ref.entityType, name: ref.name, ...(ref.key !== undefined ? { key: ref.key } : {}), ...(event.target.value === 'item' ? { index: 0 } : {}) }) }, option('list', t('整条列表')), option('item', t('获取列表对应值'))),
          indexed && e(Numeric, { label: t('读取序号'), min: 0, value: ref.index, onChange: index => update({ ...ref, index }) })),
        split && e('div', { className: 'qxsim-query-step' }, e(NodeLabel, { title: t('拆分结构体'), glyph: Braces, kind: 'compute' }),
          e('select', { value: ref.field || '', 'aria-label': t('读取成员'), onChange: event => {
            const next = { ...ref }; if (event.target.value) next.field = event.target.value; else delete next.field
            update(next)
          } }, option('', t('整个结构体')), def.fields.map(item => option(item.name, `${item.name} · ${typeName(item.type)}`)))))
    }
    function assemble(inputs, onValue, target) {
      const fields = target?.fields ?? vars.structs.find(item => item.name === target?.struct)?.fields ?? []
      const update = (name, input) => {
        const next = { ...inputs }
        if (input === undefined) delete next[name]
        else next[name] = input
        onValue({ makeStruct: next })
      }
      return e('div', { className: 'qxsim-query-chain qxsim-assemble' },
        e(NodeLabel, { title: `${t('拼装结构体')} · ${target?.struct || '—'}`, glyph: Braces, kind: 'compute' }),
        fields.map((field, i) => e('div', { key: i }, valuePort(Object.hasOwn(inputs, field.name) ? inputs[field.name] : undefined,
          input => update(field.name, input), `${field.name} · ${typeName(field.type)}`, field, true))),
        Object.keys(inputs).filter(name => !fields.some(field => field.name === name)).map(name =>
          e('button', { key: name, className: 'qxsim-action', onClick: () => update(name, undefined) }, icon(Trash2), t`移除失效成员 ${name}`)))
    }
    function valuePort(value, onValue, label, target, optional = false) {
      const kind = optional && value === undefined ? 'default' : valueKind(value)
      const paramName = typeof value?.fromSignalParam === 'number' ? schema?.params?.[value.fromSignalParam]?.name : value?.fromSignalParam
      const changeSource = event => {
        const source = event.target.value
        if (source === 'variable') {
          const def = specs.find(item => isActive(item) && item.entityType === choices[0]) || specs.find(item => isActive(item) && choices.includes(item.entityType))
          onValue({ fromVariable: { entityType: def?.entityType || choices[0], name: def?.name || '' } })
        } else if (source === 'param') {
          const param = schema?.params?.find(row => row.type === target?.type) || schema?.params?.[0]
          onValue({ fromSignalParam: param?.name ?? 0 })
        } else if (source === 'default') onValue(undefined)
        else if (source === 'literal') onValue(target ? defaultForType(target.type) : 0)
        else if (source === 'makeStruct') onValue({ makeStruct: {} })
        else onValue({ fromEvent: source })
      }
      return e('div', { className: 'qxsim-input-port wide' },
        e(Field, { label }, e('select', { value: kind, 'aria-label': t`${label}来源`, onChange: changeSource },
          optional && option('default', t('默认值')),
          option('literal', t('字面量（JSON）')), isSignal(rule) && (!schema || schema.params.length || kind === 'param') ? option('param', t('引用监听信号参数')) : null,
          option('variable', t('获取自定义变量')),
          (target?.type === 'Struct' || kind === 'makeStruct') && option('makeStruct', t('拼装结构体')),
          scalarEvent && option('before', t('变化前值')), scalarEvent && option('after', t('变化后值')))),
        kind === 'param' && (schema ? e(Field, { label: t('参数名') },
          e('select', { 'aria-label': t`${label}参数名`, value: paramName ?? '', onChange: event => onValue({ fromSignalParam: event.target.value }) },
            !schema.params.some(param => param.name === paramName) && option(paramName ?? '', t('选择参数')),
            schema.params.map(param => option(param.name, paramLabel(param))))) :
          e(Field, { label: t('参数序号') }, e(Numeric, { label: t`${label}参数序号`, min: 0, value: value.fromSignalParam, onChange: fromSignalParam => onValue({ fromSignalParam }) }))),
        kind === 'literal' && e(Literal, { label, value, onChange: onValue }),
        kind === 'default' && e('code', { className: 'qxsim-logic-target' }, JSON.stringify(target.default ?? defaultForType(target.type))),
        kind === 'makeStruct' && assemble(value.makeStruct, onValue, target),
        kind === 'variable' && query(value.fromVariable, fromVariable => onValue({ fromVariable }), label))
    }
    function variableAction(action, i) {
      const update = patch => replace(i, { ...action, ...patch })
      const modify = action.kind === 'modifyStruct'
      const spec = find(action)
      const allowed = available(action.entityType).filter(def => !modify || isStruct(def.type))
      const listId = `qxsim-vars-${ruleIndex}-${i}`
      const member = modify || action.row !== undefined
      const item = !modify && action.index !== undefined
      const target = member ? spec?.fields?.find(field => field.name === action.field) : item ? { ...spec, type: 'Struct' }
        : spec?.type === 'Dict' && action.key !== undefined ? dictValueSchema(spec) : spec
      function pick(entityType, name) {
        const def = find({ entityType, name })
        if (modify) {
          const next = makeModification(entityType, def)
          if (valueKind(action.value) !== 'literal') next.value = action.value
          replace(i, next)
        } else {
          const next = { ...action, name, entityType }
          if (def && def.type !== next.variableType) delete next.variableType
          if (next.row !== undefined && (def?.type !== 'StructList' || !def.fields.some(item => item.name === next.field))) { delete next.row; delete next.field }
          if (def?.type !== 'StructList') delete next.index
          if (def?.type !== 'Dict') delete next.key
          else if (spec?.type !== 'Dict' && valueKind(action.value) === 'literal') next.value = {}
          replace(i, next)
        }
      }
      function pickField(name) {
        const field = spec.fields.find(item => item.name === name)
        const next = { ...action, field: name }
        if (!modify) { next.row = action.row || (action.index ?? 0) + 1; delete next.index }
        if (field && ['literal', 'makeStruct'].includes(valueKind(action.value))) next.value = defaultForType(field.type)
        replace(i, next)
      }
      function setPosition(mode) {
        if (mode === 'row') return pickField(spec.fields[0]?.name || '')
        const next = { ...action }
        delete next.row
        delete next.field
        if (mode === 'item') next.index = action.row ? action.row - 1 : 0
        else delete next.index
        if (['literal', 'makeStruct'].includes(valueKind(action.value))) next.value = mode === 'item' ? { makeStruct: {} } : []
        replace(i, next)
      }
      return e('div', { className: 'qxsim-logic-fields' },
        modify && e('div', { className: 'wide qxsim-query-route' }, e(NodeLabel, { title: t('获取自定义变量'), glyph: Variable }),
          isList(spec?.type) && e(NodeLabel, { title: t('获取列表对应值'), glyph: ListOrdered })),
        e(Field, { label: t('目标实体') }, e(Entity, { value: action.entityType, label: t('目标实体'), choices, selfLabel, onChange: et => pick(et, modify ? available(et).find(item => isActive(item) && isStruct(item.type))?.name || '' : action.name) })),
        e(Field, { label: t('变量名') }, modify ? e('select', { value: action.name, 'aria-label': t('目标结构体'), onChange: event => pick(action.entityType, event.target.value) }, variableOptions(allowed)) :
          e(React.Fragment, null, e('input', { type: 'text', list: listId, 'aria-label': t('变量名'), placeholder: 'Gold', value: action.name, onChange: event => pick(action.entityType, event.target.value) }),
            e('datalist', { id: listId }, allowed.filter(isActive).map(def => e('option', { key: def.name, value: def.name, label: def.struct || typeName(def.type) }))))),
        !modify && e(Field, { label: t('变量类型（可选）') }, spec ? e('div', { className: 'qxsim-logic-target' }, typeName(spec.type), spec.struct && ` · ${spec.struct}`) :
          e(TypeSelect, { value: action.variableType || '', label: t('变量类型（可选）'), emptyLabel: t('不指定（动态）'), onChange: variableType => update({ variableType }) })),
        !modify && e(Switch, { label: t('是否触发事件'), checked: action.notify !== false, onChange: notify => update({ notify }) }),
        !modify && spec?.type === 'Dict' && e(DictKey, { spec, value: action.key, label: t('写入位置'), onChange: key => {
          const next = { ...action, key }
          if (key === undefined) delete next.key
          if ((key === undefined) !== (action.key === undefined) && ['literal', 'makeStruct'].includes(valueKind(next.value))) {
            next.value = key === undefined ? {} : defaultForType(spec.valueType)
          }
          replace(i, next)
        } }),
        (modify || spec?.type === 'StructList') && e('div', { className: 'qxsim-logic-rowfield wide' },
          !modify && e(Field, { label: t('写入位置') }, e('select', { value: member ? 'row' : item ? 'item' : 'whole', 'aria-label': t('写入位置'), onChange: event => setPosition(event.target.value) },
            option('whole', t('整条列表')), option('item', t('指定行结构体')), option('row', t('指定行字段')))),
          (member || item) && spec?.type === 'StructList' && e(Field, { label: t('序号（从 0 开始）') },
            e(Numeric, { label: t('列表序号'), value: modify || item ? action.index : action.row === '' ? '' : action.row - 1, min: 0, max: (spec.maxRows || MAX_LIST_LENGTH) - 1,
              onChange: index => update(modify || item ? { index } : { row: index === '' ? '' : index + 1 }) })),
          member && e(Field, { label: t('成员名') }, e('select', { value: action.field || '', 'aria-label': t('修改成员'), onChange: event => pickField(event.target.value) },
            (spec?.fields || []).map(item => option(item.name, `${item.name} · ${typeName(item.type)}`))))),
        valuePort(action.value, value => update({ value }), member ? t('字段值') : t('变量值'), target))
    }
    function sendAction(action, i) {
      const update = patch => replace(i, { ...action, ...patch })
      const output = signalSchemas.find(item => item.name === action.signalName)
      const select = signalName => {
        const schema = signalSchemas.find(item => item.name === signalName)
        const params = schema ? schema.params.map((param, index) => {
          const source = output ? output.params.findIndex(item => item.name === param.name && item.type === param.type) : index
          return action.params[source] ?? signalDefault(param)
        }) : action.params
        update({ signalName, params })
      }
      return e('div', { className: 'qxsim-logic-fields' },
        e(Field, { label: t('发送目标') }, e(Entity, { choices: levelOnly ? targets.slice(1) : targets, selfLabel, label: t('发送目标'), value: action.target, onChange: target => update({ target }) })),
        e(SignalField, { name: action.signalName, schemas: signalSchemas, openSignals, onSelect: select }),
        action.params.map((value, n) => e('div', { key: n, className: 'wide qxsim-param-row' },
          valuePort(value, next => update({ params: action.params.with(n, next) }), output?.params[n] ? paramLabel(output.params[n]) : t`参数 ${n}`, output?.params[n]),
          !output?.params[n] && e('button', { className: 'qxsim-iconbtn', title: t('删除参数'), onClick: () => update({ params: action.params.filter((_, j) => j !== n) }) }, icon(Trash2)))),
        action.signalName && (!output || action.params.length < output.params.length) && e('button', { className: 'qxsim-action', onClick: () => update({ params: [...action.params, output ? signalDefault(output.params[action.params.length]) : 0] }) }, icon(Plus), t('添加参数')))
    }
    const kinds = Object.keys(actions).filter(kind => !isCreation(rule) || kind !== 'sendClientScriptSignal')
    const actionLabel = kind => e('button', { key: kind, className: 'qxsim-action', onClick: () => change({ actions: [...rule.actions, newAction(kind)] }) }, icon(Plus, 14), t(actions[kind]))
    return e('section', { hidden: !active, className: 'qxsim-logic-rule' },
      e('div', { className: 'qxsim-event-node' },
        e('div', { className: 'qxsim-node-bar' }, icon(isCreation(rule) ? Box : isChange(rule) ? Variable : Radio), t('事件节点'),
          e(Switch, { label: t`启用规则 ${ruleIndex + 1}`, checked: rule.enabled !== false, onChange: enabled => change({ enabled }) })),
        e('div', { className: 'qxsim-node-body' },
          e(Field, { label: t('触发事件') }, e('select', { value: rule.event, 'aria-label': t`规则 ${ruleIndex + 1} 触发事件`, onChange: event => setEvent(event.target.value) }, Object.keys(eventLabels).map(key => option(key, t(eventLabels[key]))))),
          e(Field, { label: t('挂载实体') }, e(Entity, { value: rule.entityType, choices: entities, selfLabel: t('玩家实体'), label: t`规则 ${ruleIndex + 1} 挂载实体`,
            onChange: entityType => isSignal(rule) ? change({ entityType }) : setEvent(rule.event, entityType) })),
          isSignal(rule) && e(SignalField, { name: rule.signalName, schemas: signalSchemas, listen: true, openSignals, onSelect: signalName => change({ signalName }) }),
          isChange(rule) && e(Field, { label: t('变量名') }, e('select', { value: rule.name, 'aria-label': t('监听变量'), onChange: event => change({ name: event.target.value }) }, variableOptions(matching))),
          schema ? schema.params.map(param => e('div', { key: param.name, className: 'qxsim-output-pin' }, icon(Cable, 14), paramLabel(param))) :
            e('div', { className: 'qxsim-output-pin' }, icon(Cable, 14), isSignal(rule) ? t('信号参数') : t('事件源实体')),
          scalarEvent && e('div', { className: 'qxsim-output-pin' }, t('变化前值'), ' / ', t('变化后值')))),
      e('div', { className: 'qxsim-action-flow' }, rule.actions.map((action, i) => e('div', { className: 'qxsim-logic-action', key: i },
        e('div', { className: 'qxsim-node-bar' }, icon(Zap), e('select', { value: action.kind, 'aria-label': t`规则 ${ruleIndex + 1} 动作 ${i + 1} 类型`, onChange: event => replace(i, newAction(event.target.value)) }, kinds.map(kind => option(kind, t(actions[kind])))),
          rule.actions.length > 1 && e(React.Fragment, null, e('button', { className: 'qxsim-iconbtn', disabled: i === 0, title: t('上移'), onClick: () => move(i, -1) }, icon(ArrowUp)),
            e('button', { className: 'qxsim-iconbtn', disabled: i === rule.actions.length - 1, title: t('下移'), onClick: () => move(i, 1) }, icon(ArrowDown)),
            e('button', { className: 'qxsim-iconbtn', title: t('删除动作'), onClick: () => change({ actions: rule.actions.filter((_, j) => j !== i) }) }, icon(Trash2)))),
        e('div', { className: 'qxsim-node-body' }, action.kind === 'sendClientScriptSignal' ? sendAction(action, i) : variableAction(action, i)))),
      e('div', { className: 'qxsim-logic-actions-foot' }, kinds.map(actionLabel))))
  }
  return Graph
}
