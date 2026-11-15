// 账单时间的唯一口径（1.7.2 起）。纯函数，不碰 wx / Storage。
//
//   · 库里 bill.time 恒为 "YYYY-MM-DD HH:MM:SS"（与 F.formatStamp 一致）
//   · Excel「日期」列恒为 "YYYY-MM-DD"，「时间」列恒为 "HH:MM"（文本格式）
//   · 展示层一律先 clockOf() 拿到 "HH:MM"，绝不把裸 "HH:MM" 直接交给 F.toDate()：
//     new Date('09:51') 是 Invalid Date，F.pad(NaN) 会拼出界面上的 "NaN:NaN"。
//
// 历史上导入 / OCR / 模板只写了 "HH:MM"，而账单页、统计页按完整时间戳解析，
// 于是同一次导入里「老账单显示 09:51、新账单显示 NaN:NaN」。这里把转换集中到
// 一处：写入前 normalize()，读取展示前 clockOf()，脏数据由 migrateBills() 兜底。

const F = require('./format');

const FULL_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?Z?$/;
const CLOCK_RE = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const QUOTES = /^['"`\u2018\u2019\u201C\u201D]+|['"`\u2018\u2019\u201C\u201D]+$/g;

function pad(n) {
  const x = Number(n);
  return x >= 0 && x < 10 ? '0' + x : '' + x;
}

// Excel 的 quotePrefix、粘贴带引号、全角数字 / 冒号 / 空格，都会让正则直接失配。
function ascii(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim()
    .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
    .replace(/\u3000/g, ' ')
    .replace(QUOTES, '')
    .trim();
}

function hm(h, mi) {
  let H = Number(h), M = Number(mi);
  if (!isFinite(H) || !isFinite(M) || H < 0 || M < 0) return '';
  if (H > 23) H = H % 24;   // 24:00 归到 00:00
  if (M > 59) M = 59;
  return pad(H) + ':' + pad(M);
}

// Excel 时间小数：0.490972... → 11:47；带日期的序列号 46340.490972 同样取小数部分。
function fractionToClock(n) {
  const frac = n - Math.floor(n);
  let minutes = Math.round(frac * 1440);
  if (minutes >= 1440) minutes = 1439;
  return hm(Math.floor(minutes / 60), minutes % 60);
}

function meridiem(s, h) {
  if (/下午|晚上|傍晚|午后|夜里|\bpm\b/i.test(s)) return h < 12 ? h + 12 : h;
  if (/上午|凌晨|早上|早晨|\bam\b/i.test(s)) return h === 12 ? 0 : h;
  return h;
}

function normDate(date) {
  const s = ascii(date);
  if (!DATE_RE.test(s)) return '';
  const y = Number(s.slice(0, 4)), mo = Number(s.slice(5, 7)), d = Number(s.slice(8, 10));
  if (y < 1970 || y > 2100) return '';
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
  return s;
}

/**
 * 任意来源的时间 → "HH:MM"，无法识别返回空串。
 * 兼容：完整时间戳 / ISO 8601 / HH:MM(:SS) / 点号写法 10.00 / 纯整点 10 /
 * Excel 时间小数 / Excel 日期序列号 / 中文「09时51分」「9点51」/ 四位连写「0951」/
 * 上午下午与 AM/PM / 全角 / 引号。
 */
function clockOf(v) {
  const s = ascii(v);
  if (!s) return '';
  // 四位连写「0951」必须先于通用数字分支：否则会落进 1..1000 的空洞里。
  if (/^\d{4}$/.test(s)) {
    const hh = Number(s.slice(0, 2)), mm = Number(s.slice(2));
    return hh <= 23 && mm <= 59 ? hm(hh, mm) : '';
  }
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (!isFinite(n) || n < 0) return '';
    if (n < 1) return n > 0 ? fractionToClock(n) : '';      // 纯 0 视为「没填时间」
    if (n > 1000) return n % 1 ? fractionToClock(n) : '';   // 纯日期序列号没有时间部分
    // 1..1000 以前是解析空洞：Excel / WPS 里用户常把「10 点」写成 10.00、10 或 9.05
    // （输入法把冒号敲成点、或单元格是数值格式）。这些值一律返回 ''，导入层随即
    // 静默补 12:00，用户就会看到「明明填了 10 点，导入后变成 12 点」。
    // 这里把「.」当冒号用：整数部分是时、小数部分是分（按字面值，10.30 → 10:30）。
    const dot = s.indexOf('.');
    if (dot < 0) return n <= 23 ? hm(n, 0) : '';
    const hs = s.slice(0, dot), fs = s.slice(dot + 1);
    const h = Number(hs), f = Number(fs);
    if (!isFinite(h) || !isFinite(f)) return '';
    if (h === 24 && f === 0) return '00:00';
    if (h <= 23 && fs.length <= 2 && f <= 59) return hm(h, f);
    // 三位以上小数更像 Excel 时间小数（10.4909722222），改按小数部分还原时钟。
    if (fs.length >= 3) return fractionToClock(n);
    return '';                                              // 如 10.75：分位不合法，不猜
  }
  const full = FULL_RE.exec(s);
  if (full) return hm(full[4], full[5]);
  const c = CLOCK_RE.exec(s);
  if (c) return hm(meridiem(s, Number(c[1])), c[2]);
  // 带前后文字："2026/11/14 9:51"、"上午 9:51"、"9:51 PM"、"交易时间 09:51:30"
  const m = /(\d{1,2})\s*:\s*(\d{1,2})(?:\s*:\s*\d{1,2})?/.exec(s);
  if (m) return hm(meridiem(s, Number(m[1])), m[2]);
  const zh = /(\d{1,2})\s*(?:时|点)\s*(\d{1,2})?/.exec(s);
  if (zh) return hm(meridiem(s, Number(zh[1])), zh[2] === undefined ? 0 : Number(zh[2]));
  return '';
}

function isFullStamp(v) {
  const s = ascii(v);
  const m = FULL_RE.exec(s);
  if (!m || !normDate(m[1] + '-' + pad(Number(m[2])) + '-' + pad(Number(m[3])))) return false;
  return !!hm(m[4], m[5]) && Number(m[6] || 0) < 60;
}

/** 日期 + 任意时间 → 库里的 "YYYY-MM-DD HH:MM:SS"。 */
function stampOf(date, v, fallback) {
  const d = normDate(date) || F.formatDate(new Date());
  const c = clockOf(v) || clockOf(fallback) || '00:00';
  return d + ' ' + c + ':00';
}

/**
 * 写库前的统一归一。已是合法完整戳且日期一致时保留原来的秒，避免无谓改写老数据；
 * 其余（HH:MM、Excel 小数、NaN:NaN、空值）都按账单 date 补成完整时间戳。
 */
function normalize(v, date, fallback) {
  const d = normDate(date) || F.formatDate(new Date());
  const s = ascii(v);
  const c = clockOf(s) || clockOf(fallback) || '00:00';
  let sec = '00';
  const m = FULL_RE.exec(s);
  if (m && isFullStamp(s)) {
    const md = m[1] + '-' + pad(Number(m[2])) + '-' + pad(Number(m[3]));
    if (md === d) sec = pad(Number(m[6] || 0));
  }
  return d + ' ' + c + ':' + sec;
}

/**
 * 修历史脏数据：导入 / OCR / 旧备份里只写了 HH:MM 或非法 time 的账单。
 * 幂等、无变化不产生新对象；调用方比较 changed 后再决定是否写库。
 * 不用版本号跳过：账号切换恢复存档、导入旧备份都可能重新带回脏数据。
 */
function migrateBills(bills, fallback) {
  let changed = 0;
  const next = (bills || []).map(function (b) {
    if (!b || typeof b !== 'object') return b;
    const fixed = normalize(b.time, b.date, fallback || '12:00');
    if (fixed === b.time) return b;
    changed += 1;
    return Object.assign({}, b, { time: fixed });
  });
  return { bills: next, changed: changed };
}

module.exports = {
  clockOf, stampOf, normalize, migrateBills, isFullStamp, normDate, ascii,
  FULL_RE, CLOCK_RE, DATE_RE,
};
