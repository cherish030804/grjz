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
  showLoading() {},
  hideLoading() {},
  showActionSheet(o) {
    if (o && o.fail) o.fail({ errMsg: 'cancelled' })
  },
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

// 测试数据用「今天」，避免写死日期在跨月后落到统计页默认「本月」/记录页默认「近3个月」之外。
const dateUtil = require(path.join(MP, 'utils/date'))
const TEST_DAY = dateUtil.today()

add(TEST_DAY, emps[0], projs[0], unitJian, '10', dayShift.id)
add(TEST_DAY, empB, projs[0], unitJian, '20', nightShift.id)
add(TEST_DAY, empC, projB, unitXiang, '3', null)
add(TEST_DAY, emps[0], projC, unitJian, '5', null, '清理现场')

console.log('\n## 统计页：多选筛选')
const statCfg = loadPage('pages/statistics/statistics.js')
const stat = instantiate(statCfg)
stat.onLoad()
stat.onShow()

ok(stat.data.result.totalCount === 4, '默认统计到 4 条', stat.data.result.totalCount)

// 统计以人员为主：默认落在员工维度；项目 / 标签 / 备注均为可选维度
ok(stat.data.dimension === 'employee', '统计页默认维度是员工', stat.data.dimension)
ok(stat.data.dimensions[0].key === 'employee', '维度栏第一项是员工', stat.data.dimensions[0])
ok(stat.data.dimensions[stat.data.dimensions.length - 1].key === 'remark', '备注作为新增维度排在最后')
ok(stat.data.dimensions.some(function (d) { return d.key === 'project' }), '项目维度可选')
ok(stat.data.dimensions.some(function (d) { return d.key === 'workType' }), '标签维度可选')
ok(stat.data.result.title === '按员工统计', '分组标题写明按员工', stat.data.result.title)
ok(stat.data.result.groups.length === 3, '默认按 3 个人分组', stat.data.result.groups.length)
const topGroup = stat.data.result.groups[0]
ok(topGroup.showPct === true && topGroup.pctText === topGroup.pct + '%', '分组带占比', topGroup.pctText)
const pctTotal = stat.data.result.groups.reduce(function (s, g) { return s + g.pct }, 0)
ok(pctTotal >= 99 && pctTotal <= 101, '占比合计约 100%', pctTotal)
// 旧「综合」维度归一到员工，避免老链接打开成标签分布
stat.onDimension({ currentTarget: { dataset: { key: 'overview' } } })
ok(stat.data.dimension === 'employee', '旧综合维度归一到员工', stat.data.dimension)
stat.onDimension({ currentTarget: { dataset: { key: 'employee' } } })

// 统计方式下拉：展开 / 按项目切换 / 结果同步更新 / 与顶部维度栏联动
ok(stat.data.dimensionNames.length === stat.data.dimensions.length, '下拉选项与维度栏数量一致')
ok(stat.data.dimensionNames[0] === '员工' && stat.data.dimensionNames[stat.data.dimensionNames.length - 1] === '备注',
  '下拉选项含员工到备注')
stat.onDimPickerToggle()
ok(stat.data.dimPickerOpen === true, '统计方式下拉可展开')
const remarkIdx = stat.data.dimensions.length - 1
stat.onDimPickerSelect({ currentTarget: { dataset: { key: stat.data.dimensions[remarkIdx].key } } })
ok(stat.data.dimension === 'remark', '下拉切换到备注维度', stat.data.dimension)
ok(stat.data.dimensionIndex === remarkIdx, '下拉选中项与维度同步', stat.data.dimensionIndex)
ok(stat.data.dimPickerOpen === false, '选择后下拉自动收起')
ok(stat.data.result.title === '按备注统计', '切换后分组标题随维度更新', stat.data.result.title)
// 备注分组：清理现场 1 条，其余 3 条空备注归一为「未填写备注」
const statRemarkGroups = stat.data.result.groups
ok(statRemarkGroups.length === 2, '备注维度分为 2 组', statRemarkGroups.length)
ok(statRemarkGroups.some(function (g) { return g.name === '清理现场' }), '按备注原文成组')
ok(statRemarkGroups.some(function (g) { return g.name === '未填写备注' && g.count === 3 }),
  '空备注归入未填写备注组')
// 顶部维度栏反向联动下拉：切回员工后下拉选中项也回到 0
stat.onDimension({ currentTarget: { dataset: { key: 'employee' } } })
ok(stat.data.dimensionIndex === 0 && stat.data.result.title === '按员工统计',
  '顶部维度栏切换后下拉与标题同步回员工')
stat.onDimPickerToggle()
stat.onDimPickerClose()
ok(stat.data.dimPickerOpen === false, '点击遮罩可关闭下拉')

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
ok(stat.data.result.dataFrom === TEST_DAY && stat.data.result.dataTo === TEST_DAY,
  '综合数据给出实际数据日期范围', stat.data.result.dataFrom + '~' + stat.data.result.dataTo)
ok(stat.data.result.distinctUnits === 1, '综合数据给出单位种类数', stat.data.result.distinctUnits)

console.log('\n## 记录页：筛选同样支持复选')
const recCfg = loadPage('pages/records/records.js')
const rec = instantiate(recCfg)
rec.onLoad()
rec.onShow()
ok(rec.data.dateKey === 'last3m' && rec.data.dateLabel === '近3个月', '记录页默认近3个月', rec.data.dateKey)
ok(rec.data.total === 4, '记录页默认近3个月 4 条', rec.data.total)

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

console.log('\n## 统计导出：汇总 + 明细 + 条件说明')
const exportService = require(path.join(MP, 'services/exportService'))
const importService = require(path.join(MP, 'services/importService'))
const fsu = require(path.join(MP, 'storage/fsutil'))
stat.resetFilter()
stat.setData({ keyword: '工地' })
stat.onKeywordConfirm()
const exportRecords = stat.data.result.totalCount
const exported = exportService.exportStatistics(
  stat.data.result, stat.currentFilters(), stat.data.filterText,
  require(path.join(MP, 'services/statsService')).query(session.getBookId(), stat.currentFilters()))
ok(/\.xlsx$/.test(exported.fileName), '统计导出为 Excel 文件', exported.fileName)

const exBytes = fsu.readBinary(exported.filePath)
const sumSheet = importService.readTable(exBytes, { sheetName: '统计结果' })
const sumText = sumSheet.rows.map(function (r) { return r.join(' | ') }).join('\n')
ok(sumText.indexOf('统计维度') >= 0, '导出文件包含统计表头')
ok(sumText.indexOf('合计') >= 0, '导出文件包含合计行')
ok(sumSheet.rows[0].indexOf('占比') >= 0, '统计表带占比列')

// 明细表：条数与命中记录一致，顺序与记录页一致（日期/时间倒序）
const detailSheet = importService.readTable(exBytes, { sheetName: '记录明细' })
ok(detailSheet.rows[0].indexOf('记录ID') >= 0, '明细表带记录ID')
ok(detailSheet.rows.length - 1 === exportRecords, '明细条数等于筛选命中条数',
  detailSheet.rows.length - 1 + '/' + exportRecords)
const detailIds = detailSheet.rows.slice(1).map(function (r) { return r[9] })
const expectIds = require(path.join(MP, 'services/statsService'))
  .query(session.getBookId(), stat.currentFilters()).map(function (r) { return r.id })
ok(detailIds.join(',') === expectIds.join(','), '明细顺序与记录顺序一致')
ok(String(detailSheet.rows[1][0]) === '1', '明细首行序号为 1', detailSheet.rows[1][0])

const infoSheet = importService.readTable(exBytes, { sheetName: '筛选说明' })
const infoMap = {}
for (let i = 1; i < infoSheet.rows.length; i++) {
  if (infoSheet.rows[i][0]) infoMap[infoSheet.rows[i][0]] = infoSheet.rows[i][1]
}
ok((infoMap['筛选条件'] || '').indexOf('工地') >= 0, '导出文件写明筛选条件', infoMap['筛选条件'])
ok(infoMap['覆盖天数'] !== undefined, '导出文件包含覆盖天数')
ok(infoMap['记录条数'] !== undefined, '导出文件包含记录条数')
ok(String(infoMap['明细条数']) === String(exportRecords), '说明里写明明细条数', infoMap['明细条数'])
ok((infoMap['注意事项'] || '').indexOf('不会相加') > 0, '导出文件说明不同单位不相加')

console.log('\n## Excel 导入：合并进当前账本 / 新建账本')
const importStore = require(path.join(MP, 'services/importStore'))
const previewCfg = loadPage('pages/import-preview/import-preview.js')

const impTable = [
  ['记录ID', '工作日期', '员工姓名', '项目名称', '工作数量', '单位'],
  ['', '2026-11-20', '导入甲', '导入项目', 6, '件'],
  ['', '2026-11-21', '导入甲', '导入项目', 4, '件']
]
importStore.setImport({
  fileName: '导入测试.xlsx',
  sizeText: '1 KB',
  sheetName: '工作记录',
  table: impTable,
  headers: impTable[0],
  mapping: importService.autoMap(impTable[0])
})

const prev = instantiate(previewCfg)
prev.onLoad({})
ok(prev.data.mode === 'merge', '预览页默认「添加到当前账本」', prev.data.mode)
ok(prev.data.commitLabel === '确认导入', '合并模式按钮文案正确', prev.data.commitLabel)
ok(prev.data.stats.ok === 2, '合并模式识别 2 条新增', prev.data.stats.ok)
ok(prev.analysis.mode === 'merge', '分析结果标记 merge', prev.analysis.mode)

prev.onMode({ currentTarget: { dataset: { mode: 'newBook' } } })
ok(prev.data.mode === 'newBook', '可切换到「新建账本」', prev.data.mode)
ok(prev.data.commitLabel === '新建账本并导入', '新建模式按钮文案正确', prev.data.commitLabel)
ok(prev.analysis.mode === 'newBook', '分析结果标记 newBook', prev.analysis.mode)
ok(prev.data.stats.overwrite === 0, '新建账本模式下没有覆盖', prev.data.stats.overwrite)
ok(prev.data.newBookName.indexOf('导入测试') === 0, '新账本名默认取文件名', prev.data.newBookName)
ok(prev.data.noticeText.indexOf('不会覆盖') >= 0 || prev.data.modeNote.indexOf('一条都不会改动') >= 0,
  '新建模式文案说明不动当前账本')

const beforeCount = recordRepo.countActive(book.id)
const beforeBooks = db.listBooks({ includeArchived: true }).length
prev.doCommit()

const booksAfter = db.listBooks({ includeArchived: true })
ok(booksAfter.length === beforeBooks + 1, '新建了 1 个账本', booksAfter.length)
const imported = booksAfter.filter(function (b) {
  return b.name.indexOf('导入测试') === 0
})[0]
ok(!!imported, '新账本名称取文件名', booksAfter.map(function (b) { return b.name }))
ok(recordRepo.countActive(imported.id) === 2, '新账本写入 2 条记录', recordRepo.countActive(imported.id))
ok(recordRepo.countActive(book.id) === beforeCount, '当前账本记录数一条未变', recordRepo.countActive(book.id))
ok(employeeRepo.list(imported.id, { status: 'active' }).some(function (e) { return e.name === '导入甲' }),
  '员工在新账本里重建')
ok(projectRepo.list(imported.id, { status: 'active' }).some(function (p) { return p.name === '导入项目' }),
  '项目在新账本里重建')
ok(session.getBookId() === book.id, '导入后不会自动切走当前账本')
ok(importService.uniqueBookName(imported.name) === imported.name + '（2）', '同名账本自动加序号',
  importService.uniqueBookName(imported.name))

console.log('\n## 操作日志：查看记录 / 查询记录')
const LOG = require(path.join(__dirname, '..', '..', 'utils', 'op-log'))
function lastAction() {
  const l = LOG.list(LOG.KEY_WORKLOG)
  return l.length ? l[0].action : ''
}
function countAction(name) {
  return LOG.list(LOG.KEY_WORKLOG).filter(function (x) { return x.action === name }).length
}

const anyRec = recordRepo.queryAll(book.id, {})[0]
const detailCfg = loadPage('pages/record-detail/record-detail.js')
const detail = instantiate(detailCfg)
detail.onLoad({ id: anyRec.id })
detail.onShow()
ok(lastAction() === '查看记录', '打开记录详情写入「查看记录」', lastAction())
ok(detail.data.r && detail.data.r.id === anyRec.id, '详情页读到对应记录')

const viewedBefore = countAction('查看记录')
detail.onShow()
ok(countAction('查看记录') === viewedBefore, '同一详情页重复 onShow 不重复记日志',
  countAction('查看记录') + '/' + viewedBefore)

rec.setData({ keyword: '夜班' })
rec.onSearch()
ok(lastAction() === '查询记录', '关键词搜索写入「查询记录」', lastAction())
ok(LOG.list(LOG.KEY_WORKLOG)[0].detail.indexOf('夜班') >= 0, '查询日志带上关键词',
  LOG.list(LOG.KEY_WORKLOG)[0].detail)
rec.resetFilter()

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
