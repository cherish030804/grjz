/**
 * 页面级流程测试（模拟预览容器：只有 Storage，没有文件系统）
 * 覆盖：统计页多选筛选、记录表单内直接新增员工 / 项目
 * 运行：node tests/ui-flows.js
 */

const path = require('path')
const MP = path.join(__dirname, '..', '..', 'packages', 'worklog')

const mem = Object.create(null)
global.wx = {
  env: null,
  getStorageSync(k) {
    return k in mem ? mem[k] : ''
  },
  setStorageSync(k, v) {
    mem[k] = v
  },
  removeStorageSync(k) {
    delete mem[k]
  },
  setNavigationBarTitle() {},
  reLaunch() {},
  navigateTo() {},
  navigateBack() {},
  switchTab() {},
  stopPullDownRefresh() {},
  showToast() {},
  showModal(o) {
    if (o && o.complete) o.complete({ confirm: true })
  }
}

let captured = null
global.Page = function (cfg) {
  captured = cfg
}

function loadPage(rel) {
  captured = null
  delete require.cache[require.resolve(path.join(MP, rel))]
  require(path.join(MP, rel))
  if (!captured) throw new Error('页面未注册：' + rel)
  return captured
}

function instantiate(cfg) {
  const inst = {}
  Object.keys(cfg).forEach(function (k) {
    if (k === 'data') return
    inst[k] = cfg[k]
  })
  inst.data = JSON.parse(JSON.stringify(cfg.data || {}))
  inst.setData = function (patch, cb) {
    Object.keys(patch).forEach(function (key) {
      const parts = key.split('.')
      let obj = inst.data
      for (let i = 0; i < parts.length - 1; i++) {
        if (obj[parts[i]] == null || typeof obj[parts[i]] !== 'object') obj[parts[i]] = {}
        obj = obj[parts[i]]
      }
      obj[parts[parts.length - 1]] = patch[key]
    })
    if (cb) cb()
  }
  return inst
}

let pass = 0
let fail = 0
function ok(cond, label, extra) {
  if (cond) {
    pass++
    console.log('  ✓ ' + label)
  } else {
    fail++
    console.log('  ✗ ' + label + (extra !== undefined ? '  => ' + JSON.stringify(extra) : ''))
  }
}

const db = require(path.join(MP, 'storage/db'))
const session = require(path.join(MP, 'services/session'))
const employeeRepo = require(path.join(MP, 'repositories/employeeRepo'))
const projectRepo = require(path.join(MP, 'repositories/projectRepo'))
const recordService = require(path.join(MP, 'services/recordService'))
const recordRepo = require(path.join(MP, 'repositories/recordRepo'))
const unitRepo = require(path.join(MP, 'repositories/unitRepo'))

console.log('## 准备数据')
db.bootstrap()
const book = db.createBook({ name: '流程测试账本' })
session.loadCurrent()
const units = unitRepo.list(book.id, { status: 'active' })
const unitJian = units[0]
const unitXiang = units[1]

console.log('\n## 记录表单：直接新建员工')
const formCfg = loadPage('pages/record-form/record-form.js')
const form = instantiate(formCfg)
form.onLoad({})
form.onShow()

ok(form.data.employeeOptions.length === 0, '初始没有员工')
form.openQuickAdd({ currentTarget: { dataset: { type: 'employee' } } })
ok(form.data.quickAdd.show === true && form.data.quickAdd.type === 'employee', '打开新增员工弹层')

form.onQuickAddName({ detail: { value: '  张三  ' } })
form.confirmQuickAdd()

const emps = employeeRepo.list(book.id, { status: 'active' })
ok(emps.length === 1 && emps[0].name === '张三', '员工已创建且去除首尾空格', emps.map(function (e) { return e.name }))
ok(form.data.quickAdd.show === false, '保存后弹层关闭')
ok(form.data.employeeIndex >= 0 && form.employeeIds[form.data.employeeIndex] === emps[0].id, '新建员工自动被选中')

console.log('\n## 记录表单：直接新建项目（含默认单位）')
form.openQuickAdd({ currentTarget: { dataset: { type: 'project' } } })
form.onQuickAddName({ detail: { value: '产品加工' } })
// quickUnits[0] 是「不设置默认单位」，索引 1 对应第一个单位
form.onQuickAddUnit({ detail: { value: 1 } })
form.confirmQuickAdd()

const projs = projectRepo.list(book.id, { status: 'active' })
ok(projs.length === 1 && projs[0].name === '产品加工', '项目已创建')
ok(projs[0].defaultUnitId === unitJian.id, '默认单位已保存')
ok(form.data.projectIndex >= 0 && form.projectIds[form.data.projectIndex] === projs[0].id, '新建项目自动被选中')
ok(form.data.unitIndex === form.unitIds.indexOf(unitJian.id), '自动带出项目默认单位', form.data.unitIndex)

console.log('\n## 记录表单：重名与空值')
form.openQuickAdd({ currentTarget: { dataset: { type: 'employee' } } })
form.onQuickAddName({ detail: { value: '张三' } })
form.confirmQuickAdd()
ok(!!form.data.quickAdd.error && form.data.quickAdd.error.indexOf('同名') >= 0, '重名被拒绝并提示', form.data.quickAdd.error)
ok(employeeRepo.list(book.id, { status: 'active' }).length === 1, '重名未产生脏数据')

form.onQuickAddName({ detail: { value: '   ' } })
form.confirmQuickAdd()
ok(!!form.data.quickAdd.error && form.data.quickAdd.error.indexOf('请填写') >= 0, '空名称被拒绝', form.data.quickAdd.error)
form.closeQuickAdd()

console.log('\n## 造数据：三人三项目两单位')
const empB = employeeRepo.create(book.id, { name: '李四' })
const empC = employeeRepo.create(book.id, { name: '王五' })
const projB = projectRepo.create(book.id, { name: '工地施工', defaultUnitId: unitXiang.id })
const projC = projectRepo.create(book.id, { name: '临时工作' })

function add(date, emp, proj, unit, qty, typeId, remark) {
  return recordService.create(book.id, {
    workDate: date,
    workTime: '09:00',
    employeeId: emp.id,
    projectId: proj.id,
    unitId: unit.id,
    workTypeId: typeId || null,
    quantity: qty,
    remark: remark || ''
  })
}

const typeList = require(path.join(MP, 'repositories/workTypeRepo')).list(book.id, { status: 'active' })
const dayShift = typeList[0]
const nightShift = typeList[1]

add('2026-11-20', emps[0], projs[0], unitJian, '10', dayShift.id)
add('2026-11-20', empB, projs[0], unitJian, '20', nightShift.id)
add('2026-11-20', empC, projB, unitXiang, '3', null)
add('2026-11-20', emps[0], projC, unitJian, '5', null, '清理现场')

console.log('\n## 统计页：多选筛选')
const statCfg = loadPage('pages/statistics/statistics.js')
const stat = instantiate(statCfg)
stat.onLoad()
stat.onShow()

ok(stat.data.result.totalCount === 4, '默认统计到 4 条', stat.data.result.totalCount)

// 选中张三 + 李四
stat.openSheet({ currentTarget: { dataset: { type: 'employee' } } })
ok(stat.data.sheet.show === true && stat.data.sheet.items.length === 3, '员工弹层列出 3 人', stat.data.sheet.items.length)

function toggleByName(page, name) {
  const items = page.data.sheet.items
  for (let i = 0; i < items.length; i++) {
    if (items[i].name === name) {
      page.toggleItem({ currentTarget: { dataset: { index: i } } })
      return
    }
  }
  throw new Error('弹层中没有：' + name)
}

function scopeIndex(page, key) {
  let idx = -1
  page.data.kwScopes.forEach(function (s, i) {
    if (s.key === key) idx = i
  })
  return idx
}

toggleByName(stat, '张三')
toggleByName(stat, '李四')
stat.sheetConfirm()

ok(stat.sel.employee.length === 2, '已选 2 人', stat.sel.employee.length)
ok(stat.data.selText.employee === '已选 2 项', '筛选摘要显示已选数量', stat.data.selText.employee)
ok(stat.data.result.totalCount === 3, '按 2 人筛选后 3 条', stat.data.result.totalCount)

// 再叠加「未分类」标签
stat.openSheet({ currentTarget: { dataset: { type: 'workType' } } })
toggleByName(stat, '未分类')
stat.sheetConfirm()
ok(stat.data.result.totalCount === 1, '员工多选 + 未分类，命中的是王五那条', stat.data.result.totalCount)

// 全选等同于不限
stat.openSheet({ currentTarget: { dataset: { type: 'employee' } } })
stat.sheetAll()
stat.sheetConfirm()
ok(stat.sel.employee.length === 0, '全选后归一为不限')
ok(stat.data.selText.employee === '全部', '摘要回到「全部」')

console.log('\n## 统计页：标签复选筛选')
stat.resetFilter()
stat.openSheet({ currentTarget: { dataset: { type: 'workType' } } })
ok(stat.data.sheet.title === '选择标签', '标签弹层标题正确', stat.data.sheet.title)
toggleByName(stat, dayShift.name)
toggleByName(stat, nightShift.name)
stat.sheetConfirm()
ok(stat.sel.workType.length === 2, '标签可复选', stat.sel.workType.length)
ok(stat.data.result.totalCount === 2, '勾选两个标签命中 2 条', stat.data.result.totalCount)
ok(stat.data.selText.workType === '已选 2 项', '标签摘要显示已选数量', stat.data.selText.workType)
ok(stat.data.filterText.indexOf('标签：') >= 0, '筛选说明写明标签而不是类型', stat.data.filterText)
const tagChip = stat.data.filterChips.filter(function (c) { return c.key === 'workType' })[0]
ok(tagChip && tagChip.label === '标签', '条件卡片用「标签」标签', tagChip && tagChip.label)

console.log('\n## 统计页：单位多选不混加')
stat.resetFilter()
stat.openSheet({ currentTarget: { dataset: { type: 'unit' } } })
toggleByName(stat, unitJian.name)
toggleByName(stat, unitXiang.name)
stat.sheetConfirm()
const us = stat.data.result.totalUnits
ok(us.length === 2, '两个单位分别成组，不合并', us.length)
const jian = us.filter(function (u) { return u.unitName === unitJian.name })[0]
const xiang = us.filter(function (u) { return u.unitName === unitXiang.name })[0]
ok(jian && jian.qtyText === '35', '件汇总为 35（10+20+5）', jian && jian.qtyText)
ok(xiang && xiang.qtyText === '3', '箱单独汇总为 3', xiang && xiang.qtyText)

console.log('\n## 统计页：分组明细在页内展开（不跳转）')
stat.resetFilter()
stat.onDimension({ currentTarget: { dataset: { key: 'employee' } } })
stat.openSheet({ currentTarget: { dataset: { type: 'employee' } } })
toggleByName(stat, '张三')
stat.sheetConfirm()
stat.onGroupTap({ currentTarget: { dataset: { key: emps[0].id, name: '张三' } } })
ok(stat.data.detail.show === true, '点击分组直接展开明细弹层')
ok(stat.data.detail.items.length === 2, '明细条数与该分组一致', stat.data.detail.items.length)
ok(stat.data.detail.units.length === 1 && stat.data.detail.units[0].qtyText === '15',
  '明细小计为 15 件', stat.data.detail.units)
stat.closeDetail()
ok(stat.data.detail.show === false, '明细可关闭')

// 未分类分组：两个单位分别小计
stat.resetFilter()
stat.onDimension({ currentTarget: { dataset: { key: 'workType' } } })
stat.onGroupTap({ currentTarget: { dataset: { key: 'none', name: '未分类' } } })
ok(stat.data.detail.items.length === 2, '未分类明细 2 条', stat.data.detail.items.length)
ok(stat.data.detail.units.length === 2, '明细里单位分别小计，不合并且 3 与 5', stat.data.detail.units)
stat.closeDetail()


console.log('\n## 统计页：关键词筛选（员工名 / 项目名 / 备注）')
stat.resetFilter()
stat.setData({ keyword: '工地' })
stat.onKeywordConfirm()
ok(stat.data.result.totalCount === 1, '按项目名搜索命中 1 条', stat.data.result.totalCount)
ok(stat.data.filterText.indexOf('关键词') >= 0, '筛选说明包含关键词', stat.data.filterText)

stat.setData({ keyword: '张三' })
stat.onKeywordConfirm()
ok(stat.data.result.totalCount === 2, '按员工名搜索命中 2 条', stat.data.result.totalCount)

stat.setData({ keyword: '清理' })
stat.onKeywordConfirm()
ok(stat.data.result.totalCount === 1, '按备注搜索命中 1 条', stat.data.result.totalCount)

// 关掉「备注」范围后，同样关键词应搜不到
stat.toggleScope({ currentTarget: { dataset: { index: scopeIndex(stat, 'remark') } } })
ok(stat.scopeKeys().indexOf('remark') < 0, '备注范围已关闭', stat.scopeKeys())
ok(stat.data.result.totalCount === 0, '限定员工名+项目名+标签后不再命中备注', stat.data.result.totalCount)
stat.toggleScope({ currentTarget: { dataset: { index: scopeIndex(stat, 'remark') } } })
ok(stat.data.result.totalCount === 1, '恢复备注范围后重新命中', stat.data.result.totalCount)

// 标签名称同样在搜索范围内
stat.setData({ keyword: '白班' })
stat.onKeywordConfirm()
ok(stat.data.result.totalCount === 1, '关键词可按标签名命中', stat.data.result.totalCount)
stat.toggleScope({ currentTarget: { dataset: { index: scopeIndex(stat, 'workType') } } })
ok(stat.data.result.totalCount === 0, '关闭标签范围后不再按标签名命中', stat.data.result.totalCount)
stat.toggleScope({ currentTarget: { dataset: { index: scopeIndex(stat, 'workType') } } })
ok(stat.data.result.totalCount === 1, '重新开启标签范围后恢复命中', stat.data.result.totalCount)

// 至少保留一个范围
stat.toggleScope({ currentTarget: { dataset: { index: scopeIndex(stat, 'employee') } } })
stat.toggleScope({ currentTarget: { dataset: { index: scopeIndex(stat, 'project') } } })
stat.toggleScope({ currentTarget: { dataset: { index: scopeIndex(stat, 'project') } } })
ok(stat.scopeKeys().length === 3, '关闭后重新开启，不影响其它范围', stat.scopeKeys())
stat.resetFilter()

console.log('\n## 统计页：筛选条件说明与综合数据')
stat.openSheet({ currentTarget: { dataset: { type: 'employee' } } })
toggleByName(stat, '张三')
stat.sheetConfirm()
const chips = stat.data.filterChips
ok(chips.length >= 2, '筛选条件按条列出（日期 + 员工）', chips.length)
const empChip = chips.filter(function (c) { return c.key === 'employee' })[0]
ok(empChip && empChip.value === '张三', '条件里写明员工姓名而不是「已选 1 项」', empChip && empChip.value)
ok(stat.data.filterText.indexOf('员工：张三') >= 0, '一行说明文本可用于导出', stat.data.filterText)
ok(stat.data.result.activeDays === 1, '综合数据给出覆盖天数', stat.data.result.activeDays)
ok(stat.data.result.dataFrom === '2026-11-20' && stat.data.result.dataTo === '2026-11-20',
  '综合数据给出实际数据日期范围', stat.data.result.dataFrom + '~' + stat.data.result.dataTo)
ok(stat.data.result.distinctUnits === 1, '综合数据给出单位种类数', stat.data.result.distinctUnits)

console.log('\n## 记录页：筛选同样支持复选')
const recCfg = loadPage('pages/records/records.js')
const rec = instantiate(recCfg)
rec.onLoad()
rec.onShow()
ok(rec.data.total === 4, '记录页默认本月 4 条', rec.data.total)

rec.openSheet({ currentTarget: { dataset: { type: 'employee' } } })
ok(rec.data.sheet.show === true && rec.data.sheet.items.length === 3, '记录页员工弹层列出 3 人')
toggleByName(rec, '张三')
toggleByName(rec, '李四')
rec.sheetConfirm()
ok(rec.sel.employee.length === 2, '记录页已选 2 人', rec.sel.employee.length)
ok(rec.data.total === 3, '记录页按 2 人筛选后 3 条', rec.data.total)
ok(rec.data.filterCount === 2, '筛选角标计入日期 + 员工', rec.data.filterCount)

rec.openSheet({ currentTarget: { dataset: { type: 'unit' } } })
toggleByName(rec, unitJian.name)
rec.sheetConfirm()
ok(rec.data.total === 3, '员工多选叠加单位（件）后 3 条', rec.data.total)

// 换成箱：该单位只属于王五，与已选两人互斥，结果应为 0
rec.openSheet({ currentTarget: { dataset: { type: 'unit' } } })
toggleByName(rec, unitJian.name)
toggleByName(rec, unitXiang.name)
rec.sheetConfirm()
ok(rec.data.total === 0, '员工与单位条件互斥时不返回任何记录', rec.data.total)

rec.onKeyword({ detail: { value: '清理' } })
rec.onSearch()
ok(rec.data.total === 0, '关键词与多选条件同时生效', rec.data.total)

rec.resetFilter()
ok(rec.data.total === 4 && rec.sel.employee.length === 0, '重置后回到本月全部', rec.data.total)

// 记录页标签复选
rec.openSheet({ currentTarget: { dataset: { type: 'workType' } } })
ok(rec.data.sheet.title === '选择标签', '记录页标签弹层标题正确', rec.data.sheet.title)
toggleByName(rec, dayShift.name)
toggleByName(rec, nightShift.name)
rec.sheetConfirm()
ok(rec.data.total === 2, '记录页勾选两个标签命中 2 条', rec.data.total)
ok(rec.data.filterCount === 2, '标签筛选计入筛选角标', rec.data.filterCount)

rec.resetFilter()
rec.onKeyword({ detail: { value: '夜班' } })
rec.onSearch()
ok(rec.data.total === 1, '记录页关键词也能搜标签名', rec.data.total)
rec.resetFilter()

console.log('\n## 统计导出：条件说明与合计行')
const exportService = require(path.join(MP, 'services/exportService'))
const importService = require(path.join(MP, 'services/importService'))
const fsu = require(path.join(MP, 'storage/fsutil'))
stat.resetFilter()
stat.setData({ keyword: '工地' })
stat.onKeywordConfirm()
const exported = exportService.exportStatistics(stat.data.result, stat.currentFilters(), stat.data.filterText)
ok(/\.xlsx$/.test(exported.fileName), '统计导出为 Excel 文件', exported.fileName)

const exBytes = fsu.readBinary(exported.filePath)
const detailSheet = importService.readTable(exBytes, { sheetName: '统计明细' })
const detailText = detailSheet.rows.map(function (r) { return r.join(' | ') }).join('\n')
ok(detailText.indexOf('统计维度') >= 0, '导出文件包含表头')
ok(detailText.indexOf('合计') >= 0, '导出文件包含合计行')

const infoSheet = importService.readTable(exBytes, { sheetName: '筛选说明' })
const infoMap = {}
for (let i = 1; i < infoSheet.rows.length; i++) {
  if (infoSheet.rows[i][0]) infoMap[infoSheet.rows[i][0]] = infoSheet.rows[i][1]
}
ok((infoMap['筛选条件'] || '').indexOf('工地') >= 0, '导出文件写明筛选条件', infoMap['筛选条件'])
ok(infoMap['覆盖天数'] !== undefined, '导出文件包含覆盖天数')
ok(infoMap['记录条数'] !== undefined, '导出文件包含记录条数')
ok((infoMap['说明'] || '').indexOf('不会相加') > 0, '导出文件说明不同单位不相加')

console.log('\n## 数据层：公司级多选条件')
const q = recordRepo.queryAll(book.id, { employeeIds: [empB.id, empC.id] })
ok(q.length === 2, 'employeeIds 多选命中 2 条', q.length)
const q2 = recordRepo.queryAll(book.id, { workTypeIds: ['__none__'] })
ok(q2.length === 2, '未分类命中 2 条', q2.length)
const q3 = recordRepo.queryAll(book.id, { workTypeIds: [dayShift.id, '__none__'] })
ok(q3.length === 3, '指定标签 + 未分类可组合', q3.length)
const q4 = recordRepo.queryAll(book.id, { unitIds: [unitXiang.id] })
ok(q4.length === 1, 'unitIds 多选生效', q4.length)
const q5 = recordRepo.queryAll(book.id, { employeeIds: [] })
ok(q5.length === 4, '空数组视为不限', q5.length)

console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail === 0 ? 0 : 1)
