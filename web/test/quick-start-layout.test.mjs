import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeGuideCard } from '../../editor-ui/quick-start.js'

const base = { width: 1440, height: 1000, cardWidth: 296, cardHeight: 420, top: 10, bottom: 950 }
const rect = (x, y, width, height) => ({ x, y, width, height })
const overlaps = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x)
  && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)

test('guide stays on screen and leaves edge targets accessible', () => {
  const narrow = { ...base, width: 360, height: 640, bottom: 590 }
  for (const [name, viewport, target] of [
    ['toolbar', base, rect(1300, 12, 84, 32)],
    ['footer', base, rect(640, 880, 160, 30)],
    ['narrow', narrow, rect(300, 8, 44, 30)],
    ['missing target', narrow, null],
  ]) {
    const card = placeGuideCard({ ...viewport, target })
    assert(card.x >= 0 && card.x + viewport.cardWidth <= viewport.width, name)
    assert(card.y >= viewport.top && card.y + card.height <= viewport.bottom, name)
    if (target) assert.equal(overlaps(card, target), false, name)
  }
})

test('guide stays clear of an open export menu', () => {
  const target = rect(1080, 12, 72, 32)
  const menu = rect(1080, 54, 240, 320)
  const placed = placeGuideCard({ ...base, target, avoid: [menu] })
  assert.equal(overlaps(placed, menu), false, 'the card never covers the open menu')
  assert.equal(overlaps(placed, target), false, 'the card never covers the trigger either')
})
