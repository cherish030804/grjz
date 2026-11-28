const LOG = require('../../../../utils/op-log')

Page({
  data: {
    logs: [],
    countText: '0 条',
    days: LOG.RETAIN_DAYS
  },

  onShow() { this.refresh() },

  refresh() {
    const logs = LOG.list(LOG.KEY_WORKLOG)
    this.setData({
      logs: logs,
      countText: '共 ' + logs.length + ' 条'
    })
  },

  clear() {
    const that = this
    wx.showModal({
      title: '清空操作日志？',
      content: '只删除操作记录，不影响工作记录。此操作不可撤销。',
      confirmText: '清空日志',
      confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return
        LOG.clear(LOG.KEY_WORKLOG)
        that.refresh()
        wx.showToast({ title: '日志已清空', icon: 'none' })
      }
    })
  }
})
