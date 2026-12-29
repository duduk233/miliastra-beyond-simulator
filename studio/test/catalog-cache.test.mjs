import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CatalogCache } from '../host/catalog-cache.js'

async function fixture(t) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'qxqy-catalog-'))
  t.after(() => rm(cacheDir, { recursive: true, force: true }))
  const url = 'https://example.test/assets/data.json'
  return (fetch, options) => new CatalogCache({ cacheDir, url, parse: json => json.items, fetch, ...options })
}

const reply = id => Response.json({ items: [{ id }] }, { headers: { etag: '"v1"' } })

test('concurrent hosts share one cold lookup, and a running host sees another host’s manual refresh', async t => {
  const store = await fixture(t)
  let requests = 0
  const fetch = async (_url, init) => {
    assert.equal(init.redirect, 'error')
    return reply(++requests)
  }
  const a = store(fetch), b = store(fetch)
  const loads = await Promise.all([a.resolve(), a.resolve(), b.resolve()])
  for (const rows of loads) assert.deepEqual(rows, [{ id: 1 }])
  assert.equal(requests, 1)
  await b.resolve({ force: true })
  assert.deepEqual(await a.resolve({ ids: [2] }), [{ id: 2 }])
  assert.equal(requests, 2)
})

test('stale hits stay local, misses revalidate by ETag, and 304 renews the window across restart', async t => {
  const store = await fixture(t)
  const seed = store(() => reply(1))
  await seed.resolve()
  const envelope = JSON.parse(await readFile(seed.file, 'utf8'))
  envelope.fetchedAt -= 13 * 3600_000
  await writeFile(seed.file, JSON.stringify(envelope))
  const checks = []
  const fetch = async (_url, { headers }) => {
    checks.push(headers['if-none-match'])
    return new Response(null, { status: 304 })
  }
  const live = store(fetch)
  assert.deepEqual(await live.resolve({ ids: [1] }), [{ id: 1 }])
  assert.deepEqual(checks, [])
  assert.deepEqual(await live.resolve({ ids: [2] }), [{ id: 1 }])
  await store(fetch).resolve({ ids: [3] })
  assert.deepEqual(checks, ['"v1"'])
})

test('a catalog refresh that times out while reading disk never starts a late fetch or replaces the verified copy', async t => {
  const store = await fixture(t)
  await store(() => reply(1)).resolve()
  const fetch = t.mock.fn(() => reply(2))
  const slow = store(fetch, { timeout: 50 })
  const read = slow.cached.bind(slow)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(slow, 'cached', async (...args) => {
    const entry = await read(...args)
    t.mock.timers.tick(51)
    return entry
  })
  await assert.rejects(slow.resolve({ force: true }), /abort/i)
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(await store(fetch).resolve(), [{ id: 1 }])
  assert.deepEqual(await store(fetch).resolve({ force: true }), [{ id: 2 }])
})

test('offline, invalid, redirected and oversized updates leave the last verified copy usable', async t => {
  const store = await fixture(t)
  let requests = 0
  const offline = () => { requests++; throw new Error('offline') }
  const empty = store(offline)
  assert.deepEqual(await empty.resolve(), [])
  assert.deepEqual(await empty.resolve(), [])
  assert.equal(requests, 1)
  await store(() => reply(1)).resolve()
  for (const response of [new Response('oops'), Response.json({ items: [] }), reply('2'),
    Response.json({ items: [{ id: 2 }, { id: 2 }] }), new Response(null, { status: 302 }),
    new Response(' '.repeat(100) + '{"items":[{"id":2}]}'), new Response('{}', { headers: { 'content-length': '999' } })]) {
    const cache = store(() => response, { maxBytes: 100 })
    await assert.rejects(cache.resolve({ force: true }))
  }
  const slow = store((_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }), { timeout: 50 })
  await assert.rejects(slow.resolve({ force: true }), /abort/i)
  assert.deepEqual(await store(offline).resolve(), [{ id: 1 }])
  await writeFile(slow.file, '{broken')
  assert.deepEqual(await store(offline).resolve(), [])
})
