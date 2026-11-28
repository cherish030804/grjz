function pad2(n) {
  return n < 10 ? '0' + n : String(n)
}

function formatDate(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

function formatTime(d) {
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

/** 严格解析 YYYY-MM-DD，避免不同 JS 引擎对日期字符串的时区差异 */
function parseDate(str) {
  if (!str || typeof str !== 'string') return null
  const m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (!m) return null
  const y = parseInt(m[1], 10)
  const mo = parseInt(m[2], 10)
  const da = parseInt(m[3], 10)
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return null
  const d = new Date(y, mo - 1, da)
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null
  return d
}

function isDateStr(str) {
  return parseDate(str) !== null
}

function today() {
  return formatDate(new Date())
}

function nowTime() {
  return formatTime(new Date())
}

function addDays(dateStr, n) {
  const d = parseDate(dateStr)
  if (!d) return dateStr
  d.setDate(d.getDate() + n)
  return formatDate(d)
}

function addMonths(dateStr, n) {
  const d = parseDate(dateStr)
  if (!d) return dateStr
  const day = d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth() + n)
  const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  d.setDate(Math.min(day, maxDay))
  return formatDate(d)
}

function monthStart(dateStr) {
  const d = parseDate(dateStr) || new Date()
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-01'
}

function monthEnd(dateStr) {
  const d = parseDate(dateStr) || new Date()
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0)
  return formatDate(last)
}

/** 周一为一周起点 */
function weekStart(dateStr) {
  const d = parseDate(dateStr) || new Date()
  const wd = d.getDay() === 0 ? 7 : d.getDay()
  d.setDate(d.getDate() - (wd - 1))
  return formatDate(d)
}

function weekEnd(dateStr) {
  return addDays(weekStart(dateStr), 6)
}

/**
 * 常用日期区间预设
 * key: today | week | month | lastMonth | year | all | custom
 */
function rangeFor(key, base) {
  const b = base || today()
  if (key === 'today') return { from: b, to: b }
  if (key === 'week') return { from: weekStart(b), to: weekEnd(b) }
  if (key === 'month') return { from: monthStart(b), to: monthEnd(b) }
  if (key === 'lastMonth') {
    const m = addMonths(monthStart(b), -1)
    return { from: monthStart(m), to: monthEnd(m) }
  }
  if (key === 'year') return { from: b.slice(0, 4) + '-01-01', to: b.slice(0, 4) + '-12-31' }
  if (key === 'all') return { from: '', to: '' }
  return { from: '', to: '' }
}

function cnDate(dateStr) {
  const d = parseDate(dateStr)
  if (!d) return dateStr || ''
  return (d.getMonth() + 1) + '月' + d.getDate() + '日'
}

const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function weekdayCn(dateStr) {
  const d = parseDate(dateStr)
  if (!d) return ''
  return WEEK_CN[d.getDay()]
}

function compareDate(a, b) {
  if (a === b) return 0
  return a > b ? 1 : -1
}

function nowStamp() {
  const d = new Date()
  return formatDate(d) + ' ' + formatTime(d)
}

/** 文件名时间戳 YYYYMMDD-HHmmss */
function fileStamp() {
  const d = new Date()
  return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' +
    pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds())
}

function formatTimestamp(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  return formatDate(d) + ' ' + formatTime(d)
}

module.exports = {
  pad2,
  formatDate,
  formatTime,
  parseDate,
  isDateStr,
  today,
  nowTime,
  addDays,
  addMonths,
  monthStart,
  monthEnd,
  weekStart,
  weekEnd,
  rangeFor,
  cnDate,
  weekdayCn,
  compareDate,
  nowStamp,
  fileStamp,
  formatTimestamp
}
