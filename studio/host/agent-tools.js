import { createStudio } from '../index.js'
import { controlToolProperties } from '../agent-tools.js'
import { agentPlayArgs } from '../play/audio-policy.js'

const logicOptions = { fields: new Set(['version', 'name', 'serverLogic', 'storage']) }

function logicSummary({ version, serverLogic, storage, name }) {
  return { version, name, storage, hasDraft: false, serverLogic }
}

function checkRevision(controller, expected) {
  if (!Number.isInteger(expected)) throw new Error('expectedRevision is required')
  const current = controller.studio.info().version
  if (current !== expected) throw new Error(`revision conflict: expected ${expected}, current ${current}`)
}

// The host holds the controller lock. Routing a handle, switching the independent
// preview and delivering images belong to the transport, not the project.
export async function runProjectTool(controller, name, input, signal, host, deliverReview, snapshotOptions) {
  const { action, args = {}, path, expectedRevision } = input
  // Some transports forward unknown properties. A misspelled filter must not
  // widen a query, and a misspelled dryRun must never commit an edit.
  if (Object.hasOwn(controlToolProperties, name)) {
    const fields = controlToolProperties[name]
    for (const key of Object.keys(input)) {
      if (host === 'mcp' && key === 'handle') continue
      if (!Object.hasOwn(fields, key)) throw new Error(`unexpected ${name} parameter: ${key}`)
    }
    if (input.query !== undefined) {
      for (const key of Object.keys(input.query ?? {})) {
        if (!Object.hasOwn(fields.query.properties, key)) throw new Error(`unexpected batch query parameter: ${key}`)
      }
    }
  }
  switch (name) {
    case 'qxqy_studio_query': return controller.withStorage(controller.studio.query(input))
    case 'qxqy_studio_batch': return controller.withStorage(controller.studio.batch(input))
    case 'qxqy_studio_get': return controller.get(snapshotOptions)
    case 'qxqy_studio_patch':
      if (host === 'web' || input.op?.expectedRevision !== undefined) checkRevision(controller, input.op?.expectedRevision)
      return controller.patch(input.op, snapshotOptions)
    case 'qxqy_studio_export': return controller.exportAction(action, args)
    case 'qxqy_script_sync': return controller.scriptSyncAction(action, args, snapshotOptions)
    case 'qxqy_studio_play': return controller.play(action, agentPlayArgs(action, args), signal)
    case 'qxqy_studio_ui_screenshot': return controller.uiScreenshot(input, signal)
    case 'qxqy_studio_play_screenshot': return controller.playScreenshot(input, signal)
    case 'qxqy_studio_play_annotate': return controller.captures.annotate(input, deliverReview ?? (body => controller.reviews.request(body)))
    case 'qxqy_server_logic_get': return logicSummary(controller.get(logicOptions))
    case 'qxqy_server_logic_patch':
      checkRevision(controller, expectedRevision)
      return logicSummary(controller.patch({ op: 'patchServerLogic', expectedRevision, changes: input.changes }, logicOptions))
    case 'qxqy_server_logic_test': return controller.testServerLogic(expectedRevision, signal)
    case 'qxqy_project_save':
      if (host === 'mcp' && expectedRevision === undefined) return controller.saveArchive(path)
      return controller.saveArchiveChecked(path, expectedRevision)
    case 'qxqy_studio_import':
      checkRevision(controller, expectedRevision)
      controller.videos.abortLive()
      await controller.play('stop')
      return controller.importData(input.format, input.data, input.filename)
    case 'qxqy_studio_load':
    case 'qxqy_project_open': {
      if (name === 'qxqy_studio_load' && !path) return controller.listArchives()
      const replaceSession = host === 'web' || name === 'qxqy_project_open'
      if (replaceSession || expectedRevision !== undefined) checkRevision(controller, expectedRevision)
      if (replaceSession && controller.storageStatus().dirty) {
        throw new Error('当前工程有未保存的修改，请先保存工程再打开其他存档。')
      }
      if (path) return replaceSession ? controller.openArchive(path) : controller.loadArchive(path)
      if (replaceSession) {
        controller.videos.abortLive()
        await controller.play('stop')
      }
      const empty = createStudio().exportData('save')
      return controller.importData('archive', empty.data, empty.filename)
    }
    default: throw new Error(`unknown tool: ${name}`)
  }
}
