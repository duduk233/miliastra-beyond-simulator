import { imageTypeHint } from '../assets/browser.js'
import { imageAssetKey } from '../assets/catalog.js'
import { resolveImageType, supportsImageStretch } from '../assets/image-stretch.js'
import { t } from '../i18n.js'

const fields = ['imageSource', 'imageId', 'imageType', 'imageTypeAccess', 'luaImageType', 'imageIssue']

export function inspectionLabel(node, renderer) {
  const label = `${node.name}  ${node.kind} #${node.id}`
  if (node.kind !== 'image') return label
  const key = imageAssetKey(node.imageId, node.imageSource)
  const previewIssue = node.primitive === 'sprite' && renderer.peekImageAsset(node.imageId, node.imageSource)?.issue
  return label + '\n' + [key, node.imageType ?? node.luaImageType, node.imageIssue, previewIssue].filter(Boolean).join('  ')
}

function previewMode(node, asset) {
  if (node.primitive === 'missing') return t('缺图框')
  if (node.primitive !== 'sprite') return t('基础图元')
  if (!asset) return t('未加载')
  if (!asset.loaded) return asset.error ? t('缺图框') : t('加载中…')
  if (node.imageIssue === 'empty-image' || node.imageIssue === 'device-placeholder') return t('问号占位图')
  return resolveImageType(asset.meta, node.imageType)
}

// Use the inspection snapshot for assertions. The asynchronous preview can
// finish later, or the PNG can change, without altering any of those fields.
export function mountImageInspection({ host, renderer, cases }) {
  const summary = document.createElement('div'), hint = document.createElement('div'), add = document.createElement('button')
  summary.id = 'probePreview'
  hint.id = 'probeImageHint'
  hint.role = 'status'
  add.id = 'addImage'
  add.title = fields.join(', ')
  host.append(summary, hint, add)
  let node, frame, error
  const added = new Set()
  function refresh() {
    if (!node) return
    const asset = node.primitive === 'sprite' ? renderer.peekImageAsset(node.imageId, node.imageSource) : null
    const mode = previewMode(node, asset)
    const lines = [`#${node.id}  ${imageAssetKey(node.imageId, node.imageSource)}`,
      t('类型：{0}  Lua：{1}  预览：{2}', node.imageType ?? t('未设置'), node.luaImageType ?? t('不可读'), mode)]
    if (supportsImageStretch(asset?.meta)) {
      const { left, bottom, right, top } = asset.meta.border
      lines.push(t('{0}×{1}  源边框（左、下、右、上）：{2}', asset.width, asset.height, [left, bottom, right, top].join(', ')))
    }
    const text = lines.join('\n')
    if (summary.textContent !== text) summary.textContent = text
    const reason = asset?.error ? t(asset.error) : imageTypeHint(node.imageIssue, node.imageType, asset?.meta)
    const warning = error || (asset?.issue ? `${asset.issue}  ${reason}` : reason)
    if (hint.textContent !== warning) hint.textContent = warning
    const label = add.disabled ? t('已加入图片断言') : t('加入 {0} 条图片断言', fields.length)
    if (add.textContent !== label) add.textContent = label
  }
  function select(item, state) {
    if (state !== frame) added.clear()
    frame = state
    node = item?.kind === 'image' ? item : null
    host.hidden = !node
    add.disabled = !node || added.has(node.id)
    error = ''
    if (!node) summary.textContent = hint.textContent = ''
    refresh()
  }
  add.onclick = () => {
    if (!node || add.disabled) return
    try {
      cases.addAssert(...fields.map(field => ({ kind: 'control', id: node.id, field, equals: node[field],
        at: frame.time, update: frame.update })))
      error = ''
      added.add(node.id)
      add.disabled = true
    } catch (e) { error = e.message }
    refresh()
  }
  return { select, refresh }
}
