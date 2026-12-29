// update N means after N completed updates, before update N+1. A measured
// trace ends at its last sample, including any updates after the last input.
// Keep the integer ordinal: even distinct zero-dt updates can share one time.
export function caseClock({ dt, updateDts }) {
  const times = [0]
  if (updateDts !== undefined) {
    if (!Array.isArray(updateDts)) throw new Error('case.updateDts must be an array of seconds')
    for (const delta of updateDts) {
      const time = times.at(-1) + delta
      if (!Number.isFinite(delta) || delta < 0 || !Number.isFinite(time)) {
        throw new Error(`case.updateDts[${times.length - 1}] must be finite non-negative seconds`)
      }
      times.push(time)
    }
  }
  const end = updateDts?.length
  const timeAt = update => end === undefined ? update * dt : times[update] ?? Infinity
  function updateAt(time) {
    if (end === undefined) return Math.max(0, Math.ceil((time - 1e-9) / dt))
    let lo = 0, hi = times.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (times[mid] + 1e-9 < time) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  function stamp(row, field, value, update) {
    if (update !== undefined) {
      if (!Number.isSafeInteger(update) || update < 0 || !Number.isFinite(timeAt(update))) {
        throw new Error('update must be a non-negative integer within the update trace')
      }
      const t = timeAt(update)
      if (value !== undefined && Math.abs(row[field] - t) > 1e-9) throw new Error(`${field} conflicts with update ${update}`)
      row.update = update
      row[field] = t
    } else if (end !== undefined && row[field] > times[end] + 1e-9) {
      throw new Error(`${field} exceeds the supplied updateDts`)
    }
  }
  return { timeAt, updateAt, stamp, end, deltaAt: update => updateDts?.[update - 1] ?? dt }
}

// Both the test runner and the offline movie sample this schedule. Preserve
// source order within each callback batch; timestamps still work for old cases.
export function replaySchedule(spec) {
  const clock = caseClock(spec)
  let lastInput = 0
  const schedule = (rows, field) => (rows ?? []).map(row => {
    const update = row.update ?? clock.updateAt(row[field] ?? 0)
    lastInput = Math.max(lastInput, update)
    return { row, update }
  }).sort((a, b) => a.update - b.update || (a.row[field] ?? 0) - (b.row[field] ?? 0))
  const events = schedule(spec.events, 't'), asserts = schedule(spec.asserts, 'at')
  return { ...clock, events, asserts, lastInput, lastUpdate: clock.end ?? lastInput }
}
