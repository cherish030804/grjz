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
// 「我的」是小程序级 tab 页，只能用 switchTab；reLaunch / navigateTo 到 tab 页都会失败。
function goProfile() {
  wx.switchTab({ url: '/pages/profile/profile' })
}
module.exports = { go, backToLauncher, goProfile }
