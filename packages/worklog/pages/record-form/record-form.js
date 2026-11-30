const SETUP = require('../../utils/page-setup')
const session = require('../../services/session')
const recordService = require('../../services/recordService')
const recordRepo = require('../../repositories/recordRepo')
const employeeRepo = require('../../repositories/employeeRepo')
const projectRepo = require('../../repositories/projectRepo')
const unitRepo = require('../../repositories/unitRepo')
const workTypeRepo = require('../../repositories/workTypeRepo')
const appState = require('../../services/appState')
const dateUtil = require('../../utils/date')
const { toScaled, formatScaled } = require('../../utils/decimal')
const ui = require('../../utils/ui')

Page(SETUP.setup({
  data: {
    isEdit: false,
    id: '',
    workDate: '',
    workTime: '',
    hasTime: false,
    employeeOptions: [],
    employeeIndex: -1,
    projectOptions: [],
    projectIndex: -1,
    unitOptions: [],
    unitIndex: -1,
    typeOptions: ['不选标签'],
    typeIndex: 0,
    quantity: '',
    remark: '',
    dp: 2,
    allowDecimal: true,
    qtyHint: '最多 2 位小数',
    showType: true,
    errorMsg: '',
    saving: false,
    unitHint: '',
    quickUnits: [],
    quickAdd: { show: false, type: '', name: '', error: '', unitIndex: 0 }
  },

  onLoad(options) {
    this.employeeIds = []
    this.projectIds = []
    this.unitIds = []
    this.typeIds = []
    this.projectUnits = {}
    this.options = options || {}
    this.setData({
      isEdit: !!(options && options.id),
      id: (options && options.id) || ''
    })
    wx.setNavigationBarTitle({ title: options && options.id ? '编辑记录' : '新增记录' })
  },

  onShow() {
    if (!this.loaded) {
      this.loaded = true
      this.init()
      return
    }
    // 从员工管理等页面返回时，刷新可选项并尽量保持已选内容
    this.refreshOptions()
  },

  refreshOptions() {
    const bookId = session.getBookId()
    if (!bookId) return
    try {
      const curEmp = this.employeeIds[this.data.employeeIndex]
      const curProj = this.projectIds[this.data.projectIndex]
      const curUnit = this.unitIds[this.data.unitIndex]
      const curType = this.typeIds[this.data.typeIndex]

      this.buildOptions(bookId, this.editingRecord || null)

      const empIndex = curEmp ? this.employeeIds.indexOf(curEmp) : -1
      const projIndex = curProj ? this.projectIds.indexOf(curProj) : -1
      const unitIndex = curUnit ? this.unitIds.indexOf(curUnit) : -1
      let typeIndex = curType ? this.typeIds.indexOf(curType) : 0
      if (typeIndex < 0) typeIndex = 0

      this.setData({
        employeeIndex: empIndex,
        projectIndex: projIndex,
        unitIndex: unitIndex,
        typeIndex: typeIndex
      })
    } catch (e) {
      // 选项刷新失败不阻断已有输入
      console.error(e)
    }
  },

  init() {
    const bookId = session.getBookId()
    if (!bookId) {
      wx.reLaunch({ url: '/packages/worklog/pages/welcome/welcome' })
      return
    }

    try {
      const settings = session.getAppSettings()
      const bookSettings = session.getBookSettings()
      const dp = bookSettings.decimalPlaces
      const allowDecimal = bookSettings.allowDecimalQuantity !== false
      this.setData({
        dp: dp,
        allowDecimal: allowDecimal,
        qtyHint: allowDecimal ? ('最多 ' + dp + ' 位小数') : '仅支持整数',
        showType: settings.showWorkType !== false
      })

      let record = null
      if (this.data.isEdit) {
        record = recordRepo.getById(bookId, this.data.id)
        if (!record) {
          ui.toast('记录不存在')
          this.later(function () {
            wx.navigateBack()
          }, 600)
          return
        }
      }

      this.editingRecord = record
      this.buildOptions(bookId, record)

      if (record) {
        this.fillFromRecord(record)
      } else {
        this.fillDefault(settings, bookSettings)
      }
    } catch (e) {
      ui.handleError(e)
    }
  },

  buildOptions(bookId, record) {
    const emps = employeeRepo.list(bookId, { status: 'active' })
    const projs = projectRepo.list(bookId, { status: 'active' })
    const units = unitRepo.list(bookId, { status: 'active' })
    const types = workTypeRepo.list(bookId, { status: 'active' })

    const empList = emps.slice()
    const projList = projs.slice()
    const unitList = units.slice()
    const typeList = types.slice()

    // 编辑时，若原关联已停用，仍需可选中
    if (record) {
      if (record.employeeId && !this.findById(empList, record.employeeId)) {
        const e = employeeRepo.getById(bookId, record.employeeId)
        if (e) empList.push(e)
      }
      if (record.projectId && !this.findById(projList, record.projectId)) {
        const p = projectRepo.getById(bookId, record.projectId)
        if (p) projList.push(p)
      }
      if (record.unitId && !this.findById(unitList, record.unitId)) {
        const u = unitRepo.getById(bookId, record.unitId)
        if (u) unitList.push(u)
      }
      if (record.workTypeId && !this.findById(typeList, record.workTypeId)) {
        const t = workTypeRepo.getById(bookId, record.workTypeId)
        if (t) typeList.push(t)
      }
    }

    this.employeeIds = empList.map(function (e) { return e.id })
    this.projectIds = projList.map(function (p) { return p.id })
    this.unitIds = unitList.map(function (u) { return u.id })
    this.typeIds = [''].concat(typeList.map(function (t) { return t.id }))

    this.projectUnits = {}
    for (let i = 0; i < projList.length; i++) {
      const p = projList[i]
      if (p.defaultUnitId) this.projectUnits[p.id] = p.defaultUnitId
    }

    this.setData({
      employeeOptions: empList.map(function (e) {
        return e.name + (e.status === 'active' ? '' : '（停用）')
      }),
      projectOptions: projList.map(function (p) {
        return p.name + (p.status === 'active' ? '' : '（停用）')
      }),
      unitOptions: unitList.map(function (u) {
        return u.name + (u.status === 'active' ? '' : '（停用）')
      }),
      typeOptions: ['不选标签'].concat(typeList.map(function (t) {
        return t.name + (t.status === 'active' ? '' : '（停用）')
      }))
    })
  },

  findById(list, id) {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i]
    }
    return null
  },

  fillDefault(settings, bookSettings) {
    const draft = appState.takeRecordDraft() || {}
    // 账本级默认日期优先，其次应用级开关
    const useToday = bookSettings.defaultWorkDate !== 'none' && settings.defaultWorkDate !== 'none'
    const date = draft.workDate || (useToday ? dateUtil.today() : '')
    const hasTime = settings.defaultWorkTime === 'current'
    const time = hasTime ? dateUtil.nowTime() : ''

    let employeeIndex = -1
    let projectIndex = -1
    let unitIndex = -1
    let typeIndex = 0

    if (draft.employeeId) {
      const i = this.employeeIds.indexOf(draft.employeeId)
      if (i >= 0) employeeIndex = i
    }
    if (draft.projectId) {
      const i = this.projectIds.indexOf(draft.projectId)
      if (i >= 0) projectIndex = i
    }
    if (draft.unitId) {
      const i = this.unitIds.indexOf(draft.unitId)
      if (i >= 0) unitIndex = i
    }
    if (!unitIndex || unitIndex < 0) {
      // 项目默认单位
      const pid = this.projectIds[projectIndex]
      if (pid && this.projectUnits[pid]) {
        const ui2 = this.unitIds.indexOf(this.projectUnits[pid])
        if (ui2 >= 0) unitIndex = ui2
      }
    }
    if (unitIndex < 0 && bookSettings.defaultUnitId) {
      const i = this.unitIds.indexOf(bookSettings.defaultUnitId)
      if (i >= 0) unitIndex = i
    }
    if (bookSettings.defaultWorkTypeId) {
      const i = this.typeIds.indexOf(bookSettings.defaultWorkTypeId)
      if (i >= 0) typeIndex = i
    }

    this.setData({
      workDate: date,
      workTime: time,
      hasTime: hasTime,
      employeeIndex: employeeIndex,
      projectIndex: projectIndex,
      unitIndex: unitIndex < 0 ? -1 : unitIndex,
      typeIndex: typeIndex
    })
  },

  fillFromRecord(r) {
    const empIndex = this.employeeIds.indexOf(r.employeeId)
    const projIndex = this.projectIds.indexOf(r.projectId)
    const unitIndex = this.unitIds.indexOf(r.unitId)
    const typeIndex = r.workTypeId ? this.typeIds.indexOf(r.workTypeId) : 0

    this.setData({
      workDate: r.workDate,
      workTime: r.workTime || '',
      hasTime: !!r.workTime,
      employeeIndex: empIndex,
      projectIndex: projIndex,
      unitIndex: unitIndex,
      typeIndex: typeIndex < 0 ? 0 : typeIndex,
      quantity: formatScaled(toScaled(r.quantity, this.data.dp), this.data.dp),
      remark: r.remark || ''
    })
  },

  onDateChange(e) {
    this.setData({ workDate: e.detail.value, errorMsg: '' })
  },

  onTimeChange(e) {
    this.setData({ workTime: e.detail.value, hasTime: true, errorMsg: '' })
  },

  clearTime() {
    this.setData({ workTime: '', hasTime: false })
  },

  setNowTime() {
    this.setData({ workTime: dateUtil.nowTime(), hasTime: true })
  },

  onEmployeeChange(e) {
    this.setData({ employeeIndex: Number(e.detail.value), errorMsg: '' })
  },

  onProjectChange(e) {
    const index = Number(e.detail.value)
    const projectId = this.projectIds[index]
    const patch = { projectIndex: index, errorMsg: '' }

    // 自动带出项目默认单位（用户仍可手动修改）
    const defaultUnitId = projectId ? this.projectUnits[projectId] : null
    if (defaultUnitId) {
      const ui2 = this.unitIds.indexOf(defaultUnitId)
      if (ui2 >= 0) {
        patch.unitIndex = ui2
        patch.unitHint = '已带出项目默认单位'
      }
    } else {
      patch.unitHint = ''
    }

    this.setData(patch)
  },

  onUnitChange(e) {
    this.setData({ unitIndex: Number(e.detail.value), unitHint: '', errorMsg: '' })
  },

  onTypeChange(e) {
    this.setData({ typeIndex: Number(e.detail.value) })
  },

  onQuantity(e) {
    this.setData({ quantity: e.detail.value, errorMsg: '' })
  },

  onRemark(e) {
    this.setData({ remark: e.detail.value })
  },

  onGoEmployees() {
    wx.navigateTo({ url: '/packages/worklog/pages/employees/employees' })
  },

  /* ---------------- 记录过程中直接新增员工 / 项目 ---------------- */

  openQuickAdd(e) {
    const type = e.currentTarget.dataset.type
    const units = (this.data.unitOptions || []).slice()

    this.setData({
      quickUnits: ['不设置默认单位'].concat(units),
      quickAdd: { show: true, type: type, name: '', error: '', unitIndex: 0 }
    })
  },

  closeQuickAdd() {
    this.setData({ 'quickAdd.show': false })
  },

  noop() {},

  onQuickAddName(e) {
    this.setData({ 'quickAdd.name': e.detail.value, 'quickAdd.error': '' })
  },

  onQuickAddUnit(e) {
    this.setData({ 'quickAdd.unitIndex': Number(e.detail.value) })
  },

  confirmQuickAdd() {
    const qa = this.data.quickAdd
    const bookId = session.getBookId()
    if (!bookId) return

    const name = String(qa.name || '').trim()
    const isEmp = qa.type === 'employee'
    if (!name) {
      this.setData({ 'quickAdd.error': isEmp ? '请填写员工姓名' : '请填写项目名称' })
      return
    }

    let newId = ''
    try {
      if (isEmp) {
        newId = employeeRepo.create(bookId, { name: name }).id
      } else {
        const unitId = qa.unitIndex > 0 ? this.unitIds[qa.unitIndex - 1] : null
        newId = projectRepo.create(bookId, { name: name, defaultUnitId: unitId }).id
      }
    } catch (e) {
      // 重名等错误如实展示，保留已输入内容
      this.setData({ 'quickAdd.error': ui.errText(e) })
      return
    }

    // 重建选项后自动选中新建项
    this.buildOptions(bookId, this.editingRecord || null)

    const patch = { 'quickAdd.show': false }
    if (isEmp) {
      const i = this.employeeIds.indexOf(newId)
      if (i >= 0) patch.employeeIndex = i
    } else {
      const i = this.projectIds.indexOf(newId)
      if (i >= 0) {
        patch.projectIndex = i
        const defaultUnitId = this.projectUnits[newId]
        if (defaultUnitId) {
          const ui2 = this.unitIds.indexOf(defaultUnitId)
          if (ui2 >= 0) {
            patch.unitIndex = ui2
            patch.unitHint = '已带出项目默认单位'
          }
        }
      }
    }

    this.setData(patch)
    ui.toastOk('已新增')
  },

  collect() {
    const d = this.data
    if (d.employeeIndex < 0) throw new Error('请选择员工')
    if (d.projectIndex < 0) throw new Error('请选择项目')
    if (d.unitIndex < 0) throw new Error('请选择单位')
    if (!String(d.quantity).trim()) throw new Error('请填写工作数量')

    return {
      workDate: d.workDate,
      workTime: d.hasTime ? d.workTime : '',
      employeeId: this.employeeIds[d.employeeIndex],
      projectId: this.projectIds[d.projectIndex],
      unitId: this.unitIds[d.unitIndex],
      workTypeId: d.typeIndex > 0 ? this.typeIds[d.typeIndex] : null,
      quantity: String(d.quantity).trim(),
      remark: d.remark
    }
  },

  onSave() {
    this.doSave(false)
  },

  onSaveAndNext() {
    this.doSave(true)
  },

  doSave(continueAdd) {
    if (this.data.saving) return
    let payload
    try {
      payload = this.collect()
    } catch (e) {
      this.setData({ errorMsg: e.message })
      return
    }

    this.setData({ saving: true, errorMsg: '' })
    const bookId = session.getBookId()

    try {
      if (this.data.isEdit) {
        recordService.update(bookId, this.data.id, payload)
      } else {
        recordService.create(bookId, payload)
      }
      this.setData({ saving: false })
      ui.toastOk(this.data.isEdit ? '已保存' : '记录成功')

      if (continueAdd) {
        this.later(() => {
          this.setData({ quantity: '', remark: '' })
        }, 300)
      } else {
        this.later(function () {
          wx.navigateBack()
        }, 500)
      }
    } catch (e) {
      this.setData({ saving: false, errorMsg: ui.errText(e) })
    }
  }
}))
