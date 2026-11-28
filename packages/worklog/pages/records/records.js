const session = require('../../services/session')
const recordRepo = require('../../repositories/recordRepo')
const employeeRepo = require('../../repositories/employeeRepo')
const projectRepo = require('../../repositories/projectRepo')
const unitRepo = require('../../repositories/unitRepo')
const workTypeRepo = require('../../repositories/workTypeRepo')
const dateUtil = require('../../utils/date')
const { toScaled, formatScaled } = require('../../utils/decimal')
const ui = require('../../utils/ui')

const PAGE_SIZE = 30
const NONE_KEY = '__none__'

const FILTER_TITLES = {
  employee: '选择员工',
  project: '选择项目',
  unit: '选择单位',
  workType: '选择标签'
}
const FILTER_KEYS = ['employee', 'project', 'unit', 'workType']

const EMPTY_TEXT = { employee: '全部', project: '全部', unit: '全部', workType: '全部' }
const EMPTY_COUNT = { employee: 0, project: 0, unit: 0, workType: 0 }

Page({
  data: {
    keyword: '',
    dateKey: 'month',
    dateFrom: '',
    dateTo: '',
    dateLabel: '本月',
    selText: EMPTY_TEXT,
    selCount: EMPTY_COUNT,
    sheet: { show: false, type: '', title: '', items: [] },
    showFilter: false,
    filterCount: 0,
    items: [],
    total: 0,
    hasMore: false,
    loading: false,
    empty: false,
    showType: true
  },

  onLoad() {
    this.sel = { employee: [], project: [], unit: [], workType: [] }
    this.optionLists = { employee: [], project: [], unit: [], workType: [] }
    this.page = 1
    this.allItems = []
  },

  onShow() {
    const book = session.getBook()
    if (!book) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    this.buildOptions()

    const settings = session.getAppSettings()
    this.setData({ showType: settings.showWorkType !== false })
    this.reload()
  },

  onPullDownRefresh() {
    this.reload()
    wx.stopPullDownRefresh()
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) {
      this.loadMore()
    }
  },

  buildOptions() {
    const bookId = session.getBookId()
    const emps = employeeRepo.list(bookId, { status: 'all' })
    const projs = projectRepo.list(bookId, { status: 'all' })
    const units = unitRepo.list(bookId, { status: 'all' })
    const types = workTypeRepo.list(bookId, { status: 'all' })

    this.optionLists = {
      employee: emps.map(function (e) {
        return { id: e.id, name: e.name + (e.status === 'active' ? '' : '（停用）') }
      }),
      project: projs.map(function (p) {
        return { id: p.id, name: p.name + (p.status === 'active' ? '' : '（停用）') }
      }),
      unit: units.map(function (u) {
        return { id: u.id, name: u.name + (u.status === 'active' ? '' : '（停用）') }
      }),
      workType: [{ id: NONE_KEY, name: '未分类' }].concat(types.map(function (t) {
        return { id: t.id, name: t.name + (t.status === 'active' ? '' : '（停用）') }
      }))
    }

    // 剔除已被删除的选项，避免条件指向不存在实体导致结果全空
    for (let i = 0; i < FILTER_KEYS.length; i++) {
      const k = FILTER_KEYS[i]
      const list = this.optionLists[k]
      this.sel[k] = (this.sel[k] || []).filter(function (id) {
        for (let j = 0; j < list.length; j++) {
          if (list[j].id === id) return true
        }
        return false
      })
    }

    this.refreshSelText()
  },

  nameOf(type, id) {
    const list = this.optionLists[type] || []
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i].name
    }
    return '已删除项'
  },

  namesOf(type, ids, unit) {
    const names = []
    for (let i = 0; i < ids.length; i++) names.push(this.nameOf(type, ids[i]))
    if (names.length <= 2) return names.join('、')
    return names.slice(0, 2).join('、') + ' 等 ' + names.length + ' ' + (unit || '项')
  },

  refreshSelText() {
    const text = {}
    const count = {}
    for (let i = 0; i < FILTER_KEYS.length; i++) {
      const k = FILTER_KEYS[i]
      const ids = this.sel[k] || []
      count[k] = ids.length
      text[k] = ids.length === 0 ? '全部' : this.namesOf(k, ids, k === 'employee' ? '人' : '项')
    }
    this.setData({ selText: text, selCount: count })
  },

  labelForRange(from, to) {
    if (!from && !to) return '全部日期'
    if (from && to && from === to) return dateUtil.cnDate(from)
    if (from && to) return from + ' 至 ' + to
    if (from) return from + ' 起'
    return '截至 ' + to
  },

  currentRange() {
    const key = this.data.dateKey
    if (key === 'custom') {
      return { from: this.data.dateFrom, to: this.data.dateTo }
    }
    return dateUtil.rangeFor(key)
  },

  buildQuery() {
    const range = this.currentRange()
    return {
      keyword: this.data.keyword.trim(),
      dateFrom: range.from,
      dateTo: range.to,
      employeeIds: this.sel.employee.slice(),
      projectIds: this.sel.project.slice(),
      unitIds: this.sel.unit.slice(),
      workTypeIds: this.sel.workType.slice()
    }
  },

  reload() {
    this.page = 1
    this.allItems = []
    this.loadPage(true)
  },

  loadMore() {
    this.page += 1
    this.loadPage(false)
  },

  loadPage(reset) {
    const bookId = session.getBookId()
    if (!bookId) return
    this.setData({ loading: true })

    try {
      const query = this.buildQuery()
      query.page = this.page
      query.pageSize = PAGE_SIZE
      const res = recordRepo.list(bookId, query)

      const dp = session.getDecimalPlaces()
      const view = res.items.map(function (r) {
        return {
          id: r.id,
          employeeName: r.employeeName,
          projectName: r.projectName,
          workDate: r.workDate,
          dayText: r.workDate.slice(5),
          weekText: dateUtil.weekdayCn(r.workDate),
          workTime: r.workTime,
          workTypeName: r.workTypeName,
          remark: r.remark,
          qtyText: formatScaled(toScaled(r.quantity, dp), dp),
          unitName: r.unitName
        }
      })

      const items = reset ? view : this.allItems.concat(view)
      this.allItems = items

      this.setData({
        items: items,
        total: res.total,
        hasMore: res.hasMore,
        loading: false,
        empty: items.length === 0
      })
    } catch (e) {
      this.setData({ loading: false })
      ui.handleError(e)
    }
  },

  onKeyword(e) {
    this.setData({ keyword: e.detail.value })
  },

  onSearch() {
    this.reload()
    this.updateFilterCount()
  },

  onClearKeyword() {
    this.setData({ keyword: '' })
    this.reload()
    this.updateFilterCount()
  },

  toggleFilter() {
    this.setData({ showFilter: !this.data.showFilter })
  },

  /* ---------------- 多选弹层 ---------------- */

  openSheet(e) {
    const type = e.currentTarget.dataset.type
    const list = this.optionLists[type] || []
    if (!list.length) {
      ui.toast('当前账本暂无可选项')
      return
    }
    const sel = this.sel[type] || []
    const items = list.map(function (it) {
      return { id: it.id, name: it.name, checked: sel.indexOf(it.id) >= 0 }
    })
    this.setData({
      sheet: { show: true, type: type, title: FILTER_TITLES[type] || '选择', items: items }
    })
  },

  toggleItem(e) {
    const index = Number(e.currentTarget.dataset.index)
    const items = this.data.sheet.items.slice()
    if (!items[index]) return
    items[index] = {
      id: items[index].id,
      name: items[index].name,
      checked: !items[index].checked
    }
    this.setData({ 'sheet.items': items })
  },

  sheetAll() {
    const items = this.data.sheet.items.map(function (it) {
      return { id: it.id, name: it.name, checked: true }
    })
    this.setData({ 'sheet.items': items })
  },

  sheetNone() {
    const items = this.data.sheet.items.map(function (it) {
      return { id: it.id, name: it.name, checked: false }
    })
    this.setData({ 'sheet.items': items })
  },

  sheetClose() {
    this.setData({ 'sheet.show': false })
  },

  sheetConfirm() {
    const sheet = this.data.sheet
    if (!sheet.type) {
      this.sheetClose()
      return
    }
    const all = this.optionLists[sheet.type] || []
    const ids = []
    for (let i = 0; i < sheet.items.length; i++) {
      if (sheet.items[i].checked) ids.push(sheet.items[i].id)
    }
    // 全选等同于不限
    this.sel[sheet.type] = ids.length === all.length ? [] : ids

    this.setData({ 'sheet.show': false })
    this.refreshSelText()
    this.updateFilterCount()
    this.reload()
  },

  /* ---------------- 日期 ---------------- */

  onDateChip(e) {
    const key = e.currentTarget.dataset.key
    const range = dateUtil.rangeFor(key)
    this.setData({
      dateKey: key,
      dateFrom: range.from,
      dateTo: range.to,
      dateLabel: key === 'all' ? '全部日期' : this.shortLabel(key)
    }, () => {
      this.updateFilterCount()
      this.reload()
    })
  },

  shortLabel(key) {
    if (key === 'today') return '今天'
    if (key === 'week') return '本周'
    if (key === 'month') return '本月'
    if (key === 'lastMonth') return '上月'
    if (key === 'year') return '今年'
    return '全部日期'
  },

  onFromChange(e) {
    this.setData({
      dateKey: 'custom',
      dateFrom: e.detail.value,
      dateLabel: this.labelForRange(e.detail.value, this.data.dateTo)
    }, () => {
      this.updateFilterCount()
      this.reload()
    })
  },

  onToChange(e) {
    this.setData({
      dateKey: 'custom',
      dateTo: e.detail.value,
      dateLabel: this.labelForRange(this.data.dateFrom, e.detail.value)
    }, () => {
      this.updateFilterCount()
      this.reload()
    })
  },

  updateFilterCount() {
    let n = 0
    if (this.data.dateKey !== 'all') n++
    for (let i = 0; i < FILTER_KEYS.length; i++) {
      if ((this.sel[FILTER_KEYS[i]] || []).length) n++
    }
    if (this.data.keyword.trim()) n++
    this.setData({ filterCount: n })
  },

  resetFilter() {
    const range = dateUtil.rangeFor('month')
    this.sel = { employee: [], project: [], unit: [], workType: [] }
    this.setData({
      keyword: '',
      dateKey: 'month',
      dateFrom: range.from,
      dateTo: range.to,
      dateLabel: '本月',
      filterCount: 0
    }, () => {
      this.refreshSelText()
      this.reload()
    })
  },

  onItemTap(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/packages/worklog/pages/record-detail/record-detail?id=' + id })
  },

  onAdd() {
    wx.navigateTo({ url: '/packages/worklog/pages/record-form/record-form' })
  },
  onModuleTab(e) { require("../../utils/moduleNav").go(e.detail.key) }

})
