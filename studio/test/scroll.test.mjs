import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { Container, Text } from 'pixi.js'
import { pixiScene } from './fixtures/pixi-scene.mjs'
import { createRuntime } from '../../client/lua-runtime/src/index.js'
import { injectPlayClick, injectPlayPointer, paintList, playSnapshot, hitPlayControl, playAdapter, stepPlay } from '../play/session.js'
import { renderScenePng, renderPaintPng } from '../host-png.js'
import { PixiPlayRenderer } from '../play/pixi-renderer.js'
import { replayCase } from '../autotest/runner.js'
import './fixtures/render-font.mjs'

function fixture(t, spec = {}) {
  const runtime = createRuntime({ canvasWidth: 240, canvasHeight: 160 })
  t.after(() => runtime.destroy())
  const root = runtime.addRoot({ name: 'Root', kind: 'container', active: true, showCursor: true, sizeDeltaX: 240, sizeDeltaY: 160,
    children: [{ kind: 'textwindow', name: 'Scroll', active: true, sizeDeltaX: 160, sizeDeltaY: 80,
      text: Array.from({ length: 10 }, (_, i) => `Line ${i}`).join('\n'), fontSize: 20, horizontalAlignment: 'Left', verticalAlignment: 'Top', ...spec }] })
  return { runtime, control: root.children[0], session: { runtime, compiled: { canvasId: 'pc-16-9', platform: 'PC' }, recording: true, history: { events: [] } } }
}

const scrollNode = (session) => playSnapshot(session, { view: true }).scene.nodes.find(n => n.name === 'Scroll')
const pointer = (session, type, x, y, extra = {}) => injectPlayPointer(session, type, x, y, { silent: true, ...extra })

test('text window drag and wheel move content, clamp both ends, and generate incremental scene changes', t => {
  const { session, control } = fixture(t)
  const first = playSnapshot(session, { view: true }).scene
  assert.equal(first.nodes.find(n => n.name === 'Scroll').scroll.max, 160) // 10*24 - 80
  assert.equal(pointer(session, 'down', 120, 60), control)
  pointer(session, 'move', 120, 95)
  pointer(session, 'up', 120, 95)
  const patch = playSnapshot(session, { view: true, sceneRev: first.revision }).scene
  assert.equal(patch.reset, false)
  assert.equal(patch.changed.find(n => n.name === 'Scroll').scroll.offset, 35)
  pointer(session, 'wheel', 120, 80, { deltaY: 1000 })
  assert.equal(scrollNode(session).scroll.offset, 160)
  pointer(session, 'wheel', 120, 80, { deltaY: -1000 })
  assert.equal(scrollNode(session).scroll.offset, 0)
  assert.throws(() => pointer(session, 'wheel', 120, 80, { deltaY: Infinity }), /finite/)
})

test('scrollbar track/handle, disabled and hidden states, cancel and short-text reflow', t => {
  const { session, control } = fixture(t)
  pointer(session, 'down', 194, 46) // bottom of track -> end
  pointer(session, 'up', 194, 46)
  assert.equal(scrollNode(session).scroll.offset, 160)
  pointer(session, 'down', 194, 56)
  pointer(session, 'move', 194, 100)
  pointer(session, 'up', 194, 100)
  assert.ok(scrollNode(session).scroll.offset < 30)
  control.interactable = false
  pointer(session, 'wheel', 120, 80, { deltaY: 100 })
  assert.ok(scrollNode(session).scroll.offset < 30)
  control.interactable = true
  control.showScrollBar = false
  pointer(session, 'wheel', 120, 80, { deltaY: 100 })
  assert.equal(scrollNode(session).scroll.showBar, false)
  const offset = scrollNode(session).scroll.offset
  pointer(session, 'down', 120, 60)
  pointer(session, 'cancel', 120, 60)
  pointer(session, 'move', 120, 95)
  assert.equal(scrollNode(session).scroll.offset, offset)
  control.SetVisible(false)
  pointer(session, 'wheel', 120, 80, { deltaY: -100 })
  assert.equal(control._scrollOffset, offset)
  control.SetVisible(true)
  control.text = 'short'
  control.markPlayDirty()
  assert.equal(scrollNode(session).scroll.max, 0)
  assert.equal(scrollNode(session).scroll.offset, 0)
  control.text = 'W'.repeat(100)
  control.markPlayDirty()
  assert.ok(scrollNode(session).scroll.lines.length > 1, 'long single lines wrap before computing overflow')
})

test('drag uses transformed local coordinates and does not scroll an obscured window', t => {
  const { session, control, runtime } = fixture(t, { localScaleY: 2 })
  pointer(session, 'down', 120, 60)
  pointer(session, 'move', 120, 100)
  pointer(session, 'up', 120, 100)
  assert.equal(scrollNode(session).scroll.offset, 20)
  runtime.addRoot({ kind: 'button', active: true, sizeDeltaX: 240, sizeDeltaY: 160 })
  pointer(session, 'wheel', 120, 80, { deltaY: 60 })
  assert.equal(scrollNode(session).scroll.offset, 20)
  assert.equal(control.anchoredPositionY, 0)
})

test('PNG and Pixi text use identical wrapping/offset and draw the scrollbar', async t => {
  const { session } = fixture(t)
  const first = playSnapshot(session, { view: true }).scene
  const before = renderScenePng(first, 240, 160).data
  pointer(session, 'wheel', 120, 80, { deltaY: 48 })
  const second = playSnapshot(session, { view: true }).scene
  const after = renderScenePng(second, 240, 160).data
  assert.equal(before.equals(after), false)
  assert.ok(after.equals(renderPaintPng(paintList(session), 240, 160).data))
  const renderer = Object.create(PixiPlayRenderer.prototype), root = new Container()
  t.after(() => root.destroy({ children: true, context: true }))
  const node = second.nodes.find(n => n.name === 'Scroll')
  renderer.replaceVisual(root, node, 160, 80)
  const text = root.__visual.children.find(n => n instanceof Text)
  assert.equal(text.y, -64)
  assert.equal(text.text, node.scroll.lines.slice(1, 7).join('\n'))
  assert.equal(text.style.wordWrap, false)
  assert.ok(root.__visual.children.some(n => n.label === 'scrollbar'))
})

function gridFixture(t, extra = {}) {
  const f = fixture(t, { kind: 'grid', itemPrefabIndex: 123, cellSizeX: 70, cellSizeY: 30, spacingX: 0, spacingY: 0,
    padding1X: 0, padding1Y: 0, padding2X: 0, padding2Y: 0, ...extra })
  f.runtime.registerTemplate(123, { kind: 'button', name: 'item', active: true, sizeDeltaX:70, sizeDeltaY:30, children: [
    { kind: 'image', active: true, sizeDeltaX: 70, sizeDeltaY: 30, imageId: 100001, imageColor: 0xffff0000 },
  ] })
  f.control.RefreshItems(10, (item, index) => { item.name = `item-${index}` })
  return f
}

const verticalGrid = {
  cellSizeX: 103, cellSizeY: 127, spacingX: 13, spacingY: 13,
  padding1X: 20, padding1Y: 20, padding2X: 20, padding2Y: 20,
}

test('GRID73: vertical grid binds ahead, reuses handles on jumps and releases them on clear', t => {
  const { runtime, control } = gridFixture(t, verticalGrid)
  control.SetSizeDelta(230,126)
  runtime.mountScript({ path:'grid73', control, source:`
    function OnStart()
      local g, seen, rows, reused = script.object, {}, {}, 0
      local function bind(c,i)
        assert(g:GetItemIndex(c)==i)
        if seen[c] then reused=reused+1 end
        seen[c]=true;rows[#rows+1]=i
      end
      g:RefreshItems(40,bind)
      print(tostring(g:GetContentLength()),tostring(g.scrollProgress),table.concat(rows,','))
      rows={};g:ScrollToItemAt(8,Enum.ScrollAlignType.Top)
      print(string.format('%.3f',g.scrollProgress),table.concat(rows,','),reused)
      rows={};g.scrollProgress=1
      print(table.concat(rows,','),reused)
      g:RefreshItems(0,bind)
      for c in pairs(seen) do assert(not c.alive) end
      print('cleared',g.itemCount)
    end` })
  assert.deepEqual(runtime.logs.map(row=>row.text), [
    '5627.0\t1.0\t0,1,2', '0.789\t8,9,10\t3', '0,1,2\t6', 'cleared\t0',
  ])
})

test('GRID86: progress reads zero until the list exceeds the viewport', t => {
  const { control: g } = gridFixture(t, verticalGrid)
  g.SetSizeDelta(230,350)
  for (const [count,length] of [27,167,307,447].entries()) {
    g.RefreshItems(count,()=>{})
    assert.equal(g.GetContentLength(),length)
    const values=[g.scrollProgress]
    for (const p of [0,0.5]) { g.scrollProgress=p; values.push(g.scrollProgress) }
    g.ScrollToItemAt(0,'Center')
    assert.ok(Math.abs(g.scrollProgress)<0.000002)
    g.scrollProgress=1
    values.push(g.scrollProgress)
    assert.deepEqual(values,count<3 ? [0,0,0,0] : [1,0,0.5,1])
  }
})

test('GRID74: viewport-dependent pool, adjacent rebind, refresh reset and empty length', t => {
  const { control: g } = gridFixture(t, verticalGrid)
  const bound = []
  const bind = (_, index) => bound.push(index)
  for (const [w,h,n] of [[230,140,3],[230,280,4],[230,400,5],[400,280,12],[230,126,3]]) {
    g.SetSizeDelta(w,h)
    g.RefreshItems(40,bind)
    assert.deepEqual(bound.splice(0),Array.from({length:n},(_,i)=>i))
    assert.equal(g.GetContentLength(),w===400 ? 1987 : 5627)
  }
  g.scrollProgress=0
  assert.deepEqual(bound.splice(0),[39,38,37])
  g.scrollProgress=0.5
  assert.deepEqual(bound.splice(0),[19,20,21])
  g.ScrollToItemAt(8,'Top')
  assert.deepEqual(bound.splice(0),[8,9,10])
  g.ScrollToItemAt(9,'Top')
  assert.equal(g.scrollProgress.toFixed(5),'0.76350')
  assert.deepEqual(bound.splice(0),[11])
  g.RefreshItems(40,bind)
  assert.equal(g.scrollProgress,1)
  assert.deepEqual(bound.splice(0),[0,1,2])
  g.RefreshItems(1,bind)
  assert.equal(g.GetContentLength(),167)
  g.RefreshItems(0,bind)
  assert.equal(g.GetContentLength(),27)
})

test('profiling distinguishes grid pool reuse from construction and does not rebind on read', t => {
  const { control, session } = gridFixture(t, verticalGrid)
  control.SetSizeDelta(230, 126)
  const bound = []
  control.RefreshItems(40, (_, index) => bound.push(index))
  const read = profile => playSnapshot(session, { profile }).profile.sample
  assert.equal(read({ op: 'start' }).dynamic, 6)
  assert.deepEqual(bound.splice(0), [0, 1, 2])
  control.ScrollToItemAt(8, 'Top')
  stepPlay(session, 0)
  const next = read({})
  assert.deepEqual([next.created, next.dynamic, next.destroyed, next.gridReuses], [0, 6, 0, 3])
  assert.deepEqual(bound.splice(0), [8, 9, 10])
  control.RefreshItems(0, () => {})
  stepPlay(session, 0)
  assert.equal(read({}).destroyed, 6)
  assert.deepEqual(bound, [])
})

test('grid refresh uses Lua callback/control/index, zero-based indexes, reuse, size getters and programmatic scrolling', t => {
  const { runtime, control, session } = gridFixture(t)
  const firstItem = control._gridItems[0]
  runtime.mountScript({ path: 'grid-test', control, source: `
function OnStart()
  local grid = script.object
  local count = 0
  grid:RefreshItems(14, function(item, index)
    assert(grid:GetItemIndex(item) == index)
    item.name = 'row-' .. index
    count = count + 1
  end)
  assert(count == 10 and grid.itemCount == 14)
  local w, h = grid:GetItemSize()
  assert(w == 70 and h == 30)
  local x, y = grid:GetItemSpacing()
  assert(x == 0 and y == 0)
  local top, bottom, left, right = grid:GetPadding()
  assert(top == 0 and bottom == 0 and left == 0 and right == 0)
  assert(grid:GetContentLength() == 210)
  assert(math.type(grid:GetContentLength()) == 'float')
  grid:ScrollToItemAt(13, Enum.ScrollAlignType.Bottom)
  assert(grid.scrollProgress == 0 and count == 14)
  assert(grid:GetChild('row-0') == nil and grid:GetItemIndex(grid:GetChild('row-13')) == 13)
end` })
  assert.deepEqual(runtime.logs.filter(n => n.level === 'lua-error'), [])
  assert.equal(control.GetItemIndex(firstItem), 10)
  assert.equal(scrollNode(session).scroll.offset, 130)
  assert.equal(hitPlayControl(session,75,55),control.GetChild('row-12'))
  control.scrollProgress = 1
  const old = control._gridItems.slice()
  control.RefreshItems(2, () => {})
  assert.equal(old[2].alive, false)
  assert.equal(control._gridItems[0], old[0])
  assert.equal(scrollNode(session).scroll.max, 0)
  assert.throws(() => control.RefreshItems(2001, () => {}), /2000/)
})

test('GRID76: vertical Center scrolls in the opposite direction to Top and Bottom', t => {
  const { control: g } = gridFixture(t, verticalGrid)
  g.SetSizeDelta(230,350)
  g.RefreshItems(40,()=>{})
  for (const [index,top,center,bottom] of [[8,0.7877582,0.1591814,0.8224370],
    [18,0.5224559,0.4244837,0.5571347],[28,0.2571537,0.6897858,0.2918324]]) {
    for (const [align,expected] of Object.entries({Top:top,Center:center,Bottom:bottom})) {
      g.ScrollToItemAt(index,align)
      assert.ok(Math.abs(g.scrollProgress-expected)<1.5e-7,`${index} ${align}: ${g.scrollProgress}`)
    }
  }
  for (const [height,center,bottom] of [[280,0.1701889,0.8116701],[126,0.1781494,0.7964007]]) {
    g.SetSizeDelta(230,height)
    g.RefreshItems(40,()=>{})
    g.ScrollToItemAt(8,'Center')
    assert.ok(Math.abs(g.scrollProgress-center)<1.5e-7)
    g.ScrollToItemAt(8,'Bottom')
    assert.ok(Math.abs(g.scrollProgress-bottom)<1.5e-7)
  }
})

test('GRID83: moving cells preserve local item geometry and only the template area is clickable', t => {
  const { runtime, control:g, session } = fixture(t, { kind:'grid', itemPrefabIndex:123,
    sizeDeltaX:230, sizeDeltaY:126, cellSizeX:103, cellSizeY:127, spacingX:13, spacingY:13 })
  runtime.registerTemplate(123, { kind:'cursor', active:true, sizeDeltaX:80, sizeDeltaY:80 })
  const seen = []
  g.RefreshItems(40, (item,index) => {
    assert.equal(item.parent,g)
    assert.equal(g.GetItemIndex(item),index)
    assert.deepEqual(item.GetAnchoredPosition(),[0,0])
    assert.deepEqual(item.GetSizeDelta(),[80,80])
    assert.deepEqual(item.GetAnchorMin(),[0.5,0.5])
    assert.deepEqual(item.GetAnchorMax(),[0.5,0.5])
    seen.push(index)
  })
  assert.equal(g.GetItemIndex(hitPlayControl(session,77,60)),0)
  assert.equal(g.GetItemIndex(hitPlayControl(session,30,60)),-1)
  g.scrollProgress=0.5
  g.scrollProgress=0
  assert.deepEqual(seen,[0,1,2,19,20,21,39,38,37])
  assert.equal(g.GetItemIndex(hitPlayControl(session,77,100)),39)
})

test('GRID81: Lua progress reads preserve the observed binary32 fractions', t => {
  const { runtime, control } = gridFixture(t, verticalGrid)
  runtime.mountScript({ path:'grid81',control,source:`
    function OnStart()
      local g=script.object
      g:SetSizeDelta(230,350);g:RefreshItems(40,function() end)
      for _,i in ipairs({1,3,8,12}) do
        g.scrollProgress=0;g:ScrollToItemAt(i,Enum.ScrollAlignType.Top)
        print(string.format('%.12f',g.scrollProgress))
      end
    end` })
  assert.deepEqual(runtime.logs.map(row=>row.text),['0.973469793797','0.920409321785','0.787758171558','0.681637287140'])
})

test('GRID77: horizontal padding, progress, partial reuse and end backfill', t => {
  const { control:g } = gridFixture(t,{scrollDirection:'Horizontal',cellSizeX:50,cellSizeY:50,spacingX:8,spacingY:8,
    padding1Y:11,padding2Y:12,padding1X:13,padding2X:14})
  g.SetSizeDelta(230,126)
  const bound = []
  g.RefreshItems(40,(_,i)=>bound.push(i))
  assert.deepEqual(g.GetPadding(),[11,12,13,14])
  assert.equal(g.GetContentLength(),2339)
  assert.equal(g.scrollProgress,0)
  assert.deepEqual(bound.splice(0),[0,1,2,3,4,5])
  g.ScrollToItemAt(8,'Top')
  assert.equal(g.scrollProgress.toFixed(3),'0.147')
  assert.deepEqual(bound.splice(0),[6,7,8,9,10])
  g.scrollProgress=1
  assert.deepEqual([bound.length,bound[0],bound.at(-1)],[6,36,34])
  assert.deepEqual(bound.sort((a,b)=>a-b),[34,35,36,37,38,39])
})

test('grid wheel/drag route through items, suppress item click, horizontal layout and static children stay fixed', t => {
  const { runtime, session, control } = gridFixture(t, { scrollDirection: 'Horizontal', layoutConstraint: 'Fixed', layoutConstraintFixedCount: 1 })
  const item = control._gridItems[0]
  let clicks = 0
  item.AddCursorEventListener('CursorClick', () => clicks++)
  pointer(session, 'down', 70, 100)
  pointer(session, 'move', 40, 100)
  pointer(session, 'up', 40, 100)
  assert.equal(clicks, 0)
  assert.equal(scrollNode(session).scroll.offset, 30)
  pointer(session, 'wheel', 120, 80, { deltaY: 40 })
  assert.equal(scrollNode(session).scroll.offset, 70)
  assert.equal(hitPlayControl(session,75,105),control.GetChild('item-1'))
  assert.equal(control.GetChild('item-0'), null)
  assert.notEqual(hitPlayControl(session, 20, 100), item, 'outside viewport is not clickable')
  const staticChild = runtime.instantiate(123, control, 'running')
  staticChild.SetAnchoredPosition(7, 9)
  pointer(session, 'wheel', 120, 80, { deltaX: 40 })
  scrollNode(session)
  assert.deepEqual(staticChild.GetAnchoredPosition(), [7, 9])
})

test('grid item clipping reaches PNG and Pixi, including descendants and incremental updates', async t => {
  const { session } = gridFixture(t)
  const scene = playSnapshot(session, { view: true }).scene
  const png = renderScenePng(scene, 240, 160).data
  assert.ok(png.equals(renderPaintPng(paintList(session), 240, 160).data))
  const ctx = createCanvas(240, 160).getContext('2d')
  ctx.drawImage(await loadImage(png), 0, 0)
  const pixel = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3)
  assert.deepEqual(pixel(50, 50), [255, 0, 0])
  assert.notDeepEqual(pixel(50, 125), [255, 0, 0], 'items beyond the 40..120 viewport must be clipped')
  const renderer = pixiScene(t)
  await renderer.applyScene(scene, 240, 160)
  const item = scene.nodes.find(n => n.name === 'item-2')
  assert.ok(renderer.nodes.get(item.id).mask)
  pointer(session, 'wheel', 120, 80, { deltaY: 40 })
  const patch = playSnapshot(session, { view: true, sceneRev: scene.revision }).scene
  await renderer.applyScene(patch, 240, 160)
  assert.equal(renderer.nodes.get(item.id).y, -35)
  const bounds = renderer.nodes.get(item.id).__viewportClip.getLocalBounds()
  assert.equal(bounds.height, 80)
})

test('wheel input is recorded and replayed with its deltas', t => {
  const { session } = fixture(t)
  const report = replayCase(playAdapter(session), { events: [{ kind: 'pointer', payload: { type: 'wheel', x: 120, y: 80, deltaY: 48 } }],
    asserts: [{ kind: 'control', name: 'Scroll', field: 'scrollOffset', equals: 48 }] })
  assert.equal(report.passed, true, JSON.stringify(report))
  assert.equal(session.history.events[0].payload.deltaY, 48)
})

test('Lua grid progress Tween drives scene movement, releases refresh callbacks and cleans up destroyed items', t => {
  const { runtime, session, control } = gridFixture(t)
  runtime.mountScript({ path: 'grid-tween', control, source: `
function OnStart()
  for i=1,10 do script.object:RefreshItems(10, function() end) end
  game.Tween(script.object, { scrollProgress = 0 }, 1):Play()
end` })
  assert.equal(runtime.luaFunctions.size, 1, 'only the active scroll binding is retained')
  runtime.step(0.5)
  assert.equal(scrollNode(session).scroll.offset, 35)
  runtime.step(0.5)
  assert.equal(scrollNode(session).scroll.offset, 70)
  pointer(session, 'down', 120, 60)
  const item = control._gridItems[0]
  runtime.destroyControl(control)
  assert.equal(runtime.luaFunctions.size, 0)
  pointer(session, 'move', 120, 95)
  pointer(session, 'up', 120, 95)
  assert.equal(item.alive, false)
  assert.equal(runtime.scrollControls.size, 0)
  assert.equal(session.pointerScroll, null)
})

test('a row binding can cancel the final scroll write before any completion fires', t => {
  const { runtime, control } = gridFixture(t)
  runtime.mountScript({ path: 'cancel-scroll', control, source: `
    function OnStart()
      local g, tw = script.object, nil
      g:RefreshItems(14, function(item, index)
        if index == 13 then tw:Kill(false); print('cancel') end
      end)
      local function stale() print('stale') end
      tw = game.Tween(g, {scrollProgress=0}, 1):SetOnStepComplete(stale):SetOnComplete(stale)
      tw:Play()
    end` })
  runtime.step(1)
  assert.deepEqual(runtime.logs.map(row => row.text), ['cancel'])
  assert.equal(runtime.animations.size, 0)
})

test('a failing row reports its error but does not strand later visible rows on old bindings', t => {
  const { runtime, control } = gridFixture(t)
  runtime.mountScript({ path: 'binding', control, source: `
    function OnStart()
      local g = script.object
      local ok, err = pcall(g.RefreshItems, g, 14, function(item, i)
        if i == 1 or i == 11 then error('bad row ' .. i) end
        item.name = 'bound-' .. i
      end)
      assert(not ok and err:find('bad row 1'))
      g.scrollProgress = 0
    end` })
  assert.equal(runtime.logs.length, 1)
  assert.match(runtime.logs[0].text, /bad row 11/)
  for (const i of [4,5,6,7,8,9,10,12,13]) assert.equal(control.GetItemIndex(control.GetChild(`bound-${i}`)), i)
})

test('virtual grid keeps two extra bands, including jumps, resize and a partially visible edge', t => {
  const { control, session, runtime } = gridFixture(t)
  const bound = []
  control.RefreshItems(1000, (item, index) => {
    bound.push(index)
    item.name = `cell-${index}`
  })
  assert.deepEqual(bound.splice(0), [0,1,2,3,4,5,6,7,8,9])
  control.ScrollToItemAt(999, 'Bottom')
  assert.deepEqual(bound.splice(0), [999,998,997,996,995,994,993,992,991,990])
  assert.equal(hitPlayControl(session, 145, 55).name, 'cell-999')
  assert.equal(control.children.length, 10)
  control.SetSizeDelta(160, 30)
  runtime.step()
  assert.equal(control.children.length, 6)
  assert.deepEqual(bound, [])
  control.RefreshItems(0, () => assert.fail())
  assert.equal(control.children.length, 0)
})

test('only delivered button clicks play their configured sound; hidden named clicks do not bypass ancestors', t => {
  const { runtime, session, control } = fixture(t, { kind: 'button', clickAudioId: 50888 })
  runtime.audioDuration = () => 1
  let clicks = 0
  control.AddCursorEventListener('CursorClick', () => clicks++)
  control.parent.SetVisible(false)
  injectPlayClick(session, 'Scroll')
  control.parent.SetVisible(true)
  control.interactable = false
  pointer(session, 'click', 120, 80)
  assert.equal(clicks, 1, 'an unavailable preset button still receives cursor callbacks')
  assert.equal(runtime.audioSnapshot().recent.length, 0)
  control.interactable = true
  pointer(session, 'click', 120, 80)
  control.clickAudioId = 0
  injectPlayClick(session, 'Scroll')
  assert.equal(clicks, 3)
  assert.deepEqual(runtime.audioSnapshot().recent.map(row => row.audioId), [50888])
})

test('grid replaces lost visible rows, keeps detached controls and focuses the first bound index after scrolling', t => {
  const { runtime, control } = gridFixture(t)
  const [first, second] = control._gridItems
  runtime.destroyControl(first)
  second.parent = control.parent
  runtime.step()
  assert.equal(control.GetItemIndex(control.GetChild('item-0')), 0)
  assert.equal(control.GetItemIndex(control.GetChild('item-1')), 1)
  assert.equal(control.GetItemIndex(second), -1)
  assert.equal(second.alive, true)
  control.RefreshItems(20, item => { item.canControllerFocus = true })
  control.scrollProgress = 0
  assert.ok(control._gridFirst > 0)
  runtime.setControllerFocus(control)
  assert.equal(control.GetItemIndex(runtime.focus), 0)
  assert.equal(control.scrollProgress, 1)
})

test('a grid button rebound between press and release cannot click the new data', t => {
  const { session, control } = gridFixture(t)
  const item = pointer(session, 'down', 75, 105)
  const clicks = []
  const ups = []
  const pressedRow = () => playSnapshot(session,{view:true}).scene.nodes.find(n => n.name===item.name).pressed
  assert.equal(pressedRow(),true)
  item.AddCursorEventListener('CursorUp', () => ups.push(item.name))
  item.AddCursorEventListener('CursorClick', () => clicks.push(item.name))
  control.RefreshItems(10, (row, index) => { row.name = `new-${index}` })
  assert.equal(pressedRow(),false, 'the new binding does not inherit the pressed appearance')
  pointer(session, 'up', 75, 105)
  assert.equal(item.pressed, false)
  assert.deepEqual(ups, [])
  pointer(session, 'click', 75, 105)
  assert.deepEqual(ups, ['new-0'])
  assert.deepEqual(clicks, ['new-0'])
  pointer(session, 'down', 75, 105)
  item.parent = control.parent
  item.SetAnchoredPosition(-45, 25) // Still under the pointer, now outside the list.
  stepPlay(session)
  assert.equal(hitPlayControl(session,75,105),item)
  pointer(session, 'up', 75, 105)
  assert.deepEqual(clicks, ['new-0'])
  pointer(session, 'click', 75, 105)
  assert.deepEqual(clicks, ['new-0','new-0'])
})

function nestedGrid(t, count) {
  const grid = { kind:'grid', active:true, cellSizeX:70, cellSizeY:30, spacingX:0, spacingY:0,
    padding1X:0, padding1Y:0, padding2X:0, padding2Y:0 }
  const { runtime, session, control } = fixture(t, { ...grid, itemPrefabIndex:123 })
  runtime.registerTemplate(123, { ...grid, itemPrefabIndex:124, sizeDeltaX:70, sizeDeltaY:30 })
  runtime.registerTemplate(124, { kind:'button', name:'button', active:true, sizeDeltaX:70, sizeDeltaY:30 })
  control.RefreshItems(10, row => row.RefreshItems(count, () => {}))
  const inner = control._gridItems[0]
  return { session, inner, item:inner._gridItems[0], rebind:() => control.RefreshItems(10, () => {}) }
}

test('an outer grid rebind also invalidates a nested button, including inside Up', t => {
  const { session, item, rebind } = nestedGrid(t,1)
  const events = []
  item.AddCursorEventListener('CursorUp', () => {
    events.push('Up')
    if (events.length === 1) rebind()
  })
  item.AddCursorEventListener('CursorClick', () => events.push('Click'))
  assert.equal(pointer(session,'down',75,105),item)
  rebind()
  const snapshot = playSnapshot(session,{ view:true, probe:{x:75,y:105} })
  assert.equal(snapshot.probe.target.targetId, item.Id)
  assert.equal(snapshot.probe.cursor.capture, null)
  assert.equal(item.pressed, false)
  pointer(session,'up',75,105)
  assert.deepEqual(events,[])
  pointer(session,'click',75,105)
  assert.deepEqual(events,['Up'])
  pointer(session,'click',75,105)
  assert.deepEqual(events,['Up','Up','Click'])
})

test('a named click stops on an outer rebind without interrupting the current listener list or a new click', t => {
  const { session, item, rebind } = nestedGrid(t,1)
  item.name = 'nested-action'
  const events = []
  let generation = 1
  item.AddCursorEventListener('CursorDown', () => {
    events.push('Down' + generation)
    if (generation === 1) {
      generation++
      rebind()
      item.SimulateCursorClick()
    }
  })
  item.AddCursorEventListener('CursorDown', () => events.push('second'))
  item.AddCursorEventListener('CursorUp', () => events.push('Up' + generation))
  item.AddCursorEventListener('CursorClick', () => events.push('Click' + generation))
  injectPlayClick(session,'nested-action')
  assert.deepEqual(events,['Down1','Down2','second','Up2','Click2','second'])
})

test('a simulated grid click cannot follow a destroyed row into an unrelated same-template button', t => {
  const { session, inner, item } = nestedGrid(t,1)
  const events = []
  let replacement
  item.AddCursorEventListener('CursorUp', () => {
    events.push('up')
    inner.RefreshItems(0, () => {})
    replacement = session.runtime.instantiate(124,session.runtime.roots[0])
    replacement.AddCursorEventListener('CursorClick', () => events.push('replacement'))
  })
  item.SimulateCursorClick()
  assert.deepEqual(events,['up'])
  replacement.SimulateCursorClick()
  assert.deepEqual(events,['up','replacement'])
})

test('a nested viewport stops on an outer rebind but can recycle its own rows while scrolling', t => {
  const { session, inner, item, rebind } = nestedGrid(t,6)
  assert.equal(pointer(session,'down',75,105),item)
  pointer(session,'move',75,115)
  const offset = () => (1-inner.scrollProgress)*150
  assert.ok(Math.abs(offset()-10)<.001)
  rebind()
  pointer(session,'move',75,135)
  pointer(session,'up',75,135)
  assert.ok(Math.abs(offset()-10)<.001)
  pointer(session,'down',75,105)
  pointer(session,'move',75,135)
  const cursor = playSnapshot(session, { probe:{x:75,y:135} }).probe.cursor
  assert.equal(cursor.capture, null, 'the pressed row was recycled')
  assert.equal(cursor.scroll.id, inner.Id)
  assert.equal(cursor.dragging, true, 'the viewport still owns the drag')
  pointer(session,'move',75,155)
  pointer(session,'up',75,155)
  assert.ok(Math.abs(offset()-60)<.001)
})

test('a stationary pointer cannot revive a cancelled scroll press when its viewport returns', t => {
  const { session, control } = gridFixture(t)
  const item = control._gridItems[0], events = []
  for (const type of ['Down','Up','Click']) item.AddCursorEventListener('Cursor'+type, () => events.push(type))
  for (const fromExit of [false,true]) {
    events.length = 0
    if (fromExit) item.AddCursorEventListener('CursorExit', () => { control.raycastTarget = false })
    const hidden = fromExit ? item : control
    assert.equal(pointer(session,'down',75,105),item)
    hidden.SetVisible(false)
    stepPlay(session)
    assert.deepEqual(events,['Down','Up'])
    assert.equal(item.pressed,false)
    control.raycastTarget = true
    hidden.SetVisible(true)
    stepPlay(session)
    pointer(session,'up',75,105)
    assert.deepEqual(events,['Down','Up'])
    pointer(session,'click',75,105)
    assert.deepEqual(events,['Down','Up','Down','Up','Click'])
  }
})

test('a locked cursor and wheel samples still notice that the captured viewport became unusable', t => {
  const { session, control } = gridFixture(t)
  const item = control._gridItems[0], root = control.parent, events = []
  for (const type of ['Down','Up','Click']) item.AddCursorEventListener('Cursor'+type, () => events.push(type))
  for (const mode of ['wheel','hidden','resized','still active']) {
    events.length = 0
    assert.equal(pointer(session,'down',75,105),item)
    if (mode==='wheel') {
      control.SetVisible(false)
      pointer(session,'wheel',75,105,{deltaY:20})
    } else {
      root.showCursor = false
      stepPlay(session)
      assert.deepEqual(events,['Down'], 'locking alone preserves the press')
      if (mode==='hidden') control.SetVisible(false)
      if (mode==='resized') control.SetSizeDelta(160,200) // fits all rows, with no intervening snapshot
      stepPlay(session)
    }
    const kept = mode==='still active'
    assert.deepEqual(events, kept ? ['Down'] : ['Down','Up'],mode)
    assert.equal(item.pressed,kept,mode)
    root.showCursor = true
    control.SetVisible(true)
    control.SetSizeDelta(160,80)
    pointer(session,'up',75,105)
    assert.deepEqual(events,kept ? ['Down','Up','Click'] : ['Down','Up'],mode)
  }
})

test('Lua row binding during a scroll cannot leave a hidden viewport in charge of the next move', t => {
  const { session, control, runtime } = gridFixture(t)
  runtime.mountScript({ path:'hide-while-scrolling', control, source:`
    function OnStart()
      script.object:RefreshItems(60,function(row,index)
        if index>=10 then script.object:SetVisible(false) end
      end)
    end` })
  pointer(session,'down',75,105)
  pointer(session,'move',75,140)
  assert.equal(control.visible,false)
  const progress = control.scrollProgress
  control.SetVisible(true)
  pointer(session,'move',75,175)
  assert.equal(control.scrollProgress,progress)
  pointer(session,'up',75,175)
})

test('invalidating a scroll capture on hover exit cannot start a row drag or a return click', t => {
  const { session, control } = gridFixture(t)
  const item = control._gridItems[0], events = []
  for (const type of ['Down','Up','BeginDrag','Drag','EndDrag','Click']) {
    item.AddCursorEventListener('Cursor'+type, () => events.push(type))
  }
  item.AddCursorEventListener('CursorExit', () => { control.raycastTarget = false })
  assert.equal(pointer(session,'down',75,105),item)
  pointer(session,'move',145,105)
  control.raycastTarget = true
  pointer(session,'up',75,105)
  assert.deepEqual(events,['Down','Up'])
  assert.equal(item.pressed,false)
  pointer(session,'click',75,105)
  assert.deepEqual(events,['Down','Up','Down','Up','Click'])
})

test('grid refresh during Up cannot deliver the pending Click to the new binding', t => {
  const { session, control } = gridFixture(t)
  const item = control._gridItems[0], events = []
  item.AddCursorEventListener('CursorUp', () => {
    events.push(`up:${item.name}`)
    if (item.name==='item-0') control.RefreshItems(10,(row,i) => { row.name=`after-${i}` })
  })
  item.AddCursorEventListener('CursorClick', () => events.push(`click:${item.name}`))
  pointer(session,'click',75,105)
  pointer(session,'click',75,105)
  assert.deepEqual(events,['up:item-0','up:after-0','click:after-0'])
})

test('HIT74: image masks clip child cursor hits by rectangle, independent of inversion and alpha', t => {
  const { control, session } = fixture(t, {kind:'image', imageId:100002, sizeDeltaX:100, sizeDeltaY:100,
    children:[{kind:'cursor',name:'hit',active:true,sizeDeltaX:194,sizeDeltaY:120}]})
  const sample = () => [[0,0],[41,41],[85,0]].map(([x,y]) => hitPlayControl(session,120+x,80+y)?.name==='hit')
  assert.deepEqual(sample(),[true,true,true])
  control.enableMask=true
  assert.deepEqual(sample(),[true,true,false])
  control.reverseMaskArea=true
  assert.deepEqual(sample(),[true,true,false])
  control.enableMask=false
  control.children[0].SetSizeDelta(194,80)
  control.children[0].localRotationZ=45
  assert.deepEqual(sample(),[true,true,false])
})

test('container click barrier blocks only inside its transformed area and lets its own children receive clicks', t => {
  const { runtime, session, control } = fixture(t, { kind: 'cursor' })
  const overlay = runtime.addRoot({ kind: 'container', active: true, disableCursorEventPassthrough: true, sizeDeltaX: 60, sizeDeltaY: 60,
    children: [{ kind: 'cursor', active: true, sizeDeltaX: 10, sizeDeltaY: 10 }] })
  assert.equal(hitPlayControl(session, 120, 80), overlay.children[0])
  assert.equal(hitPlayControl(session, 140, 80), overlay)
  assert.equal(hitPlayControl(session, 170, 80), control)
  overlay.SetVisible(false)
  assert.equal(hitPlayControl(session, 140, 80), control)
})

test('flattened Pixi path clips grid descendants and releases viewport masks', async t => {
  const { session } = gridFixture(t)
  const renderer = pixiScene(t)
  await renderer.render(paintList(session), 240, 160)
  const images = [...renderer.nodes.values()].filter(n => n.__sceneItem.kind === 'image')
  assert.equal(images.length, 10)
  assert.ok(images.every(n => n.mask), 'flattened descendants inherit the viewport clip')
  const context = images[0].__viewportClip.context
  pointer(session, 'wheel', 120, 80, { deltaY: 30 })
  await renderer.render(paintList(session), 240, 160)
  assert.equal(context.destroyed, true)
})
