// Keep the requested projection when a catalog update needs a second read.
// Never include input, player data or a full startup archive in that read.
export function observeOptions(args = {}) {
  return {
    ...(args.inspect ? { inspect: true } : {}),
    ...(args.logsOnly ? { logsOnly: true } : {}),
    ...(args.controlIds !== undefined ? { controlIds: args.controlIds } : {}),
    ...(args.controlNames !== undefined ? { controlNames: args.controlNames } : {}),
    ...(args.firstPerName ? { firstPerName: true } : {}),
    ...(args.probe ? { probe: args.probe } : {}),
    ...(args.outlines ? { outlines: true } : {}),
    ...(args.logLimit ? { logLimit: args.logLimit } : {}),
    ...(args.view ? { view: true } : {}),
    ...(args.paint ? { paint: true } : {}),
    ...(args.compact ? { compact: true } : {}),
    ...(args.sceneRev != null ? { sceneRev: args.sceneRev } : {}),
    ...(args.sceneSessionId ? { sceneSessionId: args.sceneSessionId } : {}),
  }
}

// Use the same projection for the host's preflight and the new Worker's start.
// Empty form fields must defer to the archived settings in both places.
export function startOptions(args = {}) {
  const options = observeOptions(args)
  for (const key of ['canvasId', 'playerCount', 'viewPlayerIndex', 'language', 'keyHintDevice', 'recordUpdates']) {
    if (args[key] !== undefined && args[key] !== null && args[key] !== '') options[key] = args[key]
  }
  return options
}

// The flags depend only on the path to the control. Use the same rule for
// partial reads, full snapshots and frames decoded from a recording.
export function inheritVisibility(target, parent, control = target) {
  target.activeInHierarchy = parent?.activeInHierarchy !== false && control.active !== false
  target.visibleInHierarchy = target.activeInHierarchy && parent?.visibleInHierarchy !== false && control.visible !== false
  return target
}

export function validateProbePoint(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Expected finite probe coordinates')
}

// An observation can accompany a mutating request. Check it before changing
// the driver, playing input or preparing scroll bindings for the snapshot.
export function validatePlayObservation({ logsOnly, inspect, view, paint, probe, controlIds, controlNames }) {
  if (logsOnly && (inspect || controlIds !== undefined || controlNames !== undefined || view || paint || probe)) {
    throw new Error('logsOnly cannot be combined with control or scene observation')
  }
  if (probe) validateProbePoint(probe.x, probe.y)
  if (controlIds !== undefined && (!Array.isArray(controlIds) || !controlIds.every(id => Number.isSafeInteger(id) && id > 0))) {
    throw new TypeError('controlIds must be an array of positive runtime integers')
  }
  if (controlNames !== undefined && (!Array.isArray(controlNames) || !controlNames.every(name => typeof name === 'string'))) {
    throw new TypeError('controlNames must be an array of strings')
  }
}
