// 周期账单模板与订阅看板。纯函数，1.5 B2。
// 无服务端、无后台定时：只在小程序「打开时」比对上次生成日期，由用户确认后本地补记。
const F = require('./format');

function rid() { return 'rc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7); }
function stamp() { return F.formatStamp(new Date()); }

function makeRecurring(input) {
  const i = input || {};
  const weekly = i.cadence === 'weekly';
  // day=0（周日）是合法值，不能用 `Number(i.day) || 1`，否则会被吞成 1。
  const rawDay = i.day === undefined || i.day === null || i.day === '' ? 1 : Number(i.day);
  const day = Math.max(weekly ? 0 : 1, Math.min(weekly ? 6 : 31, Number.isFinite(rawDay) ? rawDay : 1));
  return {
    id: i.id || rid(),
    name: String(i.name || '').trim().slice(0, 16),
    type: i.type === 'income' ? 'income' : 'expense',
    amount: Math.max(0, Math.round(Number(i.amount) || 0)),
    category_id: i.category_id || '',
    account_id: i.account_id || '',
    tags: Array.isArray(i.tags) ? i.tags.slice() : [],
    note: String(i.note || '').trim().slice(0, 60),
    cadence: weekly ? 'weekly' : 'monthly',
    day: day,
    interval: Math.max(1, Math.min(12, Number(i.interval) || 1)),
    enabled: i.enabled === false ? false : true,
    last_generated: i.last_generated || '',
    created_at: i.created_at || stamp(),
  };
}

function dateObj(s) { return new Date(String(s || F.today()).slice(0, 10) + 'T00:00:00'); }

// 从上一个发生日推进到下一次；monthly 遇到小月自动落到月末。
function advance(date, t) {
  const d = new Date(date.getTime());
  if (t.cadence === 'weekly') {
    const target = Number(t.day) || 0;
    let delta = (target - d.getDay() + 7) % 7;
    if (delta === 0) delta = 7;
    // interval=2 表示「隔周」，在找到下一次目标星期后再跳过整周。
    delta += 7 * (Math.max(1, Number(t.interval) || 1) - 1);
    d.setDate(d.getDate() + delta);
    return d;
  }
  d.setDate(1);
  d.setMonth(d.getMonth() + t.interval);
  const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(Number(t.day) || 1, dim));
  return d;
}

// 模板从「上次生成日」到今天之间应当发生的日期；最多 12 条，避免一次补太多。
function dueDates(t, today, limit) {
  const max = limit || 12;
  const now = today || F.today();
  const start = t.last_generated || String(t.created_at || '').slice(0, 10) || now;
  const out = [];
  let cursor = dateObj(start);
  for (let i = 0; i < max * 4 && out.length < max; i++) {
    cursor = advance(cursor, t);
    const d = F.formatDate(cursor);
    if (d > now) break;
    if (d > start) out.push(d);
  }
  return out;
}

function dueTemplates(list, today) {
  const now = today || F.today();
  return (list || []).filter(function (t) { return t && t.enabled !== false; }).map(function (t) {
    const dates = dueDates(t, now);
    return { id: t.id, name: t.name, amountText: F.money(t.amount), dates: dates, count: dates.length };
  }).filter(function (x) { return x.count > 0; });
}

function generatePayloads(t, dates) {
  return (dates || []).map(function (d) {
    return {
      type: t.type, amount: t.amount, category_id: t.category_id,
      account_id: t.account_id, tags: (t.tags || []).slice(),
      date: d, time: d + ' 09:00:00',
      note: t.note || t.name, source: 'recurring', recurring_id: t.id,
    };
  });
}

function markGenerated(list, idMap) {
  // idMap: { [id]: 'YYYY-MM-DD' }
  return (list || []).map(function (t) {
    return idMap[t.id] ? Object.assign({}, t, { last_generated: idMap[t.id] }) : t;
  });
}

function cadenceText(t) {
  if (t.cadence === 'weekly') {
    const w = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][Number(t.day) || 0];
    return '每 ' + t.interval + ' 周 · ' + w;
  }
  return '每 ' + t.interval + ' 月 · ' + (Number(t.day) || 1) + ' 日';
}

/**
 * 订阅看板：把打了「订阅 / 会员 / 自动续费」标签的账单按商户聚合，
 * 用近 12 个月实际支出估算年化与下次扣费日。纯本地只读。
 */
function subscriptionBoard(bills, tags, today) {
  const subIds = {};
  (tags || []).forEach(function (t) {
    if (/订阅|会员|自动续费|包月|包年/.test(String(t.name || ''))) subIds[t.id] = true;
  });
  const now = today || F.today();
  const yearAgo = F.formatDate(F.addMonths(now, -12));
  const map = {};
  (bills || []).forEach(function (b) {
    if (!(b.tags || []).some(function (id) { return subIds[id]; })) return;
    if (String(b.date || '') < yearAgo || b.date > now) return;
    const name = String(b.note || '').trim().split(/\s+/)[0] || '未命名订阅';
    if (!map[name]) map[name] = { name: name, count: 0, total: 0, last: '', first: '' };
    const r = map[name];
    r.count += 1;
    r.total += b.amount;
    if (!r.last || b.date > r.last) r.last = b.date;
    if (!r.first || b.date < r.first) r.first = b.date;
  });
  const rows = Object.keys(map).map(function (k) {
    const r = map[k];
    const months = Math.max(1, Math.round((dateObj(now) - dateObj(r.first)) / (30 * 86400000)));
    const perMonth = Math.round(r.total / months);
    const step = r.count > 1
      ? Math.max(1, Math.round((dateObj(r.last) - dateObj(r.first)) / ((r.count - 1) * 86400000)))
      : 30;
    const next = F.formatDate(new Date(dateObj(r.last).getTime() + step * 86400000));
    return {
      name: r.name, count: r.count, total: r.total, totalText: F.money(r.total),
      avgText: F.money(Math.round(r.total / r.count)),
      yearly: perMonth * 12, yearlyText: F.money(perMonth * 12), last: r.last,
      next: next < now ? now : next,
    };
  }).sort(function (a, b) { return b.yearly - a.yearly || b.count - a.count; });
  const yearly = rows.reduce(function (s, r) { return s + r.yearly; }, 0);
  return { rows: rows, count: rows.length, yearlyText: F.money(yearly) };
}

module.exports = {
  makeRecurring, dueDates, dueTemplates, generatePayloads, markGenerated,
  cadenceText, subscriptionBoard,
};
