const SETUP = require('../../utils/page-setup')
const session = require('../../services/session')
const db = require('../../storage/db')
const schema = require('../../storage/schema')
const ui = require('../../utils/ui')
const LOG = require('../../../../utils/op-log')

Page(SETUP.setup({
  data: {
    isEdit: false,
    id: '',
    name: '',
    description: '',
    color: '#2f4858',
    colors: schema.BOOK_COLORS,
    errorMsg: '',
    saving: false,
    canSave: false
  },

  noop() {},
  onLoad(options) {
    const id = (options && options.id) || ''
    if (id) {
      try {
        const book = db.getBook(id)
        if (!book) {
          ui.toast('账本不存在')
          this.later(function () {
            wx.navigateBack()
          }, 600)
          return
        }
        this.setData({
          isEdit: true,
          id: id,
          name: book.name,
          description: book.description || '',
          color: schema.normalizeBookColor(book.color),
          canSave: true
        })
        wx.setNavigationBarTitle({ title: '编辑账本' })
      } catch (e) {
        ui.handleError(e)
      }
    } else {
      wx.setNavigationBarTitle({ title: '新建账本' })
    }
  },

  onName(e) {
    const v = e.detail.value
    this.setData({ name: v, canSave: v.trim().length > 0, errorMsg: '' })
  },

  onDesc(e) {
    this.setData({ description: e.detail.value })
  },

  onColor(e) {
    this.setData({ color: e.currentTarget.dataset.color })
  },

  onSave() {
    if (this.data.saving) return
    const name = this.data.name.trim()
    if (!name) {
      this.setData({ errorMsg: '请填写账本名称' })
      return
    }

    this.setData({ saving: true })
    try {
      if (this.data.isEdit) {
        db.updateBook(this.data.id, {
          name: name,
          description: this.data.description,
          color: this.data.color
        })
        session.refresh()
        LOG.add(LOG.KEY_WORKLOG, '修改账本信息', name)
      } else {
        const book = db.createBook({
          name: name,
          description: this.data.description,
          color: this.data.color
        })
        session.switchBook(book.id)
        LOG.add(LOG.KEY_WORKLOG, '新建账本', book.name)
      }
      ui.toastOk('已保存')
      this.later(function () {
        wx.navigateBack()
      }, 500)
    } catch (e) {
      this.setData({ saving: false, errorMsg: ui.errText(e) })
    }
  }
}))
