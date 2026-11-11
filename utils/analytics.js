// 汇总计算。页面只消费这里算好的字符串与数值，WXML 里不写函数调用。
const F = require('./format');

function mapById(list) {
  const m = {};
  (list || []).forEach(function (x) { m[x.id] = x; });
  return m;
}

// 把账单补上展示用字段，避免 WXML 里做复杂表达式
function decorate(bills, categories, tags, accounts) {
  const cm = mapById(categories), tm = mapById(tags), am = mapById(accounts);
  return (bills || []).map(function (b) {
    const cat = cm[b.category_id] || { name: '未分类', icon: '📦' };
    const names = (b.tags || []).map(function (id) { return tm[id] ? tm[id].name : ''; }).filter(Boolean);
    const acc = am[b.account_id] || { name: '未指定', type: 'other' };
    return Object.assign({}, b, {
      icon: cat.icon,
      categoryName: cat.name,
      tagNames: names,
      tagsText: names.length ? names.map(function (n) { return '#' + n; }).join(' ') : '',
      accountName: acc.name,
      accountType: acc.type,
      amountText: F.signedMoney(b.type, b.amount),
      amountPlain: F.money(b.amount),
      timeText: F.formatTime(b.time || b.created_at || new Date()),
      isIncome: b.type === 'income',
    });
  });
}

function filterBills(bills, opts) {
  opts = opts || {};
  const kw = opts.keyword ? String(opts.keyword).trim().toLowerCase() : '';
  // noteKeyword 只匹配备注，与分类/标签多选互不干扰（账单页统一筛选弹层使用）。
  const nk = opts.noteKeyword ? String(opts.noteKeyword).trim().toLowerCase() : '';
  return (bills || []).filter(function (b) {
    if (opts.start && b.date < opts.start) return false;
    if (opts.end && b.date > opts.end) return false;
    if (opts.accountId && b.account_id !== opts.accountId) return false;
    if (opts.categoryId && b.category_id !== opts.categoryId) return false;
    // categoryIds：多选，命中任一即可（留空即不限）。categoryId 单选语义保持不变，供明细下钻使用。
    if (opts.categoryIds && opts.categoryIds.length && opts.categoryIds.indexOf(b.category_id) < 0) return false;
    if (opts.type && b.type !== opts.type) return false;
    if (opts.tagIds && opts.tagIds.length) {
      const own = b.tags || [];
      // tagMatch='any'：命中任一选中标签即可（账单页多选筛选）；默认沿用「全部命中」语义，供明细下钻使用。
      const hit = opts.tagMatch === 'any'
        ? opts.tagIds.some(function (t) { return own.indexOf(t) >= 0; })
        : opts.tagIds.every(function (t) { return own.indexOf(t) >= 0; });
      if (!hit) return false;
    }
    if (nk && (b.note || '').toLowerCase().indexOf(nk) < 0) return false;
    if (kw) {
      const hay = [b.note || '', b.categoryName || '', b.tagsText || '', b.accountName || '', b.amountPlain || ''].join(' ').toLowerCase();
      if (hay.indexOf(kw) < 0) return false;
    }
    return true;
  });
}

function summary(bills) {
  let income = 0, expense = 0;
  (bills || []).forEach(function (b) {
    if (b.type === 'income') income += b.amount; else expense += b.amount;
  });
  return { income: income, expense: expense, balance: income - expense, count: (bills || []).length };
}

function groupByDay(decorated) {
  const map = {};
  decorated.forEach(function (b) {
    if (!map[b.date]) map[b.date] = { date: b.date, label: F.relativeLabel(b.date), income: 0, expense: 0, items: [] };
    map[b.date].items.push(b);
    if (b.type === 'income') map[b.date].income += b.amount; else map[b.date].expense += b.amount;
  });
  return Object.keys(map).sort().reverse().map(function (k) {
    const g = map[k];
    g.items.sort(function (a, b) { return (b.time || '').localeCompare(a.time || ''); });
    g.incomeText = F.money(g.income);
    g.expenseText = F.money(g.expense);
    return g;
  });
}

function byCategory(bills, categories, type) {
  const cm = mapById(categories);
  const map = {};
  let total = 0;
  bills.forEach(function (b) {
    if (b.type !== type) return;
    if (!map[b.category_id]) map[b.category_id] = { id: b.category_id, amount: 0, count: 0 };
    map[b.category_id].amount += b.amount;
    map[b.category_id].count += 1;
    total += b.amount;
  });
  return Object.keys(map).map(function (id) {
    const c = cm[id] || { name: '未分类', icon: '📦' };
    return {
      id: id, name: c.name, icon: c.icon,
      amount: map[id].amount, amountText: F.money(map[id].amount),
      count: map[id].count, ratio: total ? (map[id].amount / total) * 100 : 0,
      ratioText: (total ? (map[id].amount / total) * 100 : 0).toFixed(1),
    };
  }).sort(function (a, b) { return b.amount - a.amount; });
}

function byTag(bills, tags) {
  const tm = mapById(tags);
  const map = {};
  bills.forEach(function (b) {
    (b.tags || []).forEach(function (id) {
      if (!map[id]) map[id] = { id: id, amount: 0, count: 0, expense: 0 };
      map[id].amount += b.amount;
      map[id].count += 1;
      if (b.type === 'expense') map[id].expense += b.amount;
    });
  });
  return Object.keys(map).map(function (id) {
    const t = tm[id] || { name: '已删除' };
    return Object.assign({}, map[id], { name: t.name, amountText: F.money(map[id].amount) });
  }).sort(function (a, b) { return b.count - a.count || b.amount - a.amount; });
}

// 时间段内各标签的记录数与收支情况，供账单页的「标签收支」面板使用。
// 与 byTag 的区别：分别统计收入/支出，并带出选中态；byTag 保持不变以免影响统计页。
function tagBreakdown(bills, tags, selectedIds) {
  const tm = mapById(tags);
  const map = {};
  (bills || []).forEach(function (b) {
    (b.tags || []).forEach(function (id) {
      if (!map[id]) map[id] = { id: id, count: 0, income: 0, expense: 0 };
      map[id].count += 1;
      if (b.type === 'income') map[id].income += b.amount; else map[id].expense += b.amount;
    });
  });
  const sel = selectedIds || [];
  return Object.keys(map).map(function (id) {
    const t = tm[id] || { name: '已删除' };
    const m = map[id];
    return {
      id: id, name: t.name, count: m.count,
      income: m.income, expense: m.expense,
      incomeText: F.money(m.income), expenseText: F.money(m.expense),
      net: m.income - m.expense, netText: F.money(m.income - m.expense),
      selected: sel.indexOf(id) >= 0,
    };
  }).sort(function (a, b) {
    return (b.income + b.expense) - (a.income + a.expense) || b.count - a.count;
  });
}

function byAccount(bills, accounts) {
  const am = mapById(accounts);
  const map = {};
  bills.forEach(function (b) {
    if (!map[b.account_id]) map[b.account_id] = { id: b.account_id, income: 0, expense: 0, count: 0 };
    map[b.account_id].count += 1;
    if (b.type === 'income') map[b.account_id].income += b.amount; else map[b.account_id].expense += b.amount;
  });
  return accounts.map(function (a) {
    const m = map[a.id] || { income: 0, expense: 0, count: 0 };
    return Object.assign({}, a, m, {
      icon: accountGlyph(a.type),
      incomeText: F.money(m.income), expenseText: F.money(m.expense),
    });
  });
}

function accountGlyph(type) {
  return { wechat: '微', alipay: '支', bank: '卡', cash: '现' }[type] || '账';
}

function accountBalances(accounts, allBills) {
  const map = {};
  allBills.forEach(function (b) {
    if (!map[b.account_id]) map[b.account_id] = { income: 0, expense: 0 };
    if (b.type === 'income') map[b.account_id].income += b.amount; else map[b.account_id].expense += b.amount;
  });
  return accounts.map(function (a) {
    const m = map[a.id] || { income: 0, expense: 0 };
    const balance = (a.initial_balance || 0) + m.income - m.expense;
    return {
      id: a.id, name: a.name, type: a.type, icon: accountGlyph(a.type),
      initial_balance: a.initial_balance || 0,
      balance: balance, balanceText: F.money(balance),
      initialText: F.money(a.initial_balance || 0),
      income: m.income, expense: m.expense,
    };
  });
}

function dailySeries(bills, dates, type) {
  const map = {};
  bills.forEach(function (b) {
    if (b.type !== type) return;
    map[b.date] = (map[b.date] || 0) + b.amount;
  });
  let max = 0;
  dates.forEach(function (d) { max = Math.max(max, map[d] || 0); });
  const todayKey = F.today();
  return dates.map(function (d) {
    const amount = map[d] || 0;
    return {
      date: d, label: F.shortLabel(d), amount: amount, amountText: F.money(amount),
      height: amount ? Math.max(6, Math.round((amount / (max || 1)) * 100)) : 0,
      isToday: d === todayKey,
    };
  });
}

function stateOf(pct) {
  if (pct >= 100) return 'over';
  if (pct >= 80) return 'amber';
  return 'ok';
}

function budgetProgress(month, bills, categories, budget) {
  const expense = bills.filter(function (b) { return b.type === 'expense' && b.date.slice(0, 7) === month; });
  const spent = summary(expense).expense;
  const setTotal = budget.total_budget || 0;
  const totalPct = setTotal ? Math.round((spent / setTotal) * 100) : 0;
  const byCat = {};
  expense.forEach(function (b) { byCat[b.category_id] = (byCat[b.category_id] || 0) + b.amount; });
  const cb = budget.category_budgets || {};
  const items = categories.filter(function (c) { return c.type === 'expense' && (cb[c.id] || 0) > 0; }).map(function (c) {
    const set = cb[c.id] || 0;
    const used = byCat[c.id] || 0;
    const pct = set ? Math.round((used / set) * 100) : 0;
    return {
      id: c.id, name: c.name, icon: c.icon,
      set: set, used: used, setText: F.money(set), usedText: F.money(used),
      pct: pct, width: Math.min(100, pct), state: stateOf(pct),
      restText: F.money(Math.abs(set - used)), isOver: pct >= 100,
    };
  }).sort(function (a, b) { return b.pct - a.pct; });
  return {
    month: month,
    total: {
      set: setTotal, spent: spent, setText: F.money(setTotal), spentText: F.money(spent),
      pct: totalPct, width: Math.min(100, totalPct), state: stateOf(totalPct),
      isSet: setTotal > 0, restText: F.money(Math.abs(setTotal - spent)), isOver: totalPct >= 100,
    },
    items: items,
  };
}

module.exports = {
  decorate, filterBills, summary, groupByDay, byCategory, byTag, tagBreakdown, byAccount,
  accountBalances, accountGlyph, dailySeries, budgetProgress, stateOf, mapById,
};
