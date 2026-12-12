import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebServer } from '../server.js'
import { startTestBrowser } from './browser-helper.mjs'

test('WebMCP edits the open editor, respects pending drafts and checks a separate fresh round', { skip: !process.env.QXQY_BROWSER }, async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'qxqy-logic-tools-'))
  const app = await createWebServer({ workspace, port: 0 })
  let browser
  t.after(async () => {
    await browser?.close()
    await app.close()
    rmSync(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  browser = await startTestBrowser(workspace, ['--enable-features=WebMCP'])
  const { evaluate, wait } = browser
  await browser.navigate(`${app.url}/editor`)
  await wait(`!!document.querySelector('.qxsim-editor-nav')`)
  if (!await evaluate(`!!document.modelContext?.getTools`)) return t.skip('Browser does not support WebMCP getTools')
  const call = (name, input = {}) => evaluate(`(async () => {
    const context = document.modelContext
    const tool = (await context.getTools()).find(row => row.name === ${JSON.stringify('qxqy_' + name)})
    const result = await context.executeTool(tool, ${JSON.stringify(input)})
    return typeof result === 'string' ? JSON.parse(result) : result
  })()`)
  const get = () => call('server_logic_get')
  const initial = await get()
  const sessionId = await evaluate(`sessionStorage.getItem('qxqy-editor-session')`)
  const play = async action => {
    const response = await fetch(`${app.url}/editor/api/play`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, action, args: { clockMode: 'manual' } }),
    })
    const result = await response.json()
    assert.ok(result.ok, result.error)
    return result.value
  }
  assert.equal((await play('start')).playerCount, 1)
  const current = await call('server_logic_patch', { expectedRevision: initial.version, changes: {
    playerCount: 3,
    variables: { saveStructs: [{ name: 'Row', fields: [{ name: 'Score', type: 'Int', default: 5 }] }],
      saveTemplates: [{ index: 1, name: 'Test', entries: [{ index: 1, struct: 'Row', maxRows: 2 }] }] },
    rules: [{ event: 'entityCreated', entityType: 'Player3', actions: [
      { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Joined', value: true },
    ] }],
  } })
  assert.equal(current.serverLogic.playerCount, 3)
  assert.match((await call('server_logic_patch', { expectedRevision: initial.version, changes: { playerCount: 8 } })).error, /revision conflict/)
  const expectedRevision = current.version
  const tested = await call('server_logic_test', { expectedRevision })
  assert.equal(tested.playerCount, 3)
  assert.equal(tested.server.vars.Player3.Joined.value, true)
  assert.equal((await play('get')).playerCount, 1, 'the original round is still running')
  await play('stop')
  assert.equal(existsSync(join(workspace, '.qxqy', 'profiles')), false)
  const path = 'logic.save.json'
  assert.equal((await call('project_save', { expectedRevision, path })).path, path)
  assert.deepEqual(JSON.parse(readFileSync(join(workspace, path), 'utf8')).serverLogic, current.serverLogic)
  await evaluate(`document.querySelector('.qxsim-editor-nav button:last-child').click()`)
  await wait(`document.querySelector('.qxsim-player-count select')?.value === '3'`)
  await evaluate(`(() => {
    const el = document.querySelector('.qxsim-player-count select')
    el.value = '4'
    el.dispatchEvent(new Event('change', { bubbles:true }))
  })()`)
  assert.equal((await get()).hasDraft, true)
  assert.match((await call('server_logic_patch', { expectedRevision, changes: { playerCount: 9 } })).error, /草稿/)
  assert.equal(await evaluate(`document.querySelector('.qxsim-player-count select').value`), '4')
  assert.equal((await get()).serverLogic.playerCount, 3)
  const reopened = await fetch(`${app.url}/editor/api/load-archive`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'reopened', path }),
  }).then(response => response.json())
  assert.deepEqual(reopened.value.snapshot.serverLogic, current.serverLogic)
})
