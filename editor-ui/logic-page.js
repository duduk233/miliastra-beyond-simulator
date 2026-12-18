import { t } from '../studio/i18n.js'
import { LOGIC_ENTITY_TYPES, PLAYER_SLOTS, mirrorVariableSpec } from '../server/index.js'
import { activeMirrorTemplate, mirrorTemplates } from '../server/mirror-center.js'
import { normalizeVariables } from '../server/variables.js'
import { createTools } from './tools.js'
import { createMirrorCenter } from './logic-center.js'
import { createMirrorForms } from './logic-mirror.js'
import { callbackEvents, callbackOfAction, isCallbackEvent } from './logic-center-nodes.js'
import { createDataForms, nextName, playerSaveDefs, renameSchema, schemaUses, typeName } from './logic-data.js'
import { createGraph, eventName, newRule, ruleFolder, ruleName, saveRule } from './logic-graph.js'
import { signalUses, createSignalForms } from './logic-signals.js'
import { Blocks, Box, Braces, ChevronDown, ChevronRight, Database, Folder, FolderOpen, LockKeyhole, Network, Radio, Save, Trash2, Variable, DatabaseZap } from 'lucide'

export { LOGIC_PAGE_CSS } from './logic-styles.js'

const sections = [
  ['data', '高级数据管理', Braces], ['saves', '局内存档管理', Database],
  ['center', '镜像存档中心', DatabaseZap], ['entities', '自定义变量组件', Blocks], ['signalSchemas', '信号定义', Radio], ['graph', '服务端节点图', Network],
]
const catalogTabs = [['structs', '基础结构体'], ['saveStructs', '局内存档结构体']]
const saveTabs = [['local', '局内存档'], ['mirror', '镜像存档']]
const entityTabs = [['Level', '关卡实体'], ['PlayerSelf', '玩家实体']]

function folderName(id) {
  if (id === 'Level') return t('关卡实体')
  if (id === 'PlayerSelf') return t('玩家实体')
  return t('玩家{0}', id.slice(6))
}

function cloneServerLogic(logic) {
  return {
    version: 1, enabled: logic?.enabled !== false, dirty: false,
    playerCount: logic?.playerCount ?? 1, signalSchemas: structuredClone(logic?.signalSchemas || []),
    mirrorCenter: structuredClone(logic?.mirrorCenter),
    variables: { version: 1, defs: [], structs: [], saveStructs: [], saveTemplates: [], activeTemplateIndex: 0, saveSlot: 1, ...structuredClone(logic?.variables) },
    rules: (logic?.rules || []).map(rule => ({ event: 'signal', enabled: true, entityType: 'Level', signalName: '', name: '', ...structuredClone(rule) })),
  }
}
function sanitizeLogic(draft) {
  const vars = draft.variables
  const defined = vars && (vars.defs.length || vars.structs.length || vars.saveStructs.length || vars.saveTemplates.length || vars.projectId || vars.saveSlot !== 1)
  return { version: 1, ...(draft.enabled === false ? { enabled: false } : {}), ...(defined ? { variables: normalizeVariables(vars) } : {}),
    ...(draft.mirrorCenter ? { mirrorCenter: draft.mirrorCenter } : {}),
    playerCount: draft.playerCount, signalSchemas: draft.signalSchemas, rules: draft.rules.map(saveRule) }
}
function logicDraftIssues(draft) {
  try { normalizeVariables(draft.variables) } catch (error) { return [t`变量与存档定义有误：${error.message}`] }
  for (const template of mirrorTemplates(draft.mirrorCenter)) {
    const unbound = template.entries.find(entry => !entry.struct)
    if (unbound) return [t`镜像存档「${template.name}」的条目 ${unbound.index} 需要选择局内存档结构体`]
  }
  for (const [index, rule] of draft.rules.entries()) {
    if (rule.event === 'signal' && !rule.signalName.trim()) return [t`规则 ${index + 1} 需要监听信号名`]
    if (isCallbackEvent(rule.event) && !(rule.event === 'notificationsReceived' && rule.struct) && !rule.eventName?.trim()) return [t`规则 ${index + 1} 需要回调事件名`]
    for (const [i, action] of rule.actions.entries()) {
      if (callbackOfAction(action.kind) && !action.eventName?.trim()) return [t`规则 ${index + 1} 动作 ${i + 1} 需要回调事件名`]
      if (action.kind === 'sendClientScriptSignal') {
        if (!action.signalName.trim()) return [t`规则 ${index + 1} 动作 ${i + 1} 需要客户端信号名`]
      } else if (['setCustomVariable', 'modifyStruct'].includes(action.kind) && !action.name.trim()) return [t`规则 ${index + 1} 动作 ${i + 1} 需要变量名`]
    }
  }
  return []
}

export function createLogicPage(React) {
  const e = React.createElement
  const { icon } = createTools(React)
  const forms = createDataForms(React)
  const { SchemaForm, VariableForm, SaveTemplate, SaveVariables } = forms
  function Switch({ label, checked, onChange, disabled }) {
    return e('label', { className: 'qxsim-switch-row' }, e('span', null, label), e('span', { className: 'qxsim-switch' },
      e('input', { type: 'checkbox', checked, disabled, 'aria-label': label, onChange: event => onChange(event.target.checked) }), e('span', { className: 'qxsim-switch-track' })))
  }
  const Graph = createGraph(React, { ...forms, Switch })
  const SignalForm = createSignalForms(React, forms)
  function Tabs({ items, current, choose, primary = false }) {
    return e('div', { className: primary ? 'qxsim-logic-scope' : 'qxsim-logic-tabs', role: 'tablist', 'data-catalog': items === catalogTabs }, items.map(([id, label, glyph]) =>
      e('button', { key: id, role: 'tab', 'aria-selected': current === id, title: t(label), onClick: () => choose(id) }, glyph && icon(glyph, 16), e('span', null, t(label)))))
  }
  const MirrorCenter = createMirrorCenter(React, { ...forms, Tabs, Switch })
  const { MirrorTemplates, MirrorVariable } = createMirrorForms(React, { ...forms, Switch })
  function ServerLogicPage({ draft, setDraft, saveLogic, notice, error }) {
    const [section, setSection] = React.useState('graph')
    const [catalog, setCatalog] = React.useState('structs')
    const [saveTab, setSaveTab] = React.useState('local')
    const [entity, setEntity] = React.useState('Level')
    const [locked, setLocked] = React.useState(false)
    const [selection, setSelection] = React.useState({})
    const [expanded, setExpanded] = React.useState({ Level: true, PlayerSelf: true })
    const activeRule = draft.rules[selection.graph ?? 0]
    const activeFolder = activeRule && ruleFolder(activeRule)
    React.useLayoutEffect(() => {
      if (activeFolder) setExpanded(prev => prev[activeFolder] ? prev : { ...prev, [activeFolder]: true })
    }, [activeFolder, activeRule?.id])
    const nav = React.useRef(null)
    React.useEffect(() => {
      const list = nav.current
      const reveal = () => list?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      reveal()
      if (!list || typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(reveal)
      observer.observe(list)
      return () => observer.disconnect()
    }, [section, saveTab, entity, catalog, locked, selection, activeFolder, expanded[activeFolder]])
    const { variables: vars, rules } = draft
    if (!vars) return null
    const data = section === 'data', saves = section === 'saves', components = section === 'entities', graph = section === 'graph'
    const saveSchema = catalog === 'saveStructs'
    const signals = section === 'signalSchemas'
    const player = components && entity === 'PlayerSelf'
    const regular = components ? vars.defs.filter(def => def.entityType === entity) : []
    const center = draft.mirrorCenter
    const activeMirror = activeMirrorTemplate(center)
    const mirror = mirrorVariableSpec(center, vars)
    const saved = player ? playerSaveDefs(vars) : []
    if (player && mirror) saved.push(mirror)
    const readOnly = player && (locked || (!regular.length && !!saved.length))
    const key = data ? catalog : readOnly ? 'saved' : components ? entity : section
    const rows = signals ? draft.signalSchemas : data ? vars[catalog] : saves ? vars.saveTemplates : readOnly ? saved : components ? regular : rules
    const enabled = vars.saveTemplates.findIndex(item => item.index === vars.activeTemplateIndex)
    const index = Math.max(0, Math.min(selection[key] ?? (saves ? enabled : 0), rows.length - 1))
    const current = rows[index]
    const uses = !current ? [] : signals ? signalUses(draft, current) : data ? schemaUses(vars, current.name, saveSchema) : []
    if (data && current && center) {
      if (saveSchema) {
        for (const template of mirrorTemplates(center)) {
          if (template.entries.some(item => item.struct === current.name)) uses.push(`${t('镜像存档')} · ${template.name}`)
        }
      } else if (center.notificationTemplates.some(item => item.struct === current.name)) uses.push(t('玩家通知'))
    }
    const choose = (i, id = key) => setSelection(prev => ({ ...prev, [id]: i }))
    const configure = fields => setDraft({ ...draft, variables: { ...vars, ...fields } })
    const updateRule = (i, value) => setDraft({ ...draft, rules: rules.with(i, value) })
    const sectionName = t(sections.find(([id]) => id === section)[1])
    const title = data ? t(catalogTabs.find(([id]) => id === catalog)[1]) : components ? `${t(entity === 'Level' ? '关卡实体' : '玩家实体')} / ${t(readOnly ? '局内存档变量' : '自定义变量')}` : sectionName
    function openSchemas(name, save) {
      const target = save ? 'saveStructs' : 'structs'
      choose(Math.max(0, vars[target].findIndex(item => item.name === name)), target)
      setCatalog(target)
      setSection('data')
    }
    function openMirror() {
      choose(activeMirror?.id, 'mirror')
      setSaveTab('mirror'); setSection('saves')
    }
    function openSaveVariable(isMirror) {
      choose(isMirror ? playerSaveDefs(vars).length : 0, 'saved')
      setLocked(true); setEntity('PlayerSelf'); setSection('entities')
    }
    function add(event) {
      let next = rows.length
      if (signals) {
        const item = { name: nextName(rows, 'Signal'), params: [{ name: 'Arg1', type: 'Int' }] }
        setDraft({ ...draft, signalSchemas: [...rows, item] })
      } else if (data) {
        const name = nextName([...vars.structs, ...vars.saveStructs], saveSchema ? 'SaveRow' : 'Struct')
        configure({ [catalog]: [...rows, { name, fields: [{ name: 'Value', type: 'Int', default: 0 }] }] })
      } else if (saves) {
        let id = 1
        while (rows.some(item => item.index === id)) id++
        const template = { index: id, name: t`存档模板 ${id}`, entries: [] }
        configure({ saveTemplates: [...rows, template], activeTemplateIndex: rows.length ? vars.activeTemplateIndex : id })
      } else if (components) {
        setLocked(false)
        configure({ defs: [...vars.defs, { entityType: entity, type: 'Int', name: nextName(regular, 'Var'), default: 0 }] })
        choose(regular.length, entity)
        return
      } else {
        const rule = newRule(event)
        if (event === 'notificationsReceived') rule.struct = draft.mirrorCenter?.notificationTemplates?.[0]?.struct
        if (event === 'signal') {
          rule.entityType = current?.entityType || 'Level'
          if (rule.entityType === 'Level') rule.actions[0].entityType = 'Level'
        }
        if (event === 'customVariableChanged') {
          const def = vars.defs.find(item => item.entityType === 'PlayerSelf') || playerSaveDefs(vars)[0] || mirror || vars.defs[0]
          if (def) { rule.entityType = def.entityType; rule.name = def.name; rule.actions[0].entityType = def.entityType }
        }
        setDraft({ ...draft, rules: [...rules, rule] })
      }
      choose(next)
    }
    function remove() {
      if (!current || uses.length) return
      const remaining = rows.filter(item => item !== current)
      if (graph) {
        setDraft({ ...draft, rules: remaining })
        const sameFolder = rule => ruleFolder(rule) === activeFolder
        const next = remaining.findIndex((rule, i) => i >= index && sameFolder(rule))
        const neighbor = next < 0 ? remaining.findLastIndex(sameFolder) : next
        choose(neighbor < 0 ? Math.max(0, Math.min(index, remaining.length - 1)) : neighbor)
        return
      }
      if (signals) setDraft({ ...draft, signalSchemas: remaining })
      else if (data) configure({ [catalog]: remaining })
      if (saves) configure({ saveTemplates: remaining, ...(current.index === vars.activeTemplateIndex ? { activeTemplateIndex: 0 } : {}) })
      if (components) configure({ defs: vars.defs.filter(item => item !== current) })
      choose(Math.max(0, Math.min(index, remaining.length - 1)))
    }
    function details() {
      if (readOnly && mirror && current === mirror) return e(MirrorVariable, { spec: mirror, template: activeMirror, openSchemas, openTemplate: openMirror })
      if (readOnly) return e(SaveVariables, { vars, def: current, openSchemas: name => openSchemas(name, true), openTemplate: () => { choose(Math.max(0, enabled), 'saves'); setSaveTab('local'); setSection('saves') } })
      if (!current) return e('div', { className: 'qxsim-logic-empty' }, icon(sections.find(([id]) => id === section)[2], 26),
        t(graph ? '暂无事件节点' : saves ? '暂无局内存档模板' : signals ? '暂无信号定义' : data ? '暂无结构体' : '还没有变量定义。'))
      if (signals) return e(SignalForm, { draft, index, uses, setDraft })
      if (data) return e(SchemaForm, { key: `${key}:${index}`, schema: current, save: saveSchema, vars, uses,
        notification: !saveSchema && center?.notificationTemplates.some(item => item.struct === current.name),
        onRename: name => {
          if (name === current.name) return true
          const renamed = renameSchema(vars, catalog, index, name)
          if (renamed) {
            const rename = item => item.struct === current.name ? { ...item, struct: name } : item
            const bindings = center && (!saveSchema ? { notificationTemplates: center.notificationTemplates.map(rename) } :
              center.templates ? { templates: center.templates.map(template => ({ ...template, entries: template.entries.map(rename) })) } :
                { entries: center.entries.map(rename) })
            const rules = saveSchema ? draft.rules : draft.rules.map(rule => rule.event === 'notificationsReceived' ? rename(rule) : rule)
            setDraft({ ...draft, rules, variables: renamed, mirrorCenter: center && { ...center, ...bindings } })
          }
          return !!renamed
        }, onChange: schema => configure({ [catalog]: rows.with(index, schema) }) })
      if (saves) return e(SaveTemplate, { template: current, vars, Switch, onConfigure: configure, openSchemas: name => openSchemas(name, true), openVariable: () => openSaveVariable(false),
        onChange: template => configure({ saveTemplates: rows.with(index, template) }) })
      if (components) return e(VariableForm, { key: `${key}:${index}`, def: current, vars, openSchemas: name => openSchemas(name, false),
        onChange: def => configure({ defs: vars.defs.with(vars.defs.indexOf(current), def) }) })
      return rules.map((rule, i) => e(Graph, { key: rule.id, rule, vars, signalSchemas: draft.signalSchemas, playerCount: draft.playerCount,
        center, mirror, openCenter: () => setSection('center'),
        openSignals: () => setSection('signalSchemas'), ruleIndex: i, active: i === index, onChange: value => updateRule(i, value) }))
    }
    function toggleFolder(button, id) {
      setExpanded(prev => ({ ...prev, [id]: !prev[id] }))
      if (!expanded[id] && activeFolder !== id) {
        requestAnimationFrame(() => button.nextElementSibling?.firstElementChild?.scrollIntoView({ block: 'nearest' }))
      }
    }
    function ruleItem(i, numbered) {
      const rule = rules[i]
      const created = rule.event === 'entityCreated'
      const signal = rule.event === 'signal'
      const name = signal ? rule.signalName : created ? '' : (rule.event === 'notificationsReceived' && rule.struct) || rule.eventName || rule.name
      const detail = created ? rule.actions[0]?.name : name && eventName(rule)
      const count = rule.actions.length === 1 ? t('1 个动作') : t`${rule.actions.length} 个动作`
      return e('button', { key: i, title: ruleName(rule), 'aria-current': i === index, onClick: () => choose(i) },
        icon(signal ? Radio : created ? Box : Variable, 15),
        e('span', null, e('strong', null, name || eventName(rule)),
          e('small', null, detail && `${detail} · `, count)),
        numbered && e('small', { className: 'qxsim-rule-number', title: t`规则 ${i + 1}` }, `#${i + 1}`),
        draft.enabled && rule.enabled !== false && e('i', { title: t('启用中') }))
    }
    function ruleFolders() {
      // Keep the original rule indices: grouping must not reorder execution or edits.
      const groups = new Map(LOGIC_ENTITY_TYPES.map(id => [id, []]))
      rules.forEach((rule, i) => groups.get(ruleFolder(rule)).push(i))
      return LOGIC_ENTITY_TYPES.map(id => {
        const indices = groups.get(id)
        if (!indices.length) return null
        const label = PLAYER_SLOTS.indexOf(id) >= draft.playerCount ? `${folderName(id)} · ${t('未参局')}` : folderName(id)
        const open = !!expanded[id]
        return e('div', { key: id, className: 'qxsim-rule-folder', 'data-folder': id },
          e('button', { className: 'qxsim-folder-toggle', 'aria-expanded': open, 'aria-current': !open && id === activeFolder,
            onClick: event => toggleFolder(event.currentTarget, id) },
            icon(open ? ChevronDown : ChevronRight, 14), icon(open ? FolderOpen : Folder), e('span', null, label), e('small', null, indices.length)),
          open && e('div', { className: 'qxsim-folder-rules', role: 'group', 'aria-label': label },
            indices.map(i => ruleItem(i, indices.length > 1))))
      })
    }
    function navItem(row, i) {
      const name = row.name || t('未命名')
      const isSave = components && (!!row.template || row === mirror)
      const binding = saves && row.entries[0]
      const subtitle = isSave ? `${typeName(row.type)} · ${row.struct}` : components ? typeName(row.type) : signals ? t`${row.params.length} 个参数` : data ? t`${(row.fields || row.members).length} 个成员` :
        `${t`模板 ${row.index}`} · ${binding ? `${binding.struct} × ${binding.maxRows}` : t('未绑定')}`
      return e('button', { key: i, title: name, 'aria-current': row === current, onClick: () => {
        if (components) setLocked(isSave)
        choose(i, components ? isSave ? 'saved' : entity : key)
      } }, icon(saves ? Database : signals ? Radio : data ? Braces : isSave ? LockKeyhole : Variable), e('span', null, e('strong', null, name), e('small', null, subtitle)),
        saves && row.index === vars.activeTemplateIndex && e('i', { title: t('启用中') }))
    }
    const deleteText = t(graph ? '删除规则' : saves ? '删除模板' : signals ? '删除信号' : data ? '删除结构体' : '删除变量')
    const addText = t(saves ? '＋ 创建局内存档模板' : signals ? '＋ 创建信号' : data ? '＋ 创建结构体' : '＋ 添加变量')
    const full = data ? vars.structs.length + vars.saveStructs.length >= 999 : saves ? rows.length >= 10 : components && regular.length >= 500
    const tabs = e(Tabs, { primary: true, items: sections, current: section, choose: setSection })
    const alert = error && e('div', { className: 'qxsim-logic-error', role: 'alert' }, t(error))
    const footer = e('div', { className: 'qxsim-logic-title' }, e('span', null, draft.dirty ? t('有未保存的修改') : t(notice)),
      e('button', { className: 'qxsim-action primary', disabled: !draft.dirty, onClick: saveLogic }, icon(Save), t('保存服务端逻辑')))
    const storageTabs = saves && e(Tabs, { items: saveTabs, current: saveTab, choose: setSaveTab })
    if (saves && saveTab === 'mirror') return e('div', { className: 'qxsim-server-logic qxsim-mirror', 'data-quick-start-target': 'logic' }, tabs,
      e(MirrorTemplates, { draft, setDraft, selected: selection.mirror, select: id => choose(id, 'mirror'), tabs: storageTabs,
        alert, footer, openSchemas, openVariable: () => openSaveVariable(true), openPool: () => setSection('center') }))
    if (section === 'center') return e('div', { className: 'qxsim-server-logic qxsim-center', 'data-quick-start-target': 'logic' }, tabs,
      e(MirrorCenter, { draft, setDraft, openSchemas, openMirror, alert, footer }))
    return e('div', { className: 'qxsim-server-logic', 'data-quick-start-target': 'logic' }, tabs,
      e('aside', { className: 'qxsim-logic-sidebar' },
        graph && e('div', { className: 'qxsim-graph-options' },
          e(Switch, { label: t('使用服务端逻辑'), checked: draft.enabled, onChange: enabled => setDraft({ ...draft, enabled }) }),
          e('label', { className: 'qxsim-sidebar-heading qxsim-player-count' }, t('玩家人数'),
            e('select', { 'aria-label': t('玩家人数'), value: draft.playerCount, onChange: event => setDraft({ ...draft, playerCount: Number(event.target.value) }) },
              PLAYER_SLOTS.map((slot, i) => e('option', { key: slot, value: i + 1 }, i + 1))))),
        data && e(Tabs, { items: catalogTabs, current: catalog, choose: setCatalog }),
        components && e(Tabs, { items: entityTabs, current: entity, choose: id => {
          setEntity(id)
          setLocked(id === 'PlayerSelf' && (!!mirror || playerSaveDefs(vars).length > 0))
        } }),
        storageTabs,
        saves && e('div', { className: 'qxsim-sidebar-heading' }, t('局内存档模板'), `  ${rows.length} / 10`),
        e('nav', { ref: nav, className: 'qxsim-logic-nav', 'data-graph': graph, 'data-player': player }, graph ? ruleFolders() : player ? e(React.Fragment, null,
          e('strong', null, t('局内存档变量')),
          e('div', null, saved.length ? saved.map(navItem) : e('button', { onClick: () => setLocked(true) }, icon(LockKeyhole), t('暂无局内存档变量'))),
          e('strong', null, t('常规变量')), e('div', null, regular.map(navItem))) : rows.map(navItem)),
        e('div', { className: 'qxsim-logic-add', 'data-quick-start-target': graph ? 'logic-add' : undefined },
          graph ? [['entityCreated', '＋ 实体创建时'], ['customVariableChanged', '＋ 自定义变量变化时'], ['signal', '＋ 监听信号']].map(([event, label]) =>
            e('button', { className: 'qxsim-action', key: event, onClick: () => add(event) }, t(label))).concat(
              e('select', { key: 'callback', 'aria-label': t('添加异步回调'), value: '', onChange: event => add(event.target.value) },
                e('option', { value: '', disabled: true }, t('＋ 异步回调')),
                Object.keys(callbackEvents).map(event => e('option', { key: event, value: event }, eventName({ event }))))) :
            e('button', { className: 'qxsim-action', onClick: () => add(), disabled: full }, addText))),
      e('main', { className: 'qxsim-logic-content' },
        e('div', { className: 'qxsim-logic-breadcrumb' }, e('span', null, title), current && e('strong', null, graph ? ruleName(current) : current.name),
          current && !readOnly && e('button', { className: 'qxsim-iconbtn', title: uses.length ? `${t('引用位置')}：${uses.join('、')}` : deleteText, disabled: !!uses.length, 'aria-label': deleteText, onClick: remove }, icon(Trash2))),
        alert,
        e('div', { key: `${key}:${index}`, className: 'qxsim-logic-wrap', 'data-graph': graph }, details()),
        footer))
  }
  return { ServerLogicPage, cloneServerLogic, logicDraftIssues, sanitizeLogic }
}
