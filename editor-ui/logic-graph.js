import { getLocale, t } from '../studio/i18n.js'
import { createTools } from './tools.js'
import { isList, isStruct, playerSaveDefs, typeName } from './logic-data.js'
import { defaultForType, dictValueSchema, MAX_LIST_LENGTH } from '../server/variables.js'
import { paramLabel, signalDefault } from './logic-signals.js'
import { callbackEvents, contentForTemplate, createCenterNodes, defaultResultRef, isCallbackEvent, resultRef, resultSpecs, templateLabel } from './logic-center-nodes.js'
import { PLAYER_SLOTS, mirrorEntryName } from '../server/index.js'
import { activeMirrorTemplate } from '../server/mirror-center.js'
import { ArrowDown, ArrowUp, ArrowUpRight, Box, Braces, Cable, ListOrdered, Plus, Radio, Trash2, Variable, Zap } from 'lucide'

const eventLabels = { signal: '监听信号', entityCreated: '实体创建时', customVariableChanged: '自定义变量变化时',
  ...Object.fromEntries(Object.entries(callbackEvents).map(([event, node]) => [event, node.label])) }
const actions = { setCustomVariable: '设置自定义变量', modifyStruct: '修改结构体', sendClientScriptSignal: '发送客户端脚本信号',
  ...Object.fromEntries(Object.values(callbackEvents).map(node => [node.action, node.actionLabel])) }
const isChange = rule => rule.event === 'customVariableChanged'
const isCreation = rule => rule.event === 'entityCreated'
const isCallback = rule => isCallbackEvent(rule.event)
const isSignal = rule => (rule.event || 'signal') === 'signal'
export const ruleFolder = rule => rule.entityType
export const eventName = rule => t(eventLabels[rule.event || 'signal'])
export function ruleName(rule) {
  if (isCreation(rule)) return entityLabel(rule.entityType)
  if (isChange(rule) && rule.name) return `${rule.entityType} · ${rule.name}`
  if (isCallback(rule) && rule.eventName) return `${rule.entityType} · ${rule.eventName.trim()}`
  return (isSignal(rule) && rule.signalName) || eventName(rule)
}

function entityLabel(id) {
  if (id === 'Level') return t('Level 关卡')
  if (id === 'PlayerSelf') return t('PlayerSelf 当前玩家')
  if (id === 'AllPlayers') return t('AllPlayers 全部玩家')
  return t('Player{0} 玩家{0}', id.slice(6))
}
function valueKind(value) {
  if (value?.fromPlayer) return value.fromPlayer.field
  if (value?.makeStruct) return 'makeStruct'
  if (value?.fromVariable) return 'variable'
  if (value?.fromResult) return 'result'
  if (value?.fromEvent) return value.fromEvent
  return value?.fromSignalParam !== undefined ? 'param' : 'literal'
}
function parseValue(text) {
  const raw = text.trim()
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return raw }
}
export function newRule(event) {
  return { id: `${event}-${Date.now().toString(36)}`, enabled: true, event, entityType: 'PlayerSelf', signalName: '', name: '', eventName: '',
    actions: [{ kind: 'setCustomVariable', entityType: 'PlayerSelf', name: '', value: 0 }] }
}
const integer = (value, fallback = 0) => value === '' || value === null || value === undefined ? fallback
  : Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback
const text = value => typeof value === 'string' ? value.trim() : ''
const plainContent = value => {
  try { return JSON.parse(JSON.stringify(value && typeof value === 'object' && !Array.isArray(value) ? value : {})) } catch { return {} }
}
function saveAction(action) {
  if (action.kind === 'sendClientScriptSignal') return { ...action, signalName: text(action.signalName) }
  if (action.kind === 'requestMirrors') {
    const mode = ['random', 'range', 'players'].includes(action.mode) ? action.mode : 'random'
    const next = { kind: action.kind, eventName: text(action.eventName), mode }
    if (mode === 'random' || mode === 'range') next.count = Math.min(1000, Math.max(1, integer(action.count, 1)))
    if (mode === 'range') {
      next.min = integer(action.min, 0)
      next.max = integer(action.max, next.min)
    }
    if (mode === 'players') next.credentials = action.credentials && !Array.isArray(action.credentials) ? action.credentials : [...new Set((Array.isArray(action.credentials) ? action.credentials : [])
      .filter(item => typeof item === 'string' && item.trim()))]
    return next
  }
  if (action.kind === 'sendNotification') {
    return { kind: action.kind, eventName: text(action.eventName), from: text(action.from) || 'PlayerSelf',
      to: typeof action.to === 'object' ? action.to : text(action.to), configId: integer(action.configId, 0),
      ...(action.contentSource ? { contentSource: action.contentSource } : { content: plainContent(action.content) }) }
  }
  if (action.kind === 'requestPlayerNicknames') return { kind: action.kind, eventName: text(action.eventName), credentials: action.credentials }
  if (action.kind === 'requestFriendCredentials') return { kind: action.kind, eventName: text(action.eventName), to: text(action.to) }
  if (action.kind === 'requestNotifications') {
    return { kind: action.kind, eventName: text(action.eventName), to: text(action.to), configId: integer(action.configId, 0) }
  }
  const next = { ...action }
  if (!next.variableType) delete next.variableType
  if (next.notify !== false) delete next.notify
  return next
}
export function saveRule(rule) {
  const { event, entityType } = rule
  const trigger = isSignal(rule) ? { entityType, signalName: text(rule.signalName) }
    : isChange(rule) ? { event, entityType, name: rule.name }
      : isCallback(rule) ? { event, entityType, ...(event === 'notificationsReceived' && rule.struct ? { struct: rule.struct } : { eventName: text(rule.eventName) }) }
        : { event, entityType }
  return { id: rule.id, ...(rule.enabled === false ? { enabled: false } : {}), ...trigger, actions: rule.actions.map(saveAction) }
}

export function createGraph(React, { Field, Numeric, TypeSelect, Switch, DefaultInput }) {
  const e = React.createElement
  const { icon } = createTools(React)
  const Center = createCenterNodes(React, { Field, Numeric, Switch })
  const option = (value, label) => e('option', { key: value, value }, label)
  function Entity({ value, label, onChange, choices, selfLabel }) {
    return e('select', { value, 'aria-label': label, onChange: event => onChange(event.target.value) },
      !choices.includes(value) && value && value !== 'PlayerSelf' && e('option', { value, disabled: true }, `${entityLabel(value)} · ${t('未参局')}`),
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
  function DictKey({ spec, value, onChange, label, valuePort }) {
    const keys = Object.keys(spec.default || {})
    const id = React.useId()
    return e('div', { className: 'qxsim-logic-fields wide' },
      e(Field, { label }, e('select', { 'aria-label': label, value: value === undefined ? 'whole' : typeof value === 'object' ? 'connected' : 'key',
        onChange: event => onChange(event.target.value === 'connected' ? { fromPlayer: { entityType: 'Player1', field: 'credential' } }
          : event.target.value === 'key' ? keys[0] ?? (['String', 'PlayerCredential'].includes(spec.keyType) ? '' : '0') : undefined) },
      option('whole', t('整个字典')), option('key', t('指定键')), spec.keyType === 'PlayerCredential' && option('connected', t('连接目标玩家凭证')))),
      typeof value === 'object' ? valuePort(value, onChange, t('字典键'), { type: 'PlayerCredential' }) : value !== undefined && e(Field, { label: `${t('字典键')} · ${typeName(spec.keyType)}` },
        e('input', { type: 'text', list: id, 'aria-label': t('字典键'), value, onChange: event => onChange(event.target.value) }),
        e('datalist', { id }, keys.map(key => option(key, key)))))
  }
  function ResultChain({ event, value, onValue, vars, center, struct }) {
    const specs = resultSpecs(event)
    const spec = specs.find(item => item.name === value.fromResult) || specs[0]
    if (!spec) return null
    return e('div', { className: 'qxsim-query-chain' },
      e(NodeLabel, { title: t('回调结果'), glyph: Cable }),
      e('div', { className: 'qxsim-logic-fields' },
        e(Field, { label: t('结果字段') }, e('select', { value: spec.name, 'aria-label': t('结果字段'),
          onChange: input => onValue(resultRef(input.target.value)) },
        specs.map(item => option(item.name, `${t(item.label)} · ${typeName(item.type)}`)))),
        spec.name === 'mirrors' && e(MirrorResult, { value, onChange: onValue, vars, center }),
        spec.name === 'contents' && e(ContentsResult, { value, onValue, vars, center, struct }),
        spec.name === 'credentials' && e(ListResult, { value, onValue, label: t('读取凭证') }),
        spec.name === 'senders' && e(ListResult, { value, onValue, label: t('读取发送者') })))
  }
  function MirrorResult({ value, onChange, vars, center }) {
    const entries = activeMirrorTemplate(center)?.entries || []
    const indexed = value.index !== undefined
    const mode = !indexed ? 'whole' : value.field === 'key' && value.entry === undefined ? 'key'
      : value.field || value.entry !== undefined || value.row !== undefined ? 'row' : 'record'
    const index = value.index ?? 0
    const entry = value.entry === undefined ? entries[0] : entries.find(item => item.index === value.entry)
    const schema = entry && vars.saveStructs.find(item => item.name === entry.struct)
    const fields = schema?.fields || []
    const rowField = mode === 'row' && value.field ? value.field : fields[0]?.name || ''
    function setMode(next) {
      if (next === 'whole') return onChange({ fromResult: 'mirrors' })
      if (next === 'record') return onChange({ fromResult: 'mirrors', index })
      if (next === 'key') return onChange({ fromResult: 'mirrors', index, field: 'key' })
      onChange({ fromResult: 'mirrors', index, entry: value.entry ?? entries[0]?.index ?? 2, row: value.row ?? 0, field: rowField })
    }
    function pickEntry(nextIndex) {
      const nextEntry = entries.find(item => item.index === nextIndex)
      const nextFields = nextEntry && vars.saveStructs.find(item => item.name === nextEntry.struct)?.fields || []
      onChange({ ...value, entry: nextIndex, field: nextFields.some(item => item.name === value.field) ? value.field : nextFields[0]?.name || '' })
    }
    return e(React.Fragment, null,
      e(Field, { label: t('读取范围') }, e('select', { value: indexed ? 'player' : 'whole', 'aria-label': t('读取范围'),
        onChange: input => setMode(input.target.value === 'whole' ? 'whole' : 'record') },
      option('whole', t('整个字典')), option('player', t('指定玩家')))),
      indexed && e(Field, { label: t('玩家序号') }, e(Numeric, { label: t('玩家序号'), min: 0, value: index, onChange: next => onChange({ ...value, index: next }) })),
      indexed && e(Field, { label: t('读取内容') }, e('select', { value: mode, 'aria-label': t('读取内容'),
        onChange: input => setMode(input.target.value) },
      option('record', t('整条镜像（主键与数据行）')), option('key', t('镜像主键')), option('row', t('指定数据行成员')))),
      mode === 'row' && (entries.length ? e(Field, { label: t('条目序号') },
        e('select', { value: String(entry?.index ?? ''), 'aria-label': t('条目序号'), onChange: input => pickEntry(Number(input.target.value)) },
          !entry && option('', `${value.entry} · ${t('不兼容')}`),
          entries.map(item => option(String(item.index), `${item.index} · ${mirrorEntryName(item)} · ${item.struct} · ${t`${item.maxRows} 行`}`)))) :
        e(Field, { label: t('条目序号') }, e(Numeric, { label: t('条目序号'), min: 2, value: value.entry ?? 2, onChange: entry => onChange({ ...value, entry }) }))),
      mode === 'row' && e(Field, { label: t('行序号') }, e(Numeric, { label: t('行序号'), min: 0, value: value.row ?? 0, onChange: row => onChange({ ...value, row }) })),
      mode === 'row' && e(Field, { label: t('成员名') }, fields.length
        ? e('select', { value: rowField, 'aria-label': t('成员名'), onChange: input => onChange({ ...value, field: input.target.value }) },
          !fields.some(item => item.name === rowField) && option(rowField, `${rowField} · ${t('不兼容')}`),
          fields.map(item => option(item.name, `${item.name} · ${typeName(item.type)}`)))
        : e('input', { type: 'text', value: rowField, 'aria-label': t('成员名'), onChange: input => onChange({ ...value, field: input.target.value }) })))
  }
  function ContentsResult({ value, onValue, vars, center, struct }) {
    const templates = (center?.notificationTemplates || []).filter(item => !struct || item.struct === struct)
    const fieldsOf = template => template ? vars.structs.find(item => item.name === template.struct)?.fields || [] : []
    const initial = templates.find(template => fieldsOf(template).some(field => field.name === value.field)) || templates[0]
    const [templateId, setTemplateId] = React.useState(initial?.id ?? 0)
    const ids = templates.map(item => item.id).join(',')
    React.useEffect(() => { if (!templates.some(item => item.id === templateId)) setTemplateId(templates[0]?.id ?? 0) }, [ids, templateId])
    const template = templates.find(item => item.id === templateId) || templates[0]
    const fields = fieldsOf(template)
    const item = value.index !== undefined
    const fieldName = value.field || fields[0]?.name || ''
    function setItem(on) {
      if (!on) return onValue({ fromResult: 'contents' })
      onValue({ fromResult: 'contents', index: value.index ?? 0, field: fieldName })
    }
    function pickTemplate(id) {
      setTemplateId(id)
      const nextFields = fieldsOf(templates.find(item => item.id === id))
      onValue({ fromResult: 'contents', index: value.index ?? 0, field: nextFields[0]?.name || '' })
    }
    return e(React.Fragment, null,
      e(Field, { label: t('读取范围') }, e('select', { value: item ? 'item' : 'whole', 'aria-label': t('读取范围'),
        onChange: input => setItem(input.target.value === 'item') },
      option('whole', t('整个列表')), option('item', t('指定通知')))),
      item && e(Field, { label: t('通知序号') }, e(Numeric, { label: t('通知序号'), min: 0, value: value.index ?? 0, onChange: index => onValue({ ...value, field: fieldName, index }) })),
      item && !struct && templates.length > 0 && e(Field, { label: t('通知模板') }, e('select', { value: String(template?.id ?? ''), 'aria-label': t('通知模板'),
        onChange: input => pickTemplate(Number(input.target.value)) },
      templates.map(row => option(String(row.id), templateLabel(row))))),
      item && e(Field, { label: t('成员名') }, fields.length
        ? e('select', { value: value.field ?? '', 'aria-label': t('成员名'), onChange: input => onValue({ ...value, field: input.target.value }) },
          fields.map(field => option(field.name, `${field.name} · ${typeName(field.type)}`)))
        : e('input', { type: 'text', value: value.field ?? '', 'aria-label': t('成员名'), placeholder: 'Text', onChange: input => onValue({ ...value, field: input.target.value }) })))
  }
  function ListResult({ value, onValue, label }) {
    const indexed = value.index !== undefined
    return e(React.Fragment, null,
      e(Field, { label }, e('select', { value: indexed ? 'item' : 'whole', 'aria-label': label,
        onChange: input => onValue(input.target.value === 'item' ? { fromResult: value.fromResult, index: 0 } : { fromResult: value.fromResult }) },
      option('whole', t('整个列表')), option('item', t('第几项')))),
      indexed && e(Field, { label: t('项序号') }, e(Numeric, { label: t('项序号'), min: 0, value: value.index, onChange: index => onValue({ ...value, index }) })))
  }
  function GraphView({ rule, ruleIndex, active, vars, signalSchemas, playerCount, center, mirror, openCenter, openSignals, onChange }) {
    const schema = isSignal(rule) && signalSchemas.find(item => item.name === rule.signalName)
    const levelOnly = rule.entityType === 'Level'
    const credential = center?.players?.[0]?.credential || ''
    const participants = center?.players?.filter(player => player.seat && player.seat <= playerCount) || []
    const actor = participants[0]?.credential || ''
    const seats = PLAYER_SLOTS.slice(0, playerCount)
    const entities = ['PlayerSelf', 'Level', ...seats]
    const targets = ['PlayerSelf', 'AllPlayers', ...seats]
    const choices = levelOnly ? entities.slice(1) : entities
    const specs = [...vars.defs.map(def => def.struct ? { ...def, fields: vars.structs.find(item => item.name === def.struct)?.fields || [] } : def), ...playerSaveDefs(vars, true)]
    if (mirror) specs.push(mirror)
    const available = entity => specs.filter(def => def.entityType === (entity === 'Level' ? 'Level' : 'PlayerSelf'))
    const find = ref => available(ref.entityType).find(item => item.name === ref.name)
    const matching = available(rule.entityType)
    const eventSpec = isChange(rule) && find(rule)
    const scalarEvent = isChange(rule) && !isList(eventSpec?.type) && !['Struct', 'Dict'].includes(eventSpec?.type)
    const change = fields => onChange({ ...rule, ...fields })
    const replace = (i, next) => change({ actions: rule.actions.map((action, j) => i === j ? next : action) })
    const isActive = def => !def.template || def.template === vars.activeTemplateIndex
    const variableType = def => def.struct ? `${typeName(def.type)} · ${def.struct}` : typeName(def.type)
    const variableOptions = defs => [option('', t('选择变量')), ...defs.map(def =>
      e('option', { key: def.name, value: def.name, disabled: !isActive(def) }, `${def.name} · ${variableType(def)}${isActive(def) ? '' : ` · ${t('未启用')}`}`))]
    function setEvent(event, entityType = rule.entityType) {
      const updated = rule.actions.map(action => {
        const source = entityType === 'Level' ? 'Level' : 'PlayerSelf'
        const clean = value => {
          if (value?.makeStruct) return { makeStruct: Object.fromEntries(Object.entries(value.makeStruct).map(([key, input]) => [key, clean(input)])) }
          if ((event !== 'signal' && value?.fromSignalParam !== undefined) || (event !== 'customVariableChanged' && value?.fromEvent)) return 0
          if (value?.fromResult && (event !== rule.event || !isCallbackEvent(event))) return 0
          if (source === 'Level' && value?.fromPlayer?.entityType === 'PlayerSelf') return { fromPlayer: { ...value.fromPlayer, entityType: 'Player1' } }
          if (value?.fromVariable) {
            const ref = { ...value.fromVariable }
            if (ref.entityType === 'PlayerSelf' && source === 'Level') ref.entityType = 'Level'
            if (ref.key !== undefined) ref.key = clean(ref.key)
            return { fromVariable: ref }
          }
          return value
        }
        action = { ...action }
        for (const key of ['key', 'credentials', 'to', 'contentSource']) {
          if (Object.hasOwn(action, key)) action[key] = clean(action[key])
        }
        if (source === 'Level' && action.kind === 'sendNotification' && action.from === 'PlayerSelf') action.from = actor
        if (source === 'Level' && ['requestNotifications', 'requestFriendCredentials'].includes(action.kind) && action.to === 'PlayerSelf') action.to = actor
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
      if (kind === 'requestMirrors') return { kind, eventName: '', mode: 'random', count: 1, min: 0, max: 0 }
      if (kind === 'requestPlayerNicknames') return { kind, eventName: '', credentials: credential ? [credential] : [] }
      if (kind === 'requestFriendCredentials') return { kind, eventName: '', to: levelOnly ? actor : 'PlayerSelf' }
      const template = center?.notificationTemplates?.[0]
      if (kind === 'sendNotification') {
        return { kind, eventName: '', from: levelOnly ? actor : 'PlayerSelf', to: credential, configId: template?.id ?? 0,
          content: contentForTemplate(template, vars) }
      }
      if (kind === 'requestNotifications') return { kind, eventName: '', to: levelOnly ? actor : 'PlayerSelf', configId: template?.id ?? 0 }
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
          e(Entity, { label: t('读取实体'), value: ref.entityType, choices, onChange: entityType => update({ entityType, name: available(entityType).find(isActive)?.name || '' }) }),
          e('select', { value: ref.name, 'aria-label': t`${label}读取变量`, onChange: event => update({ entityType: ref.entityType, name: event.target.value }) }, variableOptions(available(ref.entityType)))),
        source?.type === 'Dict' && e(DictKey, { spec: source, valuePort, value: ref.key, label: t('字典取值'), onChange: key => update(key === undefined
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
        if (source === 'credential' || source === 'nickname') {
          onValue({ fromPlayer: { entityType: levelOnly ? 'Player1' : 'PlayerSelf', field: source } })
        } else if (source === 'variable') {
          const def = specs.find(item => isActive(item) && item.entityType === choices[0]) || specs.find(item => isActive(item) && choices.includes(item.entityType))
          onValue({ fromVariable: { entityType: def?.entityType || choices[0], name: def?.name || '' } })
        } else if (source === 'param') {
          const param = schema?.params?.find(row => row.type === target?.type) || schema?.params?.[0]
          onValue({ fromSignalParam: param?.name ?? 0 })
        } else if (source === 'result') onValue(defaultResultRef(rule.event, target))
        else if (source === 'default') onValue(undefined)
        else if (source === 'literal') onValue(target ? defaultForType(target.type) : 0)
        else if (source === 'makeStruct') onValue({ makeStruct: {} })
        else onValue({ fromEvent: source })
      }
      return e('div', { className: 'qxsim-input-port wide' },
        e(Field, { label }, e('select', { value: kind, 'aria-label': t`${label}来源`, onChange: changeSource },
          optional && option('default', t('默认值')),
          option('literal', t('字面量（JSON）')), isSignal(rule) && (!schema || schema.params.length || kind === 'param') ? option('param', t('引用监听信号参数')) : null,
          isCallback(rule) && option('result', t('引用回调结果')),
          option('variable', t('获取自定义变量')),
          (!target || target.type === 'PlayerCredential' || kind === 'credential') && option('credential', t('获取目标玩家凭证')),
          (!target || target.type === 'String' || kind === 'nickname') && option('nickname', t('获取玩家昵称')),
          (target?.type === 'Struct' || kind === 'makeStruct') && option('makeStruct', t('拼装结构体')),
          scalarEvent && option('before', t('变化前值')), scalarEvent && option('after', t('变化后值')))),
        kind === 'param' && (schema ? e(Field, { label: t('参数名') },
          e('select', { 'aria-label': t`${label}参数名`, value: paramName ?? '', onChange: event => onValue({ fromSignalParam: event.target.value }) },
            !schema.params.some(param => param.name === paramName) && option(paramName ?? '', t('选择参数')),
            schema.params.map(param => option(param.name, paramLabel(param))))) :
          e(Field, { label: t('参数序号') }, e(Numeric, { label: t`${label}参数序号`, min: 0, value: value.fromSignalParam, onChange: fromSignalParam => onValue({ fromSignalParam }) }))),
        kind === 'literal' && e(Literal, { label, value, onChange: onValue }),
        value?.fromPlayer && e(Field, { label: t('目标玩家') }, e(Entity, { choices: choices.filter(id => id !== 'Level'), label: t('目标玩家'), value: value.fromPlayer.entityType,
          onChange: entityType => onValue({ fromPlayer: { ...value.fromPlayer, entityType } }) })),
        kind === 'default' && e('code', { className: 'qxsim-logic-target' }, JSON.stringify(target.default ?? defaultForType(target.type))),
        kind === 'makeStruct' && assemble(value.makeStruct, onValue, target),
        kind === 'result' && e(ResultChain, { event: rule.event, value, onValue, vars, center, struct: rule.struct }),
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
        e(Field, { label: t('目标实体') }, e(Entity, { value: action.entityType, label: t('目标实体'), choices, onChange: et => pick(et, modify ? available(et).find(item => isActive(item) && isStruct(item.type))?.name || '' : action.name) })),
        e(Field, { label: t('变量名') }, modify ? e('select', { value: action.name, 'aria-label': t('目标结构体'), onChange: event => pick(action.entityType, event.target.value) }, variableOptions(allowed)) :
          e(React.Fragment, null, e('input', { type: 'text', list: listId, 'aria-label': t('变量名'), placeholder: 'Gold', value: action.name, onChange: event => pick(action.entityType, event.target.value) }),
            e('datalist', { id: listId }, allowed.filter(isActive).map(def => e('option', { key: def.name, value: def.name, label: variableType(def) }))))),
        !modify && e(Field, { label: t('变量类型（可选）') }, spec ? e('div', { className: 'qxsim-logic-target' }, variableType(spec)) :
          e(TypeSelect, { value: action.variableType || '', label: t('变量类型（可选）'), emptyLabel: t('不指定（动态）'), onChange: variableType => update({ variableType }) })),
        !modify && e(Switch, { label: t('是否触发事件'), checked: action.notify !== false, onChange: notify => update({ notify }) }),
        !modify && spec?.type === 'Dict' && e(DictKey, { spec, valuePort, value: action.key, label: t('写入位置'), onChange: key => {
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
        e(Field, { label: t('发送目标') }, e(Entity, { choices: levelOnly ? targets.slice(1) : targets, label: t('发送目标'), value: action.target, onChange: target => update({ target }) })),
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
        e('div', { className: 'qxsim-node-bar' }, icon(isCreation(rule) ? Box : isChange(rule) ? Variable : isCallback(rule) ? Cable : Radio), t('事件节点'),
          e(Switch, { label: t`启用规则 ${ruleIndex + 1}`, checked: rule.enabled !== false, onChange: enabled => change({ enabled }) })),
        e('div', { className: 'qxsim-node-body' },
          e(Field, { label: t('触发事件') }, e('select', { value: rule.event, 'aria-label': t`规则 ${ruleIndex + 1} 触发事件`, onChange: event => setEvent(event.target.value) }, Object.keys(eventLabels).map(key => option(key, t(eventLabels[key]))))),
          e(Field, { label: t('挂载实体') }, e(Entity, { value: rule.entityType, choices: entities, selfLabel: t('玩家实体'), label: t`规则 ${ruleIndex + 1} 挂载实体`,
            onChange: entityType => setEvent(rule.event, entityType) })),
          isSignal(rule) && e(SignalField, { name: rule.signalName, schemas: signalSchemas, listen: true, openSignals, onSelect: signalName => change({ signalName }) }),
          isChange(rule) && e(Field, { label: t('变量名') }, e('select', { value: rule.name, 'aria-label': t('监听变量'), onChange: event => change({ name: event.target.value }) }, variableOptions(matching))),
          isCallback(rule) && !(rule.event === 'notificationsReceived' && rule.struct) && e(Center.EventName, { value: rule.eventName,
            placeholder: rule.event === 'notificationSent' ? 'Sent' : rule.event === 'notificationsReceived' ? 'Inbox' : 'Mirror',
            hint: t('同实体、同事件名匹配。'), onChange: eventName => change({ eventName }) }),
          rule.event === 'notificationsReceived' && e(Field, { label: t('通知内容结构体') },
            e('select', { value: rule.struct || '', 'aria-label': t('通知内容结构体'), onChange: event => change({ struct: event.target.value }) },
              option('', t('按请求模板匹配')), [...new Set(center?.notificationTemplates?.map(item => item.struct))].map(name => option(name, name)))),
          isCallback(rule) ? resultSpecs(rule.event).map(result =>
            e('div', { key: result.name, className: 'qxsim-output-pin' }, icon(Cable, 14), `${t(result.label)} · ${typeName(result.type)}`)) :
            schema ? schema.params.map(param => e('div', { key: param.name, className: 'qxsim-output-pin' }, icon(Cable, 14), paramLabel(param))) :
              e('div', { className: 'qxsim-output-pin' }, icon(Cable, 14), isSignal(rule) ? t('信号参数') : t('事件源实体')),
          scalarEvent && e('div', { className: 'qxsim-output-pin' }, t('变化前值'), ' / ', t('变化后值')),
          isCallback(rule) && e(Center.CenterHint, { openCenter, text: center
            ? t`中心：${(center.players || []).length} 名玩家 · ${(center.notificationTemplates || []).length} 个模板`
            : t('尚未连接镜像与通知中心') }))),
      e('div', { className: 'qxsim-action-flow' }, rule.actions.map((action, i) => {
        const update = patch => replace(i, { ...action, ...patch })
        const body = action.kind === 'sendClientScriptSignal' ? sendAction(action, i)
          : action.kind === 'requestPlayerNicknames' || action.kind === 'requestFriendCredentials' ? e('div', { className: 'qxsim-logic-fields' },
              e(Center.EventName, { value: action.eventName, placeholder: 'Players', onChange: eventName => update({ eventName }) }),
              action.kind === 'requestPlayerNicknames' ? e(Center.CredentialList, { action, onChange: update, center, openCenter, valuePort })
                : e(React.Fragment, null, e(Center.PlayerSelect, { label: t('目标玩家'), value: action.to, center: { players: participants }, allowSelf: !levelOnly, onChange: to => update({ to }) }),
                  e('small', { className: 'qxsim-muted' }, t('试玩中无法获取拥有存档数据的好友凭证。'))))
          : action.kind === 'requestMirrors' ? e(Center.RequestMirrors, { action, onChange: update, center, openCenter, valuePort })
            : action.kind === 'sendNotification' ? e(Center.SendNotification, { action, onChange: update, center, participants, openCenter, vars, DefaultInput, allowSelf: !levelOnly, valuePort })
              : action.kind === 'requestNotifications' ? e(Center.RequestNotifications, { action, onChange: update, center, participants, openCenter, allowSelf: !levelOnly })
                : variableAction(action, i)
        return e('div', { className: 'qxsim-logic-action', key: i },
          e('div', { className: 'qxsim-node-bar' }, icon(Zap), e('select', { value: action.kind, 'aria-label': t`规则 ${ruleIndex + 1} 动作 ${i + 1} 类型`, onChange: event => replace(i, newAction(event.target.value)) }, kinds.map(kind => option(kind, t(actions[kind])))),
            rule.actions.length > 1 && e(React.Fragment, null, e('button', { className: 'qxsim-iconbtn', disabled: i === 0, title: t('上移'), onClick: () => move(i, -1) }, icon(ArrowUp)),
              e('button', { className: 'qxsim-iconbtn', disabled: i === rule.actions.length - 1, title: t('下移'), onClick: () => move(i, 1) }, icon(ArrowDown)),
              e('button', { className: 'qxsim-iconbtn', title: t('删除动作'), onClick: () => change({ actions: rule.actions.filter((_, j) => j !== i) }) }, icon(Trash2)))),
          e('div', { className: 'qxsim-node-body' }, body))
      })),
      e('div', { className: 'qxsim-logic-actions-foot' }, kinds.map(actionLabel)))
  }
  const memoize = typeof React.memo === 'function' ? React.memo : (fn => fn)
  const MemoGraph = memoize(GraphView, (prev, next) =>
    !prev.active && !next.active
    && prev.rule === next.rule
    && prev.ruleIndex === next.ruleIndex
    && prev.playerCount === next.playerCount
    && prev.locale === next.locale,
  )
  function Graph(props) {
    const latest = React.useRef(props)
    latest.current = props
    const onChange = React.useCallback(value => latest.current.onChange(value), [])
    const openCenter = React.useCallback(() => latest.current.openCenter(), [])
    const openSignals = React.useCallback(() => latest.current.openSignals(), [])
    return e(MemoGraph, { ...props, locale: getLocale(), onChange, openCenter, openSignals })
  }
  return Graph
}
