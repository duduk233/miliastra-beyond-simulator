import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export function captureDownloads(browser) {
  return browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.exportDownloads=[];
    const blobs=new Map(),create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=function(blob){const url=create(blob);blobs.set(url,blob);return url};
    HTMLAnchorElement.prototype.click=function(){if(this.download){const name=this.download;blobs.get(this.href).arrayBuffer().then(b=>exportDownloads.push({name,bytes:Array.from(new Uint8Array(b))}));}};
  ` }, browser.sessionId)
}

export async function startTestBrowser(directory, extraArgs = [], { language = 'zh-CN', preference = 'zh' } = {}) {
  const child = spawn(process.env.QXQY_BROWSER, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-popup-blocking',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--remote-debugging-port=0',
    `--user-data-dir=${join(directory, 'browser')}`, ...extraArgs, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
  let socket
  const closed = once(child, 'close')
  const close = async () => {
    socket?.close()
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  }
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let output = ''
      const startupError = reason => new Error(`${basename(process.env.QXQY_BROWSER)} ${reason} before reporting the DevTools endpoint. ${output.trim() || 'No stderr output; check QXQY_BROWSER or use Chrome for Testing.'}`)
      const timer = setTimeout(() => reject(startupError('timed out after 15 s')), 15_000)
      child.stderr.on('data', chunk => {
        output = (output + chunk).slice(-4096)
        const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/)
        if (match) { clearTimeout(timer); resolve(match[1]) }
      })
      child.once('error', error => { clearTimeout(timer); reject(error) })
      child.once('exit', (code, signal) => { clearTimeout(timer); reject(startupError(`exited (${signal || `code ${code}`})`)) })
    })
    socket = new WebSocket(endpoint)
    await once(socket, 'open')
    const pending = new Map()
    socket.addEventListener('close', () => {
      for (const request of pending.values()) {
        clearTimeout(request.timer)
        request.reject(new Error('Browser connection closed'))
      }
      pending.clear()
    })
    const errors = []
    let sequence = 0
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails)
      const request = pending.get(message.id)
      if (!request) return
      pending.delete(message.id)
      clearTimeout(request.timer)
      if (message.error) request.reject(new Error(message.error.message))
      else request.resolve(message.result)
    })
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) return reject(new Error('Browser connection closed'))
      const id = ++sequence
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)) }, 15_000)
      pending.set(id, { resolve, reject, timer })
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Page.enable', {}, sessionId)
    await send('Runtime.enable', {}, sessionId)
    // Existing fixtures test Chinese UI explicitly. Locale tests opt into auto
    // and provide their own host-language fixture, independent of the test OS.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      Object.defineProperty(navigator, 'language', { configurable: true, get: () => ${JSON.stringify(language)} });
      Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [${JSON.stringify(language)}] });
      try { if (localStorage.getItem('qxqy-ui-language') === null && ${JSON.stringify(preference)} !== 'auto') localStorage.setItem('qxqy-ui-language', ${JSON.stringify(preference)}); } catch {}
    ` }, sessionId)
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, sessionId)
      if (result.exceptionDetails) throw Object.assign(new Error(JSON.stringify(result.exceptionDetails)), { code: 'BROWSER_EVALUATION_ERROR' })
      return result.result.value
    }
    const wait = async expression => {
      // A poll expression may legitimately throw while the page is still
      // rendering: `document.querySelector('#x').value` reads through null
      // before #x exists. Treat that as "not yet" and keep polling instead of
      // failing on the first intermediate state. Transport/protocol failures
      // must still fail immediately instead of being retried as page state.
      let lastError
      for (let i = 0; i < 150; i++) {
        try { if (await evaluate(expression)) return } catch (error) {
          if (error.code !== 'BROWSER_EVALUATION_ERROR') throw error
          lastError = error
        }
        await delay(100)
      }
      const detail = lastError ? `\nlast error: ${lastError.message}` : ''
      const body = await evaluate('document.body?.innerText ?? ""').catch(error => `Unable to read page: ${error.message}`)
      throw new Error(`Browser wait failed: ${expression}${detail}\n${body}\n${JSON.stringify(errors)}`)
    }
    return { send, evaluate, wait, close, sessionId, targetId, errors,
      // Exercise the DOM fallback without turning off WebGL on the play page.
      disableEditorWebGL: () => send('Page.addScriptToEvaluateOnNewDocument', { source: `
        new MutationObserver(records => {
          for (const {target} of records) if (target.matches('.qxsim-play-surface[data-ready]'))
            target.dispatchEvent(new Event('webglcontextlost'))
        }).observe(document, {subtree:true, attributeFilter:['data-ready']})` }, sessionId),
      navigate: url => send('Page.navigate', { url }, sessionId),
      key: async (key, code) => {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code }, sessionId)
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code }, sessionId)
      },
    }
  } catch (error) { await close(); throw error }
}
