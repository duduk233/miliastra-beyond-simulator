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
  const createRequire = anchor => {
    if (!anchor || createRequireThrows) throw new Error('no module anchor')
    return { resolve(specifier) {
      if (!resolvable.has(specifier)) throw new Error(`Cannot find module ${specifier}`)
      return specifier
    } }
  }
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

test('preset rows stay disabled when the host resolver fails', () => {
  for (const path of patches) {
    const rows = expressions(path)
    assert.ok(rows.length >= 4, path)
    // A broken resolver must not turn a row on. This was the 0.3.0-rc.2
    // regression: worker-thread was enabled when process.argv[1] was absent.
    assert.ok(rows.every(expression => evaluate(expression, { createRequireThrows: true })), path)
  }
})

test('workflow needs both the tool and an engine, and is absent on Harness 0.4', () => {
  const tool = '@deepseek-ai/dsh-tool-workflow'
  const ptc = '@deepseek-ai/dsh-workflow-ptc'
  const worker = '@deepseek-ai/dsh-workflow-worker-thread'
  for (const path of patches) {
    const workflow = expressions(path).find(expression => expression.includes(tool))
    assert.ok(workflow, path)
    const disabled = (...packages) => evaluate(workflow, { resolvable: new Set(packages) })
    assert.equal(disabled(), true)
    assert.equal(disabled(ptc), true)
    assert.equal(disabled(tool), true)
    assert.equal(disabled(tool, ptc), false)
    assert.equal(disabled(tool, worker), false)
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
