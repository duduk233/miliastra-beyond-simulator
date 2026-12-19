import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildAnnotationPrompt,
  buildControlIndex,
  computeMovement,
  createArrowPicker,
  pickPlayControls,
  pickPlayRect,
  resolveAnnotations,
} from '../play/annotation.js'

function treeFixture() {
  return [{
    id: 1, name: 'Root', kind: 'container', authoringId: 'n1',
    box: { left: 0, bottom: 0, width: 1600, height: 900 },
    children: [
      { id: 2, name: 'Score', kind: 'textbox', authoringId: 'n2',
        box: { left: 400, bottom: 680, width: 100, height: 40 },
        anchoredPositionX: 500, anchoredPositionY: 700, sizeDeltaX: 100, sizeDeltaY: 40,
        active: true, visible: true, instantiated: false, prefabId: 0, children: [] },
      { id: 3, name: 'Button', kind: 'button', authoringId: null,
        box: { left: 725, bottom: 410, width: 150, height: 80 },
        anchoredPositionX: 0, anchoredPositionY: 0, sizeDeltaX: 150, sizeDeltaY: 80,
        active: true, visible: true, instantiated: true, prefabId: 1073742100, children: [] },
    ],
  }]
}

function sceneFixture(scale = 1) {
  return {
    format: 'tree-v1', revision: 1, count: 3, reset: true,
    nodes: [
      { id: 1, parent: null, z: 0, kind: 'container', name: 'Root', sourceWidth: 1600, sourceHeight: 900,
        matrix: { a: scale, b: 0, c: 0, d: scale, tx: 800, ty: 450 } },
      { id: 2, parent: 1, z: 0, kind: 'textbox', name: 'Score', sourceWidth: 100, sourceHeight: 40,
        matrix: { a: 1, b: 0, c: 0, d: 1, tx: -300, ty: 250 } },
      { id: 3, parent: 1, z: 9, kind: 'button', name: 'Button', sourceWidth: 150, sourceHeight: 80,
        matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } },
    ],
  }
}

test('AI annotations bind transformed instances and reject ambiguous IDs or invalid geometry', () => {
  const tree = treeFixture()
  tree[0].children[1].authoringId = 'n2'
  const frame = { tree, scene: sceneFixture(0.5), canvasWidth: 1600, canvasHeight: 900 }
  const resolve = item => resolveAnnotations(frame, [item])[0]
  assert.deepEqual(resolve({ type: 'box', targetId: 3 }).rect, { x: 762.5, y: 430, w: 75, h: 40 })
  assert.deepEqual(resolve({ type: 'point', targetId: 2 }).at, { x: 650, y: 575 })
  assert.throws(() => resolve({ type: 'box', targetId: 'n2' }), /ambiguous/)
  assert.throws(() => resolve({ type: 'arrow', targetId: 2, delta: { x: Infinity, y: 1 } }), /finite/)
  assert.throws(() => resolve({ type: 'point', at: { x: 0, y: -1 } }), /outside/)
})

test('annotation picking composes parent transforms and returns painted nodes topmost first', () => {
  assert.deepEqual(pickPlayControls(sceneFixture(), { x: 500, y: 700 }).map(node => node.id), [2])
  assert.deepEqual(pickPlayRect(sceneFixture(), { x: 60, y: 60, w: 840, h: 780 }).map(node => node.id), [2, 3])
})

test('annotation movement converts canvas delta through the parent world matrix', () => {
  const tree = buildControlIndex(treeFixture())
  assert.deepEqual(computeMovement(sceneFixture(1), tree, 2, { dx: 40, dy: -20 }), {
    deltaCanvas: { dx: 40, dy: -20 },
    deltaLocal: { dx: 40, dy: -20 },
    suggestedAnchoredPosition: { x: 540, y: 680 },
  })
  // A 2x scaled parent maps 40 canvas pixels to 20 local pixels.
  assert.deepEqual(computeMovement(sceneFixture(2), tree, 2, { dx: 40, dy: -20 }).deltaLocal, { dx: 20, dy: -10 })
})

test('annotation prompt carries target identity, arrow delta and instantiated warning', () => {
  const prompt = buildAnnotationPrompt({
    tree: treeFixture(),
    scene: sceneFixture(),
    state: { frame: 8, time: 1.25, paused: true, canvasId: 'pc-16-9', playerCount: 1, viewPlayerIndex: 1 },
    canvasWidth: 1600,
    canvasHeight: 900,
    annotations: [
      { id: 'a1', type: 'point', at: { x: 500, y: 700 }, targetId: 2, candidates: [2], text: '向左移动 24px' },
      { id: 'a2', type: 'arrow', from: { x: 800, y: 450 }, to: { x: 840, y: 450 }, targetId: 3, candidates: [3], text: '向右移动 40px' },
    ],
  })
  assert.match(prompt.markdown, /Score（textbox）.*向左移动 24px/)
  assert.equal(prompt.json.annotations[0].target.authoringId, 'n2')
  assert.match(prompt.markdown, /Button（button）.*向右移动 40px/)
  assert.equal(prompt.json.annotations[1].target.instantiated, true)
  assert.match(prompt.markdown, /运行期实例.*Lua/)
  assert.equal(prompt.json.format, 'qxqy-play-annotation-v1')
  assert.equal(prompt.json.annotations[1].movement.suggestedAnchoredPosition.x, 40)
  assert.match(prompt.text, /```json/)
})

test('snap uses the nearest other control and can omit its identity while retaining the selected box and movement', () => {
  const scene = sceneFixture(), tree = treeFixture()
  const pick = createArrowPicker(scene, buildControlIndex(tree), 1600, 900)
  assert.equal(pick({ x: 500, y: 700 }, 2, 14), null)
  assert.equal(pick({ x: 710, y: 450 }, 2, 14), null)
  const hit = pick({ x: 715, y: 450 }, 2, 14)
  assert.deepEqual(hit.point, { x: 725, y: 450 })
  const rect = { x: 450, y: 680, w: 100, h: 40 }
  const item = { type: 'arrow', targetId: 2, text: '靠近按钮', rect, from: { x: 500, y: 700 }, to: hit.point, referenceId: hit.id }
  const prompt = () => buildAnnotationPrompt({ annotations: [item], tree, scene })
  assert.equal(prompt().json.annotations[0].reference.runtimeId, 3)
  assert.match(prompt().markdown, /参照「Button」/)
  item.includeReference = false
  const omitted = prompt()
  assert.doesNotMatch(omitted.text, /Button|reference/)
  assert.deepEqual(omitted.json.annotations[0].rect, rect)
  assert.deepEqual(omitted.json.annotations[0].deltaCanvas, { dx: 225, dy: -250 })
})
