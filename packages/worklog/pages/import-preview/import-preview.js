const LIFE = require('../../utils/page-life')
const session = require('../../services/session')
const importService = require('../../services/importService')
const importStore = require('../../services/importStore')
const autoBackup = require('../../services/autoBackup')
const { IMPORT_FIELDS } = require('../../constants/importFields')
const fileExport = require('../../utils/fileExport')
const LOG = require('../../../../utils/op-log')
const ui = require('../../utils/ui')

const STATUS_TEXT = {
  ok: '新增',
  overwrite: '覆盖',
  duplicate: '疑似重复',
  error: '数据错误'
}

const MODE_NOTE = {
  merge: '记录ID 相同的行覆盖原记录，没有的作为新记录写入，全部合并进当前账本。',
  newBook: '按表格数据另建一个账本，当前账本一条都不会改动。'
}

const NOTICE_TEXT = {
  merge: '导入时会按内容判重：与账本中已有记录完全相同的行会被跳过，其余都作为新记录写入，不会覆盖任何已有记录。如果要覆盖，请使用「导出工作记录 Excel」得到文件，并保留第一列「记录ID」。',
  newBook: '新建的账本是空的，所有有效行都会写进去，不存在覆盖。表格里带了「记录ID」的行会原样沿用到新账本，以后再次导入时能对上同一条记录。'
}

const DUP_NOTE = {
  merge: '带「记录ID」且与账本中已有记录一致的行会直接覆盖原记录，不受这里影响。只有没填记录ID、且日期/时间/员工/项目/数量/单位/标签/备注完全一致的行，才算疑似重复。也可以在下方逐条勾选。',
  newBook: '新账本是空的，不会覆盖任何记录。这里只处理同一张表格里内容完全相同的重复行。也可以在下方逐条勾选。'
}

Page(LIFE.withTimers({
  data: {
    ready: false,
    fileName: '',
    sizeText: '',
    sheetName: '',
    bookName: '',
    // 落点：merge 合并进当前账本 / newBook 另建账本
    mode: 'merge',
    modeNote: MODE_NOTE.merge,
    noticeText: NOTICE_TEXT.merge,
    dupNote: DUP_NOTE.merge,
    newBookName: '',
    commitLabel: '确认导入',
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
      this.later(function () {
        wx.navigateBack()
      }, 800)
      return
    }
    this.raw = data
    this.analysis = null
    const book = session.getBook()
    const mode = data.mode === 'newBook' ? 'newBook' : 'merge'

    this.setData({
      fileName: data.fileName,
      sizeText: data.sizeText,
      sheetName: data.sheetName || '',
      bookName: book ? book.name : '',
      mode: mode,
      newBookName: this.bookNameFromFile(data.fileName),
      headerOptions: ['不导入'].concat(data.headers)
    })
    this.reanalyze(data.mapping)
  },

  /** 新建账本的默认名称：取文件名，重名自动加序号 */
  bookNameFromFile(fileName) {
    let base = String(fileName || '').replace(/\.[^.]+$/, '').trim()
    if (!base) base = '导入的账本'
    try {
      return importService.uniqueBookName(base)
    } catch (e) {
      return base
    }
  },

  onMode(e) {
    const mode = e.currentTarget.dataset.mode === 'newBook' ? 'newBook' : 'merge'
    if (mode === this.data.mode) return
    this.setData({ mode: mode })
    this.reanalyze(this.raw.mapping)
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
    const mode = this.data.mode === 'newBook' ? 'newBook' : 'merge'
    try {
      const analysis = importService.analyze(bookId, this.raw.table, mapping, { mode: mode })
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
        modeNote: MODE_NOTE[mode],
        noticeText: NOTICE_TEXT[mode],
        dupNote: DUP_NOTE[mode],
        commitLabel: mode === 'newBook' ? '新建账本并导入' : '确认导入',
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
    const isNewBook = this.data.mode === 'newBook'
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

    const tail = (skippedDup ? ('，跳过 ' + skippedDup + ' 条重复') : '') +
      (skippedErrors ? ('，' + skippedErrors + ' 条错误数据不导入') : '')

    let content
    if (isNewBook) {
      content = '将新建账本「' + this.data.newBookName + '」，写入 ' + included.length + ' 条工作记录' + tail +
        '。\n\n当前账本「' + (this.data.bookName || '当前账本') + '」不会有任何改动。'
    } else {
      content = '将写入 ' + included.length + ' 条工作记录（新增 ' + willInsert + ' 条、覆盖 ' + willUpdate + ' 条）' + tail +
        '。\n\n覆盖会按记录ID替换原记录，写入前会自动创建一份本地备份。'
    }

    ui.confirm({
      title: isNewBook ? '新建账本并导入' : '确认导入',
      content: content,
      confirmText: isNewBook ? '新建并导入' : '开始导入'
    }).then(function (ok) {
      if (!ok) return
      self.doCommit()
    })
  },

  doCommit() {
    const isNewBook = this.data.mode === 'newBook'
    this.setData({ committing: true })
    ui.loading(isNewBook ? '正在新建账本' : '正在写入')
    const self = this
    try {
      autoBackup.snapshotBefore('import')

      let result
      let createdBook = null
      if (isNewBook) {
        const out = importService.commitToNewBook(this.analysis, {
          name: this.data.newBookName,
          fileName: this.data.fileName,
          settings: session.getBookSettings()
        })
        createdBook = out.book
        result = out.result
      } else {
        result = importService.commit(session.getBookId(), this.analysis)
      }

      LOG.add(LOG.KEY_WORKLOG,
        isNewBook ? '导入 Excel 到新账本' : '导入 Excel 工作记录',
        isNewBook
          ? ('「' + createdBook.name + '」新增 ' + result.inserted + ' 条')
          : ('新增 ' + result.inserted + ' 条、覆盖 ' + result.updated + ' 条'))

      const report = importService.buildReport(this.analysis, result, this.data.fileName,
        createdBook ? createdBook.name : (this.data.bookName || ''))
      ui.hideLoading()
      this.setData({ committing: false })

      importStore.clearImport()

      const summary = (createdBook ? ('已新建账本「' + createdBook.name + '」\n') : '') +
        '新增 ' + result.inserted + ' 条记录\n' +
        '覆盖 ' + result.updated + ' 条记录\n' +
        '新增员工 ' + result.createdEmployees.length + ' 人\n' +
        '新增项目 ' + result.createdProjects.length + ' 个\n' +
        '新增单位 ' + result.createdUnits.length + ' 个\n' +
        '新增标签 ' + result.createdTypes.length + ' 个' +
        (result.skipped.length ? ('\n跳过失败 ' + result.skipped.length + ' 条') : '')

      if (createdBook) {
        // 新建账本：不自动切走，让用户自己决定，避免「数据跑别的账本里去了」的错觉
        wx.showModal({
          title: '导入完成',
          content: summary + '\n\n当前账本未改动。要切换过去查看吗？',
          confirmText: '切换过去',
          cancelText: '留在原账本',
          success: function (res) {
            if (res.confirm) {
              try {
                session.switchBook(createdBook.id)
              } catch (e) {
                ui.handleError(e)
              }
            }
            wx.navigateBack()
          }
        })
        return
      }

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
}))
