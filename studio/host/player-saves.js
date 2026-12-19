import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync,
  renameSync, rmSync, rmdirSync, statSync, writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, relative } from 'node:path'
import { PLAYER_SLOTS } from 'qxqy-server'
import { resolveWorkspaceOutput, resolveWorkspaceRoot } from './workspace.js'
import { errorReason } from './diagnostics.js'

// Host-side storage for the in-play player saves that Studio exports at the end
// of a play session. Studio/Server own the schema of one seat's save; this module
// only keys the dictionary by project and save slot, and never derives a path
// from a UI name or another user-controlled field.

const FILE_VERSION = 1
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_SAVE_SLOT = 50
const MAX_TEMPLATE_INDEX = 10
// A crashed writer can leave its lock directory behind. Ignore locks older than
// this instead of failing every later save for the rest of the session.
const LOCK_STALE_MS = 30_000

/**
 * Read the Studio-provided save configuration from `serverLogic.variables`.
 * An absent, disabled or malformed configuration means "do not touch player
 * saves"; a broken authoring value must not fail the play session itself.
 */
export function readPlayerSaveConfig(variables) {
  if (!variables || typeof variables !== 'object' || Array.isArray(variables)) return null
  const templateIndex = Number(variables.activeTemplateIndex)
  if (!Number.isInteger(templateIndex) || templateIndex < 1 || templateIndex > MAX_TEMPLATE_INDEX) return null
  const projectId = variables.projectId
  if (typeof projectId !== 'string' || !PROJECT_ID.test(projectId) || projectId === '.' || projectId === '..') return null
  const saveSlot = variables.saveSlot === undefined ? 1 : Number(variables.saveSlot)
  if (!Number.isInteger(saveSlot) || saveSlot < 1 || saveSlot > MAX_SAVE_SLOT) return null
  return { projectId, saveSlot, templateIndex }
}

function normalizeSeats(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const seats = {}
  for (const [seat, save] of Object.entries(value)) {
    if (!PLAYER_SLOTS.includes(seat) || !save || typeof save !== 'object' || Array.isArray(save)) return null
    seats[seat] = save
  }
  return seats
}

function saveRelativePath(config) {
  return `.qxqy/profiles/${config.projectId}/${config.saveSlot}/player-saves.json`
}

function containedPath(root, target) {
  const rel = relative(root, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('player save path must stay inside the configured workspace')
  return target
}

function readRecord(root, config) {
  let target
  try {
    target = resolveWorkspaceOutput(root, saveRelativePath(config))
  } catch (error) {
    return { revision: 0, seats: {}, warning: `局内存档路径无效：${error?.message || error}` }
  }
  if (!existsSync(target)) return { revision: 0, seats: {} }
  let record
  try {
    record = JSON.parse(readFileSync(target, 'utf8'))
  } catch (error) {
    return { revision: 0, seats: {}, warning: `局内存档读取失败：${errorReason(error)}` }
  }
  const seats = normalizeSeats(record?.seats)
  if (!seats || record.version !== FILE_VERSION
    || record.projectId !== config.projectId || record.saveSlot !== config.saveSlot
    || !Number.isSafeInteger(record.revision) || record.revision < 0) {
    return { revision: 0, seats: {}, warning: '局内存档文件格式无法识别，已停止写入以免覆盖' }
  }
  return { revision: record.revision, seats }
}

function acquireLock(lock) {
  try {
    mkdirSync(lock)
    return true
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
  }
  try {
    const stat = statSync(lock)
    if (!stat.isDirectory()) throw new Error('ENOTDIR')
    if (Date.now() - stat.mtimeMs <= LOCK_STALE_MS) return false
    rmdirSync(lock)
    mkdirSync(lock)
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}

function writeAtomically(target, text) {
  const temporary = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, text, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, target)
  } catch (error) {
    try { rmSync(temporary, { force: true }) } catch {}
    throw error
  }
}

/**
 * One store per Controller. Without a bound workspace it keeps the same data in
 * memory so a restart inside one process still resumes progress; nothing is
 * written to an arbitrary cwd.
 */
export class PlayerSaveStore {
  constructor() {
    this.memory = new Map()
  }

  key(config) {
    return `${config.projectId}/${config.saveSlot}`
  }

  load(workspacePath, config) {
    const text = String(workspacePath || '').trim()
    if (!text) {
      const entry = this.memory.get(this.key(config))
      return entry
        ? { revision: entry.revision, seats: structuredClone(entry.seats) }
        : { revision: 0, seats: {} }
    }
    try {
      const root = resolveWorkspaceRoot(text)
      return readRecord(root, config)
    } catch (error) {
      return { revision: 0, seats: {}, warning: `局内存档工作区无效：${error?.message || error}` }
    }
  }

  /**
   * Merge this session's seats into the stored slot and bump its revision.
   * Seats that did not take part stay untouched. A session whose base revision
   * is no longer current loses the write instead of overwriting newer progress
   * from another window, and the conflict is reported back to the caller.
   */
  save(workspacePath, config, incoming, expectedRevision) {
    const seats = normalizeSeats(incoming)
    if (!seats) return { written: false, revision: 0, warning: '局内存档格式无效，本次未保存' }
    const base = Number.isSafeInteger(expectedRevision) && expectedRevision >= 0 ? expectedRevision : 0
    const text = String(workspacePath || '').trim()
    if (!text) {
      const key = this.key(config)
      const current = this.memory.get(key)
      const revision = current ? current.revision : 0
      if (revision !== base) return { written: false, revision, warning: `局内存档已被其他会话更新（当前 revision ${revision}），本次未保存` }
      const merged = { ...(current?.seats || {}), ...seats }
      this.memory.set(key, { revision: revision + 1, seats: structuredClone(merged) })
      return { written: true, revision: revision + 1, seats: merged }
    }
    let root, target
    try {
      root = resolveWorkspaceRoot(text)
      target = containedPath(root, resolveWorkspaceOutput(root, saveRelativePath(config)))
      mkdirSync(dirname(target), { recursive: true })
      containedPath(root, realpathSync(dirname(target)))
    } catch (error) {
      return { written: false, revision: 0, warning: `局内存档路径无效：${error?.message || error}` }
    }
    const lock = `${target}.lock`
    try {
      if (!acquireLock(lock)) return { written: false, revision: base, warning: '局内存档锁正在使用，本次未保存，请稍后重试' }
    } catch (error) {
      return { written: false, revision: base, warning: `无法获取局内存档锁 ${saveRelativePath(config)}.lock，本次未保存：${errorReason(error)}` }
    }
    try {
      const current = readRecord(root, config)
      if (current.warning) return { written: false, revision: current.revision, warning: current.warning }
      if (current.revision !== base) {
        return { written: false, revision: current.revision, warning: `局内存档已被其他会话更新（磁盘 revision ${current.revision}，本次基于 ${base}），本次未保存` }
      }
      const revision = current.revision + 1
      const record = {
        version: FILE_VERSION,
        projectId: config.projectId,
        saveSlot: config.saveSlot,
        revision,
        savedAt: new Date().toISOString(),
        seats: { ...current.seats, ...seats },
      }
      writeAtomically(target, `${JSON.stringify(record, null, 2)}\n`)
      return { written: true, revision, seats: record.seats }
    } catch (error) {
      return { written: false, revision: base, warning: `局内存档写入失败：${errorReason(error)}` }
    } finally {
      try { rmdirSync(lock) } catch (error) { console.warn(`局内存档锁释放失败 ${saveRelativePath(config)}.lock：${errorReason(error)}`) }
    }
  }
}
