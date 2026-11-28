const session = require('../../services/session')
const recordRepo = require('../../repositories/recordRepo')
const recordService = require('../../services/recordService')
const dateUtil = require('../../utils/date')
const { toScaled, formatScaled } = require('../../utils/decimal')
const ui = require('../../utils/ui')
const LOG = require('../../../../utils/op-log')

Page({
  data: {
    list: [],
    count: 0
  },

  onShow() {
    if (!session.getBook()) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    this.load()
  },

  load() {
    try {
      const bookId = session.getBookId()
      const dp = session.getDecimalPlaces()
      const records = recordRepo.queryAll(bookId, { onlyDeleted: true })

      const view = records.map(function (r) {
        return {
          id: r.id,
          employeeName: r.employeeName,
          projectName: r.projectName,
          workDate: r.workDate,
          qtyText: formatScaled(toScaled(r.quantity, dp), dp),
          unitName: r.unitName,
          workTypeName: r.workTypeName,
          deletedAtText: dateUtil.formatTimestamp(r.deletedAt)
        }
      })

      this.setData({ list: view, count: view.length })
    } catch (e) {
      ui.handleError(e)
    }
  },

  onRestore(e) {
    const id = e.currentTarget.dataset.id
    const self = this
    try {
      recordService.restore(session.getBookId(), id)
      ui.toastOk('已恢复')
      self.load()
    } catch (err) {
      ui.handleError(err)
    }
  },

  onPurge(e) {
    const id = e.currentTarget.dataset.id
    const self = this
    ui.dangerConfirm('永久删除', '永久删除后无法恢复，也不会再参与任何统计。', '永久删除').then(function (ok) {
      if (!ok) return
      try {
        recordService.purge(session.getBookId(), id)
        ui.toastOk('已永久删除')
        self.load()
      } catch (err) {
        ui.handleError(err)
      }
    })
  },

  onClear() {
    const self = this
    if (this.data.count === 0) return
    ui.dangerConfirm('清空回收站', '将永久删除回收站中的 ' + this.data.count + ' 条记录，此操作不可撤销。', '全部删除').then(function (ok) {
      if (!ok) return
      try {
        const n = recordRepo.purgeAllDeleted(session.getBookId())
        if (n > 0) LOG.add(LOG.KEY_WORKLOG, '清空回收站', '永久删除 ' + n + ' 条记录')
        ui.toastOk('已删除 ' + n + ' 条')
        self.load()
      } catch (err) {
        ui.handleError(err)
      }
    })
  }
})
