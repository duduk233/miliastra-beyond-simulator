import { t } from '../studio/i18n.js'
import { PLAYER_SLOTS } from '../server/index.js'
import { requiresStructureReference, serverRequirements } from '../studio/gia/server-requirements.js'

export function createServerExportDialog(React) {
  const e = React.createElement
  return function ServerExportDialog({ logic, fileBase64, onClose, onExport }) {
    const dialogRef = React.useRef(null)
    const downOnSelf = React.useRef(false)
    const rules = logic?.enabled === false ? [] : (logic?.rules ?? []).filter(r => r.enabled !== false)
    const owners = [...new Set(rules.map(r => r.entityType ?? 'Level'))]
    const [owner, select] = React.useState(owners[0])
    const [error, setError] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    React.useLayoutEffect(() => {
      const el = dialogRef.current
      if (el && !el.open) el.showModal?.()
    }, [])
    const selected = rules.filter(r => (r.entityType ?? 'Level') === owner)
    const requirements = serverRequirements(logic, selected)
    const structureRequired = requiresStructureReference(selected)
    const topics = new Set()
    const notifications = new Set()
    const entities = new Set()
    for (const r of selected) {
      if (r.signalName) topics.add(`${t('监听')}：${r.signalName}`)
      for (const a of r.actions) {
        if (a.kind === 'requestNotifications' || a.kind === 'sendNotification') notifications.add(a.configId)
        if (a.kind === 'sendClientScriptSignal') {
          topics.add(`${t('下发')}：${a.signalName}`)
          const params = logic.signalSchemas?.find(s => s.name === a.signalName)?.params
          a.params.forEach((p, i) => {
            const value = p?.value ?? p
            if (params?.[i]?.type === 'Entity' && Number.isInteger(value)) entities.add(value)
          })
        } else if (a.kind === 'setCustomVariable' && Number.isInteger(a.value)) {
          const scope = a.entityType === 'Level' ? 'Level' : 'PlayerSelf'
          const type = a.variableType || logic.variables?.defs?.find(d => d.entityType === scope && d.name === a.name)?.type
          if (type === 'Entity') entities.add(a.value)
        }
      }
    }
    async function submit(event) {
      event.preventDefault()
      const fields = event.currentTarget.elements
      setBusy(true); setError('')
      try {
        const guid = fields.levelGuid?.value
        const files = Array.from(fields.references?.files ?? [])
        const entityBindings = Object.fromEntries([...entities].map(id => [id, fields[`entity-${id}`].value]))
        const notificationBindings = Object.fromEntries([...notifications].map(id => [id, Number(fields[`notice-${id}`].value)]))
        await onExport({ entityType: owner, entityBindings, notificationBindings, ...(guid ? { levelGuid: Number(guid) } : {}), referenceGias: await Promise.all(files.map(fileBase64)) })
        onClose()
      } catch (reason) { setError(reason.message); setBusy(false) }
    }
    return e('dialog', {
      ref: dialogRef,
      className: 'qxsim-modal qxsim-save-dialog qxsim-server-export-dialog',
      'aria-label': t('服务端节点图'),
      onCancel: event => { event.preventDefault(); if (!busy) onClose() },
      onMouseDown: event => { downOnSelf.current = event.target === event.currentTarget },
      onClick: event => {
        if (busy || !downOnSelf.current || event.target !== event.currentTarget) return
        const r = event.currentTarget.getBoundingClientRect()
        if (r.width > 0 && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) onClose()
      },
    },
      e('form', { onSubmit: submit, style: { overflowWrap: 'anywhere' } },
        e('h2', null, t('服务端节点图'), ' · GIA'),
        !owners.length ? e('p', null, t('没有已启用的服务端逻辑规则')) : e(React.Fragment, null,
          e('p', null, t('实验性导出。每个监听实体单独下载，导入后需挂载节点图并配置自定义变量。')),
          e('label', null, t('监听实体'), e('select', { value: owner, disabled: busy, onChange: ev => { select(ev.target.value); setError('') } },
            owners.map(o => e('option', { key: o }, o)))),
          e('p', { style: { overflowWrap: 'anywhere' } }, selected.map(r => r.id).join('、')),
          requirements.length > 0 && e('div', null, t('参考图可带入镜像模板及结构体。通知配置需在目标工程建立，试玩数据不导出。'),
            e('ul', null, requirements.map(row => e('li', { key: row }, row)))),
          [...notifications].map(id => e('label', { key: `${owner}-notice-${id}` }, `${t('通知模板ID')} ${id} → ${t('目标工程配置 ID')}`,
            e('input', { name: `notice-${id}`, type: 'number', required: true, min: 1, max: 2147483647 }))),
          [...entities].map(id => e('label', { key: `${owner}-${id}` }, `${t('模拟实体')} ${id} →`,
            e('select', { name: `entity-${id}`, required: true, defaultValue: '' }, e('option', { value: '' }, t('选择目标实体')),
              ['Level', ...(owner === 'Level' ? [] : ['PlayerSelf']), ...PLAYER_SLOTS].map(o => e('option', { key: o }, o))))),
          owner !== 'Level' && e('label', null, t('关卡实体 GUID（跨实体访问关卡时填写）'), e('input', { name: 'levelGuid', type: 'number', min: 1, max: 2147483647 })),
          structureRequired && e('p', null, t('请提供含所需结构体附件的参考图，无需预先连接查询、拼装或拆分节点。')),
          (topics.size > 0 || structureRequired || requirements.length > 0) && e('label', null, t('目标工程参考 GIA（信号引脚、镜像模板或通知结构体）'),
            e('span', null, [...topics].join('、')), e('input', { type: 'file', name: 'references', multiple: true, required: topics.size > 0 || structureRequired, accept: '.gia' }))),
        error && e('div', { role: 'alert' }, error),
        e('footer', null, e('button', { type: 'button', disabled: busy, className: 'qxsim-action', onClick: onClose }, t('取消')),
          e('button', { type: 'submit', disabled: busy || !selected.length, className: 'qxsim-action primary' }, t('导出'), ' GIA'))))
  }
}
