import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { browserFixture } from './browser-fixture.mjs'

test('WebMCP edits the open editor, respects pending drafts and checks a separate fresh round', { skip: !process.env.QXQY_BROWSER }, async t => {
  const { app, browser, workspace } = await browserFixture(t, { args: ['--enable-features=WebMCP'] })
  const { evaluate, wait } = browser
  await browser.navigate(`${app.url}/editor`)
  await wait(`!!document.querySelector('.qxsim-editor-nav')`)
  if (!await evaluate(`!!document.modelContext?.getTools`)) return t.skip('Browser does not support WebMCP getTools')
  await wait(`document.modelContext.getTools().then(tools => tools.some(t => t.name === 'qxqy_preview_open'))`)
  const call = (name, input = {}) => evaluate(`(async () => {
    const context = document.modelContext
    const tool = (await context.getTools()).find(row => row.name === ${JSON.stringify('qxqy_' + name)})
    const result = await context.executeTool(tool, ${JSON.stringify(input)})
    return typeof result === 'string' ? JSON.parse(result) : result
  })()`)
  const get = () => call('server_logic_get')
  const original = await call('studio_get')
  assert.equal(original.hasDraft, false)
  assert.equal('handle' in original, false)
  await evaluate(`document.documentElement.dataset.theme = 'dark'`)
  await wait(`document.querySelector('.qxsim').dataset.theme === 'dark'`)
  await call('studio_play', { action: 'start' })
  const profile = args => call('studio_play', { action: 'get', args: { profile: args } })
  const initialProfile = await profile({ op: 'start' })
  assert.ok(initialProfile.profile.sample.total > 0)
  assert.equal(initialProfile.tree, undefined)
  await call('studio_play', { action: 'step' })
  const measured = await profile({ history: 2, group: 'type' })
  assert.equal(measured.profile.history.length, 2)
  assert.ok(measured.profile.ranking.rows.some(row => row.key === 'textbox'))
  assert.equal((await profile({ op: 'stop' })).profile.enabled, false)
  const { captureId, pixelWidth, pixelHeight, width, height } = await call('studio_play_screenshot', { inspect: true, scale: 1.6 })
  assert.deepEqual([width, height, pixelWidth, pixelHeight], [1600, 900, 2560, 1440])
  await call('studio_play', { action: 'stop' })
  const show = text => call('studio_play_annotate', { action: 'show', captureId, annotations: [{ type: 'point', targetId: 2, text }] })
  const review = await show('First')
  assert.equal(review.opened, true, review.error)
  const dialog = `document.querySelector('dialog[data-review] iframe').contentDocument`
  await wait(`!!${dialog}.querySelector('.anno-item')`)
  await wait(`${dialog}.querySelector('.anno-image')?.naturalWidth === 2560`)
  const reviewed = await call('studio_play_annotate', { action: 'get', reviewId: review.reviewId })
  assert.deepEqual([reviewed.canvas.width, reviewed.canvas.height], [width, height])
  await wait(`${dialog}.body.dataset.theme === 'dark'`)
  await evaluate(`{ const select = ${dialog}.querySelector('.theme-select'); select.value = 'light'; select.dispatchEvent(new Event('change')) }`)
  await wait(`${dialog}.body.dataset.theme === 'light' && document.querySelector('.qxsim').dataset.theme === 'light'`)
  await evaluate(`{ const select = document.querySelector('.qxsim-theme'); select.value = 'auto'; select.dispatchEvent(new Event('change', { bubbles:true })) }`)
  await wait(`${dialog}.body.dataset.theme === 'dark' && ${dialog}.querySelector('.theme-select').value === 'auto'`)
  const other = await show('Second')
  assert.equal(other.opened, false)
  assert.notEqual(other.reviewId, review.reviewId)
  assert.match(await evaluate(`${dialog}.querySelector('.anno-item').textContent`), /First/)
  await evaluate(`${dialog}.querySelector('.anno-actions button:last-child').click()`)
  await wait(`!document.querySelector('dialog[data-review]')`)
  const added = await call('studio_patch', { op: { op: 'add', parentId: original.mountTargets[0].id,
    expectedRevision: original.version, kind: 'textbox', name: 'WebMCP textbox' } })
  assert.ok(added.tree.some(row => row.name === 'WebMCP textbox'), added.error)
  await wait(`document.body.innerText.includes('WebMCP textbox')`)
  assert.match((await call('studio_patch', { op: { op: 'renameSave', name: 'stale', expectedRevision: original.version } })).error, /revision conflict/)
  assert.match((await call('project_open', { expectedRevision: added.version })).error, /未保存/)
  const changed = await call('studio_export', { action: 'list', args: { format: 'gia-changes' } })
  const changeIds = changed.rows.filter(row => row.name === 'WebMCP textbox').map(row => row.id)
  const exported = await call('studio_export', { action: 'export', args: { format: 'gia-changes', changeIds, expectedRevision: changed.revision, path: 'textbox.gia' } })
  assert.equal(exported.bytes, readFileSync(join(workspace, 'textbox.gia')).length)
  const target = await call('studio_query', { parentId: original.mountTargets[0].id, name: 'WebMCP textbox', inspect: true })
  assert.equal(target.hasDraft, false)
  assert.equal(target.inspector.id, added.selectedId)
  const batch = { assetType: target.assetType, expectedRevision: target.version, ops: [
    { op: 'set', id: added.selectedId, key: 'name', value: 'Batch title' },
    { op: 'set', id: added.selectedId, key: 'text', value: 'Web batch text' },
  ] }
  const preview = await call('studio_batch', { ...batch, dryRun: true, query: { name: 'Batch title' } })
  assert.equal(preview.version, added.version, preview.error)
  assert.equal(preview.query.total, 1)
  assert.equal((await call('studio_query', { name: 'Batch title' })).total, 0)
  const committed = await call('studio_batch', batch)
  assert.equal(committed.version, added.version + 1, committed.error)
  assert.equal('snapshot' in committed, false)
  await wait(`document.body.innerText.includes('Batch title')`)
  const imported = await call('studio_import', { expectedRevision: committed.version, format: 'lua', filename: 'module.lua', data: btoa('return 17') })
  assert.ok(imported.snapshot.scripts.some(script => script.path === 'module.lua'))
  assert.ok('config' in await call('script_sync', { action: 'status' }))
  const ui = await call('studio_ui_screenshot', { scale: 2 })
  assert.match(ui.data, /^iVBORw0KGgo/)
  assert.deepEqual([ui.pixelWidth, ui.pixelHeight], [ui.width * 2, ui.height * 2])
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
  assert.equal((await call('studio_play', { action: 'start', args: { clockMode: 'manual' } })).playerCount, 1)
  const step = await call('studio_play', { action: 'step' })
  const screen = await call('studio_play_screenshot')
  assert.match(screen.data, /^iVBORw0KGgo/)
  assert.equal(screen.frame, step.frame)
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
  assert.equal((await call('preview_open', { path })).activePath, path)
  assert.equal((await call('preview_status')).activePath, path)
  assert.ok((await call('studio_load')).archives.some(row => row.path === path))
  const fresh = await call('project_open', { expectedRevision })
  assert.deepEqual(fresh.snapshot.serverLogic, original.serverLogic)
  assert.equal((await call('server_logic_test', { expectedRevision: fresh.snapshot.version })).playerCount, 1)
  await call('project_save', { expectedRevision: fresh.snapshot.version, path: 'empty.save.json' })
  const loaded = await call('studio_load', { path, expectedRevision: fresh.snapshot.version })
  assert.equal(loaded.snapshot.serverLogic.playerCount, 3)
  await evaluate(`document.querySelector('.qxsim-editor-nav button:last-child').click()`)
  await wait(`document.querySelector('.qxsim-player-count select')?.value === '3'`)
  await evaluate(`(() => {
    const el = document.querySelector('.qxsim-player-count select')
    el.value = '4'
    el.dispatchEvent(new Event('change', { bubbles:true }))
  })()`)
  assert.equal((await get()).hasDraft, true)
  const queried = await call('studio_query', { text: 'Web batch text' })
  assert.equal(queried.hasDraft, true)
  assert.equal(queried.total, 1)
  assert.match((await call('studio_batch', { ...batch, expectedRevision: queried.version })).error, /草稿/)
  assert.match((await call('studio_load', { path, expectedRevision: loaded.snapshot.version })).error, /草稿/)
  assert.match((await call('server_logic_patch', { expectedRevision, changes: { playerCount: 9 } })).error, /草稿/)
  assert.equal(await evaluate(`document.querySelector('.qxsim-player-count select').value`), '4')
  assert.equal((await get()).serverLogic.playerCount, 3)
  const reopened = await fetch(`${app.url}/editor/api/load-archive`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'reopened', path }),
  }).then(response => response.json())
  assert.deepEqual(reopened.value.snapshot.serverLogic, current.serverLogic)
})
