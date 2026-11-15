// 数据健康与容量看板。纯函数，不碰 wx / Storage，页面负责把值取出来传进来。
// 1.3：S2 容量看板 + C3 引用完整性自检。
const F = require('./format');

// 微信小程序 Storage 单小程序总量上限约 10 MB、单个 key 1 MB。
const STORAGE_LIMIT = 10 * 1024 * 1024;
const KEY_LIMIT = 1024 * 1024;

// 按 UTF-16 估算字符串占用：ASCII 1 字节，中文等非 ASCII 2 字节。
// 只是给用户看「离上限还有多远」的近似值，不用于任何写入判断。
function byteSize(value) {
  let s;
  try { s = typeof value === 'string' ? value : JSON.stringify(value); } catch (e) { return 0; }
  if (s === undefined || s === null) return 0;
  let bytes = 0;
  for (let i = 0; i < s.length; i++) bytes += s.charCodeAt(i) > 0x7f ? 2 : 1;
  return bytes;
}

function formatBytes(n) {
  const b = Math.max(0, Number(n) || 0);
  if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MB';
  if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
  return b + ' B';
}

// entries: [{ key, label, value }]。也统计每个 key 是否逼近 1 MB 单 key 上限。
function usage(entries) {
  const rows = (entries || []).map(function (e) {
    const bytes = byteSize(e.value);
    return {
      key: e.key, label: e.label || e.key, bytes: bytes,
      bytesText: formatBytes(bytes),
      count: Array.isArray(e.value) ? e.value.length : null,
      pct: Math.min(100, Math.round((bytes / KEY_LIMIT) * 1000) / 10),
      nearKeyLimit: bytes > KEY_LIMIT * 0.7,
    };
  }).sort(function (a, b) { return b.bytes - a.bytes; });
  const total = rows.reduce(function (s, r) { return s + r.bytes; }, 0);
  const pct = Math.min(100, Math.round((total / STORAGE_LIMIT) * 1000) / 10);
  return {
    rows: rows, total: total, totalText: formatBytes(total), limit: STORAGE_LIMIT,
    limitText: formatBytes(STORAGE_LIMIT), pct: pct,
    level: pct >= 80 ? 'danger' : (pct >= 60 ? 'warn' : 'ok'),
    advice: pct >= 70
      ? '已用超过七成，建议先为每个账号分别导出 Excel / JSON 归档，再清理不需要的账单。'
      : '空间充足。仍建议定期导出备份：清小程序数据、换手机都会丢失本机账本。',
  };
}

// 各账号存档占用。profiles: identity.list()；readArchive: S.readArchive。
function archiveUsage(profiles, readArchive, activeId) {
  const rows = (profiles || []).map(function (p) {
    const snap = typeof readArchive === 'function' ? readArchive(p.id) : null;
    const bytes = byteSize(snap);
    return {
      id: p.id, name: p.nickName || '本机账号', code: p.code || '',
      bills: snap && Array.isArray(snap.bills) ? snap.bills.length : 0,
      bytes: bytes, bytesText: formatBytes(bytes),
      isCurrent: p.id === activeId,
    };
  });
  return { rows: rows, total: rows.reduce(function (s, r) { return s + r.bytes; }, 0) };
}

function dateOk(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

/**
 * 引用完整性自检：只报告，不自动改数据。
 * ctx: { bills, categories, tags, accounts, budgets, recurring }
 *
 * 引用失效分两种，不能混为一谈：
 * - 已归档（ARCHIVED_*）：分类/标签被删掉了，但账单上冻结着当时的名字。
 *   这是正常的历史，不算异常，只列出来让用户知情。
 * - 真孤儿（MISSING_*）：连名字快照都没有，谁也说不清这笔账原本属于哪一类。
 *   这种才是要修的异常。
 */
function checkIntegrity(ctx) {
  const c = ctx || {};
  const bills = c.bills || [], cats = c.categories || [], tags = c.tags || [];
  const accs = c.accounts || [], budgets = c.budgets || [], recurring = c.recurring || [];
  const catIds = {}, tagIds = {}, accIds = {}, seen = {};
  cats.forEach(function (x) { if (x && x.id) catIds[x.id] = x; });
  tags.forEach(function (x) { if (x && x.id) tagIds[x.id] = x; });
  accs.forEach(function (x) { if (x && x.id) accIds[x.id] = x; });

  const issues = [];
  const archived = [];
  const push = function (kind, bill, extra) {
    issues.push(Object.assign({
      kind: kind, billId: (bill && bill.id) || '', date: (bill && bill.date) || '',
      note: (bill && bill.note) || '',
    }, extra || {}));
  };
  const mark = function (kind, bill, name, extra) {
    archived.push(Object.assign({
      kind: kind, billId: (bill && bill.id) || '', date: (bill && bill.date) || '',
      note: (bill && bill.note) || '', name: name || '',
    }, extra || {}));
  };
  const pairs = {};

  bills.forEach(function (b) {
    if (!b || typeof b !== 'object') { push('BAD_BILL', null, { detail: '账单记录不是对象' }); return; }
    if (!b.id || seen[b.id]) push('DUPLICATE_ID', b, { detail: '账单 ID 缺失或重复' });
    seen[b.id] = true;
    // 转账两条的分类只是占位（makePair 允许 category_id 为 ''），统计层统一排除，
    // 引用完整性也不该拿它当「分类不存在」报错——否则每记一笔转账凭空多 2 条误报。
    // 账户 / 金额 / 日期仍照常检查：转账账户失效是真问题。
    const isPair = !!(b.pair_id || b.source === 'transfer');
    if (!isPair && !catIds[b.category_id]) {
      if (b.category_name) mark('ARCHIVED_CATEGORY', b, b.category_name);
      else push('MISSING_CATEGORY', b, { detail: '分类不存在，且没有历史名字快照' });
    }
    if (!accIds[b.account_id]) {
      if (b.account_name) mark('ARCHIVED_ACCOUNT', b, b.account_name);
      else push('MISSING_ACCOUNT', b, { detail: '账户不存在，且没有历史名字快照' });
    }
    const tagNames = Array.isArray(b.tag_names) ? b.tag_names : [];
    (b.tags || []).forEach(function (id, i) {
      if (tagIds[id]) return;
      if (tagNames[i]) mark('ARCHIVED_TAG', b, tagNames[i]);
      else push('MISSING_TAG', b, { detail: '标签不存在且无快照：' + String(id).slice(0, 24) });
    });
    if (!Number.isInteger(b.amount) || b.amount <= 0) push('BAD_AMOUNT', b, { detail: '金额不是正整数分' });
    if (!dateOk(b.date)) push('BAD_DATE', b, { detail: '日期格式非法：' + String(b.date).slice(0, 20) });
    if (b.type !== 'income' && b.type !== 'expense') push('BAD_TYPE', b, { detail: '收支类型非法' });
    if (b.pair_id) {
      if (!pairs[b.pair_id]) pairs[b.pair_id] = [];
      pairs[b.pair_id].push(b);
    }
  });
  Object.keys(pairs).forEach(function (pid) {
    const g = pairs[pid];
    if (g.length !== 2) {
      push('BROKEN_PAIR', g[0], { detail: '转账配对不完整（' + g.length + ' 条）' });
      return;
    }
    const a = g[0], b = g[1];
    if (a.amount !== b.amount) push('PAIR_AMOUNT_MISMATCH', a, { detail: '转账两边金额不一致' });
    // 只看条数与金额是不够的：导入外部备份 / 手改过的数据可能出现同向、跨日、
    // 同账户的坏配对，账户余额会两边同加或同减却不报任何异常。
    if (a.type === b.type) push('BROKEN_PAIR', a, { detail: '转账两边收支方向相同' });
    if (a.date !== b.date) push('BROKEN_PAIR', a, { detail: '转账两边日期不一致' });
    if (a.account_id && b.account_id && a.account_id === b.account_id) {
      push('BROKEN_PAIR', a, { detail: '转出与转入账户相同' });
    }
    if (a.transfer_side && b.transfer_side) {
      const sides = [a.transfer_side, b.transfer_side].sort().join('|');
      if (sides !== 'in|out') push('BROKEN_PAIR', a, { detail: '转账两边方向标记不互补' });
    }
  });

  // 1.5：周期模板引用的分类 / 账户若已被删除，补记时就会写出坏账单，提前报告。
  recurring.forEach(function (t) {
    const base = { kind: 'BAD_RECURRING', billId: '', date: '', note: (t && t.name) || '' };
    if (!t || typeof t !== 'object') {
      issues.push(Object.assign({}, base, { detail: '周期模板记录不是对象' }));
      return;
    }
    if (!catIds[t.category_id]) {
      issues.push(Object.assign({}, base, { kind: 'MISSING_RECURRING_CATEGORY', detail: '周期模板「' + (t.name || '未命名') + '」的分类不存在或已删除' }));
    }
    if (!accIds[t.account_id]) {
      issues.push(Object.assign({}, base, { kind: 'MISSING_RECURRING_ACCOUNT', detail: '周期模板「' + (t.name || '未命名') + '」的账户不存在或已删除' }));
    }
    if (!Number.isInteger(t.amount) || t.amount <= 0) {
      issues.push(Object.assign({}, base, { detail: '周期模板「' + (t.name || '未命名') + '」的金额不是正整数分' }));
    }
  });

  const months = {};
  budgets.forEach(function (x) {
    if (!x || !/^\d{4}-\d{2}$/.test(String(x.month || ''))) {
      issues.push({ kind: 'BAD_BUDGET', billId: '', date: '', note: '', detail: '预算月份格式非法' });
      return;
    }
    if (months[x.month]) issues.push({ kind: 'DUPLICATE_BUDGET', billId: '', date: x.month, note: '', detail: '同月存在重复预算记录' });
    months[x.month] = true;
    if (!Number.isInteger(x.total_budget) || x.total_budget < 0) {
      issues.push({ kind: 'BAD_BUDGET', billId: '', date: x.month, note: '', detail: '预算总额不是非负整数分' });
    }
  });

  const counts = {};
  issues.forEach(function (i) { counts[i.kind] = (counts[i.kind] || 0) + 1; });
  const archivedCounts = {};
  archived.forEach(function (i) { archivedCounts[i.kind] = (archivedCounts[i.kind] || 0) + 1; });
  const archivedCount = archived.length;
  const tail = archivedCount ? '另有 ' + archivedCount + ' 处引用已归档（分类/标签已删除，账单仍保留当时的名字）。' : '';
  return {
    ok: issues.length === 0, issues: issues, counts: counts,
    archived: archived, archivedCounts: archivedCounts, archivedCount: archivedCount,
    checked: bills.length, issueCount: issues.length,
    message: issues.length
      ? '发现 ' + issues.length + ' 处异常。' + tail + '自检只报告、不自动改数据，请先导出备份再逐条核对。'
      : '已检查 ' + bills.length + ' 笔账单' + (recurring.length ? '、' + recurring.length + ' 条周期模板' : '')
        + '，引用、金额、日期与转账配对均正常。' + tail,
  };
}

/**
 * 1.7 真孤儿批量修复（纯函数，只返回新数据，不写 Storage）。
 *
 * 只有「实体不存在 + 连当时的名字快照都没有」才算可修；
 * 已归档（有 category_name / account_name / tag_names）的历史一律不动，
 * 避免把 Beancount 式「历史不可变」改坏。
 */
function isIncomeEntity(x) { return !!(x && x.type === 'income'); }

function orphanPlan(ctx) {
  const c = ctx || {};
  const bills = c.bills || [], cats = c.categories || [];
  const tags = c.tags || [], accs = c.accounts || [];
  const catIds = {}, tagIds = {}, accIds = {}, billIds = {};
  cats.forEach(function (x) { if (x && x.id) catIds[x.id] = true; });
  tags.forEach(function (x) { if (x && x.id) tagIds[x.id] = true; });
  accs.forEach(function (x) { if (x && x.id) accIds[x.id] = true; });
  let categoryCount = 0, accountCount = 0, tagCount = 0;
  let expenseCount = 0, incomeCount = 0;
  bills.forEach(function (b) {
    if (!b || typeof b !== 'object') return;
    const isPair = !!(b.pair_id || b.source === 'transfer');
    let hit = false;
    if (!isPair && !catIds[b.category_id] && !b.category_name) {
      categoryCount += 1; hit = true;
      if (b.type === 'income') incomeCount += 1; else expenseCount += 1;
    }
    if (!accIds[b.account_id] && !b.account_name) { accountCount += 1; hit = true; }
    const names = Array.isArray(b.tag_names) ? b.tag_names : [];
    const ids = Array.isArray(b.tags) ? b.tags : [];
    ids.forEach(function (id, i) {
      if (!tagIds[id] && !names[i]) { tagCount += 1; hit = true; }
    });
    if (hit && b.id) billIds[b.id] = true;
  });
  const parts = [];
  if (categoryCount) parts.push('分类 ' + categoryCount);
  if (accountCount) parts.push('账户 ' + accountCount);
  if (tagCount) parts.push('标签 ' + tagCount);
  const total = categoryCount + accountCount + tagCount;
  const billCount = Object.keys(billIds).length;
  return {
    total: total, available: total > 0,
    categoryCount: categoryCount, accountCount: accountCount, tagCount: tagCount,
    expenseCount: expenseCount, incomeCount: incomeCount, billCount: billCount,
    summary: parts.join(' · '),
    message: total
      ? '发现 ' + total + ' 处失效引用（' + parts.join(' · ') + '），涉及 ' + billCount + ' 笔账单。'
      : '没有需要修复的失效引用。',
  };
}

/**
 * options: { expenseCategoryId, incomeCategoryId, accountId, dropOrphanTags }
 * 目标必须由用户显式选择，且必须是现存实体；找不到就跳过，绝不猜「其他」。
 * 分类目标还要和账单收支类型对得上，不能把收入挂到支出分类上。
 */
function applyRepair(bills, options, ctx, now) {
  const o = options || {}, c = ctx || {};
  const catById = {}, accById = {}, tagById = {};
  (c.categories || []).forEach(function (x) { if (x && x.id) catById[x.id] = x; });
  (c.accounts || []).forEach(function (x) { if (x && x.id) accById[x.id] = x; });
  (c.tags || []).forEach(function (x) { if (x && x.id) tagById[x.id] = x; });
  const out = {
    bills: [], changedBills: 0, fixedCategory: 0, fixedAccount: 0,
    droppedTags: 0, total: 0,
  };
  (bills || []).forEach(function (b) {
    if (!b || typeof b !== 'object') { out.bills.push(b); return; }
    const patch = {};
    const isPair = !!(b.pair_id || b.source === 'transfer');

    if (!isPair && !catById[b.category_id] && !b.category_name) {
      const want = b.type === 'income' ? o.incomeCategoryId : o.expenseCategoryId;
      const target = want ? catById[want] : null;
      // 类型不匹配的目标视作「没选」，宁可不改也不改错
      if (target && isIncomeEntity(target) === (b.type === 'income')) {
        patch.category_id = target.id;
        patch.category_name = target.name;
        out.fixedCategory += 1;
      }
    }
    if (!accById[b.account_id] && !b.account_name && o.accountId && accById[o.accountId]) {
      patch.account_id = o.accountId;
      patch.account_name = accById[o.accountId].name;
      out.fixedAccount += 1;
    }

    // 真孤儿标签连名字都没有，摘掉断链 id 不损失任何历史信息；
    // tags 与 tag_names 必须同步按 index 删，否则后面的名字会整体错位。
    const names = Array.isArray(b.tag_names) ? b.tag_names.slice() : [];
    const ids = Array.isArray(b.tags) ? b.tags.slice() : [];
    const keepIds = [], keepNames = [];
    let dropped = 0;
    ids.forEach(function (id, i) {
      if (!tagById[id] && !names[i] && o.dropOrphanTags !== false) { dropped += 1; return; }
      keepIds.push(id);
      keepNames.push(names[i] === undefined ? '' : names[i]);
    });
    if (dropped) {
      patch.tags = keepIds;
      patch.tag_names = keepNames;
      out.droppedTags += dropped;
    }

    if (!Object.keys(patch).length) { out.bills.push(b); return; }
    patch.updated_at = now || b.updated_at || '';
    out.changedBills += 1;
    out.bills.push(Object.assign({}, b, patch));
  });
  out.total = out.fixedCategory + out.fixedAccount + out.droppedTags;
  return out;
}

function report(ctx, entries, profiles, readArchive, activeId) {
  return {
    usage: usage(entries),
    archives: archiveUsage(profiles, readArchive, activeId),
    integrity: checkIntegrity(ctx),
    orphan: orphanPlan(ctx),
    bills: (ctx && ctx.bills || []).length,
    generated_at: F.formatStamp(new Date()),
  };
}

module.exports = {
  STORAGE_LIMIT, KEY_LIMIT, byteSize, formatBytes, usage, archiveUsage,
  checkIntegrity, dateOk, orphanPlan, applyRepair, report,
};
