import { test } from 'node:test'
import assert from 'node:assert/strict'
import protobuf from 'protobufjs'
import { createStudio } from '../index.js'
import { decodeRootObject, encodeGiaEnvelope } from '../gia/codec.js'
import { decodeServerGraph, graphBuilder, source } from '../gia/server-graph.js'

// Independent projection of gia.proto (only the fields observed by these tests).
const wire = protobuf.parse(`syntax = "proto3";
message Root { Unit graph = 1; }
message Unit { int32 which = 5; Outer wrapper = 13; }
message Outer { message Inner { Graph graph = 1; } Inner inner = 1; }
message Graph { Id id = 1; repeated Node nodes = 3; }
message Id { int32 class = 1; int32 type = 2; int32 kind = 3; int32 nodeId = 5; }
message Node { int32 index = 1; Id generic = 2; Id concrete = 3; repeated Pin pins = 4; int32 version = 9; }
message Slot { int32 kind = 1; int32 index = 2; }
message Link { int32 id = 1; Slot slot = 2; }
message Pin { Slot slot = 1; Value value = 3; int32 type = 4; repeated Link links = 5; Slot exec = 6; }
message Value { message Text { string val = 1; } message Bool { int32 val = 1; }
  message Concrete { int32 index = 1; Value inner = 2; }
  Bool asset = 101; Bool integer = 102; Text text = 105; Bool flag = 106; Concrete concrete = 110; }
`).root
const pin = (n, kind, index) => n.pins.find(p => p.slot.kind === kind && p.slot.index === index)
const link = (n, kind, index) => pin(n, kind, index).links[0]
const write = (name, value, entityType = 'Level') => ({ kind: 'setCustomVariable', entityType, name, value })
function decode(result) {
  const bytes = Buffer.from(result.data, 'base64')
  assert.equal(bytes.readUInt32BE(16), bytes.length - 24)
  const unit = wire.lookupType('Root').decode(bytes.subarray(20, -4)).graph
  assert.equal(unit.which, 9)
  return unit.wrapper.inner.graph
}

test('entity graph export scopes rules, guards changed names, preserves typed connections and notification slot 4', () => {
  const studio = createStudio()
  studio.patch({ op: 'setServerLogic', logic: {
    variables: { defs: [{ entityType: 'Level', name: 'Phase', type: 'String' }] },
    rules: [
      { id: 'init', entityType: 'Level', event: 'entityCreated', actions: [write('Phase', 'ready')] },
      { id: 'watch', entityType: 'Level', event: 'customVariableChanged', name: 'Phase',
        actions: [{ ...write('Previous', { fromEvent: 'before' }), notify: false }, write('Next', { fromEvent: 'after' })] },
      { id: 'other', entityType: 'PlayerSelf', event: 'entityCreated', actions: [write('Score', 1, 'PlayerSelf')] },
      { id: 'disabled', enabled: false, signalName: 'NoBinding', actions: [write('Score', 1)] },
    ],
  } })
  const before = studio.archiveData()
  const format = 'gia-server'
  const { rows, revision } = studio.exportChoices({ format })
  assert.deepEqual(rows.map(r => r.ruleIds), [['init', 'watch'], ['other']])
  assert.throws(() => studio.exportData(format), /监听实体/)
  const opts = { format, entityType: 'Level', expectedRevision: revision, graphId: 1073741904 }
  assert.equal(studio.exportPreview(opts).selection.ruleCount, 2)
  const { id, nodes } = decode(studio.exportData(format, '', opts))
  assert.equal(id.nodeId, opts.graphId)
  const next = (n, i = 0) => nodes.find(x => x.index === link(n, 2, i).id)
  const init = next(nodes.find(n => n.generic.nodeId === 71))
  assert.equal(pin(init, 3, 2).value.concrete.inner.text.val, 'ready')
  const changed = nodes.find(n => n.concrete.nodeId === 37)
  const branch = next(changed)
  assert.equal(branch.generic.nodeId, 2)
  const equal = nodes.find(n => n.index === link(branch, 3, 0).id)
  assert.equal(pin(equal, 3, 1).value.concrete.inner.text.val, 'Phase')
  assert.equal(link(equal, 3, 0).slot.index, 2)
  const first = next(branch), last = next(first)
  assert.deepEqual([first, last].map(n => [n.concrete.nodeId, link(n, 3, 2).id, link(n, 3, 2).slot.index, pin(n, 3, 4).value.flag.val]),
    [[23, changed.index, 3, 0], [23, changed.index, 4, 1]])
  assert.deepEqual(studio.archiveData(), before)
  assert.throws(() => studio.exportData(format, '', { ...opts, expectedRevision: revision - 1 }), /revision conflict/)
})

test('7.3 mirror requests preserve bounds, pass friend credentials through native pins and filter callback names', () => {
  const studio = createStudio()
  const mirrorCenter = { players: [{ credential: 'trial-secret', seat: 1 }], templates: [
    { id: 1, name: 'Scores', entries: [], mirrors: [{ key: 7, credential: 'trial-secret', rows: {} }] },
  ], activeTemplateId: 1 }
  const read = (name, index) => ({ fromVariable: { entityType: 'Level', name, ...(index === undefined ? {} : { index }) } })
  const start = { id: 'start', entityType: 'Level', event: 'entityCreated', actions: [
    write('Owner', { fromPlayer: { entityType: 'Player1', field: 'credential' } }),
    { kind: 'requestMirrors', mode: 'random', count: 2, eventName: 'Random' },
    { kind: 'requestMirrors', mode: 'range', min: -3, max: 21, count: 4, eventName: 'Range' },
    { kind: 'requestFriendCredentials', to: 'trial-secret', eventName: 'Friends' },
  ] }
  const friends = { id: 'friends', entityType: 'Level', event: 'friendCredentialsReceived', eventName: 'Friends', actions: [
    { kind: 'requestMirrors', mode: 'players', credentials: { fromResult: 'credentials' }, eventName: 'ByPlayer' },
    { kind: 'requestPlayerNicknames', credentials: { fromResult: 'credentials' }, eventName: 'Names' },
    write('Friends', { fromResult: 'credentials' }),
    write('First', { fromResult: 'credentials', index: 0 }),
    write('Copy', read('Owner')),
    write('FromList', read('Friends', 0)),
    { kind: 'requestPlayerNicknames', credentials: read('Friends'), eventName: 'SavedNames' },
  ] }
  const received = { id: 'done', entityType: 'Level', event: 'mirrorReceived', eventName: 'Range',
    actions: [write('LastRequest', { fromResult: 'eventName' })] }
  const variables = { defs: [{ entityType: 'Level', name: 'Owner', type: 'PlayerCredential' },
    { entityType: 'Level', name: 'Friends', type: 'PlayerCredentialList' }] }
  studio.patch({ op: 'setServerLogic', logic: { variables, mirrorCenter, rules: [start, friends, received] } })
  const result = studio.exportData('gia-server')
  assert.ok(result.warnings.some(w => w.includes('2_mirror_1') && w.includes('Scores')))
  assert.ok(!Buffer.from(result.data, 'base64').includes('trial-secret'))
  const { nodes } = decode(result)
  const get = id => nodes.find(n => n.generic.nodeId === id)
  assert.equal(link(get(4557), 2, 0).id, get(4558).index)
  assert.deepEqual([0, 1, 2].map(i => pin(get(4558), 3, i).value.integer.val), [-3, 21, 4])
  assert.equal(pin(get(4558), 3, 3).value.text.val, 'Range')
  assert.equal(nodes.find(n => n.index === link(get(4548), 3, 0).id).generic.nodeId, 75)
  assert.equal(get(4560).concrete, null)
  const writes = nodes.filter(n => n.generic.nodeId === 22)
  assert.deepEqual(writes.slice(0, 3).map(n => [n.concrete.nodeId, pin(n, 3, 2).value.concrete.index, link(n, 3, 2).id]), [
    [3806, 23, get(4551).index], [3807, 24, get(4550).index], [3806, 23, get(128).index],
  ])
  assert.equal(get(128).concrete.nodeId, 3924)
  assert.equal(pin(get(128), 3, 0).value.concrete.index, 11)
  const upstream = (n, i) => nodes.find(x => x.index === link(n, 3, i).id)
  assert.equal(upstream(writes[3], 2).concrete.nodeId, 3882)
  assert.equal(upstream(upstream(writes[4], 2), 0).concrete.nodeId, 3883)
  const saved = nodes.find(n => n.generic.nodeId === 4547 && pin(n, 3, 1).value.text.val === 'SavedNames')
  assert.equal(upstream(saved, 0).concrete.nodeId, 3883)
  for (const id of [4559, 4547]) {
    const p = pin(get(id), 3, 0)
    assert.deepEqual([p.type, p.links[0].id, p.links[0].slot.index], [31, get(4550).index, 2])
  }
  const filter = nodes.find(n => n.generic.nodeId === 14 && link(n, 3, 0).id === get(4560).index)
  assert.equal(pin(filter, 3, 1).value.concrete.inner.text.val, 'Range')
  assert.equal(link(writes.at(-1), 3, 2).id, get(4560).index)
  start.actions = [{ ...friends.actions[0], credentials: ['trial-secret'] }]
  studio.patch({ op: 'setServerLogic', logic: { mirrorCenter, rules: [start] } })
  const bySeat = studio.exportData('gia-server')
  assert.ok(!Buffer.from(bySeat.data, 'base64').includes('trial-secret'))
  const bySeatNodes = decode(bySeat).nodes
  const assembled = bySeatNodes.find(n => n.generic.nodeId === 169)
  assert.equal(assembled.concrete.nodeId, 3929)
  assert.equal(assembled.pins.length, 101)
  assert.equal(pin(assembled, 3, 1).value.concrete.index, 11)
  assert.equal(bySeatNodes.find(n => n.index === link(assembled, 3, 1).id).generic.nodeId, 4551)
  delete mirrorCenter.players[0].seat
  studio.patch({ op: 'setServerLogic', logic: { mirrorCenter, rules: [start] } })
  assert.throws(() => studio.exportData('gia-server'), /参局玩家/)
})

test('nickname maps use native credential keys, with typed changes and no trial strings', () => {
  const studio = createStudio(), entityType = 'Level'
  const key = { fromPlayer: { entityType: 'Player1', field: 'credential' } }
  const defs = [{ name: 'Map', type: 'Dict', keyType: 'PlayerCredential', valueType: 'String' },
    { name: 'One', type: 'PlayerCredential' }, { name: 'Many', type: 'PlayerCredentialList' }].map(d => ({ ...d, entityType }))
  const players = [{ credential: 'seat-first', seat: 1 }, { credential: 'seat-second', seat: 2 }]
  const rules = [{ id: 'init', entityType, event: 'entityCreated', actions: [
    { kind: 'requestPlayerNicknames', credentials: players.map(p => p.credential), eventName: 'Who' }] },
  { id: 'names', entityType, event: 'playerNicknamesReceived', eventName: 'Who', actions: [
    write('Map', { fromResult: 'nicknames' }),
    { ...write('Map', { fromVariable: { entityType, name: 'Map', key } }), key, notify: false },
  ] }, ...['One', 'Many'].map(name => ({ id: name, entityType, event: 'customVariableChanged', name,
    actions: [write(`${name}Copy`, name === 'One' ? { fromEvent: 'after' } : { fromVariable: { entityType, name } })] }))]
  studio.patch({ op: 'setServerLogic', logic: { variables: { defs }, mirrorCenter: { players }, rules } })
  const bytes = Buffer.from(studio.exportData('gia-server').data, 'base64')
  assert.ok(!bytes.includes('seat-'))
  const { nodes } = decodeServerGraph(decodeRootObject(bytes).graph[0].serverGraph)
  const get = id => nodes.find(n => n.concrete?.id === id)
  const list = get(3929)
  assert.equal(list.pins[0].value.int.val, 2)
  assert.deepEqual(list.pins.slice(1, 4).map(p => p.links.length), [1, 1, 0])
  assert.equal(list.pins.at(-1).type, 31)
  for (const [id, index] of [[3844, 23], [3845, 24]]) {
    assert.deepEqual(get(id).pins.filter(p => p.a.kind === 4).map(p => [p.a.index, p.value.concrete.index]), [[3, index], [4, index]])
  }
  for (const id of [3827, 3903, 4232, 4178]) {
    const map = get(id).pins.find(p => p.type === 27).value.concrete
    assert.equal(map.index, id < 4000 ? 20 : 0)
    assert.equal(map.structs.toString('base64'), 'IAGiBhAKDgiTTrIGCAgeEAYgASgB')
    assert.equal(map.value.item.server.pair.toString('base64'), 'CB4QBiABKAE=')
  }
  assert.equal(get(3827).pins[2].links[0].id, get(4549).index)
  assert.equal(get(3827).pins[2].links[0].a.index, 2)
  for (const id of [4232, 4178]) {
    const read = nodes.find(n => n.index === get(id).pins[0].links[0].id)
    assert.equal(read.concrete.id, 3903)
    assert.equal(read.pins[1].value.text.val, 'Map')
  }
  assert.equal(get(4178).pins[2].links[0].id, get(4232).index)
  assert.deepEqual(get(4178).pins.slice(0, 3).map(p => p.value.concrete.index), [0, 7, 5])
})

test('notification request requires a target config ID and uses the player graph owner', () => {
  const studio = createStudio()
  studio.patch({ op: 'setServerLogic', logic: {
    variables: { structs: [{ name: 'Mail', fields: [{ name: 'Text', type: 'String' }] }] },
    mirrorCenter: { notificationTemplates: [{ id: 10, name: 'Gift', struct: 'Mail' }] },
    rules: [{ id: 'claim', event: 'entityCreated', entityType: 'PlayerSelf', actions: [
      { kind: 'requestNotifications', configId: 10, to: 'PlayerSelf', eventName: 'Inbox' },
    ] }],
  } })
  assert.throws(() => studio.exportData('gia-server'), /10.*配置 ID/)
  const { nodes } = decode(studio.exportData('gia-server', '', { notificationBindings: { 10: 1073800123 } }))
  const request = nodes.find(n => n.generic.nodeId === 4554)
  assert.equal(link(request, 3, 0).id, nodes.find(n => n.generic.nodeId === 73).index)
  assert.equal(pin(request, 3, 1).value.asset.val, 1073800123)
  assert.equal(pin(request, 3, 2).value.text.val, 'Inbox')
})

test('notification send assembles the mapped content and resolves an unambiguous result config without a fictitious output', () => {
  const sample = graphBuilder(), send = sample.node(4553, null, 0, 0), make = sample.node(102, 102, 0, 0)
  make.generic.kind = make.concrete.kind = 22001
  const info = Buffer.from([24, 1, 162, 6, 2, 8, 101])
  send.usingStruct = [info]
  sample.affiliations.set('send', Buffer.from([10, info.length, ...info]))
  const slot = { kind: 3, index: 2 }
  send.pins.push({ a: slot, b: slot, type: 25, links: [source(make)], value: { class: 10000, set: true,
    concrete: { value: { class: 10001, struct: Buffer.alloc(0), item: { base: 1, server: { type: 25, kind: 1, struct: Buffer.from([8, 101]) } } } } } })
  const id = { class: 1, type: 15, id: 101 }, helper = { class: 23, id: 102 }
  const schema = protobuf.parse(`syntax="proto3"; message Outer { message Body { message Definition {
    message Field { string name=5; int32 wire=502; } int32 id=1; repeated Field members=3; string name=501;
    message Input { string name=1; int32 pin=8; } repeated Input inputs=102;
    message NodeId { message Node { int32 type=2; int32 id=5; } Node node=1; } NodeId nodeId=4;
    message Kind { message Parent { int32 id=1; } Parent assemble=104; } Kind kind=107;
  } Definition def=1; } Body body=1; }`).root.lookupType('Outer')
  const encode = def => schema.encode({ body: { def } }).finish()
  sample.assets.set('mail', { id, which: 29, relatedIds: [helper], structureDef: encode({ id: 101, name: 'Mail', members: [{ name: 'Text', wire: 6 }] }) })
  sample.assets.set('make', { id: helper, which: 12, relatedIds: [id], compositeDef: encode({
    nodeId: { node: { id: 102, type: 20000 } }, kind: { assemble: { id: 101 } }, inputs: [{ name: 'Text', pin: 365 }] }) })
  const studio = createStudio(), entityType = 'PlayerSelf', eventName = 'Sent'
  const action = { kind: 'sendNotification', configId: 10, eventName, from: entityType,
    to: { fromPlayer: { entityType, field: 'credential' } }, contentSource: { makeStruct: { Text: 'Hello' } } }
  function run(actions) {
    studio.patch({ op: 'setServerLogic', logic: {
      variables: { structs: [{ name: 'Mail', fields: [{ name: 'Text', type: 'String' }] }] },
      mirrorCenter: { notificationTemplates: [10, 11].map(id => ({ id, name: `Gift${id}`, struct: 'Mail' })) },
      rules: [{ id: 'result', entityType, event: 'notificationSent', eventName, actions: [write('Config', { fromResult: 'configId' }, entityType)] },
        { id: 'send', entityType, event: 'entityCreated', actions }],
    } })
    return studio.exportData('gia-server', '', { referenceGias: [sample.encode('reference').toString('base64')], notificationBindings: { 10: 1001, 11: 1002 } })
  }
  assert.throws(() => run([action, { ...action, configId: 11 }]), /唯一对应/)
  const root = decodeRootObject(Buffer.from(run([action]).data, 'base64'))
  const g = decodeServerGraph(root.graph[0].serverGraph), find = id => g.nodes.find(n => n.generic.id === id)
  const input = (id, index) => find(id).pins.find(p => p.a.kind === 3 && p.a.index === index)
  assert.equal(input(4553, 0).links[0].id, find(4551).index)
  assert.equal(input(4553, 2).links[0].id, find(102).index)
  assert.equal(input(102, 0).compositePinIndex, 365)
  assert.equal(input(102, 0).value.text.val, 'Hello')
  assert.equal(input(4553, 4).value.id.val, 1001)
  assert.equal(input(22, 2).value.concrete.value.id.val, 1001)
})

function compositeAsset(id, parent, index, fields, type = 20000, assembly = false) {
  const schema = protobuf.parse(`syntax="proto3"; message Outer { message Body { message Def {
    message Pin { string name=1; int32 index=8; } message Id { message Node { int32 type=2; int32 id=5; } Node node=1; }
    message Kind { message Parent { int32 id=1; } Parent assemble=104; Parent split=105; Parent modify=106; }
    Id id=4; repeated Pin inputs=102; repeated Pin outputs=103; Kind kind=107;
  } Def def=1; } Body body=1; }`).root.lookupType('Outer')
  const def = { id: { node: { id: id.id, type } }, kind: { [assembly === 'modify' ? 'modify' : assembly ? 'assemble' : 'split']: { id: parent.id } },
    [assembly ? 'outputs' : 'inputs']: [{ index }], [assembly ? 'inputs' : 'outputs']: fields.map((name, i) => ({ name, index: index + i + 1 })) }
  return { id, which: 12, relatedIds: [parent], compositeDef: schema.encode({ body: { def } }).finish() }
}

test('a send-only reference supplies the basic struct for receiving content and sender credentials', () => {
  const studio = createStudio()
  studio.patch({ op: 'setServerLogic', logic: {
    variables: { structs: [{ name: 'Mail', fields: [{ name: 'Text', type: 'String' }] }] },
    mirrorCenter: { notificationTemplates: [{ id: 10, name: 'Gift', struct: 'Mail' }] },
    rules: [{ id: 'inbox', event: 'notificationsReceived', entityType: 'PlayerSelf', struct: 'Mail', actions: [
      { kind: 'requestPlayerNicknames', credentials: { fromResult: 'senders' }, eventName: 'Names' },
      write('Received', { fromResult: 'count' }, 'PlayerSelf'),
      write('Body', { fromResult: 'contents', index: 1, field: 'Text' }, 'PlayerSelf'),
      { kind: 'sendNotification', configId: 10, from: 'PlayerSelf', to: { fromResult: 'senders', index: 1 },
        contentSource: { fromResult: 'contents', index: 1 }, eventName: 'Forward' },
    ] }],
  } })
  const run = (...referenceGias) => studio.exportData('gia-server', '', { referenceGias, notificationBindings: { 10: 1001 } })
  assert.throws(() => run(), /Mail.*4556/)
  const id = { class: 1, type: 15, id: 101 }, helper = { class: 23, id: 102 }
  const sample = graphBuilder(), sender = sample.node(4553, null, 0, 0)
  const info = Buffer.from([24, 1, 162, 6, 2, 8, 101])
  sender.usingStruct = [info]
  sample.affiliations.set('a', Buffer.from([10, info.length, ...info]))
  const slot = { kind: 3, index: 2 }
  sender.pins.push({ a: slot, b: slot, type: 25, value: { class: 10000, set: true, concrete: { value: {
    class: 10001, struct: Buffer.alloc(0), item: { base: 1, server: { type: 25, kind: 1, struct: Buffer.from([8, 101]) } },
  } } } })
  const def = protobuf.parse(`syntax="proto3"; message Wrap { message Body { message Schema {
    message Field { string name=5; int32 wire=502; } int32 id=1; repeated Field members=3; string name=501;
  } Schema fields=1; } Body body=1; }`).root.lookupType('Wrap')
  const ref = wire => {
    const structureDef = def.encode({ body: { fields: { id: 101, name: 'Mail', members: [{ name: 'Text', wire }] } } }).finish()
    sample.assets.set('def', { id, which: 29, structureDef, relatedIds: [helper] })
    sample.assets.set('helper', compositeAsset(helper, id, 78, ['Text']))
    sample.assets.set('unused', { id: { ...id, id: 103 }, which: 29, structureDef })
    return sample.encode('reference').toString('base64')
  }
  assert.throws(() => run(ref(3)), /成员名称/)
  const root = decodeRootObject(Buffer.from(run(ref(6)).data, 'base64'))
  assert.deepEqual(root.accessories.map(a => a.id.id), [101, 102])
  const graph = decodeServerGraph(root.graph[0].serverGraph)
  assert.equal(graph.affiliations.length, 3)
  assert.deepEqual(graph.nodes[0].usingStruct, [Buffer.from('0a0e08914e10a09c0118f0ab0128cc231801a206020865', 'hex')])
  assert.equal(graph.nodes[0].pins.find(p => p.a.kind === 4 && p.a.index === 4).type, 26)
  assert.equal(graph.nodes[0].concrete, null)
  assert.equal(graph.nodes[1].generic.id, 4547)
  assert.equal(graph.nodes[1].pins[0].links[0].a.index, 5)
  const count = graph.nodes.find(n => n.generic.id === 142)
  assert.equal(count.concrete.id, 3926)
  assert.equal(count.pins[0].links[0].a.index, 5)
  const item = graph.nodes.find(n => n.generic.id === 128)
  assert.equal(item.pins[0].links[0].a.index, 4)
  assert.equal(item.pins[1].value.int.val, 1)
  assert.equal(graph.nodes.find(n => n.generic.id === 102).pins[0].links[0].id, item.index)
  const content = graph.nodes.find(n => n.generic.id === 4553).pins.find(p => p.a.index === 2 && p.a.kind === 3)
  const forwarded = graph.nodes.find(n => n.index === content.links[0].id)
  assert.equal(forwarded.generic.id, 128)
  assert.equal(forwarded.pins[0].links[0].a.index, 4)
  assert.equal(forwarded.pins[1].value.int.val, 1)
})

test('mirror dictionary readers reconnect the current callback, credential index and native split input', () => {
  const sample = graphBuilder()
  const id = { class: 1, type: 15, id: 101 }, template = { class: 1, type: 34, id: 102 }, split = { class: 23, id: 103 }
  const def = protobuf.parse(`syntax="proto3"; message Wrap { message Body { message Fields {
    message Field { message Type { message Sub { int32 id=2; } Sub sub=2; } Type type=1; string name=5; int32 wire=502; int32 index=503; } int32 id=1; repeated Field members=3; string name=501;
  } Fields fields=1; } Body body=1; }`).root.lookupType('Wrap')
  const rowId = { ...id, id: 104 }, rowSplit = { ...split, id: 105 }
  const structureDef = def.encode({ body: { fields: { id: 101, name: 'Ranks', members: [{ name: '主键', wire: 3, index: 1 },
    { name: 'Rows', index: 2, wire: 26, type: { sub: { id: 104 } } }] } } }).finish()
  sample.assets.set('def', { id, which: 29, structureDef, relatedIds: [template, split] })
  sample.assets.set('template', { id: template, which: 71, relatedIds: [rowId], mirrorTemplate: Buffer.from([10, 9, 18, 7, 178, 31, 4, 8, 2, 24, 3]) })
  sample.assets.set('row', { id: rowId, which: 37, relatedIds: [rowSplit], structureDef: def.encode({ body: { fields: {
    id: 104, name: 'Record', members: [{ name: 'Score', wire: 3, index: 1 }] } } }).finish() })
  sample.assets.set('rowSplit', compositeAsset(rowSplit, rowId, 400, ['Score']))
  sample.assets.set('split', compositeAsset(split, id, 423, ['主键', 'Rows'], 20001))
  // The reference contains the asset definitions only, no prewired queries or callbacks.
  sample.direct.set('mirror', id)
  const studio = createStudio()
  studio.patch({ op: 'setServerLogic', logic: {
    variables: { saveStructs: [{ name: 'Record', fields: [{ name: 'Score', type: 'Int' }] }] },
    mirrorCenter: { templates: [{ id: 1, name: 'Ranks', entries: [{ index: 2, name: 'Rows', struct: 'Record', maxRows: 3 }], mirrors: [] }], activeTemplateId: 1 },
    rules: [{ id: 'read', entityType: 'Level', event: 'mirrorReceived', eventName: 'Request', actions: [
      write('Count', { fromResult: 'count' }), write('Primary', { fromResult: 'mirrors', index: 1, field: 'key' }),
      write('Points', { fromResult: 'mirrors', index: 0, entry: 2, row: 2, field: 'Score' }),
    ] }],
  } })
  const run = () => studio.exportData('gia-server', '', { referenceGias: [sample.encode('reference').toString('base64')] })
  assert.throws(run, /服务端拆分结构体/)
  sample.assets.set('split', compositeAsset(split, id, 423, ['主键', 'Rows']))
  const root = decodeRootObject(Buffer.from(run().data, 'base64'))
  const g = decodeServerGraph(root.graph[0].serverGraph)
  const find = id => g.nodes.find(n => n.generic.id === id)
  const upstream = (n, i) => g.nodes.find(m => m.index === n.pins.find(p => p.a.kind === 3 && p.a.index === i).links[0].id)
  assert.equal(g.affiliations.length, 5)
  for (const id of [1648, 1158, 1508]) assert.equal(upstream(find(id), 0), find(4560))
  assert.equal(upstream(find(1158), 1), find(128))
  assert.equal(upstream(find(128), 0), find(1508))
  assert.equal(find(128).pins[1].value.int.val, 1)
  assert.equal(upstream(find(103), 0), find(1158))
  assert.equal(find(103).pins[0].compositePinIndex, 423)
  const writes = g.nodes.filter(n => n.generic.id === 22)
  assert.equal(upstream(writes[1], 2), find(103))
  assert.equal(upstream(writes[2], 2), find(105))
  const row = upstream(find(105), 0)
  assert.equal(row.pins[0].links[0].a.index, 1)
  assert.equal(row.pins[1].value.int.val, 2)
  assert.equal(upstream(row, 0).generic.id, 103)
  const logic = studio.get().serverLogic
  logic.rules = [{ id: 'request', event: 'entityCreated', entityType: 'Level', actions: [
    { kind: 'requestMirrors', mode: 'random', count: 1, eventName: 'Request' },
  ] }]
  studio.patch({ op: 'setServerLogic', logic })
  const request = decodeRootObject(Buffer.from(run().data, 'base64'))
  assert.deepEqual(request.graph[0].relatedIds, [id])
  assert.equal(request.accessories.length, 5)
  assert.deepEqual(decodeServerGraph(request.graph[0].serverGraph).nodes.map(n => n.generic.id), [71, 4557])
  const assemble = { class: 23, id: 106 }, rowMake = { class: 23, id: 107 }
  sample.assets.get('def').relatedIds.push(assemble)
  sample.assets.get('row').relatedIds.push(rowMake)
  sample.assets.set('make', compositeAsset(assemble, id, 419, ['主键', 'Rows'], 20000, true))
  sample.assets.set('rowMake', compositeAsset(rowMake, rowId, 397, ['Score'], 20000, true))
  const entityType = 'PlayerSelf', name = '2_mirror_1'
  logic.rules = [{ id: 'init', entityType, event: 'entityCreated', actions: [write(name, { 主键: 17, Rows: [{ Score: 42 }] }, entityType)] },
    { id: 'copy', entityType, event: 'mirrorReceived', eventName: 'Copy', actions: [
      write(name, { fromResult: 'mirrors', index: 0 }, entityType),
      write(name, { makeStruct: { 主键: 18, Rows: { fromResult: 'mirrors', index: 0, entry: 2 } } }, entityType),
    ] }]
  studio.patch({ op: 'setServerLogic', logic })
  const written = decodeServerGraph(decodeRootObject(Buffer.from(run().data, 'base64')).graph[0].serverGraph)
  const [init, copy, partial] = written.nodes.filter(n => n.generic.id === 22)
  assert.equal(init.concrete, null)
  assert.equal(init.pins[2].value.concrete.index, 21)
  const parent = (node, i) => written.nodes.find(n => n.index === node.pins.find(p => p.a.kind === 3 && p.a.index === i).links[0].id)
  const list = parent(parent(init, 2), 1)
  assert.equal(parent(init, 2).pins[0].value.int.val, 17)
  assert.equal(list.generic.id, 169)
  assert.equal(list.pins.length, 101)
  assert.equal(parent(list, 1).pins[0].value.int.val, 42)
  assert.equal(parent(copy, 2).generic.id, 1158)
  const rebuilt = parent(partial, 2)
  assert.equal(rebuilt.pins[0].value.int.val, 18)
  assert.equal(parent(rebuilt, 1).generic.id, split.id)
  assert.equal(rebuilt.pins[1].links[0].a.index, 1)
  const primary = { fromVariable: { entityType, name, field: '主键' } }
  logic.rules[0].actions.push({ kind: 'modifyStruct', entityType, name, field: '主键', value: primary },
    write('ReadKey', primary, entityType))
  studio.patch({ op: 'setServerLogic', logic })
  assert.throws(run, /服务端修改结构体/)
  const modify = { ...split, id: 108 }
  sample.assets.get('def').relatedIds.push(modify)
  sample.assets.set('modify', compositeAsset(modify, id, 427,
    ['Ranks', '修改对象', '主键', '是否设置_主键', 'Rows', '是否设置_Rows'], 20000, 'modify'))
  const local = decodeServerGraph(decodeRootObject(Buffer.from(run().data, 'base64')).graph[0].serverGraph)
  const change = local.nodes.find(n => n.generic.id === modify.id)
  assert.deepEqual(change.pins.filter(p => p.a.kind === 3).map(p => [p.a.index, p.b.index, p.compositePinIndex]),
    [[0, 0, 428], [2, 1, 430], [3, 2, 431]])
  assert.equal(change.pins[1].value, null)
  assert.equal(change.pins[2].value.bool.val, 1)
  const inputNode = (node, i) => local.nodes.find(n => n.index === node.pins[i].links[0].id)
  const read = inputNode(change, 0)
  assert.equal(read.generic.id, 50)
  assert.equal(read.pins[1].value.text.val, name)
  assert.equal(read.pins[2].value.concrete.index, 21)
  assert.equal(inputNode(change, 1).generic.id, split.id)
  assert.equal(inputNode(inputNode(change, 1), 0), read)
  const next = local.nodes.find(n => n.index === change.pins.find(p => p.a.kind === 2).links[0].id)
  assert.equal(next.pins[1].value.text.val, 'ReadKey')
  assert.equal(inputNode(next, 2).generic.id, split.id)
  logic.rules[0].actions[0].value.Rows = Array.from({ length: 4 }, () => ({ Score: 1 }))
  studio.patch({ op: 'setServerLogic', logic })
  assert.throws(run, /最多 3 行/)
})

function reference(monitorId, type = 3) {
  const nodes = [monitorId, 1610612701].map((nodeId, i) => ({ index: i + 1, version: i,
    concrete: { class: 10001, type: 20000, kind: 22001, nodeId }, pins: [
      { slot: { kind: 5 }, exec: { kind: 5 + i, index: 1 }, value: { text: { val: 'Echo' } } },
      { slot: i ? { kind: 3, index: 1 } : { kind: 4, index: 3 }, type },
    ] }))
  const serverGraph = wire.lookupType('Outer').encode({ inner: { graph: { nodes } } }).finish()
  return encodeGiaEnvelope({ graph: [{ which: 9, id: { class: 5, id: 1020000010 }, serverGraph }] }).toString('base64')
}

test('same-name monitor and Lua downlink bind independently; broadcast continues on loop exit only', () => {
  const studio = createStudio()
  studio.patch({ op: 'setServerLogic', logic: {
    signalSchemas: [{ name: 'Echo', params: [{ name: 'score', type: 'Int' }] }],
    rules: [{ id: 'relay', signalName: 'Echo', actions: [
      { kind: 'sendClientScriptSignal', target: 'AllPlayers', signalName: 'Echo', params: [{ fromSignalParam: 'score' }] },
      write('Done', true),
    ] }],
  } })
  const run = (...referenceGias) => studio.exportData('gia-server', '', { referenceGias })
  assert.throws(() => run(), /relay.*监听:Echo/)
  assert.throws(() => run(reference(300001)), /relay.*监听:Echo/)
  assert.throws(() => run(reference(1610612700, 6)), /参数 1/)
  assert.throws(() => run(reference(1610612700), reference(1610612702)), /冲突/)
  const { nodes } = decode(run(reference(1610612700)))
  const byId = id => nodes.find(n => n.concrete.nodeId === id)
  const monitor = byId(1610612700), loop = byId(510), send = byId(1610612701)
  assert.equal(link(monitor, 2, 0).id, loop.index)
  assert.equal(link(loop, 3, 0).id, byId(248).index)
  assert.equal(link(loop, 2, 0).id, send.index)
  assert.equal(link(loop, 2, 1).id, byId(28).index)
  assert.equal(link(send, 3, 0).id, loop.index)
  assert.equal(link(send, 3, 1).id, monitor.index)
  assert.equal(link(send, 3, 1).slot.index, 3)
  assert.equal(pin(send, 5, 0).exec.kind, 6)
  assert.equal(send.version, 1)
})
