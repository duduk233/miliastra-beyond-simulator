import { agentTools } from '../../studio/agent-tools.js'

const readOnly = new Set(['qxqy_studio_get', 'qxqy_server_logic_get', 'qxqy_preview_status',
  'qxqy_studio_ui_screenshot', 'qxqy_studio_play_screenshot'])

async function preview(open, path) {
  const response = await fetch(open ? '/api/open' : '/api/preview', open ? {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
  } : {})
  const { ok, value, error } = await response.json()
  if (!ok) throw new Error(error)
  const { archives, discovery, snapshot, play, ...status } = value
  return { ...status, url: location.origin, status: open ? 'opened' : 'connected', ...(open ? { requestedPath: path } : {}) }
}

async function execute({ request, accept, hasDraft }, name, input) {
  if (name === 'qxqy_preview_status' || name === 'qxqy_preview_open') return preview(name === 'qxqy_preview_open', input.path)
  const listing = name === 'qxqy_studio_load' && !input.path
  if (hasDraft && !readOnly.has(name) && name !== 'qxqy_studio_play_annotate' && !listing && !(name === 'qxqy_studio_play' && ['get', 'stop'].includes(input.action))) {
    throw new Error('当前有未保存的草稿。请在编辑器检查 Lua、服务端逻辑和实机脚本同步设置，保存后再重新读取。')
  }
  const value = await request('agent', { name, input })
  if (name === 'qxqy_studio_play_annotate' && input.action === 'show') {
    value.url = `${location.origin}/editor/play?review=1#${value.reviewId}`
    if (document.querySelector('dialog[data-review]')) return { ...value, opened: false }
    const dialog = document.createElement('dialog')
    dialog.dataset.review = value.reviewId
    dialog.style.cssText = 'padding:0;border:0;width:100vw;height:100vh;max-width:none;max-height:none'
    const frame = document.createElement('iframe')
    frame.src = value.url
    frame.title = 'AI · 截图批注'
    frame.style.cssText = 'display:block;border:0;width:100%;height:100%'
    dialog.append(frame)
    document.body.append(dialog)
    const close = event => {
      if (event.origin === location.origin && event.source === frame.contentWindow && event.data?.closedReview === value.reviewId) dialog.close()
    }
    window.addEventListener('message', close)
    dialog.onclose = () => { window.removeEventListener('message', close); dialog.remove() }
    dialog.showModal()
    value.opened = true
  }
  if (name === 'qxqy_studio_get' || name === 'qxqy_studio_patch' || (name === 'qxqy_script_sync' && input.action === 'configure')) {
    accept(value)
  } else if (name === 'qxqy_project_open' || name === 'qxqy_studio_import' || (name === 'qxqy_studio_load' && !listing)) {
    accept(value.snapshot, { replaceProject: true })
  } else if (name === 'qxqy_server_logic_patch' || name === 'qxqy_project_save' || (name === 'qxqy_script_sync' && input.action === 'save')) {
    accept(await request('get'))
  }
  if (name === 'qxqy_studio_get' || name === 'qxqy_server_logic_get') return { ...value, hasDraft }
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
