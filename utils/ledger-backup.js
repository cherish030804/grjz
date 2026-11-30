// 简账本「完整备份」：一册多表工作簿 + 同口径的 JSON。
//
// 设计边界（别打破）：
//   * 备份 = 整本账（账户 / 分类 / 标签 / 预算 / 账单 / 规则 / 模板 / 周期账单），
//     和「导出账单」不是一回事：导出只出账单，带筛选，用来交给别人或存档核对。
//   * 恢复走 replace 语义（整本覆盖当前账本），写前一定先打撤销检查点，
//     出问题能「撤销上一步」退回；导入（Excel 账单）才走 merge / 新建账本。
//   * 一张表对应一类数据，第 1 行是表头，列名即字段名（见 SPECS）。
//     恢复时按表头名找列，因此列的先后顺序可以变，但表头文字不能改。
//   * 字段值一律按原样写（'expense' 就写 expense，不翻成「支出」）：
//     备份的第一职责是能原样还原，翻译会让往返变成有损。
const F = require('./format');
const XLSX = require('./xlsx');
const S = require('./store');

const PREFIX = '分厘备份_';
const SHEET = {
  info: '备份说明',
  accounts: '账户',
  categories: '分类',
  tags: '标签',
  budgets: '预算',
  bills: '账单',
  rules: '规则',
  templates: '模板',
  recurring: '周期账单',
};
// 缺任何一页都说明这不是本应用的完整备份，直接拒绝，不要"尽力解析"出半本账。
const REQUIRED = [SHEET.accounts, SHEET.categories, SHEET.tags, SHEET.bills];

// t: s=文本 n=数字 b=是/否
const SPECS = {
  accounts: {
    sheet: SHEET.accounts,
    key: 'accounts',
    widths: [26, 18, 12, 16, 8, 22],
    cols: [
      { h: '账户ID', k: 'id', t: 's' },
      { h: '账户名称', k: 'name', t: 's' },
      { h: '类型', k: 'type', t: 's' },
      { h: '初始余额(元)', k: 'initial_balance', t: 'n', unit: 'yuan' },
      { h: '排序', k: 'sort', t: 'n' },
      { h: '创建时间', k: 'created_at', t: 's' },
    ],
  },
  categories: {
    sheet: SHEET.categories,
    key: 'categories',
    widths: [26, 18, 12, 10, 8, 12, 12, 22],
    cols: [
      { h: '分类ID', k: 'id', t: 's' },
      { h: '分类名称', k: 'name', t: 's' },
      { h: '收支', k: 'type', t: 's' },
      { h: '图标', k: 'icon', t: 's' },
      { h: '排序', k: 'sort', t: 'n' },
      { h: '预算(元)', k: 'budget', t: 'n', unit: 'yuan' },
      { h: '默认分类', k: 'is_default', t: 'b' },
      { h: '状态', k: 'status', t: 's' },
      { h: '创建时间', k: 'created_at', t: 's' },
    ],
  },
  tags: {
    sheet: SHEET.tags,
    key: 'tags',
    widths: [26, 18, 12, 12, 22, 22],
    cols: [
      { h: '标签ID', k: 'id', t: 's' },
      { h: '标签名称', k: 'name', t: 's' },
      { h: '收支', k: 'type', t: 's' },
      { h: '使用次数', k: 'use_count', t: 'n' },
      { h: '最近使用', k: 'last_used_at', t: 's' },
      { h: '创建时间', k: 'created_at', t: 's' },
    ],
  },
  budgets: {
    sheet: SHEET.budgets,
    key: 'budgets',
    widths: [12, 16, 56, 10],
    cols: [
      { h: '月份', k: 'month', t: 's' },
      { h: '总预算(元)', k: 'total_budget', t: 'n', unit: 'yuan' },
      { h: '分类预算', k: 'category_budgets', t: 'kv' },
      { h: '结转', k: 'carry_over', t: 'b' },
    ],
  },
  bills: {
    sheet: SHEET.bills,
    key: 'bills',
    widths: [26, 12, 22, 12, 14, 26, 18, 26, 18, 30, 32, 14, 24, 22, 22, 22],
    cols: [
      { h: '记录ID', k: 'id', t: 's' },
      { h: '日期', k: 'date', t: 's' },
      { h: '时间', k: 'time', t: 's' },
      { h: '收支', k: 'type', t: 's' },
      { h: '金额(元)', k: 'amount', t: 'n', unit: 'yuan' },
      { h: '分类ID', k: 'category_id', t: 's' },
      { h: '分类名称', k: 'category_name', t: 's' },
      { h: '账户ID', k: 'account_id', t: 's' },
      { h: '账户名称', k: 'account_name', t: 's' },
      { h: '标签ID', k: 'tags', t: 'list' },
      { h: '备注', k: 'note', t: 's' },
      { h: '来源', k: 'source', t: 's' },
      { h: '转账配对', k: 'pair_id', t: 's' },
      { h: '周期订阅', k: 'recurring_id', t: 's' },
      { h: '创建时间', k: 'created_at', t: 's' },
      { h: '更新时间', k: 'updated_at', t: 's' },
    ],
  },
  rules: {
    sheet: SHEET.rules,
    key: 'rules',
    widths: [24, 18, 14, 12, 26, 26, 28, 20, 10, 10, 12, 22],
    cols: [
      { h: '规则ID', k: 'id', t: 's' },
      { h: '关键词', k: 'keyword', t: 's' },
      { h: '匹配方式', k: 'match', t: 's' },
      { h: '收支', k: 'type', t: 's' },
      { h: '分类ID', k: 'category_id', t: 's' },
      { h: '账户ID', k: 'account_id', t: 's' },
      { h: '标签ID', k: 'tag_ids', t: 'list' },
      { h: '备注改名', k: 'note_rename', t: 's' },
      { h: '优先级', k: 'priority', t: 'n' },
      { h: '启用', k: 'enabled', t: 'b' },
      { h: '命中次数', k: 'hit_count', t: 'n' },
      { h: '创建时间', k: 'created_at', t: 's' },
    ],
  },
  templates: {
    sheet: SHEET.templates,
    key: 'templates',
    widths: [24, 18, 12, 14, 26, 26, 28, 28, 12, 22],
    cols: [
      { h: '模板ID', k: 'id', t: 's' },
      { h: '名称', k: 'name', t: 's' },
      { h: '收支', k: 'type', t: 's' },
      { h: '金额(元)', k: 'amount', t: 'n', unit: 'yuan' },
      { h: '分类ID', k: 'category_id', t: 's' },
      { h: '账户ID', k: 'account_id', t: 's' },
      { h: '标签ID', k: 'tags', t: 'list' },
      { h: '备注', k: 'note', t: 's' },
      { h: '使用次数', k: 'use_count', t: 'n' },
      { h: '创建时间', k: 'created_at', t: 's' },
    ],
  },
  recurring: {
    sheet: SHEET.recurring,
    key: 'recurring',
    widths: [24, 18, 12, 14, 26, 26, 28, 28, 12, 10, 10, 10, 22, 22],
    cols: [
      { h: '订阅ID', k: 'id', t: 's' },
      { h: '名称', k: 'name', t: 's' },
      { h: '收支', k: 'type', t: 's' },
      { h: '金额(元)', k: 'amount', t: 'n', unit: 'yuan' },
      { h: '分类ID', k: 'category_id', t: 's' },
      { h: '账户ID', k: 'account_id', t: 's' },
      { h: '标签ID', k: 'tags', t: 'list' },
      { h: '备注', k: 'note', t: 's' },
      { h: '频率', k: 'cadence', t: 's' },
      { h: '日期', k: 'day', t: 'n' },
      { h: '间隔', k: 'interval', t: 'n' },
      { h: '启用', k: 'enabled', t: 'b' },
      { h: '上次生成', k: 'last_generated', t: 's' },
      { h: '创建时间', k: 'created_at', t: 's' },
    ],
  },
};
const ORDER = ['accounts', 'categories', 'tags', 'budgets', 'bills', 'rules', 'templates', 'recurring'];

function len(v) { return Array.isArray(v) ? v.length : 0; }
function txt(v) { return v === undefined || v === null ? '' : String(v); }
function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
// 金额在 Storage 里是「分」，表里写「元」：备份是给人看的，33.10 比 3310 好核对。
// 分→元→分 是精确往返（分本身是整数），不会因为换算丢精度。
function toYuan(fen) { return (Math.round(num(fen)) / 100).toFixed(2); }
function toFen(yuan) { return Math.round(num(yuan) * 100); }
function splitList(v) { return txt(v).split(/[、,，;；/\\|\s]+/).filter(function (x) { return !!x; }); }

function counts(data) {
  const d = data || {};
  const out = {};
  ORDER.forEach(function (k) { out[k] = len(d[k]); });
  return out;
}

function fileStamp(stamp) {
  const s = String(stamp || F.formatStamp(new Date())).replace(/[^0-9]/g, '');
  return s.slice(0, 14) || F.today().replace(/-/g, '');
}
function fileName(stamp) { return PREFIX + fileStamp(stamp) + '.xlsx'; }
function jsonFileName(stamp) { return PREFIX + fileStamp(stamp) + '.json'; }

/* ---------------- 写表 ---------------- */

function cellOut(col, item) {
  const v = item[col.k];
  if (col.t === 'n') return col.unit === 'yuan' ? toYuan(v) : num(v);
  if (col.t === 'b') return v === true ? '是' : (v === false ? '否' : '');
  if (col.t === 'list') return (Array.isArray(v) ? v : []).join('、');
  if (col.t === 'kv') {
    // 分类预算按 id 存，表里写「id=金额」，key 里不会有 '=' 与分隔符，能安全拆回来。
    const obj = v || {};
    return Object.keys(obj).map(function (k) { return k + '=' + toYuan(obj[k]); }).join('；');
  }
  return txt(v);
}

function sheetRows(spec, list) {
  const rows = [spec.cols.map(function (c) { return c.h; })];
  (list || []).forEach(function (item) {
    if (!item) return;
    rows.push(spec.cols.map(function (c) { return cellOut(c, item); }));
  });
  return rows;
}

function infoRows(data, extra) {
  const c = counts(data);
  const rows = [
    ['简易分厘记账 · 完整备份'],
    ['导出时间', txt(data.exported_at || F.formatStamp(new Date()))],
    [''],
    ['这本备份里有什么'],
    ['账户', c.accounts + ' 个'],
    ['分类', c.categories + ' 个'],
    ['标签', c.tags + ' 个'],
    ['预算', c.budgets + ' 个月'],
    ['账单', c.bills + ' 笔'],
    ['规则', c.rules + ' 条'],
    ['模板', c.templates + ' 个'],
    ['周期账单', c.recurring + ' 个'],
  ];
  if (extra) rows.push([''], ['当前账本', extra]);
  rows.push(
    [''],
    ['字段取值约定'],
    ['收支', 'expense = 支出，income = 收入'],
    ['账户类型', 'wechat / alipay / bank / cash / other'],
    ['金额', '单位是元；账单金额一律写正数，收支看「收支」列'],
    ['标签ID / 分类ID / 账户ID', '多个用「、」分隔；分类预算写成「分类ID=元」，多组用「；」分隔'],
    ['启用 / 默认分类 / 结转', '是 / 否'],
    [''],
    ['怎么用'],
    ['1. 这是完整备份，能整本还原：在「管理 → 数据管理 → 恢复数据」里选「从 Excel 备份恢复」。'],
    ['2. 表头文字不能改，列的顺序可以调；改坏了的行会按原样报错，不会静默丢数据。'],
    ['3. 想批量记新账，请用「导出账单」那份模板 + 「Excel 导入账单」，不要往这本备份里加行。'],
    ['4. 恢复是整本覆盖，会先打撤销检查点，恢复后可以在「管理 → 数据管理 → 撤销上一步」退回。'],
    [''],
    ['注意'],
    ['这份文件包含你全部的收支明细，不要发给不信任的人，也不要长期留在聊天记录里。'],
  );
  return rows;
}

function buildWorkbook(opts) {
  const options = opts || {};
  const snap = options.data || S.snapshot();
  const data = {
    app: '简易分厘记账', version: 1, schema: S.SCHEMA,
    exported_at: F.formatStamp(new Date()),
  };
  ORDER.forEach(function (k) { data[k] = Array.isArray(snap[k]) ? snap[k] : []; });

  const sheets = [{
    name: SHEET.info, rows: infoRows(data, options.bookLabel),
    widths: [26, 84], boldRows: [0], filter: false, textCols: [0, 1],
  }];
  ORDER.forEach(function (k) {
    const spec = SPECS[k];
    sheets.push({
      name: spec.sheet,
      rows: sheetRows(spec, data[k]),
      widths: spec.widths,
      boldRows: [0],
      // 日期 / 时间 / ID 列必须是文本：让 Excel 自动解析会把 2026-11-01 变成序列号，
      // 也会把 bill_xxx 当成科学计数法，恢复时整列对不上。
      textCols: spec.cols.map(function (c, i) { return (c.t === 's' || c.t === 'list' || c.t === 'kv') ? i : -1; })
        .filter(function (i) { return i >= 0; }),
    });
  });
  return { bytes: XLSX.buildXlsx(sheets), counts: counts(data), payload: data };
}

// JSON 就是 store 那套结构，字段最全、体积最小，换机搬运用它最稳。
function buildJson() {
  const text = S.exportAll();
  let payload = null;
  try { payload = JSON.parse(text); } catch (e) { payload = null; }
  return { text: text, counts: counts(payload || {}), payload: payload };
}

/* ---------------- 读表 ---------------- */

function headerIndex(rows) {
  const head = rows && rows[0] ? rows[0].map(function (h) { return txt(h).trim(); }) : [];
  const idx = {};
  head.forEach(function (h, i) { if (h && idx[h] === undefined) idx[h] = i; });
  return idx;
}

function cellIn(col, row, idx) {
  const at = idx[col.h];
  const raw = at === undefined ? '' : row[at];
  if (col.t === 'n') {
    if (raw === '' || raw === null || raw === undefined) return 0;
    const n = Number(raw);
    if (!isFinite(n)) return 0;
    return col.unit === 'yuan' ? toFen(n) : n;
  }
  if (col.t === 'b') return txt(raw).trim() === '是';
  if (col.t === 'list') return splitList(raw);
  if (col.t === 'kv') {
    const out = {};
    txt(raw).split(/[;；\n]+/).forEach(function (pair) {
      const at2 = pair.lastIndexOf('=');
      if (at2 <= 0) return;
      const k = pair.slice(0, at2).trim();
      if (k) out[k] = toFen(pair.slice(at2 + 1));
    });
    return out;
  }
  return txt(raw).trim();
}

function parseSheet(spec, rows) {
  const out = [];
  if (!rows || rows.length < 2) return out;
  const idx = headerIndex(rows);
  // 整张表一个表头都没匹配上，说明用户改过列名或选错了文件；交给 validate 报，
  // 这里只负责不产出垃圾行（全空的 item 一律丢掉）。
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const item = {};
    let has = false;
    spec.cols.forEach(function (c) {
      const v = cellIn(c, row, idx);
      // 空字符串不落字段：还原出来的对象和原始数据形状一致，
      // 不会给每笔账都凭空多一个 pair_id: '' / created_at: ''。
      if (c.t === 's' && v === '') return;
      item[c.k] = v;
      if (c.t === 'list' || c.t === 'kv') { if (Object.keys(v).length) has = true; }
      else if (v !== '' && v !== 0 && v !== false) has = true;
    });
    if (!has) continue;
    out.push(item);
  }
  return out;
}

function parseWorkbook(input) {
  let sheets;
  try { sheets = XLSX.readAllSheets(input); }
  catch (e) { return { ok: false, error: '文件无法解析：' + txt(e && e.message ? e.message : e) }; }
  if (!sheets.length) return { ok: false, error: 'Excel 里没有工作表' };

  const byName = {};
  sheets.forEach(function (s) { byName[s.name] = s.rows || []; });
  const missing = REQUIRED.filter(function (n) { return !byName[n]; });
  if (missing.length) {
    return {
      ok: false,
      error: '这不是分厘账本的完整备份（缺少工作表：' + missing.join('、') + '）。'
        + '\n\n只想导入账单明细的话，请用「Excel 导入账单」，不要走「恢复备份」。',
    };
  }

  const data = {
    app: '简易分厘记账', version: 1, schema: S.SCHEMA,
    exported_at: F.formatStamp(new Date()),
  };
  ORDER.forEach(function (k) {
    data[k] = byName[SPECS[k].sheet] ? parseSheet(SPECS[k], byName[SPECS[k].sheet]) : [];
  });
  resolveRefs(data);
  return { ok: true, format: 'xlsx', data: data, counts: counts(data) };
}

// 手改过表的人很可能只改了名字没动 ID。ID 找不到时按名字回退，避免整本账的
// 分类 / 账户引用一起变成「已删除」。名字也对不上就原样留着，由 validate 报数。
function resolveRefs(data) {
  const catById = {}, catByName = {};
  (data.categories || []).forEach(function (c) {
    if (c.id) catById[c.id] = c;
    if (c.name) catByName[(c.type || 'expense') + '|' + c.name] = c;
  });
  const accById = {}, accByName = {};
  (data.accounts || []).forEach(function (a) {
    if (a.id) accById[a.id] = a;
    if (a.name) accByName[a.name] = a;
  });
  const tagById = {}, tagByName = {};
  (data.tags || []).forEach(function (t) {
    if (t.id) tagById[t.id] = t;
    if (t.name) tagByName[(t.type || 'expense') + '|' + t.name] = t;
  });

  const fixCat = function (item) {
    if (item.category_id && catById[item.category_id]) return;
    const hit = catByName[(item.type || 'expense') + '|' + txt(item.category_name).trim()]
      || catByName['expense|' + txt(item.category_name).trim()]
      || catByName['income|' + txt(item.category_name).trim()];
    if (hit && hit.id) item.category_id = hit.id;
  };
  const fixAcc = function (item) {
    if (item.account_id && accById[item.account_id]) return;
    const hit = accByName[txt(item.account_name).trim()];
    if (hit && hit.id) item.account_id = hit.id;
  };

  (data.bills || []).forEach(function (b) { fixCat(b); fixAcc(b); });
  (data.templates || []).forEach(function (t) { fixCat(t); fixAcc(t); });
  (data.recurring || []).forEach(function (t) { fixCat(t); fixAcc(t); });
  (data.rules || []).forEach(function (r) { fixCat(r); fixAcc(r); });

  // 标签 ID 里混进了名字（手改过）时换成对应 id，换不到的直接丢掉，
  // 否则恢复后账单会挂着一串不存在的 tag_id。
  (data.bills || []).forEach(function (b) {
    b.tags = (b.tags || []).map(function (v) {
      if (tagById[v]) return v;
      const hit = tagByName[(b.type || 'expense') + '|' + v] || tagByName['expense|' + v] || tagByName['income|' + v];
      return hit ? hit.id : '';
    }).filter(function (x) { return !!x; });
  });
  (data.templates || []).forEach(function (t) {
    t.tags = (t.tags || []).filter(function (v) { return !!tagById[v]; });
  });
  (data.recurring || []).forEach(function (t) {
    t.tags = (t.tags || []).filter(function (v) { return !!tagById[v]; });
  });
  (data.rules || []).forEach(function (r) {
    r.tag_ids = (r.tag_ids || []).filter(function (v) { return !!tagById[v]; });
  });
  // 预算里的分类预算 key 也按同样口径修一次。
  (data.budgets || []).forEach(function (b) {
    const cb = b.category_budgets || {};
    const next = {};
    Object.keys(cb).forEach(function (k) {
      if (catById[k]) { next[k] = cb[k]; return; }
      const hit = catByName['expense|' + k] || catByName['income|' + k];
      if (hit && hit.id) next[hit.id] = cb[k];
    });
    b.category_budgets = next;
  });
}

function parseJson(text) {
  let data;
  try { data = JSON.parse(text); }
  catch (e) { return { ok: false, error: '这段内容不是有效的 JSON' }; }
  if (!data || !Array.isArray(data.bills)) {
    return { ok: false, error: '这不是分厘账本的备份：缺少账单数据' };
  }
  ORDER.forEach(function (k) { if (!Array.isArray(data[k])) data[k] = []; });
  return { ok: true, format: 'json', data: data, counts: counts(data) };
}

/* ---------------- 校验 ---------------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validate(data) {
  const errors = [];
  const warnings = [];
  if (!data || typeof data !== 'object') {
    return { ok: false, errors: ['备份内容为空'], warnings: [], summary: counts({}) };
  }
  if (!Array.isArray(data.bills)) errors.push('缺少账单列表');

  const accIds = {}, catIds = {}, tagIds = {};
  (data.accounts || []).forEach(function (a) { if (a && a.id) accIds[a.id] = true; });
  (data.categories || []).forEach(function (c) { if (c && c.id) catIds[c.id] = true; });
  (data.tags || []).forEach(function (t) { if (t && t.id) tagIds[t.id] = true; });

  if (!(data.accounts || []).length) warnings.push('备份里没有账户，恢复后会按默认账户记账');
  if (!(data.categories || []).length) warnings.push('备份里没有分类，恢复后账单会落到「其他」');
  if (!(data.bills || []).length) warnings.push('备份里没有账单，恢复后是一本只有基础资料的账本');

  let badDate = 0, badAmount = 0, orphanAcc = 0, orphanCat = 0, orphanTag = 0, noId = 0;
  (data.bills || []).forEach(function (b) {
    if (!b) return;
    if (!DATE_RE.test(txt(b.date))) badDate += 1;
    const amt = Math.abs(Number(b.amount));
    if (!isFinite(amt) || amt <= 0) badAmount += 1;
    if (!txt(b.id)) noId += 1;
    if (b.account_id && !accIds[b.account_id] && !b.account_name) orphanAcc += 1;
    if (b.category_id && !catIds[b.category_id] && !b.category_name) orphanCat += 1;
    (b.tags || []).forEach(function (id) { if (id && !tagIds[id]) orphanTag += 1; });
  });

  if (badDate) errors.push(badDate + ' 笔账单的日期不是 YYYY-MM-DD');
  if (badAmount) errors.push(badAmount + ' 笔账单金额无效（不能为 0 或非数字）');
  if (noId) warnings.push(noId + ' 笔账单没有记录ID，恢复后会自动补一个');
  if (orphanAcc) warnings.push(orphanAcc + ' 笔账单引用的账户不在备份里，恢复后显示为「已删除账户」');
  if (orphanCat) warnings.push(orphanCat + ' 笔账单引用的分类不在备份里，恢复后显示为「已删除分类」');
  if (orphanTag) warnings.push(orphanTag + ' 处标签引用找不到对应标签，恢复后会被跳过');

  return { ok: errors.length === 0, errors: errors, warnings: warnings, summary: counts(data) };
}

/* ---------------- 恢复（整本覆盖） ---------------- */

// 复用 store.importAll：它自带检查点、逐 key 写失败回滚与老备份兼容。
// 备份模块只负责把 Excel / JSON 变成它认的结构，不另写一套写入逻辑。
function apply(data) {
  const check = validate(data);
  if (!check.ok) return { ok: false, error: 'INVALID', message: check.errors.join('\n') };
  const res = S.importAll(JSON.stringify(data));
  if (!res || !res.ok) return res || { ok: false, message: '恢复失败' };
  return {
    ok: true, count: res.count, summary: check.summary, warnings: check.warnings,
    undoAvailable: res.undoAvailable !== false,
  };
}

module.exports = {
  PREFIX, SHEET, REQUIRED, SPECS, ORDER,
  counts, fileName, jsonFileName,
  buildWorkbook, buildJson, parseWorkbook, parseJson, validate, apply,
  sheetRows, parseSheet,
};
