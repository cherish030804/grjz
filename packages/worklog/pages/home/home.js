const session = require('../../services/session')
const recordService = require('../../services/recordService')
const db = require('../../storage/db')
const schema = require('../../storage/schema')
const paths = require('../../storage/paths')
const fsu = require('../../storage/fsutil')
const dateUtil = require('../../utils/date')
const ui = require('../../utils/ui')

Page({
  data: {
    book: null,
    bookColor: '#2f4858',
    todayText: '',
    weekday: '',
    overview: {
      recordCount: 0,
      employeeCount: 0,
      projectCount: 0
    },
    units: [],
    recent: [],
    lastBackupText: '',
    showBackupRemind: false,
    recordTotal: 0,
    dataSizeText: ''
  },

  onShow() {
    // 兜底：任何路径把用户送进工量本首页，都算「人在工量本」。
    // 只补空位（markIfEmpty），绝不覆盖用户在「我的」里的主动选择。
    require('../../../../utils/app-modes').markIfEmpty('worklog')
    require('../../services/bootstrap').ensure()
    const app = typeof getApp === 'function' ? getApp() : null
    if (app && app.globalData && app.globalData.bootError) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    const book = session.getBook()
    if (!book) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    this.refresh()
  },

  onPullDownRefresh() {
    this.refresh()
    wx.stopPullDownRefresh()
  },

  refresh() {
    try {
      session.refresh()
      const book = session.getBook()
      if (!book) {
        wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
        return
      }
      const bookId = book.id
      const overview = recordService.todayOverview(bookId)
      const recent = recordService.recent(bookId, 6)
      const settings = session.getAppSettings()

      let lastBackupText = '尚未备份'
      let showRemind = false
      if (settings.lastBackupAt) {
        const days = Math.floor((Date.now() - settings.lastBackupAt) / (24 * 3600 * 1000))
        lastBackupText = days <= 0 ? '今天已备份' : (days + ' 天前备份')
        showRemind = settings.backupReminderEnabled !== false && days >= 7
      } else {
        showRemind = settings.backupReminderEnabled !== false
        lastBackupText = '尚未备份'
      }

      this.setData({
        book: book,
        bookColor: schema.normalizeBookColor(book.color),
        todayText: overview.date,
        weekday: overview.weekday,
        overview: {
          recordCount: overview.recordCount,
          employeeCount: overview.employeeCount,
          projectCount: overview.projectCount
        },
        units: overview.units,
        recent: recent,
        lastBackupText: lastBackupText,
        showBackupRemind: showRemind,
        recordTotal: db.countAll(bookId).records,
        dataSizeText: this.calcSize(bookId)
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  calcSize(bookId) {
    try {
      const dir = paths.bookDir(bookId)
      const names = ['employees', 'projects', 'units', 'work-types', 'records']
      let total = 0
      for (let i = 0; i < names.length; i++) {
        total += fsu.fileSize(dir + '/' + names[i] + '.json')
      }
      return fsu.sizeText(total)
    } catch (e) {
      return ''
    }
  },

  onAdd() {
    wx.navigateTo({ url: '/packages/worklog/pages/record-form/record-form' })
  },

  onRecords() {
    wx.reLaunch({ url: '/packages/worklog/pages/records/records' })
  },

  onStats() {
    wx.reLaunch({ url: '/packages/worklog/pages/statistics/statistics' })
  },

  onEmployees() {
    wx.navigateTo({ url: '/packages/worklog/pages/employees/employees' })
  },

  onBooks() {
    wx.navigateTo({ url: '/packages/worklog/pages/books/books' })
  },

  onSwitchBook() {
    const self = this
    const books = db.listBooks({ includeArchived: false })
    if (books.length <= 1) {
      wx.navigateTo({ url: '/packages/worklog/pages/books/books' })
      return
    }
    const names = books.map(function (b) {
      return b.name + (b.id === session.getBookId() ? '（当前）' : '')
    })
    names.push('管理账本…')
    ui.actionSheet(names).then(function (index) {
      if (index < 0) return
      if (index === names.length - 1) {
        wx.navigateTo({ url: '/packages/worklog/pages/books/books' })
        return
      }
      const target = books[index]
      if (target.id === session.getBookId()) return
      try {
        session.switchBook(target.id)
        self.refresh()
        ui.toast('已切换到「' + target.name + '」')
      } catch (e) {
        ui.handleError(e)
      }
    })
  },

  onRecordTap(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/packages/worklog/pages/record-detail/record-detail?id=' + id })
  },

  onBackupNow() {
    wx.navigateTo({ url: '/packages/worklog/pages/data-management/data-management' })
  },
  onModuleTab(e) { require("../../utils/moduleNav").go(e.detail.key) }

})
