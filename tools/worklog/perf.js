/**
 * 性能抽测：批量写入与统计耗时（Node 环境，数量级参考）
 * 运行：node tests/perf.js [记录数]
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.join(os.tmpdir(), 'glb-perf-' + Date.now())
fs.mkdirSync(ROOT, { recursive: true })

global.wx = {
  env: { USER_DATA_PATH: ROOT },
  getFileSystemManager() {
    return {
      accessSync: (p) => fs.accessSync(p),
      mkdirSync: (p, r) => fs.mkdirSync(p, { recursive: !!r }),
      readFileSync: (p, e) => fs.readFileSync(p, e || 'utf8'),
      writeFileSync: (p, d, e) => fs.writeFileSync(p, d, e || 'utf8'),
      unlinkSync: (p) => fs.unlinkSync(p),
      renameSync: (a, b) => fs.renameSync(a, b),
      copyFileSync: (a, b) => fs.copyFileSync(a, b),
      rmdirSync: (p, r) => fs.rmSync(p, { recursive: !!r, force: true }),
      readdirSync: (p) => fs.readdirSync(p),
      statSync(p) {
        const st = fs.statSync(p)
        return { size: st.size, isDirectory: () => st.isDirectory() }
      }
    }
  }
}

const MP = path.join(__dirname, '..', '..', 'packages', 'worklog')
const db = require(path.join(MP, 'storage/db'))
const recordRepo = require(path.join(MP, 'repositories/recordRepo'))
const employeeRepo = require(path.join(MP, 'repositories/employeeRepo'))
const projectRepo = require(path.join(MP, 'repositories/projectRepo'))
const unitRepo = require(path.join(MP, 'repositories/unitRepo'))
const recordService = require(path.join(MP, 'services/recordService'))
const statsService = require(path.join(MP, 'services/statsService'))
const dateUtil = require(path.join(MP, 'utils/date'))

const TOTAL = parseInt(process.argv[2] || '3000', 10)

db.bootstrap()
const book = db.createBook({ name: '性能测试账本' })
const emps = []
for (let i = 0; i < 20; i++) emps.push(employeeRepo.create(book.id, { name: '员工' + i }))
const projs = []
for (let i = 0; i < 10; i++) projs.push(projectRepo.create(book.id, { name: '项目' + i }))
const unit = unitRepo.findByName(book.id, '件')

const payloads = []
for (let i = 0; i < TOTAL; i++) {
  payloads.push({
    workDate: dateUtil.addDays(dateUtil.today(), -(i % 180)),
    workTime: '0' + (i % 9 + 1) + ':' + (i % 6 === 0 ? '30' : '00'),
    employeeId: emps[i % emps.length].id,
    projectId: projs[i % projs.length].id,
    unitId: unit.id,
    quantity: String(((i % 50) + 1) / 10),
    remark: i % 7 === 0 ? '备注' + i : ''
  })
}

// 分批写入，模拟真实逐条新增
const t0 = Date.now()
let tailMs = 0
const tailStart = Math.max(0, payloads.length - 100)
for (let i = 0; i < payloads.length; i++) {
  const s = Date.now()
  recordService.create(book.id, payloads[i])
  if (i >= tailStart) tailMs += Date.now() - s
}
const writeMs = Date.now() - t0
const tailAvg = tailMs / (payloads.length - tailStart)

const t1 = Date.now()
const page = recordRepo.list(book.id, { page: 1, pageSize: 30 })
const listMs = Date.now() - t1

const t2 = Date.now()
const byEmp = statsService.compute(book.id, { dimension: 'employee', filters: {} })
const statMs = Date.now() - t2

const t3 = Date.now()
const overview = recordService.todayOverview(book.id)
const todayMs = Date.now() - t3

const filePath = path.join(ROOT, 'worklog', 'data', 'books', book.id, 'records.json')
const size = fs.statSync(filePath).size

console.log('记录数：' + TOTAL)
console.log('逐条写入总耗时：' + writeMs + ' ms（平均 ' + (writeMs / TOTAL).toFixed(1) + ' ms/条）')
console.log('满载后单次写入：' + tailAvg.toFixed(1) + ' ms/条（最后 100 条平均）')
console.log('分页查询（30 条）：' + listMs + ' ms，命中 ' + page.total + ' 条')
console.log('员工维度统计：' + statMs + ' ms，分组 ' + byEmp.groups.length + ' 个')
console.log('今日概况：' + todayMs + ' ms，今日 ' + overview.recordCount + ' 条')
console.log('records.json 大小：' + (size / 1024).toFixed(1) + ' KB')

fs.rmSync(ROOT, { recursive: true, force: true })
