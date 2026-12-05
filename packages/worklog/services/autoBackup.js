const db = require('../storage/db')
const backupService = require('./backupService')

const DAY_MS = 24 * 60 * 60 * 1000

/** 每日首次使用的自动本地备份（非用户主动导出，不能替代导出） */
function runDailyIfNeeded() {
  const settings = db.getSettings()
  if (settings.autoBackupEnabled === false) return null

  const books = db.listBooks({ includeArchived: true })
  if (!books.length) return null

  const last = settings.lastBackupAt || 0
  if (last && Date.now() - last < DAY_MS) return null

  try {
    const res = backupService.createSnapshot('daily')
    db.updateSettings({ lastBackupAt: Date.now() })
    return res
  } catch (e) {
    console.error('[工量本] 自动备份失败', e)
    return null
  }
}

/**
 * 危险操作前的静默快照。
 *
 * force 为 true 时忽略「自动备份」开关：恢复备份是唯一一个「一步就能把整本账换掉」的操作，
 * 用户关掉自动备份（多半只是不想天天占空间）并不等于允许恢复失败后没有退路。
 * 其他危险操作（删账本等）仍尊重开关，避免把用户的存储偏好架空。
 */
function snapshotBefore(reason, force) {
  if (!force) {
    const settings = db.getSettings()
    if (settings.autoBackupEnabled === false) return null
  }
  try {
    return backupService.createSnapshot('before-' + reason)
  } catch (e) {
    console.error('[工量本] 操作前快照失败', e)
    return null
  }
}

module.exports = { runDailyIfNeeded, snapshotBefore }
