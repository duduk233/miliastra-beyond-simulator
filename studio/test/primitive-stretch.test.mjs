import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { renderEditorPng, renderPaintPng, renderScenePng } from '../host-png.js'

test('opaque panel joins cover the background on fractional edges but leave deliberate gaps intact', async () => {
  const dark = 0xff061631, blue = 0xff336988
  const rect = (id, left, bottom, width, height, imageColor = dark) => ({ id, kind: 'image',
    primitive: 'rect', left, bottom, width, height, imageColor })
  const sample = (canvas, x, y) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data]
  for (const scale of [1, 1.5, 1.6, 2]) {
    const paint = [rect(1, 0, 0, 50, 30, blue), rect(2, 8.25, 1, 32.5, 28),
      rect(3, 2, 5, 6.25, 20), { ...rect(4, 2, 1, 8, 8), primitive: 'circle' },
      rect(5, 40.75, 5, 6, 20)]
    const nodes = paint.map(({ left, bottom, width, height, ...item }) => ({ ...item, parent: 'group', z: -item.id,
      sourceWidth: width / 1.25, sourceHeight: height / 1.25,
      matrix: { a: 1, b: 0, c: 0, d: 1, tx: (left + width / 2) / 1.25, ty: (bottom + height / 2) / 1.25 } }))
    nodes.push({ id: 'group', kind: 'container', matrix: { a: 1.25, b: 0, c: 0, d: 1.25, tx: 0, ty: 0 } })
    const options = { scale, returnCanvas: true }
    const editor = renderEditorPng({ boxes: paint, canvas: { width: 50, height: 30 } }, options)
    const editorCanvas = createCanvas(editor.pixelWidth, editor.pixelHeight)
    editorCanvas.getContext('2d').drawImage(await loadImage(editor.data), 0, 0)
    for (const canvas of [renderScenePng({ nodes }, 50, 30, options), renderPaintPng(paint, 50, 30, options), editorCanvas]) {
      for (const x of [8.25, 40.75]) assert.deepEqual(sample(canvas, Math.floor(x * scale), 15 * scale),
        [6, 22, 49, 255], `solid join at ${x}, scale ${scale}`)
      assert.deepEqual(sample(canvas, 0, 15 * scale), [51, 105, 136, 255])
    }
    const vertical = gap => renderPaintPng([paint[0], rect(6, 0, 0, 50, 15.75),
      rect(7, 0, 15.75 + gap, 50, 14.25 - gap)], 50, 30, options)
    const at = Math.floor(14.25 * scale)
    assert.deepEqual(sample(vertical(0), 20, at), [6, 22, 49, 255])
    for (const gap of [.25, 1]) assert.ok(sample(vertical(gap), 20, at)[0] > 6, `keep ${gap} UI gap`)
  }
})

test('panel joins respect opacity, draw order, fill and clipping', () => {
  const first = { id: 1, kind: 'image', primitive: 'rect', left: 0, bottom: 0, width: 8.5, height: 8, imageColor: 0xff00ff00 }
  const second = { ...first, id: 2, left: 8.5, width: 7.5 }
  const draw = (...items) => renderPaintPng(items, 16, 8, { background: 'transparent', returnCanvas: true })
    .getContext('2d').getImageData(8, 4, 1, 1).data
  const trans = { imageColor: 0x8000ff00 }
  assert.ok(draw({ ...first, ...trans }, { ...second, ...trans })[3] < 128)
  assert.ok(draw(first, { ...second, id: 3, left: 0, width: 16, imageColor: 0xffff0000 }, second)[0] > 100)
  assert.ok(draw(first, { ...second, fillType: 'Horizontal', fillAmount: 0 })[3] < 150)
  assert.ok(draw(first, { ...second, clipPolygons: [[]] })[3] < 150)
  assert.ok(draw(first, { ...second, rotationZ: 45, height: 1 })[3] < 150)
})

async function renderPrimitive(primitive, rotationZ = 0) {
  const paint = [{ id: 1, kind: 'image', primitive, imageColor: 0xffff0000,
    left: 60, bottom: 90, width: 200, height: 60, rotationZ }]
  const png = renderPaintPng(paint, 320, 240)
  const canvas = createCanvas(320, 240)
  const context = canvas.getContext('2d')
  context.drawImage(await loadImage(png.data), 0, 0)
  return (x, y) => {
    const [r, g, b] = context.getImageData(x, y, 1, 1).data
    return r > 220 && g < 40 && b < 40
  }
}

test('PNG stretches circle and ring across both axes while retaining their distinct interiors', async () => {
  const circle = await renderPrimitive('circle')
  const ring = await renderPrimitive('ring')
  assert.ok(circle(240, 120), 'wide ellipse reaches toward the right side')
  assert.ok(circle(160, 145), 'ellipse reaches toward the bottom')
  assert.ok(!circle(240, 145), 'ellipse corner remains empty')
  assert.ok(ring(255, 120) && !ring(259, 120), 'wide ring leaves a clear outer margin')
  assert.ok(!ring(160, 120) && !ring(237, 120), 'ring stays hollow up to its inner rim')
  assert.ok(!ring(160, 142) && ring(160, 148), 'the vertical band scales with the short axis')
})

test('rotation applies to the stretched ellipse and rectangle', async () => {
  for (const primitive of ['circle', 'rect']) {
    const colored = await renderPrimitive(primitive, 30)
    assert.ok(colored(225, 82), `${primitive} follows the rotated long axis`)
    assert.ok(!colored(225, 120), `${primitive} leaves the unrotated long axis`)
  }
})

test('rectangle, triangle and stars retain independent width and height geometry', async () => {
  const rect = await renderPrimitive('rect')
  const triangle = await renderPrimitive('triangle')
  const four = await renderPrimitive('fourstar')
  const five = await renderPrimitive('fivestar')
  assert.ok(rect(80, 100), 'rectangle reaches both axes')
  assert.ok(triangle(160, 100), 'triangle top follows height')
  assert.ok(triangle(160, 140), 'triangle base follows height')
  assert.ok(!triangle(80, 100), 'triangle excludes its top corner')
  assert.ok(four(240, 120), 'four-point star reaches toward its wide tip')
  assert.ok(!four(80, 100), 'four-point star excludes its corner')
  assert.ok(five(160, 94), 'five-point star reaches toward its top tip')
  // At ~90% of the width, the arm begins 36% down from the top. The
  // observed boundary is partially covered; sample either side of it.
  assert.ok(!five(240, 110) && five(240, 112), 'five-point star reaches toward its wide tip')
})

test('TIDE73 VI star tips and ring margins follow the observed wide contours', () => {
  // Estimated white coverage in the unbordered 120x54 PC tiles. Allow for
  // resampling in the capture and the antialiasing of the geometric proxies.
  for (const [primitive, observed] of [['fourstar', .2476], ['fivestar', .3261], ['ring', .2556]]) {
    const paint = [{ id: 1, kind: 'image', primitive, left: 0, bottom: 0, width: 120, height: 54, imageColor: 0xffffffff }]
    const canvas = renderPaintPng(paint, 120, 54, { returnCanvas: true, background: 'transparent' })
    const data = canvas.getContext('2d').getImageData(0, 0, 120, 54).data
    const alpha = (x,y) => data[4*(120*y+x)+3]
    let sum = 0
    for (let i = 3; i < data.length; i += 4) sum += data[i]
    const coverage = sum/(120*54*255)
    assert.ok(Math.abs(coverage-observed) < .007, `${primitive}: ${coverage} vs ${observed}`)
    if (primitive === 'fivestar') {
      assert.ok(alpha(84,37) > 220 && alpha(92,49) > 170, 'side joint and lower tip reach their observed extents')
      assert.equal(alpha(60,44), 0, 'lower fork remains transparent')
    }
    if (primitive === 'ring') {
      assert.equal(alpha(119,26), 0, 'outer rim is inset from the image bounds')
      assert.ok(alpha(117,26) > 230 && alpha(108,26) > 230, 'band extends inward')
      assert.equal(alpha(105,26), 0, 'interior remains hollow')
    }
  }
})
