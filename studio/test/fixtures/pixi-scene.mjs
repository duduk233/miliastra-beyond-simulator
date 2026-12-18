import { Container, DOMAdapter, Matrix } from 'pixi.js'
import { PixiPlayRenderer } from '../../play/pixi-renderer.js'

// Exercise the real scene graph without starting a GPU application.
export function pixiScene(t, { createCanvas, resolution } = {}) {
  const stage = new Container()
  const renderer = Object.assign(Object.create(PixiPlayRenderer.prototype), {
    ready: Promise.resolve(), nodes: new Map(), scratch: new Matrix(), canvasWidth: 240, canvasHeight: 160,
    app: { stage, render() {}, renderer: { resize() {}, resolution } },
  })
  const previous = DOMAdapter.get()
  if (createCanvas) DOMAdapter.set({ ...previous, createCanvas })
  t.after(() => {
    try {
      renderer.clearNodes()
      stage.destroy({ children: true })
    } finally {
      if (createCanvas) DOMAdapter.set(previous)
    }
  })
  return renderer
}
