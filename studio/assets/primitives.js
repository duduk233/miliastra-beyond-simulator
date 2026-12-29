// Geometric proxies shared by images and masks. Originally aligned with the
// image editor 103025f (GPL-3.0, frontend/src/maskShapes.ts). Y points down.
// Stars and ring are fitted to PC 7.3 TIDE73 VI. Coordinates are fractions
// of control width/height from the center, including the ring's outer margin.
export const RING_OUTER = 125 / 256
export const RING_INNER = 101 / 256
export const PRIMITIVE_POINTS = {
  triangle: [0, -.5, -.5, .5, .5, .5],
  fourstar: [0, -.5, .125, -.125, .5, 0, .125, .125, 0, .5, -.125, .125, -.5, 0, -.125, -.125],
  fivestar: [0, -.5, .127, -.139, .5, -.139, .202, .093, .308, .451,
    0, .239, -.308, .451, -.202, .093, -.5, -.139, -.127, -.139],
}

export function drawPrimitiveShape(ctx, primitive, width, height) {
  if (primitive === 'rect') { ctx.fillRect(-width / 2, -height / 2, width, height); return }
  ctx.beginPath()
  if (primitive === 'circle' || primitive === 'ring') {
    const outer = primitive === 'ring' ? RING_OUTER : .5
    ctx.ellipse(0, 0, width * outer, height * outer, 0, 0, Math.PI * 2)
    if (primitive === 'ring') {
      ctx.moveTo(width * RING_INNER, 0)
      ctx.ellipse(0, 0, width * RING_INNER, height * RING_INNER, 0, 0, Math.PI * 2)
    }
  } else {
    const points = PRIMITIVE_POINTS[primitive] || []
    for (let i = 0; i < points.length; i += 2) {
      if (i) ctx.lineTo(points[i] * width, points[i + 1] * height)
      else ctx.moveTo(points[i] * width, points[i + 1] * height)
    }
    ctx.closePath()
  }
  ctx.fill('evenodd')
}
