const LIFE = require('../../utils/page-life')
const session = require('../../services/session')
const projectRepo = require('../../repositories/projectRepo')
const unitRepo = require('../../repositories/unitRepo')
const statsService = require('../../services/statsService')
const appState = require('../../services/appState')
const ui = require('../../utils/ui')

Page(LIFE.withTimers({
  data: {
    project: null,
    isActive: true,
    defaultUnitName: '',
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
      const project = projectRepo.getById(bookId, this.id)
      if (!project) {
        ui.toast('项目不存在')
        this.later(function () {
          wx.navigateBack()
        }, 700)
        return
      }

      let unitName = ''
      if (project.defaultUnitId) {
        const u = unitRepo.getById(bookId, project.defaultUnitId)
        if (u) unitName = u.name
      }

      const workload = statsService.workloadOf(bookId, 'projectId', this.id)
      const MAX = 60

      this.setData({
        project: project,
        isActive: project.status === 'active',
        defaultUnitName: unitName,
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
    appState.setRecordDraft({ projectId: this.id })
    wx.navigateTo({ url: '/packages/worklog/pages/record-form/record-form' })
  },

  onRecordTap(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/packages/worklog/pages/record-detail/record-detail?id=' + id })
  }
}))
