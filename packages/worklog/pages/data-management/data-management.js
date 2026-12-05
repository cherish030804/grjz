const session = require('../../services/session')
const backupService = require('../../services/backupService')
const autoBackup = require('../../services/autoBackup')
const exportService = require('../../services/exportService')
const importService = require('../../services/importService')
const importStore = require('../../services/importStore')
const storageReport = require('../../services/storageReport')
const demoData = require('../../services/demoData')
const db = require('../../storage/db')
const recordRepo = require('../../repositories/recordRepo')
const filePick = require('../../utils/filePick')
const fileExport = require('../../utils/fileExport')
const dateUtil = require('../../utils/date')
const LOG = require('../../../../utils/op-log')
const ui = require('../../utils/ui')

function isBlankRow(row) {
  if (!row || !row.length) return true
  for (let i = 0; i < row.length; i++) {
    if (String(row[i] === undefined || row[i] === null ? '' : row[i]).trim() !== '') return false
  }
  return true
}

/** 去掉表格尾部的空白行（Excel 里常见），中间空行保留以便报错时行号对得上 */
function trimTable(rows) {
  const out = rows.slice()
  while (out.length && isBlankRow(out[out.length - 1])) out.pop()
  return out
}

// 占用面板里每类文件的删除确认文案：删之前把「删了什么、后果是什么」说清楚
const USAGE_DELETE = {
  log: {
    title: '清空操作日志？',
    confirmText: '清空日志',
    content: function (g) {
      return '将删除本机上的 ' + g.files + ' 条操作记录（' + g.sizeText + '）。\n\n' +
        '只删操作记录，不影响账本与工作记录。此操作不可撤销。'
    }
  },
  backups: {
    title: '删除全部备份文件？',
    confirmText: '全部删除',
    content: function (g) {
      return '将删除 ' + g.files + ' 个备份文件（' + g.sizeText + '）。\n\n' +
        '删掉后这些备份不能再用来恢复账本。建议先确认最近一次备份已经「发送给聊天」或「保存到手机」。'
    }
  },
  exports: {
    title: '删除全部导出文件？',
    confirmText: '全部删除',
    content: function (g) {
      return '将删除 ' + g.files + ' 个导出文件（' + g.sizeText + '）。\n\n' +
        '刚生成还没发送 / 保存到手机的文件也会被删掉。账本与工作记录不受影响。'
    }
  },
  imports: {
    title: '删除全部导入报告？',
    confirmText: '全部删除',
    content: function (g) {
      return '将删除 ' + g.files + ' 个导入报告（' + g.sizeText + '）。\n\n' +
        '报告只用于回看导入核对结果，删掉不影响已经导入的记录。'
    }
  },
  temp: {
    title: '删除临时文件？',
    confirmText: '全部删除',
    content: function (g) {
      return '将删除 ' + g.files + ' 个临时文件（' + g.sizeText + '）。\n\n' +
        '这些是写入过程中的中转文件，删掉不影响已有数据。'
    }
  }
}

Page({
  data: {
    lastBackupText: '尚未备份',
    recordCount: 0,
    localBackups: [],
    bookName: '',
    busy: false,
    // 本地文件占用弹层
    usageSheet: false,
    usage: { groups: [], totalText: '0 KB', totalFiles: 0, rootPath: '', bookCount: 0, recordCount: 0 }
  },

  noop() {},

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
      const settings = session.getAppSettings()
      const backups = backupService.listBackups().slice(0, 6)

      this.setData({
        bookName: book ? book.name : '',
        recordCount: recordRepo.countActive(session.getBookId()),
        lastBackupText: settings.lastBackupAt ? dateUtil.formatTimestamp(settings.lastBackupAt) : '尚未备份',
        localBackups: backups
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  /* ---------------- 备份（默认 Excel） ---------------- */

  onBackupAll() {
    this.doBackup('all', 'xlsx')
  },

  onBackupCurrent() {
    this.doBackup('current', 'xlsx')
  },

  onBackupJson() {
    this.doBackup('all', 'json')
  },

  doBackup(scope, format) {
    if (this.data.busy) return
    this.setData({ busy: true })
    ui.loading(format === 'json' ? '正在生成完整备份' : '正在生成 Excel 备份')
    try {
      const res = format === 'json'
        ? backupService.exportBackup(scope, session.getBookId())
        : backupService.exportBackupExcel(scope, session.getBookId())
      ui.hideLoading()
      this.setData({ busy: false })
      this.refresh()

      LOG.add(LOG.KEY_WORKLOG,
        format === 'json' ? '备份为 JSON（完整）' : '备份为 Excel',
        (scope === 'all' ? '全部账本' : '当前账本') + ' · ' + res.counts.records + ' 条记录')

      const c = res.counts
      wx.showModal({
        title: '备份已生成',
        content: '账本 ' + c.books + ' 个\n员工 ' + c.employees + ' 人\n工作记录 ' + c.records + ' 条\n文件大小 ' + fileSizeText(res.size),
        confirmText: '发送文件',
        cancelText: '稍后',
        success: function (r) {
          if (r.confirm) {
            fileExport.deliver(res.filePath, res.fileName, function () {})
          }
        }
      })
    } catch (e) {
      ui.hideLoading()
      this.setData({ busy: false })
      ui.handleError(e)
    }
  },

  onLocalBackupTap(e) {
    const index = e.currentTarget.dataset.index
    const item = this.data.localBackups[index]
    if (!item) return

    const self = this
    ui.actionSheet(['恢复为新账本', '发送 / 保存文件']).then(function (i) {
      if (i === 0) self.restoreFromLocal(item)
      if (i === 1) fileExport.deliver(item.path, item.name, function () {})
    })
  },

  restoreFromLocal(item) {
    let backup
    try {
      backup = backupService.readBackupAt(item.path, item.name)
    } catch (e) {
      backup = null
    }
    if (!backup) {
      ui.toast('备份文件读取失败')
      return
    }
    this.confirmRestore(backup, item.name, item.format)
  },

  /* ---------------- 恢复 ---------------- */

  // 默认走 Excel；JSON 作为备用格式保留
  onRestoreExcel() {
    const self = this
    filePick.chooseAndReadBinary(['xlsx'], function (err, file) {
      if (err) {
        ui.toastError(err)
        return
      }
      if (!file) return
      self.parseAndConfirm({ name: file.name, bytes: file.bytes })
    })
  },

  onRestoreJson() {
    const self = this
    filePick.chooseAndRead(['json'], function (err, file) {
      if (err) {
        ui.toastError(err)
        return
      }
      if (!file) return
      self.parseAndConfirm({ name: file.name, text: file.text })
    })
  },

  parseAndConfirm(file) {
    let parsed
    try {
      parsed = backupService.parseBackupFile(file)
    } catch (e) {
      ui.toast(e && e.message ? e.message : '文件无法解析')
      return
    }
    this.confirmRestore(parsed.backup, file.name, parsed.format)
  },

  confirmRestore(backup, fileName, format) {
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
    const warn = check.warnings.length ? ('\n\n提示：' + check.warnings[0]) : ''
    const self = this

    wx.showModal({
      title: '确认恢复',
      content: '文件：' + (fileName || '未知') +
        '\n格式：' + (format === 'json' ? 'JSON 完整备份' : 'Excel 备份') +
        '\n账本 ' + s.books + ' 个，工作记录 ' + s.records + ' 条' + warn +
        '\n\n将恢复为新账本，不会覆盖现有数据。',
      confirmText: '开始恢复',
      confirmColor: '#2f4858',
      success: function (res) {
        if (!res.confirm) return
        self.doRestore(backup, format)
      }
    })
  },

  doRestore(backup, format) {
    ui.loading('正在恢复')
    try {
      autoBackup.snapshotBefore('restore', true)
      const result = backupService.restoreBackup(backup, { mode: 'newBook', skipDuplicates: true })
      LOG.add(LOG.KEY_WORKLOG, '从备份恢复',
        (format === 'json' ? 'JSON' : 'Excel') + ' · ' + result.books + ' 个账本、' + result.records + ' 条记录')
      session.refresh()
      ui.hideLoading()
      this.refresh()
      wx.showModal({
        title: '恢复完成',
        content: '已恢复 ' + result.books + ' 个账本、' + result.records + ' 条记录' +
          (result.duplicates ? ('\n跳过重复 ' + result.duplicates + ' 条') : '') +
          (result.skipped ? ('\n跳过无效 ' + result.skipped + ' 条') : ''),
        showCancel: false
      })
    } catch (e) {
      ui.hideLoading()
      ui.handleError(e)
    }
  },

  /* ---------------- 导出 ---------------- */

  onExportRecords() {
    const bookId = session.getBookId()
    const records = recordRepo.queryAll(bookId, {})
    if (!records.length) {
      ui.toast('当前账本还没有工作记录')
      return
    }
    try {
      const dp = session.getDecimalPlaces()
      const res = exportService.exportRecords(bookId, records, dp, dateUtil.fileStamp())
      LOG.add(LOG.KEY_WORKLOG, '导出工作记录 Excel', '当前账本 ' + records.length + ' 条记录')
      fileExport.deliver(res.filePath, res.fileName, function () {})
    } catch (e) {
      ui.handleError(e)
    }
  },

  onExportRecordsCsv() {
    const bookId = session.getBookId()
    const records = recordRepo.queryAll(bookId, {})
    if (!records.length) {
      ui.toast('当前账本还没有工作记录')
      return
    }
    try {
      const res = exportService.exportRecordsCsv(bookId, records, dateUtil.fileStamp())
      LOG.add(LOG.KEY_WORKLOG, '导出工作记录 CSV（备用）', '当前账本 ' + records.length + ' 条记录')
      fileExport.deliver(res.filePath, res.fileName, function () {})
    } catch (e) {
      ui.handleError(e)
    }
  },

  onExportEmployees() {
    try {
      const res = exportService.exportEmployees(session.getBookId(), dateUtil.fileStamp())
      LOG.add(LOG.KEY_WORKLOG, '导出员工列表 Excel', '')
      fileExport.deliver(res.filePath, res.fileName, function () {})
    } catch (e) {
      ui.handleError(e)
    }
  },

  onExportProjects() {
    try {
      const res = exportService.exportProjects(session.getBookId(), dateUtil.fileStamp())
      LOG.add(LOG.KEY_WORKLOG, '导出项目列表 Excel', '')
      fileExport.deliver(res.filePath, res.fileName, function () {})
    } catch (e) {
      ui.handleError(e)
    }
  },

  /* ---------------- 导入 ---------------- */

  onImportExcel() {
    const self = this
    filePick.chooseAndReadBinary(['xlsx'], function (err, file) {
      if (err) {
        ui.toastError(err)
        return
      }
      if (!file) return

      let table
      let sheetName = ''
      try {
        const res = importService.readTable(file.bytes, { sheetName: exportService.RECORD_SHEET })
        table = trimTable(res.rows || [])
        sheetName = res.sheetName || ''
      } catch (e) {
        ui.toast(e && e.message ? e.message : '文件解析失败，请确认为 .xlsx 格式')
        return
      }

      if (!table.length || isBlankRow(table[0])) {
        ui.toast('表格里没有找到表头')
        return
      }
      if (table.length < 2) {
        ui.toast('文件里只有表头，没有数据行')
        return
      }

      const headers = table[0].map(function (h) {
        return String(h === undefined || h === null ? '' : h).trim()
      })
      const mapping = importService.autoMap(headers)
      if (mapping.work_date === undefined || mapping.employee_name === undefined ||
        mapping.project_name === undefined || mapping.quantity === undefined ||
        mapping.unit_name === undefined) {
        wx.showModal({
          title: '表头无法识别',
          content: '表格第一行需要包含：工作日期、员工姓名、项目名称、工作数量、单位。\n\n当前表头：' +
            headers.filter(function (h) { return h }).join('、').slice(0, 80),
          showCancel: false
        })
        return
      }

      importStore.setImport({
        fileName: file.name,
        sizeText: filePick.sizeText(file.size),
        sheetName: sheetName,
        table: table,
        // 空表头列显示成「第 N 列」，避免字段映射里出现一排空白选项
        headers: headers.map(function (h, i) {
          return h || ('第 ' + (i + 1) + ' 列')
        }),
        mapping: mapping
      })
      wx.navigateTo({ url: '/packages/worklog/pages/import-preview/import-preview' })
    })
  },

  onRecycleBin() {
    wx.navigateTo({ url: '/packages/worklog/pages/recycle-bin/recycle-bin' })
  },

  /* ---------------- 载入示例数据 ---------------- */

  // 从「管理」搬到这里：示例数据本质是往当前账本写一套演示内容，属于数据管理动作。
  // 载入前一律二次确认，并把当前账本已有数据说清楚（会被整体覆盖）。
  onLoadDemo() {
    const self = this
    let info
    try {
      info = demoData.describe(session.getBookId())
    } catch (e) {
      ui.handleError(e)
      return
    }
    wx.showModal({
      title: '确认载入示例数据？',
      content: info.text + '\n\n此操作会写入操作日志，且只影响当前账本。',
      confirmText: '仍然载入',
      cancelText: '再想想',
      success: function (res) {
        if (!res.confirm) return
        try {
          const out = demoData.apply(session.getBookId())
          LOG.add(LOG.KEY_WORKLOG, '载入示例数据', info.text.slice(0, 50))
          self.refresh()
          wx.showToast({
            title: '已写入 ' + out.records + ' 条示例记录',
            icon: 'none'
          })
        } catch (e) {
          ui.handleError(e)
        }
      }
    })
  },

  /* ---------------- 本地文件占用 ---------------- */

  onStorageInfo() {
    try {
      const usage = storageReport.reportWithLog()
      this.setData({ usage: usage, usageSheet: true })
    } catch (e) {
      ui.handleError(e)
    }
  },

  closeUsage() {
    this.setData({ usageSheet: false })
  },

  // 占用面板里的「删除」：日志 / 备份 / 导出 / 导入报告 / 临时文件都能就地清掉。
  // 账本数据不给入口——那条路走「清除本地所有数据」，两道确认。
  onDeleteUsage(e) {
    const key = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) || ''
    const groups = this.data.usage.groups || []
    const group = groups.filter(function (g) { return g.key === key })[0]
    if (!group || !group.deletable || this.data.busy) return
    const self = this
    const plan = USAGE_DELETE[key]
    if (!plan) return
    wx.showModal({
      title: plan.title,
      content: plan.content(group),
      confirmText: plan.confirmText,
      cancelText: '取消',
      confirmColor: '#c0392b',
      success: function (res) {
        if (!res.confirm) return
        self.deleteUsageGroup(key)
      }
    })
  },

  deleteUsageGroup(key) {
    if (key === 'log') {
      LOG.clear(LOG.KEY_WORKLOG)
      this.refreshUsage()
      wx.showToast({ title: '操作日志已清空', icon: 'none' })
      return
    }
    const out = storageReport.purge(key)
    if (out.error === 'PROTECTED') return
    // 删完立刻重算占用，弹层里的数字与进度条跟着变；
    // 页面上的本地备份列表也要刷新，别留着一排已经不存在的文件
    this.refreshUsage()
    this.refresh()
    wx.showToast({
      title: out.error === 'READ_FAILED' ? '读取目录失败，没有删除'
        : ('已删除 ' + out.removed + ' 个' + (out.failed ? '，' + out.failed + ' 个失败' : '')),
      icon: 'none'
    })
  },

  refreshUsage() {
    try {
      this.setData({ usage: storageReport.reportWithLog() })
    } catch (e) {}
  },

  /* ---------------- 清除本地所有数据 ---------------- */

  onWipeAll() {
    if (this.data.busy) return
    const self = this
    // 第 1 关：把后果说清楚，并提醒先备份
    wx.showModal({
      title: '清除本地所有数据',
      content: '将删除本机上工量本的全部内容：账本、员工、项目、单位、标签、工作记录，以及所有备份、导出与导入文件。\n\n删除后无法恢复，也无法通过小程序找回。建议先「备份为 Excel」并发给自己。\n\n确定要继续吗？',
      confirmText: '我已备份',
      cancelText: '取消',
      success: function (r1) {
        if (!r1.confirm) return
        self.wipeStep2()
      }
    })
  },

  wipeStep2() {
    const self = this
    let usage = { totalText: '0 KB', totalFiles: 0, bookCount: 0, recordCount: 0 }
    try {
      usage = storageReport.report()
    } catch (e) {}

    // 第 2 关：把「要删掉多少」摆出来，数字对不上时用户能及时收手
    wx.showModal({
      title: '再确认一次',
      content: '即将删除：\n账本 ' + usage.bookCount + ' 个\n工作记录 ' + usage.recordCount + ' 条\n本机文件 ' + usage.totalFiles + ' 个，共 ' + usage.totalText + '\n\n这一步不可撤销。',
      confirmText: '确认删除',
      cancelText: '再想想',
      confirmColor: '#c0392b',
      success: function (r2) {
        if (!r2.confirm) return
        self.wipeStep3()
      }
    })
  },

  wipeStep3() {
    const self = this
    // 第 3 关：最终确认，明确写清「不进回收站、无法找回」
    wx.showModal({
      title: '最后确认',
      content: '清除后数据不会进入回收站，也无法通过任何方式恢复。\n\n真的确定清除全部本地数据吗？',
      confirmText: '清除全部数据',
      cancelText: '取消',
      confirmColor: '#c0392b',
      success: function (r3) {
        if (!r3.confirm) return
        self.doWipe()
      }
    })
  },

  doWipe() {
    ui.loading('正在清除')
    try {
      // 不做快照：留一份快照等于没清干净
      const removed = db.wipeAll(function () {
        return storageReport.totals()
      })
      // 操作日志存在 wx storage 里，不在数据目录内，需要单独清
      LOG.clear(LOG.KEY_WORKLOG)
      session.refresh()
      ui.hideLoading()

      wx.showModal({
        title: '已清除',
        content: '已删除 ' + removed.files + ' 个文件，共 ' + fileSizeText(removed.size) + '。\n\n小程序将回到初始状态。',
        showCancel: false,
        success: function () {
          wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
        }
      })
    } catch (e) {
      ui.hideLoading()
      ui.handleError(e)
    }
  }
})

/** 与 fsutil.sizeText 同口径，页面内不引文件系统模块 */
function fileSizeText(bytes) {
  const n = bytes || 0
  if (n <= 0) return '0 KB'
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  return (n / 1024 / 1024).toFixed(2) + ' MB'
}
