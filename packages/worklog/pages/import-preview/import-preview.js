const session = require('../../services/session')
const importService = require('../../services/importService')
const importStore = require('../../services/importStore')
const autoBackup = require('../../services/autoBackup')
const { IMPORT_FIELDS } = require('../../constants/importFields')
const fileExport = require('../../utils/fileExport')
const ui = require('../../utils/ui')

const STATUS_TEXT = {
  ok: '新增',
  overwrite: '覆盖',
  duplicate: '疑似重复',
  error: '数据错误'
}

Page({
  data: {
    ready: false,
    fileName: '',
    sizeText: '',
    sheetName: '',
    bookName: '',
    headerOptions: [],
    mappingFields: [],
    showMapping: false,
    strategy: 'skip',
    stats: {
      total: 0,
      ok: 0,
      overwrite: 0,
      error: 0,
      duplicate: 0,
      newEmployees: 0,
      newProjects: 0,
      newUnits: 0,
      newTypes: 0
    },
    newNames: [],
    hasRecordId: true,
    previewRows: [],
    previewTruncated: false,
    committing: false
  },

  onLoad() {
    const data = importStore.getImport()
    if (!data) {
      ui.toast('导入数据已失效，请重新选择文件')
      setTimeout(function () {
        wx.navigateBack()
      }, 800)
      return
    }
    this.raw = data
    this.analysis = null
    const book = session.getBook()

    this.setData({
      fileName: data.fileName,
      sizeText: data.sizeText,
      sheetName: data.sheetName || '',
      bookName: book ? book.name : '',
      headerOptions: ['不导入'].concat(data.headers)
    })
    this.reanalyze(data.mapping)
  },

  buildMappingFields(mapping) {
    return IMPORT_FIELDS.map(function (f) {
      const idx = mapping[f.key]
      return {
        key: f.key,
        label: f.label,
        required: !!f.required,
        index: (idx === undefined || idx === null) ? 0 : idx + 1
      }
    })
  },

  reanalyze(mapping) {
    const bookId = session.getBookId()
    if (!bookId) {
      ui.toast('当前没有可用账本')
      return
    }
    try {
      const analysis = importService.analyze(bookId, this.raw.table, mapping)
      this.analysis = analysis

      const rows = []
      const limit = 60
      const list = analysis.rows.slice(0, limit)
      for (let i = 0; i < list.length; i++) {
        const r = list[i]
        rows.push({
          index: i,
          line: r.line,
          date: r.normalized.workDate || '—',
          employee: r.normalized.employeeName || '—',
          project: r.normalized.projectName || '—',
          qty: r.normalized.quantityText || '—',
          unit: r.normalized.unitName || '—',
          type: r.normalized.workTypeName || '',
          status: r.status,
          statusText: STATUS_TEXT[r.status] || '可导入',
          include: r.include,
          errorText: r.errors.length ? r.errors.join('；') : (r.warnings.length ? r.warnings.join('；') : '')
        })
      }

      const names = []
      if (analysis.newEmployees.length) names.push('员工：' + analysis.newEmployees.slice(0, 5).join('、') + (analysis.newEmployees.length > 5 ? ' 等' : ''))
      if (analysis.newProjects.length) names.push('项目：' + analysis.newProjects.slice(0, 5).join('、') + (analysis.newProjects.length > 5 ? ' 等' : ''))
      if (analysis.newUnits.length) names.push('单位：' + analysis.newUnits.slice(0, 5).join('、'))
      if (analysis.newTypes.length) names.push('标签：' + analysis.newTypes.slice(0, 5).join('、'))

      this.setData({
        ready: true,
        mappingFields: this.buildMappingFields(analysis.mapping),
        stats: {
          total: analysis.total,
          ok: analysis.okCount,
          overwrite: analysis.overwriteCount,
          error: analysis.errorCount,
          duplicate: analysis.duplicateCount,
          newEmployees: analysis.newEmployees.length,
          newProjects: analysis.newProjects.length,
          newUnits: analysis.newUnits.length,
          newTypes: analysis.newTypes.length
        },
        newNames: names,
        hasRecordId: analysis.mapping.record_id !== undefined && analysis.mapping.record_id !== null,
        previewRows: rows,
        previewTruncated: analysis.rows.length > limit
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  toggleMapping() {
    this.setData({ showMapping: !this.data.showMapping })
  },

  onMappingChange(e) {
    const key = e.currentTarget.dataset.key
    const value = Number(e.detail.value)
    const mapping = Object.assign({}, this.raw.mapping)
    if (value === 0) {
      delete mapping[key]
    } else {
      mapping[key] = value - 1
    }
    this.raw.mapping = mapping
    this.reanalyze(mapping)
  },

  onStrategy(e) {
    const strategy = e.currentTarget.dataset.strategy
    if (!this.analysis) return

    const rows = this.analysis.rows
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      if (r.status === 'error') {
        r.include = false
      } else if (r.status === 'duplicate') {
        r.include = strategy === 'keep'
      } else {
        r.include = true
      }
    }

    const preview = this.data.previewRows.map(function (p) {
      const r = rows[p.index]
      return Object.assign({}, p, { include: r.include })
    })

    this.setData({ strategy: strategy, previewRows: preview })
  },

  toggleRow(e) {
    const index = Number(e.currentTarget.dataset.index)
    if (!this.analysis) return
    const r = this.analysis.rows[index]
    if (!r || r.status === 'error') return

    r.include = !r.include
    const preview = this.data.previewRows.slice()
    for (let i = 0; i < preview.length; i++) {
      if (preview[i].index === index) {
        preview[i] = Object.assign({}, preview[i], { include: r.include })
      }
    }
    this.setData({ previewRows: preview })
  },

  onCommit() {
    if (this.data.committing || !this.analysis) return

    const included = this.analysis.rows.filter(function (r) {
      return r.include && r.status !== 'error'
    })

    if (included.length === 0) {
      ui.toast('没有勾选可导入的数据')
      return
    }

    const self = this
    const skippedErrors = this.analysis.errorCount
    const skippedDup = this.analysis.rows.filter(function (r) {
      return r.status === 'duplicate' && !r.include
    }).length
    const willInsert = included.filter(function (r) {
      return r.status !== 'overwrite'
    }).length
    const willUpdate = included.filter(function (r) {
      return r.status === 'overwrite'
    }).length

    ui.confirm({
      title: '确认导入',
      content: '将写入 ' + included.length + ' 条工作记录（新增 ' + willInsert + ' 条、覆盖 ' + willUpdate + ' 条）' +
        (skippedDup ? ('，跳过 ' + skippedDup + ' 条重复') : '') +
        (skippedErrors ? ('，' + skippedErrors + ' 条错误数据不导入') : '') +
        '。\n\n覆盖会按记录ID替换原记录，写入前会自动创建一份本地备份。',
      confirmText: '开始导入'
    }).then(function (ok) {
      if (!ok) return
      self.doCommit()
    })
  },

  doCommit() {
    this.setData({ committing: true })
    ui.loading('正在写入')
    const self = this
    try {
      autoBackup.snapshotBefore('import')
      const bookId = session.getBookId()
      const result = importService.commit(bookId, this.analysis)
      const report = importService.buildReport(this.analysis, result, this.data.fileName, this.data.bookName || '')
      ui.hideLoading()
      this.setData({ committing: false })

      importStore.clearImport()

      const summary = '新增 ' + result.inserted + ' 条记录\n' +
        '覆盖 ' + result.updated + ' 条记录\n' +
        '新增员工 ' + result.createdEmployees.length + ' 人\n' +
        '新增项目 ' + result.createdProjects.length + ' 个\n' +
        '新增单位 ' + result.createdUnits.length + ' 个\n' +
        '新增标签 ' + result.createdTypes.length + ' 个' +
        (result.skipped.length ? ('\n跳过失败 ' + result.skipped.length + ' 条') : '')

      wx.showModal({
        title: '导入完成',
        content: summary,
        confirmText: '发送报告',
        cancelText: '完成',
        success: function (res) {
          if (res.confirm) {
            fileExport.deliver(report.filePath, report.fileName, function () {})
          }
          wx.navigateBack()
        }
      })
    } catch (e) {
      ui.hideLoading()
      self.setData({ committing: false })
      ui.handleError(e)
    }
  }
})
