import { t } from '../studio/i18n.js'
import { defaultForType } from '../server/variables.js'
import { activeMirrorTemplate } from '../server/mirror-center.js'
import { MIRROR_VARIABLE_NAME } from '../server/index.js'
import { typeName } from './logic-data.js'
import { createTools } from './tools.js'
import { ArrowUpRight } from 'lucide'

// Mirror/notification callbacks pair with one request action by entity + event name.
export const callbackEvents = {
  mirrorReceived: { label: '镜像存档获取时', action: 'requestMirrors', actionLabel: '请求镜像存档' },
  notificationSent: { label: '通知发送结果获取时', action: 'sendNotification', actionLabel: '请求向玩家发送通知' },
  notificationsReceived: { label: '玩家通知获取时', action: 'requestNotifications', actionLabel: '请求玩家通知' },
  playerNicknamesReceived: { label: '玩家昵称获取时', action: 'requestPlayerNicknames', actionLabel: '请求玩家昵称' },
  friendCredentialsReceived: { label: '拥有存档数据的好友的玩家凭证获取时', action: 'requestFriendCredentials', actionLabel: '请求拥有存档数据的好友的玩家凭证' },
}
export const isCallbackEvent = event => Object.hasOwn(callbackEvents, event)
export const callbackOfAction = kind => Object.keys(callbackEvents).find(event => callbackEvents[event].action === kind)

const resultFields = {
  mirrorReceived: [
    { name: 'success', type: 'Bool', label: '是否成功' },
    { name: 'eventName', type: 'String', label: '回调事件名' },
    { name: 'count', type: 'Int', label: '镜像数量' },
    { name: 'credentials', type: 'PlayerCredentialList', label: '镜像玩家凭证' },
    { name: 'mirrors', type: 'Dict', label: '镜像字典' },
  ],
  notificationSent: [
    { name: 'success', type: 'Bool', label: '是否成功' },
    { name: 'eventName', type: 'String', label: '回调事件名' },
    { name: 'configId', type: 'ConfigId', label: '通知模板ID' },
  ],
  notificationsReceived: [
    { name: 'success', type: 'Bool', label: '是否成功' },
    { name: 'eventName', type: 'String', label: '回调事件名' },
    { name: 'configId', type: 'ConfigId', label: '通知模板ID' },
    { name: 'count', type: 'Int', label: '通知数量' },
    { name: 'contents', type: 'StructList', label: '通知内容' },
    { name: 'senders', type: 'PlayerCredentialList', label: '发送者凭证' },
    { name: 'recipient', type: 'Entity', label: '获取通知的玩家实体' },
  ],
  playerNicknamesReceived: [{ name: 'nicknames', type: 'Dict', label: '玩家昵称字典' }],
  friendCredentialsReceived: [{ name: 'credentials', type: 'PlayerCredentialList', label: '玩家凭证列表' }],
}
for (const fields of Object.values(resultFields)) {
  if (!fields.some(field => field.name === 'success')) fields.unshift(
    { name: 'success', type: 'Bool', label: '是否成功' }, { name: 'eventName', type: 'String', label: '回调事件名' })
  fields.push({ name: 'status', type: 'String', label: '请求结果' })
}
export const resultSpecs = event => resultFields[event] || []
export const resultRef = name => ({ fromResult: name })

// Pick a result field that fits the value port being filled.
export function defaultResultRef(event, target) {
  if (event === 'mirrorReceived' && target?.type === 'Struct' && target.name === MIRROR_VARIABLE_NAME) {
    return { fromResult: 'mirrors', index: 0 }
  }
  const fields = resultSpecs(event)
  const prefer = {
    Bool: ['success'], Int: ['count', 'configId'], Float: ['count', 'configId'], Faction: ['count', 'configId'],
    String: ['eventName'], ConfigId: ['configId'], StringList: ['credentials', 'senders'],
    PlayerCredential: ['credentials', 'senders'], PlayerCredentialList: ['credentials', 'senders'],
    StructList: ['contents'], Dict: ['mirrors', 'nicknames'], Entity: ['recipient'],
  }[target?.type] || []
  const field = prefer.map(name => fields.find(item => item.name === name)).find(Boolean) || fields[0]
  if (target?.type === 'PlayerCredential' && field?.type === 'PlayerCredentialList') return { fromResult: field.name, index: 0 }
  return field ? resultRef(field.name) : { fromResult: 'success' }
}

export function playerLabel(player) {
  const credential = player.credential
  const name = player.nickname && player.nickname !== credential ? `${player.nickname}（${credential}）` : credential
  return player.seat === undefined || player.seat === null ? name : `${name} · ${t`座位 ${player.seat}`}`
}

export function templateLabel(template) {
  return `${template.name} · ${t('配置ID')} ${template.id} · ${template.struct}`
}

export function contentForTemplate(template, vars) {
  const schema = template && vars.structs.find(item => item.name === template.struct)
  return Object.fromEntries((schema?.fields || []).map(field => [field.name, field.default ?? defaultForType(field.type)]))
}

export function createCenterNodes(React, { Field, Numeric, Switch }) {
  const e = React.createElement
  const { icon } = createTools(React)
  const option = (value, label) => e('option', { key: value, value }, label)

  function CenterHint({ text, openCenter }) {
    return e('div', { className: 'qxsim-query-route wide' },
      e('small', { className: 'qxsim-muted' }, text),
      openCenter && e('button', { className: 'qxsim-action', type: 'button', onClick: openCenter },
        icon(ArrowUpRight, 14), t('镜像存档中心')))
  }
  function EventName({ value, onChange, hint, placeholder }) {
    return e(Field, { label: t('回调事件名'), wide: true },
      e('input', { type: 'text', value: value || '', placeholder, spellCheck: false, 'aria-label': t('回调事件名'),
        onChange: event => onChange(event.target.value) }),
      hint && e('small', { className: 'qxsim-muted' }, hint))
  }
  function PlayerSelect({ label, value, onChange, center, allowSelf = false, selfLabel }) {
    const players = center?.players || []
    const known = value === 'PlayerSelf' || players.some(player => player.credential === value)
    return e(Field, { label },
      e('select', { value: value || '', 'aria-label': label, disabled: !allowSelf && !players.length, onChange: event => onChange(event.target.value) },
        allowSelf && option('PlayerSelf', selfLabel || t('当前玩家（PlayerSelf）')),
        !allowSelf && !value && option('', players.length ? t('选择玩家') : t('暂无玩家')),
        value && !known && option(value, `${value} · ${t('不在中心')}`),
        players.map(player => option(player.credential, playerLabel(player)))))
  }
  function PlayerChecks({ value, onChange, center, openCenter }) {
    const players = center?.players || []
    const mirrored = new Set((activeMirrorTemplate(center)?.mirrors || []).map(item => item.credential))
    const selected = Array.isArray(value) ? value : []
    if (!players.length) return e(CenterHint, { text: t('中心还没有玩家。'), openCenter })
    const toggle = (credential, checked) => onChange(checked
      ? [...selected.filter(item => item !== credential), credential]
      : selected.filter(item => item !== credential))
    return e(Field, { label: t('指定玩家'), wide: true },
      e('div', { className: 'qxsim-logic-fields' }, players.map(player => e(Switch, {
        key: player.credential,
        label: mirrored.has(player.credential) ? `${playerLabel(player)} · ${t('已有镜像')}` : playerLabel(player),
        checked: selected.includes(player.credential),
        onChange: checked => toggle(player.credential, checked),
      }))),
      e('small', { className: 'qxsim-muted' }, selected.length ? t`已选择 ${selected.length} 名玩家` : t('请选择至少一名玩家')))
  }
  function TemplateSelect({ value, onChange, center }) {
    const templates = center?.notificationTemplates || []
    const known = templates.some(item => item.id === value)
    return e(Field, { label: t('通知模板') },
      e('select', { value: String(value ?? ''), 'aria-label': t('通知模板'), disabled: !templates.length,
        onChange: event => onChange(Number(event.target.value)) },
        !templates.length && option('', t('暂无通知模板')),
        !known && value && option(String(value), `${t('配置ID')} ${value} · ${t('不在中心')}`),
        templates.map(template => option(String(template.id), templateLabel(template)))))
  }
  function CredentialList({ action, onChange, center, openCenter, valuePort }) {
    const dynamic = action.credentials && !Array.isArray(action.credentials)
    const update = credentials => onChange({ credentials })
    return e(React.Fragment, null,
      e(Switch, { label: t('连接凭证列表'), checked: !!dynamic, onChange: on => update(on ? { fromVariable: { entityType: 'Level', name: '' } } : []) }),
      dynamic ? valuePort(action.credentials, update, t('玩家凭证列表'), { type: 'PlayerCredentialList' })
        : e(PlayerChecks, { value: action.credentials, onChange: update, center, openCenter }))
  }
  function RequestMirrors({ action, onChange, center, openCenter, valuePort }) {
    const mode = action.mode || 'random'
    return e('div', { className: 'qxsim-logic-fields' },
      e(EventName, { value: action.eventName, placeholder: 'Mirror', onChange: eventName => onChange({ eventName }) }),
      e(Field, { label: t('获取方式') }, e('select', { value: mode, 'aria-label': t('获取方式'), onChange: event => onChange({ mode: event.target.value }) },
        option('random', t('随机获取')), option('range', t('主键范围')), option('players', t('指定玩家')))),
      (mode === 'random' || mode === 'range') && e(Field, { label: t('获取数量') },
        e(Numeric, { label: t('获取数量'), min: 1, max: 1000, value: action.count ?? 1, onChange: count => onChange({ count }) })),
      mode === 'range' && e(React.Fragment, null,
        e(Field, { label: t('主键最小值') }, e(Numeric, { label: t('主键最小值'), value: action.min ?? 0, onChange: min => onChange({ min }) })),
        e(Field, { label: t('主键最大值') }, e(Numeric, { label: t('主键最大值'), value: action.max ?? 0, onChange: max => onChange({ max }) }))),
      mode === 'players' && e(CredentialList, { action, onChange, center, openCenter, valuePort }))
  }
  function SendNotification({ action, onChange, center, participants, openCenter, vars, DefaultInput, allowSelf, valuePort }) {
    const players = center?.players || []
    const templates = center?.notificationTemplates || []
    const template = templates.find(item => item.id === action.configId)
    const schema = template && vars.structs.find(item => item.name === template.struct)
    const content = action.content && typeof action.content === 'object' && !Array.isArray(action.content) ? action.content : {}
    function pickTemplate(configId) {
      const nextTemplate = templates.find(item => item.id === configId)
      onChange({ configId, content: contentForTemplate(nextTemplate, vars), contentSource: undefined })
    }
    return e('div', { className: 'qxsim-logic-fields' },
      e(EventName, { value: action.eventName, placeholder: 'Sent', onChange: eventName => onChange({ eventName }) }),
      e(PlayerSelect, { label: t('发送者'), value: action.from, allowSelf, center: { players: participants }, onChange: from => onChange({ from }) }),
      e(Switch, { label: t('连接目标玩家凭证'), checked: typeof action.to === 'object', onChange: on => onChange({ to: on ? { fromPlayer: { entityType: allowSelf ? 'PlayerSelf' : 'Player1', field: 'credential' } } : players[0]?.credential || '' }) }),
      typeof action.to === 'object' ? valuePort(action.to, to => onChange({ to }), t('目标玩家凭证'), { type: 'PlayerCredential' })
        : e(PlayerSelect, { label: t('接收者'), value: action.to || '', center, onChange: to => onChange({ to }) }),
      e(TemplateSelect, { value: action.configId, onChange: pickTemplate, center }),
      !players.length && e(CenterHint, { text: t('中心还没有玩家。'), openCenter }),
      !templates.length && e(CenterHint, { text: t('中心还没有通知模板。'), openCenter }),
      template && !schema && e(CenterHint, { text: t`找不到通知结构体 ${template.struct}，请先在基础结构体里创建。` }),
      schema && e(Switch, { label: t('连接通知结构体'), checked: !!action.contentSource, onChange: on => onChange({ contentSource: on ? { makeStruct: {} } : undefined }) }),
      schema && action.contentSource && valuePort(action.contentSource, contentSource => onChange({ contentSource }), t('通知内容'), { type: 'Struct', struct: schema.name, fields: schema.fields }),
      template && schema && !action.contentSource && e('div', { className: 'wide' },
        e('div', { className: 'qxsim-query-route' }, e('strong', null, t('通知内容')), e('small', { className: 'qxsim-muted' }, template.struct)),
        e('div', { className: 'qxsim-logic-fields' }, schema.fields.map(field => e(Field, { key: field.name, label: `${field.name} · ${typeName(field.type)}` },
          e(DefaultInput, { spec: { ...field, default: content[field.name] ?? field.default }, label: `${t('通知内容')} ${field.name}`,
            onChange: value => onChange({ content: { ...content, [field.name]: value } }) }))))))
  }
  function RequestNotifications({ action, onChange, center, participants, openCenter, allowSelf }) {
    const templates = center?.notificationTemplates || []
    return e('div', { className: 'qxsim-logic-fields' },
      e(EventName, { value: action.eventName, placeholder: 'Inbox', onChange: eventName => onChange({ eventName }) }),
      e(PlayerSelect, { label: t('接收对象'), value: action.to, allowSelf, center: { players: participants }, onChange: to => onChange({ to }) }),
      e(TemplateSelect, { value: action.configId, onChange: configId => onChange({ configId }), center }),
      !templates.length && e(CenterHint, { text: t('中心还没有通知模板。'), openCenter }))
  }
  return { CenterHint, EventName, PlayerSelect, PlayerChecks, TemplateSelect, RequestMirrors, SendNotification, RequestNotifications, CredentialList }
}
