import { t } from '../studio/i18n.js'

export function createWorkspacePicker(React) {
  const e = React.createElement
  return function WorkspacePicker({ workspace, currentPath, list, onLoad, onClose, dirty, reload = false }) {
    const ref = React.useRef(null)
    const [query, setQuery] = React.useState('')
    const [rows, setRows] = React.useState([])
    const [discovery, setDiscovery] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [pending, setPending] = React.useState(reload ? currentPath : '')
    const filter = query.trim().replaceAll('\\', '/')
    const matches = rows.filter(row => `${row.name} ${row.path}`.toLowerCase().includes(filter.toLowerCase()))
    const exact = /\.json$/i.test(filter) && !matches.some(row => row.path === filter)
    async function run(task) {
      if (busy) return
      setBusy(true); setError('')
      try { await task() } catch (reason) { setError(reason.message || String(reason)) }
      finally { setBusy(false) }
    }
    const refresh = () => run(async () => {
      const result = await list()
      setRows(result.archives); setDiscovery(result.discovery)
    })
    const choose = path => dirty ? setPending(path) : run(() => onLoad(path))
    React.useEffect(() => {
      const dialog = ref.current
      dialog.showModal()
      if (workspace?.bound && !reload) void refresh()
      return () => dialog.close()
    }, [])
    const title = reload ? t('从磁盘重载') : t('工作区存档')
    return e('dialog', { ref, className: 'qxsim-modal qxsim-picker', 'aria-label': title,
      onCancel: event => { event.preventDefault(); if (!busy) onClose() } },
    e('h2', null, title),
    !workspace?.bound ? e('p', null, t('先绑定会话工作区')) : pending ? e('p', null,
      reload ? t('重载将放弃未保存的修改和草稿。如需保留，请先取消并另存。') : t('打开后将丢失当前未保存的修改。'), e('br'), pending) : e(React.Fragment, null,
      e('div', { className: 'qxsim-picker-query' },
        e('input', { type: 'search', className: 'qxsim-control', autoFocus: true, value: query,
          'aria-label': t('搜索存档'), placeholder: t('搜索名称或输入 JSON 相对路径'),
          onChange: event => setQuery(event.target.value), onKeyDown: event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || busy) return
            if (exact) choose(filter)
            else if (matches.length === 1) choose(matches[0].path)
          } }),
        e('button', { className: 'qxsim-action', disabled: busy, onClick: refresh }, t('刷新'))),
      busy || discovery?.truncated ? e('small', { role: 'status', className: 'qxsim-muted' }, busy ? t('加载中…') :
        discovery.matchedArchives > rows.length ? t`仅列出最近 ${rows.length} 个存档，其他存档可输入相对路径打开。` : t('部分目录未扫描，可直接输入相对路径。')) : null,
      !busy && discovery?.readErrors?.length ? e('small', { role: 'alert', style: { overflowWrap: 'anywhere' } },
        t`自动发现无法读取 ${discovery.unreadableEntries} 个文件或目录：${discovery.readErrors.join('; ')}`) : null,
      e('div', { className: 'qxsim-archives', 'aria-busy': busy },
        exact ? e('button', { disabled: busy, onClick: () => choose(filter) }, t('打开'), ' ', filter) : null,
        matches.map(({ name, path }) => e('button', { key: path, disabled: busy, onClick: () => choose(path), 'aria-current': path === currentPath },
          e('strong', null, name), e('small', null, path))),
        !exact && !matches.length && !busy && !error ? e('p', null, t('未找到匹配的存档')) : null)),
    error ? e('p', { role: 'alert' }, t(error)) : null,
    e('footer', null, e('button', { className: 'qxsim-action', disabled: busy, onClick: () => pending && !reload ? setPending('') : onClose() }, t('取消')),
      pending ? e('button', { className: 'qxsim-action primary', disabled: busy, onClick: () => run(() => onLoad(pending)) },
        reload ? t('放弃修改并重载') : t('放弃修改并打开')) : null))
  }
}
