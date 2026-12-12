import { MAX_PLAYERS } from '../server/index.js'
import { SIGNAL_TYPES } from '../server/signals.js'
import { SAVE_FIELD_TYPES, VAR_TYPES } from '../server/variables.js'

// Both agent transports advertise the same editable sections. Studio normalizes
// the merged document once, so rules can refer to definitions in the same patch.
const rows = description => ({ type: 'array', items: { type: 'object' }, description })
const section = properties => ({ type: 'object', properties, minProperties: 1, additionalProperties: false })
export const logicChangesSchema = section({
  enabled: { type: 'boolean', description: '服务端逻辑总开关' },
  playerCount: { type: 'integer', minimum: 1, maximum: MAX_PLAYERS, description: '工程默认试玩人数' },
  variables: section({
    structs: rows('基础结构体 {name,fields:[{name,type,default}]}，允许字典和结构体引用'),
    saveStructs: rows(`局内存档结构体 {name,fields:[{name,type,default,maxLength?}]}，类型：${SAVE_FIELD_TYPES.join(',')}`),
    defs: rows(`常规变量 {entityType:Level|PlayerSelf,name,type,default}，Struct/StructList 引用 struct，Dict 指定 keyType/valueType。类型：${VAR_TYPES.join(',')}`),
    saveTemplates: rows('局内存档模板 {index,name,entries:[{index,struct,maxRows}]}，序号从 1 起，长度 1–1000，自动生成玩家变量如 1_chip_1'),
    activeTemplateIndex: { type: 'integer', minimum: 0, maximum: 10, description: '启用的模板序号，0 停用' },
    saveSlot: { type: 'integer', minimum: 1, maximum: 50, description: '试玩存档槽位' },
  }),
  signalSchemas: rows(`信号定义 {name,params:[{name,type}]}，按 Lua 参数顺序。类型：${SIGNAL_TYPES.join(',')}`),
  rules: rows('按执行顺序提供 {id,enabled?,entityType:Level|PlayerSelf|PlayerN,event,actions}。signal 指定 signalName 全局监听；entityCreated 初始化；customVariableChanged 指定 name。动作 kind 为 setCustomVariable、modifyStruct 或 sendClientScriptSignal。例：{"kind":"setCustomVariable","entityType":"PlayerSelf","name":"Gold","value":{"fromSignalParam":"Amount"}}'),
})

function checkSection(value, schema, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) {
    throw new Error(`${label} must be a non-empty object`)
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(schema.properties, key)) throw new Error(`${label}.${key}: unknown or read-only section`)
  }
}

export function mergeLogicChanges(current, changes) {
  checkSection(changes, logicChangesSchema, 'changes')
  const next = { ...current, ...changes }
  if (Object.hasOwn(changes, 'variables')) {
    checkSection(changes.variables, logicChangesSchema.properties.variables, 'changes.variables')
    next.variables = { ...current.variables, ...changes.variables }
  }
  return next
}
