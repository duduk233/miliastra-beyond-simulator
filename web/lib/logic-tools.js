import { logicChangesSchema } from '../../studio/logic-patch.js'

const revision = { type: 'integer', description: '最近一次读取或修改返回的 version' }
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })

function summary(snapshot, hasDraft) {
  const { version, serverLogic, storage, save } = snapshot
  return { version, name: save.name, storage, hasDraft, serverLogic }
}

export function connectLogicTools(enqueue) {
  const context = document.modelContext ?? navigator.modelContext
  if (!context?.registerTool) return
  const abort = new AbortController()
  function register(name, description, inputSchema, execute, readOnly = false) {
    const tool = {
      name, description, inputSchema,
      annotations: { readOnlyHint: readOnly, untrustedContentHint: true },
      async execute(input) {
        try {
          return await enqueue(async editor => {
            abort.signal.throwIfAborted()
            if (!readOnly) {
              if (editor.hasDraft) throw new Error('当前有未提交的 Lua 或服务端逻辑草稿。请先在编辑器保存草稿，再重新读取。')
              if (!Number.isInteger(input?.expectedRevision)) throw new Error('expectedRevision is required')
            }
            return execute(editor, input)
          })
        } catch (error) { return { error: error.message } }
      },
    }
    return context.registerTool(tool, { signal: abort.signal })
  }

  async function install() {
    await register('qxqy_server_logic_get', '读取本页工程已提交的服务端逻辑、version、存档路径和草稿状态。修改前先读取。', schema({}),
      async ({ request, accept, hasDraft }) => summary(accept(await request('get')), hasDraft), true)
    await register('qxqy_server_logic_patch', '修改本页服务端配置，不写盘。changes.mirrorCenter 可配置镜像池、玩家凭证和通知。仅更新提供的分区；数组整组替换，请保留其余条目。冲突后重新读取。',
      schema({ expectedRevision: revision, changes: logicChangesSchema }, ['expectedRevision', 'changes']),
      async ({ request, accept }, { expectedRevision, changes }) => {
        const snapshot = await request('patch', { op: { op: 'patchServerLogic', expectedRevision, changes } })
        return summary(accept(snapshot), false)
      })
    await register('qxqy_server_logic_test', '用默认进度和工程人数独立试玩到开局，返回服务端变量、信号、日志和镜像中心回调 server.centerResults。不读写玩家进度，不影响当前试玩。',
      schema({ expectedRevision: revision }, ['expectedRevision']),
      ({ request }, { expectedRevision }) => request('test-logic', { expectedRevision }))
    await register('qxqy_project_save', '显式保存本页完整工程 JSON。省略 path 写回当前存档，新工程必须指定工作区相对路径。',
      schema({ expectedRevision: revision, path: { type: 'string', description: '工作区相对路径，如 game.save.json' } }, ['expectedRevision']),
      async ({ request, accept }, { expectedRevision, path }) => {
        const receipt = await request('save', { expectedRevision, path })
        accept(await request('get'))
        return receipt
      })
  }
  install().catch(error => {
    if (!abort.signal.aborted) console.warn('WebMCP registration failed', error)
  })
  return () => abort.abort()
}
