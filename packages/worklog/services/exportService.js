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
      typeof r.quantity === 'number' && isFinite(r.quantity) ? r.quantity : '',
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
  overview: '标签',
  employee: '员工',
  project: '项目',
  date: '日期',
  unit: '单位',
  workType: '标签'
}

function exportStatistics(result, filters, filterText) {
  const dim = DIM_LABEL[result.dimension] || '分类'
  const rows = [['统计维度', '分类', '记录数', '单位', '数量', '日期范围']]
  const groups = result.groups || []

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]
    const units = g.units && g.units.length ? g.units : [{ unitName: '', qtyText: '' }]
    for (let j = 0; j < units.length; j++) {
      rows.push([dim, g.name, g.count, units[j].unitName, units[j].qtyText, g.rangeText])
    }
  }

  // 合计行：按单位分别列出，绝不跨单位相加
  const totalUnits = result.totalUnits || []
  const totalRange = result.dataFrom
    ? (result.dataFrom === result.dataTo ? result.dataFrom : result.dataFrom + ' 至 ' + result.dataTo)
    : ''
  if (totalUnits.length) {
    for (let k = 0; k < totalUnits.length; k++) {
      rows.push(['合计', '全部', result.totalCount, totalUnits[k].unitName, totalUnits[k].qtyText, totalRange])
    }
  }

  const condText = filterText || ((filters && (filters.dateFrom || filters.dateTo))
    ? (filters.dateFrom || '不限') + ' 至 ' + (filters.dateTo || '不限')
    : '全部数据')

  const info = [
    ['项目', '内容'],
    ['统计维度', dim],
    ['筛选条件', condText],
    ['记录条数', String(result.totalCount)],
    ['覆盖天数', String(result.activeDays || 0)],
    ['员工数', String(result.distinctEmployees || 0)],
    ['项目数', String(result.distinctProjects || 0)],
    ['单位数', String(result.distinctUnits || 0)],
    ['导出时间', dateUtil.nowStamp()],
    ['说明', '不同单位的数量不会相加，因此合计行按单位分行列出。']
  ]

  const bytes = buildXlsx([
    { name: '统计明细', rows: rows, headerRows: 1, colWidths: [12, 26, 10, 10, 14, 22] },
    { name: '筛选说明', rows: info, headerRows: 1, colWidths: [14, 70] }
  ])
  return writeExportFile('statistics-' + dateUtil.fileStamp() + '.xlsx', bytes)
}

module.exports = {
  RECORD_SHEET,
  RECORD_HEADER,
  recordRows,
  exportRecords,
  exportEmployees,
  exportProjects,
  exportStatistics
}
