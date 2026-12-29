import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../index.js'
import { normalizeCase } from '../autotest/format.js'
import { evaluateAssert } from '../autotest/assert.js'
import { failureText } from '../play/case-controls.js'

function addRootScript(studio, path, source) {
  studio.patch({ op: 'addScript', controlId: 'n1', controlAsset: 'server-control-template', path, source })
}

const callbackTrace = `
  local u = 0
  function OnStart()
    script:EnableUpdate(true)
    for _,edge in ipairs({'JumpKeyDown','JumpKeyUp','MoveRightKeyDown'}) do
      script.object:AddKeyEventListener(Enum.KeyEventType['Keyboard'..edge], function() print(u,edge) end)
    end
  end
  function OnUpdate(dt)
    u = u + 1
    print(u,math.floor(dt*1000000+.5))
  end`

test('measured update stream preserves order, pauses, final idle updates and replay history', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  addRootScript(studio, 'trace', callbackTrace)
  const event = (update, edge) => ({ kind:'key', update, source:'device', key:`Keyboard${edge}` })
  const raw = { dt:1/60, updateDts:[.016, .017, 0, .036, .015],
    events:[event(2,'JumpKeyUp'), event(0,'JumpKeyDown'), event(2,'MoveRightKeyDown'), event(3,'JumpKeyDown')],
    asserts:[{ update:2, kind:'log', contains:'2\tMoveRightKeyDown' }, { at:.05, kind:'log', contains:'4\t36000' }] }
  const report = studio.playRunCase(raw)
  assert.equal(report.passed, true, JSON.stringify(report.results))
  assert.equal(report.frame,5)
  assert.ok(Math.abs(report.snapshot.time - .084) < 1e-9)
  assert.deepEqual(report.snapshot.logs.map(l=>l.text), [
    '0\tJumpKeyDown','1\t16000','2\t17000','2\tJumpKeyUp','2\tMoveRightKeyDown',
    '3\t0','3\tJumpKeyDown','4\t36000','5\t15000',
  ])
  const saved = JSON.parse(JSON.stringify(studio.playSaveCase()))
  assert.deepEqual(saved.updateDts,raw.updateDts)
  assert.deepEqual(saved.events.map(r=>r.update),[0,2,2,3])
  assert.equal(saved.events[2].source,'device')
  assert.deepEqual(studio.playHistory().case,saved)
  assert.deepEqual(studio.playRunCase(saved).snapshot.logs, report.snapshot.logs)
  const fail = studio.playRunCase({ ...raw, asserts:[{ update:2, kind:'log', contains:'3\t0' }] })
  assert.equal(fail.passed,false)
  assert.equal(fail.frame,2)
  assert.equal(fail.results[0].update,2)
  assert.ok(Math.abs(fail.failedAt-.033) < 1e-9)
  studio.playStep(.019)
  studio.playKey('KeyboardJumpKeyDown')
  const prefix = studio.playHistory().case
  assert.deepEqual(prefix.updateDts,[.016,.017,.019])
  assert.deepEqual(prefix.events.map(r=>r.update),[0,2,2,3])
  assert.deepEqual(studio.playRunCase(prefix).snapshot.logs.slice(-2).map(l=>l.text),['3\t19000','3\tJumpKeyDown'])
})

test('stopAtUpdate includes the selected batch, separates zero-dt neighbors and preserves the original case', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  const point = { x: 800, y: 450 }, other = { x: 500, y: 590 }
  const spec = { updateDts: [.016, 0, .02], events: [
    { kind: 'pointer', update: 0, type: 'down', ...point },
    { kind: 'pointer', update: 1, type: 'move', ...other },
    { kind: 'pointer', update: 2, type: 'up', ...other },
  ], asserts: [
    { kind: 'hit', update: 1, ...other, equals: '光标检测区域', cursor: { dragging: true, capture: { name: '预设按钮' } } },
    { kind: 'hit', update: 2, ...other, equals: '光标检测区域', cursor: { dragging: false, capture: null } },
  ] }
  const original = structuredClone(spec)
  const stop = stopAtUpdate => s.playRunCase(spec, { stopAtUpdate })
  for (const [n, checks, time, owner, dragging] of [
    [0, 0, 0, '预设按钮', false], [1, 1, .016, '预设按钮', true], [2, 2, .016, null, false], [3, 2, .036, null, false],
  ]) {
    const r = stop(n)
    assert.deepEqual([r.passed, r.failedAt, r.stoppedAtUpdate, r.lastUpdate, r.results.length, r.snapshot.paused],
      [n === 3 ? true : null, null, n, 3, checks, true])
    const state = s.playGet({ inspect: true })
    assert.equal(state.paused, true)
    assert.equal(state.update, n)
    assert.ok(Math.abs(state.time - time) < 1e-9)
    assert.equal(state.cursor.capture?.name ?? null, owner)
    assert.equal(state.cursor.dragging, dragging)
    assert.deepEqual(state.cursor, s.playGet({ probe: point }).probe.cursor)
    const prefix = s.playSaveCase()
    assert.deepEqual(prefix.updateDts, spec.updateDts.slice(0, n))
    assert.deepEqual(prefix.events.map(e => e.payload.type), ['down', 'move', 'up'].slice(0, n + 1))
    if (n === 1) {
      for (const bad of [-1, 1.5, 4, true, null, '2', [], Number.MAX_SAFE_INTEGER + 1]) {
        assert.throws(() => stop(bad), /stopAtUpdate/)
      }
      assert.equal(s.playGet().audio.sessionId, state.audio.sessionId)
      assert.deepEqual(s.playSaveCase(), prefix)
      assert.deepEqual(s.playGet({ probe: other }).probe.cursor, state.cursor)
    }
  }
  assert.deepEqual(spec, original)
  const fail = s.playRunCase({ ...spec, asserts: [{ kind: 'log', update: 1, contains: 'missing' }] }, { stopAtUpdate: 2 })
  assert.deepEqual([fail.passed, fail.stoppedAtUpdate, fail.failedAt, fail.snapshot.paused], [false, 1, .016, true])
  const full = s.playRunCase(spec)
  assert.deepEqual([full.passed, full.frame, full.snapshot.paused, full.stoppedAtUpdate], [true, 3, false, undefined])
  const legacy = s.playRunCase({ dt: .02, events: [
    { kind: 'pointer', t: .019, type: 'down', ...point }, { kind: 'pointer', t: .05, type: 'up', ...point },
  ] }, { stopAtUpdate: 2 })
  assert.deepEqual([legacy.passed, legacy.stoppedAtUpdate, legacy.lastUpdate], [null, 2, 3])
  assert.deepEqual(s.playSaveCase().updateDts, [.02, .02])
  assert.deepEqual(s.playSaveCase().events.map(e => e.update), [1])
})

test('explicit update ordinals can use a fixed clock, and recording actual steps is opt-in', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  addRootScript(s,'fixed',callbackTrace)
  const raw = { dt: 1/60, events:[{ kind:'key', key:'KeyboardJumpKeyUp', update:60 }],
    asserts:[{ update:60, kind:'log', contains:'60\tJumpKeyUp' }] }
  const report = s.playRunCase(raw)
  assert.equal(report.passed,true)
  assert.equal(report.frame,60)
  assert.equal(normalizeCase(raw).events[0].t,1)
  assert.equal(s.playHistory().events[0].t,report.snapshot.time)
  s.playStart({recordUpdates:true})
  s.playStep(.016); s.playKey('KeyboardJumpKeyDown'); s.playStep(.023)
  const recorded = s.playHistory().case
  assert.deepEqual(recorded.updateDts,[.016,.023])
  assert.equal(recorded.events[0].update,1)
  assert.deepEqual(s.playRunCase(recorded).snapshot.logs.map(l=>l.text),['1\t16000','1\tJumpKeyDown','2\t23000'])
  const point = {probe:{x:800,y:450}}
  assert.equal(s.playGet(point).probe.update,2)
  s.playStep(0)
  assert.equal(s.playGet(point).probe.update,3)
  s.playStart(); s.playStep(.03); s.playKey('KeyboardJumpKeyDown')
  const legacy = s.playHistory().case
  assert.equal('updateDts' in legacy,false)
  assert.equal('update' in legacy.events[0],false)
  assert.equal('update' in s.playGet(point).probe,false)
})

test('a long fixed-step run can be saved on its accumulated clock and continued with live input', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  const update = 30 * 60 * 60
  const spec = normalizeCase({ dt:1/60, events:[
    { kind:'pointer', type:'down', update, x:800, y:450 },
    { kind:'pointer', type:'move', t:1800, x:810, y:450 },
  ], asserts:[
    { kind:'hit', x:810, y:450, equals:'预设按钮', update },
    { kind:'control', name:'图片', field:'imageIssue', equals:null, update },
  ] })
  const report = s.playRunCase(spec)
  assert.equal(report.passed,true)
  assert.equal(report.frame,update)
  assert.ok(Math.abs(report.snapshot.time-1800)>1e-9)
  s.playStep(0)
  s.playPointer('up',810,450)
  // A normalized fixed case has a nominal timestamp. The same assertion
  // saved with measured history must carry its recorded update's time.
  const checks = s.playSaveCase({ asserts:spec.asserts })
  assert.deepEqual(spec.asserts.map(a=>a.at),[1800,1800])
  assert.deepEqual(checks.asserts.map(a=>a.at),[report.snapshot.time,report.snapshot.time])
  const wrong = { ...spec.asserts[0], at:1800+2e-9 }
  assert.throws(() => s.playSaveCase({ asserts:[wrong] }),/at conflicts/)
  assert.throws(() => s.playSaveCase({ asserts:[{ ...wrong, update:update+1, at:(update+1)/60 }] }),/at conflicts/)
  assert.throws(() => s.playSaveCase({ updateDts:checks.updateDts, asserts:spec.asserts }),/at conflicts/)
  assert.throws(() => normalizeCase({ ...spec, asserts:checks.asserts }),/at conflicts/)
  const saved = JSON.parse(JSON.stringify(s.playSaveCase()))
  assert.equal(saved.updateDts.length,update+1)
  assert.deepEqual(saved.events.map(e=>[e.payload.type,e.update,e.t]),[
    ['down',update,report.snapshot.time],['move',update,report.snapshot.time],['up',update+1,report.snapshot.time],
  ])
  assert.deepEqual(s.playHistory().case,saved)
  const rerun = s.playRunCase(JSON.parse(JSON.stringify(checks)))
  assert.equal(rerun.passed,true)
  assert.equal(rerun.frame,update+1)
  assert.throws(() => s.playSaveCase({ asserts:spec.asserts }),/at conflicts/)
  assert.deepEqual(s.playSaveCase(),saved)
})

test('history keeps more than the snapshot tail and a recording endpoint cannot reach into a later session', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  s.playStart({recordUpdates:true})
  for (let n=0; n<110; n++) s.playPointer('move',n,400,{observe:false})
  s.playStep(.025)
  const { audio, frame, time, historyCount, history } = s.playGet({compact:true})
  assert.equal(history.length,100)
  assert.equal(historyCount,110)
  const endpoint = { sessionId:audio.sessionId, time, frame, historyCount }
  const before = s.playSaveCase()
  s.playPointer('down',109,400)
  s.playStep(0)
  s.playPointer('up',109,400)
  const prefix = s.playHistory(undefined,endpoint)
  assert.deepEqual(prefix.case,before)
  assert.deepEqual(prefix.events,before.events)
  prefix.events[0].payload.x = -1
  prefix.case.updateDts[0] = 1
  const full = s.playHistory()
  assert.deepEqual(full.case,s.playSaveCase())
  assert.equal(full.events[0].payload.x,0)
  assert.deepEqual(full.case.updateDts,[.025,0])
  assert.equal(full.events.length,112)
  for (const invalid of [{time:.026},{frame:3},{historyCount:113}]) {
    assert.throws(() => s.playHistory(undefined,{...endpoint,...invalid}),/Invalid playback history endpoint/)
  }
  s.playRunCase(before)
  assert.throws(() => s.playHistory(undefined,endpoint),/Invalid playback history endpoint/)
})

test('update traces reject invalid timestamps and missing samples before replacing a session', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  s.playStart(); s.playStep(.1)
  for (const updateDts of [null, false, '0.1', [-1], ['1'], [null], [NaN], [Infinity]]) {
    assert.throws(() => s.playRunCase({ updateDts }), /updateDts/)
  }
  for (const update of [-1,.25,'0',null,2,Infinity]) {
    assert.throws(() => s.playRunCase({ updateDts:[.01], events:[{kind:'pause', update}] }), /update/)
    assert.throws(() => s.playRunCase({ updateDts:[.01], asserts:[{kind:'tree', name:'a', update}] }), /update/)
  }
  assert.throws(() => s.playRunCase({ updateDts:[.02], events:[{ kind:'pause', t:0, update:1 }] }), /update/)
  assert.throws(() => s.playRunCase({ updateDts:[.02], asserts:[{ kind:'tree', name:'a', at:.03 }] }), /updateDts/)
  assert.throws(() => s.playRunCase({ updateDts:[.02], queue:[] }), /queue/)
  for(const data of [{type:'wheel',primaryAction:true},{type:'up',primaryAction:1},{type:'missing'}]) {
    assert.throws(() => s.playRunCase({ events:[{kind:'pointer',x:1,y:2,...data}] }), /pointer|primaryAction/)
  }
  for (const bad of [null, false, [], '  ', NaN, Infinity]) {
    assert.throws(() => s.playPointer('down',bad,2), /pointer\.x/)
    assert.throws(() => s.playRunCase({ events:[{kind:'pointer',payload:{type:'up',x:1,y:bad}}] }), /pointer\.y/)
    assert.throws(() => s.playRunCase({ asserts:[{kind:'hit',x:bad,y:2,equals:null}] }), /assert\.x/)
  }
  assert.deepEqual(s.playHistory().events,[])
  assert.equal(s.playStatus().frame,1)
})

test('exceptions during replay leave the live player, held input and restart settings unchanged', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  const probe = {x:800,y:450}
  s.playStart({playerCount:2,viewPlayerIndex:2,canvasId:'pc-16-9',recordUpdates:true})
  s.playStep(.012)
  s.playPointer('down',probe.x,probe.y)
  s.playPause()
  const before = s.playGet({probe})
  const saved = s.playSaveCase()
  for (const invalid of [
    { keyHintDevice:'unknown' },
    { events:[{kind:'resume'}, {kind:'serverSet',entityType:'Other',name:'X',value:1,update:2}] },
  ]) {
    assert.throws(() => s.playRunCase({canvasId:'mobile-16-9',playerCount:1,...invalid}),/device|EntityType/)
    assert.deepEqual(s.playGet({probe}),before)
    assert.deepEqual(s.playSaveCase(),saved)
  }
  const restarted = s.playStart()
  assert.deepEqual([restarted.canvasId,restarted.playerCount,restarted.viewPlayerIndex],['pc-16-9',2,2])
})

test('recording a time-only replay records effective batches without changing legacy input times', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  addRootScript(s,'mixed',callbackTrace)
  const raw = { dt:.02, events:[
    { t:.006,kind:'key',key:'KeyboardJumpKeyDown' },
    { t:.019,kind:'key',key:'KeyboardJumpKeyUp' },
  ] }
  s.playRunCase(raw)
  assert.deepEqual(s.playHistory().events.map(e=>[e.t,e.update]),[[.006,undefined],[.019,undefined]])
  s.playRunCase(raw,{recordUpdates:true})
  assert.deepEqual(s.playSaveCase().events.map(e=>[e.t,e.update]),[[.02,1],[.02,1]])
  const measured = s.playRunCase({...raw,updateDts:[.01,0,.02]})
  const saved = s.playHistory().case
  assert.deepEqual(saved.events.map(e=>[e.t,e.update]),[[.01,1],[.03,3]])
  assert.deepEqual(s.playRunCase(saved).snapshot.logs,measured.snapshot.logs)
})

test('replay restores the starting seat, language and canvas and fires second-boundary inputs on frame 30', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  addRootScript(studio, 'clock', `
    local n = 0
    function OnStart()
      script:EnableUpdate(true)
      game.PauseLevelTime(true)
      script:RegisterServerSignalHandler('Check', function() print(n, game.GetLanguageType().Name, game.IsLevelTimePaused()) end)
    end
    function OnLevelUpdate() n = n + 1 end`)
  studio.playStart({ playerCount: 2, viewPlayerIndex: 2, language: 'LanguageEng', canvasId: 'pc-16-9' })
  studio.playServerSet('PlayerSelf', 'First', 123)
  studio.playSetView(1)
  const spec = studio.playHistory().case
  assert.equal(spec.canvasId, 'pc-16-9')
  spec.events.push({ t: 1, kind: 'serverSend', name: 'Check' })
  spec.asserts.push({ kind: 'log', at: 1, contains: '30\tLanguageEng\tfalse' })
  const report = studio.playRunCase(spec)
  assert.equal(report.passed, true, JSON.stringify(report.results))
  assert.equal(report.frame, 30)
  assert.equal(studio.playGet().server.vars.Player2.First.value, 123)
})

test('a failed image check identifies the instance and distinguishes a missing field or control from null', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  const [pic] = studio.playStart({ controlNames: ['图片'] }).controls
  const run = check => studio.playRunCase({ events: [], asserts: [
    { kind: 'control', name: '图片', field: 'imageIssue', equals: null, ...check },
  ] }).results[0]
  assert.equal(run({}).ok, true)
  const wrong = run({ equals: 'empty-image' })
  assert.equal(wrong.ok, false)
  assert.equal(wrong.actual, null)
  assert.ok(wrong.message.includes(`图片#${pic.id}.imageIssue`))
  assert.match(failureText(wrong), /图片#\d+\.imageIssue.*empty-image.*null/)
  const typo = run({ id: pic.id, field: 'imageIssues' })
  assert.equal(typo.ok, false)
  assert.match(failureText(typo), /图片#\d+\.imageIssues.*(字段不存在|field not found)/i)
  const removed = run({ id: '99999' })
  assert.equal(removed.ok, false)
  assert.match(failureText(removed), /#99999\.imageIssue.*(控件不存在|control not found)/i)
})

test('hit replay probes the actual button without injecting a click and explains a mismatch', () => {
  const studio = createStudio()
  studio.playStart()
  const hit = { kind: 'hit', x: 800, y: 450, equals: '预设按钮' }
  const spec = studio.playSaveCase({ asserts: [hit] })
  assert.equal(spec.events.length, 0)
  assert.equal(studio.playRunCase(spec).passed, true)
  const report = studio.playRunCase({ ...spec, asserts: [{ ...hit, equals: null }] })
  assert.equal(report.passed, false)
  assert.match(report.results[0].message, /预设按钮.*target/)
  const mismatch = studio.playRunCase({ ...spec, asserts: [{ ...hit, id: '999' }] }).results[0]
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.actual, hit.equals, 'legacy id checks return the name')
  assert.match(mismatch.message, /id=11.*999/)
  const enabled = studio.playGet({ probe: { x: 800, y: 450 } }).probe.cursor.enabled
  const check = cursorEnabled => studio.playRunCase({ ...spec, asserts: [{ ...hit, cursorEnabled }] })
  assert.equal(check(enabled).passed,true)
  const gated = check(!enabled)
  assert.equal(gated.passed,false)
  assert.deepEqual(gated.results[0].actual,{ target:hit.equals, cursorEnabled:enabled })
  assert.match(gated.results[0].message,/cursorEnabled=/)
  assert.throws(()=>check('true'),/cursorEnabled/)
  studio.playStop()
})

test('hit replay checks live capture and hover independently of geometric hits, including the final release', t => {
  const s = createStudio()
  t.after(() => s.playStop())
  const start = { x: 800, y: 450 }, end = { x: 500, y: 590 }
  const first = s.playStart({ recordUpdates: true, probe: start }).probe
  const button = first.target.targetId
  s.playPointer('down', start.x, start.y)
  s.playStep(.016)
  const moved = s.playPointer('move', end.x, end.y, { probe: end }).probe
  assert.equal(moved.target.targetName, '光标检测区域')
  s.playStep(0)
  s.playPointer('up', end.x, end.y)
  const hit = { kind: 'hit', ...end, equals: '光标检测区域' }
  const held = { hover: { name: hit.equals }, capture: { name: '预设按钮', id: button, activeInHierarchy: true },
    dragging: true, press: start, downId: button, scroll: null }
  const release = { capture: null, dragging: false, downId: null, press: null }
  const raw = s.playSaveCase({ asserts: [
    { ...hit, update: 1, cursor: held },
    { ...hit, update: 2, cursor: release },
    // Probe a different spot without moving the real pointer.
    { ...hit, ...start, equals: '预设按钮', update: 2, cursor: { ...end, hover: { name: hit.equals } } },
  ] })
  const saved = JSON.parse(JSON.stringify(raw))
  assert.deepEqual(saved.asserts[0].cursor, held)
  const report = s.playRunCase(saved)
  assert.equal(report.passed, true, JSON.stringify(report.results))
  assert.deepEqual(report.results[1].actual, { target: hit.equals, cursor: release })
  const wrong = s.playRunCase({ ...saved, asserts: [{ ...hit, update: 1, cursor: { capture: null, dragging: false } }] })
  assert.equal(wrong.passed, false)
  assert.equal(wrong.frame, 1)
  assert.equal(wrong.results[0].actual.cursor.capture.id, button)
  assert.equal(wrong.results[0].actual.cursor.dragging, true)
  assert.match(wrong.results[0].message, /capture/)
  assert.deepEqual(s.playGet({ probe: end }).probe.cursor, moved.cursor)
  const full = { ...hit, update: 1, cursorEnabled: true, cursor: moved.cursor }
  assert.equal(s.playRunCase({ ...saved, asserts: [full] }).passed, true)
  for (const cursor of [null, {}, [], { drag: true }, { dragging: 1 }, { capture: {} }, { capture: { id: true } },
    { capture: { name: null } }, { press: { x: '800' } }, { press: { y: NaN } }, { enabled: false }]) {
    assert.throws(() => s.playRunCase({ ...saved, asserts: [{ ...full, cursor }] }), /hit\.cursor/)
  }
  assert.equal(s.playGet({ probe: start }).probe.cursor.capture, null)
})

test('server setVar reaches Lua handlers and SendSignal is recorded inbound', () => {
  const studio = createStudio()
  addRootScript(studio, 'main', `
function OnStart()
  script:RegisterCustomVariableChangedHandler(Enum.CustomVariableEntityType.PlayerSelf, "Gold", function(entityType, varName)
    print("gold", game.GetGlobalCustomVariableValue(entityType, varName))
  end)
  script:RegisterServerSignalHandler("Battle_OnReward", function(signalName, params)
    print("reward", params[1])
  end)
  local sig = game.ServerSignal("Battle_ReportKill")
  sig:AddInt(3)
  sig:SendSignal()
end
`)
  const started = studio.playStart()
  assert.ok(started.server.inbound.some((row) => row.name === 'Battle_ReportKill' && row.values[0] === 3))
  studio.playServerSet('PlayerSelf', 'Gold', 42)
  const afterSet = studio.playGet()
  assert.equal(afterSet.server.vars.PlayerSelf.Gold.value, 42)
  assert.ok(afterSet.serverVars.some((row) => row.entityType === 'PlayerSelf' && row.name === 'Gold' && row.value === 42))
  assert.deepEqual(studio.playServerGet().vars.map(row => row.name).sort(), [...started.serverVars.map(row => row.name), 'Gold'].sort())
  assert.match(afterSet.logs.map((row) => row.text).join('\n'), /gold\t42/)
  assert.equal(afterSet.logs.every((row) => row.source === 'client'), true)
  studio.playServerGet('Level', 'Missing')
  const afterMissing = studio.playGet()
  assert.match(afterMissing.serverLogs.map((row) => row.text).join('\n'), /returning nil \(simulator policy\)/)
  assert.doesNotMatch(afterMissing.logs.map((row) => row.text).join('\n'), /returning nil/)
  studio.playServerSend('Battle_OnReward', [7])
  const afterSend = studio.playGet()
  assert.match(afterSend.logs.map((row) => row.text).join('\n'), /reward\t7/)
  studio.playStop()
})

test('client signals emitted during OnUpdate use the current runtime frame time', () => {
  const studio = createStudio()
  addRootScript(studio, 'signal-clock', `
function OnStart() script:EnableUpdate(true) end
function OnUpdate()
  game.ServerSignal("FrameSignal"):SendSignal()
  script:EnableUpdate(false)
end
`)
  studio.playStart()
  const after = studio.playStep(0.25)
  const signal = after.server.inbound.find((entry) => entry.name === 'FrameSignal')
  assert.equal(signal.time, 0.25)
  studio.playStop()
})

test('saved server logic reacts to a client signal with PlayerSelf/Level writes and a PlayerSelf response', () => {
  const studio = createStudio()
  const configured = studio.patch({
    op: 'setServerLogic',
    logic: {
      rules: [{
        id: 'earn-gold',
        entityType: 'PlayerSelf',
        signalName: 'EarnGold',
        actions: [
          { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Gold', value: { fromSignalParam: 0 } },
          { kind: 'setCustomVariable', entityType: 'Level', name: 'LastReward', value: 'gold' },
          {
            kind: 'sendClientScriptSignal', target: 'PlayerSelf', signalName: 'GoldChanged',
            params: [{ fromSignalParam: 0 }, 'ok'],
          },
        ],
      }],
    },
  })
  assert.equal(configured.serverLogic.rules[0].actions[2].target, 'PlayerSelf')
  addRootScript(studio, 'server-logic.lua', `
function OnStart()
  script:RegisterCustomVariableChangedHandler(Enum.CustomVariableEntityType.PlayerSelf, "Gold", function(entityType, name)
    print("gold", game.GetGlobalCustomVariableValue(entityType, name))
  end)
  script:RegisterServerSignalHandler("GoldChanged", function(name, params)
    print("ack", name, params[1], params[2])
  end)
  local signal = game.ServerSignal("EarnGold")
  signal:AddInt(7)
  signal:SendSignal()
end
`)

  const snap = studio.playStart()
  assert.equal(snap.server.vars.PlayerSelf.Gold.value, 7)
  assert.equal(snap.server.vars.Level.LastReward.value, 'gold')
  assert.equal(snap.server.outbound[0].target, 'PlayerSelf')
  assert.match(snap.logs.map((row) => row.text).join('\n'), /gold\t7/)
  assert.match(snap.logs.map((row) => row.text).join('\n'), /ack\tGoldChanged\t7\tok/)

  const archive = JSON.parse(Buffer.from(studio.exportData('save').data, 'base64').toString('utf8'))
  assert.equal(archive.version, 4)
  const restored = createStudio(archive)
  assert.deepEqual(restored.get().serverLogic, configured.serverLogic)
  studio.playStop()
})

test('saved entity creation rules initialize all players before client OnStart and rerun only on a fresh play', () => {
  const studio = createStudio()
  const logic = { rules: [
    { id: 'level', event: 'entityCreated', entityType: 'Level', actions: [
      { kind: 'setCustomVariable', entityType: 'Level', name: 'Phase', value: 'ready' },
    ] },
    { id: 'players', event: 'entityCreated', entityType: 'PlayerSelf', actions: [
      { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Gold', value: 10 },
    ] },
    { id: 'player2', event: 'entityCreated', entityType: 'Player2', actions: [
      { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Gold', value: 20 },
    ] },
  ] }
  studio.patch({ op: 'setServerLogic', logic })
  addRootScript(studio, 'initialized.lua', `
function OnStart()
  print("initial", game.GetGlobalCustomVariableValue(Enum.CustomVariableEntityType.Level, "Phase"),
    game.GetGlobalCustomVariableValue(Enum.CustomVariableEntityType.PlayerSelf, "Gold"))
end
`)
  const archive = JSON.parse(Buffer.from(studio.exportData('save').data, 'base64').toString('utf8'))
  const restored = createStudio(archive)
  assert.deepEqual(restored.get().serverLogic, studio.get().serverLogic)
  try {
    const started = restored.playStart({ playerCount: 2, viewPlayerIndex: 2 })
    assert.equal(started.server.vars.Level.Phase.value, 'ready')
    assert.equal(started.server.vars.Player1.Gold.value, 10)
    assert.equal(started.server.vars.Player2.Gold.value, 20)
    assert.match(started.logs.map(row => row.text).join('\n'), /initial\tready\t20/)
    assert.deepEqual(started.server.inbound, [])
    assert.doesNotMatch(started.serverLogs.map(row => row.text).join('\n'), /missing/)
    const asOne = restored.playSetView(1)
    assert.match(asOne.logs.map(row => row.text).join('\n'), /initial\tready\t10/)
    restored.playServerSet('PlayerSelf', 'Gold', 99)
    restored.playStep(0.1)
    restored.playPause()
    restored.playResume()
    restored.playSetView(2)
    restored.playSetView(1)
    assert.equal(restored.playGet().server.vars.Player1.Gold.value, 99)
    const switched = restored.playSetCanvas('mobile-16-9')
    assert.equal(switched.server.vars.Player1.Gold.value, 10)
    assert.equal(switched.server.vars.Player2.Gold.value, 20)
    assert.match(switched.logs.map(row => row.text).join('\n'), /initial\tready\t10/)
    restored.playStop()
    const restarted = restored.playStart({ playerCount: 1 })
    assert.equal(restarted.server.vars.Player1.Gold.value, 10)
    assert.equal(restarted.server.vars.Player2, undefined)
    assert.match(restarted.logs.map(row => row.text).join('\n'), /initial\tready\t10/)
  } finally { restored.playStop() }
})

test('logic enable settings survive archive round trips and are applied on the next play, not to an existing session', () => {
  const studio = createStudio()
  const rules = [
    { id: 'init', enabled: false, event: 'entityCreated', entityType: 'PlayerSelf', actions: [
      { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Gold', value: 10 },
    ] },
    { id: 'earn', entityType: 'PlayerSelf', signalName: 'Earn', actions: [
      { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Gold', value: 99 },
    ] },
  ]
  studio.patch({ op: 'setServerLogic', logic: { enabled: false, rules } })
  addRootScript(studio, 'earn.lua', `
function OnStart()
  game.ServerSignal("Earn"):SendSignal()
end
`)
  const restored = createStudio(studio.archiveData())
  assert.deepEqual(restored.get().serverLogic, { version: 1, enabled: false, rules })
  try {
    const disabled = restored.playStart()
    assert.deepEqual(disabled.server.vars.Player1, {})
    assert.equal(disabled.server.inbound[0].name, 'Earn')
    restored.patch({ op: 'setServerLogic', logic: { enabled: true, rules } })
    assert.equal(restored.playGet().server.logic.enabled, false)
    const enabled = restored.playStart()
    assert.equal(enabled.server.vars.Player1.Gold.value, 99)
    assert.equal(enabled.serverLogs.some(row => row.text.includes('logic init:')), false)
    const allDisabled = rules.map(rule => ({ ...rule, enabled: false }))
    restored.patch({ op: 'setServerLogic', logic: { rules: allDisabled } })
    assert.deepEqual(restored.playStart().server.vars.Player1, {})
    restored.patch({ op: 'setServerLogic', logic: { rules: [{ ...rules[0], enabled: true }, { ...rules[1], enabled: false }] } })
    assert.equal(restored.playStart().server.vars.Player1.Gold.value, 10)
  } finally { restored.playStop() }
})

test('VAR73: SendSignal returns before the player write, including repeated values', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  const entityType = 'PlayerSelf'
  studio.patch({ op: 'setServerLogic', logic: {
    variables: { defs: [{ entityType, name: 'Same', type: 'Int' }] },
    rules: [{ entityType, signalName: 'Set', actions: [
      { kind: 'setCustomVariable', entityType, name: 'Same', value: { fromSignalParam: 0 } },
    ] }],
  } })
  addRootScript(studio, 'var73.lua', `
    local et = Enum.CustomVariableEntityType.PlayerSelf
    local values, i = {73,73,74}, 0
    local function read() return game.GetGlobalCustomVariableValue(et,'Same') end
    function OnStart()
      script:RegisterCustomVariableChangedHandler(et,'Same',function() print('callback',read()) end)
      script:EnableUpdate(true)
    end
    function OnUpdate()
      i=i+1
      local sig=game.ServerSignal('Set')
      sig:AddInt(values[i]);sig:SendSignal();print('returned',read())
    end`)
  studio.playStart()
  for (let i = 0; i < 3; i++) studio.playStep(1/30)
  assert.deepEqual(studio.playGet().logs.map(row => row.text), [
    'returned\t0','callback\t73','returned\t73','callback\t73','returned\t73','callback\t74',
  ])
})

test('SIGNAL73: Lua Int, Vector3 and IntList survive typed server loopback with device conversions', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  const params = ['Int','Vector3','IntList'].map((type,i) => ({name:`p${i}`,type}))
  studio.patch({ op:'setServerLogic', logic:{
    signalSchemas:[{ name:'S73', params }],
    rules:[{ entityType:'PlayerSelf', signalName:'S73', actions:[{
      kind:'sendClientScriptSignal', target:'PlayerSelf', signalName:'S73',
      params:params.map((_,fromSignalParam) => ({fromSignalParam})),
    }] }],
  } })
  addRootScript(studio, 'loop.lua', `
    function OnStart()
      local inside = true
      script:RegisterServerSignalHandler('S73',function(name,p)
        assert(not inside and math.type(p[1])=='integer' and math.type(p[3][1])=='integer')
        print(name,p[1],tostring(p[2].x),tostring(p[2].y),tostring(p[2].z),table.concat(p[3],','))
      end)
      local function send(i,v,l)
        local s=game.ServerSignal('S73')
        s:AddInt(i);s:AddVector3(v);s:AddIntList(l);s:SendSignal()
      end
      send(1.5,{},{1.5,-1.5})
      send(73,{x=2,y=3,z=4},{73,-73})
      send(2.0,{x=5,y=6},{2.0,-2.0})
      send(-1.5,{x=1.25,y=-2.5,z=3.75},{1.5,73,-1.5})
      inside=false
    end`)
  studio.playStart()
  studio.playStep(0.1)
  assert.deepEqual(studio.playGet().logs.map(row=>row.text), [
    'S73\t0\t0.0\t0.0\t0.0\t0,0', 'S73\t73\t2.0\t3.0\t4.0\t73,-73',
    'S73\t2\t5.0\t6.0\t0.0\t2,-2', 'S73\t0\t1.25\t-2.5\t3.75\t0,73,0',
  ])
})

test('CRED73D: entity creation writes the player credential before the marker, repeated reads use fresh keys', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  const entityType = 'PlayerSelf'
  studio.patch({ op: 'setServerLogic', logic: {
    variables: { defs: ['Cred', 'Empty', 'Marker'].map(name => ({ entityType, name, type: name === 'Marker' ? 'Int' : 'PlayerCredential' })) },
    rules: [{ event: 'entityCreated', entityType, actions: [
      { kind: 'setCustomVariable', entityType, name: 'Cred', value: { fromPlayer: { entityType, field: 'credential' } } },
      { kind: 'setCustomVariable', entityType, name: 'Marker', value: 73 },
    ] }],
  } })
  addRootScript(studio, 'cred.lua', `
    function OnStart()
      local function read(k) return game.GetGlobalCustomVariableValue(Enum.CustomVariableEntityType.PlayerSelf,k) end
      local a,b,empty = read('Cred'),read('Cred'),read('Empty')
      print(read('Marker'),type(a),a==b,rawequal(a,b),({[a]=1})[b],a==empty,rawequal(a,empty))
    end`)
  studio.playStart()
  const play = studio.playGet()
  assert.ok(play.server.vars.PlayerSelf.Cred.value)
  assert.ok(play.logs.some(row => row.text === '73\tuserdata\tfalse\tfalse\tnil\tfalse\tfalse'))
})

test('server player queries and callback credential lists cross into Lua as opaque values', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  studio.patch({ op: 'setServerLogic', logic: {
    mirrorCenter: { players: [{ credential: 'A', seat: 1 }], mirrors: [{ credential: 'A', key: 1, rows: {} }] },
    rules: [
      { signalName: 'Ask', entityType: 'PlayerSelf', actions: [
        { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Owner', value: { fromPlayer: { entityType: 'PlayerSelf', field: 'credential' } } },
        { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Copy', value: { fromVariable: { entityType: 'PlayerSelf', name: 'Owner' } } },
        { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Ratio', value: { fromSignalParam: 0 } },
        { kind: 'requestMirrors', mode: 'players', credentials: ['A'], eventName: 'me' }] },
      { event: 'mirrorReceived', eventName: 'me', entityType: 'PlayerSelf', actions: [{ kind: 'sendClientScriptSignal', signalName: 'Reply', target: 'PlayerSelf',
        params: [{ fromPlayer: { entityType: 'PlayerSelf', field: 'credential' } }, { fromResult: 'credentials' },
          { fromVariable: { entityType: 'PlayerSelf', name: 'Ratio' } }] }] },
    ],
  } })
  addRootScript(studio, 'credential.lua', `
function OnStart()
  script:RegisterServerSignalHandler('Reply', function(_, p)
    local copy = game.GetGlobalCustomVariableValue(Enum.CustomVariableEntityType.PlayerSelf, 'Copy')
    print('reply', type(p[1]), typeof(p[1]), typeof(p[2][1]), typeof(copy), math.type(p[3]))
  end)
  local ask = game.ServerSignal('Ask')
  ask:AddFloat(1.0)
  ask:SendSignal()
end`)
  studio.playStart()
  assert.match(studio.playGet().logs.map(row => row.text).join('\n'), /reply\tuserdata\tPlayerCredential\tPlayerCredential\tPlayerCredential\tfloat/)
})

test('16 clients isolate PlayerSelf, receive targeted and broadcast signals, and replay the selected seat', t => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  studio.patch({
    op: 'setServerLogic',
    logic: {
      rules: [{
        id: 'earn',
        entityType: 'PlayerSelf',
        signalName: 'Earn',
        actions: [
          { kind: 'setCustomVariable', entityType: 'PlayerSelf', name: 'Gold', value: { fromSignalParam: 0 } },
          { kind: 'sendClientScriptSignal', target: 'PlayerSelf', signalName: 'Ack', params: [{ fromSignalParam: 0 }] },
        ],
      }],
    },
  })
  addRootScript(studio, 'seat.lua', `
function OnStart()
  script:RegisterCustomVariableChangedHandler(Enum.CustomVariableEntityType.PlayerSelf, "Gold", function(entityType, name)
    print("gold", game.GetGlobalCustomVariableValue(entityType, name))
  end)
  script:RegisterServerSignalHandler("Ack", function(name, params)
    print("ack", params[1])
  end)
end
`)

  const started = studio.playStart({ playerCount: 16 })
  assert.equal(started.playerCount, 16)
  assert.equal(started.viewPlayerIndex, 1)
  assert.equal(started.players.length, 16)

  studio.playServerSet('PlayerSelf', 'Gold', 1)
  studio.playSetView(2)
  studio.playServerSet('PlayerSelf', 'Gold', 2)
  const asTwo = studio.playGet()
  assert.equal(asTwo.viewPlayerIndex, 2)
  assert.equal(asTwo.server.vars.PlayerSelf.Gold.value, 2)
  assert.equal(asTwo.server.vars.Player1.Gold.value, 1)
  assert.equal(asTwo.server.vars.Player2.Gold.value, 2)
  assert.match(asTwo.logs.map((row) => row.text).join('\n'), /gold\t2/)
  assert.doesNotMatch(asTwo.logs.map((row) => row.text).join('\n'), /gold\t1/)

  studio.playSetView(1)
  const asOne = studio.playGet()
  assert.equal(asOne.viewPlayerIndex, 1)
  assert.equal(asOne.server.vars.PlayerSelf.Gold.value, 1)
  assert.match(asOne.logs.map((row) => row.text).join('\n'), /gold\t1/)

  studio.playServerSend('Ack', ['private'], 'Player16')
  studio.playServerSend('Ack', ['all'], 'AllPlayers')
  for (let i = 1; i <= 16; i++) {
    const logs = studio.playSetView(i).logs.map(row => row.text)
    assert.equal(logs.includes('ack\tprivate'), i === 16)
    assert.equal(logs.filter(text => text === 'ack\tall').length, 1)
  }
  studio.playServerSet('PlayerSelf', 'Gold', 160)
  studio.playServerSet('AvatarSelf', 'Hp', 42)
  const recording = studio.playSaveCase({ asserts: [
    { kind: 'var', entityType: 'Player16', name: 'Gold', equals: 160 },
    { kind: 'var', entityType: 'Avatar16', name: 'Hp', equals: 42 },
    { kind: 'var', entityType: 'Player1', name: 'Gold', equals: 1 },
    { kind: 'log', contains: 'gold\t160' },
  ] })
  studio.playStop()
  const replay = createStudio(studio.archiveData())
  t.after(() => replay.playStop())
  const report = replay.playRunCase(recording)
  assert.equal(report.passed, true, JSON.stringify(report.results))
  assert.throws(() => replay.playRunCase({ playerCount: 16, events: [{ kind: 'view', playerIndex: 17 }] }), /playerIndex/)
  const queued = replay.playRunCase({ playerCount: 16, steps: [
    { do: 'view', playerIndex: 16 },
    { do: 'serverSet', entityType: 'PlayerSelf', name: 'Gold', value: 16 },
    { assert: { kind: 'var', entityType: 'Player16', name: 'Gold', equals: 16 } },
  ] })
  assert.equal(queued.passed, true, JSON.stringify(queued.results))
})

test('pointer history saves a reusable case, replays JSON/Lua assertions and keeps failure snapshots', () => {
  const studio = createStudio()
  addRootScript(studio, 'main', `
function OnStart()
  script.object.showCursor = true
  local button = script.object:FindChild("预设按钮")
  button:AddCursorEventListener(Enum.CursorEventType.CursorClick, function()
    print("replay-hit")
  end)
end
`)
  studio.playStart()
  studio.playPointer('click', 800, 450)
  const history = studio.playHistory()
  assert.ok(history.events.some(row => row.kind === 'pointer' && row.payload.type === 'click'))
  const spec = studio.playSaveCase({
    name: 'replay-click',
    asserts: [
      { kind: 'log', contains: 'replay-hit' },
      { kind: 'tree', name: '预设按钮', exists: true },
      {
        kind: 'lua',
        source: `
if not query.logContains("replay-hit") then error("missing replay-hit") end
local button = query.control("预设按钮")
if button == nil then error("missing button") end
`,
      },
    ],
  })
  assert.equal(spec.format, 'qxqy-autotest')
  assert.equal(spec.version, 1)
  assert.ok(spec.events.length >= 1)
  const report = studio.playRunCase(spec)
  assert.equal(report.passed, true)
  assert.equal(report.results.length, 3)
  assert.ok(report.results.every((row) => row.ok))

  const failed = studio.playRunCase({
    ...spec,
    asserts: [{ kind: 'log', contains: 'this-log-does-not-exist' }],
  })
  assert.equal(failed.passed, false)
  assert.equal(failed.failedAt, 0)
  assert.ok(Array.isArray(failed.snapshot.logs))
  studio.playStop()
})

test('queue shorthand and unknown assert kinds are rejected instead of silently passing', () => {
  const spec = normalizeCase([
    { do: 'start' },
    { do: 'pointer', type: 'click', x: 800, y: 450 },
    { do: 'step', dt: 0.1 },
    { kind: 'log', contains: 'ok' },
  ])
  assert.equal(spec.events[0].kind, 'pointer')
  assert.ok(spec.asserts[0].at > 0)
  assert.throws(() => normalizeCase({ events: [], asserts: [{ kind: 'unknown' }] }), /unsupported assert kind/)
  const judged = evaluateAssert({ kind: 'log', contains: 'hit' }, { logs: [{ level: 'info', text: 'hit', time: 0 }] })
  assert.equal(judged.ok, true)
})

test('64-bit signal values survive rule forwarding, JSON snapshots and recorded replay', (t) => {
  const studio = createStudio()
  t.after(() => studio.playStop())
  const max = { $int64: '9223372036854775807' }
  const min = { $int64: '-9223372036854775808' }
  studio.patch({ op: 'setServerLogic', logic: { rules: [{
    signalName: 'WideInput',
    actions: [
      { kind: 'setCustomVariable', entityType: 'Level', name: 'Score', value: { fromSignalParam: 0 } },
      { kind: 'sendClientScriptSignal', target: 'AllPlayers', signalName: 'WideReply', params: [{ fromSignalParam: 0 }, { fromSignalParam: 1 }] },
    ],
  }] } })
  addRootScript(studio, 'wide', `
function OnStart()
  script:RegisterServerSignalHandler('WideStart', function(_, params)
    assert(params[1] == math.maxinteger and params[2] == '9223372036854775807')
    local signal = game.ServerSignal('WideInput')
    signal:AddInt(params[1])
    signal:AddIntList({math.mininteger, params[1], 7})
    signal:SendSignal()
  end)
  script:RegisterServerSignalHandler('WideReply', function(_, params)
    local score = game.GetGlobalCustomVariableValue(Enum.CustomVariableEntityType.Level, 'Score')
    assert(score == 7)
    assert(params[1] == math.maxinteger)
    assert(params[2][1] == math.mininteger and params[2][2] == math.maxinteger and params[2][3] == 7)
    print('wide round trip', params[1])
  end)
end
`)
  studio.playStart()
  studio.playServerSet('Level', 'Score', 7)
  assert.throws(() => studio.playServerSend('InvalidWide', [{ $int64: '9223372036854775808' }]), /outside the signed 64-bit range/)
  const started = studio.playServerSend('WideStart', [max, '9223372036854775807'])
  assert.deepEqual(started.server.inbound[0].params, [
    { type: 'Int', value: max }, { type: 'IntList', value: [min, max, 7] },
  ])
  assert.equal(studio.playServerGet('Level', 'Score').value, 7)
  assert.ok(started.serverLogs.some(row => row.text.includes('out of range 9223372036854775807')))

  const saved = studio.playSaveCase({ asserts: [
    { kind: 'log', contains: 'wide round trip\t9223372036854775807' },
    { kind: 'signal', direction: 'outbound', name: 'WideReply', values: [max, [min, max, 7]] },
    { kind: 'lua', source: 'assert(query.signals("inbound")[1].values[1] == math.maxinteger)' },
  ] })
  assert.deepEqual(saved.events.map(event => event.kind), ['serverSet', 'serverSend'])
  const result = studio.playRunCase(JSON.parse(JSON.stringify(saved)))
  assert.equal(result.passed, true, JSON.stringify(result.results))
})
