import { t } from '../studio/i18n.js'
import { imageTypeHint, loadBrowserImageAsset, loadBrowserImageMetadata, subscribeImageRefresh } from '../studio/assets/browser.js'
import { tintedImage } from '../studio/assets/raster.js'
import { rasterizeSlices, resolveImageType } from '../studio/assets/image-stretch.js'
import { clipImageFill, imageFillClip } from '../studio/play/image-fill.js'
import { imageAssetKey, imageIssue, imageSourceName, imageTypeAccess, isRemoteImage } from '../studio/assets/catalog.js'
import { PRIMITIVE_POINTS, RING_OUTER, RING_INNER } from '../studio/assets/primitives.js'

export function primitiveStyle(primitive, color) {
  if (primitive === 'sprite') return { background: 'transparent' }
  if (primitive === 'circle') return { borderRadius: '50%', background: color }
  if (primitive === 'ring') return {
    background: color,
    clipPath: `ellipse(${RING_OUTER*100}% ${RING_OUTER*100}%)`,
    maskImage: `radial-gradient(ellipse closest-side,transparent ${RING_INNER*200}%,#000 ${RING_INNER*200}%)`,
  }
  const points = PRIMITIVE_POINTS[primitive]
  if (points) return { background: color, clipPath: `polygon(${Array.from({ length: points.length / 2 }, (_, i) => `${(points[2*i]+.5)*100}% ${(points[2*i+1]+.5)*100}%`).join(',')})` }
  if (primitive === 'missing') return { background: '#4822285c', border: '1px dashed #ff7481' }
  return { background: color }
}

function canvas(width, height) {
  const node = document.createElement('canvas')
  node.width = width; node.height = height
  return node
}

export function createImagePreview(React) {
  const e = React.createElement
  return function ImagePreview({ item }) {
    const key = imageAssetKey(item.imageId, item.imageSource)
    const available = isRemoteImage(item.imageId, item.imageSource)
    const ref = React.useRef(null)
    const [state, setState] = React.useState({ image: null, meta: null, error: '' })
    const [revision, setRevision] = React.useState(0)
    React.useEffect(() => subscribeImageRefresh(changedKey => { if (changedKey === key) setRevision(v => v + 1) }), [key])
    React.useEffect(() => {
      let active = true
      setState({ image: null, error: '' })
      loadBrowserImageAsset(item.imageId, item.imageSource).then(({ image, meta, error }) => { if (active) setState({ image, meta, error }) }, error => {
        if (active) setState({ image: null, error: error.message })
      })
      return () => { active = false }
    }, [key, revision, available])
    React.useEffect(() => {
      const el = ref.current
      if (!state.image || !el) return
      const raster = resolveImageType(state.meta, item.imageType) === 'Stretch'
        ? rasterizeSlices(state.image, state.meta, item.width, item.height, canvas) : state.image
      const image = tintedImage(raster, item.imageColor, canvas)
      el.width = image.width; el.height = image.height
      const ctx = el.getContext('2d')
      ctx.translate(el.width / 2, el.height / 2)
      if (!clipImageFill(ctx, item.enableFill ? imageFillClip(item, el.width, el.height) : null)) return
      ctx.globalAlpha = ((Number(item.imageColor ?? 0xffffffff) >>> 24) & 255) / 255
      ctx.drawImage(image, -el.width / 2, -el.height / 2)
    }, [state.image, state.meta, item.imageType, item.width, item.height, item.imageColor, item.enableFill, item.fillType, item.fillHorizontalType, item.fillVerticalType, item.fillRadial90Type, item.fillRadialType, item.fillAmount])
    const title = t(state.error || state.meta?.previewWarning || '')
    if (!state.image) return e('span', { className: 'qxsim-box-label', title, role: state.error ? 'status' : undefined }, state.error ? t`图片 ${item.imageId} 加载失败` : t`加载图片 ${item.imageId}…`)
    return e('canvas', { ref, title, 'data-image-id': item.imageId, 'data-image-source': imageSourceName(item.imageSource), 'data-image-type': resolveImageType(state.meta, item.imageType), 'aria-label': t`图片 ${item.imageId}`, style: { display: 'block', position: 'absolute', inset: 0, width: '100%', height: '100%' } })
  }
}

export function createImageTypeField(React) {
  const e = React.createElement
  return function ImageTypeField({ imageId, imageSource, value, onCanvas, commit }) {
    const key = imageAssetKey(imageId, imageSource)
    const canChoose = !!imageTypeAccess(imageId, imageSource) || isRemoteImage(imageId, imageSource)
    const issue = imageIssue(imageId, imageSource)
    const [state, setState] = React.useState({ key: '', meta: undefined, error: '' })
    const [revision, setRevision] = React.useState(0)
    React.useEffect(() => subscribeImageRefresh(changed => { if (changed === key) setRevision(v => v + 1) }), [key])
    React.useEffect(() => {
      let active = true
      setState({ key, meta: undefined, error: '' })
      // Share the visible renderer's PNG, including failed Prefab downloads.
      // A hidden control needs at most its grid; placeholders stay local.
      const asset = onCanvas && !issue && isRemoteImage(imageId, imageSource)
        ? loadBrowserImageAsset(imageId, imageSource)
        : loadBrowserImageMetadata(imageId, imageSource).then(meta => ({ meta, error: '' }))
      asset.then(({ meta, error }) => { if (active) setState({ key, meta, error }) }, error => {
        if (active) setState({ key, meta: undefined, error: error.message })
      })
      return () => { active = false }
    }, [key, revision, canChoose, onCanvas, issue])
    const hint = (state.key === key && state.error && t(state.error)) || imageTypeHint(issue, value, state.key === key ? state.meta : undefined)
    return e('label', { className: 'qxsim-field' }, e('span', { className: 'qxsim-field-label' }, t('图片类型')),
      e('select', { 'aria-label': t('图片类型'), disabled: !canChoose, value: value ?? '',
        onChange: event => commit('imageType', event.target.value || null) },
        e('option', { value: '' }, t('默认（基础）')),
        e('option', { value: 'Basic' }, t('基础')),
        e('option', { value: 'Stretch' }, t('拉伸'))),
      hint ? e('small', { role: 'status' }, hint) : null)
  }
}
