const SETUP = require('../../utils/page-setup')
const db = require('../../storage/db')
const session = require('../../services/session')
const backupService = require('../../services/backupService')
const filePick = require('../../utils/filePick')
const ui = require('../../utils/ui')
const LOG = require('../../../../utils/op-log')

Page(SETUP.setup({
  data: {
    name: '',
    canCreate: false,
    bootError: '',
    busy: false
  },

  noop() {},
  onLoad() {
    require('../../services/bootstrap').ensure()
    const app = getApp()
    const bootError = (app.globalData && app.globalData.bootError) || ''
    this.setData({ bootError: bootError })

    if (bootError) return

    try {
      const books = db.listBooks({ includeArchived: false })
      if (books.length > 0) {
        wx.reLaunch({ url: '/packages/worklog/pages/home/home' })
      }
    } catch (e) {
      this.setData({ bootError: ui.errText(e) })
    }
  },

  onInput(e) {
    const name = e.detail.value
    this.setData({
      name: name,
      canCreate: name.trim().length > 0
    })
  },

  onCreate() {
    if (this.data.busy) return
    const name = this.data.name.trim()
    if (!name) {
      ui.toast('请先填写账本名称')
      return
    }
    this.setData({ busy: true })
    ui.loading('正在创建')
    try {
      db.bootstrap()
      const book = db.createBook({ name: name })
      session.refresh()
      session.switchBook(book.id)
      LOG.add(LOG.KEY_WORKLOG, '新建账本', book.name)
      ui.hideLoading()
      ui.toastOk('创建成功')
      this.later(function () {
        wx.reLaunch({ url: '/packages/worklog/pages/home/home' })
      }, 400)
    } catch (e) {
      ui.hideLoading()
      this.setData({ busy: false })
      ui.handleError(e)
    }
  },

  onRestore() {
    const self = this
    if (this.data.busy) return
    filePick.chooseAndRead(['json'], function (err, file) {
      if (err) {
        ui.toastError(err)
        return
      }
      if (!file) return

      let backup
      try {
        backup = JSON.parse(file.text)
      } catch (e) {
        ui.toast('文件不是有效的 JSON，无法恢复')
        return
      }

      const check = backupService.validateBackup(backup)
      if (!check.ok) {
        wx.showModal({
          title: '备份文件不可用',
          content: check.errors.slice(0, 5).join('\n'),
          showCancel: false
        })
        return
      }

      const s = check.summary
      wx.showModal({
        title: '确认恢复',
        content: '备份包含 ' + s.books + ' 个账本、' + s.records + ' 条工作记录。\n\n将恢复为新账本，不会覆盖任何现有数据。',
        confirmText: '开始恢复',
        confirmColor: '#2f4858',
        success: function (res) {
          if (!res.confirm) return
          self.doRestore(backup)
        }
      })
    })
  },

  doRestore(backup) {
    this.setData({ busy: true })
    ui.loading('正在恢复')
    try {
      db.bootstrap()
      const result = backupService.restoreBackup(backup, { mode: 'newBook', skipDuplicates: true })
      session.refresh()
      ui.hideLoading()
      wx.showModal({
        title: '恢复完成',
        content: '已恢复 ' + result.books + ' 个账本、' + result.records + ' 条工作记录' +
          (result.duplicates ? ('\n跳过重复 ' + result.duplicates + ' 条') : '') +
          (result.skipped ? ('\n跳过无效 ' + result.skipped + ' 条') : ''),
        showCancel: false,
        success: function () {
          wx.reLaunch({ url: '/packages/worklog/pages/home/home' })
        }
      })
    } catch (e) {
      ui.hideLoading()
      this.setData({ busy: false })
      ui.handleError(e)
    }
  },

  onRetry() {
    // 先真正重试初始化，再回到欢迎页；失败状态由 ensure() 自己写入 / 清除。
    require('../../services/bootstrap').ensure()
    wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
  }
}))
