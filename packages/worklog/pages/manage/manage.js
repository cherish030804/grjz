const session = require('../../services/session')
const db = require('../../storage/db')
const schema = require('../../storage/schema')
const recordRepo = require('../../repositories/recordRepo')
const employeeRepo = require('../../repositories/employeeRepo')
const projectRepo = require('../../repositories/projectRepo')
const unitRepo = require('../../repositories/unitRepo')
const workTypeRepo = require('../../repositories/workTypeRepo')
const ui = require('../../utils/ui')

Page({
  data: {
    book: null,
    bookColor: '#2f4858',
    counts: {
      employees: 0,
      projects: 0,
      units: 0,
      workTypes: 0,
      records: 0
    },
    archivedCount: 0,
    archivedText: ''
  },

  onShow() {
    require('../../services/bootstrap').ensure()
    const app = typeof getApp === 'function' ? getApp() : null
    if (app && app.globalData && app.globalData.bootError) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    if (!session.getBook()) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    this.refresh()
  },

  refresh() {
    try {
      session.refresh()
      const book = session.getBook()
      const bookId = session.getBookId()

      const archived = db.listBooks({ includeArchived: true }).filter(function (b) {
        return b.status !== 'active'
      }).length

      this.setData({
        book: book,
        bookColor: schema.normalizeBookColor(book && book.color),
        counts: {
          employees: employeeRepo.list(bookId, { status: 'all' }).length,
          projects: projectRepo.list(bookId, { status: 'all' }).length,
          units: unitRepo.list(bookId, { status: 'all' }).length,
          workTypes: workTypeRepo.list(bookId, { status: 'all' }).length,
          records: recordRepo.countActive(bookId)
        },
        archivedCount: archived,
        archivedText: archived > 0 ? ('（含 ' + archived + ' 个已归档）') : ''
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  go(e) {
    let url = e.currentTarget.dataset.url
    if (!url) return
    // 工量本从独立小程序搬进分包时，管理页 WXML 曾写成 /pages/xxx。
    // 这里做一次兼容归一化，避免旧缓存里的页面仍静默跳不到目标。
    if (url.indexOf('/packages/worklog/') !== 0 && url.indexOf('/pages/') === 0) {
      url = '/packages/worklog' + url
    }
    wx.navigateTo({
      url: url,
      fail: function (err) { ui.toastError('打开失败：' + ui.errText(err)) }
    })
  },

  onSwitchBook() {
    wx.navigateTo({
      url: '/packages/worklog/pages/books/books',
      fail: function (err) { ui.toastError('打开失败：' + ui.errText(err)) }
    })
  },

  // 载入示例数据已搬到「数据管理 → 其他」，入口统一收在一处
  goOpLog() {
    wx.navigateTo({
      url: '/packages/worklog/pages/op-log/op-log',
      fail: function (err) { ui.toastError('打开失败：' + ui.errText(err)) }
    })
  },

  goGuide() {
    wx.navigateTo({
      url: '/packages/worklog/pages/guide/guide',
      fail: function (err) { ui.toastError('打开失败：' + ui.errText(err)) }
    })
  },

  onModuleTab(e) { require("../../utils/moduleNav").go(e.detail.key) }

})
