import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createWebServer } from '../../web/server.js'
import { addVideoFrame, newTimeline } from '../../studio/play/video-timeline.js'

const mcpDir = fileURLToPath(new URL('..', import.meta.url))
const entry = join(mcpDir, 'index.js')

function startServer(workspace, webUrl) {
  const child = spawn(process.execPath, [entry, '--workspace', workspace, ...(webUrl ? ['--web-url', webUrl] : [])], {
    cwd: mcpDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let buffer = ''
  const responses = new Map()
  const diagnostics = []
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => diagnostics.push(chunk))
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      const message = JSON.parse(line)
      responses.get(message.id)?.resolve(message)
      responses.delete(message.id)
    }
  })
  let id = 0
  return {
    child,
    diagnostics,
    request(method, params = {}) {
      const requestId = ++id
      return new Promise((resolve, reject) => {
        responses.set(requestId, { resolve, reject })
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`)
      })
    },
    notify(method, params = {}) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
    },
  }
}

async function stopServer(server) {
  server.child.kill()
  await once(server.child, 'exit')
}

test('MCP script sync saves, previews and applies selected updates with backups and handle isolation', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'qxqy-mcp-sync-'))
  const workspace = join(temp, 'workspace')
  const target = join(temp, 'default_import_file')
  mkdirSync(join(workspace, 'game'), { recursive: true })
  mkdirSync(join(target, 'game'), { recursive: true })
  const original = Buffer.from('-- original\r\n')
  writeFileSync(join(target, 'game/main.lua'), original)
  writeFileSync(join(target, 'keep.lua'), '-- other project')
  writeFileSync(join(workspace, 'game/main.lua'), '-- updated')
  writeFileSync(join(workspace, 'game/module.lua'), '-- module v1')
  writeFileSync(join(workspace, 'game/unregistered.lua'), '-- not in the save')
  const server = startServer(workspace)
  const call = async (name, args = {}) => {
    const response = await server.request('tools/call', { name, arguments: args })
    assert.ok(response.result && !response.result.isError, JSON.stringify(response))
    return response.result.structuredContent
  }
  try {
    await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'script-sync-test', version: '1' } })
    const listed = await server.request('tools/list')
    const syncTool = listed.result.tools.find(tool => tool.name === 'qxqy_script_sync')
    assert.ok(syncTool.inputSchema.properties.action.enum.includes('save'))
    assert.ok(syncTool.inputSchema.properties.action.enum.includes('apply'))
    const { handle } = await call('qxqy_project_open')
    let snapshot = await call('qxqy_studio_get', { handle })
    for (const [path, source] of [['game/main.lua', '-- updated'], ['game/module.lua', '']]) {
      snapshot = await call('qxqy_studio_patch', { handle, op: { op: 'addScript', path, source, expectedRevision: snapshot.version } })
    }
    const config = { version: 1, workspaceDir: 'game', clientImportRoot: target, clientSubdir: 'game' }
    snapshot = await call('qxqy_script_sync', { handle, action: 'configure', args: { config, expectedRevision: snapshot.version } })
    const saved = await call('qxqy_script_sync', { handle, action: 'save', args: { path: 'game.save.json', expectedRevision: snapshot.version } })
    assert.equal(saved.path, 'game.save.json')
    assert.deepEqual(JSON.parse(readFileSync(join(workspace, saved.path), 'utf8')).scriptSync, config)
    let plan = await call('qxqy_script_sync', { handle, action: 'preview' })
    const main = plan.rows.find(row => row.path === 'game/main.lua')
    const module = plan.rows.find(row => row.path === 'game/module.lua')
    assert.equal(main.status, '覆盖')
    assert.equal(module.status, '新增')
    assert.deepEqual(readFileSync(join(target, 'game/main.lua')), original, 'preview must not copy')
    const refused = await server.request('tools/call', { name: 'qxqy_script_sync', arguments: { handle, action: 'apply', args: { planId: plan.id, scriptIds: [main.id] } } })
    assert.equal(refused.result.isError, true)
    assert.match(refused.result.content[0].text, /确认/)
    const other = await call('qxqy_project_open', { path: saved.path })
    const crossHandle = await server.request('tools/call', { name: 'qxqy_script_sync', arguments: { handle: other.handle, action: 'apply', args: { planId: plan.id, scriptIds: [main.id], confirmed: true } } })
    assert.equal(crossHandle.result.isError, true)
    assert.deepEqual(readFileSync(join(target, 'game/main.lua')), original)
    const copied = await call('qxqy_script_sync', { handle, action: 'apply', args: { planId: plan.id, scriptIds: [main.id], confirmed: true } })
    assert.equal(copied.completed, true, JSON.stringify(copied))
    assert.equal(copied.results.length, 1)
    assert.deepEqual(readFileSync(join(copied.backupRoot, 'game/main.lua')), original)
    assert.equal(readFileSync(join(target, 'game/main.lua'), 'utf8'), '-- updated')
    assert.equal(existsSync(join(target, 'game/module.lua')), false)
    assert.equal(existsSync(join(target, 'game/unregistered.lua')), false)
    assert.equal(readFileSync(join(target, 'keep.lua'), 'utf8'), '-- other project')
    assert.deepEqual((await call('qxqy_script_sync', { handle, action: 'status' })).lastResult, copied)
    const reused = await server.request('tools/call', { name: 'qxqy_script_sync', arguments: { handle, action: 'apply', args: { planId: plan.id, scriptIds: [main.id], confirmed: true } } })
    assert.equal(reused.result.isError, true)
    plan = await call('qxqy_script_sync', { handle, action: 'preview' })
    writeFileSync(join(workspace, 'game/module.lua'), '-- module v2')
    const stale = await server.request('tools/call', { name: 'qxqy_script_sync', arguments: { handle, action: 'apply', args: { planId: plan.id, scriptIds: [module.id], confirmed: true } } })
    assert.equal(stale.result.isError, true)
    assert.match(stale.result.content[0].text, /已变化/)
    assert.equal(existsSync(join(target, 'game/module.lua')), false)
    plan = await call('qxqy_script_sync', { handle, action: 'preview' })
    const added = await call('qxqy_script_sync', { handle, action: 'apply', args: { planId: plan.id, scriptIds: [module.id], confirmed: true } })
    assert.equal(added.completed, true, JSON.stringify(added))
    assert.equal(readFileSync(join(target, 'game/module.lua'), 'utf8'), '-- module v2')
  } finally {
    await stopServer(server)
    rmSync(temp, { recursive: true, force: true })
  }
})

async function projectFixture(t, name, { web = false } = {}) {
  const workspace = mkdtempSync(join(tmpdir(), `qxqy-mcp-${name}-`))
  const app = web ? await createWebServer({ workspace, port: 0 }) : null
  const server = startServer(workspace, app?.url)
  t.after(async () => { await stopServer(server); await app?.close(); rmSync(workspace, { recursive: true, force: true }) })
  const call = async (name, args = {}) => {
    const { result } = await server.request('tools/call', { name, arguments: args })
    if (result.isError) throw new Error(result.content[0].text)
    return result.structuredContent
  }
  await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1' } })
  const { handle } = await call('qxqy_project_open')
  return { server, call, handle, workspace, app }
}

test('MCP builds a four-state button in one batch, rejects stale retries and saves one undoable edit', async t => {
  const { server, call, handle } = await projectFixture(t, 'batch')
  const tools = (await server.request('tools/list')).result.tools
  const tool = name => tools.find(item => item.name === `qxqy_studio_${name}`)
  assert.equal(tool('query').annotations.readOnlyHint, true)
  assert.deepEqual(tool('batch').inputSchema.required, ['handle', 'assetType', 'expectedRevision', 'ops'])
  assert.ok(tool('patch').inputSchema.properties.op.properties.op.enum.includes('undo'))
  const query = args => call('qxqy_studio_query', { handle, ...args })
  const { rows, version, assetType } = await query({ kind: 'container' })
  const states = ['defaultChildId', 'hoverChildId', 'pressedChildId', 'unavailableChildId']
  const ops = [{ op: 'add', parentId: rows[0].id, kind: 'button', name: 'MenuStart', as: 'btn' }]
  for (const key of states) ops.push(
    { op: 'add', parentId: '$btn', kind: 'container', as: key },
    { op: 'add', parentId: `$${key}`, kind: 'textbox', as: `label_${key}` },
    { op: 'set', id: `$label_${key}`, key: 'text', value: 'Start!' },
    { op: 'add', parentId: `$${key}`, kind: 'image' },
    { op: 'set', id: '$btn', key, value: `$${key}` },
  )
  const batch = args => call('qxqy_studio_batch', { handle, assetType, expectedRevision: version, ops, ...args })
  await assert.rejects(query({ underID: 'not-a-filter' }), /underID/)
  await assert.rejects(batch({ dryrun: true }), /dryrun/)
  await assert.rejects(batch({ query: { underID: '$btn' } }), /underID/)
  await assert.rejects(batch({ ops: [...ops, { op: 'set', id: '$missing', key: 'visible', value: true }] }), /step 22.*missing/)
  const preview = await batch({ dryRun: true, query: { underId: '$btn', text: 'Start!' } })
  assert.equal(preview.query.total, 4)
  assert.equal(preview.storage.dirty, false)
  assert.equal((await query({ name: 'MenuStart' })).total, 0)
  const receipt = await batch({})
  assert.equal(receipt.changed, true)
  assert.equal(receipt.version, version + 1)
  assert.equal(receipt.storage.dirty, true)
  assert.equal(receipt.operations, 21)
  assert.equal(receipt.created.length, 13)
  assert.deepEqual(receipt.created, preview.created)
  assert.ok(Buffer.byteLength(JSON.stringify(receipt)) < 2048)
  await assert.rejects(batch({}), /revision conflict/)
  const id = receipt.created[0].id
  const view = await query({ id, inspect: true })
  for (const key of states) {
    assert.equal(view.inspector.fields.find(row => row.key === key).value, receipt.created.find(row => row.as === key).id)
  }
  assert.equal((await query({ text: 'start!', underId: id })).total, 4)
  assert.equal((await query({ text: 'start!', parentId: id })).total, 0)
  assert.deepEqual((await query({ parentId: id })).rows.map(row => row.kind), Array(4).fill('container'))
  const revert = (op, expectedRevision) => call('qxqy_studio_patch', { handle, op: { op, expectedRevision } })
  const undone = await revert('undo', receipt.version)
  assert.equal(undone.storage.dirty, false)
  assert.equal((await query({ id })).total, 0)
  const redone = await revert('redo', undone.version)
  const { path } = await call('qxqy_project_save', { handle, expectedRevision: redone.version, path: 'button.save.json' })
  const other = await call('qxqy_project_open', { path })
  const restored = await query({ handle: other.handle, id, inspect: true })
  assert.deepEqual(restored.inspector, view.inspector)
  assert.equal(restored.storage.path, path)
})

test('MCP selects authoring fields and keeps large script sources out of both response formats (#38)', async t => {
  const { server, call, handle } = await projectFixture(t, 'fields')
  const tools = (await server.request('tools/list')).result.tools
  for (const name of ['qxqy_studio_get', 'qxqy_studio_patch']) {
    const { properties } = tools.find(tool => tool.name === name).inputSchema
    for (const key of ['fields', 'exclude', 'full', 'includeScriptSource', 'scriptIds', 'controlIds']) assert.ok(properties[key], key)
  }
  const get = options => call('qxqy_studio_get', { handle, ...options })
  const small = async (name, args) => {
    const { result } = await server.request('tools/call', { name, arguments: { handle, ...args } })
    assert.ok(!result.isError, result.content[0].text.slice(0, 200))
    assert.ok(Buffer.byteLength(result.content[0].text) <= 64 * 1024)
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    return result.structuredContent
  }
  const source = '--' + 'a'.repeat(192378)
  const { version } = await get({ fields: ['version'] })
  const added = await small('qxqy_studio_patch', { op: { op: 'addScript', path: 'large.lua', source, expectedRevision: version } })
  assert.equal(added.applied, 'addScript')
  assert.ok(added.scriptId && added.storage.dirty)
  assert.ok(Buffer.byteLength(JSON.stringify(added)) < 1024)
  const snap = await small('qxqy_studio_get')
  for (const key of ['save', 'scripts', 'root']) assert.ok(!(key in snap) && !(key in added))
  for (const key of ['tree', 'boxes', 'inspector']) assert.ok(key in snap && !(key in added))
  assert.deepEqual(await get({ fields: ['version'] }), { version: added.version })
  const { boxes, tree, ...rest } = snap
  assert.deepEqual(await get({ exclude: ['tree', 'boxes'] }), rest)
  const id = boxes[0].id
  assert.deepEqual(await get({ fields: ['tree', 'boxes'], controlIds: [id] }), {
    tree: tree.filter(row => row.id === id), boxes: [boxes[0]],
  })
  const metadata = await small('qxqy_studio_get', { fields: ['save', 'scripts'] })
  assert.deepEqual(metadata.scripts, metadata.save.assets.scripts)
  assert.ok(metadata.scripts.every(row => !('source' in row)))
  assert.equal(metadata.scripts.find(row => row.id === added.scriptId).sourceLength, source.length)
  const one = await get({ fields: ['scripts'], includeScriptSource: true, scriptIds: [added.scriptId] })
  assert.equal(one.scripts.length, 1)
  assert.equal(one.scripts[0].source, source)
  assert.deepEqual(await get({ fields: ['scripts'], includeScriptSource: true, scriptIds: ['missing'] }), { scripts: [] })
  const full = await get({ full: true })
  assert.ok(full.root && full.save.assets.scripts.some(row => row.source === source))
  assert.deepEqual(full.scripts, full.save.assets.scripts)
  const op = { op: 'renameSave', name: 'After edit', expectedRevision: added.version }
  for (const options of [{ fields: ['missing'] }, { exclude: ['version'] }, { full: true, fields: ['tree'] },
    { fields: [] }, { includeScriptSource: 'false' }, { controlIds: [123] }]) {
    await assert.rejects(call('qxqy_studio_patch', { handle, op, ...options }))
  }
  assert.deepEqual(await get({ fields: ['name', 'version'] }), { name: full.save.name, version: added.version })
  const renamed = await small('qxqy_studio_patch', { op })
  assert.equal(renamed.name, op.name)
  const { path } = await call('qxqy_project_save', { handle, path: 'fields.save.json', expectedRevision: renamed.version })
  const loaded = await small('qxqy_studio_load', { path })
  assert.equal(loaded.snapshot.name, op.name)
  assert.equal(loaded.snapshot.storage.dirty, false)
  assert.equal(loaded.snapshot.scripts, undefined)
  const legacy = await call('qxqy_studio_patch', { handle, full: true, op: { ...op, expectedRevision: loaded.snapshot.version } })
  assert.ok(legacy.root && legacy.scripts.some(row => row.source === source))
})

test('MCP field selection preserves asset-specific data and GUID operation receipts', async t => {
  const { call, handle } = await projectFixture(t, 'guid-fields')
  const get = options => call('qxqy_studio_get', { handle, ...options })
  const patch = (op, options) => call('qxqy_studio_patch', { handle, op, ...options })
  const start = await get({ fields: ['version'] })
  const selected = await patch({ op: 'selectAsset', assetType: 'client-control-template', expectedRevision: start.version })
  const full = await get({ full: true })
  assert.equal(selected.version, full.version)
  for (const key of Object.keys(full)) {
    const partial = await get({ fields: [key], includeScriptSource: ['save', 'scripts'].includes(key) })
    assert.deepEqual(partial, { [key]: full[key] }, key)
  }
  const change = await patch({ op: 'setControlGuid', id: full.tree[0].id, guid: 1073900100, expectedRevision: selected.version })
  assert.equal(change.controlGuidChanges[0].newGuid, 1073900100)
  const preview = await patch({ op: 'previewControlGuidSync', expectedRevision: change.version }, { fields: ['version'] })
  assert.ok(preview.controlGuidSyncPreview.id)
  assert.equal(preview.controlGuidSyncPreview.changes, 1)
  assert.equal(preview.version, change.version)
})

test('MCP omits oversized default sections as a whole and lets the caller retrieve them explicitly', async t => {
  const { call, handle } = await projectFixture(t, 'budget')
  const { version, selectedId } = await call('qxqy_studio_get', { handle })
  const name = '控件'.repeat(12000)
  const edited = await call('qxqy_studio_patch', { handle, op: { op: 'set', id: selectedId, key: 'name', value: name, expectedRevision: version } })
  const snap = await call('qxqy_studio_get', { handle })
  assert.equal(snap.version, edited.version)
  assert.ok(Buffer.byteLength(JSON.stringify(snap)) <= 64 * 1024)
  assert.ok(snap.omittedFields.includes('tree') && !('tree' in snap))
  assert.match(snap.hint, /fields/)
  const selected = await call('qxqy_studio_get', { handle, fields: ['tree'], controlIds: [selectedId] })
  assert.equal(selected.tree[0].name, name)
})

test('MCP imports a script and checks server logic without replacing the running round', async t => {
  const { call, handle } = await projectFixture(t, 'import')
  const initial = await call('qxqy_server_logic_get', { handle })
  const { snapshot } = await call('qxqy_studio_import', {
    handle, expectedRevision: initial.version, format: 'lua', filename: 'sample.lua', data: Buffer.from('return 17').toString('base64'),
  })
  assert.ok(!snapshot.scripts && !snapshot.save && !snapshot.root)
  const { scripts } = await call('qxqy_studio_get', { handle, includeScriptSource: true })
  assert.ok(scripts.some(script => script.path === 'sample.lua' && script.source === 'return 17'))
  const play = action => call('qxqy_studio_play', { handle, action })
  assert.equal((await play('start')).playerCount, 1)
  const updated = await call('qxqy_server_logic_patch', { handle, expectedRevision: snapshot.version, changes: { playerCount: 2 } })
  await assert.rejects(call('qxqy_project_save', { handle, expectedRevision: snapshot.version, path: 'stale.json' }), /revision conflict/)
  assert.equal((await call('qxqy_server_logic_test', { handle, expectedRevision: updated.version })).playerCount, 2)
  assert.equal((await play('get')).playerCount, 1)
  await play('stop')
})

test('MCP lists, previews and exports a server graph for one listener entity', async t => {
  const { server, call, handle, workspace } = await projectFixture(t, 'server-export')
  const { result } = await server.request('tools/list')
  const fields = result.tools.find(tool => tool.name === 'qxqy_studio_export').inputSchema.properties.args.properties
  for (const key of ['entityType', 'graphId', 'levelGuid', 'entityBindings', 'notificationBindings', 'referenceGias']) assert.ok(fields[key], key)
  const { version } = await call('qxqy_server_logic_get', { handle })
  const rules = ['Level', 'PlayerSelf'].map(entityType => ({ id: `init${entityType}`, entityType, event: 'entityCreated',
    actions: [{ kind: 'setCustomVariable', entityType, name: 'Score', value: 1 }] }))
  await call('qxqy_server_logic_patch', { handle, expectedRevision: version, changes: { enabled: true, rules } })
  const run = (action, args) => call('qxqy_studio_export', { handle, action, args: { format: 'gia-server', ...args } })
  const { rows, revision } = await run('list')
  assert.deepEqual(rows, rules.map(r => ({ entityType: r.entityType, ruleIds: [r.id] })))
  const args = { entityType: 'Level', expectedRevision: revision }
  const preview = await run('preview', args)
  assert.equal(preview.selection.ruleCount, 1)
  assert.equal(preview.selection.entityType, 'Level')
  assert.ok(preview.warnings.some(w => w.includes('Level.Score')))
  const saved = await run('export', { ...args, path: 'exports/level.gia' })
  assert.deepEqual(saved.selection, preview.selection)
  assert.ok(readFileSync(join(workspace, saved.path)).includes('Level'))
})

test('MCP advertises button authoring and runs a saved template script without a sync directory', async t => {
  const { server, call, handle, workspace } = await projectFixture(t, 'button')
  const { result } = await server.request('tools/list')
  const fields = result.tools.find(tool => tool.name === 'qxqy_studio_patch').inputSchema.properties.op.properties
  let snap = await call('qxqy_studio_get', { handle })
  const patch = async operation => {
    const op = { ...operation, expectedRevision: snap.version }
    assert.ok(fields.op.enum.includes(op.op), `unlisted operation: ${op.op}`)
    for (const key of Object.keys(op)) assert.ok(fields[key], `unlisted parameter: ${key}`)
    if (op.kind) assert.ok(fields.kind.enum.includes(op.kind))
    const output = op.op === 'addTemplate' ? { fields: ['selectedId', 'inspector'] } : {}
    snap = await call('qxqy_studio_patch', { handle, op, ...output })
    return snap.selectedId
  }
  const host = snap.mountTargets.find(row => row.assetType === 'server-control-template' && row.kind === 'container')
  const controlAsset = 'client-control-template'
  await patch({ op: 'selectAsset', assetType: controlAsset })
  const id = await patch({ op: 'addTemplate', kind: 'button', name: 'StartButton' })
  const guid = snap.inspector.guid
  const states = ['defaultChildId', 'hoverChildId', 'pressedChildId', 'unavailableChildId']
  for (const key of states) {
    const value = await patch({ op: 'add', parentId: id, kind: 'container', name: key })
    await patch({ op: 'add', parentId: value, kind: 'textbox' })
    await patch({ op: 'add', parentId: value, kind: 'image' })
    await patch({ op: 'set', id, key, value })
  }
  await patch({ op: 'addScript', path: 'test_button.lua', controlId: id, controlAsset,
    source: 'function OnStart() print("mounted", script.object.name) end' })
  await patch({ op: 'addScript', path: 'main.lua', controlId: host.id, controlAsset: host.assetType,
    source: `function OnStart() game.InstantiateClientUIControl(${guid}, script.object) end` })
  const { path } = await call('qxqy_project_save', { handle, path: 'button.save.json' })
  assert.equal(existsSync(join(workspace, 'test_button.lua')), false)
  const loaded = await call('qxqy_project_open', { path })
  const saved = await call('qxqy_studio_get', { handle: loaded.handle, fields: ['root', 'scriptSync'] })
  assert.equal(saved.scriptSync, null)
  const button = saved.root.children.find(node => node.id === id)
  for (const key of states) {
    const child = button.children.find(node => node.id === button[key])
    assert.equal(child.name, key)
    assert.deepEqual(child.children.map(node => node.kind), ['textbox', 'image'])
  }
  const play = action => call('qxqy_studio_play', { handle: loaded.handle, action })
  const started = await play('start')
  assert.ok(started.logs.some(row => row.text.includes('mounted\tStartButton')), JSON.stringify(started.logs))
  await play('stop')
})

test('MCP configures server sections atomically and plays the saved project with its own player count', async t => {
  const { call, handle } = await projectFixture(t, 'logic')
  const patch = (expectedRevision, changes) => call('qxqy_studio_patch', { handle, fields: ['serverLogic'], op: { op: 'patchServerLogic', expectedRevision, changes } })
  const initial = await call('qxqy_studio_get', { handle })
  const first = await patch(initial.version, {
    variables: {
      structs: [{ name: 'Round', fields: [{ name: 'Score', type: 'Int', default: 3 }] }],
      defs: [{ entityType: 'Level', name: 'RoundState', type: 'Struct', struct: 'Round' },
        { entityType: 'PlayerSelf', name: 'Bag', type: 'Dict', keyType: 'String', valueType: 'Int', default: { coin: 1 } }],
      saveStructs: [{ name: 'Wallet', fields: [{ name: 'Gold', type: 'Int', default: 7 }] }],
      saveTemplates: [{ index: 1, name: 'Progress', entries: [{ index: 1, struct: 'Wallet', maxRows: 2 }] }], activeTemplateIndex: 1,
    },
    signalSchemas: [{ name: 'Reward', params: [{ name: 'Amount', type: 'Int' }] }],
    rules: [{ entityType: 'PlayerSelf', signalName: 'Reward', actions: [
      { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Bag', key: 'coin', value: { fromSignalParam: 'Amount' } },
    ] }, { entityType: 'Player3', event: 'entityCreated', actions: [
      { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Joined', value: true },
    ] }],
  })
  assert.ok(first.serverLogic.variables.projectId)
  await assert.rejects(patch(initial.version, { playerCount: 4 }), /revision conflict/)
  await assert.rejects(patch(first.version, { variables: { saveSlots: 2 } }), /saveSlots/)
  await assert.rejects(patch(first.version, { playerCount: 5, variables: { saveSlot: 51 } }), /saveSlot/)
  assert.deepEqual((await call('qxqy_studio_get', { handle })).serverLogic, first.serverLogic)
  const next = await patch(first.version, { playerCount: 3, variables: { saveSlot: 2 } })
  assert.deepEqual(next.serverLogic, { ...first.serverLogic, playerCount: 3, variables: { ...first.serverLogic.variables, saveSlot: 2 } })
  const { path } = await call('qxqy_project_save', { handle, path: 'logic.save.json' })
  const loaded = await call('qxqy_project_open', { path })
  assert.deepEqual((await call('qxqy_studio_get', { handle: loaded.handle })).serverLogic, next.serverLogic)
  const play = action => call('qxqy_studio_play', { handle: loaded.handle, action })
  const snapshot = await play('start')
  assert.equal(snapshot.playerCount, 3)
  assert.equal(snapshot.server.vars.Player3.Joined.value, true)
  assert.equal(snapshot.server.vars.Player3.Bag.value.coin, 1)
  assert.deepEqual(snapshot.server.vars.Player3['1_chip_1'].value, [{ Gold: 7 }, { Gold: 7 }])
  await play('stop')
})

test('MCP handshake exposes simulator tools and supports an edit/save round trip', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-mcp-'))
  const server = startServer(workspace)
  try {
    const initialized = await server.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    })
    assert.equal(initialized.result.protocolVersion, '2024-11-05')
    assert.equal(initialized.result.serverInfo.name, 'beyond-simulator-mcp')
    assert.ok(initialized.result.capabilities.tools)
    server.notify('notifications/initialized')

    const listed = await server.request('tools/list')
    const names = listed.result.tools.map((tool) => tool.name)
    assert.deepEqual(names, [
      'qxqy_studio_import', 'qxqy_server_logic_get', 'qxqy_server_logic_patch', 'qxqy_server_logic_test',
      'qxqy_studio_export',
      'qxqy_script_sync',
      'qxqy_project_open', 'qxqy_project_save', 'qxqy_studio_query', 'qxqy_studio_batch', 'qxqy_studio_get', 'qxqy_studio_patch',
      'qxqy_studio_play', 'qxqy_studio_ui_screenshot', 'qxqy_studio_play_screenshot', 'qxqy_studio_play_annotate', 'qxqy_studio_load',
      'qxqy_preview_status', 'qxqy_preview_open',
    ])

    const archives = await server.request('tools/call', {
      name: 'qxqy_studio_load',
      arguments: {},
    })
    assert.deepEqual(archives.result.structuredContent.archives, [])

    const opened = await server.request('tools/call', { name: 'qxqy_project_open', arguments: {} })
    assert.equal(opened.result.isError, undefined)
    const handle = opened.result.structuredContent.handle

    const got = await server.request('tools/call', { name: 'qxqy_studio_get', arguments: { handle } })
    const revision = got.result.structuredContent.version
    const patched = await server.request('tools/call', {
      name: 'qxqy_studio_patch',
      arguments: { handle, op: { op: 'renameSave', name: 'MCP test', expectedRevision: revision } },
    })
    assert.equal(patched.result.structuredContent.name, 'MCP test')

    const syncConfig = { version: 1, workspaceDir: '', clientImportRoot: join(workspace, 'client'), clientSubdir: '' }
    const configured = await server.request('tools/call', {
      name: 'qxqy_script_sync', arguments: { handle, action: 'configure', args: { config: syncConfig, expectedRevision: patched.result.structuredContent.version } },
    })
    assert.deepEqual(configured.result.structuredContent.scriptSync, syncConfig)
    assert.equal(configured.result.structuredContent.root, undefined)
    const refused = await server.request('tools/call', { name: 'qxqy_script_sync', arguments: { handle, action: 'apply', args: { confirmed: true } } })
    assert.equal(refused.result.isError, true)

    const saved = await server.request('tools/call', {
      name: 'qxqy_project_save',
      arguments: { handle, path: 'nested/test.save.json' },
    })
    assert.ok(saved.result.structuredContent, JSON.stringify(saved))
    assert.equal(saved.result.structuredContent.path, 'nested/test.save.json')
    assert.equal(saved.result.structuredContent.preview.status, 'not-requested')
    const savedJson = JSON.parse(readFileSync(join(workspace, 'nested', 'test.save.json'), 'utf8'))
    assert.equal(savedJson.format, 'qxqy-simulator-save')
    assert.equal(savedJson.meta.name, 'MCP test')
    assert.deepEqual(savedJson.scriptSync, syncConfig)

    const screenshot = await server.request('tools/call', {
      name: 'qxqy_studio_ui_screenshot',
      arguments: { handle, scale: 1.6 },
    })
    assert.equal(screenshot.result.content[1].type, 'image')
    assert.equal(screenshot.result.content[1].mimeType, 'image/png')
    const ui = screenshot.result.structuredContent
    const png = Buffer.from(screenshot.result.content[1].data, 'base64')
    assert.deepEqual([ui.width, ui.height, ui.pixelWidth, ui.pixelHeight], [1600, 900, 2560, 1440])
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [ui.pixelWidth, ui.pixelHeight])
    assert.equal(ui.coordinates.scale, 1.6)

    const started = await server.request('tools/call', {
      name: 'qxqy_studio_play',
      arguments: { handle, action: 'start', args: {} },
    })
    assert.equal(started.result.structuredContent.running, true)
    const playScreenshot = await server.request('tools/call', {
      name: 'qxqy_studio_play_screenshot',
      arguments: { handle, inspect: true },
    })
    assert.equal(playScreenshot.result.content[1].type, 'image')
    assert.ok(Array.isArray(playScreenshot.result.structuredContent.tree))
    const shot = playScreenshot.result.structuredContent
    assert.deepEqual([shot.pixelWidth, shot.pixelHeight], [shot.width, shot.height])
    assert.equal(shot.coordinates.fromImageTopLeft, 'y = height - imageY')
    const stopped = await server.request('tools/call', {
      name: 'qxqy_studio_play',
      arguments: { handle, action: 'stop', args: {} },
    })
    assert.equal(stopped.result.structuredContent.running, false)
  } finally {
    await stopServer(server)
    rmSync(workspace, { recursive: true, force: true })
  }
})

test('MCP delivers a frozen frame to Web and reads only explicitly submitted edits', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-review-'))
  const app = await createWebServer({ workspace, port: 0 })
  const server = startServer(workspace, app.url)
  t.after(async () => { await stopServer(server); await app.close(); rmSync(workspace, { recursive: true, force: true }) })
  const call = async (name, args) => {
    const { result } = await server.request('tools/call', { name, arguments: args })
    assert.ok(!result.isError, result.content[0].text)
    return result.structuredContent
  }
  const { handle } = await call('qxqy_project_open', {})
  const play = (action, args) => call('qxqy_studio_play', { handle, action, args })
  await play('start', { recordUpdates: true })
  await play('pointer', { type: 'down', x: 800, y: 450 })
  await play('step')
  const held = await play('pointer', { type: 'move', x: 1100, y: 450, probe: { x: 1100, y: 450 } })
  const { captureId, frame, update, cursor, pixelWidth, pixelHeight, coordinates } = await call('qxqy_studio_play_screenshot', { handle, inspect: true, scale: 2 })
  assert.deepEqual([pixelWidth, pixelHeight, coordinates.scale], [3200, 1800, 2])
  assert.equal(update, 1)
  assert.deepEqual(cursor, held.probe.cursor)
  assert.equal(cursor.dragging, true)
  await play('pointer', { type: 'up', x: 1100, y: 450 })
  await play('stop')
  const annotate = args => call('qxqy_studio_play_annotate', { handle, ...args })
  const { reviewId, url } = await annotate({ action: 'show', captureId, annotations: [
    { type: 'box', targetId: 'n2', text: 'Title' }, { type: 'arrow', targetId: 2, delta: { x: 0, y: 20 } },
  ] })
  assert.equal(url, `${app.url}/editor/play?review=1#${reviewId}`)
  const before = await annotate({ action: 'get', reviewId })
  assert.equal(before.submitted, false)
  assert.equal(before.state.frame, frame)
  assert.deepEqual(before.state.cursor, cursor)
  assert.equal(before.state.update, 1)
  assert.deepEqual([before.canvas.width, before.canvas.height], [1600, 900])
  assert.deepEqual(before.annotations[0].rect, { x: 450, y: 680, w: 100, h: 40 })
  assert.deepEqual(before.annotations[1].to, { x: 500, y: 720 })
  const submit = () => fetch(`${app.url}/editor/api/review`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reviewId, action: 'submit', revision: 0, annotations: [{ type: 'point', at: { x: 30, y: 50 }, text: 'User' }] }) })
  assert.equal((await submit()).status, 200)
  assert.equal((await submit()).status, 400)
  const after = await annotate({ action: 'get', reviewId })
  assert.equal(after.submitted, true)
  assert.equal(after.annotations[0].text, 'User')
  assert.equal(after.annotations.length, 1)
})

test('MCP compares a Web recording and a local drag in either direction without treating missing controls as changes', { timeout: 30000 }, async t => {
  const { call, handle, workspace, app } = await projectFixture(t, 'video-diff', { web: true })
  const video = args => call('qxqy_studio_play', { handle, action: 'video', args })
  const clip = await video({ op: 'export', fps: 30, audio: false, wait: true, case: {
    updateDts: [1/30, 1/30, 1/30], events: ['down', 'move', 'up'].map((type, update) =>
      ({ kind: 'pointer', update, type, x: update ? 1100 : 800, y: 450 })),
  } })
  assert.equal(clip.status, 'ready', clip.error)
  const local = clip.videoId, remote = randomUUID()
  const saved = await video({ op: 'save', videoId: local })
  // Use the same encoded pictures with a synthetic Web timeline. The second
  // sample lacks a tree, the third has more changes than both display limits.
  writeFileSync(join(workspace, 'recordings', `${remote}.webm`), readFileSync(join(workspace, saved.path)))
  const track = newTimeline()
  track.duration = clip.duration
  for (const frame of [0, 1, 2, 3]) {
    const at = Math.round(frame * 1000 / 30) / 1000
    const { tree, scene, state } = await video({ op: 'frame', videoId: local, at })
    if (frame === 2) tree.push(...Array.from({ length: 520 }, (_, i) => ({ id: i+10000, name: 'extra', kind: 'image' })))
    addVideoFrame(track, at, { ...state, scene: { ...scene, revision: frame }, tree: frame === 1 ? undefined : tree })
  }
  const published = await fetch(`${app.url}/editor/api/video`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op: 'publish', expectedWorkspace: workspace, videoId: remote, bytes: saved.bytes, fps: 30, track }) })
  assert.equal(published.status, 200, await published.text())
  for (const [revision, at] of [0, .033].entries()) await video({ op: 'annotate', videoId: remote, at, revision,
    annotations: [{ type: 'point', at: { x: 800, y: 450 }, text: 'drag' }] })
  const diff = (baseVideoId, videoId, at) => video({ op: 'diff', baseVideoId, videoId, at })
  const marked = await diff(remote, local)
  assert.deepEqual([marked.changed, marked.skippedFrames, marked.totalChanges], [null, 1, 0])
  assert.deepEqual(marked.frames.map(f => [f.at, f.baseControlsAvailable, f.targetControlsAvailable]),
    [[0, true, true], [.033, false, true]])
  for (const [a, b, direction] of [[remote, local, 'removed'], [local, remote, 'added']]) {
    const missing = await diff(a, b, .033)
    assert.deepEqual([missing.changed, missing.skippedFrames, missing.changes.length], [null, 1, 0])
    const many = await diff(a, b, .067)
    assert.deepEqual([many.changed, many.totalChanges, many.changes.length, many.frames[0].changes.length], [true, 520, 500, 200])
    assert.ok(many.frames[0].truncated && many.changes.every(c => c.change === direction))
    assert.equal((await diff(a, b, .1)).changed, false)
  }
  await video({ op: 'show', videoId: local })
  const web = await call('qxqy_studio_play', { action: 'video', args: { op: 'diff', baseVideoId: remote, videoId: local } })
  assert.deepEqual(web, marked, 'the Web-only path must agree after publication')
})

test('tool failures are returned as MCP isError results', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-mcp-error-'))
  const server = startServer(workspace)
  try {
    const result = await server.request('tools/call', {
      name: 'qxqy_studio_get',
      arguments: { handle: 'missing' },
    })
    assert.equal(result.result.isError, true)
    assert.match(result.result.content[0].text, /unknown project handle/)
  } finally {
    await stopServer(server)
    rmSync(workspace, { recursive: true, force: true })
  }
})

async function clockFixture(t) {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-mcp-clock-'))
  const server = startServer(workspace)
  t.after(async () => {
    await stopServer(server)
    rmSync(workspace, { recursive: true, force: true })
  })
  const raw = async (name, args) => (await server.request('tools/call', { name, arguments: args })).result
  const call = async (name, args) => {
    const result = await raw(name, args)
    assert.notEqual(result.isError, true, JSON.stringify(result))
    return result.structuredContent
  }
  const { handle } = await call('qxqy_project_open', {})
  const snapshot = await call('qxqy_studio_get', { handle })
  await call('qxqy_studio_patch', { handle, op: {
    op: 'addScript', path: 'clock.lua', controlId: 'n1', controlAsset: 'server-control-template',
    expectedRevision: snapshot.version, source: `
local elapsed = 0
function OnStart()
  script:EnableUpdate(true)
end
function OnUpdate(dt)
  elapsed = elapsed + dt
  script.object:GetChild("文本框").text = string.format("%.2f", elapsed)
end`,
  } })
  const play = (action, args = {}) => call('qxqy_studio_play', { handle, action, args })
  return { workspace, raw, call, handle, play }
}

test('MCP preserves measured cursor batches, logical hit coordinates and action keys through save and replay', { timeout: 15000 }, async t => {
  const { server, call, handle } = await projectFixture(t, 'cursor-batches')
  const { result: { tools } } = await server.request('tools/list')
  const properties = name => tools.find(tool => tool.name === `qxqy_studio_${name}`).inputSchema.properties
  const args = properties('play').args.properties
  for (const edge of ['cancel', 'recenter']) assert.ok(args.type.enum.includes(edge))
  for (const axis of ['deltaX', 'deltaY']) assert.equal(args[axis]?.type, 'number', axis)
  for (const flag of ['primaryAction', 'recordUpdates', 'markAsserts']) assert.equal(args[flag].type, 'boolean')
  assert.deepEqual(args.keyHintDevice?.enum, ['auto', 'keyboard', 'controller'])
  assert.equal(args.viewPlayerIndex?.type, 'integer')
  assert.equal(args.stopAtUpdate?.minimum, 0)
  for (const name of ['ui_screenshot', 'play_screenshot']) {
    const { minimum, maximum } = properties(name).scale
    assert.deepEqual([minimum, maximum], [1, 2])
  }
  const { version } = await call('qxqy_studio_get', { handle })
  await call('qxqy_studio_patch', { handle, op: {
    op: 'addScript', path: 'cursor.lua', controlId: 'n1', controlAsset: 'server-control-template',
    expectedRevision: version, source: `
      function OnStart()
        local root = script.object
        root.showCursor = true
        local button = root:FindChild('预设按钮')
        for _, kind in ipairs({'Down', 'Up', 'Click', 'EndDrag'}) do
          button:AddCursorEventListener(Enum.CursorEventType['Cursor'..kind], function() print(kind) end)
        end
        for _, edge in ipairs({'Down', 'Up'}) do
          root:AddKeyEventListener(Enum.KeyEventType['KeyboardNormalAttackKey'..edge], function() print('M'..edge) end)
        end
      end`,
  } })
  const play = (action, args) => call('qxqy_studio_play', { handle, action, args })
  const origin = 'top-left'
  const probe = { x: 800, y: 450 }
  const initial = await play('start', { recordUpdates: true, controlNames: ['Pic', '图片'], keyHintDevice: 'controller' })
  assert.equal(initial.keyHintDevice, 'controller')
  assert.ok(initial.controls.every(c => c.raycastTarget === null && c.acceptsPointer === false))
  assert.deepEqual(initial.controls.map(c => [c.name, c.visible, c.activeInHierarchy, c.visibleInHierarchy,
    c.imageType, c.imageTypeAccess, c.luaImageType, c.imageIssue]), [
    ['Pic', true, true, false, 'Basic', 'rw', 'Basic', null],
    ['图片', true, true, true, null, 'rw', 'Basic', null],
  ])
  const shot = await call('qxqy_studio_play_screenshot', { handle, scale: 1.6 })
  const x = 1280 / shot.coordinates.scale, y = 720 / shot.coordinates.scale
  await play('pointer', { type: 'down', x, y, origin, primaryAction: true })
  await play('step', { dt: 0 })
  const { probe: { cursor, target, update } } = await play('pointer', { type: 'move', x: 1100, y: 480, origin, probe })
  assert.equal(update, 1)
  assert.equal(target.targetName, '预设按钮')
  assert.equal(cursor.capture.id, target.targetId)
  assert.deepEqual(cursor.press, probe)
  assert.deepEqual([cursor.x, cursor.y, cursor.dragging], [1100, 420, true])
  await assert.rejects(play('pointer', { type: 'up', x, y, primaryAction: true, probe: { x } }), /probe/)
  await assert.rejects(play('device', { canvasId: 'mobile-16-9', playerCount: 1, viewPlayerIndex: 2 }), /playerIndex/)
  const held = await play('get', { probe, controlIds: [cursor.capture.id] })
  assert.equal(held.audio.sessionId, initial.audio.sessionId)
  assert.deepEqual(held.probe.cursor, cursor)
  assert.equal(held.historyCount, 2)
  const [button] = held.controls
  assert.deepEqual([button.visibleInHierarchy, button.pressed, button.raycastTarget, button.acceptsPointer], [true,true,true,true])
  await play('step', { dt: .021 })
  await play('pointer', { type: 'up', x, y, origin, primaryAction: true })
  await play('pointer', { type: 'down', x, y })
  await play('pointer', { type: 'move', x: 1100, y: 480, origin })
  await play('pointer', { type: 'up', x: -5, y: 480, origin })
  await play('pointer', { type: 'wheel', x: 650, y: 510, origin, deltaX: -4.5, deltaY: 32 })
  await play('pointer', { type: 'down', x, y })
  const end = await play('pointer', { type: 'cancel', x, y, probe })
  assert.equal(end.probe.cursor.capture, null)
  assert.equal(end.probe.update, 2)
  assert.equal(end.historyCount, 9)
  const expected = ['MDown', 'Down', 'MUp', 'Up', 'Click', 'EndDrag', 'Down', 'Up', 'EndDrag', 'Down', 'Up']
  assert.deepEqual(end.logs.map(row => row.text), expected)
  const saved = await play('saveCase')
  assert.deepEqual(saved.updateDts, [0, .021])
  assert.deepEqual(saved.events.map(row => row.update), [0, 1, 2, 2, 2, 2, 2, 2, 2])
  assert.deepEqual(saved.events[5].payload, { type: 'up', x: -5, y: 420 })
  assert.deepEqual(saved.events[6].payload, { type: 'wheel', x: 650, y: 390, deltaX: -4.5, deltaY: 32 })
  assert.deepEqual(saved.events, (await play('history')).case.events)
  const stop = await play('runCase', { case: saved, stopAtUpdate: 1 })
  assert.deepEqual([stop.passed, stop.stoppedAtUpdate, stop.lastUpdate, stop.snapshot.paused], [null, 1, 2, true])
  const still = await play('get', { inspect: true, compact: true })
  assert.deepEqual(still.cursor, cursor)
  assert.equal(still.update, 1)
  assert.deepEqual((await play('saveCase')).events, saved.events.slice(0, 2))
  await assert.rejects(play('runCase', { case: saved, stopAtUpdate: 3 }), /stopAtUpdate/)
  assert.deepEqual((await play('get', { probe })).probe.cursor, cursor)
  const replay = await play('runCase', { case: { ...saved, asserts: [
    { kind: 'hit', ...probe, cursorEnabled: true, equals: '预设按钮', update: 1, cursor },
    { kind: 'hit', ...probe, equals: '预设按钮', update: 2, cursor: { capture: null, dragging: false, press: null } },
    { kind: 'control', name: 'Pic', field: 'visibleInHierarchy', equals: false, update: 1 },
    { kind: 'control', name: '图片', field: 'imageType', equals: null, update: 1 },
    { kind: 'lua', source: `local pic = query.control('图片')
      assert(pic.luaImageType == 'Basic' and pic.imageTypeAccess == 'rw' and pic.imageIssue == nil)
      assert(pic.raycastTarget == nil and pic.acceptsPointer == false)
      local group = query.control('Group')
      assert(group.showCursor and group.activeInHierarchy and not group.visibleInHierarchy)
      assert(not group.disableCursorEventPassthrough and not group.acceptsPointer)
      assert(not query.control('预设按钮').pressed)
      assert(query.control('Pic').visibleInHierarchy == false)`, update: 2 },
  ] } })
  assert.equal(replay.passed, true)
  assert.deepEqual(replay.results[0].actual.cursor, cursor)
  assert.deepEqual(replay.snapshot.logs.map(row => row.text), expected)
  assert.deepEqual((await play('saveCase')).events, saved.events)
})

test('MCP manual clock advances only on step, including across screenshots and pause/resume (#5)', { timeout: 15000 }, async t => {
  const { call, handle, play } = await clockFixture(t)
  const start = await play('start')
  assert.equal(start.audioMuted, true, 'tool-started play mutes browser audio unless muteAudio is false')
  await delay(250)
  const idle = await play('get')
  assert.equal(idle.audioMuted, true)
  assert.equal(idle.time, start.time, 'waiting between MCP calls must not advance Lua')
  assert.equal(idle.frame, start.frame)
  assert.equal(idle.clockMode, 'manual')
  const profile = options => play('get', { profile: options })
  assert.equal((await profile({ op: 'start' })).profile.latest, 0)
  const step = await play('step', { dt: 2, inspect: true })
  assert.equal(step.time, 2)
  assert.equal(step.frame, 1)
  assert.equal(step.tree[0].children.find(node => node.kind === 'textbox').text, '2.00')
  const measured = await profile({ group: 'script', history: 2 })
  assert.deepEqual(measured.profile.history.map(s => s.frame), [0, 1])
  assert.ok(measured.profile.sample.text > 0)
  assert.equal(measured.profile.ranking.rows[0].writes, measured.profile.sample.writes)
  assert.equal(measured.tree, undefined)
  await delay(250)
  const image = await call('qxqy_studio_play_screenshot', { handle })
  assert.equal(image.time, 2)
  assert.equal(image.frame, 1)
  assert.equal(image.clockMode, 'manual')
  const after = await play('get', { light: true })
  assert.equal(after.time, 2)
  assert.equal(after.frame, 1)
  await play('pause')
  const pausedStep = await play('step', { dt: 0.25 })
  assert.equal(pausedStep.time, 2.25)
  assert.equal(pausedStep.paused, true)
  await play('resume')
  await delay(250)
  assert.equal((await play('get')).time, 2.25)
  const device = await play('device', { canvasId: 'mobile-16-9' })
  assert.equal(device.clockMode, 'manual')
  assert.equal((await profile({})).profile.enabled, false)
  assert.equal(device.time, 0)
  await delay(250)
  assert.equal((await play('get')).time, 0)
})

async function waitForFrames(play, previous) {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    await delay(50)
    const next = await play('get', { light: true })
    if (next.frame > previous.frame) return next
  }
  assert.fail('realtime clock did not advance')
}

test('MCP export lists/previews client controls and writes selected GIA without overwriting files', async t => {
  const { call, raw, handle, workspace } = await clockFixture(t)
  const before = await call('qxqy_studio_get', { handle })
  const list = await call('qxqy_studio_export', { handle, action: 'list' })
  const id = list.rows[0].id
  const args = { controlIds: [id], expectedRevision: list.revision }
  const preview = await call('qxqy_studio_export', { handle, action: 'preview', args })
  assert.equal(preview.snapshot.asset.type, 'client-control-template')
  assert.equal(preview.snapshot.selectedId, id)
  assert.equal(preview.snapshot.root, undefined)
  const full = await call('qxqy_studio_export', { handle, action: 'preview', args, full: true })
  assert.ok(full.snapshot.root)
  const exported = await call('qxqy_studio_export', { handle, action: 'export', args: { ...args, path: 'exports/selected.gia' } })
  assert.equal(exported.selection.templateCount, 1)
  const bytes = readFileSync(join(workspace, exported.path))
  assert.equal(bytes.length, exported.bytes)
  const duplicate = await raw('qxqy_studio_export', { handle, action: 'export', args: { ...args, path: exported.path } })
  assert.equal(duplicate.isError, true)
  assert.deepEqual(readFileSync(join(workspace, exported.path)), bytes)
  const outside = await raw('qxqy_studio_export', { handle, action: 'export', args: { ...args, path: '../outside.gia' } })
  assert.equal(outside.isError, true)
  const base64 = await call('qxqy_studio_export', { handle, action: 'export', args })
  assert.equal(base64.encoding, 'base64')
  assert.deepEqual(await call('qxqy_studio_get', { handle }), before)
})

test('MCP realtime is opt-in, pauses correctly and preserves mode on device changes (#5)', { timeout: 15000 }, async t => {
  const { raw, handle, play } = await clockFixture(t)
  const start = await play('start', { clockMode: 'realtime', fps: 60 })
  assert.equal(start.clockMode, 'realtime')
  assert.equal(start.fps, 60)
  assert.ok((await waitForFrames(play, start)).time > start.time)
  const paused = await play('pause')
  await delay(250)
  assert.equal((await play('get')).time, paused.time)
  await play('resume')
  assert.ok((await waitForFrames(play, paused)).time > paused.time)
  const device = await play('device', { canvasId: 'pc-21-9' })
  assert.equal(device.clockMode, 'realtime')
  assert.equal(device.fps, 60)
  await waitForFrames(play, device)
  const slower = await play('fps', { fps: 30 })
  assert.equal(slower.fps, 30)
  assert.ok(slower.frame > 0, 'fps does not replace the Worker')
  const restarted = await play('start')
  assert.equal(restarted.clockMode, 'manual', 'a fresh MCP start returns to its default')
  assert.equal(restarted.audioMuted, true)
  for (const action of ['start', 'device']) {
    const result = await raw('qxqy_studio_play', { handle, action, args: { canvasId: 'pc-16-9', clockMode: 'invalid' } })
    assert.equal(result.isError, true)
    assert.match(result.content[0].text, /clockMode must be/)
  }
  const unchanged = await play('get')
  assert.equal(unchanged.clockMode, 'manual')
  assert.equal(unchanged.time, restarted.time, 'invalid options must not replace the running worker')
  assert.equal((await play('start', { muteAudio: false })).audioMuted, false)
})

test('MCP stop/load/start uses updated inline and file-backed scripts (#5.3)', { timeout: 15000 }, async t => {
  const { workspace, call, handle, play } = await clockFixture(t)
  await call('qxqy_project_save', { handle, path: 'reload.save.json' })
  const path = join(workspace, 'reload.save.json')
  const archive = JSON.parse(readFileSync(path, 'utf8'))
  for (const sourceKind of ['inline', 'file']) {
    for (const version of [1, 2]) {
      const marker = `${sourceKind}-v${version}`
      const source = `function OnStart() print("${marker}") end`
      archive.assets.scripts[0].source = sourceKind === 'inline' ? source : ''
      writeFileSync(join(workspace, 'clock.lua'), sourceKind === 'inline' ? 'error("inline source must win")' : source)
      writeFileSync(path, JSON.stringify(archive))
      await play('stop')
      await call('qxqy_studio_load', { handle, path: 'reload.save.json' })
      const started = await play('start')
      assert.equal(started.mountError, null)
      assert.deepEqual(started.logs.map(row => row.text), [marker])
    }
  }
})
