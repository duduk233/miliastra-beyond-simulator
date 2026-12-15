import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'

const patches = [
  fileURLToPath(new URL('../../agent/wonderland-lua-builder/agent.cordis.yml', import.meta.url)),
  fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)),
]

function expressions(path) {
  const source = readFileSync(path, 'utf8')
  return [...source.matchAll(/disabled: !!js ("(?:\\.|[^"\\])*")/g)].map(match => JSON.parse(match[1]))
}

function evaluate(expression, { resolvable = new Set(), baseUrl = undefined, createRequireThrows = false } = {}) {
  const createRequire = () => ({
    resolve(specifier) {
      if (createRequireThrows) throw new Error('no module anchor')
      if (!resolvable.has(specifier)) throw new Error(`Cannot find module ${specifier}`)
      return specifier
    },
  })
  return runInNewContext(expression, {
    console,
    baseUrl,
    process: {
      argv: ['node'],
      cwd: () => 'C:/dsh',
      getBuiltinModule: name => name === 'node:module' ? { createRequire } : undefined,
    },
  })
}

test('preset rows disable missing 0.3 packages instead of enabling them', () => {
  for (const path of patches) {
    const rows = expressions(path)
    assert.ok(rows.length >= 4, path)
    assert.ok(rows.every(expression => !expression.includes('createRequire(process.argv[1])')), path)
    // A broken resolver must not turn a row on. This was the 0.3.0-rc.2
    // regression: worker-thread was enabled when process.argv[1] was absent.
    assert.ok(rows.every(expression => evaluate(expression, { createRequireThrows: true })), path)
  }
})

test('worker-thread is enabled only when PTC is absent and the package resolves', () => {
  for (const path of patches) {
    const workerThread = expressions(path).find(expression => expression.includes('dsh-workflow-worker-thread'))
    assert.ok(workerThread, path)
    const ptc = '@deepseek-ai/dsh-workflow-ptc'
    const worker = '@deepseek-ai/dsh-workflow-worker-thread'
    assert.equal(evaluate(workerThread, { resolvable: new Set([ptc]) }), true)
    assert.equal(evaluate(workerThread, { resolvable: new Set([ptc, worker]) }), true)
    assert.equal(evaluate(workerThread, { resolvable: new Set([worker]) }), false)
    assert.equal(evaluate(workerThread, { resolvable: new Set() }), true)
    // A valid baseUrl is sufficient even when process.argv[1] is not a file.
    assert.equal(evaluate(workerThread, { resolvable: new Set([worker]), baseUrl: 'C:/dsh/package.json' }), false)
  }
})

test('retired subagent fields are not sent to the 0.3 schema', () => {
  for (const path of patches) {
    const source = readFileSync(path, 'utf8')
    assert.doesNotMatch(source, /backgroundMode\s*:/, path)
    assert.doesNotMatch(source, /enableRunInBackground\s*:/, path)
  }
})
