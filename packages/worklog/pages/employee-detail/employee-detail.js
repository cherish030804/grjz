const LIFE = require('../../utils/page-life')
const session = require('../../services/session')
const employeeRepo = require('../../repositories/employeeRepo')
const statsService = require('../../services/statsService')
const appState = require('../../services/appState')
const ui = require('../../utils/ui')

Page(LIFE.withTimers({
  data: {
    emp: null,
    initial: '员',
    isActive: true,
    count: 0,
    units: [],
    groups: [],
    truncated: false
  },

  onLoad(options) {
    this.id = (options && options.id) || ''
  },

  onShow() {
    this.load()
  },

  load() {
    const bookId = session.getBookId()
    if (!bookId) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    try {
      const emp = employeeRepo.getById(bookId, this.id)
      if (!emp) {
        ui.toast('员工不存在')
        this.later(function () {
          wx.navigateBack()
        }, 700)
        return
      }

      const workload = statsService.workloadOf(bookId, 'employeeId', this.id)
      const MAX = 60

      this.setData({
        emp: emp,
        initial: emp.name ? emp.name.slice(0, 1) : '员',
        isActive: emp.status === 'active',
        count: workload.count,
        units: workload.units,
        groups: workload.map.slice(0, MAX),
        truncated: workload.map.length > MAX
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  onAddRecord() {
    appState.setRecordDraft({ employeeId: this.id })
    wx.navigateTo({ url: '/packages/worklog/pages/record-form/record-form' })
  },

  onRecordTap(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/packages/worklog/pages/record-detail/record-detail?id=' + id })
  }
}))
