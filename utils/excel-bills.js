// 账单 ⇄ Excel 的字段映射与导入解析。纯函数，不碰 wx 与 Storage：
// 页面上只负责选文件、写文件、把解析结果交给 store。
//
// 表头是契约：导出时按这里的 label 写，导入时按同一批 label 认列。
// 列顺序可以随便调，多余的列会被忽略，缺列按默认值补。

const F = require('./format');
const BT = require('./bill-time');
const XLSX = require('./xlsx');

// aliases 只影响导入识别，按优先级从高到低排列（「收/支」必须压过「交易类型」，
// 否则微信账单的收入会被全部记成支出）。label 与列数保持不变，导出格式不受影响。
const COLUMNS = [
  { key: 'date', label: '日期', width: 12, aliases: ['日期', 'date', '交易时间', '交易日期', '账单日期', '付款时间', '创建时间'] },
  { key: 'time', label: '时间', width: 9, aliases: ['时间', 'time', '交易时间', '付款时间', '具体时间'] },
  { key: 'type', label: '收支', width: 8, aliases: ['收支', '收/支', 'type', '收支类型', '收/支类型', '交易类型', '类型'] },
  { key: 'amount', label: '金额', width: 11, num: true, aliases: ['金额', '金额(元)', '金额（元）', 'amount', '钱', '实付金额', '交易金额', '收支金额', '发生额'] },
  { key: 'category', label: '分类', width: 13, aliases: ['分类', 'category', '交易分类', '消费分类', '账单分类'] },
  { key: 'account', label: '账户', width: 13, aliases: ['账户', '账户/来源', '来源', 'account', '支付方式', '收/付款方式', '付款方式', '交易渠道', '支付渠道'] },
  { key: 'tags', label: '标签', width: 22, aliases: ['标签', 'tags', 'tag'] },
  { key: 'note', label: '备注', width: 34, aliases: ['备注', 'note', '说明', '摘要', '商品说明', '交易对方', '商品名称', '商品', '收款方', '商户名称', '对方'] },
  { key: 'id', label: '记录ID', width: 26, aliases: ['记录id', 'id', '编号', '记录编号'] },
];

// 导出时固定按「文本格式」写出的列（索引对应 COLUMNS）：日期、时间、分类、账户、标签、备注、记录ID。
// 金额列（索引 3）必须保持数值 0.00，不能一起文本化，否则 Excel / WPS 里求和与排序会失效。
// 纯中文的列也一起锁定：备注里的长交易单号、纯数字的分类名、记录ID 都可能被 Excel 转成
// 科学计数法或日期，编辑一次就再也回不去。
const BILL_TEXT_COLS = [0, 1, 4, 5, 6, 7, 8];

// 导入专用列：交易单号。不写进导出表头，只用于和已 OCR 记过的账单判重。
const TRADE_NO_ALIASES = ['交易单号', '交易订单号', '订单号', '商户单号', '商家订单号', '交易号', '流水号', 'trade_no'];

// 微信 / 支付宝导出的表头前常有若干说明行；这些词只用于识别来源，不作为数据列。
const SOURCE_HINTS = [
  { source: 'wechat', name: '微信支付', words: ['微信支付', '微信账单', '交易单号', '当前状态'] },
  { source: 'alipay', name: '支付宝', words: ['支付宝', '交易订单号', '商家订单号', '收/付款方式'] },
  { source: 'jd', name: '京东', words: ['京东', '京东金融'] },
  { source: 'bank', name: '银行流水', words: ['交易余额', '账户余额', '借方发生额', '贷方发生额'] },
  { source: 'fenli', name: '简易分厘记账自有格式', words: ['记录id'] },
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

// ---------- 引用已删除的显式占位 ----------
// 账单引用的分类 / 标签 / 账户被删掉后，导出绝不能写空字符串：空值在回导时会被
// 当成「没填」，于是被猜成「其他」分类、第一个账户，历史归属被悄悄改写。
// 这里写一个可读、可识别、又不会和真实名字冲突的占位：真实名字里不会带这个括号前缀。
const GONE_LABEL = { category: '分类', tag: '标签', account: '账户' };
const GONE_RE = /^（已删除(分类|标签|账户)(?:：([\s\S]*))?）$/;

function goneLabel(kind, name) {
  const label = GONE_LABEL[kind] || '引用';
  const n = String(name == null ? '' : name).trim();
  return '（已删除' + label + (n ? '：' + n : '') + '）';
}
// 识别占位。返回 { kind, name }，name 为空表示连当时的名字都没留下（真孤儿）。
function parseGone(text) {
  const m = GONE_RE.exec(String(text == null ? '' : text).trim());
  if (!m) return null;
  const kind = m[1] === '分类' ? 'category' : (m[1] === '账户' ? 'account' : 'tag');
  return { kind: kind, name: String(m[2] || '').trim() };
}
function isGone(text) { return !!parseGone(text); }

// 账单引用的失效清单：导出前跑一遍，写进「引用异常」页，也在结果弹层里报数。
// status: 'archived' 有当时的名字（历史可解释）/ 'orphan' 连名字都没有（需要人工处理）。
function missingRefs(bills, ctx) {
  const c = ctx || {};
  const cats = {}, accs = {}, tags = {};
  (c.categories || []).forEach(function (x) { cats[x.id] = x; });
  (c.accounts || []).forEach(function (x) { accs[x.id] = x; });
  (c.tags || []).forEach(function (x) { tags[x.id] = x; });
  const out = [];
  (bills || []).forEach(function (b) {
    if (!b || typeof b !== 'object') return;
    const base = { billId: b.id || '', date: b.date || '', note: b.note || '' };
    if (b.category_id && !cats[b.category_id]) {
      out.push(Object.assign({}, base, {
        kind: 'category', ref: b.category_id, name: b.category_name || '',
        status: b.category_name ? 'archived' : 'orphan',
      }));
    }
    if (b.account_id && !accs[b.account_id]) {
      out.push(Object.assign({}, base, {
        kind: 'account', ref: b.account_id, name: b.account_name || '',
        status: b.account_name ? 'archived' : 'orphan',
      }));
    }
    const names = Array.isArray(b.tag_names) ? b.tag_names : [];
    (b.tags || []).forEach(function (id, i) {
      if (!id || tags[id]) return;
      out.push(Object.assign({}, base, {
        kind: 'tag', ref: id, name: names[i] || '',
        status: names[i] ? 'archived' : 'orphan',
      }));
    });
  });
  return out;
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
    const cat = cats[b.category_id];
    const acc = accs[b.account_id];
    const tagNames = Array.isArray(b.tag_names) ? b.tag_names : [];
    // 标签逐个还原：实体还在用现名，被删了用当时的名字，都没有才留空占位。
    // 这里不能 .filter(Boolean)，否则一个标签被删就会让后面的位置整体错位。
    const tagsText = (b.tags || []).map(function (id, i) {
      const t = tags[id];
      if (t) return t.name;
      return goneLabel('tag', tagNames[i]);
    }).join('、');
    rows.push([
      b.date || '',
      // 库里 time 是完整时间戳；Excel「时间」列只写 HH:MM（文本），
      // 与说明页示例一致，也不会把日期再重复一遍。回导时按「日期」列补回完整戳。
      BT.clockOf(b.time) || '',
      b.type === 'income' ? '收入' : '支出',
      fmtMoney(b.amount),
      cat ? cat.name : goneLabel('category', b.category_name),
      acc ? acc.name : goneLabel('account', b.account_name),
      tagsText,
      b.note || '',
      b.id || '',
    ]);
  });
  return rows;
}

const MISSING_COLUMNS = [
  { label: '日期', width: 12 }, { label: '备注', width: 28 }, { label: '记录ID', width: 26 },
  { label: '引用类型', width: 10 }, { label: '原ID', width: 22 }, { label: '当时的名字', width: 16 },
  { label: '状态', width: 10 }, { label: '说明', width: 40 },
];

function buildMissingRefRows(list) {
  const rows = [MISSING_COLUMNS.map(function (c) { return c.label; })];
  (list || []).forEach(function (x) {
    const kindText = x.kind === 'category' ? '分类' : (x.kind === 'account' ? '账户' : '标签');
    rows.push([
      x.date, x.note, x.billId, kindText, x.ref, x.name || '',
      x.status === 'archived' ? '已归档' : '缺失',
      x.status === 'archived'
        ? '这项已被删除，账单保留当时的名字，导出与统计仍按当时的名字'
        : '这项已被删除且没有留下名字，请人工确认后重新指定',
    ]);
  });
  return rows;
}

// ---------- 导出筛选 ----------
// 条件之间是 AND；同一条件里的多选（分类 / 标签 / 账户）是 OR。
// 纯函数：页面把 UI 条件整理成 filters 传进来，计数与生成文件共用这一份，
// 保证「面板上显示多少笔」和「xlsx 里写多少行」永远不会不一致。
function boundFen(v) {
  if (v === '' || v === null || v === undefined) return null;
  // 先清符号再判空：Number('') === 0，用户只输入空格 / ¥ / 逗号时会被当成
  // 「上限 0 元」，于是所有正金额账单都被排除，预览与导出凭空变成 0 笔。
  const s = String(v).replace(/[,，¥￥\s元]/g, '');
  if (!s) return null;
  const n = Number(s);
  if (!isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

function isTransferBill(b) {
  return !!(b && (b.pair_id || b.source === 'transfer'));
}

function filterExportBills(bills, filters) {
  const f = filters || {};
  const start = f.start || '';
  const from = f.dateFrom || '';
  const to = f.dateTo || '';
  const catIds = f.categoryIds || [];
  const tagIds = f.tagIds || [];
  const accIds = f.accountIds || [];
  const kw = String(f.noteKeyword == null ? '' : f.noteKeyword).trim().toLowerCase();
  let lo = boundFen(f.minAmount);
  let hi = boundFen(f.maxAmount);
  // 上下限填反了自动对调，别悄悄筛出 0 笔
  if (lo !== null && hi !== null && lo > hi) { const t = lo; lo = hi; hi = t; }

  return (bills || []).filter(function (b) {
    const date = String(b.date || '');
    if (start && date < start) return false;
    if (from && date < from) return false;
    if (to && date > to) return false;
    if (f.type && b.type !== f.type) return false;
    if (f.excludeTransfer && isTransferBill(b)) return false;
    if (catIds.length && catIds.indexOf(b.category_id) < 0) return false;
    if (accIds.length && accIds.indexOf(b.account_id) < 0) return false;
    if (tagIds.length) {
      const own = b.tags || [];
      // 命中任一所选标签即可，和账单页的多选语义一致
      if (!tagIds.some(function (t) { return own.indexOf(t) >= 0; })) return false;
    }
    if (kw && String(b.note || '').toLowerCase().indexOf(kw) < 0) return false;
    const amount = Math.abs(Number(b.amount) || 0);
    if (lo !== null && amount < lo) return false;
    if (hi !== null && amount > hi) return false;
    return true;
  });
}

// 把生效条件写成人话：面板摘要、结果弹层、xlsx 说明页都用它
function describeExportFilters(filters, ctx) {
  const f = filters || {};
  const c = ctx || {};
  const namesOf = function (ids, list) {
    return (ids || []).map(function (id) {
      const x = (list || []).find(function (v) { return v.id === id; });
      return x ? x.name : '';
    }).filter(Boolean);
  };
  const parts = [];
  if (f.dateFrom || f.dateTo) parts.push('日期 ' + (f.dateFrom || '不限') + ' ~ ' + (f.dateTo || '不限'));
  if (f.type) parts.push(f.type === 'income' ? '仅收入' : '仅支出');
  // 分类 / 标签按收支分开写，避免出现「分类 餐饮/工资」这种把两套混在一起的摘要
  const byScope = function (ids, list, noun, sep) {
    const groups = { expense: [], income: [] };
    (ids || []).forEach(function (id) {
      const x = (list || []).find(function (v) { return v.id === id; });
      if (!x) return;
      const scope = x.type === 'income' ? 'income' : 'expense';
      groups[scope].push((noun === '标签' ? '#' : '') + x.name);
    });
    const out = [];
    if (groups.expense.length) out.push('支出' + noun + ' ' + groups.expense.join(sep));
    if (groups.income.length) out.push('收入' + noun + ' ' + groups.income.join(sep));
    return out;
  };
  byScope(f.categoryIds, c.categories, '分类', '/').forEach(function (p) { parts.push(p); });
  byScope(f.tagIds, c.tags, '标签', ' ').forEach(function (p) { parts.push(p); });
  const accs = namesOf(f.accountIds, c.accounts);
  if (accs.length) parts.push('账户 ' + accs.join('/'));
  const note = String(f.noteKeyword == null ? '' : f.noteKeyword).trim();
  if (note) parts.push('备注含「' + note + '」');
  const min = String(f.minAmount == null ? '' : f.minAmount).trim();
  const max = String(f.maxAmount == null ? '' : f.maxAmount).trim();
  if (min || max) parts.push('金额 ' + (min || '0') + ' ~ ' + (max || '不限') + ' 元');
  if (f.excludeTransfer) parts.push('不含账户间转账');
  return { count: parts.length, summary: parts.join(' · ') };
}

function buildIntroRows(filterText, stats) {
  const rows = [['字段', '说明', '示例']];
  const help = {
    date: ['账单日期，格式 YYYY-MM-DD；导入时会转成账单对应的日期格式；整列按文本导出，编辑不会变成日期', '2026-11-11'],
    time: ['24 小时制 HH:MM，可留空；导入时与「日期」列合并成账单的完整时间戳（YYYY-MM-DD HH:MM:SS）；整列按文本导出，编辑不会变成时间小数', '11:47'],
    type: ['只能填「支出」或「收入」', '支出'],
    amount: ['单位是元，最多两位小数；正数即可，「收支」列决定方向', '132.00'],
    category: ['分类名；不存在会按该行收支类型新建。「（已删除分类：…）」表示这一项已被删除，导入时会列为待人工处理，不会猜成「其他」', '餐饮'],
    account: ['账户名；不存在的会按这个名字新建。「（已删除账户：…）」的行会列为待人工处理，不会塞进默认账户', '微信'],
    tags: ['多个标签用顿号、逗号或空格分隔；不存在会自动新建。「（已删除标签：…）」会跳过这一项', '聚餐、必要'],
    note: ['备注，最长 60 字', '拼多多 4500000546'],
    id: ['本程序生成的编号，导入时用来跳过重复；可以留空', 'bill_m3k2…'],
  };
  COLUMNS.forEach(function (c) {
    const h = help[c.key] || ['', ''];
    rows.push([c.label, h[0], h[1]]);
  });
  rows.push(['', '', '']);
  if (filterText) rows.push(['本次导出条件', filterText, '']);
  const s = stats || {};
  if (s.archivedCount || s.orphanCount) {
    const bits = [];
    if (s.archivedCount) {
      bits.push('有 ' + s.archivedCount + ' 处引用的分类/标签/账户已被删除，账单仍保留当时的名字（详见「引用异常」页），这些账单不会丢信息');
    }
    if (s.orphanCount) {
      bits.push('另有 ' + s.orphanCount + ' 处连当时的名字都没有，已标成「缺失」，需要人工处理');
    }
    rows.push(['引用状态', bits.join('；') + '。', '']);
  }
  rows.push(['导入说明', '「管理 → 导入 Excel」选择本文件即可。表头名不要改，列顺序可以调整，多余列会被忽略。', '']);
  rows.push(['日期与时间格式', '「日期」「时间」等文本列已设为文本格式：在 Excel / WPS 里编辑、重新输入或补填，不会把 2026-11-14 变成 2026/11/13、把 11:47 变成小数，同一列不会混排。WPS / Excel 会在文本格式的数字单元格左上角显示三角提示，属正常现象，不影响导入。若要按日期做公式计算，请自行把列格式改成「日期」；本程序回导时文本与日期序列号两种写法都能识别。', '']);
  rows.push(['导入时可识别的写法', '日期：YYYY-MM-DD、YYYY/MM/DD、YYYY年M月D日、M/D/YYYY、8 位连写 20261114、Excel 日期序列号（含带小数的日期+时间）；时间：HH:MM、HH:MM:SS、点号写法 10.00 / 9.05、纯整点 10、完整时间戳、Excel 时间小数 / 日期序列号、09时51分、0951、上午/下午与 AM/PM、全角数字与冒号、单元格带引号。全部统一转成账单的 YYYY-MM-DD + HH:MM 口径。时间建议写成 10:00 这种 HH:MM；留空或写了看不懂的内容会暂按 12:00 补，导入预览会列出具体行号与原值，请改成 HH:MM 后重新导入。收支值也支持英文 INCOME / credit；Mac Excel 的 1904 日期系统会自动识别，无需手动换算。', '']);
  rows.push(['重复判定', '默认「智能去重」：记录ID / 交易单号命中即跳过；只靠内容相同的，按本机已有的条数逐笔抵扣，多出来的仍按新记录导入（同日多笔相同消费不会被误吞）。内容键里的日期时间统一按 YYYY-MM-DD + HH:MM 比对，秒的差异与「完整时间戳 / 纯 HH:MM」的写法差异不影响判重。记录ID 相同但日期 / 金额 / 收支不同的行会被跳过并标为冲突，不覆盖已有账单。导入预览里可切换「仅按ID」或「全部导入」。', '']);
  return rows;
}

function buildWorkbook(bills, ctx, opts) {
  const options = opts || {};
  const rows = buildRows(bills, ctx, options);
  // 页面可以先把引用清单算好传进来，避免同一份扫描跑两遍。
  const refs = options.refs || missingRefs(bills, ctx);
  const archivedCount = refs.filter(function (x) { return x.status === 'archived'; }).length;
  const orphanCount = refs.length - archivedCount;
  const sheets = [
    {
      name: '账单',
      rows: rows,
      widths: COLUMNS.map(function (c) { return c.width; }),
      boldRows: [0],
      numCols: [3],
      textCols: BILL_TEXT_COLS,
    },
    {
      name: '说明',
      rows: buildIntroRows(options.filterText, { archivedCount: archivedCount, orphanCount: orphanCount }),
      widths: [12, 62, 24],
      boldRows: [0],
      filter: false,
      // 示例列里有 2026-11-11 / 11:47 / 132.00，也会被 Excel 重新解析
      textCols: [0, 1, 2],
    },
  ];
  // 只在真的有失效引用时才加这一页，正常账本导出的文件结构保持不变。
  if (refs.length) {
    sheets.push({
      name: '引用异常',
      rows: buildMissingRefRows(refs),
      widths: MISSING_COLUMNS.map(function (c) { return c.width; }),
      boldRows: [0],
      filter: false,
      // 第一列是账单日期，原ID / 记录ID 也可能看起来像数字
      textCols: MISSING_COLUMNS.map(function (c, i) { return i; }),
    });
  }
  return XLSX.buildXlsx(sheets);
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

function serialToDate(serial, opts) {
  // 只取整数天：WPS 把日期列编辑成「日期+时间」时会写成 46340.490972，
  // 若连小数一起乘，四舍五入后可能把日期推到第二天。
  // 1904 体系（Mac Excel 默认）的序列号比 1900 体系少 1462 天，先补齐再换算。
  let n = Math.floor(Number(serial));
  if (opts && opts.date1904) n += 1462;
  if (!isFinite(n)) return '';
  const ms = Math.round((n - 25569) * 86400000);
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  const y = d.getUTCFullYear();
  if (y < 1970 || y > 2100) return '';
  return y + '-' + F.pad(d.getUTCMonth() + 1) + '-' + F.pad(d.getUTCDate());
}

function serialToTime(serial) {
  const frac = Number(serial) - Math.floor(Number(serial));
  if (!isFinite(frac) || frac <= 0) return '';
  let minutes = Math.round(frac * 1440);
  if (minutes >= 1440) minutes = 1439;
  return F.pad(Math.floor(minutes / 60)) + ':' + F.pad(minutes % 60);
}

function parseDateCell(v, opts) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && isFinite(v)) {
    // 数字格式的 20261114 是「年月日」而不是序列号：Excel 把它存成数值时
    // serialToDate 会算出公元 5 万年，导入直接判成非法日期。
    const n = Math.floor(v);
    if (n === v && n >= 19000101 && n <= 21001231) {
      const ds = String(n);
      return buildDate(ds.slice(0, 4), ds.slice(4, 6), ds.slice(6, 8));
    }
    if (v > 1000) return serialToDate(v, opts);
    return '';
  }
  // 引号 / 全角 / 空格统一去掉，否则 Excel 里看着一样的值会解析失败。
  const s = BT.ascii(v);
  if (!s) return '';
  if (/^\d{5}(?:\.\d+)?$/.test(s)) return serialToDate(Number(s), opts);   // Excel 日期序列号
  if (/^\d{8}$/.test(s)) return buildDate(s.slice(0, 4), s.slice(4, 6), s.slice(6, 8)); // 20261114
  // YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD / YYYY年M月D日，
  // 后面带 ISO 时间戳（2026-11-14T09:51:00）时只取日期部分。
  let m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(s);
  if (m) return buildDate(m[1], m[2], m[3]);
  // M/D/YYYY；首位大于 12 时按 D/M/YYYY 处理（14/11/2026）。
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a > 12 && b <= 12 ? buildDate(m[3], b, a) : buildDate(m[3], a, b);
  }
  return '';
}

// 时间一律交给统一口径：完整时间戳、HH:MM、Excel 小数 / 序列号、中文时分、
// 12 小时制、全角、引号都能还原成 HH:MM；无法识别返回空，由调用方兜底。
function parseTimeCell(v) {
  return BT.clockOf(v);
}

function parseAmount(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  // 中文账单常见：¥1,234.00、"1,234.00"、1,234.00元、(1,234.00)
  let s = String(v).replace(/["'“”‘’]/g, '').replace(/[¥￥,\s元]/g, '');
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s);
  s = s.replace(/[()（）]/g, '');
  const n = Number(s);
  if (!isFinite(n)) return null;
  return neg ? -Math.abs(n) : n;
}

function parseType(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (/收入|入账|收\s*\+|^\+|income|credit|^收$/.test(s)) return 'income';
  return 'expense';
}

// 「收/支」列里不是真收支的行：直接导入会虚增收入 / 支出。
// 不计收支 / 转账 / 充值提现默认跳过；退款单独计数并标红提示，不静默记成收入。
const NON_FLOW = /不计收支|不计入|资金转移|转账|充值|提现|冻结|解冻/;
const REFUND = /退款|退回|已退/;
function flowKind(v) {
  const s = String(v == null ? '' : v).trim();
  if (NON_FLOW.test(s)) return 'skip';
  if (REFUND.test(s)) return 'refund';
  return 'flow';
}
function extractTradeNos(text) {
  return String(text || '').match(/\d{15,}/g) || [];
}
// 判重两侧的口径要一致：本机账单只有 note，extractTradeNos 抠出的是纯数字片段；
// 「交易单号」列却常是带字母前缀的完整串（XP2526…）。只用整串去查会漏判重，
// 于是 OCR 记过的账再导一次就变成两笔。这里把完整串 + 数字片段都列成候选键。
function tradeNoKeys(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return [];
  const keys = [s];
  extractTradeNos(s).forEach(function (n) { if (keys.indexOf(n) < 0) keys.push(n); });
  const digits = s.replace(/[^0-9]/g, '');
  if (digits.length >= 15 && keys.indexOf(digits) < 0) keys.push(digits);
  return keys;
}

const SPLIT_TAGS = /[#、,，;；/\\|\s]+/;

// 中文账单表头前常有若干说明行，最多向下找 20 行；顺带识别账单来源。
function findHeader(rows) {
  const limit = Math.min(rows.length, 20);
  for (let i = 0; i < limit; i++) {
    const row = rows[i] || [];
    const labels = row.map(normLabel);
    const hits = labels.filter(function (l) {
      return COLUMNS.some(function (c) { return c.aliases.indexOf(l) >= 0; });
    });
    if (hits.length < 3) continue;
    const scan = normLabel(rows.slice(0, i + 1).map(function (r) { return (r || []).join(' '); }).join(' '));
    let source = 'generic', sourceName = '通用表格';
    for (let j = 0; j < SOURCE_HINTS.length; j++) {
      const h = SOURCE_HINTS[j];
      if (h.words.some(function (w) { return scan.indexOf(normLabel(w)) >= 0; })) {
        source = h.source; sourceName = h.name; break;
      }
    }
    return {
      index: i, labels: labels,
      rawLabels: row.map(function (x) { return String(x == null ? '' : x).trim(); }),
      skippedRows: i, source: source, sourceName: sourceName,
    };
  }
  return null;
}

// aliases 按优先级从高到低命中，避免「交易类型」抢在「收/支」前面。
function mapColumns(labels) {
  const map = {};
  COLUMNS.forEach(function (c) {
    let idx = labels.indexOf(normLabel(c.label));
    if (idx < 0) {
      for (let a = 0; a < c.aliases.length && idx < 0; a++) {
        idx = labels.indexOf(normLabel(c.aliases[a]));
      }
    }
    if (idx >= 0) map[c.key] = idx;
  });
  return map;
}
function tradeNoIndex(labels) {
  for (let a = 0; a < TRADE_NO_ALIASES.length; a++) {
    const i = labels.indexOf(normLabel(TRADE_NO_ALIASES[a]));
    if (i >= 0) return i;
  }
  return -1;
}

function cell(row, idx) {
  if (idx === undefined || idx === null || idx < 0) return '';
  const v = row[idx];
  return v === undefined || v === null ? '' : v;
}

// 分隔符不能只看总数量：Excel 复制的 TSV 备注里常有逗号，逗号一多就会被判成
// CSV，整行挤进一列。这里按「每行（引号外）的分隔符数是否一致」判断：
// TSV 的制表符每行都等于列数-1，CSV 的逗号同样稳定；都不稳定时才比总数。
function pickDelimiter(src) {
  const counts = { '\t': [], ',': [] };
  let quoted = false, tab = 0, comma = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') i++; else quoted = false;
      }
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === '\t') tab++;
    else if (ch === ',') comma++;
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      counts['\t'].push(tab);
      counts[','].push(comma);
      tab = 0; comma = 0;
    }
  }
  counts['\t'].push(tab);
  counts[','].push(comma);
  const stable = function (arr) {
    const nz = arr.filter(function (n) { return n > 0; });
    return nz.length > 0 && nz.every(function (n) { return n === nz[0]; });
  };
  if (stable(counts['\t'])) return '\t';
  if (stable(counts[','])) return ',';
  const sum = function (arr) { return arr.reduce(function (s, n) { return s + n; }, 0); };
  return sum(counts[',']) > sum(counts['\t']) ? ',' : '\t';
}

// 从 Excel / WPS 里直接复制单元格区域得到的文本（TSV），或从 CSV 文本粘贴（逗号）。
// 这是「从聊天选文件」之外的兜底通道：PC 端小程序 chooseMessageFile 可能无任何回调。
// Excel 复制含制表符 / 换行 / 双引号的单元格时会用 "..." 包裹，内部 "" 表示一个引号。
function parseClipboardRows(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  if (!src.trim()) return [];
  const sep = pickDelimiter(src);
  const rows = [];
  let row = [], buf = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { buf += '"'; i++; } else quoted = false;
      } else buf += ch;
      continue;
    }
    if (ch === '"' && buf === '') { quoted = true; continue; }
    if (ch === sep) { row.push(buf); buf = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(buf); rows.push(row); row = []; buf = '';
      continue;
    }
    buf += ch;
  }
  row.push(buf);
  rows.push(row);
  while (rows.length && rows[rows.length - 1].every(function (c) { return String(c).trim() === ''; })) rows.pop();
  return rows;
}

/**
 * 解析 Excel 行，做校验与去重，返回可预览的导入计划。
 * ctx: { categories, accounts, tags, bills }
 * opts: { skipDuplicates, duplicateMode: 'smart'|'id'|'off', date1904 }
 */
function planImport(rows, ctx, opts) {
  const options = opts || {};
  // 重复处理策略（参考 bea / Firefly III / Actual 的分级判重）：
  //   smart（默认）= 稳定 ID / 交易单号精确跳过；只靠内容键命中的，按本机已有的「条数」
  //                  逐笔抵扣，多出来的仍导入（同日两杯同价咖啡是合法的两笔账）。
  //   id           = 只认稳定 ID / 交易单号，内容相同的一律当新记录（bea 的 include 语义）。
  //   off          = 完全关闭去重（Firefly III 的 "import anyway"）。
  // skipDuplicates: false 是旧参数，等价于 off，保留兼容。
  const duplicateMode = options.duplicateMode || (options.skipDuplicates === false ? 'off' : 'smart');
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
  const tradeIdx = tradeNoIndex(head.labels);
  // 中文账单的「备注」列常整列为空，真正的商户名在「交易对方 / 商品说明」列。
  if (map.note !== undefined) {
    const hasNote = rows.slice(head.index + 1).some(function (r) {
      return String(cell(r, map.note) || '').trim() !== '';
    });
    if (!hasNote) {
      const alt = ['交易对方', '商品说明', '商品名称', '商品', '收款方', '商户名称'];
      for (let a = 0; a < alt.length; a++) {
        const at = head.labels.indexOf(normLabel(alt[a]));
        if (at >= 0) { map.note = at; break; }
      }
    }
  }
  const mappingText = Object.keys(map).map(function (k) {
    const col = COLUMNS.filter(function (c) { return c.key === k; })[0];
    return (col ? col.label : k) + '←' + (head.rawLabels[map[k]] || '?');
  }).join(' · ');

  const existingIds = {};
  const existingById = {};
  const existingNos = {};
  const catNameById = {}, accNameById = {};
  categoryList.forEach(function (c) { catNameById[c.id] = c.name; });
  accountList.forEach(function (a) { accNameById[a.id] = a.name; });
  // 内容键存「条数」而不是布尔：本机有 2 笔同内容账、文件里有 3 笔时只该跳过 2 笔，
  // 第 3 笔是真实的新消费。布尔值会把同内容的行一把全吞（开源项目里典型的 false positive）。
  const existingKeyCounts = {};
  // 忽略时间的「疑似同一笔」索引：只记本机 12:00（含空时间被兜底）的账单。
  // 修好时间写法后重导同一份文件，旧的那笔 12:00 不会因为内容键不同被判重，
  // 直接导入会多出一笔；这里把它识别出来，在预览里提醒用户先删旧记录。
  const existingNoonKeys = {};
  existing.forEach(function (b) {
    if (b.id) { existingIds[b.id] = true; existingById[b.id] = b; }
    extractTradeNos(b.note || '').forEach(function (no) { existingNos[no] = true; });
    const catNm = catNameById[b.category_id] || (b.category_name ? goneLabel('category', b.category_name) : '');
    const accNm = accNameById[b.account_id] || (b.account_name ? goneLabel('account', b.account_name) : '');
    // 判重统一用「名字」而不是 id：跨设备导入时 id 一定对不上。
    // 名字也查不到（分类/账户已被删除）时用导出时那套占位文案，保证和导出行同口径，
    // 否则孤儿账单每次重导都会被当成新记录再写一遍。
    const k = billKey({
      date: b.date, time: b.time, type: b.type, amount: b.amount, note: b.note || '',
      category_id: catNm, account_id: accNm,
    });
    existingKeyCounts[k] = (existingKeyCounts[k] || 0) + 1;
    if ((BT.clockOf(b.time) || '12:00') === '12:00') {
      existingNoonKeys[[b.date, b.type, b.amount, b.note || '', catNm, accNm].join('|')] = true;
    }
  });

  const knownCat = {};
  categoryList.forEach(function (c) { knownCat[(c.type || 'expense') + '|' + c.name] = c; });
  const knownTag = {};
  tagList.forEach(function (t) { knownTag[(t.type || 'expense') + '|' + t.name] = t; });
  const knownAcc = {};
  accountList.forEach(function (a) { knownAcc[a.name] = a; });

  const seenKeyCounts = {};  // 本文件里每个内容键已经出现到第几笔
  const seenIds = {};
  const seenNos = {};
  const duplicateRows = [];  // 重复明细：让用户在预览里自查有没有误判
  const duplicateReasons = { id: 0, tradeNo: 0, content: 0 };
  const conflicts = [];
  let possibleKept = 0;      // 与已有账单内容相同、但按条数抵扣完仍保留导入的笔数
  let skippedNonFlow = 0;
  const refundRows = [];
  const records = [];
  const newCategories = [];
  const newTags = [];
  const newAccounts = [];
  const unknownAccounts = {};
  // 需要人工处理的行走这里，绝不「猜一个默认值」静默写库。
  const needsReview = [];
  // 没填分类 / 账户的行仍然要导入，但要在预览里如实报数，不能悄悄塞进「其他」。
  let defaultedCategory = 0;
  let defaultedAccount = 0;
  let goneTags = 0;
  const defAccName = (accountList[0] && accountList[0].name) || '';
  let duplicates = 0;
  const invalid = [];
  // 时间没解析出来时导入层会补 12:00。以前这是完全静默的，用户填了「10.00」
  // 却看到账本记成 12:00，根本无从排查；这里把行号与原值留下来交给预览页报出来。
  const timeUnknownRows = [];
  let timeBlank = 0;
  const timeSuspects = [];   // 与本机 12:00 旧记录只差时间的疑似同一笔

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

    const flow = flowKind(raw.type);
    if (flow === 'skip') { skippedNonFlow += 1; continue; }
    if (flow === 'refund') {
      refundRows.push({ row: i + 1, note: String(raw.note || '').slice(0, 24) });
      continue;
    }
    const tradeNo = tradeIdx >= 0 ? String(cell(row, tradeIdx) || '').trim() : '';
    const tradeKeys = tradeNoKeys(tradeNo);

    const date = parseDateCell(raw.date, options);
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

    const rawTimeText = String(raw.time == null ? '' : raw.time).trim();
    const parsedTime = parseTimeCell(raw.time);
    const time = parsedTime || '12:00';
    const catName = String(raw.category || '').trim();
    const accName = String(raw.account || '').trim();
    const note = String(raw.note || '').trim().slice(0, 60);

    // 导出时写下的「（已删除分类：…）」这类占位：说明这项在源账本里已经被删除。
    // 这种情况不能猜——猜成「其他」就等于替用户改了历史归属，所以整行列为待人工处理。
    const catGone = catName ? parseGone(catName) : null;
    if (catGone) {
      needsReview.push({
        row: i + 1, kind: 'category', name: catGone.name,
        reason: catGone.name
          ? '分类「' + catGone.name + '」在原账本里已被删除，请先决定这笔账归到哪个分类'
          : '这一行的分类已被删除且没有留下名字，请重新指定',
      });
      continue;
    }
    const accGone = accName ? parseGone(accName) : null;
    if (accGone) {
      needsReview.push({
        row: i + 1, kind: 'account', name: accGone.name,
        reason: accGone.name
          ? '账户「' + accGone.name + '」在原账本里已被删除，请先决定这笔账记在哪个账户'
          : '这一行的账户已被删除且没有留下名字，请重新指定',
      });
      continue;
    }

    const rawTagNames = String(raw.tags || '').split(SPLIT_TAGS).map(function (t) {
      return t.trim().replace(/^#/, '');
    }).filter(function (t) { return t && t.length <= 12; });
    // 标签被删了不影响这笔账本身：跳过这一项、保留其余，但要在预览里报数。
    const tagNames = rawTagNames.filter(function (name) {
      if (!parseGone(name)) return true;
      goneTags += 1;
      return false;
    });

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
      // 没填分类：落到「其他」，但要计数，预览里会明确写「N 笔没有分类，记入其他」。
      defaultedCategory += 1;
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
    } else {
      // 没填账户：用第一个账户兜底，但记账名字写成它的名字，判重键才能和已有账单对齐。
      defaultedAccount += 1;
      rec.accountName = defAccName;
    }

    rec.tagNames = tagNames.filter(function (name) {
      const hit = knownTag[type + '|' + name];
      if (hit) return true;
      const pending = newTags.some(function (t) { return t.type === type && t.name === name; });
      if (!pending) newTags.push({ name: name, type: type });
      return true;
    });

    const key = billKey({ date: date, time: time, type: type, amount: fen, note: note, category_id: rec.categoryName, account_id: rec.accountName });
    const idHit = !!(rec.id && (existingIds[rec.id] || seenIds[rec.id]));
    const noHit = tradeKeys.some(function (k) { return !!(existingNos[k] || seenNos[k]); });
    const existingCount = existingKeyCounts[key] || 0;
    const seenCount = seenKeyCounts[key] || 0;
    const contentHit = existingCount > 0 && seenCount < existingCount;

    // 稳定 ID 命中、但日期 / 金额 / 收支与本机账单不一样 = 冲突（bea 的 conflict）：
    // 不覆盖已有账单，也不静默当成普通重复，单独报出来让用户决定。
    const old = rec.id ? existingById[rec.id] : null;
    if (old && (old.date !== date || Math.abs(Number(old.amount) || 0) !== fen || old.type !== type)) {
      conflicts.push({
        row: i + 1, id: rec.id,
        oldDate: old.date || '', oldAmount: fmtMoney(old.amount || 0),
        newDate: date, newAmount: fmtMoney(fen),
      });
    }

    let dupReason = '';
    if (duplicateMode !== 'off') {
      if (idHit) dupReason = '记录ID';
      else if (noHit) dupReason = '交易单号';
      else if (contentHit && duplicateMode === 'smart') dupReason = '内容相同';
    }
    if (dupReason) {
      duplicates += 1;
      if (dupReason === '记录ID') duplicateReasons.id += 1;
      else if (dupReason === '交易单号') duplicateReasons.tradeNo += 1;
      else duplicateReasons.content += 1;
      if (duplicateRows.length < 50) {
        duplicateRows.push({ row: i + 1, date: date, amount: fen, note: note, reason: dupReason });
      }
    } else {
      if (existingCount > 0 && duplicateMode !== 'off') possibleKept += 1;
      records.push(rec);
      // 只统计真正会写库的行：被判重 / 待人工处理跳过的不算，免得报出 phantom 警告。
      if (!parsedTime) {
        if (rawTimeText) timeUnknownRows.push({ row: i + 1, value: rawTimeText.slice(0, 20) });
        else timeBlank += 1;
      }
      // 只差时间、其余完全一致，且本机那条是 12:00：多半是以前时间没看懂被兜底写坏的。
      const noonKey = [date, type, fen, note, rec.categoryName, rec.accountName].join('|');
      if (time !== '12:00' && existingNoonKeys[noonKey]) {
        timeSuspects.push({ row: i + 1, date: date, note: note, clock: time });
      }
    }
    // 跳过与否都占用一个「内容键」名额，这样同文件里多出来的相同行会被导入。
    seenKeyCounts[key] = seenCount + 1;
    if (rec.id) seenIds[rec.id] = true;
    tradeKeys.forEach(function (k) { seenNos[k] = true; });
  }

  const dates = records.map(function (r) { return r.date; }).sort();
  return {
    ok: true,
    records: records,
    total: records.length,
    duplicates: duplicates,
    // 判重报告：原因分布 + 明细 + 冲突 + 疑似但保留的笔数，预览页靠它解释「为什么没导入」
    duplicateMode: duplicateMode,
    duplicateReasons: duplicateReasons,
    duplicateRows: duplicateRows.slice(0, 12),
    duplicateRowCount: duplicateRows.length,
    conflicts: conflicts.slice(0, 5),
    conflictCount: conflicts.length,
    possibleKept: possibleKept,
    invalid: invalid,
    newCategories: newCategories,
    newTags: newTags,
    newAccounts: newAccounts,
    unknownAccounts: Object.keys(unknownAccounts),
    // 列映射预览向导用的元信息：来源、表头行、跳过的说明行与列对应关系。
    source: head.source, sourceName: head.sourceName,
    headerIndex: head.index, skippedRows: head.skippedRows,
    mappingText: mappingText, hasTradeNo: tradeIdx >= 0,
    skippedNonFlow: skippedNonFlow,
    refundRows: refundRows.slice(0, 5), refundCount: refundRows.length,
    // 需要人工处理的引用（分类/账户已被删除）：这些行不会被写库，也不猜默认值。
    needsReview: needsReview,
    needsReviewCount: needsReview.length,
    // 兜底计数的透明化：没填分类 / 账户、标签已删除，都要在预览里说清楚。
    defaultedCategory: defaultedCategory,
    defaultedAccount: defaultedAccount,
    defaultAccountName: defAccName,
    goneTags: goneTags,
    // 时间兜底透明化：填了但看不懂的行要带原值，空时间的行只报数。
    timeUnknownRows: timeUnknownRows.slice(0, 12),
    timeUnknownCount: timeUnknownRows.length,
    timeBlank: timeBlank,
    timeSuspects: timeSuspects.slice(0, 5),
    timeSuspectCount: timeSuspects.length,
    start: dates[0] || '',
    end: dates[dates.length - 1] || '',
  };
}

function billKey(b) {
  // 时间只比 HH:MM：库里是完整时间戳、导入行是 HH:MM、老数据可能只有 HH:MM，
  // 不归一的话同一笔账的内容键永远对不上，重导会被当成新记录。
  // 空时间按 12:00 计，与 planImport 的缺省口径一致。
  return [b.date, BT.clockOf(b.time) || '12:00', b.type, b.amount,
    b.note || '', b.category_id || '', b.account_id || ''].join('|');
}

// 把导入计划落到 id：分类 / 标签按「类型 + 名称」找，账户按名字找。
// 账户找不到时回落到第一个账户——这条路径的触发次数由 planImport 的
// defaultedAccount 统计并在预览里报出来，不是静默兜底。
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
      // 写库必须是完整时间戳（YYYY-MM-DD HH:MM:SS），否则账单页 / 统计页
      // 用 F.toDate('09:51') 会得到 Invalid Date，界面显示 NaN:NaN。
      time: BT.stampOf(r.date, r.time, '12:00'),
      note: r.note,
      source: 'import',
    };
  }).filter(function (b) { return b.category_id && b.account_id; });
}

module.exports = {
  COLUMNS, RANGES,
  rangeStart, rangeLabel, inRange, buildRows, buildWorkbook, buildIntroRows,
  missingRefs, buildMissingRefRows, goneLabel, parseGone, isGone,
  filterExportBills, describeExportFilters, isTransferBill,
  planImport, parseClipboardRows, toBills, billKey, parseDateCell, parseTimeCell, parseAmount, parseType,
  serialToDate, serialToTime, flowKind, extractTradeNos, tradeNoKeys, tradeNoIndex,
  TRADE_NO_ALIASES, SOURCE_HINTS,
};
