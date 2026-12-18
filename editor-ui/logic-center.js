import { t } from '../studio/i18n.js'
import { PLAYER_SLOTS, mirrorEntryName } from '../server/index.js'
import { acceptsNotification, activeMirrorTemplate, MAX_INBOX_LENGTH, MAX_NOTIFICATION_TEMPLATES, MAX_TRIAL_MIRRORS, notificationQueueFull, emptyMirrorCenter, executeCenterAction, normalizeCenterAction, normalizeMirrorCenter } from '../server/mirror-center.js'
import { MAX_LIST_LENGTH, normalizeVariables } from '../server/variables.js'
import { ArrowUpRight, Copy, Database, Inbox, Mail, Plus, RotateCcw, Search, Trash2, UserPlus, UserRound } from 'lucide'
import { createTools } from './tools.js'
import { typeName } from './logic-data.js'

const areas = [['pool', '镜像存档'], ['mail', '玩家通知']]
const poolTabs = [['data', '试玩数据'], ['query', '模拟获取']]
const mailTabs = [['data', '待收通知'], ['template', '通知模板'], ['query', '模拟领取']]
const remaining = (rows, index) => rows.filter((_, i) => i !== index)
const nameOf = row => `${row.nickname || row.credential} · ${row.credential}`
const rowValues = entries => Object.fromEntries(entries.map(entry => [entry.index, [{}]]))
const firstFree = (items, start) => {
  const used = new Set(items)
  while (used.has(start)) start++
  return start
}

// Update only the credential references, never arbitrary text in a notification.
function renameCredential(draft, index, credential) {
  const center = draft.mirrorCenter
  const old = center.players[index].credential
  const replace = value => value === old ? credential : value
  const changeMail = item => ({ ...item, to: replace(item.to), from: replace(item.from) })
  const rules = draft.rules.map(rule => ({ ...rule, actions: rule.actions.map(action => {
    if (Array.isArray(action.credentials)) return { ...action, credentials: action.credentials.map(replace) }
    if (action.kind === 'sendNotification') return changeMail(action)
    if (action.kind === 'requestNotifications' || action.kind === 'requestFriendCredentials') return { ...action, to: replace(action.to) }
    return action
  }) }))
  const rename = row => ({ ...row, credential: replace(row.credential) })
  return { ...draft, rules, mirrorCenter: { ...center,
    players: center.players.with(index, { ...center.players[index], credential }),
    ...(center.templates ? { templates: center.templates.map(item => ({ ...item, mirrors: item.mirrors.map(rename) })) } : { mirrors: center.mirrors.map(rename) }),
    notifications: center.notifications.map(changeMail),
  } }
}

export function createMirrorCenter(React, { Field, Numeric, DefaultInput, Tabs, Switch }) {
  const e = React.createElement
  const { icon } = createTools(React)
  const button = (label, glyph, click, disabled = false, primary = false) => e('button', {
    className: `qxsim-action${primary ? ' primary' : ''}`, disabled, onClick: click,
  }, icon(glyph, 15), t(label))
  const remove = (label, click, disabled = false) => e('button', {
    className: 'qxsim-iconbtn', title: label, 'aria-label': label, disabled, onClick: click,
  }, icon(Trash2, 15))
  const option = (value, label, disabled) => e('option', { key: value, value, disabled }, label)
  const select = (label, value, options, change) => e(Field, { label: t(label) },
    e('select', { 'aria-label': t(label), value: value ?? '', onChange: event => change(event.target.value) }, options))
  const number = (label, value, onChange, min, max) => e(Field, { label: t(label) }, e(Numeric, { label: t(label), value, onChange, min, max }))
  const input = (label, value, onChange) => e(Field, { label: t(label) },
    e('input', { type: 'text', value, 'aria-label': t(label), onChange: event => onChange(event.target.value) }))
  const heading = (title, extra, actions) => e('div', { className: 'qxsim-section-heading' }, e('strong', null, title),
    extra && e('span', null, extra), actions)
  const empty = (glyph, text, action) => e('div', { className: 'qxsim-logic-empty' }, icon(glyph, 26), t(text), action)
  const templateOptions = center => center.notificationTemplates.map(item => option(item.id, `${item.id} · ${item.name}`))
  const playerOptions = center => center.players.map(item => option(item.credential, nameOf(item)))

  function Members({ schema, value, onChange }) {
    return e('div', { className: 'qxsim-center-fields' }, schema?.fields.map((field, i) => e(Field, { key: i, label: `${field.name} · ${typeName(field.type)}` },
      e(DefaultInput, { label: field.name, spec: { ...field, default: Object.hasOwn(value, field.name) ? value[field.name] : field.default },
        onChange: next => onChange({ ...value, [field.name]: next }) }))))
  }

  function Credential({ player, players, change }) {
    const [value, edit] = React.useState(player.credential)
    React.useEffect(() => edit(player.credential), [player.credential])
    const id = value.trim()
    const invalid = !id || id === 'PlayerSelf' || players.some(row => row !== player && row.credential === id)
    return e(Field, { label: t('玩家凭证') }, e('input', { type: 'text', value, 'aria-label': t('玩家凭证'), 'aria-invalid': invalid,
      onChange: event => edit(event.target.value), onKeyDown: event => { if (event.key === 'Enter') event.currentTarget.blur() },
      onBlur: () => { if (invalid || id === player.credential) edit(player.credential); else change(id) } }),
    invalid && e('small', { role: 'alert' }, t('凭证不能为空、重复或使用 PlayerSelf')))
  }

  function Player({ draft, setDraft, index, update, template, configure }) {
    const { players, notifications, templates } = draft.mirrorCenter
    const { mirrors = [], entries = [] } = template || {}
    const player = players[index]
    const { credential, nickname, seat } = player
    const mirror = mirrors.find(item => item.credential === credential)
    const change = fields => update({ players: players.with(index, { ...player, ...fields }) })
    const write = fields => update({ mirrors: mirrors.with(mirrors.indexOf(mirror), { ...mirror, ...fields }) })
    const otherMirror = templates?.some(item => item !== template && item.mirrors.some(row => row.credential === credential))
    const bound = otherMirror || notifications.some(row => row.from === credential || row.to === credential) || draft.rules.some(rule => rule.actions.some(action =>
      action.from === credential || action.to === credential || (Array.isArray(action.credentials) && action.credentials.includes(credential))))
    const without = mirrors.filter(item => item !== mirror)
    return e(React.Fragment, null,
      heading(t('模拟玩家'), null, remove(t(otherMirror ? '其他模板中仍有此玩家的镜像' : bound ? '玩家已被通知或节点引用' : '删除模拟玩家'), () => update({ players: remaining(players, index), mirrors: without }), bound)),
      e('div', { className: 'qxsim-center-fields' },
        e(Credential, { player, players, change: id => setDraft(renameCredential(draft, index, id)) }),
        input('玩家昵称', nickname, nickname => change({ nickname })),
        select('试玩座位', seat, [option('', t('离线玩家')), ...PLAYER_SLOTS.map((slot, i) => option(i + 1, slot, players.some(p => p !== player && p.seat === i + 1)))],
          value => change({ seat: value ? Number(value) : undefined }))),
      heading(t('镜像存档数据'), template && `${template.name} · ${mirrors.length}/${MAX_TRIAL_MIRRORS}`, mirror && remove(t('删除镜像'), () => update({ mirrors: without }))),
      !template ? empty(Database, '未启用镜像存档', button('配置镜像模板', ArrowUpRight, configure)) :
      !mirror ? empty(Database, '暂无镜像', button('创建镜像', Plus, () => update({ mirrors: [...mirrors, { credential, key: 0, rows: rowValues(entries) }] }), mirrors.length >= MAX_TRIAL_MIRRORS)) :
        e(React.Fragment, null,
          e('div', { className: 'qxsim-fixture-key' }, e('strong', null, `1. ${t('主键')}`), e('span', null, typeName('Int')),
            e(Numeric, { label: t('主键'), value: mirror.key, onChange: key => write({ key }) })),
          !entries.length && empty(Database, '尚未绑定局内存档结构体', button('配置镜像模板', ArrowUpRight, configure)),
          entries.map(entry => {
            const schema = draft.variables.saveStructs.find(item => item.name === entry.struct)
            const rows = mirror.rows[entry.index] || []
            const setRows = values => write({ rows: { ...mirror.rows, [entry.index]: values } })
            return e('section', { className: 'qxsim-fixture-entry', key: entry.index }, heading(`${entry.index}. ${mirrorEntryName(entry)}`, `${entry.struct} · ${rows.length} / ${entry.maxRows}`,
              button('添加一行', Plus, () => setRows([...rows, {}]), rows.length >= entry.maxRows)),
            rows.map((value, i) => e('div', { key: i, className: 'qxsim-center-row' }, e('code', null, i + 1),
              e(Members, { schema, value, onChange: next => setRows(rows.with(i, next)) }),
              remove(`${t('删除行')} ${i + 1}`, () => setRows(remaining(rows, i))))))
          })))
  }

  function Message({ draft, index, update }) {
    const center = draft.mirrorCenter
    const { notifications, notificationTemplates } = center
    const item = notifications[index]
    const template = notificationTemplates.find(row => row.id === item.configId)
    const schema = draft.variables.structs.find(row => row.name === template?.struct)
    const others = { notifications: remaining(notifications, index) }
    const write = fields => update({ notifications: notifications.with(index, { ...item, ...fields }) })
    return e(React.Fragment, null,
      heading(t('待收通知'), `#${index + 1}`, remove(t('删除通知'), () => update({ notifications: remaining(notifications, index) }))),
      e('div', { className: 'qxsim-center-fields' },
        select('发送者', item.from, playerOptions(center), from => write({ from })),
        select('收件人', item.to, center.players.map(player => option(player.credential, nameOf(player),
          player.credential !== item.to && template && notificationQueueFull(center, player.credential, template))), to => write({ to })),
        select('通知模板', item.configId, notificationTemplates.map(row => option(row.id, `${row.id} · ${row.name}`,
          row.id !== item.configId && notificationQueueFull(others, item.to, row))), id => write({ configId: Number(id), content: {} }))),
      heading(t('通知内容'), template?.struct),
      e(Members, { value: item.content, schema, onChange: content => write({ content }) }))
  }

  function NotificationTemplates({ draft, center, update, openSchemas }) {
    const { notificationTemplates: list, notifications } = center
    const choices = draft.variables.structs.filter(acceptsNotification)
    const add = () => {
      const id = firstFree(list.map(row => row.id), 1)
      update({ notificationTemplates: [...list, { id, name: `${t('玩家通知')} ${id}`, struct: choices[0].name, maxLength: 1 }] })
    }
    return e(React.Fragment, null,
      heading(t('玩家通知模板'), `${list.length}/${MAX_NOTIFICATION_TEMPLATES}`,
        button('添加玩家通知模板', Plus, add, !choices.length || list.length >= MAX_NOTIFICATION_TEMPLATES)),
      list.map((item, i) => {
        const write = fields => update({ notificationTemplates: list.with(i, { ...item, ...fields }) })
        const lastBinding = !list.some(other => other !== item && other.struct === item.struct)
        const used = notifications.some(row => row.configId === item.id) || draft.rules.some(rule =>
          (lastBinding && rule.event === 'notificationsReceived' && rule.struct === item.struct) || rule.actions.some(action => action.configId === item.id))
        const drop = () => update({ notificationTemplates: remaining(list, i) })
        return e('div', { key: i, className: 'qxsim-center-row' }, e('code', null, `#${i + 1}`),
          e('div', { className: 'qxsim-center-fields' }, input('通知模板名称', item.name, name => write({ name })),
            e(Field, { label: t('基础结构体') }, e('select', { value: item.struct, disabled: used,
              'aria-label': t('基础结构体'), onChange: ev => write({ struct: ev.target.value }) },
            !choices.some(s => s.name === item.struct) && option(item.struct, `${item.struct} · ${t('不兼容')}`, true),
            choices.map(schema => option(schema.name, schema.name)))),
            button('编辑基础结构体', ArrowUpRight, () => openSchemas(item.struct, false)),
            e(Switch, { label: t('限制通知队列最大长度'), checked: item.limitEnabled !== false, onChange: limitEnabled => write({ limitEnabled }) }),
            item.limitEnabled !== false && number('通知队列最大长度', item.maxLength ?? MAX_INBOX_LENGTH, maxLength => write({ maxLength }), 1, MAX_INBOX_LENGTH),
            used ? e(Field, { label: t('配置 ID') }, e('div', { className: 'qxsim-logic-target' }, `${item.id} · ${t('已引用')}`)) :
              number('配置 ID', item.id, id => write({ id }), 1, 2147483647)),
          remove(t(used ? '模板已被通知或节点引用' : '删除模板'), drop, used))
      }),
      !choices.length && empty(Database, '请先创建可用于通知的基础结构体', button('高级数据管理', ArrowUpRight, () => openSchemas('', false))))
  }

  function Query({ mail, center, variables }) {
    const [mode, setMode] = React.useState('random')
    const template = activeMirrorTemplate(center)
    const [min, setMin] = React.useState(template?.mirrors[0]?.key ?? 0)
    const [max, setMax] = React.useState(min)
    const [count, setCount] = React.useState(5)
    const [ids, setIds] = React.useState([])
    const [recipient, setRecipient] = React.useState(center.notifications[0]?.to || center.players[0]?.credential)
    const [config, setConfig] = React.useState(center.notifications[0]?.configId || center.notificationTemplates[0]?.id)
    const [session, setSession] = React.useState(null)
    const [error, setError] = React.useState('')
    const [result, setResult] = React.useState(null)
    const clear = () => { setResult(null); setError('') }
    React.useEffect(() => {
      setSession(null); clear()
      setIds(prev => prev.filter(id => center.players.some(row => row.credential === id)))
      setRecipient(prev => center.players.some(row => row.credential === prev) ? prev : center.players[0]?.credential)
      setConfig(prev => center.notificationTemplates.some(row => row.id === prev) ? prev : center.notificationTemplates[0]?.id)
    }, [center, variables])
    const current = session || center
    const pending = current.notifications.filter(row => row.to === recipient && row.configId === config)
    function query() {
      clear()
      try {
        const vars = normalizeVariables(variables)
        const copy = normalizeMirrorCenter(current, vars)
        const request = mail ? { kind: 'requestNotifications', to: recipient, configId: config } :
          { kind: 'requestMirrors', mode, min, max, count, credentials: ids }
        const action = normalizeCenterAction({ ...request, eventName: 'preview' }, copy, vars)
        const response = executeCenterAction(copy, action)
        if (mail) setSession(copy)
        setResult(response)
      } catch (error) { setError(error.message) }
    }
    const rows = result && (mail ? result.senders : result.credentials)
    return e(React.Fragment, null,
      heading(t(mail ? '请求玩家通知' : '请求镜像存档'), mail && `${t('待收通知')} · ${pending.length}`,
        mail && button('重置模拟', RotateCcw, () => { setSession(null); clear() }, !session)),
      e('div', { className: 'qxsim-center-fields', onChange: clear }, mail ? e(React.Fragment, null,
        select('收件人', recipient, playerOptions(center), setRecipient), select('通知模板', config, templateOptions(center), id => setConfig(Number(id)))) :
        e(React.Fragment, null,
          select('获取方式', mode, [option('random', t('随机获取')), option('range', t('主键范围')), option('players', t('指定玩家'))], setMode),
          mode === 'range' && number('主键最小值', min, setMin), mode === 'range' && number('主键最大值', max, setMax),
          mode !== 'players' && number('获取数量', count, setCount, 1, MAX_LIST_LENGTH))),
      !mail && mode === 'players' && e('div', { className: 'qxsim-center-choices' }, center.players.map(row => e('label', { key: row.credential },
        e('input', { type: 'checkbox', checked: ids.includes(row.credential), onChange: event => {
          clear(); setIds(event.target.checked ? [...ids, row.credential] : ids.filter(id => id !== row.credential))
        } }), nameOf(row)))),
      button(mail ? '领取通知' : '获取镜像', mail ? Inbox : Search, query, mail ? !recipient || !config : mode === 'players' && !ids.length, true),
      error && e('div', { className: 'qxsim-logic-error', role: 'alert' }, error),
      result && e('section', { 'aria-live': 'polite' }, heading(t('返回结果'), `${result.count}`),
        result.count === 0 && empty(Inbox, '没有匹配的数据'),
        rows.map((id, i) => {
          const item = mail ? result.contents[i] : result.mirrors[id]
          return e('div', { key: i, className: 'qxsim-center-result' },
            e('strong', null, nameOf(center.players.find(p => p.credential === id))),
            !mail && e('span', null, `${t('主键')} · ${item.key}`),
            e('pre', null, JSON.stringify(mail ? item : Object.fromEntries(template.entries.map(entry => [`${entry.index}. ${mirrorEntryName(entry)} · ${entry.struct}`, item.rows[entry.index]])), null, 2)))
        })))
  }

  return function MirrorCenter({ draft, setDraft, openSchemas, openMirror, alert, footer }) {
    const [area, setArea] = React.useState('pool')
    const [page, setPage] = React.useState('data')
    const [selection, choose] = React.useState({ pool: 0, mail: 0 })
    const [batch, setBatch] = React.useState(10)
    const [filter, setFilter] = React.useState('')
    const center = React.useMemo(() => draft.mirrorCenter || emptyMirrorCenter(), [draft.mirrorCenter])
    const mail = area === 'mail'
    const template = activeMirrorTemplate(center)
    const { entries = [], mirrors = [] } = template || {}
    const { players, notificationTemplates, notifications } = center
    const rows = mail ? notifications : players
    const index = Math.min(selection[area], rows.length - 1)
    const names = new Map(players.map(row => [row.credential, row.nickname]))
    const keys = new Map(mirrors.map(row => [row.credential, row.key]))
    function update({ mirrors: next, ...fields }) {
      if (next && template) {
        if (center.templates) fields.templates = center.templates.map(item => item === template ? { ...item, mirrors: next } : item)
        else fields.mirrors = next
      }
      setDraft({ ...draft, mirrorCenter: { ...center, ...fields } })
    }
    const switchArea = next => { setArea(next); setPage('data'); setFilter('') }
    const pick = i => { choose({ ...selection, [area]: i }); setPage('data') }
    const list = React.useRef(null)
    React.useEffect(() => { list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [area, index, page])
    function addPlayers(count) {
      const ids = new Set(names.keys())
      const more = []
      let n = 1
      while (more.length < count) {
        const credential = `P${String(n++).padStart(3, '0')}`
        if (!ids.has(credential)) more.push({ credential, nickname: t('玩家{0}', n - 1) })
      }
      if (!players.length) more[0].seat = 1
      update({ players: [...players, ...more], mirrors: [...mirrors, ...more.map(({ credential }, i) => ({ credential, key: mirrors.length + i + 1, rows: rowValues(entries) }))] })
      setFilter(''); pick(players.length)
    }
    const available = mail && notificationTemplates.length && players.find(player => notificationTemplates.some(item => !notificationQueueFull(center, player.credential, item)))
    function addMail() {
      if (!players.length) return switchArea('pool')
      if (!notificationTemplates.length) return setPage('template')
      const to = available.credential
      const { id: configId } = notificationTemplates.find(item => !notificationQueueFull(center, to, item))
      const item = { from: (players.find(player => player !== available) || available).credential, to, configId, content: {} }
      update({ notifications: [...notifications, item] })
      setFilter(''); pick(notifications.length)
    }
    const mailLabel = !players.length ? '添加模拟玩家' : !notificationTemplates.length ? '配置通知模板' : '添加通知'
    const add = mail ? button(mailLabel, players.length && notificationTemplates.length ? Plus : ArrowUpRight, addMail, !!players.length && !!notificationTemplates.length && !available) : button('添加模拟玩家', UserPlus, () => addPlayers(1), mirrors.length >= MAX_TRIAL_MIRRORS)
    return e(React.Fragment, null,
      e('aside', { className: 'qxsim-logic-sidebar' },
        e(Tabs, { items: areas, current: area, choose: switchArea }),
        e('div', { className: 'qxsim-center-search' }, icon(Search, 14), e('input', { type: 'text', value: filter, 'aria-label': t('筛选'),
          placeholder: t(mail ? '收发人 / 配置 ID' : '昵称 / 凭证 / 主键'), onChange: ev => setFilter(ev.target.value) }), e('span', null, rows.length)),
        e('nav', { ref: list, className: 'qxsim-logic-nav' }, rows.map((row, i) => {
          const name = mail ? `${names.get(row.from)} → ${names.get(row.to)}` : row.nickname || row.credential
          const key = keys.get(row.credential)
          const text = mail ? `${row.from} → ${row.to} · #${row.configId}` : `${row.credential} · ${key === undefined ? t('暂无镜像') : `${t('主键')} ${key}`}`
          if (!`${name} ${text}`.toLowerCase().includes(filter.toLowerCase().trim())) return null
          return e('button', { key: i, title: `${name} · ${text}`, 'aria-current': i === index && page === 'data', onClick: () => pick(i) },
            icon(mail ? Mail : UserRound, 15), e('span', null, e('strong', null, name), e('small', null, text)), row.seat && e('code', null, `P${row.seat}`))
        })),
        e('div', { className: 'qxsim-logic-add' }, add, !mail && e('div', { className: 'qxsim-center-batch' },
          e(Numeric, { value: batch, label: t('批量生成数量'), onChange: setBatch, min: 1, max: MAX_LIST_LENGTH }),
          button('批量生成', Copy, () => addPlayers(batch), !Number.isInteger(batch) || batch < 1 || (template && mirrors.length + batch > MAX_TRIAL_MIRRORS))))),
      e('main', { className: 'qxsim-logic-content' },
        e('div', { className: 'qxsim-center-toolbar' }, e(Tabs, { items: mail ? mailTabs : poolTabs, current: page, choose: setPage }),
          !mail && button('查看镜像模板', ArrowUpRight, openMirror)), alert,
        e('div', { className: 'qxsim-logic-wrap', key: `${area}:${page}:${index}` }, e('div', { className: 'qxsim-var-card' },
          page === 'template' ? e(NotificationTemplates, { draft, center, update, openSchemas }) :
          page === 'query' ? e(Query, { center, variables: draft.variables, mail }) :
          !mail && !rows.length && !template ? empty(Database, '未启用镜像存档', button('配置镜像模板', ArrowUpRight, openMirror)) :
          !rows.length ? empty(mail ? Inbox : UserRound, mail ? '暂无待收通知' : '暂无模拟玩家') :
          e(mail ? Message : Player, { draft, index, setDraft, update, template, configure: openMirror }))), footer))
  }
}
