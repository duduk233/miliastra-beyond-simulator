import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide'
import { SIGNAL_TYPES } from '../server/signals.js'
import { defaultForType } from '../server/variables.js'
import { t } from '../studio/i18n.js'
import { nextName, typeName } from './logic-data.js'
import { createTools } from './tools.js'

export function signalDefault(param) {
  return defaultForType(param.type)
}

export function paramLabel(param) {
  return `${param.name} · ${typeName(param.type)}`
}

function mapInputs(rule, fn) {
  function visit(value) {
    if (value?.fromVariable?.key && typeof value.fromVariable.key === 'object') {
      return { fromVariable: { ...value.fromVariable, key: visit(value.fromVariable.key) } }
    }
    if (!value?.makeStruct) return fn(value)
    return { makeStruct: Object.fromEntries(Object.entries(value.makeStruct).map(([name, input]) => [name, visit(input)])) }
  }
  return rule.actions.map(action => {
    if (action.kind === 'sendClientScriptSignal') return { ...action, params: action.params.map(visit) }
    const next = { ...action }
    for (const key of ['value', 'key', 'credentials', 'to', 'contentSource']) {
      if (Object.hasOwn(action, key)) next[key] = visit(action[key])
    }
    return next
  })
}

export function signalUses(draft, item) {
  return draft.rules.flatMap((rule, i) => (rule.event === 'signal' && rule.signalName === item.name) ||
    rule.actions.some(a => a.signalName === item.name) ? [t`规则 ${i + 1}`] : [])
}

// Keep named links stable through renames. Sends remain positional on the wire.
function editSignal(draft, index, next, rename, order) {
  const old = draft.signalSchemas[index]
  const result = { ...draft, signalSchemas: draft.signalSchemas.with(index, next) }
  result.rules = draft.rules.map(rule => {
    const listens = rule.event === 'signal' && rule.signalName === old.name
    const actions = mapInputs(rule, value => {
      if (listens && value?.fromSignalParam !== undefined) {
        const ref = value.fromSignalParam
        if (rename?.from === ref) return { fromSignalParam: rename.to }
        if (order && typeof ref === 'number' && old.params[ref]) return { fromSignalParam: old.params[ref].name }
      }
      return value
    }).map(action => {
      if (action.signalName !== old.name) return action
      const params = order ? order.map((src, i) => src == null ? signalDefault(next.params[i]) : action.params[src]) : action.params
      return { ...action, signalName: next.name, params }
    })
    return { ...rule, ...(listens ? { signalName: next.name } : {}), actions }
  })
  return result
}

export function createSignalForms(React, { Field, TypeSelect }) {
  const e = React.createElement
  const { icon } = createTools(React)
  function Name({ label, value, rows, onChange, param }) {
    const [text, setText] = React.useState(value)
    const [error, setError] = React.useState('')
    React.useEffect(() => { setText(value); setError('') }, [value])
    function commit() {
      const name = text.trim()
      if (name !== value && (!name || (param && /^\d+$/.test(name)) || rows.some(row => row.name === name))) {
        setText(value); setError(t('名称为空、重复或与序号冲突')); return
      }
      setError(''); setText(name)
      if (name !== value) onChange(name)
    }
    return e('div', null, e('input', { type: 'text', 'aria-label': label, value: text, onChange: event => setText(event.target.value),
      onKeyDown: event => { if (event.key === 'Enter') event.currentTarget.blur() }, onBlur: commit }),
    error && e('small', { role: 'alert', className: 'qxsim-logic-error' }, error))
  }
  return function SignalForm({ draft, index, uses, setDraft }) {
    const current = draft.signalSchemas[index]
    const rows = current.params
    const title = t('信号名称')
    const change = (fields, rename, order) => setDraft(editSignal(draft, index, { ...current, ...fields }, rename, order))
    const update = (i, row) => change({ params: rows.with(i, row) }, row.name !== rows[i].name ? { from: rows[i].name, to: row.name } : null)
    const indices = rows.map((_, i) => i)
    function reorder(order) {
      change({ params: order.map(i => rows[i]) }, null, order)
    }
    function add() {
      const row = { name: nextName(rows, 'Arg'), type: 'Int' }
      change({ params: [...rows, row] }, null, [...indices, null])
    }
    function tools(i) {
      const move = by => reorder(indices.with(i, i + by).with(i + by, i))
      const tool = (glyph, title, disabled, onClick) => e('button', { className: 'qxsim-iconbtn', title, 'aria-label': `${title} ${i + 1}`, disabled, onClick }, icon(glyph, 15))
      return e('div', { className: 'qxsim-catalog-tools' }, tool(ArrowUp, t('上移'), i === 0, () => move(-1)),
        tool(ArrowDown, t('下移'), i === rows.length - 1, () => move(1)),
        tool(Trash2, t('删除参数'), false, () => reorder(indices.filter(n => n !== i))))
    }
    return e('div', { className: 'qxsim-var-card' },
      e(Field, { label: title }, e(Name, { label: title, value: current.name, rows: draft.signalSchemas, onChange: name => change({ name }) })),
      e('div', { className: 'qxsim-section-heading' }, e('strong', null, t('信号参数')), e('span', null, rows.length)),
      e('div', { className: 'qxsim-data-grid qxsim-catalog-grid' },
        e('div', { className: 'qxsim-data-head' }, ['序号', '参数名', '数据类型'].map(label => e('span', { key: label }, t(label)))),
        rows.map((row, i) => e('div', { className: 'qxsim-data-row', key: i }, e('span', null, i),
          e(Name, { label: `${t('参数名')} ${i + 1}`, value: row.name, rows, param: true, onChange: name => update(i, { ...row, name }) }),
          e(TypeSelect, { label: `${t('参数类型')} ${i + 1}`, types: SIGNAL_TYPES, value: row.type, onChange: type => update(i, { name: row.name, type }) }), tools(i)))),
      e('button', { className: 'qxsim-action', onClick: add }, icon(Plus, 14), t('添加参数')),
      e('div', { className: 'qxsim-section-heading' }, e('strong', null, t('引用位置')), e('span', null, uses.length)),
      uses.map(name => e('div', { key: name, className: 'qxsim-schema-use' }, name)))
  }
}
