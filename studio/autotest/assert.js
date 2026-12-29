import { createRuntime } from 'qxqy-lua-runtime'
import { luaValueFromJson } from 'qxqy-server'
import { controlPath } from './format.js'

function same(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected)
}

function walkTree(nodes, visit) {
  for (const node of nodes || []) {
    visit(node)
    if (node.children?.length) walkTree(node.children, visit)
  }
}

function findControl(tree, { id, name }) {
  let hit = null
  walkTree(tree, (node) => {
    if (hit) return
    if (id && String(node.id) === String(id)) hit = node
    else if (!id && name && node.name === name) hit = node
  })
  return hit
}

function readField(control, field) {
  if (!control) return undefined
  if (Object.prototype.hasOwnProperty.call(control, field)) return control[field]
  if (control.box && Object.prototype.hasOwnProperty.call(control.box, field)) return control.box[field]
  return undefined
}

function makeQuery(snap) {
  return {
    var(entityType, name) {
      return luaValueFromJson(snap.server?.vars?.[entityType]?.[name]?.value ?? null)
    },
    logs() {
      return (snap.logs || []).map((row) => row.text)
    },
    logContains(text) {
      return (snap.logs || []).some((row) => String(row.text || '').includes(String(text)))
    },
    serverLogs() {
      return (snap.server?.logs || snap.serverLogs || []).map((row) => row.text)
    },
    serverLogContains(text) {
      return (snap.server?.logs || snap.serverLogs || []).some((row) => String(row.text || '').includes(String(text)))
    },
    control(name) {
      const node = findControl(snap.tree, { name: String(name) })
      if (!node) return null
      return {
        id: node.id,
        name: node.name,
        kind: node.kind,
        active: node.active,
        visible: node.visible,
        activeInHierarchy: node.activeInHierarchy,
        visibleInHierarchy: node.visibleInHierarchy,
        raycastTarget: node.raycastTarget,
        acceptsPointer: node.acceptsPointer,
        ...(node.kind === 'container' ? {
          showCursor: node.showCursor,
          disableCursorEventPassthrough: node.disableCursorEventPassthrough,
        } : {}),
        pressed: node.pressed,
        text: node.text,
        interactable: node.interactable,
        ...(node.kind === 'image' ? {
          primitive: node.primitive,
          imageSource: node.imageSource,
          imageId: node.imageId,
          imageType: node.imageType,
          imageTypeAccess: node.imageTypeAccess,
          luaImageType: node.luaImageType,
          imageIssue: node.imageIssue,
        } : {}),
      }
    },
    signals(direction) {
      const key = direction === 'outbound' ? 'outbound' : 'inbound'
      return (snap.server?.[key] || []).map((row) => ({ name: row.name, values: luaValueFromJson(row.values) }))
    },
  }
}

// Match only requested fields. Keep the full identity on a null mismatch so
// a failed release shows which control still owns the pointer.
function observedFields(expected, actual) {
  if (actual == null || !expected || typeof expected !== 'object') return actual ?? null
  return Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, observedFields(v, actual[k])]))
}

function evalJsonAssert(assert, snap) {
  if (assert.kind === 'hit') {
    const { target, stack, cursor } = snap.probe
    const expected = { target: assert.equals }
    const actual = { target: target?.targetName ?? null }
    if (assert.id !== undefined) {
      expected.id = assert.id
      actual.id = target ? String(target.targetId) : null
    }
    if (assert.cursorEnabled !== undefined) {
      expected.cursorEnabled = assert.cursorEnabled
      actual.cursorEnabled = cursor.enabled
    }
    if (assert.cursor !== undefined) {
      expected.cursor = assert.cursor
      actual.cursor = observedFields(assert.cursor, cursor)
    }
    const ok = same(actual, expected)
    const context = stack.slice(0, 12)
    // Expanded hidden template references can fill the entire diagnostic tail.
    if (target && !context.includes(target)) context[11] = target
    const gate = cursor?.enabledBy
    const status = cursor ? ` cursorEnabled=${cursor.enabled}${gate ? ` (${gate.name}#${gate.id})` : ''}` : ''
    const id = actual.id === expected.id ? '' : ` id=${actual.id} expected=${expected.id}`
    const detail = !ok && assert.cursor ? ` cursor=${JSON.stringify(actual.cursor)}` : ''
    const message = ok ? '' : `(${assert.x}, ${assert.y})${id}${status}${detail} ${context.map(row => `${row.name}#${row.id} [${row.reason}]`).join(' → ')}`
    // Older hit checks always returned a target name, even when testing an ID.
    if (assert.cursorEnabled === undefined && assert.cursor === undefined) {
      return { ok, actual: actual.target, expected: expected.target, message }
    }
    return { ok, actual, expected, message }
  }
  if (assert.kind === 'log') {
    const logs = assert.source === 'server'
      ? (snap.server?.logs || snap.serverLogs || [])
      : (snap.logs || [])
    const hit = logs.some((row) => {
      if (assert.level && row.level !== assert.level) return false
      return String(row.text || '').includes(assert.contains)
    })
    return hit
      ? { ok: true, actual: assert.contains }
      : { ok: false, actual: logs.map((row) => row.text).slice(-8), expected: assert.contains }
  }
  if (assert.kind === 'control') {
    const node = findControl(snap.tree, assert)
    const actual = readField(node, assert.field)
    if (actual !== undefined && same(actual, assert.equals)) return { ok: true, actual }
    // Reports cross JSON boundaries. Preserve the reason an observation is
    // missing: null is a valid value for imageType, imageIssue and raycasts.
    const control = { id: node?.id ?? (assert.id || null), name: node?.name ?? (assert.name || ''), field: assert.field }
    if (!node) control.missing = 'control'
    else if (actual === undefined) control.missing = 'field'
    const path = controlPath(control)
    return { ok: false, actual: actual ?? null, expected: assert.equals, control,
      message: control.missing ? `${control.missing} not found: ${path}` : path }
  }
  if (assert.kind === 'var') {
    const bag = snap.server?.vars?.[assert.entityType]
    const missing = !bag || !Object.prototype.hasOwnProperty.call(bag, assert.name)
    const actual = missing ? null : bag[assert.name].value
    return same(actual, assert.equals)
      ? { ok: true, actual }
      : { ok: false, actual, expected: assert.equals }
  }
  if (assert.kind === 'signal') {
    const list = assert.direction === 'outbound' ? (snap.server?.outbound || []) : (snap.server?.inbound || [])
    const hit = list.find((row) => row.name === assert.name && (assert.values === undefined || same(row.values, assert.values)))
    return hit
      ? { ok: true, actual: hit.values }
      : { ok: false, actual: list.map((row) => ({ name: row.name, values: row.values })), expected: { name: assert.name, values: assert.values ?? null } }
  }
  if (assert.kind === 'tree') {
    const exists = Boolean(findControl(snap.tree, { name: assert.name }))
    return exists === assert.exists
      ? { ok: true, actual: exists }
      : { ok: false, actual: exists, expected: assert.exists }
  }
  return { ok: false, message: `unsupported assert kind ${assert.kind}` }
}

function evalLuaAssert(source, snap) {
  const rt = createRuntime()
  try {
    rt.evalQueryScript(source, makeQuery(snap))
    return { ok: true, actual: true }
  } catch (err) {
    return { ok: false, message: err?.message || String(err) }
  } finally {
    rt.destroy()
  }
}

export function evaluateAssert(assert, snap) {
  if (assert.kind === 'lua') return evalLuaAssert(assert.source, snap)
  return evalJsonAssert(assert, snap)
}
