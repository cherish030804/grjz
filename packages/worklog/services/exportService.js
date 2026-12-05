/**
 * 导出服务：全部导出为 .xlsx（Excel 工作簿）
 *
 * 设计原则：
 *   - 第一张表就是数据表，第 1 行是表头，直接可编辑、可直接再导入；
 *   - 每条工作记录都带唯一「记录ID」，导入时按 ID 精确覆盖；
 *   - 另附「填写说明」表，用大白话写清楚每列含义与导入规则。
 */

const paths = require('../storage/paths')
const fsu = require('../storage/fsutil')
const employeeRepo = require('../repositories/employeeRepo')
const projectRepo = require('../repositories/projectRepo')
const unitRepo = require('../repositories/unitRepo')
const dateUtil = require('../utils/date')
const { buildXlsx } = require('./xlsx/writer')

const RECORD_SHEET = '工作记录'

/* ------------------------------------------------------------------ */
/* 写入                                                                */
/* ------------------------------------------------------------------ */

function writeExportFile(name, bytes) {
  const filePath = paths.exportFile(name)
  fsu.writeBinary(filePath, bytes)
  return { fileName: name, filePath: filePath, size: fsu.fileSize(filePath) }
}

/* ------------------------------------------------------------------ */
/* 工作记录                                                            */
/* ------------------------------------------------------------------ */

const RECORD_HEADER = [
  '记录ID', '工作日期', '工作时间', '员工姓名',
  '项目名称', '工作数量', '单位', '标签', '备注'
]

const RECORD_WIDTHS = [30, 12, 10, 12, 20, 10, 8, 12, 26]

const RECORD_HELP = [
  ['项目', '说明'],
  ['表格用途', '第一张表「工作记录」是数据区，可在 Excel 里直接编辑、增加或删除行，保存后再导入回小程序。'],
  ['导入规则', '再次导入时，按「记录ID」判断：ID 与账本中已有记录一致 → 覆盖原记录；ID 为空或从未出现过 → 作为新记录写入。'],
  ['记录ID', '每条记录的唯一编号，由小程序生成。不要手工修改已有记录的 ID，否则会被当成一条新记录。'],
  ['工作日期 *', '必填，建议写成 2026-11-21 这样的格式。'],
  ['工作时间', '选填，24 小时制，如 08:30。也可以留空。'],
  ['员工姓名 *', '必填。账本里没有这个人时会自动新建。'],
  ['项目名称 *', '必填。账本里没有这个项目时会自动新建。'],
  ['工作数量 *', '必填，只填数字，不要带单位，如 12.5。'],
  ['单位 *', '必填，如 m³、m²、件。账本里没有这个单位时会自动新建。'],
  ['标签', '选填，如 白班、加班。账本里没有这个标签时会自动新建。'],
  ['备注', '选填，最多 200 字。'],
  ['注意事项', '不同单位的数量不会相加，导出与统计都按单位分别汇总。']
]

/**
 * 数量单元格：统一成数字。
 * 账本里正常是数字，但历史导入 / 示例数据可能存成字符串 '12'，
 * 直接按数字写会把它们当成空值导出成空白列。
 */
function qtyCell(v) {
  if (typeof v === 'number') return isFinite(v) ? v : ''
  if (v === null || v === undefined || v === '') return ''
  const n = Number(String(v).trim())
  return isFinite(n) ? n : ''
}

function recordRows(records) {
  const rows = [RECORD_HEADER]
  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    rows.push([
      r.id,
      r.workDate || '',
      r.workTime || '',
      r.employeeName || '',
      r.projectName || '',
      qtyCell(r.quantity),
      r.unitName || '',
      r.workTypeName || '',
      r.remark || ''
    ])
  }
  return rows
}

function exportRecords(bookId, records, dp, tag) {
  const bytes = buildXlsx([
    {
      name: RECORD_SHEET,
      rows: recordRows(records),
      headerRows: 1,
      colWidths: RECORD_WIDTHS
    },
    {
      name: '填写说明',
      rows: RECORD_HELP,
      headerRows: 1,
      colWidths: [16, 88]
    }
  ])
  const name = 'work-records-' + (tag || dateUtil.fileStamp()) + '.xlsx'
  return writeExportFile(name, bytes)
}

/* ------------------------------------------------------------------ */
/* 员工 / 项目                                                         */
/* ------------------------------------------------------------------ */

function exportEmployees(bookId, tag) {
  const list = employeeRepo.list(bookId, { status: 'all' })
  const rows = [['员工ID', '员工姓名', '员工编号', '联系电话', '备注', '状态']]
  for (let i = 0; i < list.length; i++) {
    const e = list[i]
    rows.push([
      e.id,
      e.name,
      e.employeeCode || '',
      e.phone || '',
      e.remark || '',
      e.status === 'active' ? '正常' : '停用'
    ])
  }
  const bytes = buildXlsx([
    { name: '员工', rows: rows, headerRows: 1, colWidths: [30, 14, 14, 16, 26, 8] }
  ])
  return writeExportFile('employees-' + (tag || dateUtil.fileStamp()) + '.xlsx', bytes)
}

function exportProjects(bookId, tag) {
  const list = projectRepo.list(bookId, { status: 'all' })
  const units = unitRepo.listAll(bookId)
  const unitName = {}
  for (let i = 0; i < units.length; i++) unitName[units[i].id] = units[i].name

  const rows = [['项目ID', '项目名称', '默认单位', '项目描述', '备注', '状态']]
  for (let i = 0; i < list.length; i++) {
    const p = list[i]
    rows.push([
      p.id,
      p.name,
      unitName[p.defaultUnitId] || '',
      p.description || '',
      p.remark || '',
      p.status === 'active' ? '正常' : '停用'
    ])
  }
  const bytes = buildXlsx([
    { name: '项目', rows: rows, headerRows: 1, colWidths: [30, 22, 10, 30, 22, 8] }
  ])
  return writeExportFile('projects-' + (tag || dateUtil.fileStamp()) + '.xlsx', bytes)
}

/* ------------------------------------------------------------------ */
/* 统计                                                                */
/* ------------------------------------------------------------------ */

const DIM_LABEL = {
  employee: '员工',
  project: '项目',
  date: '日期',
  unit: '单位',
  workType: '标签'
}

/* 明细表：把筛选命中的记录按记录页同样的顺序摊平，方便对着汇总数字核对每一笔 */
const DETAIL_SHEET = '记录明细'
const DETAIL_HEADER = [
  '序号', '工作日期', '工作时间', '员工姓名', '项目名称',
  '工作数量', '单位', '标签', '备注', '记录ID'
]
const DETAIL_WIDTHS = [8, 12, 10, 12, 20, 10, 8, 12, 26, 30]

function detailRows(records) {
  const rows = [DETAIL_HEADER]
  const list = records || []
  for (let i = 0; i < list.length; i++) {
    const r = list[i]
    rows.push([
      i + 1,
      r.workDate || '',
      r.workTime || '',
      r.employeeName || '',
      r.projectName || '',
      qtyCell(r.quantity),
      r.unitName || '',
      r.workTypeName || '',
      r.remark || '',
      r.id || ''
    ])
  }
  return rows
}

/**
 * 统计导出：一张工作簿里同时给出「汇总」与「明细」
 * @param {object} result statsService.compute 的结果
 * @param {object} filters 当前筛选条件
 * @param {string} filterText 筛选说明文案
 * @param {Array} records 筛选命中的原始记录（顺序与记录页一致）
 */
function exportStatistics(result, filters, filterText, records) {
  const dim = DIM_LABEL[result.dimension] || '分类'
  const rows = [['统计维度', '分类', '记录数', '占比', '单位', '数量', '日期范围']]
  const groups = result.groups || []

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]
    const units = g.units && g.units.length ? g.units : [{ unitName: '', qtyText: '' }]
    for (let j = 0; j < units.length; j++) {
      rows.push([
        dim, g.name, g.count, g.showPct ? g.pctText : '',
        units[j].unitName, units[j].qtyText, g.rangeText
      ])
    }
  }

  // 合计行：按单位分别列出，绝不跨单位相加
  const totalUnits = result.totalUnits || []
  const totalRange = result.dataFrom
    ? (result.dataFrom === result.dataTo ? result.dataFrom : result.dataFrom + ' 至 ' + result.dataTo)
    : ''
  if (totalUnits.length) {
    for (let k = 0; k < totalUnits.length; k++) {
      rows.push(['合计', '全部', result.totalCount, '100%', totalUnits[k].unitName, totalUnits[k].qtyText, totalRange])
    }
  }

  const condText = filterText || ((filters && (filters.dateFrom || filters.dateTo))
    ? (filters.dateFrom || '不限') + ' 至 ' + (filters.dateTo || '不限')
    : '全部数据')

  const detail = records || []
  const info = [
    ['项目', '内容'],
    ['统计维度', dim],
    ['筛选条件', condText],
    ['记录条数', String(result.totalCount)],
    ['明细条数', String(detail.length)],
    ['覆盖天数', String(result.activeDays || 0)],
    ['员工数', String(result.distinctEmployees || 0)],
    ['项目数', String(result.distinctProjects || 0)],
    ['单位数', String(result.distinctUnits || 0)],
    ['导出时间', dateUtil.nowStamp()],
    ['表格说明', '「统计结果」是按当前维度的汇总；「记录明细」是这些数字对应的原始记录，顺序与记录页一致。'],
    ['注意事项', '不同单位的数量不会相加，因此合计行按单位分行列出。']
  ]

  const bytes = buildXlsx([
    { name: '统计结果', rows: rows, headerRows: 1, colWidths: [12, 26, 10, 10, 10, 14, 22] },
    { name: DETAIL_SHEET, rows: detailRows(detail), headerRows: 1, colWidths: DETAIL_WIDTHS },
    { name: '筛选说明', rows: info, headerRows: 1, colWidths: [14, 70] }
  ])
  return writeExportFile('statistics-' + dateUtil.fileStamp() + '.xlsx', bytes)
}

/* ------------------------------------------------------------------ */
/* CSV（备用格式）                                                     */
/* ------------------------------------------------------------------ */

function csvCell(v) {
  let s = String(v === undefined || v === null ? '' : v)
  // 防 CSV 公式注入：以 = + - @ 或制表符/回车开头的单元格，Excel 打开后会当公式执行。
  // 员工姓名、备注可能来自导入的表格，因此不能假设内容可信。
  // 纯数字（含负数）不转义，否则 -12.5 这类金额会变成文本，破坏求和与排序。
  if (s && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"'
  return s
}

/** 二维数组 -> CSV 文本（带 BOM，Excel 打开中文不乱码） */
function toCsv(rows) {
  const lines = []
  for (let i = 0; i < rows.length; i++) {
    const cells = []
    for (let j = 0; j < rows[i].length; j++) cells.push(csvCell(rows[i][j]))
    lines.push(cells.join(','))
  }
  return '\ufeff' + lines.join('\r\n')
}

/**
 * 工作记录 CSV：给「Excel 打不开 / 只想导一份纯文本」的场景兜底。
 * 只导出记录本身，不含关联表，因此不能替代备份。
 */
function exportRecordsCsv(bookId, records, tag) {
  const text = toCsv(recordRows(records))
  const name = 'work-records-' + (tag || dateUtil.fileStamp()) + '.csv'
  const filePath = paths.exportFile(name)
  fsu.writeText(filePath, text)
  return { fileName: name, filePath: filePath, size: fsu.fileSize(filePath) }
}

module.exports = {
  RECORD_SHEET,
  RECORD_HEADER,
  DETAIL_SHEET,
  DETAIL_HEADER,
  recordRows,
  detailRows,
  toCsv,
  exportRecords,
  exportRecordsCsv,
  exportEmployees,
  exportProjects,
  exportStatistics
}
