/**
 * 工量本示例数据：重新制作，载入前必须二次确认并提示当前账本已有数据。
 * 只写当前账本的五类集合，不新建账本、不联网；覆盖后可在操作日志里看到。
 */
const db = require('../storage/db')
const schema = require('../storage/schema')
const employeeRepo = require('../repositories/employeeRepo')
const projectRepo = require('../repositories/projectRepo')
const recordRepo = require('../repositories/recordRepo')
const dateUtil = require('../utils/date')
const { uid } = require('../utils/id')

/** 当前账本已有数据量，用于二次确认时提醒 */
function describe(bookId) {
  const employees = employeeRepo.list(bookId, { status: 'all' }).length
  const projects = projectRepo.list(bookId, { status: 'all' }).length
  const records = recordRepo.countActive(bookId)
  const hasData = !!(employees || projects || records)
  return {
    employees: employees,
    projects: projects,
    records: records,
    hasData: hasData,
    text: hasData
      ? '当前账本已有 ' + records + ' 条工作记录、' + employees + ' 位员工、' + projects + ' 个项目。载入示例会覆盖这些内容。'
      : '当前账本还没有数据，载入示例会写入一套可直接体验的演示记录。'
  }
}

function pickUnits() {
  const names = ['件', '个', '小时', '天', '平方米', '吨']
  const now = Date.now()
  const allUnitNames = schema.PRESET_UNITS
  return names.map(function (name, i) {
    return {
      id: uid('unit'), bookId: '', name: name, symbol: name,
      type: 'preset', status: 'active',
      sortOrder: allUnitNames.indexOf(name) + 1 || i + 1,
      createdAt: now, updatedAt: now
    }
  })
}

function pickWorkTypes() {
  const names = ['白班', '夜班', '加班']
  const now = Date.now()
  return names.map(function (name, i) {
    return {
      id: uid('type'), bookId: '', name: name, type: 'preset',
      status: 'active', sortOrder: i + 1, createdAt: now, updatedAt: now
    }
  })
}

function makeEmployees(bookId, now) {
  const defs = [
    ['张伟', 'E001', '13800000001'],
    ['李娜', 'E002', '13800000002'],
    ['王强', 'E003', '13800000003'],
    ['陈静', 'E004', '13800000004']
  ]
  return defs.map(function (d, i) {
    return {
      id: uid('emp'), bookId: bookId, name: d[0], employeeCode: d[1], phone: d[2],
      remark: i === 0 ? '示例员工，可停用或删除' : '',
      status: 'active', createdAt: now + i, updatedAt: now + i, archivedAt: null
    }
  })
}

function makeProjects(bookId, units, now) {
  const defs = [
    ['厂房扩建', '主体施工与配套安装', units[0].id],
    ['设备检修', '季度例行保养', units[2].id],
    ['日常维护', '厂区保洁与绿化', units[3].id]
  ]
  return defs.map(function (d, i) {
    return {
      id: uid('project'), bookId: bookId, name: d[0], description: d[1],
      defaultUnitId: d[2], remark: '', status: 'active',
      createdAt: now + i, updatedAt: now + i, archivedAt: null
    }
  })
}

function makeRecords(bookId, employees, projects, units, types) {
  const today = dateUtil.today()
  // [几天前, 员工, 项目, 单位, 标签, 数量, 时间, 备注]
  // 刻意做成「张伟 5 条 / 李娜 4 条 / 王强 2 条 / 陈静 1 条」：
  // 统计默认按员工排，示例数据要有明显差距，才能一眼看出「谁干得最多」。
  const defs = [
    [0, 0, 0, 0, 0, '12', '08:00', '基础砌筑'],
    [0, 0, 0, 0, 0, '8', '09:30', '二次砌筑'],
    [0, 1, 0, 0, 0, '10', '08:10', '钢筋绑扎'],
    [0, 2, 1, 2, 2, '6', '13:30', '设备点检'],
    [0, 3, 2, 3, 0, '1', '09:00', '厂区保洁'],
    [1, 0, 0, 0, 1, '8', '19:00', '夜间浇筑'],
    [1, 1, 1, 2, 0, '5', '09:20', '电机保养'],
    [2, 2, 0, 4, 0, '36.5', '10:00', '墙面抹灰'],
    [2, 0, 2, 3, 0, '2', '08:30', '绿化修剪'],
    [3, 0, 1, 5, 0, '2.5', '14:00', '配件称重'],
    [3, 1, 0, 0, 0, '11', '08:05', '模板安装'],
    [4, 1, 2, 3, 0, '3', '09:15', '日常巡检']
  ]
  const base = Date.now()
  return defs.map(function (d, i) {
    const emp = employees[d[1]]
    const proj = projects[d[2]]
    const unit = units[d[3]]
    const type = types[d[4]]
    return {
      id: uid('record'), bookId: bookId,
      workDate: dateUtil.addDays(today, -d[0]),
      workTime: d[6],
      employeeId: emp.id, employeeName: emp.name,
      projectId: proj.id, projectName: proj.name,
      workTypeId: type.id, workTypeName: type.name,
      // 数量统一存数字，与 recordService 写入的记录保持一致（存字符串会让导出漏掉这一列）
      quantity: Number(d[5]), unitId: unit.id, unitName: unit.name,
      remark: d[7],
      createdAt: base + i, updatedAt: base + i, deletedAt: null, version: 1
    }
  })
}

/** 生成并写入一套示例数据，返回写入统计 */
function apply(bookId) {
  if (!bookId) throw new Error('当前没有可用账本')
  db.assertBook(bookId)

  const now = Date.now()
  const units = pickUnits()
  const types = pickWorkTypes()
  const employees = makeEmployees(bookId, now)
  const projects = makeProjects(bookId, units, now)
  const records = makeRecords(bookId, employees, projects, units, types)

  // 统一补上 bookId（pick 阶段先用空占位，便于复用）
  units.forEach(function (u) { u.bookId = bookId })
  types.forEach(function (t) { t.bookId = bookId })

  db.saveColl(bookId, 'units', units)
  db.saveColl(bookId, 'workTypes', types)
  db.saveColl(bookId, 'employees', employees)
  db.saveColl(bookId, 'projects', projects)
  db.saveColl(bookId, 'records', records)

  return {
    employees: employees.length,
    projects: projects.length,
    records: records.length
  }
}

module.exports = { describe, apply }
