// 预算方法论与增量分析。纯函数、只读，1.4 B1 / B4。
// 1.5：inMonth 统一排除账户间转账，滚存 / 环比 / 热力 / 现金流一次生效。
const F = require('./format');
const T = require('./transfer');

function monthKey(s) { return String(s || '').slice(0, 7); }
function parts(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  return m ? { y: Number(m[1]), m: Number(m[2]) } : { y: 1970, m: 1 };
}
function prevMonth(month) {
  const p = parts(month);
  const d = new Date(p.y, p.m - 2, 1);
  return d.getFullYear() + '-' + F.pad(d.getMonth() + 1);
}
function daysInMonth(month) {
  const p = parts(month);
  return new Date(p.y, p.m, 0).getDate();
}
function sumOf(list) {
  let income = 0, expense = 0;
  (list || []).forEach(function (b) {
    if (b.type === 'income') income += b.amount; else expense += b.amount;
  });
  return { income: income, expense: expense, balance: income - expense, count: (list || []).length };
}
// 只取「可用于收支统计」的本月账单：成对转账不属于收入或支出，一律排除。
// 账户余额不经过这里，仍由 analytics.accountBalances() 用全量账单计算。
function inMonth(bills, month) {
  return T.excludeTransfers(bills || []).filter(function (b) { return monthKey(b.date) === month; });
}
function findBudget(budgets, month) {
  return (budgets || []).find(function (b) { return b && b.month === month; }) || null;
}

/**
 * B1 预算滚存：上月「预算 − 实际支出」的结余，开启时滚入本月可用额度。
 * 旧预算没有 carry_over 字段一律按关闭处理，超支不滚负数。
 */
function rollover(month, bills, budgets) {
  const pm = prevMonth(month);
  const prev = findBudget(budgets, pm), cur = findBudget(budgets, month) || {};
  const prevSpent = sumOf(inMonth(bills, pm)).expense;
  const curSpent = sumOf(inMonth(bills, month)).expense;
  const leftover = prev && prev.total_budget ? prev.total_budget - prevSpent : 0;
  const carry = cur.carry_over ? Math.max(0, leftover) : 0;
  const base = cur.total_budget || 0;
  return {
    month: month, prevMonth: pm,
    base: base, baseText: F.money(base),
    prevLeftover: leftover, prevLeftoverText: F.money(leftover),
    enabled: !!cur.carry_over,
    carryOver: carry, carryOverText: F.money(carry),
    effective: base + carry, effectiveText: F.money(base + carry),
    spent: curSpent, spentText: F.money(curSpent),
  };
}

/** B1 日均可用：剩余额度按本月剩余天数摊，并按当前速度估算还能撑几天。 */
function dailyAvailable(month, spent, effective, today) {
  const dim = daysInMonth(month);
  const dayNum = Number(String(today || '').slice(8, 10)) || 1;
  const day = Math.min(Math.max(1, dayNum), dim);
  const remainingDays = dim - day + 1;
  const rest = Math.max(0, (effective || 0) - (spent || 0));
  const perDay = Math.floor(rest / remainingDays);
  const pace = spent / day;
  const overspendDays = pace > 0 ? Math.floor(rest / pace) : null;
  return {
    remainingDays: remainingDays, rest: rest, restText: F.money(rest),
    perDay: perDay, perDayText: F.money(perDay),
    paceText: F.money(Math.round(pace)),
    overspendDays: overspendDays,
    paceHint: pace > 0 && overspendDays !== null
      ? '按目前每天 ' + F.money(Math.round(pace)) + ' 的速度，还能撑约 ' + overspendDays + ' 天'
      : '本月还没有支出，暂不预测超支日',
  };
}

/** B4 环比：本月与上月收支逐项比较。 */
function momCompare(bills, month) {
  const pm = prevMonth(month);
  const cur = sumOf(inMonth(bills, month)), prev = sumOf(inMonth(bills, pm));
  const pct = function (a, b) { return b ? Math.round(((a - b) / b) * 100) : (a ? 100 : 0); };
  return {
    month: month, prevMonth: pm, cur: cur, prev: prev,
    incomePct: pct(cur.income, prev.income), expensePct: pct(cur.expense, prev.expense),
    incomeText: F.money(cur.income), expenseText: F.money(cur.expense),
    prevIncomeText: F.money(prev.income), prevExpenseText: F.money(prev.expense),
  };
}

/** B4 日历热力：本月每天支出强度，按周排列的 7 列格子。 */
function calendarHeat(bills, month, today) {
  const dim = daysInMonth(month);
  const p = parts(month);
  const map = {};
  inMonth(bills, month).forEach(function (b) {
    if (b.type !== 'expense') return;
    map[b.date] = (map[b.date] || 0) + b.amount;
  });
  let max = 0;
  Object.keys(map).forEach(function (k) { max = Math.max(max, map[k]); });
  const first = new Date(p.y, p.m - 1, 1).getDay();
  const cells = [];
  for (let i = 0; i < first; i++) cells.push({ key: 'blank_' + i, blank: true, level: 0 });
  for (let d = 1; d <= dim; d++) {
    const date = month + '-' + F.pad(d);
    const amount = map[date] || 0;
    cells.push({
      key: date, blank: false, date: date, day: d, amount: amount,
      amountText: F.money(amount),
      level: amount ? Math.min(4, Math.max(1, Math.ceil((amount / (max || 1)) * 4))) : 0,
      isToday: date === (today || F.today()),
    });
  }
  return { month: month, cells: cells, max: max, maxText: F.money(max), days: dim };
}

/** B4 现金流：收入分类 → 结余 → 支出分类，用纯 CSS 横条呈现，不引图表库。 */
function cashFlow(bills, month, categories) {
  const cm = {};
  (categories || []).forEach(function (c) { cm[c.id] = c; });
  const inc = {}, exp = {};
  inMonth(bills, month).forEach(function (b) {
    // 分类被删掉时用账单上冻结的名字，别把历史支出并进「未分类」。
    const name = (cm[b.category_id] && cm[b.category_id].name) || b.category_name || '未分类';
    const target = b.type === 'income' ? inc : exp;
    target[name] = (target[name] || 0) + b.amount;
  });
  const rows = function (map) {
    return Object.keys(map).map(function (name) {
      return { name: name, amount: map[name], amountText: F.money(map[name]) };
    }).sort(function (a, b) { return b.amount - a.amount; });
  };
  // 先按全量算总额，再只展示前 6 行；否则分类超过 6 个时「结余」会把
  // 第 7 个及之后的收支漏掉，现金流卡片的总额与统计汇总对不上。
  const allIncomes = rows(inc), allExpenses = rows(exp);
  const incomes = allIncomes.slice(0, 6), expenses = allExpenses.slice(0, 6);
  const totalIncome = allIncomes.reduce(function (s, r) { return s + r.amount; }, 0);
  const totalExpense = allExpenses.reduce(function (s, r) { return s + r.amount; }, 0);
  const pct = function (v, t) { return t ? Math.max(2, Math.round((v / t) * 100)) : 0; };
  incomes.forEach(function (r) { r.width = pct(r.amount, totalIncome); });
  expenses.forEach(function (r) { r.width = pct(r.amount, totalExpense); });
  return {
    month: month, incomes: incomes, expenses: expenses,
    totalIncome: totalIncome, totalExpense: totalExpense,
    totalIncomeText: F.money(totalIncome), totalExpenseText: F.money(totalExpense),
    balance: totalIncome - totalExpense, balanceText: F.money(totalIncome - totalExpense),
  };
}

module.exports = {
  monthKey, prevMonth, daysInMonth, sumOf, inMonth,
  rollover, dailyAvailable, momCompare, calendarHeat, cashFlow,
};
