// 日期与金额的统一格式化。金额在存储里始终是「分」的整数。
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad(n) { return n < 10 ? '0' + n : '' + n; }

function toDate(v) {
  if (v instanceof Date) return new Date(v.getTime());
  if (typeof v === 'number') return new Date(v);
  if (!v) return new Date();
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m) {
    return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }
  return new Date(s);
}

function formatDate(v) {
  const d = toDate(v);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function formatTime(v) {
  const d = toDate(v);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function formatStamp(v) {
  const d = toDate(v);
  return formatDate(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
function monthKey(v) {
  if (typeof v === 'string' && /^\d{4}-\d{2}$/.test(v)) return v;
  const d = toDate(v);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}
function parseDateKey(key) { return toDate(key + 'T00:00:00'); }
function today() { return formatDate(new Date()); }
function thisMonth() { return monthKey(new Date()); }

function addDays(v, n) {
  const d = toDate(v);
  d.setDate(d.getDate() + n);
  return d;
}
function addMonths(v, n) {
  const d = toDate(v);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return d;
}
function startOfWeek(v) {
  const d = toDate(v);
  const w = d.getDay() === 0 ? 7 : d.getDay();
  d.setDate(d.getDate() - w + 1);
  d.setHours(0, 0, 0, 0);
  return d;
}
function startOfMonth(v) {
  const d = toDate(v);
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function endOfMonth(v) {
  const d = toDate(v);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0);
}
function dateRange(startKey, endKey) {
  const out = [];
  let cur = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  let guard = 0;
  while (cur <= end && guard < 400) {
    out.push(formatDate(cur));
    cur = addDays(cur, 1);
    guard += 1;
  }
  return out;
}
function relativeLabel(key) {
  const t = today();
  if (key === t) return '今天';
  if (key === formatDate(addDays(new Date(), -1))) return '昨天';
  const d = parseDateKey(key);
  const prefix = d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '年';
  return prefix + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + WEEK[d.getDay()];
}
function shortLabel(key) {
  const d = parseDateKey(key);
  return (d.getMonth() + 1) + '/' + d.getDate();
}

// 分 -> "1,286.40"
function money(fen) {
  const neg = fen < 0;
  const n = Math.abs(Math.round(fen || 0));
  const int = Math.floor(n / 100);
  const dec = pad(n % 100);
  const s = String(int).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + s + '.' + dec;
}
function signedMoney(type, fen) {
  return (type === 'income' ? '+' : '-') + money(fen);
}
// 字符串金额 -> 分（整数），无效返回 null
function yuanToFen(input) {
  if (input === null || input === undefined) return null;
  const s = String(input).replace(/[,，¥￥\s]/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  const parts = s.split('.');
  const raw = parts[1] || '';
  const dec = raw.length >= 2 ? raw.slice(0, 2) : (raw + '00').slice(0, 2);
  const fen = parseInt(parts[0], 10) * 100 + parseInt(dec || '0', 10);
  return Number.isFinite(fen) ? fen : null;
}
function percent(part, total) {
  if (!total) return 0;
  return Math.min(999, Math.round((part / total) * 100));
}
function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

module.exports = {
  WEEK, pad, toDate, formatDate, formatTime, formatStamp, monthKey, parseDateKey,
  today, thisMonth, addDays, addMonths, startOfWeek, startOfMonth, endOfMonth,
  dateRange, relativeLabel, shortLabel, money, signedMoney, yuanToFen, percent, clamp,
};
