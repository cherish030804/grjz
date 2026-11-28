const session = require('../../services/session')
const db = require('../../storage/db')
const recordRepo = require('../../repositories/recordRepo')
const employeeRepo = require('../../repositories/employeeRepo')
const projectRepo = require('../../repositories/projectRepo')
const unitRepo = require('../../repositories/unitRepo')
const workTypeRepo = require('../../repositories/workTypeRepo')
const ui = require('../../utils/ui')

Page({
  data: {
    book: null,
    bookColor: '#4F6B7A',
    counts: {
      employees: 0,
      projects: 0,
      units: 0,
      workTypes: 0,
      records: 0,
      deleted: 0
    },
    archivedCount: 0,
    archivedText: ''
  },

  onShow() {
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

      const deleted = recordRepo.queryAll(bookId, { onlyDeleted: true }).length
      const archived = db.listBooks({ includeArchived: true }).filter(function (b) {
        return b.status !== 'active'
      }).length

      this.setData({
        book: book,
        bookColor: (book && book.color) || '#4F6B7A',
        counts: {
          employees: employeeRepo.list(bookId, { status: 'all' }).length,
          projects: projectRepo.list(bookId, { status: 'all' }).length,
          units: unitRepo.list(bookId, { status: 'all' }).length,
          workTypes: workTypeRepo.list(bookId, { status: 'all' }).length,
          records: recordRepo.countActive(bookId),
          deleted: deleted
        },
        archivedCount: archived,
        archivedText: archived > 0 ? ('（含 ' + archived + ' 个已归档）') : ''
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  go(e) {
    const url = e.currentTarget.dataset.url
    if (!url) return
    wx.navigateTo({ url: url })
  },

  onSwitchBook() {
    wx.navigateTo({ url: '/packages/worklog/pages/books/books' })
  },
  onModuleTab(e) { require("../../utils/moduleNav").go(e.detail.key) }

})
