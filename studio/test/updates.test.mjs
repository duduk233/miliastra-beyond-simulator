import test from 'node:test'
import assert from 'node:assert/strict'
import { createUpdateChecker } from '../host/updates.js'

const packageName = 'dsh-plugin-beyond-simulator'
const currentVersion = '2.9.0'
const metadata = (name = packageName, version = '2.10.0') => ({
  name, version, dist: { tarball: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz` },
})

test('updates use each product’s npm latest tag and matching registry tarball', async () => {
  for (const name of [packageName, 'beyond-simulator-web']) {
    const check = createUpdateChecker({ packageName: name, currentVersion, fetch: async url => {
      assert.equal(url, `https://registry.npmjs.org/${name}/latest`)
      return Response.json(metadata(name))
    } })
    const result = await check()
    assert.equal(result.status, 'available')
    assert.equal(result.latestVersion, '2.10.0')
    assert.equal(result.downloadUrl, metadata(name).dist.tarball)
    assert.equal(result.url, 'https://github.com/duduk233/miliastra-beyond-simulator/releases')
  }
})

test('checks coalesce, cache briefly and compare numeric versions including local prereleases', async () => {
  let calls = 0, clock = 1000
  const fetch = async () => { calls++; return Response.json(metadata()) }
  const check = createUpdateChecker({ packageName, currentVersion, fetch, now: () => clock })
  const results = await Promise.all([check(), check(), check()])
  assert.equal(calls, 1)
  assert.ok(results.every(value => value.status === 'available'))
  assert.equal((await check()).latestVersion, '2.10.0')
  assert.equal(calls, 1)
  clock += 5 * 60_000; await check()
  assert.equal(calls, 2)
  for (const [currentVersion, expected] of [['2.10.0', 'current'], ['2.11.0', 'ahead'], ['2.10.0-rc.1', 'available']]) {
    assert.equal((await createUpdateChecker({ packageName, currentVersion, fetch })()).status, expected)
  }
})

test('missing packages and prerelease tags do not offer a download', async () => {
  for (const response of [new Response(null, { status: 404 }), Response.json(metadata(packageName, '3.0.0-rc.1'))]) {
    const result = await createUpdateChecker({ packageName, currentVersion, fetch: async () => response })()
    assert.equal(result.status, 'unavailable')
    assert.equal(result.latestVersion, null)
    assert.equal(result.downloadUrl, null)
  }
})

test('invalid metadata and rate limits fail without caching or offering an untrusted tarball', async () => {
  const responses = [
    new Response(null, { status: 429 }),
    Response.json(metadata('beyond-simulator-web')),
    Response.json(metadata(packageName, 'invalid')),
    Response.json({ ...metadata(), dist: { tarball: 'https://evil.invalid/download.tgz' } }),
    Response.json({ ...metadata(), dist: metadata(packageName, '2.9.0').dist }),
  ]
  const check = createUpdateChecker({ packageName, currentVersion, fetch: async () => responses.shift() ?? Response.json(metadata()) })
  await assert.rejects(check(), /HTTP 429/)
  await assert.rejects(check(), /metadata/)
  await assert.rejects(check(), /version/)
  await assert.rejects(check(), /tarball/)
  await assert.rejects(check(), /tarball/)
  assert.equal((await check()).status, 'available')
})
