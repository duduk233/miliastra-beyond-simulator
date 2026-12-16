import { localizePage, subscribeLocale, loadSystemLanguage } from '../../studio/i18n.js'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { createEditor } from 'qxqy-editor-ui'
import { applyPageBrand } from '../../editor-ui/brand.js'
import { connectEditorTools } from './editor-tools.js'
import manifest from '../package.json' with { type: 'json' }

applyPageBrand()
await loadSystemLanguage('/editor/api/locale')
localizePage()
subscribeLocale(() => localizePage())

const preview = location.pathname === '/' || location.pathname === '/index.html'
const key = 'qxqy-editor-session'
let sessionId = preview ? 'preview' : sessionStorage.getItem(key)
if (!sessionId) {
  sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
  sessionStorage.setItem(key, sessionId)
}
async function api(sessionId, action, body = {}) {
  const endpoint = !preview || action === 'updates' ? `/editor/api/${action}`
    : action === 'play' ? '/api/play' : `/api/preview/${action}`
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(preview ? { generation: Number(sessionId), ...body } : { sessionId, ...body }),
    ...(action === 'play' ? { signal: AbortSignal.timeout(15_000) } : {}),
  })
  const envelope = await response.json()
  if (!response.ok || !envelope.ok) throw new Error(envelope.error || '请求失败')
  return envelope.value
}
const tutorialInfo = preview ? null : await api(sessionId, 'quick-start-info').catch(() => null)
const root = createRoot(document.getElementById('editor'))
const editor = createEditor(React, {
  version: manifest.version,
  api,
  playUrl: id => `/editor/play#${encodeURIComponent(id)}`,
  readOnly: preview,
  subscribePreview: preview ? reload => {
    window.addEventListener('preview-refresh', reload)
    return () => window.removeEventListener('preview-refresh', reload)
  } : null,
  saveToWorkspace: !preview,
  connectTools: preview ? null : connectEditorTools,
  quickStart: preview ? null : {
    autoOpen: new URLSearchParams(location.search).get('quickStart') === '1',
    ...(tutorialInfo?.enabled ? {
      ...tutorialInfo,
      async open(id) {
        const result = await api(id, 'quick-start-open')
        show(result.sessionId)
      },
      back: show,
    } : {}),
  },
})
editor.ensureStyle()
function show(id) {
  if (!preview) sessionStorage.setItem(key, id)
  root.render(React.createElement(editor.SimulatorView, { key: id, sessionId: id }))
}
if (preview) {
  const events = new EventSource('/api/events')
  events.addEventListener('state', event => {
    const data = JSON.parse(event.data)
    if (data.type === 'connected' || data.type === 'archive') {
      if (sessionId === String(data.generation)) window.dispatchEvent(new Event('preview-refresh'))
      else show(sessionId = String(data.generation))
    }
    if (data.type === 'error' || data.type === 'view') window.dispatchEvent(new Event('preview-refresh'))
  })
} else show(sessionId)
