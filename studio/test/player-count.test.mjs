import test from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../index.js'
import { SimulatorController } from '../host/controller.js'

function logic(playerCount) {
  return { version: 1, playerCount, rules: [] }
}

test('configured player count seeds play and survives archive save/load', t => {
  const studio = createStudio({ serverLogic: logic(3) })
  t.after(() => studio.playStop())
  assert.equal(studio.get().serverLogic.playerCount, 3)
  const started = studio.playStart()
  assert.equal(started.playerCount, 3)
  assert.equal(started.players.length, 3)
  assert.ok(started.server.vars.Player3)

  const { data } = studio.exportData('save')
  const archive = JSON.parse(Buffer.from(data, 'base64').toString('utf8'))
  assert.equal(archive.serverLogic.playerCount, 3)
  const restored = createStudio(archive)
  t.after(() => restored.playStop())
  assert.equal(restored.playStart().playerCount, 3)
  restored.playStop()
  restored.patch({ op: 'setServerLogic', logic: logic(1) })
  restored.importData('json', data)
  assert.equal(restored.get().serverLogic.playerCount, 3)
  assert.equal(restored.playStart().playerCount, 3)
})

test('setServerLogic applies on the next start; explicit counts stay sticky and reset on stop', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  const initial = studio.playStart()
  assert.equal(initial.playerCount, 1)
  assert.equal(initial.players.length, 1)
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

test('replay keeps its explicit player count over the project setting', t => {
  const studio = createStudio({ serverLogic: logic(2) })
  t.after(() => studio.playStop())
  const report = studio.playRunCase({ playerCount: 3, events: [], asserts: [] })
  assert.equal(report.passed, true, JSON.stringify(report.results))
  assert.equal(studio.playStatus().playerCount, 3)
  // The legacy step array and its object form both default to a single seat.
  // An omitted count must not pick up the previous replay's player override.
  assert.equal(studio.playRunCase([{ do: 'step', dt: .01 }]).passed, true)
  assert.equal(studio.playStatus().playerCount, 1)
  assert.equal(studio.playSaveCase().playerCount, 1)
  assert.equal(studio.playRunCase([], { playerCount: 2, viewPlayerIndex: 2 }).passed, true)
  assert.equal(studio.playStatus().viewPlayerIndex, 2)
  assert.equal(studio.playRunCase({ queue: [] }).passed, true)
  assert.equal(studio.playStatus().playerCount, 1)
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
