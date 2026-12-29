import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { SimulatorController } from '../host/controller.js'

test('physical primary action and cursor edge share position, clock and history without a prior Move', async t => {
  const c = new SimulatorController('', { clockMode:'manual' })
  t.after(() => c.dispose())
  c.studio.patch({ op:'addScript', path:'primary.lua', controlId:'n1', controlAsset:'server-control-template', source:`
    local tick=0
    function OnStart()
      script.object.showCursor=true
      script:EnableUpdate(true)
      local button=script.object:FindChild('预设按钮')
      for _,side in ipairs({'Down','Up'}) do
        script.object:AddKeyEventListener(Enum.KeyEventType['KeyboardNormalAttackKey'..side],function()
          print(tick,'M'..side,game.GetCursorUIPos())
        end)
      end
      for _,kind in ipairs({'Enter','Down','Exit','BeginDrag','Up','Click'}) do
        button:AddCursorEventListener(Enum.CursorEventType['Cursor'..kind],function(e)
          local x,y=e:GetUIPos(); local dx,dy=e:GetUIPosDelta()
          print(tick,kind,x,y,dx,dy)
        end)
      end
    end
    function OnUpdate() tick=tick+1 end` })
  await c.play('start',{ recordUpdates:true, canvasId:'pc-16-9' })
  await c.play('pointer',{ type:'move',x:20,y:20 })
  await c.play('pointer',{ type:'down', x:800, y:450, primaryAction:true })
  await c.play('step',{ dt:.021 })
  // Non-finite browser samples become null in JSON. Do not flip a null Y
  // into a real top edge, consume the press or record an invalid release.
  for (const bad of [{x:null},{y:null,origin:'top-left'}]) {
    await assert.rejects(c.play('pointer',{ type:'up',x:800,y:450,primaryAction:true,...bad }),/pointer\.[xy]/)
  }
  await c.play('pointer',{ type:'up', x:1040, y:490, primaryAction:true })
  const expected = ['0\tMDown\t800\t450','0\tDown\t800\t450\t0\t0','0\tEnter\t800\t450\t0\t0',
    '1\tMUp\t1040\t490','1\tUp\t1040\t490\t240\t40','1\tExit\t1040\t490\t240\t40']
  assert.deepEqual((await c.play('get')).logs.map(r=>r.text),expected)
  const saved=await c.play('saveCase')
  assert.deepEqual(saved.updateDts,[.021])
  assert.deepEqual(saved.events.map(r=>[r.update,r.kind,r.payload.primaryAction]),
    [[0,'pointer',undefined],[0,'pointer',true],[1,'pointer',true]])
  assert.deepEqual((await c.play('runCase',{case:saved})).snapshot.logs.map(r=>r.text),expected)
  const plain = {dt:.02, events:[{kind:'pointer',type:'click',x:800,y:450,t:.02}]}
  const result=await c.play('runCase',{ case:plain,recordUpdates:true })
  assert.deepEqual(result.snapshot.logs.map(r=>r.text.split('\t')[1]),['Down','Enter','Up','Click'])
  assert.deepEqual((await c.play('history')).case.updateDts,[.02])
})

test('recorded cursor centers stay with their player through locked actions and replay', async t => {
  const c = new SimulatorController('',{ clockMode:'manual' })
  t.after(() => c.dispose())
  c.studio.patch({ op:'addScript', path:'warp.lua', controlId:'n1', controlAsset:'server-control-template', source:`
    function OnStart()
      local function lock(o)
        if typeof(o)=='ClientUIContainerControl' then o.showCursor=false end
        for _,c in ipairs(o:GetChildren()) do lock(c) end
      end
      lock(script.object)
      for _,side in ipairs({'Down','Up'}) do
        script.object:AddKeyEventListener(Enum.KeyEventType['KeyboardNormalAttackKey'..side],function()
          local x,y=game.GetCursorUIPos()
          print(string.format('%s %.3f %.3f',side,x,y))
        end)
      end
    end` })
  await c.play('start',{ canvasId:'pc-16-9',playerCount:2,recordUpdates:true })
  await c.play('pointer',{type:'recenter',origin:'top-left',x:800,y:450.625})
  await c.play('view',{playerIndex:2})
  const click=()=>c.play('pointer',{type:'click',x:21,y:33,primaryAction:true})
  await click()
  assert.deepEqual((await c.play('get')).logs.map(l=>l.text),['Down 800.000 450.000','Up 800.000 450.000'])
  await c.play('step',{dt:0})
  await c.play('view',{playerIndex:1})
  await click()
  const want=['Down 800.000 449.375','Up 800.000 449.375']
  assert.deepEqual((await c.play('get')).logs.map(l=>l.text),want)
  const saved=await c.play('saveCase')
  assert.deepEqual(saved.updateDts,[0])
  assert.deepEqual(saved.events[0].payload,{type:'recenter',x:800,y:449.375})
  assert.deepEqual((await c.play('runCase',{case:saved})).snapshot.logs.map(l=>l.text),want)
})

test('manual Worker stays on the requested frame during asynchronous screenshot preparation (#5)', { timeout: 10000 }, async t => {
  let release, prepared
  const gate = new Promise(resolve => { release = resolve })
  const started = new Promise(resolve => { prepared = resolve })
  const controller = new SimulatorController('', {
    clockMode: 'manual',
    imageAssets: { async prepare() { prepared(); await gate; return { images: new Map(), warnings: [] } } },
  })
  t.after(async () => { release(); await controller.dispose() })
  await controller.play('start')
  await controller.play('step', { dt: 2 })
  const screenshot = controller.playScreenshot()
  try {
    await started
    await delay(250)
    const during = await controller.play('get', { light: true })
    assert.equal(during.time, 2)
    assert.equal(during.frame, 1)
  } finally { release() }
  const image = await screenshot
  assert.equal(image.time, 2)
  assert.equal(image.frame, 1)
  assert.equal(image.clockMode, 'manual')
  assert.equal(image.fps, 30)
  assert.equal((await controller.play('get')).time, 2)
})

test('30/60 FPS changes update cadence without changing Lua or Tween duration', { timeout: 15000 }, async t => {
  const controller = new SimulatorController('', { clockMode: 'manual' })
  t.after(() => controller.dispose())
  controller.studio.patch({ op: 'addScript', path: 'frame-rate.lua', controlId: 'n1', controlAsset: 'server-control-template', source: `
local elapsed, updates = 0, 0
function OnStart()
  script:EnableUpdate(true)
  script.object.anchoredPositionX = 0
  game.Tween(script.object, { anchoredPositionX = 120 }, 1):SetEase(Enum.EaseType.Linear):Play()
end
function OnUpdate(dt)
  elapsed = elapsed + dt
  updates = updates + 1
  script.object:GetChild("文本框").text = string.format("%d:%.6f:%.3f", updates, elapsed, script.object.anchoredPositionX)
end` })
  for (const fps of [30, 60]) {
    const start = await controller.play('start', { fps })
    assert.equal(start.fps, fps)
    assert.ok(!start.mountError, start.mountError)
    for (let i = 0; i < fps / 2; i++) await controller.play('step', { light: true })
    const half = await controller.play('get', { inspect: true })
    assert.ok(Math.abs(half.time - 0.5) < 1e-10)
    assert.equal(half.frame, fps / 2)
    assert.equal(half.tree[0].children.find(node => node.kind === 'textbox').text, `${fps / 2}:0.500000:60.000`)
    const spec = await controller.play('saveCase')
    assert.equal(spec.dt, 1 / fps)
    assert.equal((await controller.play('history')).case.dt, 1 / fps)
    await controller.play('pause')
    const switched = await controller.play('fps', { fps: fps === 30 ? 60 : 30 })
    assert.equal(switched.paused, true)
    assert.equal(switched.frame, half.frame)
    assert.equal(switched.time, half.time)
    for (let i = 0; i < switched.fps / 2; i++) await controller.play('step', { light: true })
    const end = await controller.play('get', { inspect: true })
    assert.equal(end.tree[0].children.find(node => node.kind === 'textbox').text, '45:1.000000:120.000')
    assert.equal(end.paused, true)
    await controller.play('resume')
    await delay(60)
    assert.equal((await controller.play('get')).time, end.time, 'manual remains manual after a rate change')
    const explicit = await controller.play('step', { dt: 0.125 })
    assert.ok(Math.abs(explicit.time - 1.125) < 1e-10, 'explicit dt is not quantized to the target rate')
    for (const action of ['start', 'device', 'fps']) {
      await assert.rejects(controller.play(action, { fps: 120, canvasId: 'pc-16-9' }), /fps must be 30 or 60/)
    }
    const unchanged = await controller.play('get')
    assert.equal(unchanged.time, explicit.time)
    assert.equal(unchanged.frame, explicit.frame)
    assert.equal(unchanged.fps, switched.fps)
    const device = await controller.play('device', { canvasId: 'mobile-16-9' })
    assert.equal(device.fps, switched.fps)
    assert.equal(device.clockMode, 'manual')
  }
  assert.equal((await controller.play('start')).fps, 30, 'API starts retain the compatible default')
})

test('realtime Worker runs 60 then 30 updates per simulated second and freezes while paused', { timeout: 10000 }, async t => {
  const controller = new SimulatorController()
  t.after(() => controller.dispose())
  let previous = await controller.play('start', { fps: 60 })
  for (const fps of [60, 30]) {
    if (fps === 30) previous = await controller.play('fps', { fps, light: true })
    await controller.play('resume')
    await delay(400)
    const next = await controller.play('pause', { light: true })
    assert.equal(next.fps, fps)
    assert.ok(next.frame > previous.frame)
    assert.ok(next.time - previous.time > 0.1 && next.time - previous.time < 1,
      `wall-clock advancement: ${next.time - previous.time}`)
    assert.ok(Math.abs((next.time - previous.time) * fps - (next.frame - previous.frame)) < 1e-8)
    await delay(100)
    assert.equal((await controller.play('get', { light: true })).time, next.time)
    previous = next
  }
})
