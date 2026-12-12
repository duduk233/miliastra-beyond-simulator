import { t } from '../studio/i18n.js'
import { createTools } from './tools.js'
import { Box, Radio, Trash2, Save, Zap } from 'lucide'

export const LOGIC_PAGE_CSS = `
.qxsim-server-logic{flex:1;min-height:0;display:grid;grid-template-columns:clamp(215px,22cqi,300px) minmax(0,1fr);background:var(--panel2)}
.qxsim-logic-sidebar,.qxsim-logic-content{display:flex;flex-direction:column;min-height:0;min-width:0}
.qxsim-logic-sidebar{border-right:1px solid var(--line);background:color-mix(in srgb,var(--panel2) 60%,var(--panel))}
.qxsim-logic-sidebar>.qxsim-switch-row,.qxsim-logic-breadcrumb,.qxsim-logic-title,.qxsim-logic-add{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;background:var(--panel);border-bottom:1px solid var(--line);min-height:46px;padding:7px 14px;flex:none}
.qxsim-logic-sidebar>.qxsim-switch-row{font-weight:600}
.qxsim-logic-breadcrumb strong,.qxsim-logic-nav span,.qxsim-logic-nav strong{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qxsim-logic-breadcrumb strong{flex:1}.qxsim-logic-title,.qxsim-logic-add{border:0;border-top:1px solid var(--line);min-height:50px;font-size:12px}
.qxsim-logic-title span{color:var(--muted);overflow-wrap:anywhere;flex:1}
.qxsim-logic-nav,.qxsim-logic-wrap{flex:1;min-height:0;padding:12px 8px;overflow:auto}
.qxsim-logic-nav button{display:flex;gap:10px;width:100%;border:0;border-radius:6px;padding:12px;align-items:center;background:transparent;text-align:left}
.qxsim-logic-nav span{flex:1}.qxsim-logic-nav strong,.qxsim-logic-nav small{display:block}.qxsim-logic-nav small{color:var(--muted);margin-top:4px;font-size:12px}
.qxsim-logic-nav button:hover{background:var(--hover)}.qxsim-logic-nav button[aria-current=true]{background:var(--tint);color:var(--accent)}
.qxsim-logic-nav button:after{content:'';border-radius:50%;width:7px;height:7px;background:#148977}.qxsim-logic-nav button[data-enabled=false]:after{background:var(--muted)}
.qxsim-logic-add{justify-content:flex-start;padding-inline:8px}.qxsim-logic-add .qxsim-action{padding-inline:6px;flex:1}
.qxsim-logic-wrap{padding:20px 28px}.qxsim-logic-wrap>details,.qxsim-logic-rule{max-width:820px;margin:0 auto}
.qxsim-logic-wrap summary{color:var(--accent);cursor:pointer;font-size:12px}.qxsim-logic-wrap details p{color:var(--muted);line-height:1.65}
.qxsim-logic-rule{margin-top:16px;padding-left:46px;position:relative;counter-reset:action}
.qxsim-logic-rule:before{content:'';position:absolute;left:16px;top:22px;bottom:14px;border-left:2px solid var(--line)}
.qxsim-logic-rule-head,.qxsim-logic-action{position:relative;margin-bottom:14px;border:1px solid var(--line);border-radius:8px;background:var(--panel);padding:14px}
.qxsim-logic-rule-head,.qxsim-logic-action-head{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.qxsim-logic-rule-head>.qxsim-switch-row{width:100%;justify-content:space-between}
.qxsim-logic-rule-head>svg,.qxsim-logic-action:before{position:absolute;display:grid;place-items:center;left:-47px;top:14px;width:32px;height:32px;border-radius:50%;border:1px solid var(--line);background:var(--panel);font-size:11px;color:var(--accent)}
.qxsim-logic-rule-head>svg{background:var(--action-primary);color:white;padding:7px}
.qxsim-logic-action:before{counter-increment:action;content:counter(action,decimal-leading-zero)}
.qxsim-logic-rule-head strong,.qxsim-logic-action-head strong{font-size:12px}
.qxsim-logic-rule-head .qxsim-field{flex:1 1 145px;margin:0;min-width:0}
.qxsim-logic-rule-head .qxsim-field input{height:30px}
.qxsim-logic-action-head select{min-height:30px;max-width:100%;background:var(--panel2);border:0;padding:0 6px;border-radius:6px}
.qxsim-logic-action-head .qxsim-iconbtn,.qxsim-logic-breadcrumb .qxsim-iconbtn{display:grid;place-items:center;margin-left:auto;border:0;background:transparent}
.qxsim-logic-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:10px}
.qxsim-logic-fields .qxsim-field{margin:0;min-width:0}.qxsim-server-logic .qxsim-field-label{font-size:12px}
.qxsim-logic-fields .wide{grid-column:1 / -1}
.qxsim-logic-actions-foot{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}
.qxsim-logic-actions-foot .qxsim-action{flex:0 0 auto}
.qxsim-logic-json{min-height:58px;font:11px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace}
.qxsim-logic-target{height:31px;display:flex;align-items:center;padding:0 7px;border:1px solid var(--line);border-radius:5px;background:color-mix(in srgb,var(--input) 75%,var(--muted));color:var(--muted)}
.qxsim-logic-error{margin:10px 0;color:var(--danger);font-size:11px}
.qxsim-logic-empty{padding:24px 12px;border:1px dashed var(--line);border-radius:8px;text-align:center;color:var(--muted);background:color-mix(in srgb,var(--panel) 70%,transparent)}
@container(max-width:920px){.qxsim-logic-wrap{padding:12px}.qxsim-logic-fields{grid-template-columns:minmax(0,1fr)}.qxsim-logic-rule{padding-left:0}.qxsim-logic-rule:before,.qxsim-logic-action:before,.qxsim-logic-rule-head>svg{display:none}}
@container(max-width:680px){
 .qxsim-server-logic{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
 .qxsim-logic-sidebar{display:grid;grid-template-columns:auto 1fr}.qxsim-logic-sidebar>.qxsim-switch-row,.qxsim-logic-add{padding-inline:6px;gap:4px;font-size:11px}
 .qxsim-logic-add{grid-area:1/2;border-bottom:1px solid var(--line);border-top:0}.qxsim-logic-nav{display:flex;grid-column:1/-1;gap:4px;padding:4px;max-height:70px}
 .qxsim-logic-nav button{flex:none;width:158px;padding:6px}.qxsim-logic-breadcrumb,.qxsim-logic-title{padding-inline:8px;font-size:11px}.qxsim-logic-actions-foot .qxsim-action{max-width:100%;white-space:normal;height:auto;min-height:32px}
}
`

export function createLogicPage(React) {
  const e = React.createElement
  const { icon } = createTools(React)
  function stringifyLogicValue(value) {
    if (value === undefined) return 'null'
    try { return JSON.stringify(value) } catch { return String(value) }
  }
  function parseLogicValue(text) {
    const raw = String(text ?? '').trim()
    if (!raw) return null
    try { return JSON.parse(raw) } catch { return raw }
  }
  function isSignalParamRef(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, 'fromSignalParam'))
  }
  function cloneServerLogic(logic) {
    const rules = Array.isArray(logic?.rules) ? logic.rules : []
    return {
      version: 1,
      enabled: logic?.enabled !== false,
      dirty: false,
      rules: rules.map((rule, index) => ({
        id: String(rule.id || `signal-${index + 1}`),
        enabled: rule.enabled !== false,
        event: rule.event === 'entityCreated' ? 'entityCreated' : 'signal',
        entityType: normalizeLogicEntity(rule.entityType),
        signalName: String(rule.signalName || ''),
        actions: Array.isArray(rule.actions) && rule.actions.length
          ? rule.actions.map((action) => cloneLogicAction(action))
          : [defaultLogicAction('setCustomVariable')],
      })),
    }
  }
  const PLAYER_LOGIC_TARGETS = ['PlayerSelf', 'AllPlayers', 'Player1', 'Player2', 'Player3', 'Player4', 'Player5', 'Player6', 'Player7', 'Player8']
  const PLAYER_LOGIC_ENTITIES = ['PlayerSelf', 'Level', 'Player1', 'Player2', 'Player3', 'Player4', 'Player5', 'Player6', 'Player7', 'Player8']
  const PLAYER_LOGIC_LABELS = {
    PlayerSelf: 'PlayerSelf 当前玩家',
    AllPlayers: 'AllPlayers 全部玩家',
    Level: 'Level 关卡',
    Player1: 'Player1 玩家1', Player2: 'Player2 玩家2', Player3: 'Player3 玩家3', Player4: 'Player4 玩家4',
    Player5: 'Player5 玩家5', Player6: 'Player6 玩家6', Player7: 'Player7 玩家7', Player8: 'Player8 玩家8',
  }
  function normalizeLogicEntity(value) {
    return PLAYER_LOGIC_ENTITIES.includes(value) && value !== 'AllPlayers' ? value : (value === 'Level' ? 'Level' : 'PlayerSelf')
  }
  function normalizeLogicTarget(value) {
    return PLAYER_LOGIC_TARGETS.includes(value) ? value : 'PlayerSelf'
  }
  function defaultLogicAction(kind) {
    if (kind === 'sendClientScriptSignal') return { kind: 'sendClientScriptSignal', target: 'PlayerSelf', signalName: '', params: [] }
    return { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: '', value: 0 }
  }
  function sanitizeLogic(draft) {
    return {
      version: 1,
      ...(draft?.enabled === false ? { enabled: false } : {}),
      rules: (draft?.rules || []).map((rule) => ({
        id: String(rule.id || ''),
        ...(rule.enabled === false ? { enabled: false } : {}),
        ...(rule.event === 'entityCreated'
          ? { event: 'entityCreated', entityType: normalizeLogicEntity(rule.entityType) }
          : { signalName: String(rule.signalName || '').trim() }),
        actions: (rule.actions || []).map((action) => action?.kind === 'sendClientScriptSignal'
          ? { kind: 'sendClientScriptSignal', target: normalizeLogicTarget(action.target), signalName: String(action.signalName || '').trim(), params: Array.isArray(action.params) ? action.params : [] }
          : { kind: 'setCustomVariable', entityType: normalizeLogicEntity(action?.entityType), name: String(action?.name || '').trim(), value: action && Object.prototype.hasOwnProperty.call(action, 'value') ? action.value : 0 }),
      })),
    }
  }
  function logicDraftIssues(draft) {
    const issues = []
    for (const [index, rule] of (draft?.rules || []).entries()) {
      if (rule.event !== 'entityCreated' && !String(rule.signalName || '').trim()) issues.push(t`规则 ${index + 1} 需要监听信号名`)
      const actions = rule.actions || []
      if (!actions.length) issues.push(t`规则 ${index + 1} 至少需要一个动作`)
      for (const [actionIndex, action] of actions.entries()) {
        if (action?.kind === 'sendClientScriptSignal') {
          if (!String(action.signalName || '').trim()) issues.push(t`规则 ${index + 1} 动作 ${actionIndex + 1} 需要客户端信号名`)
        } else if (!String(action?.name || '').trim()) {
          issues.push(t`规则 ${index + 1} 动作 ${actionIndex + 1} 需要变量名`)
        }
      }
    }
    return issues
  }
  function cloneLogicAction(action) {
    if (action?.kind === 'sendClientScriptSignal') {
      return {
        kind: 'sendClientScriptSignal',
        target: normalizeLogicTarget(action.target),
        signalName: String(action.signalName || ''),
        params: Array.isArray(action.params) ? action.params.map((item) => {
          try { return JSON.parse(JSON.stringify(item)) } catch { return item }
        }) : [],
      }
    }
    let value = 0
    if (action && Object.prototype.hasOwnProperty.call(action, 'value')) {
      try { value = JSON.parse(JSON.stringify(action.value)) } catch { value = action.value }
    }
    return {
      kind: 'setCustomVariable',
      entityType: normalizeLogicEntity(action?.entityType),
      name: String(action?.name || ''),
      value,
    }
  }
  function LogicValueField({ label, value, onChange, allowSignalParams = true }) {
    const param = isSignalParamRef(value)
    const [draft, setDraft] = React.useState(() => param ? '' : stringifyLogicValue(value))
    React.useEffect(() => {
      if (!isSignalParamRef(value)) setDraft(stringifyLogicValue(value))
    }, [value])
    return e('label', { className: 'qxsim-field' },
      e('span', { className: 'qxsim-field-label' }, label),
      allowSignalParams ? e('select', { value: param ? 'param' : 'literal', 'aria-label': t`${t(label)}来源`, onChange: (event) => {
        if (event.target.value === 'param') onChange({ fromSignalParam: Number(value?.fromSignalParam) || 0 })
        else onChange(parseLogicValue(draft || '0'))
      } }, e('option', { value: 'literal' }, t('字面量（JSON）')), e('option', { value: 'param' }, t('引用监听信号参数'))) : null,
      param
        ? e('input', { type: 'number', min: 0, step: 1, value: Number(value.fromSignalParam) || 0, 'aria-label': t`${t(label)}参数序号`, onChange: (event) => onChange({ fromSignalParam: Math.max(0, Math.trunc(Number(event.target.value) || 0)) }) })
        : e('textarea', { className: 'qxsim-logic-json', value: draft, spellCheck: false, 'aria-label': t`${t(label)}字面量`, onBlur: () => onChange(parseLogicValue(draft)), onChange: (event) => setDraft(event.target.value) }))
  }
  function LogicParamsField({ params, onChange }) {
    const rows = Array.isArray(params) ? params : []
    return e('div', { className: 'qxsim-field wide' },
      e('span', { className: 'qxsim-field-label' }, t('客户端信号参数（按添加顺序）')),
      rows.length ? rows.map((item, index) => e('div', { key: index, style: { display: 'flex', gap: 6, alignItems: 'flex-start', marginBottom: 6 } },
        e('div', { style: { flex: 1, minWidth: 0 } }, e(LogicValueField, { label: t`参数 ${index}`, value: item, onChange: (next) => onChange(rows.map((row, rowIndex) => rowIndex === index ? next : row)) })),
        e('button', { className: 'qxsim-iconbtn', title: t('删除参数'), onClick: () => onChange(rows.filter((_, rowIndex) => rowIndex !== index)) }, '✕'))) : e('div', { className: 'qxsim-muted' }, t('暂无参数，可发送空参数列表')),
      e('button', { className: 'qxsim-action', style: { marginTop: 4 }, onClick: () => onChange(rows.concat([0])) }, t('＋ 添加参数')))
  }
  function LogicEnabledSwitch({ label, checked, onChange }) {
    return e('label', { className: 'qxsim-switch-row', style: { margin: 0, whiteSpace: 'nowrap' } },
      e('span', null, label),
      e('span', { className: 'qxsim-switch' },
        e('input', { type: 'checkbox', checked, 'aria-label': label, onChange: event => onChange(event.target.checked) }),
        e('span', { className: 'qxsim-switch-track' })))
  }
  function ServerLogicPage({ draft, setDraft, saveLogic, notice, error }) {
    const rules = draft?.rules || []
    const [selected, setSelected] = React.useState('')
    const active = rules.find(rule => rule.id === selected) || rules[0]
    const name = rule => rule.event === 'entityCreated' ? t('实体创建时') : rule.signalName || t('监听客户端信号')
    function commit(nextRules) {
      setDraft({ ...draft, version: 1, rules: nextRules, dirty: true })
    }
    function addRule(event = 'signal') {
      const id = `${event}-${Date.now().toString(36)}`
      commit(rules.concat([{ id, enabled: true, event, entityType: 'PlayerSelf', signalName: '', actions: [defaultLogicAction('setCustomVariable')] }]))
      setSelected(id)
    }
    function updateRule(index, fields) {
      commit(rules.map((rule, ruleIndex) => ruleIndex === index ? { ...rule, ...fields } : rule))
    }
    function updateAction(ruleIndex, actionIndex, fields) {
      const rule = rules[ruleIndex]
      if (!rule) return
      updateRule(ruleIndex, { actions: rule.actions.map((action, index) => index === actionIndex ? { ...action, ...fields } : action) })
    }
    function replaceAction(ruleIndex, actionIndex, kind) {
      updateAction(ruleIndex, actionIndex, defaultLogicAction(kind))
    }
    function setRuleEvent(index, event) {
      const rule = rules[index]
      updateRule(index, {
        event,
        actions: event === 'entityCreated' ? rule.actions.map(action => action.kind !== 'setCustomVariable'
          ? { ...defaultLogicAction('setCustomVariable'), entityType: rule.entityType === 'Level' ? 'Level' : 'PlayerSelf' }
          : { ...action, entityType: rule.entityType === 'Level' && action.entityType === 'PlayerSelf' ? 'Level' : action.entityType, value: isSignalParamRef(action.value) ? 0 : action.value }) : rule.actions,
      })
    }
    function setCreatedEntity(index, entityType) {
      const rule = rules[index]
      updateRule(index, { entityType, actions: rule.actions.map(action => entityType === 'Level' && action.entityType === 'PlayerSelf' ? { ...action, entityType: 'Level' } : action) })
    }
    return e('div', { className: 'qxsim-server-logic', 'data-quick-start-target': 'logic' },
      e('aside', { className: 'qxsim-logic-sidebar' },
        e(LogicEnabledSwitch, { label: t('使用服务端逻辑'), checked: draft?.enabled !== false, onChange: enabled => setDraft({ ...draft, enabled, dirty: true }) }),
        e('nav', { className: 'qxsim-logic-nav' }, rules.map((rule, index) => e('button', {
          key: rule.id, 'aria-current': rule === active, 'data-enabled': rule.enabled !== false && draft.enabled !== false,
          title: name(rule), onClick: () => setSelected(rule.id) }, icon(rule.event === 'entityCreated' ? Box : Radio),
        e('span', null, e('strong', null, name(rule)), e('small', null, t`规则 ${index + 1}`, ' / ', t`${rule.actions.length} 个动作`))))),
        e('div', { className: 'qxsim-logic-add', 'data-quick-start-target': 'logic-add' },
          e('button', { className: 'qxsim-action', onClick: () => addRule('entityCreated') }, t('＋ 实体创建时')),
          e('button', { className: 'qxsim-action', onClick: () => addRule() }, t('＋ 添加监听规则')))),
      e('main', { className: 'qxsim-logic-content' },
        e('div', { className: 'qxsim-logic-breadcrumb' }, e('strong', null, active ? name(active) : t('服务端逻辑')),
          active && e('button', { className: 'qxsim-iconbtn', title: t('删除规则'), 'aria-label': t('删除规则'), onClick: () => commit(rules.filter(rule => rule !== active)) }, icon(Trash2))),
        e('div', { className: 'qxsim-logic-wrap' },
        e('details', null, e('summary', null, t('规则说明')),
          e('p', null, t('这是模拟器存档格式，不是官方节点图。PlayerSelf 表示发信号或刚创建的玩家；Player1–8 是固定座位；AllPlayers 向本局全部试玩玩家广播。')),
          e('p', null, t('关闭后保留配置，但不执行初始化或信号规则。保存后下次试玩生效。'))),
        error ? e('div', { className: 'qxsim-logic-error' }, t(error)) : null,
        rules.length ? rules.map((rule, ruleIndex) => e('section', { hidden: rule !== active, key: rule.id, className: 'qxsim-logic-rule' },
          e('div', { className: 'qxsim-logic-rule-head' },
            icon(Zap),
            e(LogicEnabledSwitch, { label: t`启用规则 ${ruleIndex + 1}`, checked: rule.enabled !== false, onChange: enabled => updateRule(ruleIndex, { enabled }) }),
            e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t('触发事件')), e('select', { value: rule.event, 'aria-label': t`规则 ${ruleIndex + 1} 触发事件`, onChange: (event) => setRuleEvent(ruleIndex, event.target.value) },
              e('option', { value: 'signal' }, t('监听客户端信号')), e('option', { value: 'entityCreated' }, t('实体创建时')))),
            rule.event === 'entityCreated'
              ? e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t('创建实体')), e('select', { value: rule.entityType, 'aria-label': t`规则 ${ruleIndex + 1} 创建实体`, onChange: (event) => setCreatedEntity(ruleIndex, event.target.value) }, PLAYER_LOGIC_ENTITIES.map(entity => e('option', { key: entity, value: entity }, t(PLAYER_LOGIC_LABELS[entity])))))
              : e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t('监听信号名')), e('input', { type: 'text', value: rule.signalName, placeholder: 'EarnGold', 'aria-label': t`规则 ${ruleIndex + 1} 监听信号名`, onChange: (event) => updateRule(ruleIndex, { signalName: event.target.value }) })),
          ),
          e('div', { className: 'qxsim-logic-actions' },
            rule.event === 'entityCreated' ? e('div', { className: 'qxsim-note', style: { marginBottom: 10 } }, t('试玩开始、客户端脚本启动前触发一次。PlayerSelf 对每位参与玩家分别触发；Level 触发一次。仅支持用字面量设置自定义变量。')) : null,
            (rule.actions || []).map((action, actionIndex) => e('div', { key: actionIndex, className: 'qxsim-logic-action' },
              e('div', { className: 'qxsim-logic-action-head' },
                e('strong', null, t`动作 ${actionIndex + 1}`),
                e('select', { value: action.kind, disabled: rule.event === 'entityCreated', 'aria-label': t`规则 ${ruleIndex + 1} 动作 ${actionIndex + 1} 类型`, onChange: (event) => replaceAction(ruleIndex, actionIndex, event.target.value) },
                  e('option', { value: 'setCustomVariable' }, t('设置自定义变量')),
                  e('option', { value: 'sendClientScriptSignal' }, t('发送客户端脚本信号'))),
                e('button', { className: 'qxsim-iconbtn', title: t('删除动作'), disabled: (rule.actions || []).length <= 1, onClick: () => updateRule(ruleIndex, { actions: rule.actions.filter((_, index) => index !== actionIndex) }) }, '✕')),
              action.kind === 'sendClientScriptSignal'
                ? e('div', { className: 'qxsim-logic-fields' },
                  e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t('发送目标')), e('select', { value: normalizeLogicTarget(action.target), onChange: (event) => updateAction(ruleIndex, actionIndex, { target: event.target.value }) }, PLAYER_LOGIC_TARGETS.map((target) => e('option', { key: target, value: target }, PLAYER_LOGIC_LABELS[target])))),
                  e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t('客户端信号名')), e('input', { type: 'text', value: action.signalName, placeholder: 'GoldChanged', onChange: (event) => updateAction(ruleIndex, actionIndex, { signalName: event.target.value }) })),
                  e(LogicParamsField, { params: action.params, onChange: (params) => updateAction(ruleIndex, actionIndex, { params }) }))
                : e('div', { className: 'qxsim-logic-fields' },
                  e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t('实体')), e('select', { value: normalizeLogicEntity(action.entityType), onChange: (event) => updateAction(ruleIndex, actionIndex, { entityType: event.target.value }) }, PLAYER_LOGIC_ENTITIES.filter(entity => !(rule.event === 'entityCreated' && rule.entityType === 'Level' && entity === 'PlayerSelf')).map((entity) => e('option', { key: entity, value: entity }, t(PLAYER_LOGIC_LABELS[entity]))))),
                  e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t('变量名')), e('input', { type: 'text', value: action.name, placeholder: 'Gold', onChange: (event) => updateAction(ruleIndex, actionIndex, { name: event.target.value }) })),
                  e('div', { className: 'wide' }, e(LogicValueField, { label: t('变量值'), value: action.value, allowSignalParams: rule.event !== 'entityCreated', onChange: (value) => updateAction(ruleIndex, actionIndex, { value }) }))))),
            e('div', { className: 'qxsim-logic-actions-foot' },
              e('button', { className: 'qxsim-action', onClick: () => updateRule(ruleIndex, { actions: (rule.actions || []).concat([{ ...defaultLogicAction('setCustomVariable'), entityType: rule.event === 'entityCreated' && rule.entityType === 'Level' ? 'Level' : 'PlayerSelf' }]) }) }, t('＋ 设置自定义变量')),
              rule.event !== 'entityCreated' ? e('button', { className: 'qxsim-action', onClick: () => updateRule(ruleIndex, { actions: (rule.actions || []).concat([defaultLogicAction('sendClientScriptSignal')]) }) }, t('＋ 发送客户端脚本信号')) : null)))) : e('div', { className: 'qxsim-logic-empty' }, t('还没有服务端规则。可添加实体创建时规则初始化变量，或添加客户端信号监听规则。')),
        ),
        e('div', { className: 'qxsim-logic-title' }, e('span', null, draft?.dirty ? t('有未保存的修改') : notice),
          e('button', { className: 'qxsim-action primary', disabled: !draft?.dirty, onClick: saveLogic }, icon(Save), t('保存服务端逻辑')))))
  }
  return { ServerLogicPage, cloneServerLogic, logicDraftIssues, sanitizeLogic }
}
