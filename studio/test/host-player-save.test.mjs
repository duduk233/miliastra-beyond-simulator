import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PlayerSaveStore, readPlayerSaveConfig } from '../host/player-saves.js'
import { SimulatorController } from '../host/controller.js'
import { createStudio } from '../index.js'

const TEMPLATE = {
  index: 1,
  name: '默认',
  entries: [{ index: 1, struct: 'Progress', maxRows: 1, fields: [{ name: 'Gold', type: 'Int', default: 0 }] }],
}

function variables(overrides = {}) {
  return {
    version: 1,
    projectId: 'demo-project',
    activeTemplateIndex: 1,
    saveSlot: 1,
    defs: [],
    saveTemplates: [TEMPLATE],
    ...overrides,
  }
}

function seed(overrides) {
  return { serverLogic: { version: 1, rules: [], variables: variables(overrides) } }
}

function saveFile(workspace, projectId = 'demo-project', slot = 1) {
  return join(workspace, '.qxqy', 'profiles', projectId, String(slot), 'player-saves.json')
}

function readStored(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function setup(t) {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-player-saves-'))
  const controller = new SimulatorController(workspace, { clockMode: 'manual' })
  controller.studio = createStudio(seed(), { workspacePath: workspace })
  t.after(async () => {
    await controller.dispose()
    rmSync(workspace, { recursive: true, force: true })
  })
  return { controller, workspace }
}

async function setGold(controller, gold, seat = 'Player1') {
  await controller.play('serverSet', { entityType: seat, name: '1_chip_1', value: [{ Gold: gold }] })
}

async function gold(controller, seat = 'Player1') {
  return (await controller.play('serverGet', { entityType: seat, name: '1_chip_1' })).value
}

test('without a workspace or explicit project ID, restarting restores only the edited seat', async t => {
  const controller = new SimulatorController('', { clockMode: 'manual' })
  t.after(() => controller.dispose())
  const template = structuredClone(TEMPLATE)
  template.entries[0].maxRows = 2
  template.entries[0].fields.push({ name: 'Items', type: 'IntList', default: [], maxLength: 20 })
  controller.patch({ op: 'setServerLogic', logic: { variables: { saveTemplates: [template] }, rules: [] } })
  await controller.play('start', { playerCount: 2 })
  await setGold(controller, 999, 'Player2')
  await controller.play('stop')
  await controller.play('start', { playerCount: 2 })
  assert.deepEqual(await gold(controller, 'Player1'), [{ Gold: 0, Items: [] }, { Gold: 0, Items: [] }])
  assert.deepEqual(await gold(controller, 'Player2'), [{ Gold: 999, Items: [] }])
})

test('save config only enables complete, safe project and slot identifiers', () => {
  assert.deepEqual(readPlayerSaveConfig(variables()), { projectId: 'demo-project', saveSlot: 1, templateIndex: 1 })
  assert.equal(readPlayerSaveConfig(undefined), null)
  assert.equal(readPlayerSaveConfig(variables({ activeTemplateIndex: 0 })), null)
  assert.equal(readPlayerSaveConfig(variables({ activeTemplateIndex: 11 })), null)
  assert.equal(readPlayerSaveConfig(variables({ projectId: '../escape' })), null)
  assert.equal(readPlayerSaveConfig(variables({ projectId: '..' })), null)
  assert.equal(readPlayerSaveConfig(variables({ saveSlot: 0 })), null)
  assert.equal(readPlayerSaveConfig(variables({ saveSlot: 51 })), null)
  assert.equal(readPlayerSaveConfig(variables({ saveSlot: undefined })).saveSlot, 1)
  assert.equal(readPlayerSaveConfig(variables({ projectId: 'b0f0c1d2-3e4f-5678-9abc-def012345678' })).projectId,
    'b0f0c1d2-3e4f-5678-9abc-def012345678')
})

test('host storage merges seats, keeps uninvolved seats and rejects stale revisions', t => {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-player-store-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  const store = new PlayerSaveStore()
  const config = readPlayerSaveConfig(variables())
  assert.deepEqual(store.load(workspace, config), { revision: 0, seats: {} })

  const first = store.save(workspace, config, { Player1: { templateIndex: 1, entries: { '1_chip_1': [{ Gold: 3 }] } } }, 0)
  assert.equal(first.written, true)
  assert.equal(first.revision, 1)
  const file = saveFile(workspace)
  assert.ok(existsSync(file))
  assert.deepEqual(readdirSync(join(workspace, '.qxqy', 'profiles', 'demo-project', '1')), ['player-saves.json'])

  const second = store.save(workspace, config, { Player2: { templateIndex: 1, entries: { '1_chip_1': [{ Gold: 8 }] } } }, 1)
  assert.equal(second.written, true)
  const loaded = store.load(workspace, config)
  assert.equal(loaded.revision, 2)
  assert.deepEqual(Object.keys(loaded.seats).sort(), ['Player1', 'Player2'])
  assert.deepEqual(loaded.seats.Player1.entries['1_chip_1'], [{ Gold: 3 }])

  const stale = store.save(workspace, config, { Player1: { templateIndex: 1, entries: { '1_chip_1': [{ Gold: 99 }] } } }, 1)
  assert.equal(stale.written, false)
  assert.match(stale.warning, /revision 2/)
  assert.equal(readStored(file).revision, 2)
  assert.deepEqual(readStored(file).seats.Player1.entries['1_chip_1'], [{ Gold: 3 }])

  const lock = `${file}.lock`
  mkdirSync(lock)
  writeFileSync(join(lock, 'blocked'), '')
  const save = () => store.save(workspace, config, { Player1: loaded.seats.Player1 }, 2)
  assert.match(save().warning, /锁正在使用/)
  utimesSync(lock, 1, 1)
  const blocked = save()
  assert.equal(blocked.written, false)
  assert.match(blocked.warning, /player-saves.json.lock.*ENOTEMPTY/)
  assert.ok(!blocked.warning.includes(workspace))
  assert.equal(readStored(file).revision, 2)
  rmSync(lock, { recursive: true })

  const invalidSeat = { ...readStored(file), seats: { Player1: null, Player2: loaded.seats.Player2 } }
  for (const text of ['{broken', JSON.stringify(invalidSeat)]) {
    writeFileSync(file, text)
    assert.ok(store.load(workspace, config).warning)
    assert.equal(store.save(workspace, config, { Player1: {} }, 2).written, false)
    assert.equal(readFileSync(file, 'utf8'), text)
  }
})

test('unbound workspaces keep player saves in Controller memory across restarts', async t => {
  const controller = new SimulatorController('', { clockMode: 'manual' })
  controller.studio = createStudio(seed())
  t.after(() => controller.dispose())
  await controller.play('start')
  await setGold(controller, 21)
  await controller.play('stop')
  assert.deepEqual((await controller.play('start')) && await gold(controller), [{ Gold: 21 }])
})

test('all 16 seats persist and absent seats survive a single-player session', async t => {
  const { controller, workspace } = setup(t)
  await controller.play('start', { playerCount: 16 })
  await setGold(controller, 42)
  await setGold(controller, 999, 'Player2')
  await controller.play('view', { playerIndex: 16 })
  await setGold(controller, 160, 'PlayerSelf')
  const stopped = await controller.play('stop')
  assert.equal('saves' in stopped, false, 'seat dictionaries stay host-side')
  const stored = readStored(saveFile(workspace))
  assert.equal(stored.projectId, 'demo-project')
  assert.equal(stored.saveSlot, 1)
  assert.equal(stored.revision, 1)
  assert.deepEqual(stored.seats.Player1.entries['1_chip_1'], [{ Gold: 42 }])
  assert.deepEqual(stored.seats.Player2.entries['1_chip_1'], [{ Gold: 999 }])
  assert.equal(Object.keys(stored.seats).length, 16)
  assert.deepEqual(stored.seats.Player16.entries['1_chip_1'], [{ Gold: 160 }])

  await controller.play('start', { playerCount: 1 })
  assert.deepEqual(await gold(controller), [{ Gold: 42 }])
  await setGold(controller, 43)
  await controller.play('start', { playerCount: 16 })
  assert.deepEqual(await gold(controller), [{ Gold: 43 }])
  assert.deepEqual(await gold(controller, 'Player2'), [{ Gold: 999 }])
  assert.deepEqual(await gold(controller, 'Player16'), [{ Gold: 160 }])
})

test('dispose keeps the live session for the next Controller on the same workspace', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-player-saves-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  const first = new SimulatorController(workspace, { clockMode: 'manual' })
  first.studio = createStudio(seed(), { workspacePath: workspace })
  t.after(() => first.dispose())
  await first.play('start')
  await setGold(first, 66)
  await first.dispose()

  const second = new SimulatorController(workspace, { clockMode: 'manual' })
  second.studio = createStudio(seed(), { workspacePath: workspace })
  t.after(() => second.dispose())
  await second.play('start')
  assert.deepEqual(await gold(second), [{ Gold: 66 }])
})

test('a stale Controller loses the write instead of overwriting newer progress', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-player-saves-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  const open = () => {
    const controller = new SimulatorController(workspace, { clockMode: 'manual' })
    controller.studio = createStudio(seed(), { workspacePath: workspace })
    t.after(() => controller.dispose())
    return controller
  }
  const first = open()
  const second = open()
  await first.play('start')
  await setGold(first, 1)
  await second.play('start')
  await setGold(second, 2)
  await first.play('stop')
  const stopped = await second.play('stop')
  assert.match(stopped.saveWarning, /其他会话更新/)
  const stored = readStored(saveFile(workspace))
  assert.equal(stored.revision, 1)
  assert.deepEqual(stored.seats.Player1.entries['1_chip_1'], [{ Gold: 1 }])
})

test('start over a running game and device rebuild both save the old session first', async t => {
  const { controller, workspace } = setup(t)
  await controller.play('start')
  await setGold(controller, 7)
  await assert.rejects(controller.play('start', { playerCount: 2, viewPlayerIndex: 3 }), /playerIndex/)
  assert.equal(existsSync(saveFile(workspace)), false, 'a rejected start must not commit or reload progress')
  assert.deepEqual(await gold(controller), [{ Gold: 7 }])
  await controller.play('start')
  assert.deepEqual(await gold(controller), [{ Gold: 7 }])
  await setGold(controller, 9)
  await controller.play('device', { canvasId: 'mobile-16-9' })
  assert.deepEqual(await gold(controller), [{ Gold: 9 }])
  assert.deepEqual(readStored(saveFile(workspace)).seats.Player1.entries['1_chip_1'], [{ Gold: 9 }])
  assert.equal(readStored(saveFile(workspace)).revision, 2)
})

test('disabling saves neither creates nor overwrites a profile; slots stay isolated', async t => {
  const { controller, workspace } = setup(t)
  const disabled = seed({
    activeTemplateIndex: 0,
    defs: [{ entityType: 'PlayerSelf', name: 'Coins', type: 'Int', default: 0 }],
  })
  controller.studio = createStudio(disabled, { workspacePath: workspace })
  await controller.play('start')
  await controller.play('serverSet', { entityType: 'Player1', name: 'Coins', value: 5 })
  await controller.play('stop')
  assert.equal(existsSync(saveFile(workspace)), false)

  controller.studio = createStudio(seed({ saveSlot: 2 }), { workspacePath: workspace })
  await controller.play('start')
  assert.notDeepEqual(await gold(controller), [{ Gold: 5 }])
  await setGold(controller, 11)
  await controller.play('stop')
  const slot2 = saveFile(workspace, 'demo-project', 2)
  const original = readFileSync(slot2, 'utf8')
  assert.equal(JSON.parse(original).seats.Player1.entries['1_chip_1'][0].Gold, 11)
  assert.equal(existsSync(saveFile(workspace)), false)

  disabled.serverLogic.variables.saveSlot = 2
  controller.studio = createStudio(disabled, { workspacePath: workspace })
  await controller.play('start')
  await controller.play('serverSet', { entityType: 'Player1', name: 'Coins', value: 99 })
  await controller.play('stop')
  assert.equal(readFileSync(slot2, 'utf8'), original)
})

test('a preempted driver cannot stop the game or write its saves', async t => {
  const { controller, workspace } = setup(t)
  await controller.play('start', { driverId: 'page-a' })
  await setGold(controller, 13)
  const preempted = await controller.play('stop', { driverId: 'page-b' })
  assert.equal(preempted.preempted, true)
  assert.equal(existsSync(saveFile(workspace)), false)
  assert.deepEqual((await controller.play('get', { light: true })).running, true)

  await controller.play('stop', { driverId: 'page-a' })
  assert.equal(readStored(saveFile(workspace)).seats.Player1.entries['1_chip_1'][0].Gold, 13)
})

test('replaying a case never exports its result to the host profile', async t => {
  const { controller, workspace } = setup(t)
  await controller.play('start')
  await setGold(controller, 31)
  const report = await controller.play('runCase', { case: { name: 'empty', playerCount: 1, events: [], asserts: [] } })
  assert.equal(report.passed, true)
  await controller.play('stop')
  assert.equal(existsSync(saveFile(workspace)), false)

  await controller.play('start')
  assert.notDeepEqual(await gold(controller), [{ Gold: 31 }], 'a replay also does not seed the next game')
})

test('a save belongs to the project that started play, not a later import', async t => {
  const { controller, workspace } = setup(t)
  await controller.play('start')
  await setGold(controller, 17)
  controller.studio = createStudio(seed({ projectId: 'other-project' }), { workspacePath: workspace })
  await controller.play('stop')
  assert.equal(readStored(saveFile(workspace, 'demo-project')).seats.Player1.entries['1_chip_1'][0].Gold, 17)
  assert.equal(existsSync(saveFile(workspace, 'other-project')), false)

  await controller.play('start')
  assert.notDeepEqual(await gold(controller), [{ Gold: 17 }])
})
