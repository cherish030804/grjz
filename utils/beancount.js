// 纯文本账本导出（Beancount / ledger）。纯函数，纯本地生成、不联网、不改账单字段。
// 1.3 C1：让账本能进 Git、能被脚本与 LLM 读取，作为 xlsx / JSON 之外的长期归档格式。
const F = require('./format');

const EXPENSE_ACCOUNTS = {
  '餐饮': 'Expenses:Food:Dining', '交通': 'Expenses:Transport', '购物': 'Expenses:Shopping',
  '居住': 'Expenses:Housing', '娱乐': 'Expenses:Entertainment', '医疗': 'Expenses:Health',
  '教育': 'Expenses:Education', '通讯': 'Expenses:Communication', '人情': 'Expenses:Social',
  '其他': 'Expenses:Misc',
};
const INCOME_ACCOUNTS = {
  '工资': 'Income:Salary', '兼职': 'Income:PartTime', '理财': 'Income:Investment',
  '红包': 'Income:Gift', '其他': 'Income:Other',
};
const ASSET_ACCOUNTS = {
  wechat: 'Assets:WeChat', alipay: 'Assets:Alipay', bank: 'Assets:Bank',
  cash: 'Assets:Cash', other: 'Assets:Other',
};

function safe(s) { return String(s == null ? '' : s).replace(/[^A-Za-z0-9_-]/g, ''); }
function money(fen) { return (Math.round(Number(fen) || 0) / 100).toFixed(2); }
function esc(s) {
  return String(s == null ? '' : s).replace(/["\\]/g, '\\$&').replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
}
function dateOk(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }

function categoryAccount(name, id, type) {
  const map = type === 'income' ? INCOME_ACCOUNTS : EXPENSE_ACCOUNTS;
  if (map[name]) return map[name];
  const suffix = safe(id).replace(/[^A-Za-z0-9]/g, '');
  return (type === 'income' ? 'Income:Custom' : 'Expenses:Custom') + (suffix ? '_' + suffix : '');
}
function assetAccount(acc, unknownRef, fallbackId) {
  if (!acc || !acc.id) {
    unknownRef.count += 1;
    // 账户已删除时按 id 分开记：两个不同的已删除账户不能并成同一个 Assets:Unknown，
    // 否则对账时会把两笔本不相干的钱看成同一本账。
    const suffix = safe(fallbackId).replace(/[^A-Za-z0-9]/g, '');
    return 'Assets:Unknown' + (suffix ? '_' + suffix : '');
  }
  if (ASSET_ACCOUNTS[acc.type]) return ASSET_ACCOUNTS[acc.type];
  const n = safe(acc.name);
  return 'Assets:' + (n ? n.charAt(0).toUpperCase() + n.slice(1) : 'Other');
}
function tagToken(name, id) {
  const s = safe(name);
  if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(s)) return '#' + s;
  const suffix = safe(id).replace(/[^A-Za-z0-9]/g, '');
  return '#tag' + (suffix ? '_' + suffix : '');
}

function mapById(list) {
  const m = {};
  (list || []).forEach(function (x) { if (x && x.id) m[x.id] = x; });
  return m;
}

/**
 * bills → 分录列表。成对转账（pair_id）合并成一条资产间划转，避免重复计入收支。
 */
function buildEntries(bills, ctx) {
  const c = ctx || {};
  const cats = mapById(c.categories), accs = mapById(c.accounts), tags = mapById(c.tags);
  const unknown = { count: 0 };
  // 引用失效的两种情况分开计数：已归档（有名字快照，仍可解释）/ 真孤儿（无从还原）。
  const archived = { category: 0, tag: 0, account: 0, orphanCategory: 0, orphanTag: 0 };
  const entries = [];
  const skipped = [];
  const pairSeen = {};
  const byPair = {};
  (bills || []).forEach(function (b) {
    if (b && b.pair_id) {
      if (!byPair[b.pair_id]) byPair[b.pair_id] = [];
      byPair[b.pair_id].push(b);
    }
  });

  (bills || []).forEach(function (b) {
    if (!b || typeof b !== 'object') { skipped.push({ id: '', reason: '记录不是对象' }); return; }
    if (!Number.isInteger(b.amount) || b.amount <= 0 || !dateOk(b.date)) {
      skipped.push({ id: b.id, reason: '金额或日期非法' });
      return;
    }
    if (b.pair_id) {
      if (pairSeen[b.pair_id]) return;
      pairSeen[b.pair_id] = true;
      const group = byPair[b.pair_id] || [];
      if (group.length !== 2) { skipped.push({ id: b.id, reason: '转账配对不完整' }); return; }
      const out = group.find(function (x) { return x.type === 'expense'; }) || group[0];
      const inc = group.find(function (x) { return x.type === 'income'; }) || group[1];
      const to = assetAccount(accs[inc.account_id], unknown, inc.account_id);
      const from = assetAccount(accs[out.account_id], unknown, out.account_id);
      entries.push({
        date: out.date, payee: '账户间转账', narration: (out.note || inc.note || '').trim(),
        tags: ['#transfer'], kind: 'transfer',
        postings: [{ account: to, value: money(b.amount) }, { account: from, value: '-' + money(b.amount) }],
      });
      return;
    }
    // 分类被删了也用账单上冻结的名字：Beancount 里账户名只是字符串，
    // 用当时的名字写进账本，比写成「未分类」更接近事实。
    const cat = cats[b.category_id];
    if (!cat) {
      if (b.category_name) archived.category += 1; else archived.orphanCategory += 1;
    }
    const catName = (cat && cat.name) || b.category_name || '未分类';
    const catId = b.category_id || 'unknown';
    const acc = assetAccount(accs[b.account_id], unknown, b.account_id);
    if (!accs[b.account_id]) archived.account += 1;
    const isIncome = b.type === 'income';
    const flow = categoryAccount(catName, catId, b.type);
    const postings = isIncome
      ? [{ account: acc, value: money(b.amount) }, { account: flow, value: '-' + money(b.amount) }]
      : [{ account: flow, value: money(b.amount) }, { account: acc, value: '-' + money(b.amount) }];
    const tagNames = Array.isArray(b.tag_names) ? b.tag_names : [];
    const tokens = (b.tags || []).map(function (id, i) {
      if (!tags[id]) { if (tagNames[i]) archived.tag += 1; else archived.orphanTag += 1; }
      const name = tags[id] ? tags[id].name : (tagNames[i] || '');
      return tagToken(name, id);
    });
    entries.push({
      date: b.date, payee: (b.note || '').trim() || catName,
      narration: ['分类：' + catName, '账户：' + (accs[b.account_id] ? accs[b.account_id].name : (b.account_name || '未知')), (b.time || '').slice(-8)].join(' · '),
      tags: tokens, kind: isIncome ? 'income' : 'expense', postings: postings,
    });
  });
  entries.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
  return { entries: entries, skipped: skipped, unknownAccounts: unknown.count, archived: archived };
}

function pad(s, n) {
  const v = String(s);
  return v + (v.length < n ? ' '.repeat(n - v.length) : ' ');
}

function archivedNote(meta) {
  const a = meta.archived || {};
  const parts = [];
  if (a.category) parts.push(a.category + ' 处分类');
  if (a.tag) parts.push(a.tag + ' 处标签');
  if (a.account) parts.push(a.account + ' 处账户');
  const orphan = (a.orphanCategory || 0) + (a.orphanTag || 0);
  let s = parts.length ? '；其中 ' + parts.join('、') + ' 引用已删除，按账单上冻结的名字记入' : '';
  if (orphan) s += '；' + orphan + ' 处连名字都没有，已记为「未分类 / tag_<id>」';
  return s;
}

function toBeancount(entries, meta) {
  const lines = [
    '; 简易分厘记账 · 纯文本账本（Beancount）',
    '; 生成于本机 ' + meta.generated_at + '，不含账号标识，未联网',
    '; 账单 ' + meta.billCount + ' 笔 / 分录 ' + entries.length + ' 条' + (meta.unknownAccounts ? ' / 未知账户 ' + meta.unknownAccounts + ' 笔' : '') + archivedNote(meta),
  ];
  if (meta.integrity && !meta.integrity.ok) {
    lines.push('; 注意：导出前自检发现 ' + meta.integrity.issueCount + ' 处异常，请核对原始账本');
  }
  lines.push('', 'option "operating_currency" "CNY"', '');
  entries.forEach(function (e) {
    lines.push(e.date + ' * "' + esc(e.payee) + '" "' + esc(e.narration) + '"' + (e.tags.length ? ' ' + e.tags.join(' ') : ''));
    e.postings.forEach(function (p) { lines.push('  ' + pad(p.account, 40) + pad(p.value, 12) + 'CNY'); });
    lines.push('');
  });
  return lines.join('\n');
}

function toLedger(entries, meta) {
  const lines = [
    '; 简易分厘记账 · 纯文本账本（ledger / hledger）',
    '; 生成于本机 ' + meta.generated_at + '，不含账号标识，未联网',
    '; 账单 ' + meta.billCount + ' 笔 / 分录 ' + entries.length + ' 条' + archivedNote(meta),
  ];
  if (meta.integrity && !meta.integrity.ok) {
    lines.push('; 注意：导出前自检发现 ' + meta.integrity.issueCount + ' 处异常，请核对原始账本');
  }
  lines.push('');
  entries.forEach(function (e) {
    lines.push(e.date.replace(/-/g, '/') + ' * ' + esc(e.payee));
    lines.push('    ; ' + esc(e.narration) + (e.tags.length ? ' ' + e.tags.join(' ') : ''));
    e.postings.forEach(function (p) { lines.push('    ' + pad(p.account, 40) + '¥' + p.value); });
    lines.push('');
  });
  return lines.join('\n');
}

/**
 * ctx: { categories, accounts, tags }
 * opts: { format: 'beancount'|'ledger', integrity, billCount }
 */
function build(bills, ctx, opts) {
  const o = opts || {};
  const r = buildEntries(bills, ctx);
  const meta = {
    generated_at: F.formatStamp(new Date()),
    billCount: (bills || []).length,
    unknownAccounts: r.unknownAccounts,
    archived: r.archived,
    integrity: o.integrity || null,
  };
  return {
    format: o.format === 'ledger' ? 'ledger' : 'beancount',
    text: o.format === 'ledger' ? toLedger(r.entries, meta) : toBeancount(r.entries, meta),
    entries: r.entries.length,
    skipped: r.skipped,
    unknownAccounts: r.unknownAccounts,
    archived: r.archived,
  };
}

module.exports = { build, buildEntries, toBeancount, toLedger, categoryAccount, assetAccount, money };
