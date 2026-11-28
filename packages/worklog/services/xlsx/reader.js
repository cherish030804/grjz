/**
 * .xlsx 读取：把第一个（或指定名称的）工作表解析成二维字符串数组
 *
 * 兼容 Excel / WPS / Numbers 保存后的真实文件：
 *   - 共享字符串（t="s"）与内联字符串（t="inlineStr"）
 *   - 单元格缺省（跳列）按位置补齐
 *   - 日期 / 时间被 Excel 转成序列号（如 45678）时按单元格样式还原成 YYYY-MM-DD / HH:MM
 */

const { unzip } = require('../../utils/zip')

const MAX_ROWS = 20000
const MAX_COLS = 40

/* ------------------------------------------------------------------ */
/* XML 小工具                                                          */
/* ------------------------------------------------------------------ */

function unescapeXml(s) {
  const str = String(s)
  // 绝大多数单元格不含实体，先做一次快速判断，避免每格都跑 7 次 replace
  if (str.indexOf('&') < 0) return str
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)) })
    .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)) })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

const ATTR_RE = {}

function attr(attrs, name) {
  let re = ATTR_RE[name]
  if (!re) {
    re = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*"([^"]*)"')
    ATTR_RE[name] = re
  }
  const m = re.exec(attrs)
  return m ? unescapeXml(m[1]) : ''
}

function innerText(xml) {
  const clean = String(xml || '').replace(/<rPh[\s\S]*?<\/rPh>/g, '')
  let out = ''
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g
  let m
  while ((m = re.exec(clean))) out += unescapeXml(m[1])
  return out
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n)
}

/* ------------------------------------------------------------------ */
/* 日期样式                                                            */
/* ------------------------------------------------------------------ */

const BUILTIN_DATE = { 14: 1, 15: 1, 16: 1, 17: 1, 22: 3, 27: 1, 30: 1, 36: 1, 50: 1, 57: 1 }
const BUILTIN_TIME = { 18: 2, 19: 2, 20: 2, 21: 2, 45: 2, 46: 2, 47: 2 }

/** 返回 0 非日期 / 1 纯日期 / 2 纯时间 / 3 日期时间 */
function fmtKind(code) {
  if (!code) return 0
  // 去掉引号内的字面量与转义字符，避免 "年月日" 这类字面文本干扰判断
  const s = String(code).replace(/"[^"]*"/g, '').replace(/\\./g, '')
  const hasDate = /[yd]/i.test(s) || /[年月日]/.test(s)
  const hasTime = /[hs]/i.test(s) || /[时分秒]/.test(s)
  if (hasDate && hasTime) return 3
  if (hasDate) return 1
  if (hasTime) return 2
  return 0
}

function parseStyles(xml) {
  const custom = {}
  const fmtRe = /<numFmt\b([^>]*)\/?>/g
  let m
  while ((m = fmtRe.exec(xml))) {
    const id = parseInt(attr(m[1], 'numFmtId'), 10)
    if (id) custom[id] = attr(m[1], 'formatCode')
  }

  const kinds = []
  const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)
  if (block) {
    const xfRe = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g
    let xf
    while ((xf = xfRe.exec(block[1]))) {
      const id = parseInt(attr(xf[1], 'numFmtId') || '0', 10)
      let kind = BUILTIN_DATE[id] || BUILTIN_TIME[id] || 0
      if (!kind && custom[id]) kind = fmtKind(custom[id])
      kinds.push(kind)
    }
  }
  return kinds
}

function serialParts(n) {
  const days = Math.floor(n)
  const d = new Date(Date.UTC(1899, 11, 30) + days * 86400000)
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate()
  }
}

function serialTime(n) {
  let sec = Math.round((n - Math.floor(n)) * 86400)
  if (sec >= 86400) sec = 86399
  if (sec < 0) sec = 0
  return pad2(Math.floor(sec / 3600)) + ':' + pad2(Math.floor((sec % 3600) / 60))
}

function serialToText(n, kind) {
  const p = serialParts(n)
  const date = p.y + '-' + pad2(p.m) + '-' + pad2(p.d)
  if (kind === 1) return date
  if (kind === 2) return serialTime(n)
  return date + ' ' + serialTime(n)
}

/* ------------------------------------------------------------------ */
/* 列号                                                                */
/* ------------------------------------------------------------------ */

function colIndex(ref) {
  const m = /^([A-Z]+)/i.exec(ref || '')
  if (!m) return -1
  const s = m[1].toUpperCase()
  let n = 0
  for (let i = 0; i < s.length; i++) {
    n = n * 26 + (s.charCodeAt(i) - 64)
  }
  return n - 1
}

/* ------------------------------------------------------------------ */
/* 工作表                                                              */
/* ------------------------------------------------------------------ */

function parseSheet(xml, strings, styleKinds) {
  const rows = []
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g
  let rm
  let seqRow = 0
  let overflow = false

  while ((rm = rowRe.exec(xml))) {
    const rowAttrs = rm[1] || ''
    const rowBody = rm[2] || ''
    const rAttr = parseInt(attr(rowAttrs, 'r'), 10)
    const rowIndex = rAttr > 0 ? rAttr - 1 : seqRow
    seqRow = rowIndex + 1

    if (rowIndex >= MAX_ROWS) {
      overflow = true
      break
    }
    if (!rowBody) continue

    const cells = []
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
    let cm
    let seqCol = 0

    while ((cm = cellRe.exec(rowBody))) {
      const attrs = cm[1] || ''
      const body = cm[2] || ''
      const ref = attr(attrs, 'r')
      let ci = ref ? colIndex(ref) : seqCol
      if (ci < 0) ci = seqCol
      seqCol = ci + 1
      if (ci >= MAX_COLS) continue

      const type = attr(attrs, 't')
      const styleIdx = parseInt(attr(attrs, 's') || '0', 10)
      let value = ''

      if (type === 's') {
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)
        if (v) {
          const idx = parseInt(v[1], 10)
          value = strings[idx] === undefined ? '' : strings[idx]
        }
      } else if (type === 'inlineStr') {
        value = innerText(body)
      } else if (type === 'str') {
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)
        value = v ? unescapeXml(v[1]) : ''
      } else if (type === 'b') {
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)
        value = v && v[1] === '1' ? 'TRUE' : 'FALSE'
      } else if (type === 'e') {
        value = ''
      } else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)
        if (v) {
          const raw = unescapeXml(v[1]).trim()
          const kind = styleKinds[styleIdx] || 0
          const num = parseFloat(raw)
          if (kind && isFinite(num) && raw !== '') {
            value = serialToText(num, kind)
          } else {
            value = raw
          }
        }
      }

      cells[ci] = value
    }

    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === undefined) cells[i] = ''
    }
    rows[rowIndex] = cells
  }

  const out = []
  for (let i = 0; i < rows.length; i++) {
    out.push(rows[i] || [])
  }
  if (overflow) {
    throw new Error('表格超过 ' + MAX_ROWS + ' 行，请拆分后再导入')
  }
  return out
}

function parseSharedStrings(xml) {
  const list = []
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g
  let m
  while ((m = re.exec(xml))) list.push(innerText(m[1]))
  return list
}

function resolveTarget(target) {
  let t = String(target || '').replace(/\\/g, '/')
  if (t.charAt(0) === '/') return t.slice(1)
  return 'xl/' + t
}

function readSheetNames(zipFile) {
  const xml = zipFile.text('xl/workbook.xml')
  const relsXml = zipFile.text('xl/_rels/workbook.xml.rels')
  const relMap = {}
  const relRe = /<Relationship\b([^>]*)\/?>/g
  let m
  while ((m = relRe.exec(relsXml))) {
    const id = attr(m[1], 'Id')
    const target = attr(m[1], 'Target')
    if (id && target) relMap[id] = resolveTarget(target)
  }

  const list = []
  const sheetRe = /<sheet\b([^>]*)\/?>/g
  while ((m = sheetRe.exec(xml))) {
    const attrs = m[1]
    const rid = attr(attrs, 'r:id') || attr(attrs, 'rId')
    list.push({
      name: attr(attrs, 'name'),
      path: relMap[rid] || ''
    })
  }
  return list
}

/**
 * @param {ArrayBuffer|Uint8Array} buffer
 * @param {object} options { sheetName: 优先使用的工作表名 }
 * @returns {{ sheetName: string, sheetNames: string[], rows: Array<Array<string>> }}
 */
function readTable(buffer, options) {
  const opts = options || {}
  const zipFile = unzip(buffer)

  if (!zipFile.has('xl/workbook.xml')) {
    throw new Error('这不是有效的工作簿文件，请选择 .xlsx 格式')
  }

  const sheets = readSheetNames(zipFile)
  if (!sheets.length) throw new Error('工作簿里没有工作表')

  let target = null
  if (opts.sheetName) {
    for (let i = 0; i < sheets.length; i++) {
      if (sheets[i].name === opts.sheetName && sheets[i].path) {
        target = sheets[i]
        break
      }
    }
  }
  if (!target) {
    for (let i = 0; i < sheets.length; i++) {
      if (sheets[i].path) {
        target = sheets[i]
        break
      }
    }
  }
  if (!target || !zipFile.has(target.path)) {
    throw new Error('找不到可读取的工作表')
  }

  const strings = zipFile.has('xl/sharedStrings.xml')
    ? parseSharedStrings(zipFile.text('xl/sharedStrings.xml'))
    : []
  const styleKinds = zipFile.has('xl/styles.xml')
    ? parseStyles(zipFile.text('xl/styles.xml'))
    : []

  const rows = parseSheet(zipFile.text(target.path), strings, styleKinds)
  const names = sheets.map(function (s) { return s.name })

  return {
    sheetName: target.name,
    sheetNames: names,
    rows: rows
  }
}

/**
 * 读取整本工作簿（多工作表）
 * Excel 备份需要一次性拿到「账本 / 员工 / 项目 / 单位 / 标签 / 工作记录」几张表，
 * 所以单独提供整本读取；单表读取仍走 readTable。
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {{ sheetNames: string[], sheets: Array<{name: string, rows: Array<Array<string>>}> }}
 */
function readWorkbook(buffer) {
  const zipFile = unzip(buffer)
  if (!zipFile.has('xl/workbook.xml')) {
    throw new Error('这不是有效的工作簿文件，请选择 .xlsx 格式')
  }
  const sheets = readSheetNames(zipFile)
  if (!sheets.length) throw new Error('工作簿里没有工作表')

  const strings = zipFile.has('xl/sharedStrings.xml')
    ? parseSharedStrings(zipFile.text('xl/sharedStrings.xml'))
    : []
  const styleKinds = zipFile.has('xl/styles.xml')
    ? parseStyles(zipFile.text('xl/styles.xml'))
    : []

  const out = []
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i]
    if (!s.path || !zipFile.has(s.path)) {
      out.push({ name: s.name, rows: [] })
      continue
    }
    out.push({ name: s.name, rows: parseSheet(zipFile.text(s.path), strings, styleKinds) })
  }

  return {
    sheetNames: sheets.map(function (s) { return s.name }),
    sheets: out
  }
}

module.exports = { readTable, readWorkbook, MAX_ROWS, MAX_COLS }
