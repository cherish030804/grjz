const db = require('../storage/db')
const session = require('./session')
const autoBackup = require('./autoBackup')

let ensured = false
function ensure() {
  if (ensured) return
  ensured = true
  try {
    db.bootstrap()
    session.loadCurrent()
    setTimeout(function () {
      try { autoBackup.runDailyIfNeeded() } catch (e) { console.error('[工量本] 自动备份失败', e) }
    }, 1200)
  } catch (e) {
    const app = typeof getApp === 'function' ? getApp() : null
    if (app && app.globalData) app.globalData.bootError = e && e.message ? e.message : String(e)
    console.error('[工量本] 数据初始化失败', e)
  }
}
module.exports = { ensure }
