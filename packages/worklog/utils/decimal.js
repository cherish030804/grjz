/**
 * 十进制安全计算
 * 所有数量在汇总时先按小数位数转为整数（最小单位），避免 0.1 + 0.2 之类的浮点误差。
 */

const MAX_DP = 4

function pow10(n) {
  let r = 1
  for (let i = 0; i < n; i++) r *= 10
  return r
}

function padZero(s, len) {
  let r = s
  while (r.length < len) r += '0'
  return r
}

/** 判断字符串是否是合法的非负十进制数字 */
function isDecimalString(v) {
  if (typeof v === 'number') {
    if (!isFinite(v)) return false
    return /^\d+(\.\d+)?$/.test(String(v))
  }
  if (typeof v !== 'string') return false
  return /^\d+(\.\d+)?$/.test(v.trim())
}

/**
 * 转为按小数位放大的整数
 * 返回 NaN 表示非法
 */
function toScaled(value, dp) {
  const places = typeof dp === 'number' ? Math.min(Math.max(dp, 0), MAX_DP) : 2
  if (value === null || value === undefined || value === '') return NaN

  let s
  if (typeof value === 'number') {
    if (!isFinite(value) || value < 0) return NaN
    s = value.toFixed(places)
  } else {
    s = String(value).trim()
    if (!/^\d+(\.\d+)?$/.test(s)) return NaN
  }

  const parts = s.split('.')
  let frac = parts[1] || ''
  if (frac.length > places) return NaN
  frac = padZero(frac, places)
  const intPart = parts[0].replace(/^0+(?=\d)/, '')
  const digits = intPart + frac
  if (digits.length > 15) return NaN
  const n = parseInt(digits, 10)
  return isNaN(n) ? NaN : n
}

/** 整数还原为数字（用于存储 quantity 字段） */
function fromScaled(scaled, dp) {
  if (typeof scaled !== 'number' || !isFinite(scaled)) return 0
  const places = typeof dp === 'number' ? dp : 2
  if (places <= 0) return scaled
  const p = pow10(places)
  const neg = scaled < 0
  const abs = Math.abs(scaled)
  const intPart = Math.floor(abs / p)
  const frac = padZero(String(abs % p), places)
  const num = parseFloat(intPart + '.' + frac)
  return neg ? -num : num
}

/** 整数格式化为展示字符串，去掉无意义的尾随 0（保留至少整数部分） */
function formatScaled(scaled, dp, keepTrailingZero) {
  if (typeof scaled !== 'number' || !isFinite(scaled)) return '0'
  const places = typeof dp === 'number' ? dp : 2
  const num = fromScaled(scaled, places)
  let s = num.toFixed(places)
  if (!keepTrailingZero && s.indexOf('.') >= 0) {
    s = s.replace(/0+$/, '').replace(/\.$/, '')
  }
  return s
}

/** 数字直接格式化展示 */
function formatNumber(value, dp, keepTrailingZero) {
  const places = typeof dp === 'number' ? dp : 2
  if (typeof value !== 'number' || !isFinite(value)) return '0'
  let s = value.toFixed(places)
  if (!keepTrailingZero && s.indexOf('.') >= 0) {
    s = s.replace(/0+$/, '').replace(/\.$/, '')
  }
  return s
}

/**
 * 校验数量输入
 * 返回 '' 表示合法，否则返回错误文案
 */
function validateQuantity(input, dp, allowDecimal) {
  const raw = input === null || input === undefined ? '' : String(input).trim()
  if (raw === '') return '请填写工作数量'
  if (!isDecimalString(raw)) return '数量必须是有效数字'
  if (!allowDecimal && raw.indexOf('.') >= 0) return '当前账本不允许填写小数'
  const places = typeof dp === 'number' ? dp : 2
  const dot = raw.indexOf('.')
  if (dot >= 0 && raw.length - dot - 1 > places) return '最多保留 ' + places + ' 位小数'
  const scaled = toScaled(raw, places)
  if (isNaN(scaled)) return '数量格式不正确'
  if (scaled <= 0) return '数量必须大于 0'
  return ''
}

module.exports = {
  MAX_DP,
  isDecimalString,
  toScaled,
  fromScaled,
  formatScaled,
  formatNumber,
  validateQuantity
}
