const SETUP = require('../../utils/page-setup')
const session = require('../../services/session')
const workTypeRepo = require('../../repositories/workTypeRepo')
const recordRepo = require('../../repositories/recordRepo')
const db = require('../../storage/db')
const ui = require('../../utils/ui')

Page(SETUP.setup({
  data: {
    statusFilter: 'active',
    list: [],
    uncategorized: 0,
    showSheet: false,
    editingId: '',
    form: { name: '' },
    errorMsg: '',
    sheetTitle: '新增标签'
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
      const records = recordRepo.queryAll(bookId, {})
      const usage = {}
      let uncategorized = 0
      for (let i = 0; i < records.length; i++) {
        const r = records[i]
        if (!r.workTypeId) {
          uncategorized++
        } else {
          usage[r.workTypeId] = (usage[r.workTypeId] || 0) + 1
        }
      }

      const list = workTypeRepo.list(bookId, { status: this.data.statusFilter })
      const view = list.map(function (t) {
        return {
          id: t.id,
          name: t.name,
          isPreset: t.type === 'preset',
          isActive: t.status === 'active',
          isDefault: settings.defaultWorkTypeId === t.id,
          usage: usage[t.id] || 0
        }
      })

      this.setData({ list: view, uncategorized: uncategorized })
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
      workTypeRepo.move(session.getBookId(), id, dir)
      this.load()
    } catch (err) {
      ui.handleError(err)
    }
  },

  openAdd() {
    this.setData({
      showSheet: true,
      editingId: '',
      sheetTitle: '新增标签',
      errorMsg: '',
      form: { name: '' }
    })
  },

  openEdit(e) {
    const id = e.currentTarget.dataset.id
    const bookId = session.getBookId()
    const t = workTypeRepo.getById(bookId, id)
    if (!t) return
    if (t.type === 'preset') {
      ui.toast('预设标签不能改名，可以新增自定义标签')
      return
    }
    this.setData({
      showSheet: true,
      editingId: id,
      sheetTitle: '编辑标签',
      errorMsg: '',
      form: { name: t.name }
    })
  },

  closeSheet() {
    this.setData({ showSheet: false })
  },

  noop() {},

  onFormInput(e) {
    this.setData({ form: { name: e.detail.value }, errorMsg: '' })
  },

  onSave() {
    const bookId = session.getBookId()
    try {
      if (this.data.editingId) {
        workTypeRepo.update(bookId, this.data.editingId, this.data.form)
      } else {
        workTypeRepo.create(bookId, this.data.form)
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
    const t = workTypeRepo.getById(bookId, id)
    if (!t) return

    const self = this
    const actions = []
    if (t.type !== 'preset') actions.push('编辑名称')
    if (t.status === 'active') {
      actions.push('设为默认标签')
      actions.push('停用标签')
    } else {
      actions.push('恢复标签')
    }
    if (t.type !== 'preset') actions.push('删除标签')

    ui.actionSheet(actions).then(function (index) {
      if (index < 0) return
      const label = actions[index]

      if (label === '编辑名称') {
        self.openEdit({ currentTarget: { dataset: { id: id } } })
        return
      }

      if (label === '设为默认标签') {
        try {
          db.updateBookSettings(bookId, { defaultWorkTypeId: id })
          session.refresh()
          ui.toastOk('已设为默认标签')
          self.load()
        } catch (err) {
          ui.handleError(err)
        }
        return
      }

      if (label === '停用标签' || label === '恢复标签') {
        const status = label === '停用标签' ? 'archived' : 'active'
        try {
          workTypeRepo.setStatus(bookId, id, status)
          const settings = session.getBookSettings()
          if (status === 'archived' && settings.defaultWorkTypeId === id) {
            db.updateBookSettings(bookId, { defaultWorkTypeId: null })
            session.refresh()
          }
          ui.toastOk(status === 'archived' ? '已停用' : '已恢复')
          self.load()
        } catch (err) {
          ui.handleError(err)
        }
        return
      }

      if (label === '删除标签') {
        ui.dangerConfirm('删除标签', '删除后不可恢复。若已被工作记录使用，只能停用。').then(function (ok) {
          if (!ok) return
          try {
            workTypeRepo.remove(bookId, id)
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
