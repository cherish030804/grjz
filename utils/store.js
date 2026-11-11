// v1 数据层：微信小程序本地 Storage。所有金额单位为「分」的整数。
const F = require('./format');

const K = {
  bills: 'fenli.v1.bills',
  categories: 'fenli.v1.categories',
  tags: 'fenli.v1.tags',
  accounts: 'fenli.v1.accounts',
  budgets: 'fenli.v1.budgets',
  meta: 'fenli.v1.meta',
};

const DEFAULT_EXPENSE = [
  ['餐饮', '🍜'], ['交通', '🚕'], ['购物', '🛍️'], ['居住', '🏠'], ['娱乐', '🎬'],
  ['医疗', '💊'], ['教育', '📚'], ['通讯', '📱'], ['人情', '🎁'], ['其他', '📦'],
];
const DEFAULT_INCOME = [
  ['工资', '💼'], ['兼职', '🧾'], ['理财', '📈'], ['红包', '🧧'], ['其他', '✨'],
];
const DEFAULT_TAGS = ['聚餐', '打车', '买菜', '通勤', '订阅', '旅行', '必要', '可省'];
const DEFAULT_ACCOUNTS = [
  ['微信', 'wechat'], ['支付宝', 'alipay'], ['银行卡', 'bank'], ['现金', 'cash'],
];

function hasWx() { return typeof wx !== 'undefined' && wx && typeof wx.getStorageSync === 'function'; }
function read(key, fallback) {
  if (!hasWx()) return fallback;
  try {
    const v = wx.getStorageSync(key);
    return v === '' || v === null || v === undefined ? fallback : v;
  } catch (e) { return fallback; }
}
function write(key, value) {
  if (!hasWx()) return false;
  try { wx.setStorageSync(key, value); return true; } catch (e) { return false; }
}
function uid(prefix) {
  return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function defaultCategories() {
  const now = F.formatStamp(new Date());
  const out = [];
  DEFAULT_EXPENSE.forEach(function (p, i) {
    out.push({ id: 'cat_e' + i, name: p[0], type: 'expense', icon: p[1], sort: i, budget: 0, is_default: true, created_at: now });
  });
  DEFAULT_INCOME.forEach(function (p, i) {
    out.push({ id: 'cat_i' + i, name: p[0], type: 'income', icon: p[1], sort: i, budget: 0, is_default: true, created_at: now });
  });
  return out;
}
function defaultTags() {
  const now = F.formatStamp(new Date());
  return DEFAULT_TAGS.map(function (n, i) {
    return { id: 'tag_' + i, name: n, use_count: 0, created_at: now };
  });
}
function defaultAccounts() {
  const now = F.formatStamp(new Date());
  return DEFAULT_ACCOUNTS.map(function (p, i) {
    return { id: 'acc_' + i, name: p[0], type: p[1], initial_balance: 0, sort: i, created_at: now };
  });
}

function init() {
  const meta = read(K.meta, null);
  if (meta && meta.initialized) return;
  if (!read(K.categories, null)) write(K.categories, defaultCategories());
  if (!read(K.tags, null)) write(K.tags, defaultTags());
  if (!read(K.accounts, null)) write(K.accounts, defaultAccounts());
  if (!read(K.bills, null)) write(K.bills, []);
  if (!read(K.budgets, null)) write(K.budgets, []);
  write(K.meta, { initialized: true, version: 1, created_at: F.formatStamp(new Date()) });
}

function getBills() { const v = read(K.bills, []); return Array.isArray(v) ? v : []; }
function getCategories() { const v = read(K.categories, []); return Array.isArray(v) ? v : []; }
function getTags() { const v = read(K.tags, []); return Array.isArray(v) ? v : []; }
function getAccounts() { const v = read(K.accounts, []); return Array.isArray(v) ? v : []; }
function getBudgets() { const v = read(K.budgets, []); return Array.isArray(v) ? v : []; }
function getMeta() { return read(K.meta, {}) || {}; }
function setMeta(patch) { write(K.meta, Object.assign({}, getMeta(), patch)); }

// 清空保护密码：只在本机保存加盐哈希，不存明文、不写入导出备份、不上传。
// 这是防误触/防他人误删的本地校验，不是密码学意义上的加密保护。
function hashPassword(pwd) {
  const s = 'fenli.v1.clear|' + String(pwd === null || pwd === undefined ? '' : pwd);
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b + c + i, 0x85ebca6b) >>> 0;
    b = (b ^ (b >>> 13)) >>> 0;
  }
  return 'v1.' + a.toString(16) + '.' + b.toString(16) + '.' + s.length;
}
function hasClearPassword() { return !!getMeta().clear_password_hash; }
function setClearPassword(pwd) { setMeta({ clear_password_hash: hashPassword(pwd) }); }
function verifyClearPassword(pwd) {
  const h = getMeta().clear_password_hash;
  return !!h && h === hashPassword(pwd);
}
function clearClearPassword() { setMeta({ clear_password_hash: '' }); }

function syncTagCounts() {
  const bills = getBills();
  const counts = {};
  bills.forEach(function (b) {
    (b.tags || []).forEach(function (id) { counts[id] = (counts[id] || 0) + 1; });
  });
  const tags = getTags().map(function (t) { return Object.assign({}, t, { use_count: counts[t.id] || 0 }); });
  write(K.tags, tags);
}

function addBill(payload) {
  const now = F.formatStamp(new Date());
  const bill = {
    id: uid('bill'),
    type: payload.type === 'income' ? 'income' : 'expense',
    amount: Math.round(payload.amount),
    category_id: payload.category_id,
    tags: Array.isArray(payload.tags) ? payload.tags.slice() : [],
    date: payload.date || F.today(),
    time: payload.time || now,
    note: payload.note || '',
    account_id: payload.account_id,
    source: payload.source || 'manual',
    screenshot_path: payload.screenshot_path || '',
    created_at: now,
    updated_at: now,
  };
  const bills = getBills();
  bills.push(bill);
  write(K.bills, bills);
  syncTagCounts();
  return bill;
}
function updateBill(id, patch) {
  const bills = getBills();
  let hit = null;
  const next = bills.map(function (b) {
    if (b.id !== id) return b;
    hit = Object.assign({}, b, patch, { id: b.id, created_at: b.created_at, updated_at: F.formatStamp(new Date()) });
    return hit;
  });
  if (!hit) return { ok: false, error: 'NOT_FOUND' };
  write(K.bills, next);
  syncTagCounts();
  return { ok: true, data: hit };
}
function removeBill(id) {
  const bills = getBills();
  const next = bills.filter(function (b) { return b.id !== id; });
  if (next.length === bills.length) return { ok: false, error: 'NOT_FOUND' };
  write(K.bills, next);
  syncTagCounts();
  return { ok: true };
}

function upsert(listKey, item, defaults) {
  const list = read(listKey, []) || [];
  if (item.id) {
    let found = false;
    const next = list.map(function (x) {
      if (x.id !== item.id) return x;
      found = true;
      return Object.assign({}, x, item);
    });
    if (!found) return { ok: false, error: 'NOT_FOUND' };
    write(listKey, next);
    return { ok: true, data: item };
  }
  const created = Object.assign({}, defaults || {}, item, { id: uid(listKey.split('.').pop()), created_at: F.formatStamp(new Date()) });
  list.push(created);
  write(listKey, list);
  return { ok: true, data: created };
}
function removeFrom(listKey, id) {
  const list = read(listKey, []) || [];
  const next = list.filter(function (x) { return x.id !== id; });
  if (next.length === list.length) return { ok: false, error: 'NOT_FOUND' };
  write(listKey, next);
  return { ok: true };
}

function addCategory(payload) {
  return upsert(K.categories, payload, { type: 'expense', icon: '📦', sort: getCategories().length, budget: 0, is_default: false });
}
function updateCategory(id, patch) { return upsert(K.categories, Object.assign({ id: id }, patch)); }
function removeCategory(id) {
  if (getBills().some(function (b) { return b.category_id === id; })) {
    return { ok: false, error: 'IN_USE', message: '这个分类下还有账单，先改掉这些账单的分类' };
  }
  return removeFrom(K.categories, id);
}

function addTag(payload) {
  const name = String(payload.name || '').trim();
  if (!name) return { ok: false, error: 'EMPTY_NAME' };
  if (getTags().some(function (t) { return t.name === name; })) return { ok: false, error: 'DUPLICATE', message: '已经有这个标签了' };
  return upsert(K.tags, { name: name }, { use_count: 0 });
}
function updateTag(id, patch) { return upsert(K.tags, Object.assign({ id: id }, patch)); }
function removeTag(id) {
  const bills = getBills();
  const next = bills.map(function (b) {
    if ((b.tags || []).indexOf(id) < 0) return b;
    return Object.assign({}, b, { tags: b.tags.filter(function (t) { return t !== id; }) });
  });
  write(K.bills, next);
  const res = removeFrom(K.tags, id);
  syncTagCounts();
  return res;
}

function addAccount(payload) {
  return upsert(K.accounts, payload, { type: 'other', initial_balance: 0, sort: getAccounts().length });
}
function updateAccount(id, patch) { return upsert(K.accounts, Object.assign({ id: id }, patch)); }
function removeAccount(id) {
  if (getBills().some(function (b) { return b.account_id === id; })) {
    return { ok: false, error: 'IN_USE', message: '这个账户下还有流水，先改掉这些账单的账户' };
  }
  return removeFrom(K.accounts, id);
}

function getBudget(month) {
  const list = getBudgets();
  return list.find(function (b) { return b.month === month; }) || { month: month, total_budget: 0, category_budgets: {} };
}
function setBudget(month, total, categoryBudgets) {
  const list = getBudgets();
  const idx = list.findIndex(function (b) { return b.month === month; });
  const item = { month: month, total_budget: Math.round(total || 0), category_budgets: categoryBudgets || {} };
  if (idx >= 0) list[idx] = item; else list.push(item);
  write(K.budgets, list);
  return item;
}

function exportAll() {
  return JSON.stringify({
    app: '分厘', version: 1, exported_at: F.formatStamp(new Date()),
    bills: getBills(), categories: getCategories(), tags: getTags(),
    accounts: getAccounts(), budgets: getBudgets(),
  }, null, 2);
}
function importAll(text) {
  const pwdHash = getMeta().clear_password_hash || '';
  let data;
  try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'BAD_JSON', message: '这段内容不是有效的 JSON' }; }
  if (!data || !Array.isArray(data.bills)) return { ok: false, error: 'BAD_SHAPE', message: '缺少账单数据' };
  write(K.bills, data.bills);
  write(K.categories, Array.isArray(data.categories) ? data.categories : defaultCategories());
  write(K.tags, Array.isArray(data.tags) ? data.tags : defaultTags());
  write(K.accounts, Array.isArray(data.accounts) ? data.accounts : defaultAccounts());
  write(K.budgets, Array.isArray(data.budgets) ? data.budgets : []);
  write(K.meta, { initialized: true, version: 1, created_at: F.formatStamp(new Date()), clear_password_hash: pwdHash });
  syncTagCounts();
  return { ok: true, count: data.bills.length };
}
function resetAll() {
  // 清空「账本数据」但保留清空密码，避免保护被一次清空动作顺带解除。
  const pwdHash = getMeta().clear_password_hash || '';
  Object.keys(K).forEach(function (k) { if (hasWx()) { try { wx.removeStorageSync(K[k]); } catch (e) {} } });
  init();
  if (pwdHash) setMeta({ clear_password_hash: pwdHash });
}
function applySeed(data) {
  const pwdHash = getMeta().clear_password_hash || '';
  write(K.bills, data.bills || []);
  write(K.categories, data.categories || getCategories());
  write(K.tags, data.tags || getTags());
  write(K.accounts, data.accounts || getAccounts());
  write(K.budgets, data.budgets || []);
  write(K.meta, { initialized: true, version: 1, created_at: F.formatStamp(new Date()), clear_password_hash: pwdHash });
  syncTagCounts();
}

module.exports = {
  K, init, uid,
  getBills, getCategories, getTags, getAccounts, getBudgets, getMeta, setMeta,
  hasClearPassword, setClearPassword, verifyClearPassword, clearClearPassword,
  addBill, updateBill, removeBill,
  addCategory, updateCategory, removeCategory,
  addTag, updateTag, removeTag,
  addAccount, updateAccount, removeAccount,
  getBudget, setBudget,
  exportAll, importAll, resetAll, applySeed, syncTagCounts,
};
