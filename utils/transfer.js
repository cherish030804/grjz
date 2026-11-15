// 账户间转账：成对账单 + 同一个 pair_id，统计口径抵消。纯函数，1.5 B3。
// 不改账单 type、不改已有字段语义：老账单没有 pair_id 就完全不受影响。
const F = require('./format');

function pairId() { return 'pair_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); }

/**
 * 生成一进一出两条 payload。expense 挂在转出账户，income 挂在转入账户，金额相同。
 * categoryIds: { expense, income } —— 通常传各自套里的「其他」，统计里会被排除。
 */
function makePair(input) {
  const i = input || {};
  const pid = i.pair_id || pairId();
  const amount = Math.round(Number(i.amount) || 0);
  const date = i.date || F.today();
  const time = i.time || (date + ' ' + F.formatTime(new Date()) + ':00');
  const common = {
    amount: amount, date: date, time: time,
    note: String(i.note || '账户间转账').trim().slice(0, 60),
    tags: Array.isArray(i.tags) ? i.tags.slice() : [],
    pair_id: pid, source: 'transfer',
  };
  return [
    Object.assign({}, common, {
      type: 'expense', account_id: i.from_account_id || '',
      category_id: i.expense_category_id || '', transfer_side: 'out',
    }),
    Object.assign({}, common, {
      type: 'income', account_id: i.to_account_id || '',
      category_id: i.income_category_id || '', transfer_side: 'in',
    }),
  ];
}

function isTransfer(b) { return !!(b && b.pair_id); }
// 统计口径：转账两条互相抵消，不虚增收入 / 支出 / 预算 / 分类占比。
// 账户余额仍用全量账单计算（一个账户减、一个账户加，总额不变）。
function excludeTransfers(bills) {
  return (bills || []).filter(function (b) { return !isTransfer(b); });
}
function groupPairs(bills) {
  const map = {};
  (bills || []).forEach(function (b) {
    if (!b.pair_id) return;
    if (!map[b.pair_id]) map[b.pair_id] = { pair_id: b.pair_id, date: b.date, amount: b.amount, note: b.note, out: null, in: null };
    const r = map[b.pair_id];
    if (b.transfer_side === 'out' || b.type === 'expense') r.out = b;
    else r.in = b;
  });
  return Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); });
}

module.exports = { pairId, makePair, isTransfer, excludeTransfers, groupPairs };
