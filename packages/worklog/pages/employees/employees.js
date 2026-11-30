const SETUP = require('../../utils/page-setup')
const session = require('../../services/session')
const employeeRepo = require('../../repositories/employeeRepo')
const ui = require('../../utils/ui')

Page(SETUP.setup({
  data: {
    keyword: '',
    statusFilter: 'active',
    list: [],
    total: 0,
    showSheet: false,
    editingId: '',
    form: {
      name: '',
      employeeCode: '',
      phone: '',
      remark: ''
    },
    errorMsg: '',
    sheetTitle: '新增员工'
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
      const list = employeeRepo.list(bookId, {
        status: this.data.statusFilter,
        keyword: this.data.keyword
      })
      const view = list.map(function (e) {
        return {
          id: e.id,
          name: e.name,
          initial: e.name ? e.name.slice(0, 1) : '员',
          employeeCode: e.employeeCode,
          phone: e.phone,
          status: e.status,
          isActive: e.status === 'active',
          recordCount: employeeRepo.countRecords(bookId, e.id)
        }
      })
      this.setData({ list: view, total: view.length })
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
      sheetTitle: '新增员工',
      errorMsg: '',
      form: { name: '', employeeCode: '', phone: '', remark: '' }
    })
  },

  openEdit(e) {
    const id = e.currentTarget.dataset.id
    const bookId = session.getBookId()
    const item = employeeRepo.getById(bookId, id)
    if (!item) {
      ui.toast('员工不存在')
      return
    }
    this.setData({
      showSheet: true,
      editingId: id,
      sheetTitle: '编辑员工',
      errorMsg: '',
      form: {
        name: item.name || '',
        employeeCode: item.employeeCode || '',
        phone: item.phone || '',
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

  onSave() {
    const form = this.data.form
    const bookId = session.getBookId()
    try {
      if (this.data.editingId) {
        employeeRepo.update(bookId, this.data.editingId, form)
      } else {
        employeeRepo.create(bookId, form)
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
    const item = employeeRepo.getById(bookId, id)
    if (!item) return

    const self = this
    const actions = ['编辑资料']
    if (item.status === 'active') {
      actions.push('停用员工')
    } else {
      actions.push('恢复员工')
    }
    actions.push('删除员工')

    ui.actionSheet(actions).then(function (index) {
      if (index < 0) return
      const label = actions[index]

      if (label === '编辑资料') {
        self.openEdit({ currentTarget: { dataset: { id: id } } })
        return
      }

      if (label === '停用员工') {
        ui.confirm({
          title: '停用员工',
          content: '停用后该员工不再出现在新增记录的选择列表中，历史记录会完整保留。'
        }).then(function (ok) {
          if (!ok) return
          try {
            employeeRepo.setStatus(bookId, id, 'archived')
            ui.toastOk('已停用')
            self.load()
          } catch (err) {
            ui.handleError(err)
          }
        })
        return
      }

      if (label === '恢复员工') {
        try {
          employeeRepo.setStatus(bookId, id, 'active')
          ui.toastOk('已恢复')
          self.load()
        } catch (err) {
          ui.handleError(err)
        }
        return
      }

      if (label === '删除员工') {
        ui.dangerConfirm('删除员工', '删除后不可恢复。若该员工已有工作记录，只能停用，无法删除。').then(function (ok) {
          if (!ok) return
          try {
            employeeRepo.remove(bookId, id)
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
    wx.navigateTo({ url: '/packages/worklog/pages/employee-detail/employee-detail?id=' + id })
  }
}))
