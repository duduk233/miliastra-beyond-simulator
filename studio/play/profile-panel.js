import { subscribeLocale, t } from '../i18n.js'

const labels = {
  total: '全部实例', dynamic: '动态创建', dynamicImages: '动态图片', dynamicBasic: '动态图元', images: '全部图片', basic: '基础图元',
  static: '其他静态图', prefab: '元件图片', unknown: '未知来源', visible: '层级显示', hidden: '层级隐藏',
  visibleImages: '显示图片', inside: '同屏图片', insideBasic: '同屏图元', resources: '图片资源键', sharedImages: '重复绑定',
  reappeared: '重新显示', created: '新建', destroyed: '销毁', dirty: '待刷新', dirtyImages: '待刷新图片', changed: '局部变化',
  gridReuses: '列表池复用', written: '写入目标', writes: 'Lua 写入', position: '位置', rotation: '旋转', size: '尺寸', scale: '缩放', color: '颜色',
  visibility: '显隐', image: '换图', hierarchy: '层级', text: '文本', fill: '填充', anchors: '锚点', other: '其他',
  updateMs: '更新', luaMs: 'Lua 更新', layoutMs: '采样布局', sceneMs: '场景生成', sampleMs: '深度采样',
}
const label = key => t(labels[key])
const fmt = n => Number.isFinite(n) ? String(+n.toFixed(2)) : '–'
const identity = s => `${s?.audio?.sessionId ?? s?.sessionId}/${s?.viewPlayerIndex}`

function pageStats(rows, budgetMs) {
  const sorted = rows.slice().sort((a,b) => a.frameMs - b.frameMs)
  const peak = sorted.at(-1)?.frameMs
  return { n: rows.length, slow: rows.filter(r => r.frameMs > budgetMs).length,
    p95: sorted[Math.ceil(sorted.length * .95) - 1]?.frameMs, peak,
    frame: rows.find(r => r.frameMs === peak)?.frame, mean: rows.length ? rows.reduce((sum, r) => sum + r.frameMs, 0) / rows.length : null }
}

export function mountProfile({ after, workspace, play, renderer, api, fit, open, jump, focusStage }) {
  const toggle = document.createElement('button'), panel = document.createElement('aside')
  toggle.id = 'profileToggle'
  toggle.setAttribute('aria-controls', 'profilePanel')
  toggle.setAttribute('aria-pressed', 'false')
  after.after(toggle)
  panel.id = 'profilePanel'
  panel.setAttribute('aria-labelledby', 'profileTitle')
  panel.hidden = true
  workspace.append(panel)
  panel.innerHTML = `<header><strong id="profileTitle"></strong><span id="profileSelection" hidden></span><button id="profileStart"></button><button id="profileClose">×</button></header>
    <p id="profileHint"></p><p id="profileError" role="alert"></p><button id="profileRetry" hidden></button>
    <div id="profileQuick" hidden><div class="pf-tools"><span></span><button id="profileRefresh"></button></div><dl></dl><p></p></div>
    <section hidden><div class="pf-tools"><button id="profilePause"></button><button id="profileBase"></button><button id="profileExport">JSON ↓</button></div>
      <p id="profileInfo"></p><div class="pf-tools"><select id="profileTrend"></select><button id="profilePeak"></button></div><canvas width="680" height="106" aria-hidden="true"></canvas>
      <div class="pf-tools"><input id="profileFrame" type="range" disabled><output></output></div>
      <select id="profileSection"></select><div class="pf-table"><table></table></div><p id="profileBrowser"></p>
      <div class="pf-tools"><select id="profileGroup"></select><select id="profileOrder"></select><input type="search" id="profileFilter"></div>
      <p id="profileLimit"></p><div id="profileRanks"></div></section>`
  const $ = selector => panel.querySelector(selector)
  const button = $('#profileStart'), slider = $('#profileFrame'), group = $('#profileGroup'), order = $('#profileOrder')
  const filter = $('#profileFilter'), trend = $('#profileTrend'), section = $('#profileSection')
  const quick = $('#profileQuick')
  let data, baseline, frame, session, timer, barrier, generation = 0, pending = false, switching = false
  let capture = 0, browser = []
  function clearCapture() {
    capture++
    baseline = frame = undefined
    browser = []
  }
  function options(select, entries) {
    const old = select.value
    select.replaceChildren(...entries.map(([value, text]) => new Option(text, value)))
    if (old) select.value = old
  }
  function localize() {
    toggle.textContent = t('性能')
    $('#profileClose').ariaLabel = t('关闭分析')
    $('strong').textContent = t('性能分析')
    $('#profileHint').textContent = t('深度采样会拖慢试玩。耗时为模拟器墙钟时间，不代表 GPU 或真机性能。关闭面板结束本页采样。')
    $('#profileRefresh').textContent = t('刷新统计')
    $('#profileRetry').textContent = t('重新读取统计')
    $('#profileQuick p').textContent = t('这里只统计一次。同屏按图片与画布相交估算，未扣除遮挡和图片内部透明区域。读取画面后会清空待刷新标记，查峰值请开启深度采样。')
    options(group, [['parent', t('直接父级')], ['subtree', t('整棵子树')], ['type', t('类型')], ['script', t('写入脚本')], ['resource', t('图片资源')]])
    options(order, [['count', t('数量')], ...['writes', 'changed', 'dirty', 'inside', 'images', 'dirtyImages'].map(k => [k, label(k)])])
    updateOrder()
    options(trend, ['updateMs', 'inside', 'writes', 'dirtyImages', 'changed', 'sampleMs'].map((key, i) =>
      [String(i + 1), label(key) + (key.endsWith('Ms') ? ' ms' : '')]))
    options(section, [['0', t('实例与图片')], ['1', t('更新与写入')], ['2', t('耗时 ms')], ['3', t('控件类型')]])
    filter.placeholder = t('筛选名称或 ID')
    filter.ariaLabel = filter.placeholder
    group.ariaLabel = t('分组方式')
    order.ariaLabel = t('排序指标')
    section.ariaLabel = t('统计指标')
    trend.ariaLabel = t('趋势指标')
    slider.ariaLabel = t('暂停后选择历史帧')
    $('#profileExport').ariaLabel = t('下载采样 JSON')
    $('#profileBase').title = t('对比表格的最后一列显示选中帧减去基线帧。')
    $('#profilePeak').title = t('暂停试玩并选中峰值帧的数据，舞台停在当前画面。')
    render()
  }
  function updateOrder() {
    for (const option of order.options) {
      const subtreeOnly = ['images', 'dirtyImages'].includes(option.value)
      option.disabled = (group.value !== 'subtree' && subtreeOnly) || (group.value === 'script' && !['count', 'writes'].includes(option.value))
    }
  }
  function ranks() {
    const ranking = data?.profile.ranking, host = $('#profileRanks')
    const expanded = new Set([...host.querySelectorAll('details[open]')].map(d => d.dataset.key))
    host.replaceChildren()
    $('#profileLimit').textContent = !ranking ? t('明细仅保留最近 60 帧') : group.value === 'subtree'
      ? t('保留 {0}/{1} 棵子树。含自身及后代，嵌套子树有重叠。点击检查根节点。', ranking.rows.length, ranking.total)
      : t('保留 {0}/{1} 组，每组最多 16 个 ID，优先变化和写入。点击检查当前实例。', ranking.rows.length, ranking.total)
    if (!ranking || data.profile.group !== group.value) return
    const query = filter.value.trim().toLowerCase()
    for (const row of ranking.rows.slice().sort((a, b) => b[order.value] - a[order.value])) {
      const ids = [...new Set([...row.hot.map(r => r.id), ...row.ids])].slice(0,16)
      if (!`${row.key} ${ids.join(' ')}`.toLowerCase().includes(query)) continue
      const item = document.createElement('details'), title = document.createElement('summary')
      item.dataset.key = row.key
      item.open = expanded.has(row.key)
      title.textContent = `${row[order.value]}   ${row.key}`
      item.append(title)
      const fields = group.value === 'script' ? ['count', 'writes'] : group.value === 'subtree'
        ? ['count', 'images', 'writes', 'changed', 'dirty', 'dirtyImages', 'inside'] : ['count', 'writes', 'changed', 'dirty', 'inside']
      item.append(fields.map(k => `${k === 'count' ? t('数量') : label(k)} ${row[k]}`).join(' / '), document.createElement('br'))
      for (const id of ids) {
        const b = document.createElement('button')
        const hit = row.hot.find(r => r.id === id)
        b.textContent = '#' + id + (hit?.writes ? ` ×${hit.writes}` : '') + (hit?.changed ? ' Δ' : '')
        b.onclick = async () => {
          const key = session
          if (await close() && key === identity(play.snapshot)) await jump(id, key)
        }
        item.append(b)
      }
      host.append(item)
    }
    if (!host.childElementCount) host.textContent = query ? t('没有匹配的组') : t('本帧没有记录')
  }
  function render() {
    const p = data?.profile
    // The ranking can be several screens below the slider. Keep the selected
    // sample visible beside the title when it differs from the paused stage.
    const selection = $('#profileSelection')
    selection.hidden = !p?.enabled || !p.sample || p.sample.frame === p.latest
    selection.textContent = selection.hidden ? '' : t('历史帧 #{0}', p.sample.frame)
    button.textContent = p?.enabled ? t('结束采样') : t('开启深度采样')
    button.disabled = switching || !data?.writable
    if ($('#profileRetry').hidden) $('#profileError').textContent = data?.writable === false ? t('其他入口采样中，只读') : ''
    quick.hidden = !!p?.enabled || !p?.sample
    if (!quick.hidden) {
      $('#profileQuick span').textContent = `P${data.viewPlayerIndex}   #${p.sample.frame}   ${fmt(p.sample.time)} s`
      const list = $('dl')
      list.replaceChildren()
      for (const key of ['inside','insideBasic','total','dynamic','images','dynamicImages','basic','dynamicBasic','static','prefab','unknown','visible','hidden','visibleImages','dirtyImages','resources','sharedImages']) {
        if (key === 'unknown' && !p.sample.unknown) continue
        const term = document.createElement('dt'), count = document.createElement('dd')
        term.textContent = label(key); count.textContent = fmt(p.sample[key])
        list.append(term, count)
      }
    }
    $('section').hidden = !p?.enabled
    if (!p?.enabled) { $('#profileRanks').replaceChildren(); return }
    const s = p.sample
    $('#profilePause').textContent = data.paused ? t('继续') : t('暂停选帧')
    $('#profileBase').textContent = baseline ? t('清除基线 #{0}', baseline.frame) : t('设为基线')
    $('#profileBase').disabled = !baseline && !s
    $('#profileExport').disabled = !s
    $('#profileInfo').textContent = `P${data.viewPlayerIndex}   ${t('慢更新')} >${fmt(p.budgetMs)} ms: ${p.slow}/${p.stats.updateMs?.n || 0}`
    const canvas = $('canvas'), ctx = canvas.getContext('2d'), values = p.trend.map(r => r[trend.value])
    const peak = Math.max(...values.filter(Number.isFinite)), max = Math.max(peak, 1)
    const peakButton = $('#profilePeak')
    peakButton.disabled = !Number.isFinite(peak)
    peakButton.value = peakButton.disabled ? '' : String(p.trend[values.indexOf(peak)][0])
    peakButton.textContent = peakButton.disabled ? '–' : `${t('峰值')} ${fmt(peak)}   #${peakButton.value}`
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = getComputedStyle(panel).getPropertyValue('--blue'); ctx.lineWidth = 3; ctx.beginPath()
    values.forEach((v, i) => { if (Number.isFinite(v)) ctx.lineTo(i * canvas.width / Math.max(1, values.length - 1), 102 - v * 98 / max) })
    ctx.stroke()
    const selected = p.trend.findIndex(r => r[0] === s?.frame)
    if (selected >= 0) {
      ctx.fillStyle = getComputedStyle(panel).getPropertyValue('--green')
      ctx.fillRect(Math.max(0, selected * canvas.width / Math.max(1, values.length - 1) - 3), 0, 4, canvas.height)
    }
    slider.disabled = !data.paused
    slider.min = p.trend[0][0]; slider.max = p.latest; slider.value = s?.frame ?? p.latest
    $('output').textContent = s ? `#${s.frame}  ${fmt(s.time)}s` : t('已过期')
    const table = $('table')
    table.replaceChildren()
    const add = (values, header = false) => {
      const row = table.insertRow()
      values.forEach((v, i) => {
        const cell = document.createElement(header || !i ? 'th' : 'td')
        if (header || !i) cell.scope = header ? 'col' : 'row'
        cell.textContent = v
        row.append(cell)
      })
    }
    add(['', t('当前'), t('均值'), 'P95', t('峰值'), t('峰帧'), ...(baseline ? ['Δ'] : [])], true)
    const keys = Object.keys(labels), split = [0, keys.indexOf('created'), keys.indexOf('updateMs'), keys.length]
    const types = section.value === '3'
    for (const key of types ? Object.keys(p.stats).filter(k => k.startsWith('type:')) : keys.slice(split[+section.value], split[+section.value + 1])) {
      const st = p.stats[key]
      add([types ? key.slice(5) : label(key), fmt(s?.[key]), fmt(st?.mean), fmt(st?.p95), fmt(st?.peak), fmt(st?.frame), ...(baseline ? [fmt(s?.[key] - baseline[key])] : [])])
    }
    const b = browser.findLast(r => r.frame === s?.frame)
    const stats = pageStats(browser, p.budgetMs)
    $('#profileBrowser').textContent = (b ? `${t('本页往返')} ${fmt(b.requestMs)} ms / ${t('应用画面和界面')} ${fmt(b.applyMs)} ms / ${t('图片缓存项')} ${b.imageEntries}\n` : '') +
      (stats.n ? `${t('本页合计')} ${fmt(b?.frameMs)} ms / P95 ${fmt(stats.p95)} ms / ${t('慢帧')} ${stats.slow}/${stats.n}` : '')
    ranks()
  }
  function request(args) {
    // A delayed start followed by a close/reopen must reach the Worker in
    // that order. Bind the original player and session before awaiting it.
    const profile = { sessionId: play.snapshot?.audio?.sessionId, player: play.snapshot?.viewPlayerIndex,
      budgetMs: 1000 / (play.snapshot?.fps || 30), group: group.value, ...args }
    const send = () => api('get', { driverId: play.driverId, profile })
    const result = barrier ? barrier.then(send) : send()
    if (args.op === 'start' || args.op === 'stop') {
      const finish = () => { if (barrier === next) barrier = null }
      const next = barrier = result.then(finish, finish)
    }
    return result
  }
  async function refresh(op = 'read') {
    if (panel.hidden || switching) return
    const version = ++generation
    switching = op === 'start' || op === 'stop'
    if (switching) button.disabled = true
    pending = true
    try {
      let result = await request({ op, ...(frame == null ? {} : { frame }) })
      if (version === generation && !result.preempted && result.profile && !result.profile.enabled && !result.profile.sample) {
        clearCapture()
        result = await request({ op: 'snapshot' })
      }
      if (version !== generation) return
      if (result.preempted || !result.profile || identity(result) !== session) return reset()
      data = result
      $('#profileRetry').hidden = true
      if (!data.paused) frame = undefined
      render()
    } catch (error) {
      if (version === generation) {
        $('#profileError').textContent = error.message
        $('#profileRetry').hidden = false
      }
    } finally {
      if (version === generation) {
        switching = pending = false
        button.disabled = !data?.writable
      }
    }
  }
  function reset() {
    generation++; clearInterval(timer); switching = pending = false
    data = session = undefined
    clearCapture()
    $('#profileRanks').replaceChildren(); $('#profileError').textContent = ''; $('#profileRetry').hidden = true; filter.value = ''
    panel.hidden = true; toggle.setAttribute('aria-pressed', 'false'); fit()
  }
  async function close() {
    if (panel.hidden) return true
    const release = session === identity(play.snapshot) && (pending || data?.profile.enabled || !$('#profileRetry').hidden) && data?.writable !== false
    reset()
    const closed = generation
    if (release) await request({ op: 'stop' }).catch(() => {})
    return closed === generation
  }
  function dismiss() { void close(); focusStage() }
  toggle.onclick = () => {
    if (!panel.hidden) return dismiss()
    if (!play.running) return
    open(); session = identity(play.snapshot); panel.hidden = false; toggle.setAttribute('aria-pressed', 'true'); fit()
    render(); panel.scrollTop = 0; void refresh('snapshot')
    if (!play.snapshot?.paused) focusStage()
    timer = setInterval(() => {
      if (pending || document.hidden || workspace.classList.contains('hidden') || !data?.profile.enabled) return
      if (!data.writable || !data.paused || !play.snapshot?.paused || data.fps !== play.fps) void refresh()
    }, 650)
  }
  $('#profileClose').onclick = dismiss
  $('#profileRetry').onclick = $('#profileRefresh').onclick = () => void refresh('snapshot')
  button.onclick = () => {
    clearCapture()
    void refresh(data?.profile.enabled ? 'stop' : 'start')
    if (!play.snapshot?.paused) focusStage()
  }
  $('#profilePause').onclick = async () => {
    const resume = data.paused, token = capture
    frame = undefined
    await play.act(resume ? 'resume' : 'pause')
    if (token !== capture) return
    await refresh()
    if (resume && token === capture) focusStage()
  }
  $('#profilePeak').onclick = async event => {
    const target = Number(event.currentTarget.value), token = capture
    if (!data.paused) await play.act('pause')
    if (token !== capture || !play.snapshot?.paused || !data?.profile.enabled) return
    frame = target
    await refresh()
  }
  $('#profileBase').onclick = () => { baseline = baseline ? undefined : data.profile.sample; render() }
  $('#profileExport').onclick = async () => {
    const token = capture, selected = data.profile.sample.frame, base = baseline
    try {
      const report = await request({ frame: selected, group: 'all', history: 300 })
      if (token !== capture || identity(report) !== session || !report.profile?.enabled) return
      if (!report.profile.sample) throw new Error(t('已过期'))
      const page = browser.filter(r => r.frame <= report.profile.latest)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, ...report, baseline: base, browser: page, pageStats: pageStats(page, report.profile.budgetMs) })], { type: 'application/json' }))
      a.download = `profile-P${report.viewPlayerIndex}-${selected}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch (error) { if (token === capture) $('#profileError').textContent = error.message }
  }
  slider.onchange = () => { frame = +slider.value; void refresh() }
  group.onchange = () => {
    order.value = group.value === 'script' ? 'writes' : 'count'
    updateOrder()
    void refresh()
  }
  section.onchange = trend.onchange = render
  filter.oninput = order.onchange = ranks
  const unsubscribe = subscribeLocale(localize)
  localize()
  return { close, reset, dispose() { unsubscribe(); void close() },
    sync(next) {
      if (panel.hidden) return
      if (session !== identity(next)) return reset()
      // A light step reply updates the status bar before the browser reads
      // the scene. Follow the presented frame, including a sample read by a
      // filter change while sceneMs was still missing. Paused polls after
      // that must not continually rebuild the table and ranking.
      if (!next.paused || !next.scene || pending || !data?.profile.enabled || document.hidden || workspace.classList.contains('hidden')) return
      const { sample } = data.profile
      if (data.frame !== next.frame || (sample?.frame === next.frame && sample.sceneMs == null)) void refresh()
    },
    observe() {
      if (!data?.profile.enabled) return
      const token = capture
      return (next, requestMs, applyMs) => {
        if (token !== capture || session !== identity(next) || next.paused || !data?.profile.enabled) return
        browser.push({ frame: next.frame, requestMs, applyMs, frameMs: requestMs + applyMs, imageEntries: renderer.imageTextures.size })
        if (browser.length > 300) browser.shift()
      }
    } }
}
