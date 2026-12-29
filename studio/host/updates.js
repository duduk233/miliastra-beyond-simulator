import { REPOSITORY_URL } from '../repository.js'

const registry = 'https://registry.npmjs.org'
const npmVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(-[\w.-]+)?$/
const compare = (a, b) => {
  const left = a.split(/[.-]/).slice(0, 3).map(Number), right = b.split(/[.-]/).slice(0, 3).map(Number)
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return Math.sign(left[i] - right[i])
  return b.includes('-') && !a.includes('-') ? 1 : a.includes('-') && !b.includes('-') ? -1 : 0
}

async function npmLatest(packageName, fetcher) {
  const base = `${registry}/${packageName}`
  const response = await fetcher(`${base}/latest`, {
    headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(8_000),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Update check failed (HTTP ${response.status})`)
  const metadata = await response.json()
  if (metadata?.name !== packageName || typeof metadata.version !== 'string') {
    throw new Error('Invalid npm package metadata')
  }
  const { version } = metadata
  const match = npmVersion.exec(version)
  if (!match) throw new Error('Invalid npm package version')
  if (match[1]) return null // A prerelease tagged latest is not a stable update.
  // Only offer the official registry tarball for this exact product and version.
  const downloadUrl = `${base}/-/${packageName}-${version}.tgz`
  if (metadata.dist?.tarball !== downloadUrl) throw new Error('Invalid npm tarball URL')
  return { version, downloadUrl }
}

// This only checks metadata. Installation remains an explicit user action.
export function createUpdateChecker({ packageName, currentVersion, fetch: fetcher = globalThis.fetch, now = Date.now }) {
  let cached = null, pending = null
  return async function checkUpdates() {
    if (cached && now() - cached.checkedAt < 5 * 60_000) return cached
    if (pending) return pending
    pending = (async () => {
      const release = await npmLatest(packageName, fetcher)
      const order = release ? compare(release.version, currentVersion) : 0
      cached = { packageName, currentVersion, latestVersion: release?.version || null,
        status: !release ? 'unavailable' : order > 0 ? 'available' : order < 0 ? 'ahead' : 'current',
        url: `${REPOSITORY_URL}/releases`, downloadUrl: release?.downloadUrl || null,
        checkedAt: now() }
      return cached
    })().finally(() => { pending = null })
    return pending
  }
}
