// Runs inside the installed consumer or Harness profile, against its own API.
import * as api from '@deepseek-ai/dsh-tools'
import assert from 'node:assert/strict'

export function assertSimulatorTools(tools, scope) {
  const names = toolSchemas(tools, scope).map(tool => tool.name).filter(name => name.startsWith('qxqy_'))
  assert.equal(names.length, 17)
  assert.ok(names.includes('qxqy_studio_query'))
  assert.ok(names.includes('qxqy_studio_batch'))
  assert.equal(new Set(names).size, names.length)
  assert.ok(names.includes('qxqy_studio_play_annotate'))
}

export function toolSchemas(tools, scope) {
  if (typeof tools.setRoot !== 'function') return tools.schemas(scope)
  return tools.getAll(scope).map(tool => api.projectToolSchema(tool, false))
}

export async function executeTool(tools, agent, id, name, args, signal) {
  if (typeof tools.setRoot !== 'function' && typeof tools.setExecutor !== 'function') {
    return tools.execute({ callId: id, name, arguments: args, agent, signal })
  }
  const calls = [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }]
  return (await tools.execute({ calls, agent, signal })).results[0].result
}
