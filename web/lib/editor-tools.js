import { agentTools } from '../../studio/agent-tools.js'

const readOnly = new Set(['qxqy_studio_get', 'qxqy_studio_query', 'qxqy_server_logic_get', 'qxqy_preview_status',
  'qxqy_studio_ui_screenshot', 'qxqy_studio_play_screenshot'])
const draftSafeVideoOps = new Set(['status', 'get', 'frame', 'show', 'annotate', 'save', 'cancel', 'pause', 'stop', 'diff'])

async function preview(open, path) {
  const response = await fetch(open ? '/api/open' : '/api/preview', open ? {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
  } : {})
  const { ok, value, error } = await response.json()
  if (!ok) throw new Error(error)
  const { archives, discovery, snapshot, play, ...status } = value
  return { ...status, url: location.origin, status: open ? 'opened' : 'connected', ...(open ? { requestedPath: path } : {}) }
}

function openModalDialog(datasetKey, id, url, title, closeEventKey) {
  if (typeof document === 'undefined') return false
  if (document.querySelector('dialog[data-video], dialog[data-review]')) return false
  const dialog = document.createElement('dialog')
  dialog.dataset[datasetKey] = id
  dialog.style.cssText = 'padding:0;border:0;width:100vw;height:100vh;max-width:none;max-height:none'
  const frame = document.createElement('iframe')
  frame.src = url
  frame.title = title
  frame.style.cssText = 'display:block;border:0;width:100%;height:100%'
  dialog.append(frame)
  document.body.append(dialog)
  const close = event => {
    if (event.origin === location.origin && event.source === frame.contentWindow && event.data?.[closeEventKey] === id) dialog.close()
  }
  window.addEventListener('message', close)
  dialog.onclose = () => { window.removeEventListener('message', close); dialog.remove() }
  dialog.showModal()
  return true
}

async function execute({ request, accept, hasDraft }, name, input) {
  if (name === 'qxqy_preview_status' || name === 'qxqy_preview_open') return preview(name === 'qxqy_preview_open', input.path)
  const listing = name === 'qxqy_studio_load' && !input.path
  const playAllowedWithDraft = name === 'qxqy_studio_play' && (
    ['get', 'stop'].includes(input.action) ||
    (input.action === 'video' && draftSafeVideoOps.has(input.args?.op))
  )
  if (hasDraft && !readOnly.has(name) && name !== 'qxqy_studio_play_annotate' && !listing && !playAllowedWithDraft) {
    throw new Error('当前有未保存的草稿。请在编辑器检查 Lua、服务端逻辑和实机脚本同步设置，保存后再重新读取。')
  }
  const value = await request('agent', { name, input })
  if (name === 'qxqy_studio_batch' && value.snapshot) {
    accept(value.snapshot)
    return value.receipt
  }
  if (name === 'qxqy_studio_play' && input.action === 'video' && input.args?.op === 'show') {
    value.url = `${location.origin}/editor/play?video=1#${value.videoId}`
    value.opened = openModalDialog('video', value.videoId, value.url, 'AI · 视频批注', 'closedVideo')
    return value
  }
  if (name === 'qxqy_studio_play_annotate' && input.action === 'show') {
    value.url = `${location.origin}/editor/play?review=1#${value.reviewId}`
    value.opened = openModalDialog('review', value.reviewId, value.url, 'AI · 截图批注', 'closedReview')
    return value
  }
  if (name === 'qxqy_studio_get' || name === 'qxqy_studio_patch' || (name === 'qxqy_script_sync' && input.action === 'configure')) {
    accept(value)
  } else if (name === 'qxqy_project_open' || name === 'qxqy_studio_import' || (name === 'qxqy_studio_load' && !listing)) {
    accept(value.snapshot, { replaceProject: true })
  } else if (name === 'qxqy_server_logic_patch' || name === 'qxqy_project_save' || (name === 'qxqy_script_sync' && input.action === 'save')) {
    accept(await request('get'))
  }
  if (name === 'qxqy_studio_get' || name === 'qxqy_studio_query' || name === 'qxqy_server_logic_get') return { ...value, hasDraft }
  return value
}

export function connectEditorTools(enqueue) {
  const context = document.modelContext ?? navigator.modelContext
  if (!context?.registerTool) return
  const abort = new AbortController()
  async function install() {
    for (const tool of agentTools('web')) {
      abort.signal.throwIfAborted()
      await context.registerTool({
        ...tool,
        annotations: { readOnlyHint: readOnly.has(tool.name), untrustedContentHint: true },
        async execute(input = {}) {
          try {
            return await enqueue(editor => {
              abort.signal.throwIfAborted()
              return execute(editor, tool.name, input)
            })
          } catch (error) { return { error: error.message } }
        },
      }, { signal: abort.signal })
    }
  }
  install().catch(error => {
    if (!abort.signal.aborted) console.warn('WebMCP registration failed', error)
  })
  return () => abort.abort()
}
