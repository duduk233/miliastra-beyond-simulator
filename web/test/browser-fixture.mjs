import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'

// Each case owns its profile and project. Register cleanup before setup can fail.
export async function browserFixture(t, { studio, file = 'game.save.json', open = true, args } = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'qxqy-browser-'))
  let app, browser
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      try { await app?.close() } finally {
        await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      }
    }
  })
  if (studio) await writeFile(join(workspace, file), JSON.stringify(studio.archiveData()))
  app = await createWebServer({ workspace, port: 0, ...(studio && open ? { initialPath: file } : {}) })
  browser = await startTestBrowser(workspace, args)
  return { app, browser, workspace }
}
