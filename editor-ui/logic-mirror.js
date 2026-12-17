import { ArrowUpRight, Check, ChevronDown, Database, FileCheck2, Plus, Search, Trash2 } from 'lucide'
import { t } from '../studio/i18n.js'
import { mirrorEntryName, mirrorVariableSpec } from '../server/index.js'
import { activeMirrorTemplate, emptyMirrorCenter, mirrorTemplates } from '../server/mirror-center.js'
import { incompatibleEntries } from '../server/player-saves.js'
import { MAX_LIST_LENGTH, SAVE_BYTE_BUDGET } from '../server/variables.js'
import { entryBytes, entrySpec, typeName } from './logic-data.js'
import { createTools } from './tools.js'

// Only convert a legacy single pool when the user actually edits its templates.
function withTemplates(center, templates, activeTemplateId) {
  const { entries, mirrors, ...shared } = center
  return { ...shared, templates, activeTemplateId }
}

function freeIndex(rows, field, start) {
  const used = new Set(rows.map(row => row[field]))
  while (used.has(start)) start++
  return start
}

export function createMirrorForms(React, { Numeric, Switch }) {
  const e = React.createElement
  const { icon } = createTools(React)
  const action = (label, glyph, onClick, disabled = false, primary = false) => e('button', {
    className: `qxsim-action${primary ? ' primary' : ''}`, disabled, onClick,
  }, icon(glyph, 15), t(label))
  const tool = (label, glyph, onClick, disabled = false) => e('button', {
    className: 'qxsim-iconbtn', 'aria-label': label, title: label, disabled, onClick,
  }, icon(glyph, 15))
  const head = labels => e('thead', null, e('tr', null, labels.map((label, i) => e('th', { key: i, scope: 'col' }, t(label)))))

  function MirrorVariable({ spec, template, openTemplate, openSchemas }) {
    return e('div', { className: 'qxsim-var-card qxsim-save-detail' },
      e('div', { className: 'qxsim-section-heading' }, e('strong', null, t('局内存档变量')), e('span', null, t('由存档模板生成，只读'))),
      e('div', { className: 'qxsim-data-meta' }, [[t('变量名'), spec.name], [t('数据类型'), t('结构体')], [t('对应结构体'), spec.struct]].map(([label, value]) =>
        e('div', { className: 'qxsim-data-meta-item', key: label }, e('span', null, label), e('code', null, value))),
      action('查看存档模板', ArrowUpRight, openTemplate)),
      e('div', { className: 'qxsim-section-heading' }, e('strong', null, t('结构体成员')), e('span', null, template.name)),
      e('table', { className: 'qxsim-mirror-table' }, head(['序号', '成员名', '数据类型', '长度']),
        e('tbody', null, spec.fields.map((field, i) => {
          const entry = template.entries[i - 1]
          return e('tr', { key: i }, e('td', null, entry?.index ?? 1), e('td', null, field.name),
            e('td', null, entry ? e('button', { className: 'qxsim-action', onClick: () => openSchemas(entry.struct, true) },
              `${entry.struct} · ${typeName(field.type)}`, icon(ArrowUpRight, 14)) : typeName(field.type)), e('td', null, entry?.maxRows ?? 1))
        }))))
  }

  function MirrorTemplates({ draft, setDraft, selected, select, tabs, alert, footer, openSchemas, openPool, openVariable }) {
    const [filter, setFilter] = React.useState('')
    const [compareId, compare] = React.useState(0)
    const [collapsed, collapse] = React.useState(false)
    const list = React.useRef(null)
    const center = draft.mirrorCenter || emptyMirrorCenter()
    const templates = mirrorTemplates(center)
    const activeId = activeMirrorTemplate(center)?.id ?? 0
    const current = templates.find(row => row.id === (selected ?? activeId)) || templates[0]
    const active = current?.id === activeId
    const variables = draft.variables
    const choices = variables.saveStructs
    const filtered = templates.filter(row => `${row.name} ${row.id}`.toLowerCase().includes(filter.toLowerCase().trim()))
    React.useEffect(() => {
      list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }, [current?.id, collapsed])
    const commit = (items, id = activeId) => setDraft({ ...draft, mirrorCenter: withTemplates(center, items, id) })
    const change = fields => commit(templates.map(row => row === current ? { ...row, ...fields } : row))
    const choose = id => { select(id); compare(0) }
    function create() {
      const id = freeIndex(templates, 'id', 1)
      const name = id === 1 ? t('镜像存档') : t`镜像存档 ${id}`
      commit([...templates, { id, name, entries: [], mirrors: [] }])
      setFilter(''); collapse(false); choose(id)
    }
    function removeTemplate() {
      const other = templates.filter(row => row !== current)
      commit(other, active ? 0 : activeId)
      choose(other[0]?.id)
    }
    const save = enabled => commit(templates, enabled ? current.id : 0)
    const entries = current?.entries || []
    const expanded = entries.map(entry => entrySpec(variables, entry))
    const previous = templates.find(item => item.id === compareId && item !== current)
    const conflicts = previous && incompatibleEntries(previous.entries.map(entry => entrySpec(variables, entry)), expanded)
    // The reference editor shows 18 for the fixed key. Row sizes use Studio's estimate.
    const keyBytes = 18
    const sizes = expanded.map(entry => entry.struct ? entryBytes(entry) : 0)
    const total = sizes.includes(null) ? null : sizes.reduce((sum, size) => sum + size, keyBytes)
    const spec = active && mirrorVariableSpec(center, variables)
    const incomplete = !current?.name.trim() || total === null || total > SAVE_BYTE_BUDGET || entries.some(entry => !entry.struct || !Number.isInteger(entry.maxRows) || entry.maxRows < 1)
    function addEntry() {
      const index = freeIndex(entries, 'index', 2)
      const entry = { index, struct: '', maxRows: 1 }
      change({ entries: [...entries, entry].sort((a, b) => a.index - b.index),
        mirrors: current.mirrors.map(row => ({ ...row, rows: { ...row.rows, [index]: [{}] } })) })
    }
    function row(entry, i) {
      const { index, struct, maxRows } = entry
      const update = fields => change({ entries: entries.with(i, { ...entry, ...fields }) })
      const used = current.mirrors.some(mirror => mirror.rows[index]?.some(value => Object.keys(value).length))
      const minRows = current.mirrors.reduce((min, mirror) => Math.max(min, mirror.rows[index]?.length || 0), 1)
      const remove = () => change({ entries: entries.filter(item => item !== entry), mirrors: current.mirrors.map(mirror => {
        const { [index]: removed, ...rows } = mirror.rows
        return { ...mirror, rows }
      }) })
      return e('tr', { key: index, 'data-conflict': conflicts?.includes(index) }, e('td', null, index),
        e('td', null, e('input', { type: 'text', 'aria-label': `${t('名称')} ${index}`, value: entry.name ?? mirrorEntryName(entry),
          onChange: ev => update({ name: ev.target.value }) })),
        e('td', null, e('div', { className: 'qxsim-mirror-binding' },
          e('select', { 'aria-label': `${t('对应结构体')} ${index}`, value: struct, disabled: used, title: used ? t('已有镜像数据') : undefined,
            onChange: ev => update({ struct: ev.target.value }) }, e('option', { value: '', disabled: true }, t('点击选择结构体')),
          choices.map(item => e('option', { key: item.name, value: item.name }, item.name))),
          tool(t('编辑存档结构体'), ArrowUpRight, () => openSchemas(struct, true)))),
        e('td', null, e('small', { className: 'qxsim-entry-label' }, t('长度')), e(Numeric, { label: `${t('长度')} ${index}`, min: minRows, max: MAX_LIST_LENGTH, value: maxRows, onChange: maxRows => update({ maxRows }) })),
        e('td', { title: t('满载估算字节') }, e('small', { className: 'qxsim-entry-label' }, t('数据量')), sizes[i] ?? '…'),
        e('td', null, tool(t(used ? '已有镜像数据' : '删除条目'), Trash2, remove, used)))
    }
    const sidebar = e('aside', { className: 'qxsim-logic-sidebar' }, tabs,
      e('div', { className: 'qxsim-center-search' }, icon(Search, 14), e('input', { type: 'text', 'aria-label': t('筛选镜像存档'),
        value: filter, placeholder: t('名称 / 配置 ID'), onChange: ev => setFilter(ev.target.value) })),
      e('button', { className: 'qxsim-mirror-group', 'aria-expanded': !collapsed, onClick: () => collapse(!collapsed) }, icon(ChevronDown, 14), t('未分类页签'), e('span', null, filtered.length)),
      e('nav', { className: 'qxsim-logic-nav', ref: list }, !collapsed && filtered.map(item => e('button', {
        key: item.id, title: item.name, 'aria-current': item === current, onClick: () => choose(item.id),
      }, icon(Database, 14), e('strong', null, item.name || t('未命名')), item.id === activeId && icon(Check, 15)))),
      e('div', { className: 'qxsim-logic-add' }, action('新建镜像存档', Plus, create),
        action('应用模板', FileCheck2, () => save(true), incomplete || active, !active && !incomplete)))
    const content = current && e('div', { className: 'qxsim-mirror-body' },
      e('div', { className: 'qxsim-mirror-header' },
        e('div', null, e('input', { type: 'text', 'aria-label': t('镜像存档名称'), value: current.name, onChange: ev => change({ name: ev.target.value }) }),
          e('small', null, `${t('配置 ID')}: ${current.id}`)),
        e(Switch, { label: t('启用镜像存档'), checked: active, disabled: !active && incomplete, onChange: save }),
        tool(t(current.mirrors.length ? '已有镜像数据' : '删除模板'), Trash2, removeTemplate, !!current.mirrors.length)),
      e('h3', null, t('主键')),
      e('table', { className: 'qxsim-mirror-table' }, head(['序号', '名称', '类型', '数据量']),
        e('tbody', null, e('tr', null, e('td', null, 1), e('td', null, t('主键')), e('td', null, typeName('Int')), e('td', null, keyBytes)))),
      e('h3', null, t('数据内容')),
      e('div', { className: 'qxsim-mirror-data' }, e('table', { className: 'qxsim-mirror-table qxsim-mirror-entries' },
        head(['序号', '名称', '对应结构体', '长度', '数据量', '']), e('tbody', null, entries.map(row))),
      !entries.length && !choices.length && e('div', { className: 'qxsim-logic-empty' }, t('暂无局内存档结构体'), action('编辑存档结构体', ArrowUpRight, () => openSchemas('', true)))),
      e('div', { className: 'qxsim-data-foot' },
        e('div', { className: 'qxsim-save-size', 'data-over': total > SAVE_BYTE_BUDGET, title: t('满载估算字节') }, t('数据量'), `  ${total ?? '…'} / ${SAVE_BYTE_BUDGET}`,
          e('progress', { value: total || 0, max: SAVE_BYTE_BUDGET })),
        e('select', { 'aria-label': t('对比模板'), value: compareId, disabled: templates.length < 2, onChange: ev => compare(Number(ev.target.value)) },
          e('option', { value: 0 }, t('对比模板')), templates.filter(item => item !== current).map(item => e('option', { value: item.id, key: item.id }, item.name))),
        action('添加镜像数据', Plus, addEntry, entries.length >= 100)),
      previous && e('output', { 'data-conflict': !!conflicts.length }, conflicts.length ? t`不兼容的条目：${conflicts.join('、')}` : t('对比通过：结构相同或仅有新增')),
      spec && e('div', { className: 'qxsim-mirror-links' }, e('button', { onClick: openVariable, title: t('局内存档变量') }, `${spec.name} · ${spec.struct}`, icon(ArrowUpRight, 14)),
        action('编辑试玩数据', ArrowUpRight, openPool)))
    return e(React.Fragment, null, sidebar, e('main', { className: 'qxsim-logic-content' }, alert,
      e('div', { key: current?.id, className: 'qxsim-logic-wrap' }, content || e('div', { className: 'qxsim-logic-empty' }, icon(Database, 26), t('暂无镜像存档模板'))), footer))
  }
  return { MirrorTemplates, MirrorVariable }
}
