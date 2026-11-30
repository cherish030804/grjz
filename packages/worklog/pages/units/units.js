const SETUP = require('../../utils/page-setup')
const session = require('../../services/session')
const unitRepo = require('../../repositories/unitRepo')
const db = require('../../storage/db')
const ui = require('../../utils/ui')

Page(SETUP.setup({
  data: {
    statusFilter: 'active',
    list: [],
    showSheet: false,
    editingId: '',
    form: { name: '', symbol: '' },
    errorMsg: '',
    sheetTitle: '新增单位',
    allowEdit: true,
    defaultUnitId: null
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
      const settings = session.getBookSettings()
      const usage = unitRepo.usageMap(bookId)
      const list = unitRepo.list(bookId, { status: this.data.statusFilter })

      const view = list.map(function (u) {
        return {
          id: u.id,
          name: u.name,
          symbol: u.symbol || u.name,
          isPreset: u.type === 'preset',
          isActive: u.status === 'active',
          isDefault: settings.defaultUnitId === u.id,
          usage: usage[u.id] || 0,
          typeText: u.type === 'preset' ? '预设' : '自定义'
        }
      })

      this.setData({
        list: view,
        defaultUnitId: settings.defaultUnitId || null
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  onStatusFilter(e) {
    this.setData({ statusFilter: e.currentTarget.dataset.status }, () => {
      this.load()
    })
  },

  onMove(e) {
    const id = e.currentTarget.dataset.id
    const dir = e.currentTarget.dataset.dir
    try {
      unitRepo.move(session.getBookId(), id, dir)
      this.load()
    } catch (err) {
      ui.handleError(err)
    }
  },

  openAdd() {
    this.setData({
      showSheet: true,
      editingId: '',
      sheetTitle: '新增单位',
      allowEdit: true,
      errorMsg: '',
      form: { name: '', symbol: '' }
    })
  },

  openEdit(e) {
    const id = e.currentTarget.dataset.id
    const bookId = session.getBookId()
    const u = unitRepo.getById(bookId, id)
    if (!u) return
    if (u.type === 'preset') {
      ui.toast('预设单位不能修改名称，可以新增自定义单位')
      return
    }
    this.setData({
      showSheet: true,
      editingId: id,
      sheetTitle: '编辑单位',
      allowEdit: true,
      errorMsg: '',
      form: { name: u.name, symbol: u.symbol || u.name }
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

  onSave() {
    const bookId = session.getBookId()
    try {
      if (this.data.editingId) {
        unitRepo.update(bookId, this.data.editingId, this.data.form)
      } else {
        unitRepo.create(bookId, this.data.form)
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
    const u = unitRepo.getById(bookId, id)
    if (!u) return

    const self = this
    const actions = []
    if (u.type !== 'preset') actions.push('编辑名称')
    if (u.status === 'active') {
      actions.push('设为默认单位')
      actions.push('停用单位')
    } else {
      actions.push('恢复单位')
    }
    if (u.type !== 'preset') actions.push('删除单位')

    ui.actionSheet(actions).then(function (index) {
      if (index < 0) return
      const label = actions[index]

      if (label === '编辑名称') {
        self.openEdit({ currentTarget: { dataset: { id: id } } })
        return
      }

      if (label === '设为默认单位') {
        try {
          db.updateBookSettings(bookId, { defaultUnitId: id })
          session.refresh()
          ui.toastOk('已设为默认单位')
          self.load()
        } catch (err) {
          ui.handleError(err)
        }
        return
      }

      if (label === '停用单位' || label === '恢复单位') {
        const status = label === '停用单位' ? 'archived' : 'active'
        try {
          unitRepo.setStatus(bookId, id, status)
          const settings = session.getBookSettings()
          if (status === 'archived' && settings.defaultUnitId === id) {
            db.updateBookSettings(bookId, { defaultUnitId: null })
            session.refresh()
          }
          ui.toastOk(status === 'archived' ? '已停用' : '已恢复')
          self.load()
        } catch (err) {
          ui.handleError(err)
        }
        return
      }

      if (label === '删除单位') {
        ui.dangerConfirm('删除单位', '删除后不可恢复。若该单位已被工作记录使用，只能停用。').then(function (ok) {
          if (!ok) return
          try {
            unitRepo.remove(bookId, id)
            ui.toastOk('已删除')
            self.load()
          } catch (err) {
            ui.handleError(err)
          }
        })
      }
    })
  }
}))
