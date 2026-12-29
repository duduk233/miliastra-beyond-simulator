import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../lib/index.js'

// Server configuration is plain project data, so the DSH boundary only has to
// prove the registered tools round-trip it: read, replace, export, reload and
// play. Type validation inside variables/rules stays covered by Studio tests.
function serverLogic() {
  return {
    playerCount: 3,
    enabled: true,
    signalSchemas: [
      { name: 'Pay', params: [{ name: 'Amount', type: 'Int' }] },
      { name: 'Paid', params: [{ name: 'Total', type: 'Int' }] },
    ],
    variables: {
      version: 1,
      structs: [{ name: 'RoundInfo', fields: [{ name: 'Number', type: 'Int', default: 1 }] }],
      defs: [
        { entityType: 'Level', name: 'Score', type: 'Int', default: 21 },
        { entityType: 'Level', name: 'Details', type: 'Struct', struct: 'RoundInfo' },
        { entityType: 'Level', name: 'Rates', type: 'Dict', keyType: 'Int', valueType: 'Float', default: { 7: 1 } },
        { entityType: 'PlayerSelf', name: 'Score', type: 'Int', default: 3 },
      ],
      saveStructs: [{
        name: 'Wallet',
        fields: [
          { name: 'Gold', type: 'Int', default: 5 },
          { name: 'Items', type: 'IntList', default: [1], maxLength: 2 },
        ],
      }],
      activeTemplateIndex: 1,
      saveSlot: 1,
      saveTemplates: [{ index: 1, name: '进度', entries: [{ index: 1, struct: 'Wallet', maxRows: 2 }] }],
    },
    rules: [
      {
        id: 'fill-gold',
        entityType: 'Level',
        signalName: 'Pay',
        actions: [{
          kind: 'modifyStruct', entityType: 'Player1', name: '1_chip_1',
          index: 0, field: 'Gold', value: { fromSignalParam: 0 },
        }],
      },
      {
        id: 'reset-ready',
        event: 'entityCreated',
        entityType: 'PlayerSelf',
        actions: [{ kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Ready', value: true }],
      },
    ],
  }
}

test('registered DSH tools round-trip server configuration through patch, export, load and play', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-dsh-server-config-'))
  const tools = [], effects = []
  apply({
    tools: { register(tool) { tools.push(tool) } },
    webServer: { register() {} },
    effect(factory) { effects.push(factory()) },
  })
  t.after(async () => {
    await Promise.all(effects.map(dispose => dispose?.()))
    rmSync(workspace, { recursive: true, force: true })
  })
  const exec = { agent: { id: 'server-config-session', session: { header: { cwd: workspace } } } }
  const call = (name, args = {}) => tools.find(tool => tool.name === name).execute(args, exec)
  const play = (action, args) => call('qxqy_studio_play', args === undefined ? { action } : { action, args: JSON.stringify(args) })

  let snapshot = await call('qxqy_studio_get')
  assert.deepEqual(snapshot.serverLogic.rules, [])
  assert.deepEqual(snapshot.serverLogic.variables.defs.map(def => def.name), ['玩家昵称', '玩家凭证', '玩家序号', '玩家实体'])

  snapshot = await call('qxqy_studio_patch', {
    op: JSON.stringify({ op: 'setServerLogic', expectedRevision: snapshot.version, logic: serverLogic() }),
  })
  const complete = snapshot.serverLogic
  assert.equal(complete.playerCount, 3)
  assert.equal(complete.variables.saveTemplates[0].entries[0].maxRows, 2)
  assert.equal(complete.variables.projectId.length > 0, true)
  assert.deepEqual(complete.signalSchemas[0].params, [{ name: 'Amount', type: 'Int' }])
  assert.deepEqual(complete.rules.map(rule => [rule.entityType, rule.signalName || rule.event]),
    [['Level', 'Pay'], ['PlayerSelf', 'entityCreated']])

  // patchServerLogic merges the changed top-level and variables fields while
  // keeping the untouched arrays and the generated projectId.
  snapshot = await call('qxqy_studio_patch', {
    op: JSON.stringify({
      op: 'patchServerLogic',
      expectedRevision: snapshot.version,
      changes: { playerCount: 2, variables: { saveSlot: 2 } },
    }),
  })
  const authored = snapshot.serverLogic
  assert.equal(authored.playerCount, 2)
  assert.equal(authored.variables.saveSlot, 2)
  assert.equal(authored.variables.projectId, complete.variables.projectId)
  assert.deepEqual(authored.variables.defs, complete.variables.defs)
  assert.deepEqual(authored.variables.structs, complete.variables.structs)
  assert.deepEqual(authored.variables.saveStructs, complete.variables.saveStructs)
  assert.deepEqual(authored.variables.saveTemplates, complete.variables.saveTemplates)
  assert.deepEqual(authored.signalSchemas, complete.signalSchemas)
  assert.deepEqual(authored.rules, complete.rules)

  snapshot = await call('qxqy_studio_patch', {
    op: JSON.stringify({
      op: 'addScript',
      path: 'send-pay.lua',
      controlId: 'n1',
      expectedRevision: snapshot.version,
      source: `
function OnStart()
  local signal = game.ServerSignal('Pay')
  signal:AddInt(42)
  signal:SendSignal()
end`,
    }),
  })
  assert.equal(snapshot.scripts.length, 1)

  const archive = await call('qxqy_studio_export', { action: 'export', args: JSON.stringify({ format: 'save' }) })
  const decoded = JSON.parse(Buffer.from(archive.data, 'base64').toString('utf8'))
  assert.deepEqual(decoded.serverLogic, authored)

  const written = await call('qxqy_studio_export', {
    action: 'export',
    args: JSON.stringify({ format: 'save', path: 'server-config.save.json' }),
  })
  assert.equal(written.path, 'server-config.save.json')
  assert.ok(existsSync(join(workspace, written.path)))
  assert.deepEqual(JSON.parse(readFileSync(join(workspace, written.path), 'utf8')).serverLogic, authored)

  // Replacing the live project must not leak into the saved archive when the
  // tool reloads it from the workspace.
  snapshot = await call('qxqy_studio_patch', {
    op: JSON.stringify({ op: 'setServerLogic', expectedRevision: snapshot.version, logic: { playerCount: 1, rules: [] } }),
  })
  assert.equal(snapshot.serverLogic.playerCount, 1)
  const loaded = await call('qxqy_studio_load', { path: 'server-config.save.json' })
  assert.deepEqual(loaded.snapshot.serverLogic, authored)

  const started = await play('start', { playerCount: 3 })
  assert.equal(started.playerCount, 3)
  assert.equal(started.viewPlayerIndex, 1)
  const vars = (await play('serverGet')).vars
  const byName = (entityType, name) => vars.find(row => row.entityType === entityType && row.name === name)
  assert.equal(byName('Level', 'Score').value, 21)
  assert.deepEqual(byName('Level', 'Details').value, { Number: 1 })
  assert.deepEqual(byName('Level', 'Rates').value, { 7: 1 })
  // The mounted Lua script sends the declared Pay signal during OnStart, so the
  // Level signal rule has already filled row 1 of the save template.
  assert.deepEqual(byName('Player1', '1_chip_1').value, [{ Gold: 42, Items: [1] }, { Gold: 5, Items: [1] }])
  assert.equal(byName('Player2', '1_chip_1').value[0].Gold, 5)
  assert.equal(byName('Player1', 'Ready').value, true)

  await play('serverSet', { entityType: 'Level', name: 'Score', value: 8 })
  await play('serverSet', { entityType: 'Level', name: 'Details', value: { Number: 9 } })
  await play('serverSet', { entityType: 'Level', name: 'Rates', value: { 8: 2.5 } })
  await play('serverSet', { entityType: 'Player1', name: '1_chip_1', value: [{ Gold: 77 }, { Gold: 88 }] })
  assert.equal((await play('serverGet', { entityType: 'Level', name: 'Score' })).value, 8)
  assert.deepEqual((await play('serverGet', { entityType: 'Level', name: 'Details' })).value, { Number: 9 })
  assert.deepEqual((await play('serverGet', { entityType: 'Level', name: 'Rates' })).value, { 8: 2.5 })
  assert.deepEqual((await play('serverGet', { entityType: 'Player1', name: '1_chip_1' })).value,
    [{ Gold: 77, Items: [1] }, { Gold: 88, Items: [1] }])

  // serverSend is the client-script signal direction; its declared schema is
  // enforced before delivery.
  const paid = await play('serverSend', { name: 'Paid', params: [42] })
  assert.deepEqual(paid.server.outbound.map(entry => entry.values), [[42]])
  let invalidSignal
  try { await play('serverSend', { name: 'Paid', params: ['oops'] }) } catch (error) { invalidSignal = error }
  assert.match(invalidSignal?.message || '', /Paid\.Total/)

  await play('stop')
  const restarted = await play('start')
  assert.equal(restarted.playerCount, 2)
  const restartedVars = (await play('serverGet')).vars
  const after = (entityType, name) => restartedVars.find(row => row.entityType === entityType && row.name === name)
  // Regular variables reset; the save-template rows survive the stop/start and
  // the OnStart signal only rewrites row 1.
  assert.equal(after('Level', 'Score').value, 21)
  assert.deepEqual(after('Level', 'Rates').value, { 7: 1 })
  assert.deepEqual(after('Player1', '1_chip_1').value, [{ Gold: 42, Items: [1] }, { Gold: 88, Items: [1] }])
  await play('stop')

  // Arrays are replaced as a whole; sibling variables partitions stay.
  snapshot = await call('qxqy_studio_get')
  snapshot = await call('qxqy_studio_patch', {
    op: JSON.stringify({
      op: 'patchServerLogic',
      expectedRevision: snapshot.version,
      changes: {
        signalSchemas: [{ name: 'Only', params: [] }],
        rules: [{
          id: 'only-rule', signalName: 'Only',
          actions: [{ kind: 'setCustomVariable', entityType: 'Level', name: 'OnlyScore', value: 1 }],
        }],
        variables: { defs: [{ entityType: 'Level', name: 'OnlyScore', type: 'Int', default: 1 }] },
      },
    }),
  })
  assert.deepEqual(snapshot.serverLogic.signalSchemas, [{ name: 'Only', params: [] }])
  assert.deepEqual(snapshot.serverLogic.rules.map(rule => rule.id), ['only-rule'])
  assert.deepEqual(snapshot.serverLogic.variables.defs, [{ entityType: 'Level', name: 'OnlyScore', type: 'Int', default: 1 }])
  assert.deepEqual(snapshot.serverLogic.variables.saveTemplates, complete.variables.saveTemplates)
})
