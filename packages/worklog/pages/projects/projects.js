const SETUP = require('../../utils/page-setup')
const session = require('../../services/session')
const projectRepo = require('../../repositories/projectRepo')
const unitRepo = require('../../repositories/unitRepo')
const ui = require('../../utils/ui')

Page(SETUP.setup({
  data: {
    keyword: '',
    statusFilter: 'active',
    list: [],
    showSheet: false,
    editingId: '',
    unitOptions: ['不设置默认单位'],
    unitIndex: 0,
    form: {
      name: '',
      description: '',
      defaultUnitId: '',
      remark: ''
    },
    errorMsg: '',
    sheetTitle: '新增项目'
  },

  onShow() {
    if (!session.getBook()) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    this.unitIds = ['']
    this.loadUnits()
    this.load()
  },

  loadUnits() {
    const bookId = session.getBookId()
    const units = unitRepo.list(bookId, { status: 'active' })
    this.unitIds = [''].concat(units.map(function (u) { return u.id }))
    this.setData({
      unitOptions: ['不设置默认单位'].concat(units.map(function (u) { return u.name }))
    })
  },

  load() {
    try {
      const bookId = session.getBookId()
      const list = projectRepo.list(bookId, {
        status: this.data.statusFilter,
        keyword: this.data.keyword
      })
      const units = unitRepo.listAll(bookId)
      const unitMap = {}
      for (let i = 0; i < units.length; i++) unitMap[units[i].id] = units[i].name

      const view = list.map(function (p) {
        return {
          id: p.id,
          name: p.name,
          description: p.description || '',
          isActive: p.status === 'active',
          unitName: p.defaultUnitId ? (unitMap[p.defaultUnitId] || '') : '',
          recordCount: projectRepo.countRecords(bookId, p.id)
        }
      })
      this.setData({ list: view })
    } catch (e) {
      ui.handleError(e)
    }
  },

  onKeyword(e) {
    this.setData({ keyword: e.detail.value }, () => {
      this.load()
    })
  },

  onStatusFilter(e) {
    this.setData({ statusFilter: e.currentTarget.dataset.status }, () => {
      this.load()
    })
  },

  openAdd() {
    this.setData({
      showSheet: true,
      editingId: '',
      sheetTitle: '新增项目',
      errorMsg: '',
      unitIndex: 0,
      form: { name: '', description: '', defaultUnitId: '', remark: '' }
    })
  },

  openEdit(e) {
    const id = e.currentTarget.dataset.id
    const bookId = session.getBookId()
    const item = projectRepo.getById(bookId, id)
    if (!item) {
      ui.toast('项目不存在')
      return
    }
    const unitIndex = item.defaultUnitId ? this.unitIds.indexOf(item.defaultUnitId) : 0
    this.setData({
      showSheet: true,
      editingId: id,
      sheetTitle: '编辑项目',
      errorMsg: '',
      unitIndex: unitIndex < 0 ? 0 : unitIndex,
      form: {
        name: item.name || '',
        description: item.description || '',
        defaultUnitId: item.defaultUnitId || '',
        remark: item.remark || ''
      }
    })
  },

  closeSheet() {
    this.setData({ showSheet: false })
  },

  noop() {},

  onFormInput(e) {
    const field = e.currentTarget.dataset.field
    const form = Object.assign({}, this.data.form)
    form[field] = e.detail.value
    this.setData({ form: form, errorMsg: '' })
  },

  onUnitChange(e) {
    const index = Number(e.detail.value)
    const form = Object.assign({}, this.data.form)
    form.defaultUnitId = this.unitIds[index] || ''
    this.setData({ unitIndex: index, form: form })
  },

  onSave() {
    const form = this.data.form
    const bookId = session.getBookId()
    try {
      if (this.data.editingId) {
        projectRepo.update(bookId, this.data.editingId, form)
      } else {
        projectRepo.create(bookId, form)
      }
      this.setData({ showSheet: false })
      ui.toastOk('已保存')
      this.load()
    } catch (e) {
      this.setData({ errorMsg: ui.errText(e) })
    }
  },

  onMore(e) {
    const id = e.currentTarget.dataset.id
    const bookId = session.getBookId()
    const item = projectRepo.getById(bookId, id)
    if (!item) return

    const self = this
    const actions = ['编辑资料']
    if (item.status === 'active') actions.push('停用项目')
    else actions.push('恢复项目')
    actions.push('删除项目')

    ui.actionSheet(actions).then(function (index) {
      if (index < 0) return
      const label = actions[index]

      if (label === '编辑资料') {
        self.openEdit({ currentTarget: { dataset: { id: id } } })
        return
      }
      if (label === '停用项目' || label === '恢复项目') {
        try {
          projectRepo.setStatus(bookId, id, label === '停用项目' ? 'archived' : 'active')
          ui.toastOk(label === '停用项目' ? '已停用' : '已恢复')
          self.load()
        } catch (err) {
          ui.handleError(err)
        }
        return
      }
      if (label === '删除项目') {
        ui.dangerConfirm('删除项目', '删除后不可恢复。若该项目已有工作记录，只能停用，无法删除。').then(function (ok) {
          if (!ok) return
          try {
            projectRepo.remove(bookId, id)
            ui.toastOk('已删除')
            self.load()
          } catch (err) {
            ui.handleError(err)
          }
        })
      }
    })
  },

  onDetail(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/packages/worklog/pages/project-detail/project-detail?id=' + id })
  }
}))
