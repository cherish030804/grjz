/**
 * Excel 备份：把整个账本数据写成一册工作簿，也能从工作簿还原。
 *
 * 为什么以 Excel 为主：
 *   - 用户手里能直接打开、核对、打印，不用装别的工具；
 *   - 出问题时肉眼就能看出哪张表缺了行；
 *   - JSON 仍然是「完整备份」的备用格式，字段一个不丢，适合换机搬运。
 *
 * 约定：一张表对应一类数据，第 1 行是表头，列名即字段名（见 SPECS）。
 * 恢复时按表头名找列，因此列的先后顺序可以变，但表头文字不能改。
 */

const schema = require('../storage/schema')
const dateUtil = require('../utils/date')
const { buildXlsx } = require('./xlsx/writer')
const reader = require('./xlsx/reader')

const SHEET = {
  books: '账本',
  employees: '员工',
  projects: '项目',
  units: '单位',
  workTypes: '标签',
  records: '工作记录',
  info: '备份说明'
}

// t: s=文本 n=数字 b=是/否 t=时间
const SPECS = {
  books: {
    sheet: SHEET.books,
    widths: [30, 20, 28, 12, 8, 8, 30, 30, 10, 10, 12, 20, 20],
    cols: [
      { h: '账本ID', k: 'id', t: 's' },
      { h: '账本名称', k: 'name', t: 's' },
      { h: '描述', k: 'description', t: 's' },
      { h: '颜色', k: 'color', t: 's' },
      { h: '图标', k: 'icon', t: 's' },
      { h: '状态', k: 'status', t: 's' },
      { h: '默认单位ID', k: 'settings.defaultUnitId', t: 's' },
      { h: '默认标签ID', k: 'settings.defaultWorkTypeId', t: 's' },
      { h: '允许小数', k: 'settings.allowDecimalQuantity', t: 'b' },
      { h: '小数位数', k: 'settings.decimalPlaces', t: 'n' },
      { h: '默认日期', k: 'settings.defaultWorkDate', t: 's' },
      { h: '创建时间', k: 'createdAt', t: 't' },
      { h: '更新时间', k: 'updatedAt', t: 't' }
    ]
  },
  employees: {
    sheet: SHEET.employees,
    widths: [30, 30, 14, 14, 16, 26, 8, 20],
    cols: [
      { h: '员工ID', k: 'id', t: 's' },
      { h: '账本ID', k: 'bookId', t: 's' },
      { h: '姓名', k: 'name', t: 's' },
      { h: '编号', k: 'employeeCode', t: 's' },
      { h: '电话', k: 'phone', t: 's' },
      { h: '备注', k: 'remark', t: 's' },
      { h: '状态', k: 'status', t: 's' },
      { h: '归档时间', k: 'archivedAt', t: 't' }
    ]
  },
  projects: {
    sheet: SHEET.projects,
    widths: [30, 30, 20, 30, 30, 26, 8, 20],
    cols: [
      { h: '项目ID', k: 'id', t: 's' },
      { h: '账本ID', k: 'bookId', t: 's' },
      { h: '项目名称', k: 'name', t: 's' },
      { h: '项目描述', k: 'description', t: 's' },
      { h: '默认单位ID', k: 'defaultUnitId', t: 's' },
      { h: '备注', k: 'remark', t: 's' },
      { h: '状态', k: 'status', t: 's' },
      { h: '归档时间', k: 'archivedAt', t: 't' }
    ]
  },
  units: {
    sheet: SHEET.units,
    widths: [30, 30, 14, 12, 10, 8, 8],
    cols: [
      { h: '单位ID', k: 'id', t: 's' },
      { h: '账本ID', k: 'bookId', t: 's' },
      { h: '单位名称', k: 'name', t: 's' },
      { h: '符号', k: 'symbol', t: 's' },
      { h: '类型', k: 'type', t: 's' },
      { h: '状态', k: 'status', t: 's' },
      { h: '排序', k: 'sortOrder', t: 'n' }
    ]
  },
  workTypes: {
    sheet: SHEET.workTypes,
    widths: [30, 30, 14, 10, 8, 8],
    cols: [
      { h: '标签ID', k: 'id', t: 's' },
      { h: '账本ID', k: 'bookId', t: 's' },
      { h: '标签名称', k: 'name', t: 's' },
      { h: '类型', k: 'type', t: 's' },
      { h: '状态', k: 'status', t: 's' },
      { h: '排序', k: 'sortOrder', t: 'n' }
    ]
  },
  records: {
    sheet: SHEET.records,
    widths: [30, 30, 12, 10, 30, 14, 30, 20, 30, 12, 10, 30, 12, 26, 20, 20, 20, 8],
    cols: [
      { h: '记录ID', k: 'id', t: 's' },
      { h: '账本ID', k: 'bookId', t: 's' },
      { h: '工作日期', k: 'workDate', t: 's' },
      { h: '工作时间', k: 'workTime', t: 's' },
      { h: '员工ID', k: 'employeeId', t: 's' },
      { h: '员工姓名', k: 'employeeName', t: 's' },
      { h: '项目ID', k: 'projectId', t: 's' },
      { h: '项目名称', k: 'projectName', t: 's' },
      { h: '标签ID', k: 'workTypeId', t: 's' },
      { h: '标签名称', k: 'workTypeName', t: 's' },
      { h: '工作数量', k: 'quantity', t: 'n' },
      { h: '单位ID', k: 'unitId', t: 's' },
      { h: '单位名称', k: 'unitName', t: 's' },
      { h: '备注', k: 'remark', t: 's' },
      { h: '删除时间', k: 'deletedAt', t: 't' },
      { h: '创建时间', k: 'createdAt', t: 't' },
      { h: '更新时间', k: 'updatedAt', t: 't' },
      { h: '版本', k: 'version', t: 'n' }
    ]
  }
}

/* ------------------------------------------------------------------ */
/* 取值 / 赋值（支持 settings.xxx 这种点号路径）                        */
/* ------------------------------------------------------------------ */

function getPath(obj, path) {
  const parts = String(path).split('.')
  let cur = obj
  for (let i = 0; i < parts.length; i++) {
    if (cur === null || cur === undefined) return undefined
    cur = cur[parts[i]]
  }
  return cur
}

function setPath(obj, path, value) {
  const parts = String(path).split('.')
  let cur = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {}
    cur = cur[k]
  }
  cur[parts[parts.length - 1]] = value
}

/* ------------------------------------------------------------------ */
/* 单元格格式                                                          */
/* ------------------------------------------------------------------ */

const TRUE_TEXT = ['是', 'true', '1', 'y', 'yes', '✓']

function toCell(value, type) {
  if (type === 'n') {
    if (value === null || value === undefined || value === '') return ''
    const n = Number(value)
    return isFinite(n) ? n : ''
  }
  if (type === 'b') {
    if (value === null || value === undefined || value === '') return ''
    return value ? '是' : '否'
  }
  if (type === 't') {
    if (!value) return ''
    return dateUtil.formatTimestamp(value)
  }
  if (value === null || value === undefined) return ''
  return String(value)
}

function fromCell(raw, type) {
  const text = String(raw === undefined || raw === null ? '' : raw).trim()
  if (type === 'n') {
    if (!text) return null
    const n = Number(text)
    return isFinite(n) ? n : null
  }
  if (type === 'b') {
    if (!text) return true
    return TRUE_TEXT.indexOf(text.toLowerCase()) >= 0
  }
  if (type === 't') {
    if (!text) return null
    return dateUtil.parseTimestamp(text)
  }
  return text
}

/* ------------------------------------------------------------------ */
/* 生成工作簿                                                          */
/* ------------------------------------------------------------------ */

function sheetOf(key, list) {
  const spec = SPECS[key]
  const rows = [spec.cols.map(function (c) { return c.h })]
  const items = list || []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const row = []
    for (let j = 0; j < spec.cols.length; j++) {
      row.push(toCell(getPath(item, spec.cols[j].k), spec.cols[j].t))
    }
    rows.push(row)
  }
  return { name: spec.sheet, rows: rows, headerRows: 1, colWidths: spec.widths }
}

function infoSheet(backup) {
  const counts = {
    books: (backup.books || []).length,
    employees: (backup.employees || []).length,
    projects: (backup.projects || []).length,
    units: (backup.units || []).length,
    workTypes: (backup.workTypes || []).length,
    records: (backup.workRecords || []).length
  }
  const rows = [
    ['项目', '内容'],
    ['应用名称', schema.APP_NAME],
    ['备份格式', 'Excel 工作簿（.xlsx）'],
    ['备份范围', backup.scope === 'all' ? '全部账本' : '仅当前账本'],
    ['导出时间', backup.exportedAtText || dateUtil.formatTimestamp(Date.now())],
    ['账本数', String(counts.books)],
    ['员工数', String(counts.employees)],
    ['项目数', String(counts.projects)],
    ['单位数', String(counts.units)],
    ['标签数', String(counts.workTypes)],
    ['工作记录数', String(counts.records)],
    ['备份版本', String(schema.BACKUP_VERSION)],
    ['数据版本', String(schema.SCHEMA_VERSION)],
    ['恢复方式', '小程序「管理 → 数据管理 → 从 Excel 备份恢复」，选这个文件即可恢复为新账本。'],
    ['注意', '「账本ID / 员工ID / 项目ID / 单位ID / 标签ID / 记录ID」是各表之间的关联依据，可以隐藏但不要清空或改写。'],
    ['注意2', '工作日期写成 2026-11-28；工作数量只填数字，不带单位；单位名称与单位表里的名称保持一致。'],
    ['注意3', '不同单位的数量不会相加，恢复后统计仍按单位分别汇总。']
  ]
  return { name: SHEET.info, rows: rows, headerRows: 1, colWidths: [16, 88] }
}

/** 备份对象 -> .xlsx 字节 */
function toBytes(backup) {
  return buildXlsx([
    sheetOf('books', backup.books),
    sheetOf('employees', backup.employees),
    sheetOf('projects', backup.projects),
    sheetOf('units', backup.units),
    sheetOf('workTypes', backup.workTypes),
    sheetOf('records', backup.workRecords),
    infoSheet(backup)
  ])
}

/* ------------------------------------------------------------------ */
/* 解析工作簿 -> 备份对象                                              */
/* ------------------------------------------------------------------ */

function headerIndex(row) {
  const map = {}
  for (let i = 0; i < row.length; i++) {
    const h = String(row[i] === undefined || row[i] === null ? '' : row[i]).trim()
    if (h) map[h] = i
  }
  return map
}

function isBlankRow(row) {
  for (let i = 0; i < row.length; i++) {
    if (String(row[i] === undefined || row[i] === null ? '' : row[i]).trim() !== '') return false
  }
  return true
}

function parseSheet(key, rows) {
  const spec = SPECS[key]
  const list = []
  if (!rows || rows.length < 2) return list
  const idx = headerIndex(rows[0])
  // 至少要认出「id 那一列」，否则说明表头被改过
  const idCol = spec.cols[0]
  if (idx[idCol.h] === undefined) {
    throw new Error('「' + spec.sheet + '」表缺少表头：' + idCol.h)
  }
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]
    if (!row || isBlankRow(row)) continue
    const item = {}
    for (let j = 0; j < spec.cols.length; j++) {
      const col = spec.cols[j]
      const at = idx[col.h]
      if (at === undefined) continue
      const value = fromCell(row[at], col.t)
      // 数字 / 时间留空即「没有这个值」，交给下游默认值兜底；文本留空就是空字符串
      if ((value === null || value === '') && (col.t === 'n' || col.t === 't')) continue
      setPath(item, col.k, value)
    }
    list.push(item)
  }
  return list
}

/**
 * .xlsx 字节 -> 备份对象（结构与 JSON 备份一致，可直接交给 backupService 校验与恢复）
 */
function fromWorkbook(buffer) {
  const wb = reader.readWorkbook(buffer)
  const byName = {}
  for (let i = 0; i < wb.sheets.length; i++) {
    byName[wb.sheets[i].name] = wb.sheets[i].rows
  }

  const booksRows = byName[SHEET.books]
  if (!booksRows || booksRows.length < 2) {
    throw new Error('备份文件里没有「' + SHEET.books + '」数据，无法恢复')
  }

  const backup = {
    appName: schema.APP_NAME,
    backupVersion: schema.BACKUP_VERSION,
    schemaVersion: schema.SCHEMA_VERSION,
    appVersion: schema.APP_VERSION,
    exportedAt: Date.now(),
    exportedAtText: dateUtil.formatTimestamp(Date.now()),
    scope: 'current',
    books: parseSheet('books', booksRows),
    employees: parseSheet('employees', byName[SHEET.employees]),
    projects: parseSheet('projects', byName[SHEET.projects]),
    units: parseSheet('units', byName[SHEET.units]),
    workTypes: parseSheet('workTypes', byName[SHEET.workTypes]),
    workRecords: parseSheet('records', byName[SHEET.records]),
    settings: {}
  }
  backup.scope = backup.books.length > 1 ? 'all' : 'current'

  // 账本设置被写在「账本」表的 settings.* 列里，这里补齐默认值，避免下游拿到 undefined
  for (let i = 0; i < backup.books.length; i++) {
    const s = backup.books[i].settings || {}
    backup.books[i].settings = Object.assign({}, schema.DEFAULT_BOOK_SETTINGS, s)
  }

  return backup
}

module.exports = {
  SHEET,
  SPECS,
  toBytes,
  fromWorkbook,
  parseSheet
}
