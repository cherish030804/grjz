const session = require('../../services/session')
const backupService = require('../../services/backupService')
const autoBackup = require('../../services/autoBackup')
const exportService = require('../../services/exportService')
const importService = require('../../services/importService')
const importStore = require('../../services/importStore')
const recordRepo = require('../../repositories/recordRepo')
const paths = require('../../storage/paths')
const fsu = require('../../storage/fsutil')
const filePick = require('../../utils/filePick')
const fileExport = require('../../utils/fileExport')
const dateUtil = require('../../utils/date')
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


Page({
  data: {
    lastBackupText: '尚未备份',
    recordCount: 0,
    localBackups: [],
    bookName: '',
    busy: false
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

  /* ---------------- 备份 ---------------- */

  onBackupCurrent() {
    this.doBackup('current')
  },

  onBackupAll() {
    this.doBackup('all')
  },

  doBackup(scope) {
    if (this.data.busy) return
    this.setData({ busy: true })
    ui.loading('正在生成备份')
    try {
      const res = backupService.exportBackup(scope, session.getBookId())
      ui.hideLoading()
      this.setData({ busy: false })
      this.refresh()

      const c = res.counts
      wx.showModal({
        title: '备份已生成',
        content: '账本 ' + c.books + ' 个\n员工 ' + c.employees + ' 人\n工作记录 ' + c.records + ' 条\n文件大小 ' + fsu.sizeText(res.size),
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
    const self = this
    let backup
    try {
      backup = fsu.readJSONOr(item.path, null)
    } catch (e) {
      backup = null
    }
    if (!backup) {
      ui.toast('备份文件读取失败')
      return
    }
    this.confirmRestore(backup, item.name)
  },

  /* ---------------- 恢复 ---------------- */

  onRestore() {
    const self = this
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
        ui.toast('文件不是有效的 JSON')
        return
      }
      self.confirmRestore(backup, file.name)
    })
  },

  confirmRestore(backup, fileName) {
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
        '\n账本 ' + s.books + ' 个，工作记录 ' + s.records + ' 条' + warn +
        '\n\n将恢复为新账本，不会覆盖现有数据。',
      confirmText: '开始恢复',
      confirmColor: '#2f4858',
      success: function (res) {
        if (!res.confirm) return
        self.doRestore(backup)
      }
    })
  },

  doRestore(backup) {
    ui.loading('正在恢复')
    try {
      autoBackup.snapshotBefore('restore')
      const result = backupService.restoreBackup(backup, { mode: 'newBook', skipDuplicates: true })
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
      fileExport.deliver(res.filePath, res.fileName, function () {})
    } catch (e) {
      ui.handleError(e)
    }
  },

  onExportEmployees() {
    try {
      const res = exportService.exportEmployees(session.getBookId(), dateUtil.fileStamp())
      fileExport.deliver(res.filePath, res.fileName, function () {})
    } catch (e) {
      ui.handleError(e)
    }
  },

  onExportProjects() {
    try {
      const res = exportService.exportProjects(session.getBookId(), dateUtil.fileStamp())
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

  onStorageInfo() {
    try {
      let total = 0
      const dirs = [paths.backupsDir, paths.exportsDir, paths.importsDir]
      for (let i = 0; i < dirs.length; i++) {
        const files = fsu.listFilesWithStat(dirs[i])
        for (let j = 0; j < files.length; j++) total += files[j].size
      }
      wx.showModal({
        title: '本地文件占用',
        content: '备份、导出与导入报告共占用 ' + fsu.sizeText(total) + '。\n\n清理这些文件不会影响账本数据，但会删除历史备份。',
        showCancel: false
      })
    } catch (e) {
      ui.handleError(e)
    }
  }
})
