import { existsSync, readFileSync } from 'node:fs'

export const name = 'qxqy-simulator-skill'
export const inject = ['skills']

export const SKILL_NAME = 'qxqy-simulator'
export const SKILL_DESCRIPTION = '使用千星沙箱 UI 模拟器编辑工程、配置服务端逻辑、导入导出 GIA、试玩、截图和回放。操作 /editor 的 WebMCP、DeepSeek Harness 的“模拟器”标签或独立 MCP 的 qxqy_studio_*、qxqy_server_logic_* 工具时使用。'

function loadSkillContent() {
  const candidates = [
    new URL('../skill.md', import.meta.url),
    new URL('../../skill/SKILL.md', import.meta.url),
  ]
  const hit = candidates.find((url) => existsSync(url))
  if (!hit) throw new Error('simulator skill body is missing')
  return readFileSync(hit, 'utf8')
}

export function apply(ctx) {
  ctx.skills.register({
    name: SKILL_NAME,
    description: SKILL_DESCRIPTION,
    source: 'runtime',
    content: loadSkillContent(),
  })
}
