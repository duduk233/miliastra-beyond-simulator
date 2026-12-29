import { toJson } from '../json.js'
import { normalizeCase } from './format.js'
import { replaySchedule } from './clock.js'
import { evaluateAssert } from './assert.js'

export function applyEvent(play, event) {
  const payload = event.payload || {}
  if (event.kind === 'pointer') play.pointer(payload.type, payload.x, payload.y, payload)
  else if (event.kind === 'key') play.key(payload.typeName)
  else if (event.kind === 'click') play.click(payload.name)
  else if (event.kind === 'pause') play.pause()
  else if (event.kind === 'resume') play.resume()
  else if (event.kind === 'serverSet') play.serverSet(payload.entityType, payload.name, payload.value)
  else if (event.kind === 'serverSend') play.serverSend(payload.name, payload.params, payload.target)
  else if (event.kind === 'view') play.view(payload.playerIndex)
  else throw new Error(`unsupported event kind: ${event.kind}`)
}

function judge(row, snap) {
  const judged = evaluateAssert(row, snap)
  return {
    kind: row.kind,
    at: Number(row.at || 0),
    ...(row.update !== undefined ? { update:row.update } : {}),
    ok: !!judged.ok,
    actual: judged.actual ?? null,
    expected: judged.expected ?? null,
    ...(judged.control && { control: judged.control }),
    message: judged.message || '',
  }
}

// A debugger stop belongs to this invocation, never to the portable case.
// Validate it before starting another Lua runtime or touching live input.
export function prepareReplay(rawCase, stopAtUpdate) {
  const spec = normalizeCase(rawCase)
  const clock = replaySchedule(spec)
  if (stopAtUpdate !== undefined && (!Number.isSafeInteger(stopAtUpdate) || stopAtUpdate < 0 || stopAtUpdate > clock.lastUpdate)) {
    throw new RangeError(`stopAtUpdate must be an integer from 0 to ${clock.lastUpdate}`)
  }
  return { spec, clock, stopAtUpdate }
}

export function replayCase(play, rawCase, onApplied) {
  return runPreparedReplay(play, prepareReplay(rawCase), onApplied)
}

export function runPreparedReplay(play, { spec, clock, stopAtUpdate }, onApplied) {
  const { events, asserts } = clock
  let eventIndex = 0, assertIndex = 0
  const results = []
  let time = 0
  let tick = 0
  const finish = report => formatReport(spec, report, stopAtUpdate === undefined ? {} : {
    stoppedAtUpdate: tick, lastUpdate: clock.lastUpdate,
  })

  const applyDueEvents = () => {
    while (eventIndex < events.length && events[eventIndex].update <= tick) {
      applyEvent(play, events[eventIndex].row)
      onApplied?.(events[eventIndex].row, tick, time)
      eventIndex += 1
    }
  }

  const runDueAsserts = () => {
    if (assertIndex >= asserts.length || asserts[assertIndex].update > tick) return null
    const due = []
    while (assertIndex < asserts.length && asserts[assertIndex].update <= tick) due.push(asserts[assertIndex++].row)
    // Dynamic Lua queries and subtree comparisons still need the entire tree.
    const controls = due.filter(row => row.kind === 'control' || row.kind === 'tree')
    const full = due.some(row => row.kind === 'lua') || controls.some(row =>
      row.field === 'children' || (row.id && !/^[1-9]\d*$/.test(row.id)) || (row.id && !Number.isSafeInteger(Number(row.id))))
    const options = full ? { inspect: true } : controls.length ? {
      controlIds: controls.filter(row => row.id).map(row => Number(row.id)),
      controlNames: controls.filter(row => !row.id).map(row => row.name),
      firstPerName: true,
    } : { logsOnly: due.every(row => row.kind === 'log' || row.kind === 'hit') }
    const state = play.snapshot(options)
    const snap = state.controls ? { ...state, tree: state.controls } : state
    for (const row of due) {
      const item = judge(row, row.kind === 'hit' ? { probe: play.probe(row.x, row.y) } : snap)
      results.push(item)
      if (!item.ok) {
        const report = options.logsOnly ? play.snapshot() : snap
        return {
          passed: false,
          failedAt: time,
          frame: report.frame || 0,
          results,
          snapshot: report,
        }
      }
    }
    return null
  }

  applyDueEvents()
  const failNow = runDueAsserts()
  if (failNow) return finish(failNow)

  const until = stopAtUpdate ?? clock.lastUpdate
  while (tick < until) {
    play.step(clock.deltaAt(++tick))
    time = clock.timeAt(tick)
    applyDueEvents()
    const failed = runDueAsserts()
    if (failed) return finish(failed)
  }

  const snap = play.snapshot()
  return finish({
    // A prefix can contain only successful checks without proving the tail.
    passed: tick < clock.lastUpdate ? null : true,
    failedAt: null,
    frame: snap.frame || 0,
    results,
    snapshot: snap,
  })
}

function formatReport(spec, report, stop) {
  return toJson({
    format: spec.format,
    name: spec.name,
    ...stop,
    passed: report.passed,
    failedAt: report.failedAt,
    frame: report.frame,
    results: report.results,
    snapshot: {
      time: report.snapshot?.time ?? 0,
      frame: report.snapshot?.frame ?? 0,
      paused: !!report.snapshot?.paused,
      canvasId: report.snapshot?.canvasId ?? '',
      canvasWidth: report.snapshot?.canvasWidth ?? 0,
      canvasHeight: report.snapshot?.canvasHeight ?? 0,
      logs: report.snapshot?.logs || [],
      serverLogs: report.snapshot?.serverLogs || report.snapshot?.server?.logs || [],
      server: report.snapshot?.server || { vars: {}, inbound: [], outbound: [], logs: [] },
    },
  })
}
