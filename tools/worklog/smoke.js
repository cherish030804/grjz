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
  getFileSystemManager() {
    return {
      accessSync(p) {
        fs.accessSync(p)
      },
      mkdirSync(p, recursive) {
        fs.mkdirSync(p, { recursive: !!recursive })
      },
      readFileSync(p, enc) {
        return fs.readFileSync(p, enc || 'utf8')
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
console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项')
try {
  fs.rmSync(ROOT, { recursive: true, force: true })
} catch (e) {}
process.exit(fail === 0 ? 0 : 1)
