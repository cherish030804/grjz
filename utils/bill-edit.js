// 账单就地编辑：把某一笔账单摊成可编辑的表单，并做校验 / 组装补丁。
// 纯函数、只读，不直接写库——由页面在用户确认后调用 store.updateBill()。
// 独立于「首页记一笔」的表单状态，编辑过程不会碰首页正在填的金额、备注与分类。
const F = require('./format');
const BT = require('./bill-time');

function yuanText(fen) {
  return F.money(Math.round(Number(fen) || 0)).replace(/,/g, '');
}

/**
 * 由账单生成编辑表单。分类 / 账户只放当前这套里存在的选项，
 * 账单引用的分类或账户已被删除时补一个「已删除」占位，避免下拉里空着。
 * ctx: { categories, accounts, tags }
 */
function formOf(bill, ctx) {
  const b = bill || {};
  const c = ctx || {};
  const type = b.type === 'income' ? 'income' : 'expense';
  const cats = (c.categories || []).filter(function (x) { return !x.type || x.type === type; });
  const accs = (c.accounts || []);
  const tags = (c.tags || []).filter(function (t) { return (t.type === 'income' ? 'income' : 'expense') === type; });
  const catName = {};
  cats.forEach(function (x) { catName[x.id] = x.name; });

  let catId = b.category_id || '';
  if (catId && !catName[catId]) {
    cats.push({ id: catId, name: '（已删除的分类）', icon: '他', missing: true });
  } else if (!catId && cats.length) {
    catId = cats[0].id;
  }
  let accId = b.account_id || '';
  if (accId && !accs.some(function (a) { return a.id === accId; })) {
    accs.push({ id: accId, name: '（已删除的账户）', missing: true });
  } else if (!accId && accs.length) {
    accId = accs[0].id;
  }

  // 已删除的标签也要留在表单里并默认选中：旧版只保留现存 id，用户打开编辑
  // 随便改个备注再保存，patch.tags 就把这些 id 一起丢了，冻结名字随之消失。
  // 补一个占位项让用户看得见、也能主动取消，而不是替他默默删掉。
  const owned = (b.tags || []).slice();
  const tagNames = Array.isArray(b.tag_names) ? b.tag_names : [];
  const tagOpts = tags.map(function (t) {
    return { id: t.id, name: t.name, selected: owned.indexOf(t.id) >= 0 };
  });
  owned.forEach(function (id, i) {
    if (tags.some(function (t) { return t.id === id; })) return;
    tagOpts.push({
      id: id, name: '（已删除的标签：' + (tagNames[i] || '未命名') + '）',
      selected: true, missing: true,
    });
  });

  return {
    id: b.id,
    type: type,
    amountStr: yuanText(b.amount),
    categoryId: catId,
    accountId: accId,
    date: b.date || F.today(),
    time: BT.clockOf(b.time) || F.formatTime(new Date()),
    note: b.note || '',
    tagIds: owned,
    categories: cats.map(function (x) {
      return { id: x.id, name: x.name, selected: x.id === catId };
    }),
    accounts: accs.map(function (x) {
      return { id: x.id, name: x.name, selected: x.id === accId };
    }),
    tags: tagOpts,
    error: '',
  };
}

/**
 * 金额输入框的清洗：编辑面板用系统数字键盘直接改金额，输入过程中要一边挡掉
 * 非法字符（第二个小数点、三位小数、超过 9 位整数），否则用户能打出保存时才报错的串。
 * 规则与首页记账键盘一致：9 位整数 + 2 位小数。
 */
function cleanAmount(input) {
  let s = String(input == null ? '' : input).replace(/[^\d.]/g, '');
  const dot = s.indexOf('.');
  if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, '');
  const parts = s.split('.');
  const int = parts[0].slice(0, 9);
  if (parts.length < 2) return int;
  return int + '.' + parts[1].slice(0, 2);
}

/**
 * 校验表单并组装 updateBill 需要的补丁。
 * 返回 { ok, error, patch }；patch 里不含 id / created_at，由 store 负责保留。
 */
function buildPatch(form) {
  const f = form || {};
  const fen = F.yuanToFen(f.amountStr || '0') || 0;
  if (fen <= 0) return { ok: false, error: '金额要大于 0' };
  if (!f.categoryId) return { ok: false, error: '先选一个分类' };
  if (!f.accountId) return { ok: false, error: '先选一个账户' };
  const date = f.date || F.today();
  const time = /^\d{2}:\d{2}$/.test(f.time || '') ? f.time : '00:00';
  return {
    ok: true,
    patch: {
      type: f.type === 'income' ? 'income' : 'expense',
      amount: fen,
      category_id: f.categoryId,
      account_id: f.accountId,
      date: date,
      // 账单里 time 是完整时间戳，这里按新日期 + 时分重组，避免编辑日期后还留着旧日期
      time: date + ' ' + time + ':00',
      note: String(f.note || '').trim().slice(0, 60),
      tags: (f.tagIds || []).slice(),
    },
  };
}

module.exports = { formOf, cleanAmount, buildPatch };
