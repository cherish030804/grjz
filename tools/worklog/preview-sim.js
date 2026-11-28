/**
 * 预览容器降级路径测试
 * 模拟「只有 wx.setStorageSync / getStorageSync、没有 getFileSystemManager」的运行环境，
 * 验证存储适配层能否让小程序正常启动、并完整支持建账、记录、统计与备份恢复。
 * 运行：node tests/preview-sim.js
 */

const path = require('path')
const MP = path.join(__dirname, '..', '..', 'packages', 'worklog')

// ---- 模拟预览容器：无文件系统 ----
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
  setClipboardData(o) {
    if (o.success) o.success({ data: o.data })
  },
  showModal(o) {
    if (o.complete) o.complete({ confirm: true })
  },
  showToast() {},
  getStorageInfoSync() {
    return { keys: Object.keys(mem), currentSize: 1, limitSize: 10240 }
  }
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

const adapter = require(path.join(MP, 'storage/fsAdapter'))
const db = require(path.join(MP, 'storage/db'))
const session = require(path.join(MP, 'services/session'))
const employeeRepo = require(path.join(MP, 'repositories/employeeRepo'))
const projectRepo = require(path.join(MP, 'repositories/projectRepo'))
const unitRepo = require(path.join(MP, 'repositories/unitRepo'))
const recordService = require(path.join(MP, 'services/recordService'))
const recordRepo = require(path.join(MP, 'repositories/recordRepo'))
const statsService = require(path.join(MP, 'services/statsService'))
const backupService = require(path.join(MP, 'services/backupService'))
const exportService = require(path.join(MP, 'services/exportService'))
const importService = require(path.join(MP, 'services/importService'))
const filePick = require(path.join(MP, 'utils/filePick'))

console.log('## 能力探测')
ok(adapter.isRealFS === false, '未检测到文件系统，已切换到 Storage 虚拟文件')
ok(adapter.mode === 'storage', '存储模式为 storage', adapter.mode)

console.log('\n## 启动与建账（首次使用）')
const booted = db.bootstrap()
ok(booted === false, '首次启动识别为未初始化')
const book = db.createBook({ name: '预览账本' })
ok(!!book.id, '账本创建成功')
session.loadCurrent()
ok(session.getBookId() === book.id, '当前账本已就绪')

const units = unitRepo.list(book.id, { status: 'active' })
ok(units.length >= 16, '预设单位已写入', units.length)

console.log('\n## 基础资料与记录')
const emp = employeeRepo.create(book.id, { name: '张三' })
const proj = projectRepo.create(book.id, { name: '产品加工', defaultUnitId: units[0].id })
ok(!!emp.id && !!proj.id, '员工与项目创建成功')

const r1 = recordService.create(book.id, {
  workDate: '2026-11-21', workTime: '09:00',
  employeeId: emp.id, projectId: proj.id,
  unitId: units[0].id, quantity: '0.1', remark: '第一条'
})
const r2 = recordService.create(book.id, {
  workDate: '2026-11-21', workTime: '18:00',
  employeeId: emp.id, projectId: proj.id,
  unitId: units[0].id, quantity: '0.2', remark: ''
})
ok(!!r1.id && !!r2.id, '记录写入成功（走 Storage 后端）')

const page = recordRepo.list(book.id, { page: 1, pageSize: 10 })
ok(page.total === 2, '记录列表可读回', page.total)

console.log('\n## 统计（单位不混加、十进制精度）')
const res = statsService.compute(book.id, { dimension: 'employee', filters: { dateFrom: '2026-11-21', dateTo: '2026-11-21' } })
const g = res.groups[0]
ok(res.totalCount === 2, '统计记录数正确', res.totalCount)
ok(g && g.units[0].qtyText === '0.3', '0.1 + 0.2 精确等于 0.3', g && g.units[0].qtyText)

console.log('\n## 备份与恢复（同一存储后端）')
const backup = backupService.exportBackup('all')
ok(backup && backup.filePath, '全量备份文件已生成', backup && backup.fileName)
const payload = JSON.parse(adapter.read(backup.filePath))
ok(payload.appName === '工量本' && payload.books.length === 1, '备份内容结构正确')

const restored = backupService.restoreBackup(payload, { mode: 'newBook' })
const newBookId = restored.details[0].bookId
ok(newBookId !== book.id, '恢复到新账本，不覆盖原数据')
ok(recordRepo.list(newBookId, { page: 1, pageSize: 10 }).total === 2, '恢复后记录数一致')

console.log('\n## 导出与文件选择的能力降级')
const xlsx = exportService.exportRecords(book.id, recordRepo.list(book.id, { page: 1, pageSize: 100 }).items, 2)
ok(xlsx.filePath.indexOf('/exports/') > 0, 'Excel 导出写入虚拟文件系统')
ok(/\.xlsx$/.test(xlsx.fileName), '导出扩展名为 .xlsx', xlsx.fileName)

const backTable = importService.readTable(adapter.readBinary(xlsx.filePath), {})
ok(backTable.rows[0][0] === '记录ID', 'Excel 内容可读回（Base64 二进制往返）', backTable.rows[0])
ok(backTable.rows.length === 3, '读回行数与记录数一致', backTable.rows.length)

filePick.chooseAndRead(['json'], function (err) {
  ok(!!err && /预览环境|不支持/.test(err.message), '文件选择给出明确提示而非崩溃', err && err.message)

  filePick.chooseAndReadBinary(['xlsx'], function (err2) {
    ok(!!err2 && /预览环境|不支持/.test(err2.message), 'Excel 导入同样给出明确提示', err2 && err2.message)

    console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项')
    process.exit(fail === 0 ? 0 : 1)
  })
})
