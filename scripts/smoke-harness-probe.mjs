// Test-only plugin copied into the disposable Harness profile by smoke-harness.
// HTTP is queried only after startup settles, so preset audits cannot deadlock boot.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { evaluatePluginCompatibility } from '@deepseek-ai/dsh-app-boot'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import * as simulator from 'dsh-plugin-beyond-simulator'
import { assertSimulatorTools, executeTool, toolSchemas } from './smoke-tool-api.mjs'

export const inject = ['webServer', 'tools', 'agentPresets', 'skills', 'sessions', 'agents', 'sessionPersistence', 'systemPrompt', 'workspaceController', 'sessionController', 'llm', 'settings']
export function apply(ctx, config) {
  ctx.webServer.register({ kind: 'exact', path: '/qxqy-smoke', async handler(request, response) {
    response.setHeader('content-type', 'application/json')
    const sessionId = 'harness-smoke'
    let owned
    let agent
    const presetId = 'wonderland-lua-builder'
    const agentOptions = { provider: 'deepseek', model: 'deepseek-chat' }
    const setup = async agentCtx => { await ctx.agentPresets.mount(agentCtx, presetId) }
    let callId = 0
    const call = async (name, args = {}) => {
      const id = `smoke-${++callId}`
      const signal = AbortSignal.timeout(10_000)
      const result = await executeTool(ctx.tools, agent, id, name, args, signal)
      assert.equal(result.isError, false, JSON.stringify(result))
      return result
    }
    try {
      const url = `http://127.0.0.1:${ctx.webServer.port}`
      const localFetch = (path, options = {}) => fetch(url + path, { ...options, redirect: 'error',
        headers: { ...(request.headers.cookie ? { cookie: request.headers.cookie } : {}), ...options.headers },
        signal: AbortSignal.timeout(10_000),
      })
      const editorCall = async (action, body = { sessionId }, headers = {}) => {
        const result = await localFetch(`/qxqy-simulator/api/${action}`, { method: 'POST',
          headers: { 'content-type': 'application/json', origin: url, ...headers }, body: JSON.stringify(body) })
        assert.equal(result.status, 200, `HTTP ${action}: ${result.status}`)
        const payload = await result.json()
        assert.equal(payload.ok, true, JSON.stringify(payload))
        return payload.value
      }
      // Metadata must work before a simulator session or controller exists.
      const language = await editorCall('locale', {})
      assert.deepEqual(await editorCall('locale', {}, { 'x-forwarded-for': '192.0.2.1' }), { language: '', source: 'browser' })
      const require = createRequire(import.meta.url)
      const manifest = JSON.parse(await readFile(require.resolve('dsh-plugin-beyond-simulator/package.json'), 'utf8'))
      for (const version of ['0.1.0-rc.6', '0.1.7-rc.2', '0.2.0-rc.1', '0.2.0-rc.2', '0.2.1-rc.1', '0.2.1-rc.2', '0.2.2-rc.1', '0.2.2-rc.5', '0.3.0-rc.1', '0.3.0', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0']) {
        assert.equal(evaluatePluginCompatibility(manifest, {}, version), undefined, version)
      }
      assert.ok(evaluatePluginCompatibility(manifest, {}, '0.5.0-rc.1'), 'Do not silently admit a future minor API')
      const preset = await ctx.agentPresets.resolve(presetId)
      assert.equal(preset.broken, undefined, JSON.stringify(preset))
      const lease = await ctx.agentPresets.acquireScope(preset.id)
      try {
        // Exercise the mounted preset's real prompt contributions without a
        // model request. Old hosts may register cwd; newer hosts do not.
        const assembly = await ctx.systemPrompt.assemble({ scope: lease.key })
        const prompt = renderPrompt({
          ...assembly,
          variables: { ...assembly.variables, provider: 'compat-provider', model: 'compat-model' },
        })
        assert.match(prompt, /千星奇域 2D\+Lua game studio director powered by the compat-model model/)
        assert.doesNotMatch(prompt, /\{\{(?:cwd|model)\}\}/)
        const skill = await ctx.skills.get('qxqy-game-studio', { scope: lease.key, cwd: config.workspace })
        assert.ok(skill, 'The embedded preset must discover its bundled game-studio Skill')
        assert.match(skill.content, /PREFLIGHT/)
        assert.equal(skill.resourceBase.kind, 'directory')
        assert.match(await readFile(join(skill.resourceBase.path, 'references/workflow.md'), 'utf8'), /PREFLIGHT/)
        const schemas = toolSchemas(ctx.tools, lease.key)
        for (const name of ['list_agents', 'send_message', 'subagent', 'qxqy_studio_get']) {
          assert.equal(schemas.filter(tool => tool.name === name).length, 1, `${name} is available exactly once in the preset`)
        }
        if (config.harnessVersion === '0.3.0-rc.1') {
          assert.equal(schemas.filter(tool => tool.name === 'workflow').length, 1)
        } else if (config.harnessVersion.startsWith('0.4.')) {
          assert.deepEqual(schemas.filter(tool => ['workflow', 'ralph'].includes(tool.name)), [])
        }
      } finally { await lease[Symbol.asyncDispose]() }
      let modelSelection = false
      if (config.modelSelection) {
        const { smokeSubagentModels } = await import('./smoke-models.mjs')
        await smokeSubagentModels(ctx, { presetId, workspace: config.workspace })
        modelSelection = true
      }
      // Recover the SAME stored identity after its Agent is gone. Merely listing
      // a preset or reading its Skill misses mount failures on historical chats.
      owned = await ctx.agents.create({ sessionId, meta: { cwd: config.workspace, agentPreset: presetId }, agentOptions, setup })
      const historyText = 'Persisted game-studio conversation survives preset reload'
      owned.agent.session.append('turn/start', { turn: 1 })
      owned.agent.session.append('user/message', { id: 'recovery-message', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: historyText }] }, { surfaceOp: 'append' })
      owned.agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      await ctx.sessions.flush(owned.agent.session)
      await owned.dispose()
      owned = undefined
      assert.equal(ctx.agents.get(sessionId), undefined)
      const stored = await ctx.sessionPersistence.open(sessionId, 'read')
      try {
        assert.equal(stored.header.agentPreset, presetId)
        assert.match(JSON.stringify(await stored.read()), new RegExp(historyText))
      } finally { await stored.close() }
      assert.equal(await simulator.lookupSessionWorkspace(sessionId, {
        sessions: ctx.sessions, sessionPersistence: ctx.sessionPersistence,
      }), config.workspace, 'cold history retains its workspace before Agent activation')
      owned = await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
      agent = owned.agent
      assert.equal(agent.id, sessionId)
      assert.equal(ctx.agentPresets.composedPreset(agent.ctx), presetId)
      assert.match(JSON.stringify(agent.session.snapshotEvents()), new RegExp(historyText))
      const { workspace } = await ctx.workspaceController.create({ path: config.workspace })
      const created = await ctx.sessionController.create({ workspaceId: workspace.workspaceId, agentPreset: presetId })
      assert.equal(created.agentPreset, presetId)
      assert.equal(ctx.agentPresets.composedPreset(ctx.agents.get(created.sessionId).ctx), presetId)
      assert.ok(await ctx.skills.get('qxqy-simulator'))
      assertSimulatorTools(ctx.tools, agent)
      const before = (await call('qxqy_studio_get')).value
      assert.equal(before.workspace.path, config.workspace)
      await call('qxqy_studio_patch', { op: { op: 'set', id: 'n2', key: 'text', value: 'Harness smoke', expectedRevision: before.version } })
      assert.ok((await call('qxqy_studio_ui_screenshot')).content.some(block => block.type === 'image'))
      assert.equal((await call('qxqy_studio_play', { action: 'start' })).value.running, true)
      assert.ok((await call('qxqy_studio_play_screenshot')).content.some(block => block.type === 'image'))
      await call('qxqy_studio_play', { action: 'stop' })
      const snapshot = await editorCall('get')
      assert.equal(snapshot.workspace.path, config.workspace)
      assert.equal((await editorCall('quick-start-info')).enabled, true)
      const lesson = await editorCall('quick-start-open')
      assert.equal(lesson.save.name, 'Harness practice example')
      assert.equal(lesson.quickStart.originalId, sessionId)
      assert.deepEqual((await call('qxqy_studio_get')).value, lesson, 'real AI tools follow the lesson opened from HTTP')
      assert.deepEqual(await editorCall('quick-start-back'), snapshot, 'return restores the original project')
      assert.deepEqual((await call('qxqy_studio_get')).value, snapshot)
      const ptc = typeof ctx.tools.setRoot === 'function'
      if (ptc) {
        // The PTC root only exposes run_code. Exercise its nested bindings in
        // the stock preset, including the Worker and its session identity.
        const program = await ctx.agents.create({ sessionId: 'harness-ptc', agentOptions,
          meta: { cwd: config.workspace, agentPreset: 'ptc' },
          setup: async agentCtx => { await ctx.agentPresets.mount(agentCtx, 'ptc') },
        })
        try {
          assert.deepEqual(toolSchemas(ctx.tools, program.agent).map(row => row.name), ['run_code'])
          const result = await executeTool(ctx.tools, program.agent, 'ptc-play', 'run_code', {
            description: 'Check simulator play',
            code: `await tools.qxqy_studio_patch({ op: { op: 'renameSave', name: 'PTC fixture' } });
              const started = await tools.qxqy_studio_play({ action: 'start' });
              const stopped = await tools.qxqy_studio_play({ action: 'stop' });
              inspect('play=' + started.running + ',stop=' + stopped.running);`,
          }, AbortSignal.timeout(15_000))
          assert.equal(result.isError, false, JSON.stringify(result))
          assert.ok(result.content.some(block => block.type === 'text' && block.text.includes('play=true,stop=false')), JSON.stringify(result))
          assert.equal((await editorCall('get', { sessionId: program.agent.id })).save.name, 'PTC fixture')
          assert.deepEqual(await editorCall('get'), snapshot, 'PTC must not replace the native session project')
        } finally { await program.dispose() }
      }
      const runtime = ctx.registry.get(simulator)
      assert.ok(runtime, 'The installed simulator must be loaded by Harness')
      const owners = [...runtime.fibers]
      assert.equal(owners.length, 1, 'Lifecycle regression uses exactly one plugin instance')
      for (let cycle = 0; cycle < 2; cycle++) {
        // A live Worker and all routes must be disposed before this activation
        // is replaced. Previously the very first restart hit duplicate prefix.
        await call('qxqy_studio_play', { action: 'start' })
        await owners[0].restart()
        assert.deepEqual(await editorCall('locale', {}), language, 'locale route survives plugin restart')
        assertSimulatorTools(ctx.tools, agent)
        const beforeRestartEdit = (await call('qxqy_studio_get')).value
        await call('qxqy_studio_patch', { op: { op: 'renameSave', name: `restart-${cycle}`, expectedRevision: beforeRestartEdit.version } })
        const reloaded = await editorCall('get')
        assert.equal(reloaded.save.name, `restart-${cycle}`, 'HTTP and tools must share the new registry')
        for (const path of ['/qxqy-simulator/play', '/qxqy-simulator/play-renderer.js']) {
          assert.equal((await localFetch(path)).status, 200, path)
        }
      }
      if (config.languageBrowser) {
        // A synthetic persisted message exposes the normal conversation tabs;
        // no prompt is submitted to an Agent or model.
        const uiSession = ctx.sessions.get(created.sessionId)
        uiSession.append('user/message', { id: 'language-smoke-message', role: 'user',
          source: { kind: 'user' }, content: [{ type: 'text', text: 'UI language smoke fixture' }] }, { surfaceOp: 'append' })
        await ctx.sessionController.rename({ sessionId: created.sessionId, title: 'Harness language smoke' })
        await ctx.sessions.flush(uiSession)
        await editorCall('patch', { sessionId: created.sessionId,
          op: { op: 'addScript', path: 'language-smoke.lua', source: '-- language fixture' } })
      }
      response.end(JSON.stringify({ ok: true, language, modelSelection, ptc }))
    } catch (error) {
      response.statusCode = 500
      response.end(JSON.stringify({ ok: false, error: error.stack || String(error) }))
    } finally { await owned?.dispose() }
  } })
}
