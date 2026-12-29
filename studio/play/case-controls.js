import { CASE_FORMAT, CASE_VERSION, controlPath, normalizeCase } from '../autotest/format.js'
import { replaySchedule } from '../autotest/clock.js'
import { t } from '../i18n.js'

// An array in this editor has always meant assertions for the live recording.
// Require an explicit event stream for imports: normalizeCase({}) is valid for
// programmatic callers but accepting a project save here would restart play.
function fullCase(value, extraAsserts) {
  if (!Array.isArray(value?.events) || value.queue !== undefined || value.steps !== undefined ||
      (value.asserts !== undefined && !Array.isArray(value.asserts)) ||
      (value.format !== undefined && value.format !== CASE_FORMAT) ||
      (value.version !== undefined && value.version !== CASE_VERSION)) {
    throw new Error(t('请选择含 events 数组的回放用例 JSON。'))
  }
  // The parsed object is private to this edit. Verify the inspected time
  // against its supplied clock before replacing the text in the page.
  if (extraAsserts) value.asserts = [...(value.asserts ?? []), ...extraAsserts]
  return normalizeCase(value)
}

export function failureText({ kind, actual, expected, control, message }) {
  if (kind === 'lua' || expected === undefined) return message || kind || t('断言失败')
  if (kind === 'log') return t('日志未包含：{0}', expected)
  if (kind === 'control' && control) {
    const path = controlPath(control)
    if (control.missing === 'control') return t('{0}：控件不存在', path)
    if (control.missing === 'field') return t('{0}：字段不存在', path)
    return t('{0}：预期 {1}，实际 {2}', path, JSON.stringify(expected), JSON.stringify(actual))
  }
  // A cursor assertion can include several nested identities. Show the first
  // mismatch above the hit stack so a changed capture is easy to identify.
  let path = kind
  while (kind === 'hit' && actual && expected && typeof expected === 'object' && typeof actual === 'object') {
    const field = Object.keys(expected).find(k => JSON.stringify(expected[k]) !== JSON.stringify(actual[k]))
    if (!field) break
    path += `.${field}`
    actual = actual[field]
    expected = expected[field]
  }
  const diff = t('{0}：预期 {1}，实际 {2}', path, JSON.stringify(expected), JSON.stringify(actual))
  return message ? `${diff}\n${message}` : diff
}

export function mountCaseControls({ play, api, onChange, onPreempted, onFailure }) {
  const $ = id => document.getElementById(id)
  const field = $('caseAsserts'), hint = $('caseHint'), error = $('caseError'), picker = $('caseFile')
  const stop = $('caseStopAt')
  const download = $('downloadCase'), save = $('saveCase'), run = $('runCase'), load = $('importCase')
  let saved = null, busy = false, historyCount = 0, status = null, editingCase = false
  let failedCheck = null, fixedEndpoint = null

  function showHint(count = historyCount) {
    historyCount = count
    const text = status ? t(...status) : editingCase ? t('保存用例或清空以使用本局记录')
      : count ? t('已记录 {0} 步', count) : t('先试玩，再保存回放')
    if (hint.textContent !== text) hint.title = hint.textContent = text
  }
  function setSaved(value, label) {
    saved = value
    failedCheck = null
    status = value ? [label, value.events.length, value.asserts.length] : null
    download.disabled = busy || !saved
    error.hidden = true
    showHint()
    onChange()
  }
  function changed() {
    editingCase = /^\s*\{/.test(field.value)
    if (!field.value.trim()) stop.value = ''
    setSaved(null)
  }
  field.oninput = changed
  const parse = () => JSON.parse(field.value.trim() || '[]')
  function addAssert(...rows) {
    if (busy) throw new Error(t('正在处理回放用例。'))
    const raw = parse()
    if (Array.isArray(raw)) raw.push(...rows)
    else {
      // The page shows the runtime's accumulated time. Only a check taken
      // at this fixed-step replay's endpoint belongs on its nominal clock.
      // Never change a timestamp already present in the user's JSON.
      if (fixedEndpoint && fixedEndpoint.sessionId === play.snapshot?.audio?.sessionId && raw?.updateDts === undefined) {
        for (const row of rows) {
          if (row.update === fixedEndpoint.update && row.at === fixedEndpoint.time) row.at = row.update * fixedEndpoint.dt
        }
      }
      fullCase(raw, rows)
    }
    field.value = JSON.stringify(raw, null, 2)
    changed()
  }
  function setBusy(value) {
    busy = value
    stop.readOnly = field.readOnly = value
    for (const button of [save, run, load]) button.disabled = value
    download.disabled = value || !saved
  }
  function task(fn) {
    return async () => {
      if (busy) return
      setBusy(true)
      failedCheck = null
      error.hidden = true
      try { await fn() } catch (e) {
        error.textContent = e.message
        error.hidden = false
      } finally { setBusy(false) }
    }
  }
  load.onclick = () => picker.click()
  picker.onchange = task(async () => {
    const file = picker.files[0]
    picker.value = ''
    if (!file) return
    if (file.size > 48 * 1024 * 1024) throw new Error(t('用例文件不能超过 48 MiB。'))
    const text = await file.text()
    const spec = fullCase(JSON.parse(text))
    // Reading a file only stages a case. Even Lua assertions wait for an
    // explicit replay or video export. Keep the user's editable source text.
    field.value = text
    stop.value = ''
    editingCase = true
    setSaved(spec, '已导入 {0} 步 / {1} 条断言')
  })
  download.onclick = () => {
    if (!saved) return
    const link = document.createElement('a')
    link.download = 'play.case.json'
    link.href = URL.createObjectURL(new Blob([JSON.stringify(saved)], { type: 'application/json' }))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }
  async function record() {
    const value = parse()
    const spec = Array.isArray(value)
      ? await api('saveCase', { name: 'play-case', asserts: value, driverId: play.driverId })
      : fullCase(value)
    if (spec?.preempted) return onPreempted()
    setSaved(spec, '已保存 {0} 步 / {1} 条断言')
    return spec
  }
  save.onclick = task(record)
  run.onclick = task(async () => {
    const spec = saved || await record()
    if (!spec) return
    const input = stop.value.trim()
    const stopAtUpdate = input ? Number(input) : undefined
    if (input) {
      const { lastUpdate } = replaySchedule(spec)
      if (!/^\d+$/.test(input) || !Number.isSafeInteger(stopAtUpdate) || stopAtUpdate > lastUpdate) {
        throw new RangeError(t('更新序号应为 0 到 {0} 的整数。', lastUpdate))
      }
    }
    const report = await play.runCase({ case: spec, stopAtUpdate })
    if (!report) return
    fixedEndpoint = !spec.updateDts && play.snapshot?.audio?.sessionId
      ? { sessionId: play.snapshot.audio.sessionId, dt: spec.dt, update: report.frame, time: report.snapshot.time }
      : null
    if (report.passed === false) {
      const failure = report.results.find(row => !row.ok)
      failedCheck = failure
      status = ['回放失败，更新 {0}，{1} 秒', failure?.update ?? report.frame, Number(report.failedAt.toFixed(6))]
      error.textContent = failure ? failureText(failure) : ''
      error.scrollTop = 0
      error.hidden = !error.textContent
      onFailure()
    } else if (report.stoppedAtUpdate !== undefined) {
      status = ['已停在更新 {0} / {1}，已检查 {2} 条断言', report.stoppedAtUpdate, report.lastUpdate, report.results.length]
    } else status = ['回放通过，{0} 条断言', report.results.length]
    showHint()
  })
  function getCase({ exporting = false } = {}) {
    if (exporting && busy) throw new Error(t('正在处理回放用例。'))
    if (exporting && editingCase && !saved) throw new Error(t('请先保存编辑后的用例，或清空编辑框以使用本局记录。'))
    return saved
  }
  function refreshLanguage() {
    showHint()
    if (failedCheck) error.textContent = failureText(failedCheck)
  }
  return { getCase, addAssert, showHint, refreshLanguage }
}
