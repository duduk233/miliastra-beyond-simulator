import test from 'node:test'
import assert from 'node:assert/strict'
import { createRuntime } from '../../client/lua-runtime/src/index.js'
import { injectPlayKey, injectPlayPointer, inspectPoint, stepPlay } from '../play/session.js'

const types = { Down:'D', Up:'U', Enter:'I', Exit:'O', BeginDrag:'B', Drag:'G', Click:'C', EndDrag:'E' }
function fixture(t, kind = 'cursor') {
  const runtime = createRuntime()
  t.after(() => runtime.destroy())
  const session = { runtime, compiled: { canvasId:'pc-16-9' } }
  const root = runtime.addRoot({ name:'root', active:true, showCursor:true, sizeDeltaX:1600, sizeDeltaY:900,
    children: [{ name:'top', active:true }, { name:'B', kind:'cursor', active:true, sizeDeltaX:400, sizeDeltaY:180 }] })
  const top = root.GetChild('top'), b = root.GetChild('B')
  for (const id of [1,2]) runtime.registerTemplate(id, { kind, active:true, sizeDeltaX:180, sizeDeltaY:150 })
  const rows = []
  function watch(c, name) {
    c.name = name
    for (const [type, code] of Object.entries(types)) c.AddCursorEventListener('Cursor' + type, data => {
      rows.push([name + code, data.dragging, ...data.GetUIPos(), ...data.GetPressUIPos(), ...data.GetUIPosDelta()])
    })
    return c
  }
  const make = (name, id = 1) => watch(runtime.instantiate(id, top), name)
  const a = make('A')
  watch(b, 'B')
  const pointer = (type,x=800,y=450) => injectPlayPointer(session,type,x,y)
  const take = () => rows.splice(0).map(row => row[0]).join(' ')
  const step = () => stepPlay(session,1/60)
  const key = fn => {
    const name = 'KeyboardJumpKeyDown'
    root.AddKeyEventListener(name,fn)
    injectPlayKey(session,name)
    root.RemoveKeyEventListener(name,fn)
  }
  return { root, top, runtime, a, b, make, rows, pointer, take, step, key, session }
}

test('PC ray hits reproduce exact borders and their neighbors without rounding Lua sample positions', t => {
  const { session, a, b, pointer:p, rows, take } = fixture(t)
  b.SetVisible(false)
  const hits = (x,y) => inspectPoint(session,x,y).target?.targetName === 'A'
  const edge = (x,y,dx,dy,exact) => {
    for (const k of [-1,0,1]) {
      const px = x + k*dx*.625, py = y + k*dy*.625
      const accepted = k<0 || (k===0 && exact)
      assert.equal(hits(px,py),accepted,`${px},${py}`)
      p('click',px,py)
      const click = rows.find(row => row[0]==='AC')
      assert.deepEqual(click?.slice(2,6),accepted ? [px,py,px,py] : undefined)
      take()
    }
  }
  a.SetSizeDelta(450,228); a.SetAnchoredPosition(-220,138)
  edge(355,559.375,-1,0,true); edge(805,559.375,1,0,false)
  a.SetSizeDelta(250,150)
  for (const [x,y] of [[700,500],[400,450]]) {
    a.SetAnchoredPosition(x-800,y-450)
    edge(x-125,y,-1,0,true); edge(x+125,y,1,0,true)
    edge(x,y+75,0,1,true); edge(x,y-75,0,-1,false)
  }
})

for (const kind of ['cursor','button']) {
  test(`${kind}: drag crosses, returns and releases over the original control`, t => {
    const { pointer:p, rows, take, a } = fixture(t,kind)
    a.interactable = false
    p('down'); p('move',930); p('move',850); p('up',840)
    assert.deepEqual(rows.map(r => r[1]), [false,false,false,false,false,true,true,true,true,true,true,true])
    assert.ok(rows.every(r => r[4] === 800 && r[5] === 450))
    assert.deepEqual(rows.slice(-3).map(r => r.slice(6)), [[-10,0],[-10,0],[-10,0]])
    assert.equal(take(), 'AD AI AO BI AB AG BO AI AG AU AC AE')
    p('move',950)
    assert.deepEqual(rows[1],['BI',false,950,450,800,450,110,0])
    assert.equal(take(), 'AO BI')
    p('down',400); p('move'); p('up')
    assert.equal(rows.at(-1)[4],400)
    assert.equal(take(),'BO AI')
  })
}

test('PC hover starts at a zero press and keeps the last physical press across target changes', t => {
  const { pointer:p, a, rows, take, session } = fixture(t)
  p('move',340,115); p('move',800,455); p('move',935,456)
  assert.deepEqual(rows, [
    ['AI',false,800,455,0,0,460,340],
    ['AO',false,935,456,0,0,135,1],
    ['BI',false,935,456,0,0,135,1],
  ])
  assert.equal(inspectPoint(session,800,455).cursor.press,null)
  take(); p('down',340,115); p('up',340,115)
  a.SimulateCursorClick(); take(); p('move',785,438)
  assert.deepEqual(rows, [['AI',false,785,438,340,115,445,323]])
})

test('release on a new sample settles before hover and never starts a drag', t => {
  const { pointer:p, take, rows } = fixture(t)
  p('move'); p('down'); p('up',940)
  assert.equal(take(),'AI AD AU AO BI')
  p('move'); p('down'); p('move',925); take()
  p('up',821)
  assert.deepEqual(rows.map(r => r[1]), [true,true,true,false,false])
  assert.ok(rows.every(r => r[4] === 800 && r[6] === -104))
  assert.equal(take(),'AU AC AE BO AI')
  p('down'); p('move',824); p('move',824); p('up',955)
  assert.equal(take(),'AD AB AG AU AE AO BI')
})

test('PC drag threshold is cumulative, radial and inclusive at five reference pixels', t => {
  const { pointer:p, take } = fixture(t)
  p('down'); p('move',801); p('move',802.5,451.25)
  assert.equal(take(),'AD AI')
  p('move',802.5,451.875)
  assert.equal(take(),'AB AG')
  p('cancel'); p('up')
  assert.equal(take().replace(/ (AO|AI)/g,''),'AU AE')
})

test('a control larger than the canvas keeps capture outside but cannot receive off-canvas hover or Click', t => {
  const { session, pointer:p, a, take, rows, step } = fixture(t,'button')
  a.SetSizeDelta(1800,1100)
  for (const [x,y] of [[-1,450],[1600.00001,450],[800,-1],[800,901]]) {
    p('down'); p('move',x,y); step()
    const probe = inspectPoint(session,x,y)
    assert.equal(probe.target,null)
    assert.equal(probe.stack.find(c=>c.id===a.Id).reason,'clipped')
    assert.equal(probe.cursor.hover,null)
    assert.equal(probe.cursor.capture.id,a.Id)
    assert.equal(take(),'AD AI AO AB AG')
    p('up',x,y); step()
    assert.deepEqual(rows[0],['AU',true,x,y,800,450,0,0])
    assert.equal(take(),'AU AE')
    assert.equal(a.pressed,false)
    p('click',x,y); assert.equal(take(),'')
  }
  p('down'); p('move',-1,-1); p('move',1,1); p('up',1,1)
  assert.equal(take(),'AD AI AO AB AG AI AG AU AC AE')
})

test('a second raw Down replaces the single press without leaving a button visually stuck', t => {
  const { pointer:p, a, take } = fixture(t,'button')
  p('down'); p('down',950); p('up',950)
  assert.equal(take(),'AD AI BD AO BI BU BC')
  assert.equal(a.pressed,false)
})

test('the release hit is fixed before Up; hiding, moving or occluding affects hover on the next update', t => {
  const { pointer:p, a, take, step } = fixture(t)
  a.AddCursorEventListener('CursorUp', () => { a.SetVisible(false); a.raycastTarget = false })
  p('move'); p('down'); p('move',824); p('up',824)
  assert.equal(take(),'AI AD AB AG AU AC AE')
  step(); step()
  assert.equal(take(),'AO BI')
  a.SetVisible(true); a.raycastTarget = true; step()
  assert.equal(take(),'BO AI')
})

test('ancestor deactivation suppresses new events without losing a still-held capture', t => {
  const { pointer:p, take, key, top, a } = fixture(t)
  p('move'); p('down'); p('move',825)
  key(() => top.SetActive(false))
  p('move',832)
  assert.equal(take(),'AI AD AB AG BI')
  key(() => top.SetActive(true))
  p('move',850); p('up',850)
  assert.equal(take(),'BO AI AG AU AC AE')
  a.AddCursorEventListener('CursorBeginDrag', () => top.SetActive(false))
  p('down'); p('move',820); p('up',820)
  assert.equal(take(),'AD AB BI')
  assert.equal(a.pressed,false)
})

test('FIFO physical capture follows a later instance even after a vacant update but not another prefab', t => {
  const { pointer:p, runtime, make, take, a, key, step, session } = fixture(t)
  const spare = make('S'); runtime.destroyControl(spare)
  p('move'); p('down'); p('move',815); take()
  key(() => runtime.destroyControl(a))
  assert.equal(take(),'BI')
  assert.equal(inspectPoint(session,800,450).cursor.capture,null)
  step()
  make('X',2).SetVisible(false)
  make('Z').SetVisible(false)
  const c = make('C')
  assert.notEqual(a.Id,c.Id)
  const { cursor } = inspectPoint(session,800,450)
  assert.equal(cursor.downId,a.Id)
  assert.equal(cursor.capture.id,c.Id)
  assert.equal(runtime.controlsById.get(a.Id),undefined)
  step(); p('move',828); p('up',828)
  assert.equal(take(),'BO CI CG CU CC CE')
})

test('a geometric probe reports the hidden cursor owner, live drag and lock separately without moving or clicking', t => {
  const { pointer:p, runtime, root, session, a, b, step, take } = fixture(t)
  const ref=runtime.addRoot({ name:'GroupRef', kind:'reference', active:true, visible:false,
    children:[{ name:'Group', kind:'container', active:true, showCursor:true }] })
  root.showCursor=false
  p('down',790); p('move',945); take()
  const probe = () => inspectPoint(session,810,458)
  const { target, cursor } = probe()
  assert.equal(target.targetName,'A')
  assert.equal(cursor.enabled,true)
  assert.equal(cursor.enabledBy.parent.id,ref.Id)
  assert.equal(cursor.enabledBy.name,'Group')
  assert.deepEqual([cursor.x,cursor.y,cursor.hover.id,cursor.downId,cursor.capture.id,cursor.dragging],
    [945,450,b.Id,a.Id,a.Id,true])
  assert.deepEqual(cursor.press,{x:790,y:450})
  assert.equal(take(),'')
  ref.SetActive(false); step()
  const locked=probe()
  assert.equal(locked.target.targetName,'A')
  assert.equal(locked.cursor.enabled,false)
  assert.equal(locked.cursor.enabledBy,null)
  assert.equal(locked.cursor.hover,null)
  assert.equal(locked.cursor.capture.id,a.Id)
  p('up',945)
  assert.equal(take(),'BO AU AE')
  assert.equal(probe().cursor.capture,null)
  assert.equal(probe().cursor.press,null)
})

test('a replacement created in a key handler joins hit testing next frame, unlike capture', t => {
  const { pointer:p, runtime, make, take, a, key, step } = fixture(t)
  p('move'); p('down'); p('move',815); take()
  key(() => { runtime.destroyControl(a); make('C') })
  assert.equal(take(),'CO BI')
  step(); p('up',815)
  assert.equal(take(),'BO CI CU CC CE')
})

test('PC: revealing a group and lowering it in one key callback gives its old layer one hover pass', t => {
  const { pointer:p, top, take, key, session, step } = fixture(t)
  top.SetVisible(false)
  p('move')
  assert.equal(take(),'BI')
  // TIDE73 I, overlap P5. The sibling change itself is already observable.
  key(() => { top.SetVisible(true); top.SetAsFirstSibling() })
  assert.equal(top.GetSiblingIndex(),0)
  const probe = inspectPoint(session,800,450)
  assert.equal(probe.target.targetName,'B')
  assert.equal(probe.cursor.hover.name,'A')
  assert.equal(take(),'BO AI')
  step(); step()
  assert.equal(take(),'AO BI')
  key(() => top.SetAsLastSibling())
  assert.equal(take(),'BO AI')
  key(() => { top.SetVisible(true); top.SetAsFirstSibling() })
  assert.equal(take(),'AO BI') // an already visible sibling moves immediately
  top.SetAsLastSibling(); top.SetVisible(false); step()
  key(() => { top.SetVisible(true); top.SetAsFirstSibling(); top.SetVisible(false) })
  step()
  assert.equal(take(),'')
})

test('release completes on a replacement in the same slot, and an unused slot cannot steal a click', t => {
  const { pointer:p, runtime, make, take, a } = fixture(t)
  a.AddCursorEventListener('CursorUp', () => {
    runtime.destroyControl(a)
    const c = make('C')
    c.AddCursorEventListener('CursorUp', () => { make('D'); runtime.destroyControl(c) })
  })
  p('move'); p('down'); p('move',820); p('up',820)
  assert.equal(take(),'AI AD AB AG AU CC CE')
  p('down'); p('move',820); p('up',820)
  assert.equal(take(),'CD CB CG CU')
})

test('locking the cursor clears hover but still settles capture, with distinct Lua and event positions', t => {
  const { root, pointer:p, key, take, runtime, rows } = fixture(t)
  p('move'); p('down'); p('move',822); take()
  key(() => { root.showCursor = false })
  p('move',812); p('up',812)
  assert.deepEqual(runtime.cursor,{ x:800, y:450 })
  assert.ok(rows.every(r => r[1] && r[2] === -.625 && r[3] === -.625 && r[4] === 800 && !r[6] && !r[7]))
  assert.equal(take(),'AO AU AE')
  p('down'); key(() => { root.showCursor = true }); p('up')
  assert.equal(take(),'AI')
})

test('cursor lock during BeginDrag leaves the paired Drag; unlocking moves a live capture to center', t => {
  const { pointer:p, key, a, root, take, step } = fixture(t)
  a.AddCursorEventListener('CursorBeginDrag', () => { root.showCursor = false })
  p('move'); p('down'); p('move',820)
  assert.equal(take(),'AI AD AB AG')
  step(); step()
  assert.equal(take(),'AO')
  key(() => { root.showCursor = true })
  p('up')
  assert.equal(take(),'AI AG AU AC AE')
})

test('a brief lock moves the captured pointer on the next update, unless another container kept it open', t => {
  const { pointer:p, key, top, root, take, step, rows, runtime } = fixture(t)
  const toggle = () => { root.showCursor = false; root.showCursor = true }
  p('move',750); p('down',750); p('move',780); take()
  top.showCursor = true
  key(toggle); step()
  assert.equal(take(),'')
  top.showCursor = false
  key(toggle)
  assert.equal(take(),'')
  step(); step()
  assert.deepEqual(rows,[['AG',true,800,450,750,450,20,0]])
  take(); p('move',770); key(toggle); p('move',785); step()
  assert.equal(take(),'AG AG')
  assert.equal(runtime.cursor.x,785)
  p('up',785)
  assert.equal(take(),'AU AC AE')
})

test('a recorded warp is scoped to one lock, never a second move or a permanent center bias', t => {
  const { root, pointer:p, key, take, step, rows, runtime } = fixture(t)
  p('move',750); p('down',750); p('move',780); take()
  p('recenter',799.375,450); step()
  assert.equal(runtime.cursor.x,780)
  key(() => {root.showCursor=false; root.showCursor=true})
  p('recenter',799.375,450)
  assert.equal(take(),'')
  step(); step()
  assert.deepEqual(rows,[['AG',true,799.375,450,750,450,19.375,0]])
  take()
  key(() => { root.showCursor=false })
  assert.deepEqual(runtime.cursor,{x:800,y:450})
  p('recenter',800,449.375); p('move',10,20); step()
  assert.equal(take(),'AO')
  assert.deepEqual(runtime.cursor,{x:800,y:449.375})
  key(() => { root.showCursor=true })
  assert.deepEqual(rows[1],['AG',true,800,449.375,750,450,800.625,450])
  assert.equal(take(),'AI AG')
  key(() => { root.showCursor=false; root.showCursor=true })
  p('recenter',799.375,450); p('move',765); step()
  assert.equal(runtime.cursor.x,765)
  p('up',765)
  assert.equal(take(),'AG AU AC AE')
})

test('disabling, moving and destroying the last active cursor container update the gate', t => {
  const { pointer:p, key, root, take, step, runtime } = fixture(t)
  const sibling = runtime.addRoot({ active:true, showCursor:true, visible:false })
  const inactive = runtime.addRoot({ active:false, showCursor:true })
  p('move',755); take()
  key(() => { root.showCursor = false })
  assert.equal(take(),'')
  key(() => { sibling.parent = inactive })
  assert.equal(take(),'AO')
  inactive.SetActive(true); step()
  assert.equal(take(),'AI')
  key(() => { inactive.SetActive(false) })
  assert.equal(take(),'AO')
  sibling.parent = root; step()
  assert.equal(take(),'AI')
  runtime.destroyControl(sibling); step()
  assert.equal(take(),'AO')
})
