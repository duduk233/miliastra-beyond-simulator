import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeGuideCard, guideArrow } from '../../editor-ui/quick-start.js'

const base = { width: 1440, height: 1000, cardWidth: 296, cardHeight: 420, top: 10, bottom: 950 }
const rect = (x, y, width, height) => ({ x, y, width, height })
const overlaps = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x)
  && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)

test('guide hugs below a top-right action and keeps its right edge', () => {
  const target = rect(1300, 12, 84, 32)
  const placed = placeGuideCard({ ...base, target })
  assert.equal(placed.side, 'below')
  assert.equal(placed.y, target.y + target.height + 10)
  assert.equal(placed.x + placed.width, target.x + target.width)
  assert.equal(overlaps(placed, target), false)
})

test('guide stays clear of an open export menu', () => {
  const target = rect(1080, 12, 72, 32)
  const menu = rect(1080, 54, 240, 320)
  const placed = placeGuideCard({ ...base, target, avoid: [menu] })
  assert.equal(overlaps(placed, menu), false, 'the card never covers the open menu')
  assert.equal(overlaps(placed, target), false, 'the card never covers the trigger either')
  assert.equal(placed.side, 'left')
  assert.equal(placed.x + placed.width, target.x - 10)
})

test('guide moves above a target in the footer area', () => {
  const target = rect(640, 880, 160, 30)
  const placed = placeGuideCard({ ...base, target })
  assert.equal(placed.side, 'above')
  assert.equal(placed.y + placed.height, target.y - 10)
})

test('guide stays inside a narrow viewport', () => {
  const narrow = { width: 360, height: 640, cardWidth: 296, cardHeight: 420, top: 10, bottom: 590 }
  const target = rect(300, 8, 44, 30)
  const placed = placeGuideCard({ ...narrow, target })
  assert(placed.x >= 10)
  assert(placed.x + placed.width <= narrow.width - 10)
  assert(placed.y + placed.height <= narrow.bottom)
  assert.equal(overlaps(placed, target), false)
})

test('guide falls back to the bottom-right when no target can be located', () => {
  const placed = placeGuideCard({ ...base, target: null })
  assert.equal(placed.x, base.width - base.cardWidth - 18)
  assert.equal(placed.y, base.bottom - base.cardHeight)
  assert.equal(placed.side, '')
})

test('arrow sits on the card edge that faces the target', () => {
  const play = rect(1300, 12, 84, 32)
  const below = placeGuideCard({ ...base, target: play })
  assert.equal(below.side, 'below')
  const belowArrow = guideArrow({ target: play, placed: below, cardWidth: base.cardWidth })
  assert.equal(belowArrow.top, -5, 'a card below the target points up from its top edge')
  assert.equal(belowArrow.bottom, undefined)
  assert.equal(belowArrow.transform, 'rotate(45deg)')

  const footer = rect(640, 880, 160, 30)
  const above = placeGuideCard({ ...base, target: footer })
  assert.equal(above.side, 'above')
  const aboveArrow = guideArrow({ target: footer, placed: above, cardWidth: base.cardWidth })
  assert.equal(aboveArrow.bottom, -5, 'a card above the target points down from its bottom edge')
  assert.equal(aboveArrow.top, undefined)
  assert.equal(aboveArrow.transform, 'rotate(225deg)')
})
