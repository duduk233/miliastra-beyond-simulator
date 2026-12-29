import test from 'node:test'
import assert from 'node:assert/strict'
import { createStudio } from '../index.js'
import { agentTools } from '../agent-tools.js'

const client = 'client-control-template', server = 'server-control-template'

test('all tool hosts advertise the same batch parameters and expose filters in both query forms', () => {
  for (const host of ['mcp', 'web', 'dsh']) {
    const tools = agentTools(host)
    const schema = name => tools.find(tool => tool.name === `qxqy_studio_${name}`).inputSchema.properties
    const { handle, assetType, ...filters } = schema('query')
    const batch = schema('batch')
    assert.equal(filters.parentId.type, 'string')
    assert.deepEqual(batch.query.properties, filters)
    const properties = batch.ops.items.properties
    assert.ok(properties.op.enum.includes('pick'))
    assert.equal(properties.op.enum.includes('addScript'), false)
    assert.equal(properties.op.enum.includes('newAsset'), false)
    for (const [key, spec] of Object.entries(properties)) {
      if (key !== 'op' && key !== 'as') assert.deepEqual(spec, schema('patch').op.properties[key])
    }
  }
})

test('a batch can inspect direct children and pick from the proposed layout without changing the live selection', () => {
  const s = createStudio()
  const before = s.patch({ op: 'selectAsset', assetType: client })
  const input = { assetType: client, expectedRevision: before.version, ops: [
    { op: 'addTemplate', kind: 'container', as: 'panel' },
    { op: 'add', parentId: '$panel', kind: 'container', as: 'row' },
    { op: 'add', parentId: '$row', kind: 'image', as: 'nested' },
    { op: 'select', id: '$panel' },
    { op: 'pick', x: 800, y: 450 },
  ], query: { parentId: '$panel' } }
  const preview = s.batch({ ...input, dryRun: true })
  const [panel, row, nested] = preview.created
  assert.deepEqual(preview.query.rows.map(item => item.id), [row.id])
  assert.equal(preview.query.selectedId, nested.id)
  assert.deepEqual(s.get(), before)
  assert.throws(() => s.batch({ ...input, query: { parentId: 'invalid' } }), /unknown parentId/)
  assert.throws(() => s.batch({ ...input, ops: [...input.ops, { op: 'pick', y: 0 }] }), /step 6.*x/)
  const after = s.batch(input)
  assert.equal(after.selectedId, nested.id)
  assert.deepEqual(after.query.rows, s.query({ parentId: panel.id }).rows)
  assert.deepEqual(s.query({ underId: panel.id }).rows.map(item => item.id), [row.id, nested.id])
  assert.equal(s.query({ parentId: panel.id, kind: 'image' }).total, 0)
  assert.deepEqual(s.patch({ op: 'undo', expectedRevision: after.version }).root, before.root)
})

test('query pages static controls in tree order and inspects an inactive template without selecting it', () => {
  const s = createStudio()
  const before = s.archiveData()
  const all = s.query({ assetType: client })
  const other = all.rows.find(row => !row.parentId && row.id !== all.selectedId)
  const result = s.query({ assetType: client, guid: other.guid, inspect: true })
  assert.equal(result.activeAssetType, server)
  assert.equal(result.activeVersion, before.assets.server.version)
  assert.equal(result.assetType, client)
  assert.equal(result.selectedId, all.selectedId)
  assert.equal(result.inspector.id, other.id)
  assert.equal(result.box.id, other.id)
  assert.deepEqual(result.rows, [other])
  const first = s.query({ limit: 1, inspect: true })
  assert.equal(first.nextOffset, 1)
  assert.equal(first.inspector, undefined)
  assert.ok(first.hint)
  const more = s.query({ offset: first.nextOffset })
  assert.equal(more.nextOffset, null)
  assert.equal(more.rows.length, first.total - 1)
  assert.deepEqual(s.query({ underId: first.rows[0].id }).rows, more.rows)
  assert.deepEqual(s.query({ underId: first.rows[0].id, id: first.rows[0].id }).rows, [])
  for (const input of [{ offset: -1 }, { limit: 0 }, { limit: 51 }, { kind: 'other' }, { underId: 'unknown' },
    { name: ' ' }, { guid: '23' }, { inspect: 'false' }, { assetType: 'client' }]) assert.throws(() => s.query(input))
  assert.deepEqual(s.archiveData(), before)
  const selected = s.patch({ op: 'selectAsset', assetType: client })
  assert.deepEqual(all.rows.map(row => row.id), selected.tree.map(row => row.id))
  const actual = s.patch({ op: 'select', id: other.id })
  assert.deepEqual(result.inspector, actual.inspector)
  assert.deepEqual(result.box, actual.boxes.find(box => box.id === other.id))
})

test('batch previews and commits a layout with aliases, literal text and ordered sibling edits; undo/redo are atomic', () => {
  const s = createStudio()
  const before = s.patch({ op: 'selectAsset', assetType: client })
  const ops = [
    { op: 'addTemplate', kind: 'container', as: 'panel', name: 'Menu' },
    { op: 'add', parentId: '$panel', kind: 'textbox', as: 'title', name: 'Menu TITLE' },
    { op: 'set', id: '$title', key: 'text', value: '$panel: Start' },
    { op: 'add', parentId: '$panel', kind: 'image', as: 'icon' },
    { op: 'moveSibling', id: '$icon', direction: 'up' },
    { op: 'add', parentId: '$icon', kind: 'textbox', as: 'counter' },
    { op: 'reparent', id: '$counter', parentId: '$panel' },
    { op: 'setRects', rows: [{ id: '$title', values: { width: 205, height: 42 } }, { id: '$panel', values: { width: 400 } }] },
    { op: 'select', id: '$panel' },
  ]
  const request = { assetType: client, expectedRevision: before.version, ops, query: { id: '$title', inspect: true } }
  const preview = s.batch({ ...request, dryRun: true })
  assert.equal(preview.version, before.version)
  assert.equal(preview.selectedId, before.selectedId)
  assert.equal(preview.query.box.width, 205)
  assert.equal(preview.query.selectedId, preview.created[0].id)
  assert.deepEqual(s.get(), before)
  const receipt = s.batch(request)
  assert.equal(receipt.version, before.version + 1)
  assert.equal(receipt.changed, true)
  assert.deepEqual(receipt.created, preview.created)
  const [panel, title, icon, counter] = receipt.created
  assert.deepEqual(s.query({ underId: panel.id }).rows.map(row => row.id), [icon.id, title.id, counter.id])
  const match = s.query({ name: 'Title', text: 'START', kind: 'textbox', underId: panel.id, inspect: true })
  assert.equal(match.total, 1)
  assert.equal(match.rows[0].text, '$panel: Start')
  assert.deepEqual([match.box.id, match.box.width, match.box.height], [title.id, 205, 42])
  assert.equal(match.selectedId, panel.id)
  assert.deepEqual(receipt.query.inspector, match.inspector)
  assert.deepEqual(receipt.query.box, preview.query.box)
  const undo = s.patch({ op: 'undo', expectedRevision: receipt.version })
  assert.deepEqual(undo.root, before.root)
  assert.equal(undo.editHistory.canUndo, false)
  assert.equal(undo.editHistory.canRedo, true)
  assert.throws(() => s.batch(request), /revision conflict/)
  s.patch({ op: 'redo', expectedRevision: undo.version })
  assert.equal(s.query({ id: title.id }).total, 1)
})

test('invalid batches keep the project, selection, dirty hash and redo branch intact', () => {
  const s = createStudio()
  s.patch({ op: 'renameSave', name: 'Branch' })
  const original = s.patch({ op: 'undo' })
  const hash = s.contentHash()
  const parentId = original.tree.find(row => row.kind === 'container').id
  const add = { op: 'add', kind: 'button', parentId, as: 'ok' }
  const batch = (ops, options) => s.batch({ assetType: server, expectedRevision: original.version, ops, ...options })
  for (const step of [null, { op: 'remove' }, { op: 'remove', id: 'absent' }, { op: 'add', kind: 'image' }, add,
    { op: 'set', id: '$ok', key: 'text', value: 'wrong kind' }, { op: 'set', id: '$ok', key: 'name' },
    { op: 'set', id: '$ok', key: 'defaultChildId', value: parentId }, { op: 'setRects', rows: [{ id: '$ok', values: {} }] },
    { op: 'set', id: '$ok', key: 'width', value: -1 }, { op: 'moveSibling', id: '$ok', direction: 'left' },
    { op: 'add', parentId: '$absent', kind: 'image' }, { op: 'remove', id: '$ok', expectedRevision: 1 },
    { op: 'undo' }, { op: 'selectAsset', assetType: client }, { op: 'addScript', path: 'file.lua' }, { op: 'batch' }]) {
    assert.throws(() => batch([add, step]), /batch step 2/)
  }
  assert.throws(() => batch([]), /ops/)
  assert.throws(() => batch(Array(101).fill(add)), /ops/)
  assert.throws(() => batch([add], { dryRun: 'true' }), /dryRun/)
  assert.throws(() => batch([add], { assetType: client }), /asset conflict/)
  assert.throws(() => batch([add], { expectedRevision: undefined }), /expectedRevision/)
  assert.throws(() => batch([add], { expectedRevision: 0 }), /revision conflict/)
  assert.throws(() => batch([add], { query: { id: '$typo' } }), /unknown control reference/)
  assert.throws(() => batch([add], { query: { limit: 0 } }), /limit/)
  assert.equal(s.contentHash(), hash)
  assert.deepEqual(s.get(), original)
  const unchanged = batch([{ op: 'set', id: parentId, key: 'name', value: original.tree.find(row => row.id === parentId).name }])
  assert.equal(unchanged.changed, false)
  assert.equal(s.get().editHistory.canRedo, true)
  assert.equal(s.patch({ op: 'redo' }).save.name, 'Branch')
})

test('existing dollar-prefixed IDs are addressable, and an alias cannot redirect them', () => {
  const seed = createStudio().archiveData()
  seed.assets.server.root.children[0].id = '$host'
  const s = createStudio(seed)
  const { version, assetType } = s.query()
  const add = { op: 'add', kind: 'image', parentId: '$host' }
  const batch = as => s.batch({ assetType, expectedRevision: version, ops: [{ ...add, as }], query: { underId: '$host', kind: 'image' } })
  assert.throws(() => batch('host'), /alias/)
  const receipt = batch('newImage')
  assert.ok(receipt.query.rows.some(row => row.id === receipt.created[0].id && row.parentId === '$host'))
})

test('removing a subtree previews and detaches only its own mounts, including when assets share IDs', () => {
  const s = createStudio()
  const id = 'n2'
  for (const controlAsset of [server, client]) s.patch({ op: 'addScript', path: `${controlAsset}.lua`, controlId: id, controlAsset })
  const original = s.patch({ op: 'selectAsset', assetType: client })
  const template = original.tree.find(row => row.id === id).templateId
  const input = { assetType: client, expectedRevision: original.version, ops: [
    { op: 'remove', id: template }, { op: 'addTemplate', kind: 'container', name: 'Replacement' },
  ] }
  const preview = s.batch({ ...input, dryRun: true })
  assert.deepEqual(preview.detachedScriptIds, [original.scripts[1].id])
  assert.equal(preview.removedCount, original.tree.filter(row => row.templateId === template).length)
  assert.deepEqual(s.get(), original)
  const receipt = s.batch(input)
  assert.deepEqual(receipt.detachedScriptIds, preview.detachedScriptIds)
  assert.ok(!original.scripts.some(row => row.guid === receipt.created[0].guid))
  assert.deepEqual(s.get().scripts.map(row => row.mounted), [true, false])
  assert.deepEqual(s.patch({ op: 'undo' }).scripts, original.scripts)
})
