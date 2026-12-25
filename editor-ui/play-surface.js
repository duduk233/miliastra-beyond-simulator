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

export function adaptiveStageResolution(displayWidth, canvasWidth, devicePixelRatio = globalThis.devicePixelRatio || 1) {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1
  const maxResolution = Math.min(2, Math.max(1, dpr))
  if (!(displayWidth > 0) || !(canvasWidth > 0)) return maxResolution
  const physicalWidth = displayWidth * dpr
  if (physicalWidth <= canvasWidth) return 1
  const stepped = Math.ceil((physicalWidth / canvasWidth) * 2) / 2
  return Math.min(maxResolution, Math.max(1, stepped))
}

function syncRendererResolution(instance, canvas, canvasWidth) {
  const pixi = instance?.app?.renderer
  if (!pixi || !canvas) return false
  const displayWidth = canvas.getBoundingClientRect().width || canvas.clientWidth
  const next = adaptiveStageResolution(displayWidth, canvasWidth)
  if (pixi.resolution === next) return false
  pixi.resolution = next
  return true
}

export function createPlaySurface(React) {
  const e = React.createElement
  return function PlaySurface({ boxes, canvasWidth, canvasHeight, fontFamily, fallback }) {
    const ref = React.useRef(null)
    const widthRef = React.useRef(canvasWidth)
    widthRef.current = canvasWidth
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
        syncRendererResolution(renderer, canvas, canvasWidth)
        await renderer.render(editorPaint(boxes), canvasWidth, canvasHeight)
        if (active) canvas.dataset.ready = 'true'
      }
      paint().catch(error => { if (active) fallbackReason('Pixi render', error) })
      return () => { active = false }
    }, [renderer, failed, boxes, canvasWidth, canvasHeight, fontFamily])
    React.useEffect(() => {
      if (!renderer || failed || typeof ResizeObserver === 'undefined') return
      const canvas = ref.current
      if (!canvas) return
      const observer = new ResizeObserver(() => {
        if (canvas.dataset.ready !== 'true') return
        if (syncRendererResolution(renderer, canvas, widthRef.current)) {
          try { renderer.app?.render() } catch (error) { fallbackReason('Pixi resize', error) }
        }
      })
      observer.observe(canvas)
      return () => observer.disconnect()
    }, [renderer, failed])
    if (failed) return e(React.Fragment, null, fallback(), e('small', {
      className: 'qxsim-compat', role: 'status', style: { position: 'absolute', right: 4, bottom: 4, pointerEvents: 'none',
        maxWidth: '90%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
    }, `${t('兼容预览')} · ${failed}`))
    return e('canvas', { ref, className: 'qxsim-play-surface', 'aria-label': t('试玩渲染预览'),
      style: { position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' } })
  }
}
