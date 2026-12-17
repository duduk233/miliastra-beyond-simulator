import test from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../index.js'

test('undo restores committed logic across selection changes, preserves revision checks and branches', () => {
  const studio = createStudio()
  const initial = studio.get()
  const edited = studio.patch({ op: 'setServerLogic', logic: { ...initial.serverLogic, playerCount: 3 } })
  studio.patch({ op: 'select', id: initial.selectedId })
  const restored = studio.patch({ op: 'undo' })
  assert.deepEqual(restored.serverLogic, initial.serverLogic)
  assert.ok(restored.version > edited.version)
  assert.throws(() => studio.patch({ op: 'redo', expectedRevision: edited.version }), /revision conflict/)
  assert.equal(studio.patch({ op: 'redo' }).serverLogic.playerCount, 3)
  studio.patch({ op: 'undo' })
  assert.throws(() => studio.patch({ op: 'renameSave', name: '' }))
  assert.equal(studio.get().editHistory.canRedo, true)
  assert.equal(studio.patch({ op: 'renameSave', name: 'Branch' }).editHistory.canRedo, false)
})
