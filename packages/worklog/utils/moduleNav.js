const PREFIX = '/packages/worklog/pages/'
const MAP = {
  home: 'home/home',
  records: 'records/records',
  statistics: 'statistics/statistics',
  manage: 'manage/manage'
}
function go(key) {
  const p = MAP[key]
  if (!p) return
  wx.reLaunch({ url: PREFIX + p })
}
function backToLauncher() {
  wx.reLaunch({ url: '/pages/launcher/launcher' })
}
module.exports = { go, backToLauncher }
