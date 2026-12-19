import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createWebServer } from '../../web/server.js'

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

async function projectFixture(t, name) {
  const workspace = mkdtempSync(join(tmpdir(), `qxqy-mcp-${name}-`))
  const server = startServer(workspace)
  t.after(async () => { await stopServer(server); rmSync(workspace, { recursive: true, force: true }) })
  const call = async (name, args = {}) => {
    const { result } = await server.request('tools/call', { name, arguments: args })
    if (result.isError) throw new Error(result.content[0].text)
    return result.structuredContent
  }
  await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1' } })
  const { handle } = await call('qxqy_project_open')
  return { server, call, handle, workspace }
}

test('MCP imports a script and checks server logic without replacing the running round', async t => {
  const { call, handle } = await projectFixture(t, 'import')
  const initial = await call('qxqy_server_logic_get', { handle })
  const { snapshot } = await call('qxqy_studio_import', {
    handle, expectedRevision: initial.version, format: 'lua', filename: 'sample.lua', data: Buffer.from('return 17').toString('base64'),
  })
  assert.ok(snapshot.scripts.some(script => script.path === 'sample.lua' && script.source === 'return 17'))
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
    snap = await call('qxqy_studio_patch', { handle, op })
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
  const saved = await call('qxqy_studio_get', { handle: loaded.handle })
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
  const patch = (expectedRevision, changes) => call('qxqy_studio_patch', { handle, op: { op: 'patchServerLogic', expectedRevision, changes } })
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
      'qxqy_project_open', 'qxqy_project_save', 'qxqy_studio_get', 'qxqy_studio_patch',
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
    assert.equal(patched.result.structuredContent.save.name, 'MCP test')

    const syncConfig = { version: 1, workspaceDir: '', clientImportRoot: join(workspace, 'client'), clientSubdir: '' }
    const configured = await server.request('tools/call', {
      name: 'qxqy_script_sync', arguments: { handle, action: 'configure', args: { config: syncConfig, expectedRevision: patched.result.structuredContent.version } },
    })
    assert.deepEqual(configured.result.structuredContent.scriptSync, syncConfig)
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
      arguments: { handle },
    })
    assert.equal(screenshot.result.content[1].type, 'image')
    assert.equal(screenshot.result.content[1].mimeType, 'image/png')
    assert.ok(screenshot.result.content[1].data.length > 100)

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
  await call('qxqy_studio_play', { handle, action: 'start' })
  const { captureId, frame } = await call('qxqy_studio_play_screenshot', { handle, inspect: true })
  await call('qxqy_studio_play', { handle, action: 'step' })
  await call('qxqy_studio_play', { handle, action: 'stop' })
  const annotate = args => call('qxqy_studio_play_annotate', { handle, ...args })
  const { reviewId, url } = await annotate({ action: 'show', captureId, annotations: [
    { type: 'box', targetId: 'n2', text: 'Title' }, { type: 'arrow', targetId: 2, delta: { x: 0, y: 20 } },
  ] })
  assert.equal(url, `${app.url}/editor/play?review=1#${reviewId}`)
  const before = await annotate({ action: 'get', reviewId })
  assert.equal(before.submitted, false)
  assert.equal(before.state.frame, frame)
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
  const step = await play('step', { dt: 2, inspect: true })
  assert.equal(step.time, 2)
  assert.equal(step.frame, 1)
  assert.equal(step.tree[0].children.find(node => node.kind === 'textbox').text, '2.00')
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
