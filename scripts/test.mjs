import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { root } from './paths.mjs'
import { buildProduct } from './build.mjs'

const PACKAGES = ['client/lua-runtime', 'server', 'studio', 'dsh-plugin', 'mcp', 'web']
const args = process.argv.slice(2)
const skipBuild = args.includes('--skip-build')
const filters = args.filter(arg => arg !== '--skip-build')

if (!skipBuild) {
  await buildProduct('web')
  await buildProduct('dsh-plugin')
}
let ran = 0
for (const directory of PACKAGES) {
  const files = readdirSync(join(root, directory, 'test'))
    .filter(name => name.endsWith('.test.mjs'))
    .map(name => `test/${name}`)
    .filter(rel => !filters.length || filters.some(f => `${directory}/${rel}`.includes(f)))
  if (!files.length) continue
  ran += files.length
  console.log(`\nTesting ${directory}`)
  // Each browser fixture starts a separate SwiftShader process. Run those
  // serially so CPU/GPU contention cannot turn CDP deadlines into failures.
  const browserArgs = directory === 'web' && (process.env.QXQY_BROWSER || process.env.QXQY_ELECTRON) ? ['--test-concurrency=1'] : []
  const result = spawnSync(process.execPath, ['--test', ...browserArgs, ...files], { cwd: join(root, directory), stdio: 'inherit', windowsHide: true,
    env: { ...process.env, QXQY_ASSET_CATALOG: 'builtin' } })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}
if (!ran) {
  console.error(`No test files matched: ${filters.join(', ')}`)
  process.exit(1)
}
