const SETUP = require('../../utils/page-setup')
const session = require('../../services/session')
const statsService = require('../../services/statsService')
const exportService = require('../../services/exportService')
const employeeRepo = require('../../repositories/employeeRepo')
const projectRepo = require('../../repositories/projectRepo')
const unitRepo = require('../../repositories/unitRepo')
const workTypeRepo = require('../../repositories/workTypeRepo')
const dateUtil = require('../../utils/date')
const { toScaled, formatScaled } = require('../../utils/decimal')
const fileExport = require('../../utils/fileExport')
const ui = require('../../utils/ui')
const LOG = require('../../../../utils/op-log')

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

/** 关键词搜索范围 */
const SCOPE_ITEMS = [
  { key: 'employee', label: '员工名' },
  { key: 'project', label: '项目名' },
  { key: 'workType', label: '标签' },
  { key: 'remark', label: '备注' }
]

/** 统计方式下拉选项：与顶部维度栏共用同一份定义，避免两处口径漂移 */
const DIMENSION_NAMES = statsService.DIMENSIONS.map(function (d) { return d.name })

Page(SETUP.setup({
  data: {
    dimensions: statsService.DIMENSIONS,
    // 工量本统计以人员为主：默认就是员工视图；下拉可切换其它维度
    dimension: statsService.DEFAULT_DIMENSION,
    dimensionIndex: 0,
    dimensionNames: DIMENSION_NAMES,
    // 维度下拉展开态：自绘下拉，与页面设计系统保持一致
    dimPickerOpen: false,
    dateKey: 'month',
    dateFrom: '',
    dateTo: '',
    dateLabel: '本月',
    keyword: '',
    kwScopes: SCOPE_ITEMS.map(function (s) {
      return { key: s.key, label: s.label, on: true }
    }),
    selText: EMPTY_TEXT,
    selCount: EMPTY_COUNT,
    sheet: { show: false, type: '', title: '', items: [] },
    showFilter: false,
    filterChips: [],
    filterText: '',
    filterMeta: '',
    result: {
      dimension: 'employee',
      title: '按员工统计',
      totalCount: 0,
      totalUnits: [],
      distinctEmployees: 0,
      distinctProjects: 0,
      distinctUnits: 0,
      activeDays: 0,
      dataFrom: '',
      dataTo: '',
      groups: []
    },
    empty: true,
    detail: { show: false, title: '', count: 0, units: [], items: [], more: 0 }
  },

  onLoad() {
    // 多选状态：空数组表示不限
    this.sel = { employee: [], project: [], unit: [], workType: [] }
    this.optionLists = { employee: [], project: [], unit: [], workType: [] }
    this.kwTimer = null
  },

  onUnload() {
    if (this.kwTimer) clearTimeout(this.kwTimer)
  },

  onShow() {
    if (!session.getBook()) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }
    this.buildOptions()
    this.compute()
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

    // 清理已删除的选项，避免筛选条件指向不存在的实体导致结果全空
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

  /** 名称查找 */
  nameOf(type, id) {
    const list = this.optionLists[type] || []
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i].name
    }
    return '已删除项'
  },

  /** 展开为可读名称列表，过多时折叠 */
  namesOf(type, ids, unit) {
    const names = []
    for (let i = 0; i < ids.length; i++) names.push(this.nameOf(type, ids[i]))
    if (names.length <= 3) return names.join('、')
    return names.slice(0, 3).join('、') + ' 等 ' + names.length + ' ' + (unit || '项')
  },

  summaryOf(type, ids) {
    if (!ids || ids.length === 0) return '全部'
    if (ids.length === 1) return this.nameOf(type, ids[0])
    return '已选 ' + ids.length + ' 项'
  },

  refreshSelText() {
    const text = {}
    const count = {}
    for (let i = 0; i < FILTER_KEYS.length; i++) {
      const k = FILTER_KEYS[i]
      const ids = this.sel[k] || []
      count[k] = ids.length
      text[k] = this.summaryOf(k, ids)
    }
    this.setData({ selText: text, selCount: count })
  },

  scopeKeys() {
    const out = []
    const list = this.data.kwScopes || []
    for (let i = 0; i < list.length; i++) {
      if (list[i].on) out.push(list[i].key)
    }
    return out
  },

  scopeText() {
    const keys = this.scopeKeys()
    const labels = []
    for (let i = 0; i < SCOPE_ITEMS.length; i++) {
      if (keys.indexOf(SCOPE_ITEMS[i].key) >= 0) labels.push(SCOPE_ITEMS[i].label)
    }
    return labels.length === SCOPE_ITEMS.length ? '全部字段' : labels.join('+')
  },

  currentFilters() {
    const range = this.data.dateKey === 'custom'
      ? { from: this.data.dateFrom, to: this.data.dateTo }
      : dateUtil.rangeFor(this.data.dateKey)

    return {
      dateFrom: range.from,
      dateTo: range.to,
      keyword: this.data.keyword.trim(),
      keywordFields: this.scopeKeys(),
      employeeIds: this.sel.employee.slice(),
      projectIds: this.sel.project.slice(),
      unitIds: this.sel.unit.slice(),
      workTypeIds: this.sel.workType.slice()
    }
  },

  /** 把筛选条件转成结构化展示 + 一行说明文本 */
  buildFilterView(filters) {
    const chips = []
    chips.push({
      key: 'date',
      label: '日期',
      value: statsService.rangeText(filters.dateFrom, filters.dateTo)
    })
    if (filters.employeeIds.length) {
      chips.push({ key: 'employee', label: '员工', value: this.namesOf('employee', filters.employeeIds, '人') })
    }
    if (filters.projectIds.length) {
      chips.push({ key: 'project', label: '项目', value: this.namesOf('project', filters.projectIds, '个') })
    }
    if (filters.unitIds.length) {
      chips.push({ key: 'unit', label: '单位', value: this.namesOf('unit', filters.unitIds, '个') })
    }
    if (filters.workTypeIds.length) {
      chips.push({ key: 'workType', label: '标签', value: this.namesOf('workType', filters.workTypeIds, '个') })
    }
    if (filters.keyword) {
      chips.push({
        key: 'keyword',
        label: '关键词',
        value: '“' + filters.keyword + '” · ' + this.scopeText()
      })
    }

    const parts = []
    for (let i = 0; i < chips.length; i++) {
      parts.push(chips[i].label + '：' + chips[i].value)
    }
    return { chips: chips, text: parts.join('；') || '全部数据' }
  },

  compute() {
    try {
      const bookId = session.getBookId()
      const filters = this.currentFilters()
      const result = statsService.compute(bookId, {
        dimension: this.data.dimension,
        filters: filters
      })

      const view = this.buildFilterView(filters)
      const meta = '命中 ' + result.totalCount + ' 条记录 · 覆盖 ' + result.activeDays + ' 天 · ' +
        result.distinctUnits + ' 种单位'

      this.setData({
        result: result,
        empty: result.totalCount === 0,
        filterChips: view.chips,
        filterText: view.text,
        filterMeta: meta
      })
    } catch (e) {
      ui.handleError(e)
    }
  },

  /** 统一切换统计维度：顶部维度栏与下拉选择共用，保证两处联动 */
  applyDimension(key) {
    const dim = statsService.dimensionOf(key)
    let index = 0
    for (let i = 0; i < statsService.DIMENSIONS.length; i++) {
      if (statsService.DIMENSIONS[i].key === dim) {
        index = i
        break
      }
    }
    this.setData({ dimension: dim, dimensionIndex: index, dimPickerOpen: false }, () => {
      this.compute()
    })
  },

  onDimension(e) {
    this.applyDimension(e.currentTarget.dataset.key)
  },

  /** 统计方式下拉：展开/收起/选择 */
  onDimPickerToggle() {
    this.setData({ dimPickerOpen: !this.data.dimPickerOpen })
  },

  onDimPickerClose() {
    this.setData({ dimPickerOpen: false })
  },

  onDimPickerSelect(e) {
    const key = e.currentTarget.dataset.key
    if (!key) return
    this.applyDimension(key)
  },

  toggleFilter() {
    this.setData({ showFilter: !this.data.showFilter })
  },

  /* ---------------- 关键词 ---------------- */

  onKeyword(e) {
    this.setData({ keyword: e.detail.value })
    this.scheduleCompute()
  },

  onKeywordConfirm() {
    if (this.kwTimer) clearTimeout(this.kwTimer)
    this.compute()
  },

  onKeywordClear() {
    if (this.kwTimer) clearTimeout(this.kwTimer)
    this.setData({ keyword: '' }, () => {
      this.compute()
    })
  },

  scheduleCompute() {
    const self = this
    if (this.kwTimer) clearTimeout(this.kwTimer)
    this.kwTimer = setTimeout(function () {
      self.kwTimer = null
      self.compute()
    }, 260)
  },

  toggleScope(e) {
    const idx = Number(e.currentTarget.dataset.index)
    const list = (this.data.kwScopes || []).slice()
    if (!list[idx]) return

    // 至少保留一个搜索范围，否则关键词永远匹配不到
    const onCount = list.filter(function (s) { return s.on }).length
    if (list[idx].on && onCount <= 1) {
      ui.toast('至少保留一个搜索范围')
      return
    }

    list[idx] = { key: list[idx].key, label: list[idx].label, on: !list[idx].on }
    this.setData({ kwScopes: list }, () => {
      this.compute()
    })
  },

  /* ---------------- 日期 ---------------- */

  onDateChip(e) {
    const key = e.currentTarget.dataset.key
    const range = dateUtil.rangeFor(key)
    this.setData({
      dateKey: key,
      dateFrom: range.from,
      dateTo: range.to,
      dateLabel: this.shortLabel(key)
    }, () => {
      this.compute()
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
    this.setData({ dateKey: 'custom', dateFrom: e.detail.value }, () => {
      this.compute()
    })
  },

  onToChange(e) {
    this.setData({ dateKey: 'custom', dateTo: e.detail.value }, () => {
      this.compute()
    })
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

  noop() {},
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

    // 全选等同于不限制，避免出现「选了全部却像加了条件」的误解
    this.sel[sheet.type] = ids.length === all.length ? [] : ids

    this.setData({ 'sheet.show': false })
    this.refreshSelText()
    this.compute()
  },

  resetFilter() {
    const range = dateUtil.rangeFor('month')
    this.sel = { employee: [], project: [], unit: [], workType: [] }
    this.setData({
      dateKey: 'month',
      dateFrom: range.from,
      dateTo: range.to,
      dateLabel: '本月',
      keyword: '',
      kwScopes: SCOPE_ITEMS.map(function (s) {
        return { key: s.key, label: s.label, on: true }
      })
    }, () => {
      this.refreshSelText()
      this.compute()
    })
  },

  /** 点分组：在统计页内展开该组明细，不跳转页面 */
  onGroupTap(e) {
    const key = e.currentTarget.dataset.key
    const name = e.currentTarget.dataset.name || ''
    const dim = this.data.dimension
    const groupDim = dim
    const bookId = session.getBookId()

    try {
      const records = statsService.groupRecords(bookId, this.currentFilters(), groupDim, key)
      const dp = statsService.dpOf(bookId)

      const sums = {}
      const items = []
      const LIMIT = 200
      for (let i = 0; i < records.length; i++) {
        const r = records[i]
        const unitName = r.unitName || '未填单位'
        sums[unitName] = (sums[unitName] || 0) + toScaled(r.quantity, dp)

        if (i < LIMIT) {
          items.push({
            id: r.id,
            dateText: r.workDate.slice(5) + ' ' + dateUtil.weekdayCn(r.workDate),
            timeText: r.workTime || '',
            employeeName: r.employeeName || '未知员工',
            projectName: r.projectName || '未知项目',
            workTypeName: r.workTypeName || '',
            remark: r.remark || '',
            qtyText: formatScaled(toScaled(r.quantity, dp), dp),
            unitName: unitName
          })
        }
      }

      const units = Object.keys(sums).map(function (u) {
        return { unitName: u, qtyText: formatScaled(sums[u], dp) }
      })

      this.setData({
        detail: {
          show: true,
          title: name || '明细',
          count: records.length,
          units: units,
          items: items,
          more: records.length > items.length ? records.length - items.length : 0
        }
      })
    } catch (err) {
      ui.handleError(err)
    }
  },

  closeDetail() {
    this.setData({ 'detail.show': false })
  },

  onExport() {
    if (this.data.result.totalCount === 0) {
      ui.toast('没有可导出的统计数据')
      return
    }
    try {
      const bookId = session.getBookId()
      const filters = this.currentFilters()
      // 导出同一份筛选条件下的原始记录：顺序与记录页一致，汇总与明细能对上
      const records = statsService.query(bookId, filters)
      const res = exportService.exportStatistics(this.data.result, filters, this.data.filterText, records)
      LOG.add(LOG.KEY_WORKLOG, '导出统计 Excel',
        '汇总 ' + this.data.result.groups.length + ' 组、明细 ' + records.length + ' 条')
      fileExport.deliver(res.filePath, res.fileName, function () {})
    } catch (e) {
      ui.handleError(e)
    }
  },
  onModuleTab(e) { require("../../utils/moduleNav").go(e.detail.key) }

}))
