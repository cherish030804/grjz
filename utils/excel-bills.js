// 账单 ⇄ Excel 的字段映射与导入解析。纯函数，不碰 wx 与 Storage：
// 页面上只负责选文件、写文件、把解析结果交给 store。
//
// 表头是契约：导出时按这里的 label 写，导入时按同一批 label 认列。
// 列顺序可以随便调，多余的列会被忽略，缺列按默认值补。

const F = require('./format');
const XLSX = require('./xlsx');

const COLUMNS = [
  { key: 'date', label: '日期', width: 12, aliases: ['日期', 'date'] },
  { key: 'time', label: '时间', width: 9, aliases: ['时间', 'time'] },
  { key: 'type', label: '收支', width: 8, aliases: ['收支', '类型', '收/支', 'type'] },
  { key: 'amount', label: '金额', width: 11, num: true, aliases: ['金额', '金额(元)', '金额（元）', 'amount', '钱'] },
  { key: 'category', label: '分类', width: 13, aliases: ['分类', 'category'] },
  { key: 'account', label: '账户', width: 13, aliases: ['账户', '账户/来源', '来源', 'account'] },
  { key: 'tags', label: '标签', width: 22, aliases: ['标签', 'tags', 'tag'] },
  { key: 'note', label: '备注', width: 34, aliases: ['备注', 'note', '说明', '摘要'] },
  { key: 'id', label: '记录ID', width: 26, aliases: ['记录id', 'id', '编号', '记录编号'] },
];

const RANGES = [
  { key: '3m', label: '近 3 个月', months: 3 },
  { key: '6m', label: '近 6 个月', months: 6 },
  { key: '1y', label: '近 1 年', months: 12 },
  { key: 'all', label: '全部', months: 0 },
];

function normLabel(s) {
  return String(s == null ? '' : s).replace(/\s+/g, '').replace(/[（）]/g, function (c) {
    return c === '（' ? '(' : ')';
  }).toLowerCase();
}

function rangeStart(key, today) {
  const r = RANGES.filter(function (x) { return x.key === key; })[0];
  if (!r || !r.months) return '';
  // addMonths 返回 Date，这里必须格式化成 YYYY-MM-DD 才能和账单 date 字符串比较
  return F.formatDate(F.addMonths(today || F.today(), -r.months));
}

function rangeLabel(key) {
  const r = RANGES.filter(function (x) { return x.key === key; })[0];
  return r ? r.label : '全部';
}

function inRange(bill, start) {
  if (!start) return true;
  return String(bill.date || '') >= start;
}

function fmtMoney(fen) {
  return Math.round(Number(fen) || 0) / 100;
}

function sortBills(bills) {
  return bills.slice().sort(function (a, b) {
    const ka = (a.date || '') + ' ' + (a.time || '');
    const kb = (b.date || '') + ' ' + (b.time || '');
    if (ka === kb) return 0;
    return ka < kb ? 1 : -1;
  });
}

// 导出用的二维表：第一行表头，之后按时间倒序
function buildRows(bills, ctx, opts) {
  const options = opts || {};
  const start = options.start || '';
  const cats = {}, accs = {}, tags = {};
  (ctx.categories || []).forEach(function (c) { cats[c.id] = c; });
  (ctx.accounts || []).forEach(function (a) { accs[a.id] = a; });
  (ctx.tags || []).forEach(function (t) { tags[t.id] = t; });

  const rows = [COLUMNS.map(function (c) { return c.label; })];
  sortBills(bills.filter(function (b) { return inRange(b, start); })).forEach(function (b) {
    const tagsText = (b.tags || []).map(function (id) { return tags[id] ? tags[id].name : ''; })
      .filter(Boolean).join('、');
    rows.push([
      b.date || '',
      b.time || '',
      b.type === 'income' ? '收入' : '支出',
      fmtMoney(b.amount),
      (cats[b.category_id] && cats[b.category_id].name) || '',
      (accs[b.account_id] && accs[b.account_id].name) || '',
      tagsText,
      b.note || '',
      b.id || '',
    ]);
  });
  return rows;
}

function buildIntroRows() {
  const rows = [['字段', '说明', '示例']];
  const help = {
    date: ['账单日期，格式 YYYY-MM-DD', '2026-11-11'],
    time: ['24 小时制 HH:MM，可留空', '11:47'],
    type: ['只能填「支出」或「收入」', '支出'],
    amount: ['单位是元，最多两位小数；正数即可，「收支」列决定方向', '132.00'],
    category: ['分类名；不存在会按该行收支类型自动新建', '餐饮'],
    account: ['账户名；不存在的会归到默认账户', '微信'],
    tags: ['多个标签用顿号、逗号或空格分隔；不存在会自动新建', '聚餐、必要'],
    note: ['备注，最长 60 字', '拼多多 4500000546'],
    id: ['本程序生成的编号，导入时用来跳过重复；可以留空', 'bill_m3k2…'],
  };
  COLUMNS.forEach(function (c) {
    const h = help[c.key] || ['', ''];
    rows.push([c.label, h[0], h[1]]);
  });
  rows.push(['', '', '']);
  rows.push(['导入说明', '「我的 → 导入 Excel」选择本文件即可。表头名不要改，列顺序可以调整，多余列会被忽略。', '']);
  rows.push(['重复判定', '先比「记录ID」，没有 ID 时按 日期+时间+收支+金额+分类+账户+备注 判重。', '']);
  return rows;
}

function buildWorkbook(bills, ctx, opts) {
  const options = opts || {};
  const rows = buildRows(bills, ctx, options);
  return XLSX.buildXlsx([
    {
      name: '账单',
      rows: rows,
      widths: COLUMNS.map(function (c) { return c.width; }),
      boldRows: [0],
      numCols: [3],
    },
    {
      name: '说明',
      rows: buildIntroRows(),
      widths: [12, 62, 24],
      boldRows: [0],
      filter: false,
    },
  ]);
}

// ---------- 导入 ----------

// Excel 日期序列号（1900 体系）→ YYYY-MM-DD
// 正则捕获到的是字符串，先转数字再补零，否则 "09" 会被补成 "009"
function p2(v) { return F.pad(Number(v)); }

// 2026-13-99 这种看起来像日期但不存在的时间要挡掉，否则会写出非法账单
function buildDate(y, m, d) {
  const yy = Number(y), mm = Number(m), dd = Number(d);
  if (!(mm >= 1 && mm <= 12) || !(dd >= 1 && dd <= 31)) return '';
  if (yy < 1970 || yy > 2100) return '';
  const dt = new Date(yy, mm - 1, dd);
  if (dt.getFullYear() !== yy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return '';
  return yy + '-' + p2(mm) + '-' + p2(dd);
}

function serialToDate(serial) {
  const ms = Math.round((Number(serial) - 25569) * 86400000);
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  return d.getUTCFullYear() + '-' + F.pad(d.getUTCMonth() + 1) + '-' + F.pad(d.getUTCDate());
}

function serialToTime(serial) {
  const frac = Number(serial) - Math.floor(Number(serial));
  if (!isFinite(frac) || frac <= 0) return '';
  let minutes = Math.round(frac * 1440);
  if (minutes >= 1440) minutes = 1439;
  return F.pad(Math.floor(minutes / 60)) + ':' + F.pad(minutes % 60);
}

function parseDateCell(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && isFinite(v)) {
    if (v > 1000) return serialToDate(v);
    return '';
  }
  const s = String(v).trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) return serialToDate(Number(s));
  let m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(s);
  if (m) return buildDate(m[1], m[2], m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (m) return buildDate(m[3], m[1], m[2]);
  return '';
}

function parseTimeCell(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && isFinite(v)) {
    if (v > 0 && v < 1) return serialToTime(v);
    if (v > 1000) return serialToTime(v);
    return '';
  }
  const s = String(v).trim();
  if (/^0?\.\d+$/.test(s)) return serialToTime(Number(s));
  const m = /(\d{1,2})\s*[:：]\s*(\d{1,2})/.exec(s);
  if (m) {
    const h = Math.min(23, Number(m[1]));
    const mi = Math.min(59, Number(m[2]));
    return F.pad(h) + ':' + F.pad(mi);
  }
  return '';
}

function parseAmount(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = String(v).replace(/[¥￥,\s元]/g, '');
  if (!s) return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
}

function parseType(v) {
  const s = String(v == null ? '' : v).trim();
  if (/收入|入账|收\s*\+|^\+/.test(s)) return 'income';
  return 'expense';
}

const SPLIT_TAGS = /[#、,，;；/\\|\s]+/;

function findHeader(rows) {
  const limit = Math.min(rows.length, 8);
  for (let i = 0; i < limit; i++) {
    const row = rows[i] || [];
    const labels = row.map(normLabel);
    const hits = labels.filter(function (l) {
      return COLUMNS.some(function (c) { return c.aliases.indexOf(l) >= 0; });
    });
    if (hits.length >= 3) return { index: i, labels: labels };
  }
  return null;
}

function mapColumns(labels) {
  const map = {};
  COLUMNS.forEach(function (c) {
    let idx = labels.indexOf(normLabel(c.label));
    if (idx < 0) {
      idx = labels.findIndex(function (l) {
        if (!l) return false;
        return c.aliases.some(function (a) { return l === normLabel(a); });
      });
    }
    if (idx < 0) return;
    map[c.key] = idx;
  });
  return map;
}

function cell(row, idx) {
  if (idx === undefined || idx === null || idx < 0) return '';
  const v = row[idx];
  return v === undefined || v === null ? '' : v;
}

/**
 * 解析 Excel 行，做校验与去重，返回可预览的导入计划。
 * ctx: { categories, accounts, tags, bills }
 * opts: { skipDuplicates }
 */
function planImport(rows, ctx, opts) {
  const options = opts || {};
  const categoryList = ctx.categories || [];
  const accountList = ctx.accounts || [];
  const tagList = ctx.tags || [];
  const existing = ctx.bills || [];

  const head = findHeader(rows);
  if (!head) {
    return { ok: false, error: 'NO_HEADER', message: '找不到表头，请确认第一行有「日期」「金额」等列名' };
  }
  const map = mapColumns(head.labels);
  if (map.date === undefined || map.amount === undefined) {
    return { ok: false, error: 'NO_REQUIRED', message: '至少需要「日期」和「金额」两列' };
  }

  const existingIds = {};
  const catNameById = {}, accNameById = {};
  categoryList.forEach(function (c) { catNameById[c.id] = c.name; });
  accountList.forEach(function (a) { accNameById[a.id] = a.name; });
  const existingKeys = {};
  existing.forEach(function (b) {
    existingIds[b.id] = true;
    // 判重统一用「名字」而不是 id：跨设备导入时 id 一定对不上
    existingKeys[billKey({
      date: b.date, time: b.time, type: b.type, amount: b.amount, note: b.note || '',
      category_id: catNameById[b.category_id] || '', account_id: accNameById[b.account_id] || '',
    })] = true;
  });

  const knownCat = {};
  categoryList.forEach(function (c) { knownCat[(c.type || 'expense') + '|' + c.name] = c; });
  const knownTag = {};
  tagList.forEach(function (t) { knownTag[(t.type || 'expense') + '|' + t.name] = t; });
  const knownAcc = {};
  accountList.forEach(function (a) { knownAcc[a.name] = a; });

  const seen = {};
  const records = [];
  const newCategories = [];
  const newTags = [];
  const newAccounts = [];
  const unknownAccounts = {};
  let duplicates = 0;
  const invalid = [];

  for (let i = head.index + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const raw = {
      date: cell(row, map.date),
      time: cell(row, map.time),
      type: cell(row, map.type),
      amount: cell(row, map.amount),
      category: cell(row, map.category),
      account: cell(row, map.account),
      tags: cell(row, map.tags),
      note: cell(row, map.note),
      id: cell(row, map.id),
    };
    const blank = ['date', 'time', 'type', 'amount', 'category', 'account', 'tags', 'note', 'id']
      .every(function (k) { return String(raw[k] == null ? '' : raw[k]).trim() === ''; });
    if (blank) continue;

    const date = parseDateCell(raw.date);
    const num = parseAmount(raw.amount);
    if (!date) {
      invalid.push({ row: i + 1, reason: '日期看不懂：' + String(raw.date).slice(0, 20) });
      continue;
    }
    if (num === null || num === 0) {
      invalid.push({ row: i + 1, reason: '金额无效：' + String(raw.amount).slice(0, 20) });
      continue;
    }

    const type = raw.type === '' && num < 0 ? 'expense' : parseType(raw.type);
    const fen = Math.round(Math.abs(num) * 100);
    if (fen <= 0 || fen > 100000000000) {
      invalid.push({ row: i + 1, reason: '金额超出范围' + String(raw.amount).slice(0, 20) });
      continue;
    }

    const time = parseTimeCell(raw.time) || '12:00';
    const catName = String(raw.category || '').trim();
    const accName = String(raw.account || '').trim();
    const note = String(raw.note || '').trim().slice(0, 60);
    const tagNames = String(raw.tags || '').split(SPLIT_TAGS).map(function (t) {
      return t.trim().replace(/^#/, '');
    }).filter(function (t) { return t && t.length <= 12; });

    const bill = { date: date, time: time, type: type, amount: fen, note: note, category_id: '', account_id: '' };
    const rec = {
      date: date, time: time, type: type, amount: fen, note: note,
      id: String(raw.id || '').trim(),
      categoryName: '',
      accountName: accName,
      tagNames: [],
    };

    if (catName) {
      const hit = knownCat[type + '|' + catName];
      rec.categoryName = catName;
      if (hit) bill.category_id = hit.id;
      else {
        const pending = newCategories.some(function (c) { return c.type === type && c.name === catName; });
        if (!pending) newCategories.push({ name: catName, type: type });
      }
    } else {
      const fallback = knownCat[type + '|其他'];
      rec.categoryName = fallback ? fallback.name : '其他';
      if (fallback) bill.category_id = fallback.id;
    }

    const acc = accName ? knownAcc[accName] : null;
    if (acc) {
      rec.accountName = acc.name;
      bill.account_id = acc.id;
    } else if (accName) {
      // 换手机恢复时账户名一定对不上：按名字补建，别把账单硬塞进「微信」
      rec.accountName = accName;
      if (!unknownAccounts[accName]) {
        unknownAccounts[accName] = 0;
        newAccounts.push({ name: accName });
      }
      unknownAccounts[accName] += 1;
    }

    rec.tagNames = tagNames.filter(function (name) {
      const hit = knownTag[type + '|' + name];
      if (hit) return true;
      const pending = newTags.some(function (t) { return t.type === type && t.name === name; });
      if (!pending) newTags.push({ name: name, type: type });
      return true;
    });

    const key = billKey({ date: date, time: time, type: type, amount: fen, note: note, category_id: rec.categoryName, account_id: rec.accountName });
    const isDup = (rec.id && existingIds[rec.id]) || existingKeys[key] || seen[key];
    if (isDup && options.skipDuplicates !== false) {
      duplicates += 1;
      continue;
    }
    seen[key] = true;
    records.push(rec);
  }

  const dates = records.map(function (r) { return r.date; }).sort();
  return {
    ok: true,
    records: records,
    total: records.length,
    duplicates: duplicates,
    invalid: invalid,
    newCategories: newCategories,
    newTags: newTags,
    newAccounts: newAccounts,
    unknownAccounts: Object.keys(unknownAccounts),
    start: dates[0] || '',
    end: dates[dates.length - 1] || '',
  };
}

function billKey(b) {
  return [b.date, b.time, b.type, b.amount, b.note || '', b.category_id || '', b.account_id || ''].join('|');
}

// 把导入计划落到 id：分类 / 标签按「类型 + 名称」找，账户找不到就用默认账户
function toBills(records, ctx) {
  const cats = {}, tags = {}, accs = {};
  (ctx.categories || []).forEach(function (c) { cats[(c.type || 'expense') + '|' + c.name] = c.id; });
  (ctx.tags || []).forEach(function (t) { tags[(t.type || 'expense') + '|' + t.name] = t.id; });
  (ctx.accounts || []).forEach(function (a) { accs[a.name] = a.id; });

  const fallbackCat = { expense: '', income: '' };
  (ctx.categories || []).forEach(function (c) {
    const t = c.type || 'expense';
    if (!fallbackCat[t] && c.name === '其他') fallbackCat[t] = c.id;
  });
  (ctx.categories || []).forEach(function (c) {
    const t = c.type || 'expense';
    if (!fallbackCat[t]) fallbackCat[t] = c.id;
  });

  const defaultAcc = (ctx.accounts && ctx.accounts[0] && ctx.accounts[0].id) || '';

  return records.map(function (r) {
    const type = r.type === 'income' ? 'income' : 'expense';
    return {
      type: type,
      amount: r.amount,
      category_id: cats[type + '|' + r.categoryName] || fallbackCat[type] || '',
      account_id: accs[r.accountName] || defaultAcc,
      tags: (r.tagNames || []).map(function (n) { return tags[type + '|' + n]; }).filter(Boolean),
      date: r.date,
      time: r.time,
      note: r.note,
      source: 'import',
    };
  }).filter(function (b) { return b.category_id && b.account_id; });
}

module.exports = {
  COLUMNS, RANGES,
  rangeStart, rangeLabel, inRange, buildRows, buildWorkbook, buildIntroRows,
  planImport, toBills, billKey, parseDateCell, parseTimeCell, parseAmount, parseType,
  serialToDate, serialToTime,
};
