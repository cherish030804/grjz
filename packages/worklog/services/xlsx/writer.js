/**
 * 最小可用的 .xlsx 生成器
 *
 * 只实现本工具需要的子集：多工作表、文本/数字单元格、加粗表头、列宽、冻结首行。
 * 文本一律写成 inlineStr，不依赖 sharedStrings，生成逻辑更简单且 Excel / WPS 均可正常打开。
 */

const { zip } = require('../../utils/zip')
const { utf8Encode } = require('../../utils/bytes')

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

/* 文本单元格样式索引 */
const STYLE_DEFAULT = 0
const STYLE_HEADER = 1

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // XML 1.0 不允许的控制字符，直接剔除，避免文件损坏
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
}

function colName(index) {
  let n = index + 1
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

function numText(n) {
  if (!isFinite(n)) return '0'
  const s = String(n)
  if (s.indexOf('e') >= 0 || s.indexOf('E') >= 0) return n.toFixed(10).replace(/0+$/, '').replace(/\.$/, '')
  return s
}

function cellXml(ref, value, style) {
  const sAttr = style ? ' s="' + style + '"' : ''
  if (value === null || value === undefined || value === '') {
    return style ? '<c r="' + ref + '"' + sAttr + '/>' : ''
  }
  if (typeof value === 'number' && isFinite(value)) {
    return '<c r="' + ref + '"' + sAttr + '><v>' + numText(value) + '</v></c>'
  }
  return '<c r="' + ref + '"' + sAttr + ' t="inlineStr"><is><t xml:space="preserve">' +
    escapeXml(value) + '</t></is></c>'
}

function textWidth(v) {
  const s = String(v === null || v === undefined ? '' : v)
  let w = 0
  for (let i = 0; i < s.length; i++) {
    w += s.charCodeAt(i) > 255 ? 1.9 : 1.05
  }
  return w
}

function sheetXml(sheet) {
  const rows = sheet.rows || []
  const headerRows = sheet.headerRows || 0
  const freeze = sheet.freezeHeader !== false && headerRows > 0

  // 列宽：优先用指定值，否则按内容估算
  const colCount = rows.reduce(function (m, r) { return Math.max(m, r.length) }, 0)
  const widths = []
  for (let c = 0; c < colCount; c++) {
    let w = 0
    if (sheet.colWidths && sheet.colWidths[c]) {
      w = sheet.colWidths[c]
    } else {
      const limit = Math.min(rows.length, 200)
      for (let r = 0; r < limit; r++) w = Math.max(w, textWidth(rows[r][c]))
      w = Math.min(46, Math.max(8, Math.ceil(w) + 2))
    }
    widths.push(w)
  }

  const parts = []
  parts.push(XML_HEAD)
  parts.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">')

  const lastRow = Math.max(rows.length, 1)
  const lastCol = Math.max(colCount, 1)
  parts.push('<dimension ref="A1:' + colName(lastCol - 1) + lastRow + '"/>')

  if (freeze) {
    parts.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="' + headerRows +
      '" topLeftCell="A' + (headerRows + 1) + '" activePane="bottomLeft" state="frozen"/>' +
      '</sheetView></sheetViews>')
  }

  if (widths.length) {
    parts.push('<cols>')
    for (let c = 0; c < widths.length; c++) {
      parts.push('<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + widths[c] + '" customWidth="1"/>')
    }
    parts.push('</cols>')
  }

  parts.push('<sheetData>')
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    const isHeader = r < headerRows
    const buf = []
    for (let c = 0; c < row.length; c++) {
      const cell = cellXml(colName(c) + (r + 1), row[c], isHeader ? STYLE_HEADER : STYLE_DEFAULT)
      if (cell) buf.push(cell)
    }
    parts.push('<row r="' + (r + 1) + '">' + buf.join('') + '</row>')
  }
  parts.push('</sheetData>')
  parts.push('</worksheet>')
  return parts.join('')
}

function safeSheetName(name, index) {
  let s = String(name || ('Sheet' + (index + 1)))
    .replace(/[:\\/?*\[\]]/g, ' ')
    .trim()
  if (!s) s = 'Sheet' + (index + 1)
  if (s.length > 31) s = s.slice(0, 31)
  return s
}

const STYLES_XML = XML_HEAD +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2">' +
  '<font><sz val="11"/><name val="等线"/><family val="2"/></font>' +
  '<font><b/><sz val="11"/><name val="等线"/><family val="2"/></font>' +
  '</fonts>' +
  '<fills count="2">' +
  '<fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill>' +
  '</fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>'

const APP_XML = XML_HEAD +
  '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
  'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
  '<Application>工量本</Application>' +
  '</Properties>'

const CORE_XML = XML_HEAD +
  '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
  'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
  'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
  '<dc:title>工量本导出</dc:title>' +
  '<dc:creator>工量本</dc:creator>' +
  '<cp:lastModifiedBy>工量本</cp:lastModifiedBy>' +
  '</cp:coreProperties>'

/**
 * @param {Array<{name: string, rows: Array<Array>, headerRows?: number, colWidths?: number[]}>} sheets
 * @returns {Uint8Array}
 */
function buildXlsx(sheets) {
  const list = sheets && sheets.length ? sheets : [{ name: 'Sheet1', rows: [] }]

  const sheetEntries = []
  const sheetRels = []
  const contentOverrides = []

  for (let i = 0; i < list.length; i++) {
    const name = safeSheetName(list[i].name, i)
    sheetEntries.push({
      name: 'xl/worksheets/sheet' + (i + 1) + '.xml',
      data: utf8Encode(sheetXml(list[i]))
    })
    sheetRels.push('<Relationship Id="rId' + (i + 1) +
      '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"' +
      ' Target="worksheets/sheet' + (i + 1) + '.xml"/>')
    contentOverrides.push('<Override PartName="/xl/worksheets/sheet' + (i + 1) +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>')
  }

  const sheetTags = []
  for (let i = 0; i < list.length; i++) {
    sheetTags.push('<sheet name="' + escapeXml(safeSheetName(list[i].name, i)) + '" sheetId="' + (i + 1) +
      '" r:id="rId' + (i + 1) + '"/>')
  }

  const contentTypes = XML_HEAD +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    contentOverrides.join('') +
    '</Types>'

  const rootRels = XML_HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '</Relationships>'

  const workbook = XML_HEAD +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<bookViews><workbookView activeTab="0"/></bookViews>' +
    '<sheets>' + sheetTags.join('') + '</sheets>' +
    '</workbook>'

  const workbookRels = XML_HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheetRels.join('') +
    '<Relationship Id="rId' + (list.length + 1) +
    '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>'

  const entries = [
    { name: '[Content_Types].xml', data: utf8Encode(contentTypes) },
    { name: '_rels/.rels', data: utf8Encode(rootRels) },
    { name: 'docProps/app.xml', data: utf8Encode(APP_XML) },
    { name: 'docProps/core.xml', data: utf8Encode(CORE_XML) },
    { name: 'xl/workbook.xml', data: utf8Encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: utf8Encode(workbookRels) },
    { name: 'xl/styles.xml', data: utf8Encode(STYLES_XML) }
  ]
  for (let i = 0; i < sheetEntries.length; i++) entries.push(sheetEntries[i])

  return zip(entries)
}

module.exports = { buildXlsx, colName, escapeXml }
