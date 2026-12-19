import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../../studio/index.js'
import { inspectGia } from '../../studio/gia/codec.js'
import { browserFixture } from './browser-fixture.mjs'
import { captureDownloads } from './browser-helper.mjs'

test('entity creation rules can be edited, saved and reloaded alongside legacy signal rules', { skip: !process.env.QXQY_BROWSER, timeout: 60_000 }, async t => {
  const studio = createStudio()
  const signalRule = { id: 'earn', signalName: 'Earn', actions: [
    { kind: 'setCustomVariable', entityType: 'Level', name: 'Reward', value: { fromSignalParam: 0 } },
  ] }
  studio.patch({ op: 'setServerLogic', logic: { rules: [signalRule] } })
  const { app, browser } = await browserFixture(t, { studio })
  const { evaluate, wait } = browser
  const click = text => evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(row => row.textContent === ${JSON.stringify(text)});
    if (!button || button.disabled) throw new Error('Missing button ' + ${JSON.stringify(text)});
    button.click();
  })()`)
  const set = (selector, value, type = 'HTMLSelectElement') => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(${type}.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event(${type === 'HTMLSelectElement' ? "'change'" : "'input'"}, { bubbles: true }));
  })()`)
  await captureDownloads(browser)
  await browser.navigate(`${app.url}/editor`)
  await wait(`!!document.querySelector('.qxsim-editor-nav')`)
  await click('服务端逻辑')
  await wait(`document.querySelectorAll('.qxsim-logic-rule').length === 1`)
  const folders = () => evaluate(`[...document.querySelectorAll('.qxsim-rule-folder')].map(el => [el.dataset.folder, Number(el.querySelector('.qxsim-folder-toggle small').textContent)])`)
  const toggle = id => evaluate(`document.querySelector('[data-folder="${id}"] .qxsim-folder-toggle').click()`)
  assert.deepEqual(await folders(), [['Level', 1]])
  const options = label => evaluate(`Array.from(document.querySelector('.qxsim-logic-rule:not([hidden]) [aria-label="${label}"]').options, option => option.value)`)
  assert.deepEqual(await options('目标实体'), ['Level', 'Player1'])
  await toggle('Level')
  assert.equal(await evaluate(`document.querySelector('.qxsim-folder-toggle').ariaExpanded`), 'false')
  assert.ok(await evaluate(`document.querySelector('.qxsim-logic-title button').disabled`), 'folding does not edit the project')
  await click('＋ 实体创建时')
  await wait(`document.querySelectorAll('.qxsim-logic-rule').length === 2`)
  const created = '.qxsim-logic-rule:nth-of-type(2)'
  assert.equal(await evaluate(`document.querySelector('[aria-label="规则 2 触发事件"]').value`), 'entityCreated')
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(created)}).textContent.includes('引用监听信号参数')`), false)
  assert.equal(await evaluate(`!!document.querySelector('${created} [aria-label="监听信号名"]')`), false)
  await set(`${created} input[placeholder="Gold"]`, 'Gold', 'HTMLInputElement')
  await set(`${created} textarea`, '15', 'HTMLTextAreaElement')
  // Literal fields commit on blur, just as a real click on Save does.
  await evaluate(`document.querySelector(${JSON.stringify(`${created} textarea`)}).focus(); document.querySelector(${JSON.stringify(`${created} textarea`)}).blur()`)
  await click('保存服务端逻辑')
  await wait(`document.querySelector('.qxsim-logic-title button').disabled`)
  const sessionId = await evaluate(`document.querySelector('.qxsim').dataset.qxsimSessionId`)
  const getLogic = () => evaluate(`fetch('/editor/api/get', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ sessionId:${JSON.stringify(sessionId)} }) }).then(r => r.json()).then(r => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.value.serverLogic })`)
  const play = action => evaluate(`fetch('/editor/api/play', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ sessionId:${JSON.stringify(sessionId)}, action:${JSON.stringify(action)}, args:{clockMode:'manual'} }) }).then(r => r.json()).then(r => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.value })`)
  let saved = await getLogic()
  assert.deepEqual(saved.rules[0], { ...signalRule, entityType: 'Level' })
  assert.deepEqual(saved.rules[1], {
    id: saved.rules[1].id, event: 'entityCreated', entityType: 'PlayerSelf',
    actions: [{ kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Gold', value: 15 }],
  })

  await click('导出')
  await wait(`!!document.querySelector('[aria-label="服务端逻辑 GIA"]')`)
  await evaluate(`document.querySelector('button[aria-label="服务端逻辑 GIA"]').click()`)
  await wait(`!!document.querySelector('.qxsim-save-dialog select')`)
  await set('.qxsim-save-dialog select', 'PlayerSelf')
  await evaluate(`document.querySelector('.qxsim-save-dialog .primary').click()`)
  await wait(`exportDownloads.length === 1`)
  const graph = inspectGia(Buffer.from(await evaluate('exportDownloads[0].bytes')))
  assert.equal(graph.assetType, 'server-node-graph')
  assert.match(graph.graphName, /PlayerSelf$/)

  // A page reload reconstructs the draft from the saved server snapshot.
  await browser.navigate(`${app.url}/editor`)
  await wait(`!!document.querySelector('.qxsim-editor-nav')`)
  await click('服务端逻辑')
  await wait(`document.querySelector('[aria-label="规则 2 挂载实体"]').value === 'PlayerSelf'`)
  assert.deepEqual(await folders(), [['Level', 1], ['PlayerSelf', 1]])
  await evaluate(`document.querySelector('[data-folder="PlayerSelf"] .qxsim-folder-rules button').click()`)
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${created} textarea`)}).value`), '15')
  await set('[aria-label="规则 2 挂载实体"]', 'Level')
  assert.deepEqual(await folders(), [['Level', 2]])
  assert.ok(await evaluate(`!!document.querySelector('[data-folder="Level"] .qxsim-folder-rules button[aria-current=true]')`))
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${created} .qxsim-logic-fields select`)}).value`), 'Level')
  await click('保存服务端逻辑')
  await wait(`document.querySelector('.qxsim-logic-title button').disabled`)
  saved = await getLogic()
  assert.equal(saved.rules[1].entityType, 'Level')
  assert.equal(saved.rules[1].actions[0].entityType, 'Level')

  // A global "unmount" retains every rule; editing a rule must not turn the
  // global switch back on, nor lose an individual rule's disabled state.
  await evaluate(`document.querySelector('[aria-label="使用服务端逻辑"]').click()`)
  await evaluate(`document.querySelector('[aria-label="启用规则 2"]').click()`)
  await evaluate(`document.querySelector('[data-folder="Level"] .qxsim-folder-rules button').click()`)
  await set('[aria-label="规则 1 挂载实体"]', 'PlayerSelf')
  await set('.qxsim-logic-rule:not([hidden]) [aria-label="目标实体"]', 'PlayerSelf')
  assert.ok(await evaluate(`!!document.querySelector('[data-folder="PlayerSelf"] button[title="Earn"][aria-current=true]')`))
  await set('[aria-label="玩家人数"]', '3')
  await click('保存服务端逻辑')
  await wait(`document.querySelector('.qxsim-logic-title button').disabled`)
  saved = await getLogic()
  assert.equal(saved.enabled, false)
  assert.equal(saved.playerCount, 3)
  assert.equal(saved.rules[0].entityType, 'PlayerSelf')
  assert.equal(saved.rules[1].enabled, false)
  assert.equal(saved.rules[1].actions[0].value, 15)
  const disabled = await play('start')
  assert.deepEqual(disabled.server.vars.Level, {})
  assert.equal(disabled.playerCount, 3)
  await play('stop')
  await browser.navigate(`${app.url}/editor`)
  await wait(`!!document.querySelector('.qxsim-editor-nav')`)
  await click('服务端逻辑')
  await wait(`document.querySelectorAll('.qxsim-logic-rule').length === 2`)
  assert.equal(await evaluate(`document.querySelector('[aria-label="玩家人数"]').value`), '3')
  assert.deepEqual(await evaluate(`Array.from(document.querySelector('[aria-label="规则 1 挂载实体"]').options, option => option.value)`), ['PlayerSelf', 'Level', 'Player1', 'Player2', 'Player3'])
  assert.equal(await evaluate(`document.querySelector('[aria-label="使用服务端逻辑"]').checked`), false)
  assert.equal(await evaluate(`document.querySelector('[aria-label="启用规则 2"]').checked`), false)
  assert.equal(await evaluate(`document.querySelector('[aria-label="启用规则 1"]').checked`), true)
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${created} textarea`)}).value`), '15')
  await evaluate(`document.querySelector('[aria-label="使用服务端逻辑"]').click()`)
  await click('保存服务端逻辑')
  await wait(`document.querySelector('.qxsim-logic-title button').disabled`)
  saved = await getLogic()
  assert.notEqual(saved.enabled, false)
  assert.equal(saved.rules[1].enabled, false, 'global enable does not enable individual rules')

  // Converting a signal rule removes unavailable parameter references rather
  // than leaving an initialization rule that fails only during play.
  await set('[aria-label="规则 1 触发事件"]', 'entityCreated')
  assert.equal(await evaluate(`document.querySelector('.qxsim-logic-rule textarea').value`), '0')
  await click('保存服务端逻辑')
  await wait(`document.querySelector('.qxsim-logic-title button').disabled`)
  saved = await getLogic()
  assert.equal(saved.rules[0].event, 'entityCreated')
  assert.equal(saved.rules[0].actions[0].value, 0)
  const withDisabledRule = await play('start')
  assert.deepEqual(withDisabledRule.server.vars.Level, {})
  assert.equal(withDisabledRule.server.vars.Player1.Reward.value, 0)
  await play('stop')
  await evaluate(`document.querySelector('[aria-label="启用规则 2"]').click()`)
  await click('保存服务端逻辑')
  await wait(`document.querySelector('.qxsim-logic-title button').disabled`)
  assert.equal((await play('start')).server.vars.Level.Gold.value, 15)
  await play('stop')

  // Interleaved entities must retain their execution indices in a grouped view.
  await set('[aria-label="玩家人数"]', '16')
  for (const [i, owner] of [[3, 'Player16'], [4, 'Level'], [5, 'Player2']]) {
    await click('＋ 实体创建时')
    await set(`[aria-label="规则 ${i} 挂载实体"]`, owner)
    await set('.qxsim-logic-rule:not([hidden]) input[placeholder="Gold"]', `Value${i}`, 'HTMLInputElement')
  }
  assert.deepEqual(await folders(), [['Level', 2], ['PlayerSelf', 1], ['Player2', 1], ['Player16', 1]])
  await toggle('Player16')
  await evaluate(`document.querySelector('[data-folder="Level"] .qxsim-folder-rules button:last-child').click()`)
  assert.equal(await evaluate(`document.querySelector('.qxsim-logic-rule:not([hidden]) input[placeholder="Gold"]').value`), 'Value4')
  await evaluate(`document.querySelector('[aria-label="删除规则"]').click()`)
  assert.equal(await evaluate(`document.querySelector('.qxsim-logic-rule:not([hidden]) input[placeholder="Gold"]').value`), 'Gold')
  await set('[aria-label="规则 2 挂载实体"]', 'Player16')
  assert.ok(await evaluate(`!!document.querySelector('[data-folder="Player16"] .qxsim-folder-rules button[aria-current=true]')`))
  await set('[aria-label="玩家人数"]', '2')
  assert.equal(await evaluate(`document.querySelector('[aria-label="规则 2 挂载实体"]').value`), 'Player16')
  await click('保存服务端逻辑')
  await wait(`document.querySelector('.qxsim-logic-title button').disabled`)
  assert.deepEqual((await getLogic()).rules.map(rule => [rule.entityType, rule.actions[0].name]), [
    ['PlayerSelf', 'Reward'], ['Player16', 'Gold'], ['Player16', 'Value3'], ['Player2', 'Value5'],
  ])

  await click('＋ 监听信号')
  const current = '.qxsim-logic-rule:not([hidden])'
  assert.ok(await evaluate(`document.querySelector('${current} select[aria-label="监听信号名"]').disabled`))
  await click('前往信号定义')
  await click('＋ 创建信号')
  await click('服务端节点图')
  await set(`${current} select[aria-label="监听信号名"]`, 'Signal1')
  await set(`${current} select[aria-label="规则 5 挂载实体"]`, 'Player2')
  await set(`${current} input[placeholder="Gold"]`, 'FromSignal', 'HTMLInputElement')
  await click('保存服务端逻辑')
  await wait(`document.querySelector('.qxsim-logic-title button').disabled`)
  const listener = (await getLogic()).rules[4]
  assert.equal(listener.entityType, 'Player2')
  assert.equal(listener.signalName, 'Signal1')
  // Reparenting must also remove self from variable queries and replies.
  await set(`${current} [aria-label="目标实体"]`, 'PlayerSelf')
  await set(`${current} [aria-label="变量值来源"]`, 'variable')
  assert.ok((await options('读取实体')).includes('PlayerSelf'))
  await set(`${current} [aria-label="规则 5 挂载实体"]`, 'Level')
  assert.deepEqual(await options('读取实体'), ['Level', 'Player1', 'Player2'])
  assert.deepEqual(await options('目标实体'), ['Level', 'Player1', 'Player2'])
  await set(`${current} [aria-label="规则 5 动作 1 类型"]`, 'sendClientScriptSignal')
  assert.deepEqual(await options('发送目标'), ['AllPlayers', 'Player1', 'Player2'])
})
