const session = require('../../services/session')
const db = require('../../storage/db')
const schema = require('../../storage/schema')
const unitRepo = require('../../repositories/unitRepo')
const workTypeRepo = require('../../repositories/workTypeRepo')
const ui = require('../../utils/ui')

const DP_OPTIONS = ['整数（0 位小数）', '1 位小数', '2 位小数', '3 位小数']

Page({
  data: {
    bookName: '',
    unitOptions: ['不设置'],
    unitIndex: 0,
    typeOptions: ['不设置'],
    typeIndex: 0,
    dpOptions: DP_OPTIONS,
    dpIndex: 2,
    allowDecimal: true,
    defaultToday: true,
    timeCurrent: true,
    showWorkType: true,
    autoBackup: true,
    backupRemind: true,
    version: schema.APP_VERSION,
    lastBackupText: '尚未备份'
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
      session.refresh()
      const bookId = session.getBookId()
      const book = session.getBook()
      const bs = session.getBookSettings()
      const as = session.getAppSettings()

      const units = unitRepo.list(bookId, { status: 'active' })
      const types = workTypeRepo.list(bookId, { status: 'active' })

      this.unitIds = [''].concat(units.map(function (u) { return u.id }))
      this.typeIds = [''].concat(types.map(function (t) { return t.id }))

      const dp = typeof bs.decimalPlaces === 'number' ? bs.decimalPlaces : 2
      const uIndex = bs.defaultUnitId ? this.unitIds.indexOf(bs.defaultUnitId) : 0
      const tIndex = bs.defaultWorkTypeId ? this.typeIds.indexOf(bs.defaultWorkTypeId) : 0

      this.setData({
        bookName: book ? book.name : '',
        unitOptions: ['不设置'].concat(units.map(function (u) { return u.name })),
        unitIndex: uIndex < 0 ? 0 : uIndex,
        typeOptions: ['不设置'].concat(types.map(function (t) { return t.name })),
        typeIndex: tIndex < 0 ? 0 : tIndex,
        dpIndex: Math.min(Math.max(dp, 0), 3),
        allowDecimal: bs.allowDecimalQuantity !== false,
        defaultToday: as.defaultWorkDate !== 'none',
        timeCurrent: as.defaultWorkTime !== 'none',
        showWorkType: as.showWorkType !== false,
        autoBackup: as.autoBackupEnabled !== false,
        backupRemind: as.backupReminderEnabled !== false,
        lastBackupText: as.lastBackupAt ? require('../../utils/date').formatTimestamp(as.lastBackupAt) : '尚未备份'
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  onUnitChange(e) {
    const index = Number(e.detail.value)
    try {
      db.updateBookSettings(session.getBookId(), { defaultUnitId: this.unitIds[index] || null })
      session.refresh()
      this.setData({ unitIndex: index })
    } catch (err) {
      ui.handleError(err)
    }
  },

  onTypeChange(e) {
    const index = Number(e.detail.value)
    try {
      db.updateBookSettings(session.getBookId(), { defaultWorkTypeId: this.typeIds[index] || null })
      session.refresh()
      this.setData({ typeIndex: index })
    } catch (err) {
      ui.handleError(err)
    }
  },

  onDpChange(e) {
    const index = Number(e.detail.value)
    const self = this
    const hasRecords = require('../../repositories/recordRepo').countActive(session.getBookId()) > 0

    function apply() {
      try {
        db.updateBookSettings(session.getBookId(), { decimalPlaces: index })
        session.refresh()
        self.setData({ dpIndex: index })
        ui.toast('已调整为最多 ' + index + ' 位小数')
      } catch (err) {
        ui.handleError(err)
      }
    }

    if (hasRecords && index < this.data.dpIndex) {
      ui.confirm({
        title: '减少小数位数',
        content: '已有记录可能包含更多位小数。汇总统计会按新的位数展示，原始记录不会被修改。'
      }).then(function (ok) {
        if (ok) apply()
      })
      return
    }
    apply()
  },

  onAllowDecimal(e) {
    const value = e.detail.value
    try {
      db.updateBookSettings(session.getBookId(), { allowDecimalQuantity: value })
      session.refresh()
      this.setData({ allowDecimal: value })
    } catch (err) {
      ui.handleError(err)
    }
  },

  onDefaultToday(e) {
    const value = e.detail.value
    this.saveAppSettings({ defaultWorkDate: value ? 'today' : 'none' })
    this.setData({ defaultToday: value })
  },

  onTimeCurrent(e) {
    const value = e.detail.value
    this.saveAppSettings({ defaultWorkTime: value ? 'current' : 'none' })
    this.setData({ timeCurrent: value })
  },

  onShowWorkType(e) {
    const value = e.detail.value
    this.saveAppSettings({ showWorkType: value })
    this.setData({ showWorkType: value })
  },

  onAutoBackup(e) {
    const value = e.detail.value
    this.saveAppSettings({ autoBackupEnabled: value })
    this.setData({ autoBackup: value })
  },

  onBackupRemind(e) {
    const value = e.detail.value
    this.saveAppSettings({ backupReminderEnabled: value })
    this.setData({ backupRemind: value })
  },

  saveAppSettings(patch) {
    try {
      db.updateSettings(patch)
    } catch (e) {
      ui.handleError(e)
    }
  },

  onDataManagement() {
    wx.navigateTo({ url: '/packages/worklog/pages/data-management/data-management' })
  },

  onAbout() {
    wx.showModal({
      title: '工量本 V' + schema.APP_VERSION,
      content: '每日工作量记录与统计工具。\n\n所有数据仅保存在本机，不使用云服务、不收集个人信息。\n\n请定期在「数据管理」中导出备份，防止设备数据丢失。',
      showCancel: false,
      confirmText: '知道了'
    })
  }
})
