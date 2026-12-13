// Runs inside the installed consumer or Harness profile, against its own API.
import * as api from '@deepseek-ai/dsh-tools'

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
