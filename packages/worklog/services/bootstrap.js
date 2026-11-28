const db = require('../storage/db')
const session = require('./session')
const autoBackup = require('./autoBackup')
const LOG = require('../../../utils/op-log')

let ensured = false
function ensure() {
  const app = typeof getApp === 'function' ? getApp() : null
  // 每次进入都清掉上一次的错误标记：成功初始化后不能让旧错误继续把页面
  // 重定向到欢迎页；失败时下面会重新写入。
  if (app && app.globalData) app.globalData.bootError = ''
  if (ensured) return true
  ensured = true
  try {
    db.bootstrap()
    session.loadCurrent()
    // 每次启动先把超过 14 天的日志从本机真正删掉，不必等用户打开日志页
    try { LOG.purgeExpired(LOG.KEY_WORKLOG) } catch (e) {}
    setTimeout(function () {
      try { autoBackup.runDailyIfNeeded() } catch (e) { console.error('[工量本] 自动备份失败', e) }
    }, 1200)
    return true
  } catch (e) {
    // 允许「重新加载」真的再试一次。原来失败后 ensured 一直是 true，
    // welcome 页的 onRetry 再进 onLoad 时直接跳过初始化，表现为点了没反应。
    ensured = false
    if (app && app.globalData) app.globalData.bootError = e && e.message ? e.message : String(e)
    console.error('[工量本] 数据初始化失败', e)
    return false
  }
}
module.exports = { ensure }
