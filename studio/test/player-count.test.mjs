import test from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../index.js'
import { SimulatorController } from '../host/controller.js'

function logic(playerCount) {
  return {
    version: 1,
    ...(playerCount === undefined ? {} : { playerCount }),
    rules: [],
  }
}

test('no configured player count keeps the existing one-player default', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  const started = studio.playStart()
  assert.equal(started.playerCount, 1)
  assert.equal(started.players.length, 1)
})

test('configured player count seeds play and survives archive save/load', t => {
  const studio = createStudio({ serverLogic: logic(3) })
  t.after(() => studio.playStop())
  assert.equal(studio.get().serverLogic.playerCount, 3)
  const started = studio.playStart()
  assert.equal(started.playerCount, 3)
  assert.equal(started.players.length, 3)
  assert.ok(started.server.vars.Player3)

  const archive = JSON.parse(Buffer.from(studio.exportData('save').data, 'base64').toString('utf8'))
  assert.equal(archive.serverLogic.playerCount, 3)
  const restored = createStudio(archive)
  t.after(() => restored.playStop())
  assert.equal(restored.playStart().playerCount, 3)
})

test('setServerLogic applies on the next start; explicit counts stay sticky and reset on stop', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  studio.patch({ op: 'setServerLogic', logic: logic(2) })
  assert.equal(studio.playStart().playerCount, 2)

  // A temporary page/replay choice outranks the project setting until playStop.
  assert.equal(studio.playStart({ playerCount: 1 }).playerCount, 1)
  assert.equal(studio.playStart().playerCount, 1)
  studio.playStop()

  const configured = studio.playStart()
  assert.equal(configured.playerCount, 2)
  studio.playStop()
})

test('shrinking the configured count repairs an out-of-range current view', t => {
  const studio = createStudio({ serverLogic: logic(3) })
  t.after(() => studio.playStop())
  const three = studio.playStart({ viewPlayerIndex: 3 })
  assert.equal(three.playerCount, 3)
  assert.equal(three.viewPlayerIndex, 3)

  studio.patch({ op: 'setServerLogic', logic: logic(1) })
  const one = studio.playStart()
  assert.equal(one.playerCount, 1)
  assert.equal(one.viewPlayerIndex, 1)
})

test('archive import carries the configured count into play', t => {
  const source = createStudio({ serverLogic: logic(4) })
  const target = createStudio()
  t.after(() => source.playStop())
  t.after(() => target.playStop())
  target.importData('json', source.exportData('save').data)
  assert.equal(target.get().serverLogic.playerCount, 4)
  assert.equal(target.playStart().playerCount, 4)
})

test('replay keeps its explicit player count over the project setting', t => {
  const studio = createStudio({ serverLogic: logic(2) })
  t.after(() => studio.playStop())
  const report = studio.playRunCase({ playerCount: 3, events: [], asserts: [] })
  assert.equal(report.passed, true, JSON.stringify(report.results))
  assert.equal(studio.playStatus().playerCount, 3)
})

test('host worker starts from the archived project count when the caller omits it', async t => {
  const controller = new SimulatorController('')
  t.after(() => controller.dispose())
  controller.patch({ op: 'setServerLogic', logic: logic(2) })

  const started = await controller.play('start', { clockMode: 'manual' })
  assert.equal(started.playerCount, 2)
  assert.equal(started.players.length, 2)

  const overridden = await controller.play('start', { clockMode: 'manual', playerCount: 1 })
  assert.equal(overridden.playerCount, 1)
})
