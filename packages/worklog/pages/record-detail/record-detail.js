const LIFE = require('../../utils/page-life')
const session = require('../../services/session')
const recordService = require('../../services/recordService')
const ui = require('../../utils/ui')
const LOG = require('../../../../utils/op-log')

Page(LIFE.withTimers({
  data: {
    r: null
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
      const r = recordService.detailView(bookId, this.id)
      if (!r) {
        ui.toast('记录不存在或已被永久删除')
        this.later(function () {
          wx.navigateBack()
        }, 800)
        return
      }
      if (r.deletedAt) {
        ui.toast('该记录在回收站中')
      }
      // 「查」也进日志：每次打开详情记一条，避免从编辑页返回时重复记录
      if (!this.__logged) {
        this.__logged = true
        LOG.add(LOG.KEY_WORKLOG, '查看记录', recordService.brief(bookId, r))
      }
      this.setData({ r: r })
    } catch (e) {
      ui.handleError(e)
    }
  },

  onEdit() {
    if (this.data.r && this.data.r.deletedAt) {
      ui.toast('回收站中的记录不能编辑，请先恢复')
      return
    }
    wx.navigateTo({ url: '/packages/worklog/pages/record-form/record-form?id=' + this.id })
  },

  onDelete() {
    const self = this
    ui.confirm({
      title: '删除记录',
      content: '删除后记录会进入回收站，可以随时恢复。',
      confirmText: '删除'
    }).then(function (ok) {
      if (!ok) return
      try {
        recordService.softDelete(session.getBookId(), self.id)
        ui.toastOk('已移入回收站')
        self.later(function () {
          wx.navigateBack()
        }, 500)
      } catch (e) {
        ui.handleError(e)
      }
    })
  },

  onRestore() {
    const self = this
    try {
      recordService.restore(session.getBookId(), this.id)
      ui.toastOk('已恢复')
      self.load()
    } catch (e) {
      ui.handleError(e)
    }
  }
}))
