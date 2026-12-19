import { paintGeometry, scrollInfo } from '../studio/play/paint-geometry.js'
import { PAINT_KINDS } from '../studio/ui/visual-rules.js'
import { t } from '../studio/i18n.js'

// Editor boxes are in painter order and already carry the projected mask chain.
// No scripts, player state or game clock are needed for a static view.
export function editorPaint(boxes) {
  return boxes.filter(box => PAINT_KINDS.has(box.kind)).map(box => {
    const item = { ...box, ...paintGeometry(box, box.renderMatrix) }
    if (box.kind === 'image' && !box.enableFill) item.fillType = 'Unused'
    if (box.kind === 'textwindow' && box.textLayout) {
      const layout = box.textLayout
      item.scroll = scrollInfo(box, { ...layout, length: layout.contentHeight,
        offset: 0, max: Math.max(0, layout.contentHeight - box.height), horizontal: false })
    }
    return item
  })
}

export function createPlaySurface(React) {
  const e = React.createElement
  return function PlaySurface({ boxes, canvasWidth, canvasHeight, fontFamily, fallback }) {
    const ref = React.useRef(null)
    const [failed, setFailed] = React.useState('')
    function fallbackReason(stage, error) {
      const detail = `${stage}: ${error?.message || error}`
      console.warn('[editor] Compatibility preview:', detail)
      setFailed(detail)
    }
    const [renderer, setRenderer] = React.useState(null)
    React.useEffect(() => {
      if (failed) return
      const canvas = ref.current
      let active = true, instance
      const fail = event => { if (active) fallbackReason('WebGL', event.statusMessage || 'context lost') }
      canvas.addEventListener('webglcontextlost', fail)
      async function open() {
        const { PixiPlayRenderer } = await import('../studio/play/pixi-renderer.js')
        if (!active) return
        instance = new PixiPlayRenderer(canvas, { fontReady: fontFamily, effects: false })
        await instance.ready
        if (active) setRenderer(instance)
      }
      open().catch(error => { if (active) fallbackReason('Pixi init', error) })
      return () => {
        active = false
        canvas.removeEventListener('webglcontextlost', fail)
        if (instance) instance.ready.catch(() => {}).then(() => instance.destroy())
      }
    }, [failed])
    React.useLayoutEffect(() => {
      if (!renderer || failed) return
      const canvas = ref.current
      let active = true
      async function paint() {
        if (renderer.fontFamily !== fontFamily) {
          renderer.clearNodes()
          renderer.fontFamily = fontFamily
        }
        await renderer.render(editorPaint(boxes), canvasWidth, canvasHeight)
        if (active) canvas.dataset.ready = 'true'
      }
      paint().catch(error => { if (active) fallbackReason('Pixi render', error) })
      return () => { active = false }
    }, [renderer, failed, boxes, canvasWidth, canvasHeight, fontFamily])
    if (failed) return e(React.Fragment, null, fallback(), e('small', {
      className: 'qxsim-compat', role: 'status', style: { position: 'absolute', right: 4, bottom: 4, pointerEvents: 'none',
        maxWidth: '90%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
    }, `${t('兼容预览')} · ${failed}`))
    return e('canvas', { ref, className: 'qxsim-play-surface', 'aria-label': t('试玩渲染预览'),
      style: { position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' } })
  }
}
