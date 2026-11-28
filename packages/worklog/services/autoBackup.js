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

/** 危险操作前的静默快照 */
function snapshotBefore(reason) {
  const settings = db.getSettings()
  if (settings.autoBackupEnabled === false) return null
  try {
    return backupService.createSnapshot('before-' + reason)
  } catch (e) {
    console.error('[工量本] 操作前快照失败', e)
    return null
  }
}

module.exports = { runDailyIfNeeded, snapshotBefore }
