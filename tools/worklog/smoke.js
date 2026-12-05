/**
 * 数据层烟测（Node 环境模拟微信文件系统）
 * 运行：node tests/smoke.js
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.join(os.tmpdir(), 'glb-smoke-' + Date.now())
fs.mkdirSync(ROOT, { recursive: true })

// ---- 模拟 wx 文件系统 ----
global.wx = {
  env: { USER_DATA_PATH: ROOT },
  // Storage 模拟：操作日志走 wx Storage，需要一个可读回的容器
  _store: {},
  getStorageSync(k) {
    return k in global.wx._store ? global.wx._store[k] : ''
  },
  setStorageSync(k, v) {
    global.wx._store[k] = v
  },
  removeStorageSync(k) {
    delete global.wx._store[k]
  },
  getFileSystemManager() {
    return {
      accessSync(p) {
        fs.accessSync(p)
      },
      mkdirSync(p, recursive) {
        fs.mkdirSync(p, { recursive: !!recursive })
      },
      readFileSync(p, enc) {
        // 与微信一致：不传编码返回二进制，传 'utf8' 才返回字符串
        return enc ? fs.readFileSync(p, enc) : fs.readFileSync(p)
      },
      writeFileSync(p, data, enc) {
        // 模拟微信：接受字符串与 ArrayBuffer
        if (typeof data === 'string') {
          fs.writeFileSync(p, data, enc || 'utf8')
        } else if (data instanceof ArrayBuffer) {
          fs.writeFileSync(p, Buffer.from(new Uint8Array(data)))
        } else {
          fs.writeFileSync(p, data)
        }
      },
      unlinkSync(p) {
        fs.unlinkSync(p)
      },
      renameSync(a, b) {
        fs.renameSync(a, b)
      },
      copyFileSync(a, b) {
        fs.copyFileSync(a, b)
      },
      rmdirSync(p, recursive) {
        fs.rmSync(p, { recursive: !!recursive, force: true })
      },
      readdirSync(p) {
        return fs.readdirSync(p)
      },
      statSync(p) {
        const st = fs.statSync(p)
        return { size: st.size, isDirectory: () => st.isDirectory() }
      }
    }
  }
}

const MP = path.join(__dirname, '..', '..', 'packages', 'worklog')
const db = require(path.join(MP, 'storage/db'))
const session = require(path.join(MP, 'services/session'))
const employeeRepo = require(path.join(MP, 'repositories/employeeRepo'))
const projectRepo = require(path.join(MP, 'repositories/projectRepo'))
const unitRepo = require(path.join(MP, 'repositories/unitRepo'))
const workTypeRepo = require(path.join(MP, 'repositories/workTypeRepo'))
const recordRepo = require(path.join(MP, 'repositories/recordRepo'))
const recordService = require(path.join(MP, 'services/recordService'))
const statsService = require(path.join(MP, 'services/statsService'))
const backupService = require(path.join(MP, 'services/backupService'))
const exportService = require(path.join(MP, 'services/exportService'))
const importService = require(path.join(MP, 'services/importService'))
const decimal = require(path.join(MP, 'utils/decimal'))
const dateUtil = require(path.join(MP, 'utils/date'))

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

function eq(actual, expected, label) {
  ok(actual === expected, label, { actual, expected })
}

function section(name) {
  console.log('\n## ' + name)
}

/* ------------------------------------------------------------------ */
section('十进制计算')

eq(decimal.toScaled('0.1', 2) + decimal.toScaled('0.2', 2), 30, '0.1 + 0.2 精确等于 0.30')
eq(decimal.formatScaled(30, 2), '0.3', '格式化后去掉尾随 0')
eq(decimal.formatScaled(10050, 2), '100.5', '100.5 保持一位小数')
eq(decimal.formatScaled(10000, 2), '100', '整数不带小数点')
eq(decimal.formatScaled(1234, 0), '1234', '0 位小数')
eq(decimal.validateQuantity('1.234', 2, true), '最多保留 2 位小数', '超出小数位被拒绝')
eq(decimal.validateQuantity('-1', 2, true), '数量必须是有效数字', '负数被拒绝')
eq(decimal.validateQuantity('0', 2, true), '数量必须大于 0', '0 被拒绝')
eq(decimal.validateQuantity('', 2, true), '请填写工作数量', '空值被拒绝')
eq(decimal.validateQuantity('2.5', 2, false), '当前账本不允许填写小数', '禁止小数时拒绝小数')
eq(decimal.validateQuantity('2.5', 2, true), '', '合法小数通过')

/* ------------------------------------------------------------------ */
section('首次初始化与账本')

eq(db.bootstrap(), false, '首次启动返回未初始化')
ok(!session.getBook(), '尚未创建账本时没有当前账本')

const book = db.createBook({ name: '测试账本' })
ok(!!book.id, '创建账本成功')
eq(db.listBooks({ includeArchived: false }).length, 1, '账本数量为 1')
eq(session.getBookId(), book.id, '当前账本自动设为新账本')

eq(unitRepo.list(book.id, {}).length, 16, '预设 16 个单位')
eq(workTypeRepo.list(book.id, {}).length, 5, '预设 5 个标签')

/* ------------------------------------------------------------------ */
section('基础资料')

const empA = employeeRepo.create(book.id, { name: '张三', employeeCode: 'E001' })
const empB = employeeRepo.create(book.id, { name: '李四' })

let dupBlocked = false
try {
  employeeRepo.create(book.id, { name: '张三' })
} catch (e) {
  dupBlocked = true
}
ok(dupBlocked, '同账本员工重名被拒绝')

const proj = projectRepo.create(book.id, { name: '产品加工' })
const proj2 = projectRepo.create(book.id, { name: '工地施工' })

const unitJian = unitRepo.findByName(book.id, '件')
const unitDun = unitRepo.findByName(book.id, '吨')
const typeDay = workTypeRepo.findByName(book.id, '白班')
const typeNight = workTypeRepo.findByName(book.id, '夜班')

ok(!!unitJian && !!unitDun && !!typeDay && !!typeNight, '预设单位与标签可按名称匹配')

projectRepo.update(book.id, proj.id, { defaultUnitId: unitJian.id })
eq(projectRepo.getById(book.id, proj.id).defaultUnitId, unitJian.id, '项目默认单位保存成功')

/* ------------------------------------------------------------------ */
section('工作记录与快照')

const today = dateUtil.today()

recordService.create(book.id, {
  workDate: today, workTime: '09:30', employeeId: empA.id, projectId: proj.id,
  unitId: unitJian.id, workTypeId: typeDay.id, quantity: '0.1', remark: '第一批'
})
recordService.create(book.id, {
  workDate: today, workTime: '10:00', employeeId: empA.id, projectId: proj.id,
  unitId: unitJian.id, workTypeId: typeDay.id, quantity: '0.2', remark: ''
})
recordService.create(book.id, {
  workDate: today, employeeId: empB.id, projectId: proj2.id,
  unitId: unitDun.id, workTypeId: null, quantity: '2.5', remark: '临时工作'
})

const all = recordRepo.queryAll(book.id, {})
eq(all.length, 3, '写入 3 条记录')

const overview = recordService.todayOverview(book.id)
eq(overview.recordCount, 3, '今日记录数为 3')
eq(overview.employeeCount, 2, '今日参与员工 2 人')
eq(overview.projectCount, 2, '今日涉及项目 2 个')
eq(overview.units.length, 2, '今日按单位分为 2 组')
const jianGroup = overview.units.filter(function (u) { return u.unitName === '件' })[0]
eq(jianGroup.qtyText, '0.3', '0.1 + 0.2 汇总为 0.3（无浮点误差）')

let qtyBlocked = false
try {
  recordService.create(book.id, {
    workDate: today, employeeId: empA.id, projectId: proj.id,
    unitId: unitJian.id, quantity: 'abc'
  })
} catch (e) {
  qtyBlocked = true
}
ok(qtyBlocked, '非法数量被拒绝')

let negativeBlocked = false
try {
  recordService.create(book.id, {
    workDate: today, employeeId: empA.id, projectId: proj.id,
    unitId: unitJian.id, quantity: '-3'
  })
} catch (e) {
  negativeBlocked = true
}
ok(negativeBlocked, '负数数量被拒绝')

/* 名称快照：改名不影响历史 */
employeeRepo.update(book.id, empA.id, { name: '张三丰' })
const unchanged = recordRepo.queryAll(book.id, { employeeId: empA.id })
eq(unchanged[0].employeeName, '张三', '员工改名后历史记录名称快照保持不变')

/* 编辑记录：同一员工不清空快照，换员工才更新 */
const first = recordRepo.queryAll(book.id, { employeeId: empA.id }).filter(function (r) {
  return r.remark === '第一批'
})[0]
recordService.update(book.id, first.id, {
  workDate: today, workTime: first.workTime, employeeId: empA.id, projectId: proj.id,
  unitId: unitJian.id, workTypeId: typeDay.id, quantity: '0.1', remark: '修改备注'
})
eq(recordRepo.getById(book.id, first.id).employeeName, '张三', '编辑记录不覆盖历史名称快照')
eq(recordRepo.getById(book.id, first.id).version, 2, '记录版本号递增')

/* ------------------------------------------------------------------ */
section('统计规则')

const byEmployee = statsService.compute(book.id, { dimension: 'employee', filters: { dateFrom: today, dateTo: today } })
eq(byEmployee.totalCount, 3, '员工维度统计记录数正确')
eq(byEmployee.groups.length, 2, '按员工分为 2 组')
const zhangGroup = byEmployee.groups.filter(function (g) { return g.name === '张三' })[0]
ok(!!zhangGroup, '历史快照名称用于分组')
eq(zhangGroup.units.length, 1, '张三只有「件」一个单位')
eq(zhangGroup.units[0].qtyText, '0.3', '张三合计 0.3 件')

const byUnit = statsService.compute(book.id, { dimension: 'unit', filters: { dateFrom: today, dateTo: today } })
eq(byUnit.groups.length, 2, '单位维度独立分组，不混加')

const byType = statsService.compute(book.id, { dimension: 'workType', filters: { dateFrom: today, dateTo: today } })
const uncat = byType.groups.filter(function (g) { return g.name === '未分类' })[0]
ok(!!uncat, '未填标签归入「未分类」')
eq(uncat.count, 1, '未分类记录数为 1')

const filtered = statsService.compute(book.id, {
  dimension: 'employee',
  filters: { dateFrom: today, dateTo: today, employeeId: empA.id, workTypeId: typeDay.id }
})
eq(filtered.totalCount, 2, '组合筛选（员工 + 标签）正确')

/* 统计以人员为主：默认就是员工视图；项目 / 标签 / 备注为可选维度 */
eq(statsService.DIMENSIONS[0].key, 'employee', '维度顺序里员工排第一')
eq(statsService.DIMENSIONS[statsService.DIMENSIONS.length - 1].key, 'remark', '备注作为新增维度排在最后')
const dimKeys = statsService.DIMENSIONS.map(function (d) { return d.key })
ok(dimKeys.indexOf('project') >= 0 && dimKeys.indexOf('workType') >= 0 && dimKeys.indexOf('remark') >= 0,
  '项目、标签、备注三种维度齐备', dimKeys)
eq(statsService.DEFAULT_DIMENSION, 'employee', '默认维度是员工')
const byDefault = statsService.compute(book.id, { filters: { dateFrom: today, dateTo: today } })
eq(byDefault.dimension, 'employee', '不传维度时按员工统计')
eq(byDefault.title, '按员工统计', '分组标题写明按员工统计')
eq(byDefault.groups.length, 2, '默认视图按人分组')
eq(statsService.compute(book.id, { dimension: 'overview' }).dimension, 'employee',
  '旧 overview 参数归一到员工视图')
eq(statsService.dimensionOf('不存在'), 'employee', '未知维度回落到员工')

/* 占比：按记录数算，合计 100%，日期维度不展示 */
const pctSum = byDefault.groups.reduce(function (s, g) { return s + g.pct }, 0)
ok(pctSum >= 99 && pctSum <= 101, '各组占比合计约 100%', pctSum)
ok(byDefault.groups[0].pctText === byDefault.groups[0].pct + '%', '占比文案带百分号')
ok(byDefault.groups.every(function (g) { return g.showPct && g.barPct >= 2 }), '每个分组都有可见占比条')
const byDate = statsService.compute(book.id, { dimension: 'date', filters: {} })
ok(byDate.groups.every(function (g) { return !g.showPct }), '日期维度不展示占比')

/* 备注维度：按原文分组，空备注归一组，统计口径与其它维度一致 */
const byRemark = statsService.compute(book.id, { dimension: 'remark', filters: { dateFrom: today, dateTo: today } })
eq(byRemark.title, '按备注统计', '备注维度标题正确')
eq(byRemark.groups.length, 3, '备注维度分为 3 组（修改备注 / 临时工作 / 未填写）')
const remarkEmpty = byRemark.groups.filter(function (g) { return g.name === '未填写备注' })[0]
ok(!!remarkEmpty, '空备注归入「未填写备注」')
eq(remarkEmpty.count, 1, '空备注组记录数正确')
const remarkNamed = byRemark.groups.filter(function (g) { return g.name === '临时工作' })[0]
ok(!!remarkNamed && remarkNamed.showPct && !!remarkNamed.pctText, '备注维度与其它维度一样展示占比')
const remarkPctSum = byRemark.groups.reduce(function (s, g) { return s + g.pct }, 0)
ok(remarkPctSum >= 99 && remarkPctSum <= 101, '备注维度占比合计约 100%', remarkPctSum)
const remarkRows = statsService.groupRecords(book.id,
  { dateFrom: today, dateTo: today }, 'remark', remarkNamed.key)
eq(remarkRows.length, 1, '备注分组明细按原文取回对应记录')
const emptyRows = statsService.groupRecords(book.id,
  { dateFrom: today, dateTo: today }, 'remark', remarkEmpty.key)
eq(emptyRows.length, 1, '未填写备注分组明细取回空备注记录')

/* 整本账只有一个单位时，按工作量从多到少排（多单位时不可比，退回按条数） */
const sortBook = db.createBook({ name: '排序测试账本' })
const sEmpA = employeeRepo.create(sortBook.id, { name: '甲' })
const sEmpB = employeeRepo.create(sortBook.id, { name: '乙' })
const sProj = projectRepo.create(sortBook.id, { name: '项目一' })
const sUnit = unitRepo.list(sortBook.id, {})[0]
recordService.create(sortBook.id, {
  workDate: today, employeeId: sEmpA.id, projectId: sProj.id, unitId: sUnit.id, quantity: '5'
})
recordService.create(sortBook.id, {
  workDate: today, employeeId: sEmpB.id, projectId: sProj.id, unitId: sUnit.id, quantity: '20'
})
const sortedByQty = statsService.compute(sortBook.id, { filters: {} })
eq(sortedByQty.groups[0].name, '乙', '单一单位时按工作量从多到少排')
eq(sortedByQty.groups[0].units[0].qtyText, '20', '排在第一的是工作量最多的那位')
// 临时账本用完即删，避免污染后面的备份 / 恢复用例
session.switchBook(book.id)
db.deleteBook(sortBook.id)
eq(session.getBookId(), book.id, '排序测试后切回原账本')
eq(db.listBooks({ includeArchived: false }).length, 1, '排序测试账本已清理')

/* ------------------------------------------------------------------ */
section('软删除与回收站')

const toDelete = recordRepo.queryAll(book.id, {})[0]
recordService.softDelete(book.id, toDelete.id)
eq(recordRepo.queryAll(book.id, {}).length, 2, '软删除后不再出现在正常列表')
eq(recordRepo.queryAll(book.id, { onlyDeleted: true }).length, 1, '回收站中有 1 条记录')
eq(statsService.compute(book.id, { dimension: 'employee', filters: {} }).totalCount, 2, '统计默认排除软删除记录')

recordService.restore(book.id, toDelete.id)
eq(recordRepo.queryAll(book.id, {}).length, 3, '恢复后重新参与列表')
eq(statsService.compute(book.id, { dimension: 'employee', filters: {} }).totalCount, 3, '恢复后重新参与统计')

recordService.softDelete(book.id, toDelete.id)
recordService.purge(book.id, toDelete.id)
eq(recordRepo.queryAll(book.id, { onlyDeleted: true }).length, 0, '永久删除后回收站清空')
recordService.create(book.id, {
  workDate: today, employeeId: empA.id, projectId: proj.id,
  unitId: unitJian.id, quantity: '0.1', remark: '补录'
})

/* ------------------------------------------------------------------ */
section('停用不影响历史')

employeeRepo.setStatus(book.id, empB.id, 'archived')
eq(employeeRepo.list(book.id, {}).length, 1, '停用员工不出现在可选列表')
eq(employeeRepo.list(book.id, { status: 'all' }).length, 2, '停用员工在全部列表中保留')
eq(recordService.todayOverview(book.id).recordCount, 3, '停用员工的历史记录仍然统计')

let blockedDelete = false
try {
  employeeRepo.remove(book.id, empB.id)
} catch (e) {
  blockedDelete = true
}
ok(blockedDelete, '有历史记录的员工不能物理删除')

/* ------------------------------------------------------------------ */
section('账本隔离')

const book2 = db.createBook({ name: '第二账本' })
eq(db.readColl(book2.id, 'employees').length, 0, '新账本员工为空')
eq(db.readColl(book2.id, 'units').length, 16, '新账本有独立预设单位')
eq(recordRepo.queryAll(book2.id, {}).length, 0, '新账本没有记录')

const emp2 = employeeRepo.create(book2.id, { name: '王五' })
const projB = projectRepo.create(book2.id, { name: '另一个项目' })
const unitB = unitRepo.findByName(book2.id, '箱')
recordService.create(book2.id, {
  workDate: today, employeeId: emp2.id, projectId: projB.id, unitId: unitB.id, quantity: '5'
})
eq(recordRepo.queryAll(book2.id, {}).length, 1, '第二账本写入 1 条记录')
eq(recordRepo.queryAll(book.id, {}).length, 3, '第一账本记录数不受影响')
ok(unitJian.id !== unitB.id, '两个账本的单位 ID 相互独立')

/* ------------------------------------------------------------------ */
section('备份与恢复')

const backup = backupService.buildBackup('all', null)
eq(backup.books.length, 2, '全量备份包含 2 个账本')
ok(backup.workRecords.length === 4, '备份包含全部 4 条记录', backup.workRecords.length)

const check = backupService.validateBackup(backup)
ok(check.ok, '自身生成的备份通过校验', check.errors)

const broken = JSON.parse(JSON.stringify(backup))
broken.workRecords[0].employeeId = 'emp_not_exist'
const brokenCheck = backupService.validateBackup(broken)
ok(!brokenCheck.ok, '关联引用缺失的备份被拒绝')
ok(brokenCheck.errors.some(function (e) { return e.indexOf('关联引用') >= 0 }), '错误信息指出关联问题')

const badQty = JSON.parse(JSON.stringify(backup))
badQty.workRecords[0].quantity = -5
ok(!backupService.validateBackup(badQty).ok, '数量非法的备份被拒绝')

const badVersion = JSON.parse(JSON.stringify(backup))
badVersion.backupVersion = 99
ok(!backupService.validateBackup(badVersion).ok, '版本过新的备份被拒绝')

const asText = JSON.stringify(backup)
const roundTripped = JSON.parse(asText)
const beforeCount = recordRepo.queryAll(book.id, {}).length

const restoreResult = backupService.restoreBackup(roundTripped, { mode: 'newBook', skipDuplicates: true })
eq(restoreResult.books, 2, '恢复出 2 个账本')
eq(restoreResult.records, 4, '恢复 4 条记录')
eq(restoreResult.skipped, 0, '没有跳过记录')

const restoredBookId = db.getCurrentBookId()
const restoredRecords = recordRepo.queryAll(restoredBookId, {})
ok(restoredRecords.length >= 3, '恢复后的账本可正常读取记录', restoredRecords.length)
eq(recordRepo.queryAll(book.id, {}).length, beforeCount, '恢复不会修改原账本数据')

/* 重复恢复应被识别（合并模式只支持单账本备份） */
const singleBackup = backupService.buildBackup('current', book.id)
const restoreAgain = backupService.restoreBackup(JSON.parse(JSON.stringify(singleBackup)), {
  mode: 'merge',
  targetBookId: book.id,
  skipDuplicates: true
})
ok(restoreAgain.duplicates > 0, '合并恢复能识别重复记录', restoreAgain.duplicates)

let mergeMultiBlocked = false
try {
  backupService.restoreBackup(JSON.parse(asText), { mode: 'merge', targetBookId: book.id })
} catch (e) {
  mergeMultiBlocked = true
}
ok(mergeMultiBlocked, '多账本备份拒绝合并恢复')

/* 恢复写盘失败必须回滚：五个集合是五次独立写盘，没有真正的多文件事务 */
const origSaveColl = db.saveColl

function failOnThirdSave() {
  let n = 0
  db.saveColl = function () {
    n += 1
    if (n === 3) throw new Error('模拟写盘失败')
    return origSaveColl.apply(db, arguments)
  }
}

// merge：半套数据不能留在用户现有账本里
const mergeUnitsBefore = db.readColl(book.id, 'units').length
const mergeRecordsBefore = db.readColl(book.id, 'records').length
let mergeErr = null
failOnThirdSave()
try {
  backupService.restoreBackup(JSON.parse(JSON.stringify(singleBackup)), {
    mode: 'merge',
    targetBookId: book.id,
    skipDuplicates: false
  })
} catch (e) {
  mergeErr = e
} finally {
  db.saveColl = origSaveColl
}
ok(!!mergeErr, '写盘失败时恢复应当报错')
ok(!!mergeErr && mergeErr.message.indexOf('已撤销') >= 0, '错误信息说明本次恢复已撤销', mergeErr && mergeErr.message)
eq(db.readColl(book.id, 'units').length, mergeUnitsBefore, '合并恢复失败后单位数回滚到写前')
eq(db.readColl(book.id, 'records').length, mergeRecordsBefore, '合并恢复失败后记录数回滚到写前')

// newBook：不能留下「有单位没记录」的空壳账本
const booksBefore = db.listBooks({ includeArchived: true }).length
let newBookErr = null
failOnThirdSave()
try {
  const single = backupService.buildBackup('current', book.id)
  backupService.restoreBackup(JSON.parse(JSON.stringify(single)), { mode: 'newBook', skipDuplicates: true })
} catch (e) {
  newBookErr = e
} finally {
  db.saveColl = origSaveColl
}
ok(!!newBookErr, '新账本恢复写盘失败时应当报错')
eq(db.listBooks({ includeArchived: true }).length, booksBefore, '新账本恢复失败后没有残留空壳账本')

/* ------------------------------------------------------------------ */
section('Excel 导出与读取')

const recordsForExport = recordRepo.queryAll(book.id, {})
const dp = session.getDecimalPlaces()
const xlsxFile = exportService.exportRecords(book.id, recordsForExport, dp, 'test')
ok(/\.xlsx$/.test(xlsxFile.fileName), '导出文件为 .xlsx', xlsxFile.fileName)
ok(xlsxFile.size > 0, '导出文件非空', xlsxFile.size)

const exportedFile = importService.readTable(new Uint8Array(fs.readFileSync(xlsxFile.filePath)), {
  sheetName: '工作记录'
})
const exportRows = exportedFile.rows
eq(exportRows[0][0], '记录ID', '表头第一列为记录ID')
eq(exportRows[0][7], '标签', '表头第 8 列为标签')
eq(exportRows.length - 1, recordsForExport.length, '读回行数与记录数一致', { got: exportRows.length - 1, want: recordsForExport.length })
ok(/^record_/.test(exportRows[1][0]), '每行都带唯一记录ID', exportRows[1][0])
eq(exportedFile.sheetNames.length, 2, '导出含「填写说明」工作表', exportedFile.sheetNames)

const firstRec = recordsForExport[0]
const firstRow = exportRows.filter(function (r) { return r[0] === firstRec.id })[0]
ok(!!firstRow, '导出内容与记录一一对应')
eq(firstRow[1], firstRec.workDate, '日期列正确')
eq(firstRow[3], firstRec.employeeName, '员工列正确')
eq(parseFloat(firstRow[5]), firstRec.quantity, '数量列正确')

/* ------------------------------------------------------------------ */
section('Excel 导入：按记录ID覆盖')

const targetId = firstRec.id
const before = recordRepo.getById(book.id, targetId)
const totalBefore = recordRepo.countActive(book.id)

const reimportRows = [
  ['记录ID', '工作日期', '工作时间', '员工姓名', '项目名称', '工作数量', '单位', '标签', '备注'],
  [targetId, before.workDate, before.workTime || '', before.employeeName, before.projectName,
    before.quantity, before.unitName, before.workTypeName || '', '被覆盖后的备注'],
  ['', today, '', '钱七', '覆盖测试项目', 8, '件', '', '无ID的新增行'],
  [targetId, today, '', '钱七', '覆盖测试项目', 9, '件', '', '文件内ID重复']
]

const reimportMap = importService.autoMap(reimportRows[0])
eq(reimportMap.record_id, 0, '自动映射记录ID列')
eq(reimportMap.work_type, 7, '自动映射标签列')

const reAnalysis = importService.analyze(book.id, reimportRows, reimportMap)
eq(reAnalysis.total, 3, '解析出 3 行数据')
eq(reAnalysis.overwriteCount, 1, '识别出 1 行覆盖')
eq(reAnalysis.okCount, 1, '识别出 1 行新增')
eq(reAnalysis.errorCount, 1, '文件内重复ID被判为错误')

const reCommit = importService.commit(book.id, reAnalysis)
eq(reCommit.updated, 1, '写入时覆盖 1 条')
eq(reCommit.inserted, 1, '写入时新增 1 条')

const after = recordRepo.getById(book.id, targetId)
eq(after.remark, '被覆盖后的备注', '覆盖后内容已更新')
eq(after.createdAt, before.createdAt, '覆盖保留原创建时间')
eq(after.version, (before.version || 1) + 1, '覆盖后版本号递增')
eq(recordRepo.countActive(book.id), totalBefore + 1, '记录总数只增加新增的那一条')

/* 无ID且内容完全重复时仍按重复处理 */
const dupRows = [
  ['工作日期', '员工姓名', '项目名称', '工作数量', '单位', '工作类型', '备注'],
  [today, '钱七', '覆盖测试项目', 8, '件', '', '无ID的新增行'],
  [today, '', '覆盖测试项目', 8, '件', '', '']
]
const dupMap = importService.autoMap(dupRows[0])
ok(dupMap.record_id === undefined, '没有记录ID列时不做ID匹配')
eq(dupMap.work_type, 5, '旧版「工作类型」表头仍能映射到标签')
const dupAnalysis = importService.analyze(book.id, dupRows, dupMap)
eq(dupAnalysis.duplicateCount, 1, '无ID重复行被识别为重复')
eq(dupAnalysis.errorCount, 1, '缺员工姓名的行报错')

/* ------------------------------------------------------------------ */
section('Excel 导入：新建账本（不动当前账本）')

const nbRows = [
  ['记录ID', '工作日期', '员工姓名', '项目名称', '工作数量', '单位', '备注'],
  ['', today, '新账本员工', '新账本项目', 5, '件', '新账本第一行'],
  ['', today, '新账本员工', '新账本项目', 3, '件', '新账本第二行']
]
const nbMap = importService.autoMap(nbRows[0])
const nbAnalysis = importService.analyze(book.id, nbRows, nbMap, { mode: 'newBook' })
eq(nbAnalysis.mode, 'newBook', '分析结果标记 newBook')
eq(nbAnalysis.overwriteCount, 0, '新建账本模式不产生覆盖')
eq(nbAnalysis.okCount, 2, '两行都按新增处理')
ok(nbAnalysis.rows.every(function (r) { return !r.normalized.employeeId }), '不复用旧账本的基础资料 id')

// 用真实导出的 xlsx 再验一次：表里的记录ID 属于当前账本，新建账本模式下不该算覆盖
const nbFromExport = importService.analyze(book.id, exportRows,
  importService.autoMap(exportRows[0]), { mode: 'newBook' })
eq(nbFromExport.overwriteCount, 0, '导出文件的记录ID 在新建账本模式下不算覆盖')
eq(nbFromExport.okCount, exportRows.length - 1, '导出文件所有行都按新增处理')

let nbRejected = false
try {
  importService.commitToNewBook(reAnalysis, { name: '不该建的书' })
} catch (e) {
  nbRejected = true
}
ok(nbRejected, '合并模式的分析结果不能拿去建新账本')

const recordsBeforeNb = recordRepo.countActive(book.id)
const booksBeforeNb = db.listBooks({ includeArchived: true }).length
const nbOut = importService.commitToNewBook(nbAnalysis, {
  name: '导入测试账本',
  fileName: '测试.xlsx',
  settings: session.getBookSettings()
})
ok(!!nbOut.book && nbOut.book.id !== book.id, '创建了独立的新账本')
eq(nbOut.result.inserted, 2, '新账本写入 2 条记录')
eq(recordRepo.countActive(nbOut.book.id), 2, '新账本记录数正确')
eq(recordRepo.countActive(book.id), recordsBeforeNb, '当前账本记录数一条未变')
eq(db.listBooks({ includeArchived: true }).length, booksBeforeNb + 1, '账本总数 +1')
ok(employeeRepo.listAll(nbOut.book.id).some(function (e) { return e.name === '新账本员工' }),
  '员工在新账本中重建')
ok(projectRepo.listAll(nbOut.book.id).some(function (p) { return p.name === '新账本项目' }),
  '项目在新账本中重建')
eq(importService.uniqueBookName('导入测试账本'), '导入测试账本（2）', '同名账本自动加序号')

// 临时账本用完即删，避免污染后面的备份 / 占用用例
db.deleteBook(nbOut.book.id)
eq(db.listBooks({ includeArchived: true }).length, booksBeforeNb, '新建账本测试账本已清理')

/* ------------------------------------------------------------------ */
section('示例数据与操作日志')

const demoData = require(path.join(MP, 'services/demoData'))
const demoInfo = demoData.describe(session.getBookId())
ok(typeof demoInfo.hasData === 'boolean', '示例数据描述返回 hasData')
ok(typeof demoInfo.text === 'string' && demoInfo.text.indexOf('已有') >= 0,
  '已有数据时二次确认文案会提醒', demoInfo.text)
const beforeDemo = recordRepo.countActive(session.getBookId())
const applied = demoData.apply(session.getBookId())
ok(applied.records > 0 && applied.employees > 0 && applied.projects > 0,
  '示例数据写入记录/员工/项目', applied)
eq(recordRepo.countActive(session.getBookId()), applied.records, '示例记录条数正确')
// 示例记录引用自洽：employee/project/unit 都能查到
const demoRecords = recordRepo.queryAll(session.getBookId(), {})
ok(demoRecords.every(function (r) {
  return employeeRepo.getById(session.getBookId(), r.employeeId) &&
    projectRepo.getById(session.getBookId(), r.projectId) &&
    unitRepo.getById(session.getBookId(), r.unitId)
}), '示例记录的基础资料引用自洽')
const demoAfter = demoData.describe(session.getBookId())
ok(demoAfter.hasData && demoAfter.records === applied.records, '载入后描述反映已有数据')

// 操作日志：按时间保留 14 天（不再限制条数）、倒序、隔离
const LOG = require(path.join(__dirname, '..', '..', 'utils', 'op-log'))
const TEST_KEY = 'worklog_smoke_opLog'
const DAY_MS = 24 * 60 * 60 * 1000
LOG.clear(TEST_KEY)
for (let i = 0; i < 80; i++) LOG.add(TEST_KEY, '动作' + i, '详情' + i)
eq(LOG.list(TEST_KEY).length, 80, '不再按条数截断（80 条全部保留）')
eq(LOG.list(TEST_KEY)[0].action, '动作79', '最新日志排最前')
ok(LOG.KEY_LEDGER !== LOG.KEY_WORKLOG, '两本账本日志 key 隔离')

// 本地过期清理：写入过期数据，读取时应被清掉并写回本地存储
wx.setStorageSync(TEST_KEY, JSON.stringify([
  { at: Date.now() - (LOG.RETAIN_DAYS + 1) * DAY_MS, action: '过期动作', detail: '15 天前' },
  { at: Date.now() - (LOG.RETAIN_DAYS - 1) * DAY_MS, action: '保留动作', detail: '13 天前' },
  { at: 0, action: '坏数据', detail: '' }
]))
const keptLogs = LOG.list(TEST_KEY)
eq(keptLogs.length, 1, '超过 14 天或时间非法的日志不再返回')
eq(keptLogs[0].action, '保留动作', '保留期内的日志保留')
eq(JSON.parse(wx.getStorageSync(TEST_KEY)).length, 1, '过期日志已从本地存储真正删除')
eq(LOG.purgeExpired(TEST_KEY), 0, '再次清理没有可删的条目')

wx.setStorageSync(TEST_KEY, JSON.stringify([
  { at: Date.now() - (LOG.RETAIN_DAYS + 2) * DAY_MS, action: '更早的动作', detail: '' }
]))
eq(LOG.purgeExpired(TEST_KEY), 1, '主动清理返回清掉的条数')
eq(wx.getStorageSync(TEST_KEY), '[]', '清理后本地存储已清空')
LOG.clear(TEST_KEY)

/* ------------------------------------------------------------------ */
section('操作日志：增删改查全部入账')

function lastLog() {
  const l = LOG.list(LOG.KEY_WORKLOG)
  return l.length ? l[0] : { action: '', detail: '' }
}

const logEmp = employeeRepo.create(book.id, { name: '日志员工' })
eq(lastLog().action, '新增员工', '新增员工写入日志')
eq(lastLog().detail, '日志员工', '日志带上员工姓名')
employeeRepo.update(book.id, logEmp.id, { phone: '13800000000' })
eq(lastLog().action, '修改员工', '修改员工写入日志')
employeeRepo.setStatus(book.id, logEmp.id, 'archived')
eq(lastLog().action, '停用员工', '停用员工写入日志')
employeeRepo.setStatus(book.id, logEmp.id, 'active')
eq(lastLog().action, '启用员工', '启用员工写入日志')
employeeRepo.remove(book.id, logEmp.id)
eq(lastLog().action, '删除员工', '删除员工写入日志')

const logProj = projectRepo.create(book.id, { name: '日志项目' })
eq(lastLog().action, '新增项目', '新增项目写入日志')
projectRepo.update(book.id, logProj.id, { description: '改过的描述' })
eq(lastLog().action, '修改项目', '修改项目写入日志')
projectRepo.remove(book.id, logProj.id)
eq(lastLog().action, '删除项目', '删除项目写入日志')

const logUnit = unitRepo.create(book.id, { name: '日志单位' })
eq(lastLog().action, '新增单位', '新增单位写入日志')
unitRepo.update(book.id, logUnit.id, { name: '日志单位2' })
eq(lastLog().action, '修改单位', '修改单位写入日志')
unitRepo.remove(book.id, logUnit.id)
eq(lastLog().action, '删除单位', '删除单位写入日志')

const logType = workTypeRepo.create(book.id, { name: '日志标签' })
eq(lastLog().action, '新增标签', '新增标签写入日志')
workTypeRepo.remove(book.id, logType.id)
eq(lastLog().action, '删除标签', '删除标签写入日志')

// 工作记录：增 / 改 / 删 / 恢复 / 彻底删除
const logEmps = employeeRepo.listAll(book.id).filter(function (e) { return e.status === 'active' })
const logProjs = projectRepo.listAll(book.id).filter(function (p) { return p.status === 'active' })
const logUnits = unitRepo.listAll(book.id).filter(function (u) { return u.status === 'active' })
const logInput = {
  workDate: today,
  workTime: '08:30',
  employeeId: logEmps[0].id,
  projectId: logProjs[0].id,
  unitId: logUnits[0].id,
  quantity: 3,
  remark: '日志测试'
}
const logRec = recordService.create(book.id, logInput)
eq(lastLog().action, '新增记录', '新增记录写入日志')
ok(lastLog().detail.indexOf(logEmps[0].name) >= 0, '日志带上员工姓名', lastLog().detail)
ok(lastLog().detail.indexOf('3') >= 0, '日志带上数量', lastLog().detail)

recordService.update(book.id, logRec.id, Object.assign({}, logInput, { quantity: 7 }))
eq(lastLog().action, '修改记录', '修改记录写入日志')
ok(lastLog().detail.indexOf('数量') >= 0 && lastLog().detail.indexOf('7') >= 0,
  '修改日志带数量变化', lastLog().detail)

recordService.softDelete(book.id, logRec.id)
eq(lastLog().action, '删除记录', '删除记录写入日志')
recordService.restore(book.id, logRec.id)
eq(lastLog().action, '恢复记录', '恢复记录写入日志')
recordService.softDelete(book.id, logRec.id)
recordService.purge(book.id, logRec.id)
eq(lastLog().action, '彻底删除记录', '彻底删除记录写入日志')

// 清空日志只影响日志本身
const beforeClearLog = recordRepo.countActive(book.id)
LOG.clear(LOG.KEY_WORKLOG)
eq(LOG.list(LOG.KEY_WORKLOG).length, 0, '清空日志后列表为空')
eq(recordRepo.countActive(book.id), beforeClearLog, '清空日志不动工作记录')

/* ------------------------------------------------------------------ */
section('Excel 备份与 CSV 备用')

const fsu = require(path.join(MP, 'storage/fsutil'))
const reader = require(path.join(MP, 'services/xlsx/reader'))
const storageReport = require(path.join(MP, 'services/storageReport'))

const excelBackup = backupService.exportBackupExcel('all', null)
ok(/\.xlsx$/.test(excelBackup.fileName), '默认备份是 Excel 工作簿', excelBackup.fileName)
eq(excelBackup.format, 'xlsx', '备份结果标注格式为 xlsx')
ok(excelBackup.size > 0, '备份文件有内容', excelBackup.size)

const backupWorkbook = reader.readWorkbook(fsu.readBinary(excelBackup.filePath))
eq(backupWorkbook.sheetNames.join(','), '账本,员工,项目,单位,标签,工作记录,备份说明',
  'Excel 备份含 7 张表（6 类数据 + 说明）')

const parsedExcel = backupService.readBackupAt(excelBackup.filePath, excelBackup.fileName)
const excelCheck = backupService.validateBackup(parsedExcel)
ok(excelCheck.ok, 'Excel 备份能还原成备份对象并通过校验', excelCheck.errors)
eq(excelCheck.summary.records, excelBackup.counts.records, 'Excel 备份记录数一致')
eq(excelCheck.summary.employees, excelBackup.counts.employees, 'Excel 备份员工数一致')
eq(excelCheck.summary.units, excelBackup.counts.units, 'Excel 备份单位数一致')

// 抽一条记录比对：数量、单位、标签、删除状态都要能原样回来
const srcRecord = excelBackup.counts.records > 0
  ? recordRepo.listAll(book.id).filter(function (r) { return r.bookId === book.id })[0]
  : null
const backRecord = srcRecord ? parsedExcel.workRecords.filter(function (r) {
  return r.id === srcRecord.id
})[0] : null
ok(!!backRecord, 'Excel 备份里能按记录ID找回原记录')
if (backRecord && srcRecord) {
  eq(backRecord.quantity, srcRecord.quantity, 'Excel 备份保留数量原值')
  eq(backRecord.unitName, srcRecord.unitName, 'Excel 备份保留单位')
  eq(backRecord.workDate, srcRecord.workDate, 'Excel 备份保留工作日期')
  eq(!!backRecord.deletedAt, !!srcRecord.deletedAt, 'Excel 备份保留回收站状态')
}

const booksBeforeExcel = db.listBooks({ includeArchived: true }).length
const excelRestore = backupService.restoreBackup(parsedExcel, { mode: 'newBook', skipDuplicates: true })
eq(excelRestore.books, parsedExcel.books.length, 'Excel 备份恢复出同样数量的账本')
ok(excelRestore.skipped === 0, 'Excel 备份恢复没有跳过记录', excelRestore.skipped)
eq(db.listBooks({ includeArchived: true }).length, booksBeforeExcel + parsedExcel.books.length,
  '恢复后账本总数增加')
const excelRestoredBook = excelRestore.details[0].bookId
eq(recordRepo.queryAll(excelRestoredBook, {}).length,
  parsedExcel.workRecords.filter(function (r) {
    return !r.deletedAt && r.bookId === parsedExcel.books[0].id
  }).length, '恢复后的记录条数与备份一致')

// 格式分发：xlsx / json / 其它
const parsedJson = backupService.parseBackupFile({ name: 'b.json', text: JSON.stringify(backup) })
eq(parsedJson.format, 'json', '按扩展名识别 JSON 备份')
let badExt = ''
try {
  backupService.parseBackupFile({ name: 'b.txt2', text: '' })
} catch (e) {
  badExt = e.message
}
ok(badExt.indexOf('只支持') >= 0, '不支持的扩展名给出明确提示', badExt)

// 本地备份列表要同时认 Excel 与 JSON
const backupList = backupService.listBackups()
ok(backupList.some(function (f) { return f.format === 'xlsx' }), '本地备份列表包含 Excel 备份')
ok(backupList.every(function (f) { return f.format === 'xlsx' || f.format === 'json' }), '备份列表标注格式')

// CSV：BOM + 转义
const csvFile = exportService.exportRecordsCsv(book.id, recordRepo.queryAll(book.id, {}), 'test')
const csvText = fsu.readText(csvFile.filePath)
eq(csvText.charCodeAt(0), 0xFEFF, 'CSV 带 BOM，Excel 打开中文不乱码')
ok(csvText.indexOf('记录ID,工作日期,工作时间') > 0, 'CSV 表头与 Excel 一致')
const csvEsc = exportService.toCsv([['a,b', 'say "hi"', 'l1\nl2', '']])
ok(csvEsc.indexOf('"a,b"') > 0, 'CSV 逗号转义')
ok(csvEsc.indexOf('"say ""hi"""') > 0, 'CSV 引号转义')
ok(csvEsc.indexOf('"l1\nl2"') > 0, 'CSV 换行转义')

/* ------------------------------------------------------------------ */
section('本地文件占用')

const usage = storageReport.report()
ok(usage.rootPath.indexOf('worklog') >= 0, '报表给出数据根目录', usage.rootPath)
eq(usage.groups.length, 5, '按 5 类目录统计占用')
const dataRow = usage.groups.filter(function (g) { return g.key === 'data' })[0]
ok(dataRow.files > 0 && dataRow.size > 0, '账本数据有文件与大小', dataRow)
ok(dataRow.pathText.indexOf(usage.rootPath) === 0, '每类都给出完整可读路径', dataRow.pathText)
const sizeSum = usage.groups.reduce(function (s, g) { return s + g.size }, 0)
eq(sizeSum, usage.totalSize, '分类合计等于总占用')
eq(usage.totalFiles, usage.groups.reduce(function (s, g) { return s + g.files }, 0), '文件数合计一致')
ok(usage.totalText !== '0 KB', '总占用有可读文案', usage.totalText)
const backupRow = usage.groups.filter(function (g) { return g.key === 'backups' })[0]
ok(backupRow.files > 0, '备份目录已计入占用', backupRow)
ok(usage.groups.every(function (g) { return g.share >= 0 && g.share <= 100 }), '占比在 0-100 之间')
const usageTotals = storageReport.totals()
eq(usageTotals.files, usage.totalFiles, 'totals 与 report 口径一致')

/* 占用面板：多一行「操作日志」，并且各类文件能就地删 */
const withLog = storageReport.reportWithLog()
eq(withLog.groups.length, 6, '占用面板 = 5 类目录 + 操作日志')
const logRow = withLog.groups.filter(function (g) { return g.key === 'log' })[0]
ok(!!logRow, '占用面板有「操作日志」一行')
ok(logRow.deletable === (logRow.files > 0), '操作日志有内容才给清空入口')
const dataRow2 = withLog.groups.filter(function (g) { return g.key === 'data' })[0]
ok(dataRow2.deletable === false, '账本数据不给删除入口')
eq(withLog.groups.reduce(function (s, g) { return s + g.size }, 0), withLog.totalSize, '含日志后的分类合计仍等于总占用')

const paths = require(path.join(MP, 'storage/paths'))
fsu.writeText(paths.exportFile('smoke-占用用例.xlsx'), 'xxxxxxxxxxxxxxxx')
const withFile = storageReport.reportWithLog()
const exportRow = withFile.groups.filter(function (g) { return g.key === 'exports' })[0]
ok(exportRow.files > 0 && exportRow.deletable === true, '导出文件可删除', exportRow.files)
const dataFilesBefore = withFile.groups.filter(function (g) { return g.key === 'data' })[0].files
eq(storageReport.purge('data').error, 'PROTECTED', 'purge 拒绝删除账本数据')
eq(storageReport.reportWithLog().groups.filter(function (g) { return g.key === 'data' })[0].files,
  dataFilesBefore, 'purge 没碰账本数据')
const purgedExports = storageReport.purge('exports')
ok(purgedExports.removed > 0 && purgedExports.failed === 0, '导出文件被删掉', purgedExports.removed)
eq(storageReport.reportWithLog().groups.filter(function (g) { return g.key === 'exports' })[0].files,
  0, '删完导出占用归零')

/* ------------------------------------------------------------------ */
section('持久化（模拟重启）')

Object.keys(require.cache).forEach(function (k) {
  if (k.indexOf(path.join(MP, 'storage')) >= 0 || k.indexOf(path.join(MP, 'repositories')) >= 0 ||
    k.indexOf(path.join(MP, 'services')) >= 0) {
    delete require.cache[k]
  }
})

const db2 = require(path.join(MP, 'storage/db'))
const session2 = require(path.join(MP, 'services/session'))
const recordRepo2 = require(path.join(MP, 'repositories/recordRepo'))

eq(db2.bootstrap(), true, '重启后识别到已有数据')
session2.loadCurrent()
const restartRecords = recordRepo2.queryAll(session2.getBookId(), {})
ok(restartRecords.length > 0, '重启后记录可读取', restartRecords.length)

const settings = db2.getSettings()
ok(typeof settings.autoBackupEnabled === 'boolean', '设置项读取正常')

/* ------------------------------------------------------------------ */
section('清除本地所有数据')

// 重新加载模块，模拟用户在「已打开的小程序」里点清除
Object.keys(require.cache).forEach(function (k) {
  if (k.indexOf(path.join(MP, 'storage')) >= 0 || k.indexOf(path.join(MP, 'repositories')) >= 0 ||
    k.indexOf(path.join(MP, 'services')) >= 0) {
    delete require.cache[k]
  }
})
const db3 = require(path.join(MP, 'storage/db'))
const report3 = require(path.join(MP, 'services/storageReport'))

const beforeWipe = report3.totals()
ok(beforeWipe.files > 0, '清除前统计到文件', beforeWipe.files)
ok(beforeWipe.size > 0, '清除前统计到占用', beforeWipe.size)

const removed = db3.wipeAll(function () { return report3.totals() })
eq(removed.files, beforeWipe.files, '清除返回删除的文件数')
eq(removed.size, beforeWipe.size, '清除返回释放的字节数')

eq(db3.bootstrap(), false, '清除后回到未初始化状态（下次启动重新建账本）')
const afterWipe = report3.report()
eq(afterWipe.totalFiles, 0, '清除后数据目录没有残留文件')
eq(afterWipe.totalSize, 0, '清除后占用归零')
eq(afterWipe.bookCount, 0, '清除后没有账本')
ok(!fs.existsSync(path.join(ROOT, 'worklog', 'manifest.json')), '清除后清单文件已删除')

/* ------------------------------------------------------------------ */
console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项')
try {
  fs.rmSync(ROOT, { recursive: true, force: true })
} catch (e) {}
process.exit(fail === 0 ? 0 : 1)
