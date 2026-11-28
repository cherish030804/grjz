const session = require('../../services/session')
const db = require('../../storage/db')
const schema = require('../../storage/schema')
const autoBackup = require('../../services/autoBackup')
const ui = require('../../utils/ui')
const LOG = require('../../../../utils/op-log')

Page({
  data: {
    books: [],
    currentId: '',
    activeCount: 0
  },

  onShow() {
    this.load()
  },

  load() {
    try {
      session.refresh()
      const all = db.listBooks({ includeArchived: true })
      const currentId = session.getBookId()

      const view = all.map(function (b) {
        const counts = db.countAll(b.id)
        return {
          id: b.id,
          name: b.name,
          description: b.description || '',
          color: schema.normalizeBookColor(b.color),
          isActive: b.status === 'active',
          isCurrent: b.id === currentId,
          recordCount: counts.records,
          employeeCount: counts.employees
        }
      })

      this.setData({
        books: view,
        currentId: currentId,
        activeCount: view.filter(function (b) { return b.isActive }).length
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  onAdd() {
    wx.navigateTo({ url: '/packages/worklog/pages/book-form/book-form' })
  },

  onTap(e) {
    const id = e.currentTarget.dataset.id
    const item = this.data.books.filter(function (b) { return b.id === id })[0]
    if (!item) return

    const self = this
    const actions = []
    if (item.isActive && !item.isCurrent) actions.push('切换到此账本')
    actions.push('编辑账本信息')
    if (item.isActive) actions.push('归档账本')
    else actions.push('恢复账本')
    actions.push('删除账本')

    ui.actionSheet(actions).then(function (index) {
      if (index < 0) return
      const label = actions[index]

      if (label === '切换到此账本') {
        try {
          session.switchBook(id)
          LOG.add(LOG.KEY_WORKLOG, '切换账本', item.name)
          ui.toastOk('已切换')
          self.load()
        } catch (err) {
          ui.handleError(err)
        }
        return
      }

      if (label === '编辑账本信息') {
        wx.navigateTo({ url: '/packages/worklog/pages/book-form/book-form?id=' + id })
        return
      }

      if (label === '归档账本') {
        if (self.data.activeCount <= 1) {
          ui.toast('至少需要保留一个可用账本')
          return
        }
        ui.confirm({
          title: '归档账本',
          content: '归档后该账本不会出现在切换列表中，数据完整保留，可随时恢复。'
        }).then(function (ok) {
          if (!ok) return
          try {
            db.archiveBook(id)
            session.refresh()
            LOG.add(LOG.KEY_WORKLOG, '归档账本', item.name)
            ui.toastOk('已归档')
            self.load()
          } catch (err) {
            ui.handleError(err)
          }
        })
        return
      }

      if (label === '恢复账本') {
        try {
          db.restoreBook(id)
          session.refresh()
          LOG.add(LOG.KEY_WORKLOG, '恢复账本', item.name)
          ui.toastOk('已恢复')
          self.load()
        } catch (err) {
          ui.handleError(err)
        }
        return
      }

      if (label === '删除账本') {
        if (item.isActive && self.data.activeCount <= 1) {
          ui.toast('至少需要保留一个可用账本')
          return
        }
        ui.dangerConfirm(
          '删除账本',
          '将永久删除「' + item.name + '」及其全部员工、项目、单位和工作记录，无法撤销。\n\n建议先导出备份。'
        ).then(function (ok) {
          if (!ok) return
          ui.loading('正在删除')
          try {
            autoBackup.snapshotBefore('delete-book')
            db.deleteBook(id)
            session.refresh()
            LOG.add(LOG.KEY_WORKLOG, '删除账本', item.name)
            ui.hideLoading()
            ui.toastOk('已删除')
            self.load()
          } catch (err) {
            ui.hideLoading()
            ui.handleError(err)
          }
        })
      }
    })
  }
})
