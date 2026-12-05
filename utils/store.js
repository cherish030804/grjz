// v1 数据层：微信小程序本地 Storage。所有金额单位为「分」的整数。
// 1.3 起新增 rules / templates / recurring / undo 四个 key；前三个随账号存档换入换出，
// undo 是「当前会话的瞬时后悔药」，不进存档、切换账号时清空，避免跨账号撤销串号。
const F = require('./format');
const R = require('./reorder');
const T = require('./transfer');
const H = require('./health');
const BT = require('./bill-time');
const LOG = require('./op-log');

const K = {
  bills: 'fenli.v1.bills',
  categories: 'fenli.v1.categories',
  tags: 'fenli.v1.tags',
  accounts: 'fenli.v1.accounts',
  budgets: 'fenli.v1.budgets',
  meta: 'fenli.v1.meta',
  rules: 'fenli.v1.rules',
  templates: 'fenli.v1.templates',
  recurring: 'fenli.v1.recurring',
  undo: 'fenli.v1.undo',
};
// 新增 key 一律走「读不到就当空数组」的兼容路径，老用户 Storage 无需迁移即可运行。
const LIST_KEYS = ['rules', 'templates', 'recurring', 'undo'];

// 1.5：图标版本。老版本的默认分类用 emoji，部分安卓机型缺字形、基线不齐，
// 会把分类格子与统计列表的文字挤歪；升级时幂等换成单字，用户自定义图标不动。
const ICON_VERSION = 2;

// 1.5：默认分类图标统一成单字。部分安卓机型的 emoji 字形缺失、基线不齐，
// 会让分类格子和统计列表的文字错位；用户自定义图标仍可自由填写，不做限制。
const DEFAULT_EXPENSE = [
  ['餐饮', '食'], ['交通', '行'], ['购物', '购'], ['居住', '居'], ['娱乐', '娱'],
  ['医疗', '医'], ['教育', '学'], ['通讯', '讯'], ['人情', '礼'], ['其他', '他'],
];
const DEFAULT_INCOME = [
  ['工资', '薪'], ['兼职', '兼'], ['理财', '财'], ['红包', '包'], ['其他', '他'],
];
// 标签分两套：支出 / 收入各一份，互不共用。支出沿用旧 id（tag_0…），
// 示例账本与老数据里的引用都能继续对上；收入用 tag_i 前缀另起一套。
const DEFAULT_TAGS_EXPENSE = ['聚餐', '打车', '买菜', '通勤', '订阅', '旅行', '必要', '可省'];
const DEFAULT_TAGS_INCOME = ['工资', '奖金', '兼职', '红包', '报销', '理财收益', '退款', '其他'];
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
// 分类和标签都分「支出 / 收入」两套实体，判定口径全站统一：只有显式 type=income 才算收入，
// 缺省 / 脏数据一律归支出。同名跨套必须按 id 区分，不能按名字合并。
function scopeOf(x) { return x && x.type === 'income' ? 'income' : 'expense'; }
function tagType(t) { return scopeOf(t); }
function normalizeTagType(type) { return type === 'income' ? 'income' : 'expense'; }

function defaultTags() {
  const now = F.formatStamp(new Date());
  const mk = function (names, type, prefix) {
    return names.map(function (n, i) {
      return { id: prefix + i, name: n, type: type, use_count: 0, created_at: now };
    });
  };
  return mk(DEFAULT_TAGS_EXPENSE, 'expense', 'tag_').concat(mk(DEFAULT_TAGS_INCOME, 'income', 'tag_i'));
}
function starterIncomeTags() {
  return defaultTags().filter(function (t) { return t.type === 'income'; });
}
function defaultAccounts() {
  const now = F.formatStamp(new Date());
  return DEFAULT_ACCOUNTS.map(function (p, i) {
    return { id: 'acc_' + i, name: p[0], type: p[1], initial_balance: 0, sort: i, created_at: now };
  });
}

// 老版本只有一套标签（没有 type 字段）。升级时按账单引用推断归属：
// 只被收入账单用过 -> 归收入；未用过 / 只被支出用过 -> 归支出；
// 两种账单都用过 -> 保留为支出，另外复制一份同名收入标签，把收入账单改挂到副本，
// 这样「支出和收入不再共用一套」对历史账单也成立。函数幂等，可反复调用。
function migrateTagTypes() {
  const tags = getTags();
  if (!tags.length || tags.every(function (t) { return t && t.type; })) return false;
  const bills = getBills().slice();
  const ref = { expense: {}, income: {} };
  bills.forEach(function (b) {
    const k = normalizeTagType(b.type);
    (b.tags || []).forEach(function (id) { ref[k][id] = (ref[k][id] || 0) + 1; });
  });
  const clones = {};
  const extra = [];
  const nextTags = tags.map(function (t) {
    if (!t) return t;
    const out = Object.assign({}, t);
    if (out.type) return out;
    const e = ref.expense[out.id] || 0;
    const i = ref.income[out.id] || 0;
    if (i > 0 && e === 0) { out.type = 'income'; return out; }
    out.type = 'expense';
    if (i > 0 && e > 0) {
      const copy = Object.assign({}, out, { id: uid('tag_i'), type: 'income', use_count: 0, last_used_at: '' });
      clones[out.id] = copy.id;
      extra.push(copy);
    }
    return out;
  });
  let billsChanged = false;
  const nextBills = bills.map(function (b) {
    if (normalizeTagType(b.type) !== 'income') return b;
    const old = b.tags || [];
    const next = old.map(function (id) { return clones[id] || id; });
    if (next.join('|') === old.join('|')) return b;
    billsChanged = true;
    return Object.assign({}, b, { tags: next });
  });
  write(K.tags, nextTags.concat(extra));
  if (billsChanged) write(K.bills, nextBills);
  syncTagCounts();
  return true;
}

// 只在「首次升级到两套标签」时补一组收入默认标签；用户之后主动删空不会又被补回来。
function ensureStarterIncomeTags() {
  const tags = getTags();
  if (tags.some(function (t) { return t && t.type === 'income'; })) return false;
  const exist = {};
  tags.forEach(function (t) { if (t) exist[t.id] = true; });
  const add = starterIncomeTags().filter(function (t) { return !exist[t.id]; });
  if (!add.length) return false;
  write(K.tags, tags.concat(add));
  return true;
}

// 幂等：按「默认分类 id」逐项校正，只改 is_default 且图标仍是旧值的项。
// 用户自己建的分类、以及把默认分类改名/换过图标的情况都不受影响。
function migrateDefaultIcons() {
  const icons = {};
  DEFAULT_EXPENSE.forEach(function (p, i) { icons['cat_e' + i] = p[1]; });
  DEFAULT_INCOME.forEach(function (p, i) { icons['cat_i' + i] = p[1]; });
  const cats = getCategories();
  let changed = false;
  const next = cats.map(function (c) {
    if (!c || !c.is_default || !icons[c.id] || c.icon === icons[c.id]) return c;
    changed = true;
    return Object.assign({}, c, { icon: icons[c.id] });
  });
  if (changed) write(K.categories, next);
  return changed;
}

// 历史上有几个入口只写了 "09:51" 这类裸 HH:MM（Excel 导入、OCR、模板），
// 而展示层按完整时间戳解析，会出现 NaN:NaN。这里把库里所有账单的 time
// 补成 "YYYY-MM-DD HH:MM:SS"；幂等、无变化不写库，也不进 undo（纯显示修正）。
// 不用版本号跳过：账号切换恢复存档、导入旧备份都可能重新带回脏数据。
function migrateBillTimes() {
  const out = BT.migrateBills(getBills(), '12:00');
  if (out.changed) write(K.bills, out.bills);
  return out.changed;
}

function init() {
  if (!read(K.tags, null)) write(K.tags, defaultTags());
  let meta = read(K.meta, null) || {};
  // 用 `Number(x) || 0`：老数据没有版本号时 Number(undefined) 是 NaN，
  // 直接 `NaN < 2` 会是 false，迁移反而被跳过。
  if ((Number(meta.tags_version) || 0) < 2) {
    migrateTagTypes();
    ensureStarterIncomeTags();
    setMeta({ tags_version: 2 });
    meta = getMeta();
  }
  // 1.3 新增 key：老用户手机上没有，补成空数组即可，不动任何已有数据。
  LIST_KEYS.forEach(function (k) { if (!read(K[k], null)) write(K[k], []); });
  // 1.5：老账本的默认分类 emoji 换成单字；只跑一次，之后靠 icon_version 跳过。
  if ((Number(meta.icon_version) || 0) < ICON_VERSION) {
    migrateDefaultIcons();
    setMeta({ icon_version: ICON_VERSION });
    meta = getMeta();
  }
  // 老账本没有引用名快照：启动时补一次，之后分类/标签/账户被删除也不会丢历史语义。
  // 幂等且无变化不写库，对新用户是空操作。
  backfillRefNames();
  // 历史脏 time（裸 HH:MM / NaN:NaN）补成完整时间戳，修掉账单页的 NaN:NaN。
  migrateBillTimes();
  if (meta.initialized) return;
  if (!read(K.categories, null)) write(K.categories, defaultCategories());
  if (!read(K.accounts, null)) write(K.accounts, defaultAccounts());
  if (!read(K.bills, null)) write(K.bills, []);
  if (!read(K.budgets, null)) write(K.budgets, []);
  write(K.meta, {
    initialized: true, version: 1, tags_version: 2, icon_version: ICON_VERSION,
    schema: SCHEMA, created_at: F.formatStamp(new Date()),
  });
}

function getRules() { const v = read(K.rules, []); return Array.isArray(v) ? v : []; }
function getTemplates() { const v = read(K.templates, []); return Array.isArray(v) ? v : []; }
function getRecurring() { const v = read(K.recurring, []); return Array.isArray(v) ? v : []; }
function setRules(list) {
  const next = Array.isArray(list) ? list : [];
  const before = getRules();
  if (!write(K.rules, next)) return false;
  logListDiff('规则', before, next, function (r) { return (r.keyword || '未命名') + '（' + (r.type === 'income' ? '收入' : '支出') + '）'; });
  return true;
}
function setTemplates(list) {
  const next = Array.isArray(list) ? list : [];
  const before = getTemplates();
  if (!write(K.templates, next)) return false;
  logListDiff('模板', before, next, function (t) { return t.name || '未命名'; });
  return true;
}
function setRecurring(list) {
  const next = Array.isArray(list) ? list : [];
  const before = getRecurring();
  if (!write(K.recurring, next)) return false;
  logListDiff('周期订阅', before, next, function (t) { return t.name || '未命名'; });
  return true;
}

// 调用方一律先 .slice() 再 push：某些宿主/桩件的 getStorageSync 直接返回 Storage
// 里的数组引用，先改后写的话，即使 write 失败，内存里的账本也已经被改脏了。
function getBills() { const v = read(K.bills, []); return Array.isArray(v) ? v : []; }
function getCategories() { const v = read(K.categories, []); return Array.isArray(v) ? v : []; }
// 不传 type = 两套全部；传 'expense' / 'income' = 只取对应的一套。
function getTags(type) {
  const v = read(K.tags, []);
  const list = Array.isArray(v) ? v : [];
  if (!type) return list;
  const t = normalizeTagType(type);
  return list.filter(function (x) { return tagType(x) === t; });
}
function getAccounts() { const v = read(K.accounts, []); return Array.isArray(v) ? v : []; }
function getBudgets() { const v = read(K.budgets, []); return Array.isArray(v) ? v : []; }
function getMeta() { return read(K.meta, {}) || {}; }
function setMeta(patch) { write(K.meta, Object.assign({}, getMeta(), patch)); }

// ---- 增量撤销日志（1.3）----
// 单笔账单的增删改只记受影响的实体；清空 / 导入 / 恢复 / 删档案这类整体操作记一条
// 「检查点」，把当时的完整账本写进 USER_DATA_PATH 文件，不占 Storage 的单 key 额度。
const UNDO_LIMIT = 20;
function getUndo() { const v = read(K.undo, []); return Array.isArray(v) ? v : []; }
function clearUndo() { write(K.undo, []); }
function undoInfo() {
  const log = getUndo();
  const e = log.length ? log[log.length - 1] : null;
  if (!e) return { available: false, label: '', op: '', count: 0 };
  // 撤销入口不能只看日志条数：上一条可能是「业务写成功但撤销日志没落盘」的残留，
  // 也可能是检查点文件被提前删掉的孤儿。两种情况下点了都撤不回，必须如实告知。
  if (e.writeOk === false) {
    return { available: false, label: '', op: '', count: log.length, reason: 'UNDO_WRITE_FAILED' };
  }
  if (e.checkpoint && !readCheckpoint(e.checkpoint)) {
    return { available: false, label: '', op: '', count: log.length, reason: 'CHECKPOINT_MISSING' };
  }
  return { available: true, label: e.label || '上一步操作', op: e.op, count: log.length };
}

function checkpointPath() {
  if (!hasWx() || !wx.env || !wx.env.USER_DATA_PATH) return '';
  return String(wx.env.USER_DATA_PATH) + '/fenli_checkpoint_' + uid('cp') + '.json';
}
function writeCheckpoint(snap) {
  const p = checkpointPath();
  if (!p || typeof wx.getFileSystemManager !== 'function') return '';
  try { wx.getFileSystemManager().writeFileSync(p, JSON.stringify(snap), 'utf8'); return p; }
  catch (e) { return ''; }
}
function readCheckpoint(p) {
  if (!p || !hasWx() || typeof wx.getFileSystemManager !== 'function') return null;
  try {
    const txt = wx.getFileSystemManager().readFileSync(p, 'utf8');
    return JSON.parse(typeof txt === 'string' ? txt : String(txt));
  } catch (e) { return null; }
}
function dropCheckpoint(p) {
  if (!p || !hasWx() || typeof wx.getFileSystemManager !== 'function') return;
  try { wx.getFileSystemManager().unlinkSync(p); } catch (e) {}
}

function recordUndo(entry) {
  const log = getUndo();
  const saved = Object.assign({ id: uid('undo'), ts: F.formatStamp(new Date()) }, entry);
  log.push(saved);
  // 先只收集被淘汰条目的检查点路径，等新日志真正落盘后再删文件。
  // 否则写失败时磁盘上仍是旧日志（还引用这些检查点），文件却已删除 ——
  // 用户点撤销会报 CHECKPOINT_MISSING，同时新条目的检查点变成没人引用的孤儿。
  const evicted = [];
  while (log.length > UNDO_LIMIT) {
    const old = log.shift();
    if (old && old.checkpoint) evicted.push(old.checkpoint);
  }
  // 撤销日志写失败时，业务数据本身已落库，绝不能因为日志失败而回滚或谎报业务失败。
  // 但要如实标记：调用方（runCheckpoint 回滚、UI 撤销入口）据此反映「没有可用撤销」，
  // 不能让用户以为「可以撤销上一步」而实际日志从未落盘。
  saved.writeOk = write(K.undo, log);
  if (saved.writeOk) evicted.forEach(dropCheckpoint);
  return saved;
}
function makeCheckpointEntry(label) {
  const snap = snapshot();
  const p = writeCheckpoint(snap);
  // 写文件失败时把快照直接塞进日志兜底，保证「清空」仍然有后悔药。
  return { op: 'checkpoint', label: label, checkpoint: p, snap: p ? null : snap, count: snap.bills.length };
}
function checkpointUndo(label) {
  return recordUndo(makeCheckpointEntry(label));
}

// 把一组同步写入包成一个整体撤销步骤（Excel 导入：新建分类/标签/账户 + 批量写账单）。
// fn 返回 { ok:false } 或抛错时，恢复到进入前的快照，并丢弃这次操作产生的撤销日志；
// 成功时检查点保留为唯一一条撤销记录，撤销一次即可把整次批量写入撤回。
// 回滚本身失败时返回 rolledBack:false，调用方必须如实告知用户，不能谎称已恢复。
function rollbackCheckpoint(entry) {
  const log = getUndo();
  let index = -1;
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i] && log[i].id === entry.id) { index = i; break; }
  }
  if (index < 0) return false;
  const snap = entry.checkpoint ? readCheckpoint(entry.checkpoint) : entry.snap;
  if (!snap) return false;
  if (!restore(snap, snapshot())) return false;
  // 检查点之后可能还有这次操作留下的日志，一并丢弃，避免撤销一个已经回滚的中间态。
  const dropped = log.slice(index);
  const next = log.slice(0, index);
  const cleared = write(K.undo, next);
  if (cleared) {
    dropped.forEach(function (e) {
      if (e && e.checkpoint && e.id !== entry.id) dropCheckpoint(e.checkpoint);
    });
    if (entry.checkpoint) dropCheckpoint(entry.checkpoint);
  }
  return true;
}
function runCheckpoint(label, fn) {
  const entry = checkpointUndo(label);
  // 检查点写失败（配额满）时，本次批量操作的撤销入口并不存在。
  // 仍照常执行业务，但在成功结果上标注 undoAvailable:false，让调用方如实告知用户。
  const undoOk = !!(entry && entry.writeOk);
  let result;
  try {
    result = fn();
  } catch (e) {
    return {
      ok: false, error: 'TASK_FAILED',
      message: String((e && e.message) || e),
      rolledBack: rollbackCheckpoint(entry),
    };
  }
  if (result && result.ok === false) {
    return Object.assign({}, result, { rolledBack: rollbackCheckpoint(entry) });
  }
  if (!undoOk) {
    return Object.assign({}, result || {}, {
      undoAvailable: false,
      message: '写入已完成，但本机存储空间不足，撤销记录未能保存；请导出备份，本次操作无法通过「撤销上一步」退回',
    });
  }
  return result;
}

// 单 key 1MB / 总量 10MB 写满时 setStorageSync 会抛错。以前所有写入点都不检查
// write() 的返回值：账单没落库却记了 undo、周期模板仍推进，用户看到「成功」但数据丢了。
// 统一收口：写账单成功才允许记日志 / 推进模板。
function commitBills(bills) {
  if (!write(K.bills, bills)) return false;
  syncTagCounts();
  return true;
}
function writeFailed() {
  return { ok: false, error: 'WRITE_FAILED', message: '本机存储空间不足或写入失败，数据未改动；请先导出备份并清理空间' };
}

// ---- 操作日志 ----
// 和工量本同一套口径：增删改查都留痕，写在数据层而不是页面里，
// 这样无论从账单页、OCR、周期补记还是导入进来，都跑不出同一处收口。
// 日志失败绝不影响业务写入：包一层 try，Storage 写满时宁可丢日志也不能丢账单。
function logOp(action, detail) {
  try { LOG.add(LOG.KEY_LEDGER, action, detail); } catch (e) {}
}
function moneyText(fen) { return (Math.round(Number(fen) || 0) / 100).toFixed(2); }
// 账单摘要：「11-28 14:30 · 餐饮 · 微信 · 32.50 元 · #必要 · 午饭」
// 和工量本 recordService.brief() 同一形态：日期时间 + 主体 + 数量。
function billBrief(b) {
  if (!b) return '';
  const c = catalog();
  const cat = b.category_name || c.cm[b.category_id] || '未分类';
  const acc = b.account_name || c.am[b.account_id] || '未选账户';
  const parts = [
    String(b.date || '').slice(5),
    String(b.time || '').slice(11, 16),
    cat,
    acc,
    (b.type === 'income' ? '+' : '') + moneyText(b.amount) + ' 元',
  ].filter(function (x) { return !!x; });
  const tags = (b.tag_names || []).filter(Boolean);
  if (tags.length) parts.push('#' + tags.join(' #'));
  if (b.note) parts.push('· ' + String(b.note).slice(0, 24));
  return parts.join(' · ');
}
// 修改前后的差异摘要：只报真正变了的那几项，改个备注就别把整条账单重写一遍。
function billDiff(before, after) {
  if (!before || !after) return '';
  const bits = [];
  if (before.amount !== after.amount) bits.push('金额 ' + moneyText(before.amount) + '→' + moneyText(after.amount));
  if (before.type !== after.type) bits.push('收支 ' + (before.type === 'income' ? '收入' : '支出') + '→' + (after.type === 'income' ? '收入' : '支出'));
  if (before.date !== after.date) bits.push('日期 ' + before.date + '→' + after.date);
  if (String(before.time || '').slice(11, 16) !== String(after.time || '').slice(11, 16)) {
    bits.push('时间 ' + String(before.time || '').slice(11, 16) + '→' + String(after.time || '').slice(11, 16));
  }
  if (before.category_id !== after.category_id) bits.push('分类 ' + (before.category_name || '未分类') + '→' + (after.category_name || '未分类'));
  if (before.account_id !== after.account_id) bits.push('账户 ' + (before.account_name || '未选') + '→' + (after.account_name || '未选'));
  if (JSON.stringify(before.tags || []) !== JSON.stringify(after.tags || [])) bits.push('标签已改');
  if ((before.note || '') !== (after.note || '')) bits.push('备注已改');
  return bits.length ? '（' + bits.join('，') + '）' : '';
}
// 这些字段每次都会变（计数器 / 时间戳），不能算「用户改了这条规则」。
const NOISE_FIELDS = { hit_count: 1, use_count: 1, last_used_at: 1, updated_at: 1, last_generated: 1 };
function entitySig(obj) {
  const out = {};
  Object.keys(obj || {}).forEach(function (k) {
    if (NOISE_FIELDS[k]) return;
    out[k] = obj[k];
  });
  return JSON.stringify(out);
}
// 列表型数据（规则 / 模板 / 周期订阅）只有 setX(list) 一个写入口，
// 靠前后两份列表对比反推出「新增 / 修改 / 删除」，页面不用各自记得写日志。
function logListDiff(noun, oldList, newList, nameOf) {
  const oldById = {}, newById = {};
  (oldList || []).forEach(function (x) { if (x && x.id) oldById[x.id] = x; });
  (newList || []).forEach(function (x) { if (x && x.id) newById[x.id] = x; });
  const pick = function (x) { return nameOf ? nameOf(x) : (x.name || x.keyword || x.id); };
  Object.keys(newById).forEach(function (id) {
    if (!oldById[id]) logOp('新增' + noun, pick(newById[id]));
    else if (entitySig(oldById[id]) !== entitySig(newById[id])) logOp('修改' + noun, pick(newById[id]));
  });
  Object.keys(oldById).forEach(function (id) {
    if (!newById[id]) logOp('删除' + noun, pick(oldById[id]));
  });
}
// 撤销刚写入的检查点日志：操作失败时不能留一条「可撤销」的假记录。
function dropLastUndo() {
  const log = getUndo();
  if (!log.length) return;
  const e = log.pop();
  if (e && e.checkpoint) dropCheckpoint(e.checkpoint);
  write(K.undo, log);
}

// 下面四个是「不记日志」的底层写入，撤销时直接调用，避免撤销动作又生成新日志。
// 返回值必须如实透出：撤销依赖它判断「是否真的恢复成功」，写失败时不能报 ok。
function writeBillsRaw(bills) {
  if (!write(K.bills, bills)) return false;
  syncTagCounts();
  return true;
}
function removeBillRaw(id) {
  const bills = getBills().slice();
  const next = bills.filter(function (b) { return b.id !== id; });
  if (next.length === bills.length) return false;
  return writeBillsRaw(next);
}
function removeBillsRaw(ids) {
  const set = {};
  (ids || []).forEach(function (id) { set[id] = true; });
  const bills = getBills().slice();
  const next = bills.filter(function (b) { return !set[b.id]; });
  // 和 removeBillRaw 对齐：一条都没删就返回 false，否则撤销会「成功」地什么都没恢复，
  // 还把这条撤销日志弹掉，用户再也重试不了。
  if (next.length === bills.length) return false;
  return writeBillsRaw(next);
}
function putBillRaw(bill) {
  if (!bill || !bill.id) return false;
  const bills = getBills().slice();
  let hit = false;
  const next = bills.map(function (b) { if (b.id !== bill.id) return b; hit = true; return bill; });
  if (!hit) next.push(bill);
  return writeBillsRaw(next);
}

function undoLast() {
  const log = getUndo();
  if (!log.length) return { ok: false, error: 'NOTHING_TO_UNDO', message: '没有可撤销的操作' };
  const e = log[log.length - 1];
  let ok = false;
  if (e.op === 'addBill') ok = removeBillRaw(e.after && e.after.id);
  else if (e.op === 'addBills' || e.op === 'addTransferPair') ok = removeBillsRaw(e.ids || []);
  else if (e.op === 'removeBill' || e.op === 'updateBill') ok = putBillRaw(e.before);
  else if (e.op === 'checkpoint') {
    const snap = e.checkpoint ? readCheckpoint(e.checkpoint) : e.snap;
    if (!snap) return { ok: false, error: 'CHECKPOINT_MISSING', message: '撤销所需的本地快照已不在，无法恢复' };
    ok = restore(snap, snapshot());
    if (ok && e.checkpoint) dropCheckpoint(e.checkpoint);
  }
  if (!ok) return { ok: false, error: 'UNDO_FAILED', message: '撤销失败，数据未改动' };
  write(K.undo, log.slice(0, -1));
  // 撤销本身也是一次数据变更，必须留痕；否则「账单凭空少了一笔」查不到原因。
  logOp('撤销上一步', e.label || '');
  return { ok: true, op: e.op, label: e.label || '', remaining: log.length - 1 };
}

function syncTagCounts() {
  const bills = getBills().slice();
  const counts = {};
  bills.forEach(function (b) {
    (b.tags || []).forEach(function (id) { counts[id] = (counts[id] || 0) + 1; });
  });
  const last = R.tagLastUsed(bills);
  const tags = getTags().map(function (t) {
    return Object.assign({}, t, { use_count: counts[t.id] || 0, last_used_at: last[t.id] || '' });
  });
  write(K.tags, tags);
}

// 最近用过的标签排前面。两套各自排序，但共用同一套规则；页面和筛选器都走这里。
function getTagsOrdered(type) {
  return R.orderTags(getTags(type), getBills());
}

// ---- 引用名快照：账单是历史事实 ----
// 分类 / 标签 / 账户以后被删除或改名，都不该改写已经记下的账。写入账单时把当时的
// 名字冻结下来；实体查不到时，账单详情、统计、Excel 导出都靠它兜底。
// tag_names 与 tags 严格等长、按 index 对应，解析不到的位置留空字符串，
// 这样删标签时能准确地把名字补到对应位置。
function catalog() {
  const cm = {}, tm = {}, am = {};
  getCategories().forEach(function (c) { cm[c.id] = c.name; });
  getTags().forEach(function (t) { tm[t.id] = t.name; });
  getAccounts().forEach(function (a) { am[a.id] = a.name; });
  return { cm: cm, tm: tm, am: am };
}
function refNames(bill, cat) {
  const c = cat || catalog();
  return {
    category_name: c.cm[bill.category_id] || '',
    account_name: c.am[bill.account_id] || '',
    tag_names: (bill.tags || []).map(function (id) { return c.tm[id] || ''; }),
  };
}
// 删除实体前调用：把名字写回所有引用它的账单，历史账单因此仍能解释。
function freezeRefsFor(kind, id, name) {
  const field = kind === 'category' ? 'category_name' : 'account_name';
  const match = kind === 'tag'
    ? function (b) { return (b.tags || []).indexOf(id) >= 0; }
    : function (b) { return kind === 'category' ? b.category_id === id : b.account_id === id; };
  const bills = getBills().slice();
  let touched = 0;
  const next = bills.map(function (b) {
    if (!b || !match(b)) return b;
    touched += 1;
    if (kind === 'tag') {
      const names = Array.isArray(b.tag_names) ? b.tag_names.slice() : [];
      while (names.length < (b.tags || []).length) names.push('');
      (b.tags || []).forEach(function (t, i) { if (t === id) names[i] = name || names[i] || ''; });
      return Object.assign({}, b, { tag_names: names });
    }
    const patch = {};
    patch[field] = name || b[field] || '';
    return Object.assign({}, b, patch);
  });
  if (touched && !write(K.bills, next)) return false;
  return touched;
}
// 老账本 / 外部备份没有快照：只要实体还在就补一次，之后删除不会再丢名字。
// 幂等，且只在真的有变化时写一次 Storage。
function backfillRefNames() {
  const cat = catalog();
  let changed = 0;
  const next = getBills().map(function (b) {
    if (!b || typeof b !== 'object') return b;
    const fresh = refNames(b, cat);
    const patch = {};
    if (!b.category_name && fresh.category_name) patch.category_name = fresh.category_name;
    if (!b.account_name && fresh.account_name) patch.account_name = fresh.account_name;
    const old = Array.isArray(b.tag_names) ? b.tag_names : [];
    const merged = fresh.tag_names.map(function (n, i) { return n || old[i] || ''; });
    if (merged.some(Boolean) && merged.join('|') !== old.join('|')) patch.tag_names = merged;
    if (!Object.keys(patch).length) return b;
    changed += 1;
    return Object.assign({}, b, patch);
  });
  if (changed) write(K.bills, next);
  return changed;
}

// 1.5：可选字段「有才写」，老账单没有这些字段完全不受影响。
const EXTRA_BILL_FIELDS = ['pair_id', 'transfer_side', 'recurring_id'];
function buildBill(payload, now, defaultSource, cat) {
  // 所有写入口（手动记账 / Excel 导入 / OCR / 模板 / 周期 / 转账）都在这里收口：
  // 传进来的 time 可能是 "09:51"、完整时间戳或空值，一律按账单 date 归一成
  // "YYYY-MM-DD HH:MM:SS"，避免展示层 F.toDate('09:51') 得到 NaN:NaN。
  const date = payload.date || F.today();
  const bill = {
    id: uid('bill'),
    type: payload.type === 'income' ? 'income' : 'expense',
    amount: Math.round(payload.amount),
    category_id: payload.category_id,
    tags: Array.isArray(payload.tags) ? payload.tags.slice() : [],
    date: date,
    time: BT.normalize(payload.time, date, now),
    note: payload.note || '',
    account_id: payload.account_id,
    source: payload.source || defaultSource || 'manual',
    screenshot_path: payload.screenshot_path || '',
    created_at: now,
    updated_at: now,
  };
  EXTRA_BILL_FIELDS.forEach(function (k) {
    if (payload[k] !== undefined && payload[k] !== null && payload[k] !== '') bill[k] = payload[k];
  });
  // 冻结引用名：cat 由批量写入方算好传进来，避免几百笔账单各查一次 Storage。
  Object.assign(bill, refNames(bill, cat));
  return bill;
}

function addBill(payload) {
  const bill = buildBill(payload, F.formatStamp(new Date()));
  const bills = getBills().slice();
  bills.push(bill);
  if (!commitBills(bills)) return null;
  recordUndo({ op: 'addBill', label: '记一笔账单', after: bill });
  logOp('记一笔账单', billBrief(bill));
  return bill;
}

// 批量写入：Excel 导入一次可能几百上千笔，逐条 addBill 会把整张表重写 N 次
function addBills(payloads, opts) {
  const list = Array.isArray(payloads) ? payloads : [];
  if (!list.length) return { ok: true, count: 0, data: [] };
  const now = F.formatStamp(new Date());
  const cat = catalog();
  const bills = getBills().slice();
  const created = [];
  list.forEach(function (payload) {
    if (!payload || !payload.category_id || !payload.account_id) return;
    const bill = buildBill(payload, now, 'import', cat);
    bills.push(bill);
    created.push(bill);
  });
  if (!commitBills(bills)) return writeFailed();
  // 外层已经包了检查点（Excel 导入）时传 opts.undo = false，
  // 避免一次导入留下「检查点 + 增量」两条撤销记录，撤销一次只退一半。
  if (created.length && !(opts && opts.undo === false)) {
    recordUndo({
      op: 'addBills', label: '批量导入 ' + created.length + ' 笔',
      ids: created.map(function (b) { return b.id; }),
    });
  }
  // 导入 / 恢复这类批量写入由调用方记一条带文件名的日志，这里默认不重复记。
  if (created.length && !(opts && opts.log === false)) {
    logOp('批量写入账单', created.length + ' 笔');
  }
  return { ok: true, count: created.length, data: created };
}

// 账户间转账：一次写两条、一次撤销。转出 / 转入共用 pair_id，统计时互相抵消。
function addTransferPair(input) {
  const now = F.formatStamp(new Date());
  const cat = catalog();
  const created = T.makePair(input).map(function (p) { return buildBill(p, now, undefined, cat); });
  const bills = getBills().slice();
  created.forEach(function (b) { bills.push(b); });
  if (!commitBills(bills)) return writeFailed();
  recordUndo({
    op: 'addTransferPair', label: '记一笔账户间转账',
    ids: created.map(function (b) { return b.id; }),
  });
  const out = created[0], into = created[1];
  logOp('记一笔账户间转账',
    (out.account_name || '转出账户') + ' → ' + (into.account_name || '转入账户') + ' · ' + moneyText(out.amount) + ' 元'
    + (out.note ? ' · ' + String(out.note).slice(0, 24) : ''));
  return { ok: true, data: created, pair_id: created[0].pair_id };
}
function removeTransferPair(pid) {
  const hit = getBills().filter(function (b) { return b.pair_id === pid; });
  if (!hit.length) return { ok: false, error: 'NOT_FOUND' };
  checkpointUndo('删除一笔转账');
  const next = getBills().filter(function (b) { return b.pair_id !== pid; });
  if (!writeBillsRaw(next)) { dropLastUndo(); return writeFailed(); }
  const out = hit[0], into = hit[1];
  logOp('删除一笔转账',
    out ? ((out.account_name || '转出账户') + ' → ' + ((into && into.account_name) || '转入账户') + ' · ' + moneyText(out.amount) + ' 元') : (hit.length + ' 条'));
  return { ok: true, count: hit.length };
}

/**
 * 1.5 B2：周期账单补记。账单 + 模板的 last_generated 必须同进同退，
 * 所以用一条「检查点」撤销记录包住整个动作：撤销后既没有多余账单，
 * 也不会因为 last_generated 已经推进而永远补不回来。
 */
function generateRecurring(input) {
  const i = input || {};
  const payloads = Array.isArray(i.payloads) ? i.payloads : [];
  if (!payloads.length) return { ok: true, count: 0, data: [] };
  checkpointUndo('补记 ' + payloads.length + ' 笔周期账单');
  const now = F.formatStamp(new Date());
  const cat = catalog();
  const bills = getBills().slice();
  const created = payloads.map(function (p) { return buildBill(p, now, undefined, cat); });
  created.forEach(function (b) { bills.push(b); });
  if (!commitBills(bills)) { dropLastUndo(); return writeFailed(); }
  if (Array.isArray(i.nextList) && !setRecurring(i.nextList)) {
    // 模板没推进却把账单写进去了：下次打开会重复补记同一期。撤回账单与检查点，
    // 保持「账单 + last_generated」同进同退。
    // 撤回也必须确认写入成功：若回滚也失败（配额满），账单会留在库里、
    // 模板 last_generated 又没推进，下次打开会重复补记同一期。此时如实告知，
    // 不能笼统报「都未改动」。
    const rolledBack = writeBillsRaw(getBills().filter(function (b) {
      return !created.some(function (c) { return c.id === b.id; });
    }));
    dropLastUndo();
    if (!rolledBack) {
      return { ok: false, error: 'PARTIAL_WRITE', message: '模板未能推进，账单也未能撤回：本期可能被重复补记，请到账单页核对后手动处理' };
    }
    return writeFailed();
  }
  logOp('补记周期账单', created.length + ' 笔 · ' + (created[0] ? String(created[0].category_name || '未分类') + ' 起' : ''));
  return { ok: true, count: created.length, data: created };
}

function updateBill(id, patch) {
  const bills = getBills().slice();
  const cat = catalog();
  let before = null, hit = null;
  const next = bills.map(function (b) {
    if (b.id !== id) return b;
    before = b;
    // 改了分类 / 账户 / 标签就同步刷新快照；查不到新实体时保留旧名字，别把快照抹掉。
    const names = {};
    if (patch.category_id !== undefined) names.category_name = cat.cm[patch.category_id] || b.category_name || '';
    if (patch.account_id !== undefined) names.account_name = cat.am[patch.account_id] || b.account_name || '';
    if (patch.tags !== undefined) {
      // 已删除标签在 cat.tm 里查不到：按 id 从旧冻结名字里回填，否则光改个备注
      // 就会把「（已删除标签：xxx）」的历史归属永久抹掉。
      const oldNames = {};
      const oldTags = Array.isArray(b.tags) ? b.tags : [];
      const oldTagNames = Array.isArray(b.tag_names) ? b.tag_names : [];
      oldTags.forEach(function (id, idx) { if (oldTagNames[idx]) oldNames[id] = oldTagNames[idx]; });
      names.tag_names = (patch.tags || []).map(function (t) { return cat.tm[t] || oldNames[t] || ''; });
    }
    const merged = Object.assign({}, b, patch, names);
    // 编辑也是写入口：按「合并后的 date」重新归一 time。既挡住外部传进来的裸 HH:MM，
    // 也修掉「只改日期、没改时间」时 time 里还留着旧日期的情况。
    merged.time = BT.normalize(merged.time, merged.date, b.time);
    hit = Object.assign(merged, { id: b.id, created_at: b.created_at, updated_at: F.formatStamp(new Date()) });
    return hit;
  });
  if (!hit) return { ok: false, error: 'NOT_FOUND' };
  if (!commitBills(next)) return writeFailed();
  recordUndo({ op: 'updateBill', label: '修改一笔账单', before: before, after: hit });
  logOp('修改账单', billBrief(hit) + billDiff(before, hit));
  return { ok: true, data: hit };
}
function removeBill(id) {
  const bills = getBills().slice();
  const target = bills.find(function (b) { return b.id === id; });
  if (!target) return { ok: false, error: 'NOT_FOUND' };
  // 删转账的任一条都整对删，避免留下半截配对让一致性自检报错
  if (target.pair_id) return removeTransferPair(target.pair_id);
  if (!commitBills(bills.filter(function (b) { return b.id !== id; }))) return writeFailed();
  recordUndo({ op: 'removeBill', label: '删除一笔账单', before: target });
  logOp('删除账单', billBrief(target));
  return { ok: true };
}

/**
 * 1.7：批量修复「连当时的名字都没有」的真孤儿引用。
 * 目标分类 / 账户由用户在数据健康页显式选择；已归档（有快照）的历史一律不动。
 * 整个动作压一条检查点，撤销一次即可把整本账本恢复回去（含 syncTagCounts 的副作用）。
 */
function repairOrphans(options) {
  const ctx = { categories: getCategories(), tags: getTags(), accounts: getAccounts() };
  const bills = getBills().slice();
  const plan = H.orphanPlan(Object.assign({ bills: bills }, ctx));
  if (!plan.total) return { ok: false, error: 'NOTHING_TO_REPAIR', message: '没有需要修复的失效引用' };
  const res = H.applyRepair(bills, options || {}, ctx, F.formatStamp(new Date()));
  if (!res.total) return { ok: false, error: 'NO_TARGET', message: '请先选择要改到的分类 / 账户' };
  checkpointUndo('批量修复 ' + res.total + ' 处失效引用');
  if (!commitBills(res.bills)) { dropLastUndo(); return writeFailed(); }
  logOp('批量修复失效引用', res.total + ' 处');
  return { ok: true, data: res, plan: plan };
}

// 基础资料（分类 / 标签 / 账户）共用 upsert + removeFrom 两个写入口，
// 日志也收在这两处：页面不用各自记得写，新增一个写入口也不会漏。
const ENTITY_NOUN = {};
ENTITY_NOUN[K.categories] = '分类';
ENTITY_NOUN[K.tags] = '标签';
ENTITY_NOUN[K.accounts] = '账户';
const ACCOUNT_TYPE_TEXT = { wechat: '微信', alipay: '支付宝', bank: '银行卡', cash: '现金', other: '其他' };
function entityDetail(noun, x) {
  if (!x) return '';
  const name = x.name || x.id || '';
  if (noun === '账户') return name + '（' + (ACCOUNT_TYPE_TEXT[x.type] || '其他') + '）';
  // 分类 / 标签分「支出 / 收入」两套，同名跨套靠收支区分，日志里必须写清是哪一条。
  return name + '（' + (x.type === 'income' ? '收入' : '支出') + '）';
}

function upsert(listKey, item, defaults) {
  // 先复制一份再改：某些宿主的 getStorageSync 返回的是存储内的数组引用，
  // 直接 push 后若 write 失败，内存里已经是「加了这一条」的状态，
  // 页面会看到一条磁盘上并不存在的记录（下次启动消失）。
  const list = (read(listKey, []) || []).slice();
  const noun = ENTITY_NOUN[listKey];
  if (item.id) {
    let found = false;
    let result = null;
    const next = list.map(function (x) {
      if (x.id !== item.id) return x;
      found = true;
      result = Object.assign({}, x, item);
      return result;
    });
    if (!found) return { ok: false, error: 'NOT_FOUND' };
    if (!write(listKey, next)) return writeFailed();
    if (noun) logOp('修改' + noun, entityDetail(noun, result));
    return { ok: true, data: item };
  }
  const created = Object.assign({}, defaults || {}, item, { id: uid(listKey.split('.').pop()), created_at: F.formatStamp(new Date()) });
  list.push(created);
  if (!write(listKey, list)) return writeFailed();
  if (noun) logOp('新增' + noun, entityDetail(noun, created));
  return { ok: true, data: created };
}
function removeFrom(listKey, id) {
  const list = read(listKey, []) || [];
  const next = list.filter(function (x) { return x.id !== id; });
  if (next.length === list.length) return { ok: false, error: 'NOT_FOUND' };
  if (!write(listKey, next)) return writeFailed();
  const noun = ENTITY_NOUN[listKey];
  if (noun) logOp('删除' + noun, entityDetail(noun, list.find(function (x) { return x.id === id; })));
  return { ok: true };
}

function addCategory(payload) {
  return upsert(K.categories, payload, { type: 'expense', icon: '类', sort: getCategories().length, budget: 0, is_default: false });
}
function updateCategory(id, patch) { return upsert(K.categories, Object.assign({ id: id }, patch)); }

// 分类顺序：默认 auto（最近用过的排前面），用户拖动一次后切到 manual（固定自定义顺序）。
// 只写 sort 字段，不动 id / 账单 / 预算，导出备份里也自然带上这个顺序。
function getCategorySortMode() {
  return getMeta().category_sort_mode === 'manual' ? 'manual' : 'auto';
}
function reorderCategories(ids) {
  const rank = {};
  (ids || []).forEach(function (id, i) { rank[id] = i; });
  const next = getCategories().map(function (c) {
    if (!Object.prototype.hasOwnProperty.call(rank, c.id)) return c;
    return Object.assign({}, c, { sort: rank[c.id] });
  });
  // 顺序没写进去就不要把模式切成 manual：否则磁盘顺序没变、模式却固定，
  // 页面以为用户已自定义排序，之后再也不自动按最近使用排序。
  if (!write(K.categories, next)) return writeFailed();
  setMeta({ category_sort_mode: 'manual' });
  logOp('调整分类顺序', ids.length + ' 个分类');
  return next;
}
function resetCategoryOrder() { setMeta({ category_sort_mode: 'auto' }); }
function removeCategory(id) {
  const c = getCategories().find(function (x) { return x.id === id; });
  if (!c) return { ok: false, error: 'NOT_FOUND' };
  // 不再拒绝删除：先把当时的名字冻结到历史账单上，再删实体。
  // 账单保留原 category_id，展示与导出用 category_name 兜底，历史语义不丢。
  const archived = freezeRefsFor('category', id, c.name);
  // 快照没写进去就不能删实体：否则账单保留已删 id 却没有 category_name 兜底，
  // 展示成「未分类」、健康检查报 MISSING_CATEGORY。宁可整体失败也不留孤儿。
  if (archived === false) return writeFailed();
  checkpointUndo('删除一个分类');
  const res = removeFrom(K.categories, id);
  if (!res.ok) dropLastUndo();
  return Object.assign(res, { archived: archived });
}

function addTag(payload) {
  const name = String(payload.name || '').trim();
  const type = normalizeTagType(payload.type);
  if (!name) return { ok: false, error: 'EMPTY_NAME' };
  // 重名只在本套内校验：支出和收入可以各自有一个「其他」。
  if (getTags(type).some(function (t) { return t.name === name; })) {
    return { ok: false, error: 'DUPLICATE', message: '这个类型下已经有这个标签了' };
  }
  return upsert(K.tags, { name: name, type: type }, { use_count: 0, type: type });
}
function updateTag(id, patch) { return upsert(K.tags, Object.assign({ id: id }, patch)); }
function removeTag(id) {
  const t = getTags().find(function (x) { return x.id === id; });
  if (!t) return { ok: false, error: 'NOT_FOUND' };
  // 不再把标签从账单里摘掉：摘掉等于抹掉历史归属。先把名字冻结到 tag_names，
  // 再删实体，账单仍保留该 id，展示与导出用快照兜底。
  const archived = freezeRefsFor('tag', id, t.name);
  // 与删除分类同理：名字快照写失败就不删标签，避免历史账单丢标签名。
  if (archived === false) return writeFailed();
  checkpointUndo('删除一个标签');
  const res = removeFrom(K.tags, id);
  if (!res.ok) { dropLastUndo(); return Object.assign(res, { archived: archived }); }
  syncTagCounts();
  return Object.assign(res, { archived: archived });
}

function addAccount(payload) {
  return upsert(K.accounts, payload, { type: 'other', initial_balance: 0, sort: getAccounts().length });
}
function updateAccount(id, patch) { return upsert(K.accounts, Object.assign({ id: id }, patch)); }
function removeAccount(id) {
  // 账户是「带余额的实体」，和分类/标签这种「标签」不同：删掉会让余额对不上账，
  // 所以仍然保持 RESTRICT（有流水就拒绝），与 SQLite 的 RESTRICT 语义一致。
  // 分类 / 标签则改为冻结名字后删除——它们是描述，不是账目本身。
  if (getBills().some(function (b) { return b.account_id === id; })) {
    return { ok: false, error: 'IN_USE', message: '这个账户下还有流水，先改掉这些账单的账户' };
  }
  checkpointUndo('删除一个账户');
  const res = removeFrom(K.accounts, id);
  if (!res.ok) dropLastUndo();
  return res;
}

function getBudget(month) {
  const list = getBudgets();
  return list.find(function (b) { return b.month === month; })
    || { month: month, total_budget: 0, category_budgets: {}, carry_over: false };
}
// 1.4 B1：滚存开关随预算按月保存。旧预算没有 carry_over 字段时按关闭处理，
// 且未显式传 extra 的调用不会把已有开关抹掉。
function setBudget(month, total, categoryBudgets, extra) {
  checkpointUndo('调整预算');
  // 同 upsert：先复制再改，写失败时不让内存里留下「已改预算」的假象。
  const list = getBudgets().slice()
  const idx = list.findIndex(function (b) { return b.month === month; });
  const old = idx >= 0 ? list[idx] : null;
  const carry = extra && Object.prototype.hasOwnProperty.call(extra, 'carry_over')
    ? !!extra.carry_over : !!(old && old.carry_over);
  const item = {
    month: month, total_budget: Math.round(total || 0),
    category_budgets: categoryBudgets || {}, carry_over: carry,
  };
  if (idx >= 0) list[idx] = item; else list.push(item);
  if (!write(K.budgets, list)) { dropLastUndo(); return writeFailed(); }
  const cats = Object.keys(item.category_budgets || {}).length;
  logOp('调整预算', month + ' · 总预算 ' + moneyText(item.total_budget) + ' 元'
    + (cats ? ' · 分类预算 ' + cats + ' 项' : ''));
  return item;
}

// 导出带 schema：以后改字段时导入侧可以按 schema 分支，而不是靠猜。
const SCHEMA = 1;
const EXPORT_FIELDS = ['bills', 'categories', 'tags', 'accounts', 'budgets', 'rules', 'templates', 'recurring'];

function exportAll() {
  return JSON.stringify({
    app: '简易分厘记账', version: 1, schema: SCHEMA, exported_at: F.formatStamp(new Date()),
    fields: EXPORT_FIELDS.slice(),
    bills: getBills(), categories: getCategories(), tags: getTags(),
    accounts: getAccounts(), budgets: getBudgets(),
    rules: getRules(), templates: getTemplates(), recurring: getRecurring(),
  }, null, 2);
}
function importAll(text) {
  let data;
  try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'BAD_JSON', message: '这段内容不是有效的 JSON' }; }
  if (!data || !Array.isArray(data.bills)) return { ok: false, error: 'BAD_SHAPE', message: '缺少账单数据' };
  // 库内金额统一是「整数分」。手工编辑过的备份可能把金额写成 "1234" 这样的数字字符串，
  // validate() 用 Number() 判定会放行，原样写进去后健康页却按 Number.isInteger 报 BAD_AMOUNT。
  // 这里只对「整数值的数字字符串」归一；小数金额不动，仍由健康页如实报告，避免猜错单位。
  const billsIn = data.bills.map(function (b) {
    if (!b || typeof b !== 'object' || typeof b.amount !== 'string') return b;
    const n = Number(b.amount);
    if (!isFinite(n) || !Number.isInteger(n)) return b;
    return Object.assign({}, b, { amount: n });
  });
  const undoEntry = checkpointUndo('从 JSON 恢复账本');
  const undoAvailable = !!(undoEntry && undoEntry.writeOk);
  const before = snapshot();
  // 中途任一 key 写失败就整体回滚，避免出现「账单是新的、分类/标签/账户还是旧的」半套账本。
  // 回滚本身也可能因为配额继续失败，此时必须如实报「半恢复状态」，不能谎称已回滚。
  const fail = function () {
    const rolledBack = restore(before, null);
    dropLastUndo();
    const base = writeFailed();
    return rolledBack
      ? Object.assign(base, { rolledBack: true })
      : Object.assign({}, base, {
        rolledBack: false,
        message: '本机存储空间不足，写入与自动回滚都未完成，账本可能处于半恢复状态；请立即从备份恢复，暂勿继续记账',
      });
  };
  const schema = Number(data.schema) || 0;
  // 旧备份 / 手改过的 JSON 可能带回裸 HH:MM 的 time，恢复时顺手归一。
  if (!write(K.bills, BT.migrateBills(billsIn, '12:00').bills)) return fail();
  if (!write(K.categories, Array.isArray(data.categories) ? data.categories : defaultCategories())) return fail();
  if (!write(K.tags, Array.isArray(data.tags) ? data.tags : defaultTags())) return fail();
  if (!write(K.accounts, Array.isArray(data.accounts) ? data.accounts : defaultAccounts())) return fail();
  if (!write(K.budgets, Array.isArray(data.budgets) ? data.budgets : [])) return fail();
  // 无 schema 的老备份：新 key 回到空数组，避免把别的账号的规则 / 订阅误带进来。
  if (!write(K.rules, schema >= 1 && Array.isArray(data.rules) ? data.rules : [])) return fail();
  if (!write(K.templates, schema >= 1 && Array.isArray(data.templates) ? data.templates : [])) return fail();
  if (!write(K.recurring, schema >= 1 && Array.isArray(data.recurring) ? data.recurring : [])) return fail();
  // 旧备份里的标签可能没有 type，按账单引用补归属，避免导入后两套混在一起。
  migrateTagTypes();
  // 旧备份可能带回旧版默认分类的 emoji，同样按 icon_version 口径校正一次。
  migrateDefaultIcons();
  if (!write(K.meta, {
    initialized: true, version: 1, tags_version: 2, icon_version: ICON_VERSION,
    schema: SCHEMA, created_at: F.formatStamp(new Date()),
  })) return fail();
  // 外部备份可能没有引用名快照（老版本导出、手改过的 JSON），补一次再返回。
  backfillRefNames();
  syncTagCounts();
  return { ok: true, count: data.bills.length, schema: schema, undoAvailable: undoAvailable };
}
function resetAll() {
  // 清空「账本数据」。checkpoint 要在清 K 之前生成，
  // 清完再单独写回一条日志（Object.keys(K) 会把 undo key 也删掉）。
  const entry = makeCheckpointEntry('清空全部数据');
  Object.keys(K).forEach(function (k) { if (hasWx()) { try { wx.removeStorageSync(K[k]); } catch (e) {} } });
  init();
  // 清空已经发生，无法回到旧数据；只有「连初始账本都没写回去」才算失败（此时可撤销）。
  // 注意这里不能复用 writeFailed()：那句文案是「数据未改动」，而此处数据其实已被清空，
  // 照搬会把用户带进错误判断（以为什么都没发生，从而不去恢复备份）。
  if (!read(K.meta, null)) {
    return {
      ok: false, error: 'WRITE_FAILED',
      message: '数据已清空，但初始账本未能写回本机；请先清理存储空间后重新打开小程序，或从备份恢复',
    };
  }
  // 清空本身已完成、无法回滚数据；但撤销日志是否落盘必须如实回报，
  // 不能再让 UI 承诺「可以在撤销上一步退回」而实际没有撤销记录。
  const undoOk = write(K.undo, [Object.assign({ id: uid('undo'), ts: F.formatStamp(new Date()) }, entry)]);
  return {
    ok: true,
    undoAvailable: undoOk,
    message: undoOk ? '' : '数据已清空，但本机存储空间不足，撤销记录未能保存；本次清空无法通过「撤销上一步」退回',
  };
}
function applySeed(data) {
  const undoEntry = checkpointUndo('载入示例账本');
  const undoAvailable = !!(undoEntry && undoEntry.writeOk);
  const before = snapshot();
  const input = data || {};
  const fail = function () {
    const rolledBack = restore(before, null);
    dropLastUndo();
    const base = writeFailed();
    return rolledBack
      ? Object.assign(base, { rolledBack: true })
      : Object.assign({}, base, {
        rolledBack: false,
        message: '本机存储空间不足，写入与自动回滚都未完成，账本可能处于半恢复状态；请立即从备份恢复，暂勿继续记账',
      });
  };
  if (!write(K.bills, BT.migrateBills(input.bills || [], '12:00').bills)) return fail();
  // 示例账本也走一次快照回填，保证演示数据里删分类/标签的行为与真实数据一致。
  // 任一关键 key 写失败都整体回滚，和 importAll 同一口径。
  if (!write(K.categories, input.categories || getCategories())) return fail();
  if (!write(K.tags, input.tags || getTags())) return fail();
  if (!write(K.accounts, input.accounts || getAccounts())) return fail();
  if (!write(K.budgets, input.budgets || [])) return fail();
  if (!write(K.meta, {
    initialized: true, version: 1, tags_version: 2, icon_version: ICON_VERSION,
    schema: SCHEMA, created_at: F.formatStamp(new Date()),
  })) return fail();
  migrateTagTypes();
  backfillRefNames();
  syncTagCounts();
  return { ok: true, undoAvailable: undoAvailable };
}

// ---- 多账号账本存档（纯本地）----
// 设计要点：活跃账本永远是原来那批 key，页面代码、账单字段、导出格式、页面流程
// 一概不改。每个「本机身份」另有一份完整存档；切换 = 把当前活跃账本写回当前身份
// 的存档，再把目标身份的存档写回活跃 key。同一时刻只有一份活跃数据，因此
// 账单的 category_id / account_id / tag_id 引用永远自洽，不会串号。
// 1.3 新增的 rules / templates / recurring 一并进存档（随账号隔离）；undo 刻意不进，
// 由 identity.notifySwitch() 清空，避免「撤销上一步」跨账号串到别人的账本。
// 存档 key 故意不放在 K 里：resetAll() 只清活跃账本，不误删其它身份的备份。
const ARCHIVE_PREFIX = 'fenli.v1.profile.';
const DATA_KEYS = ['bills', 'categories', 'tags', 'accounts', 'budgets', 'meta', 'rules', 'templates', 'recurring'];

function emptyFor(key) { return key === 'meta' ? {} : []; }

function snapshot() {
  const out = { updated_at: F.formatStamp(new Date()) };
  DATA_KEYS.forEach(function (k) { out[k] = read(K[k], emptyFor(k)); });
  return out;
}

// 写回活跃账本。任何一步失败都用 before 整体回滚，避免出现「半套新账号 + 半套旧账号」。
function restore(snap, before) {
  if (!snap || typeof snap !== 'object' || !Array.isArray(snap.bills)) return false;
  const next = {};
  DATA_KEYS.forEach(function (k) {
    next[k] = snap[k] === undefined || snap[k] === null ? emptyFor(k) : snap[k];
  });
  try {
    for (let i = 0; i < DATA_KEYS.length; i++) {
      if (!write(K[DATA_KEYS[i]], next[DATA_KEYS[i]])) throw new Error('write failed: ' + DATA_KEYS[i]);
    }
    // 存档可能是老版本写的，没有引用名快照；切换身份后补一次，之后删除实体不会丢名字。
    backfillRefNames();
    return true;
  } catch (e) {
    if (before) {
      DATA_KEYS.forEach(function (k) {
        try { write(K[k], before[k] === undefined ? emptyFor(k) : before[k]); } catch (e2) {}
      });
    }
    return false;
  }
}

function archiveKey(id) { return ARCHIVE_PREFIX + String(id) + '.data'; }
function readArchive(id) {
  const v = read(archiveKey(id), null);
  if (!v || typeof v !== 'object' || !Array.isArray(v.bills)) return null;
  return v;
}
function writeArchive(id, snap) { return write(archiveKey(id), snap); }
function removeArchive(id) {
  if (!hasWx()) return;
  try { wx.removeStorageSync(archiveKey(id)); } catch (e) {}
}
function hasArchive(id) { return !!readArchive(id); }
function archiveBillCount(id) {
  const a = readArchive(id);
  return a ? a.bills.length : 0;
}

// 新身份的起点：一套默认分类/标签/账户 + 空账单，和首次启动 init() 的结果一致。
function blankArchive() {
  const now = F.formatStamp(new Date());
  return {
    bills: [], categories: defaultCategories(), tags: defaultTags(),
    accounts: defaultAccounts(), budgets: [],
    meta: { initialized: true, version: 1, tags_version: 2, icon_version: ICON_VERSION, schema: SCHEMA, created_at: now },
    rules: [], templates: [], recurring: [],
    updated_at: now,
  };
}

module.exports = {
  K, init, uid, SCHEMA, EXPORT_FIELDS, ICON_VERSION, migrateDefaultIcons, migrateBillTimes,
  getBills, getCategories, getTags, getTagsOrdered, tagType, scopeOf, migrateTagTypes,
  catalog, refNames, freezeRefsFor, backfillRefNames,
  getAccounts, getBudgets, getMeta, setMeta,
  getRules, getTemplates, getRecurring,
  setRules, setTemplates, setRecurring,
  addBill, addBills, updateBill, removeBill, addTransferPair, removeTransferPair,
  generateRecurring, buildBill, repairOrphans,
  addCategory, updateCategory, removeCategory,
  getCategorySortMode, reorderCategories, resetCategoryOrder,
  addTag, updateTag, removeTag,
  addAccount, updateAccount, removeAccount,
  getBudget, setBudget,
  exportAll, importAll, resetAll, applySeed, syncTagCounts,
  getUndo, clearUndo, undoInfo, undoLast, recordUndo, runCheckpoint,
  snapshot, restore, readArchive, writeArchive, removeArchive, hasArchive,
  archiveBillCount, blankArchive, archiveKey,
};
