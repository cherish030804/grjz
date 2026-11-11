// 本地冒烟测试：用桩件跑一遍所有页面的生命周期和主要交互，抓运行时异常。
// 运行：node tools/smoke.js
const path = require('path');
const mem = {};
const app = { globalData: {} };
let lastPage = null;

function setPath(obj, key, value) {
  const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] === undefined || cur[parts[i]] === null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

global.wx = {
  getStorageSync: (k) => (k in mem ? mem[k] : ''),
  setStorageSync: (k, v) => { mem[k] = v; },
  removeStorageSync: (k) => { delete mem[k]; },
  getSystemInfoSync: () => ({ windowWidth: 375, pixelRatio: 2 }),
  showToast: () => {}, showLoading: () => {}, hideLoading: () => {},
  showModal: (o) => { if (o.success) o.success({ confirm: false }); },
  switchTab: () => {}, navigateTo: () => {}, setNavigationBarTitle: () => {},
  setClipboardData: (o) => { if (o.success) o.success(); },
  getClipboardData: (o) => { if (o.success) o.success({ data: '' }); },
  createSelectorQuery: () => {
    const q = { in: () => q, select: () => q, fields: () => q, exec: (cb) => cb([null]) };
    return q;
  },
  chooseMedia: () => {}, chooseImage: () => {},
  getFileSystemManager: () => ({ copyFileSync: () => {}, readFileSync: () => '' }),
  request: () => {},
  env: { USER_DATA_PATH: '/tmp' },
};
global.getApp = () => app;
global.Page = (cfg) => { lastPage = cfg; };

const root = path.join(__dirname, '..');
const S = require(path.join(root, 'utils/store'));
const DEMO = require(path.join(root, 'utils/demo'));
S.init();
S.applySeed(DEMO.buildDemo());

const failures = [];
function step(label, fn) {
  try { fn(); } catch (e) { failures.push(label + ': ' + (e && e.stack ? e.stack.split('\n')[0] : e)); }
}
function mount(name, options) {
  const file = path.join(root, 'pages', name, name + '.js');
  delete require.cache[require.resolve(file)];
  lastPage = null;
  require(file);
  const cfg = lastPage;
  if (!cfg) throw new Error('Page() not called in ' + name);
  const page = Object.assign({}, cfg, { data: JSON.parse(JSON.stringify(cfg.data || {})) });
  page.setData = function (patch) { Object.keys(patch).forEach((k) => setPath(page.data, k, patch[k])); };
  page.onLoad && page.onLoad.call(page, options || {});
  page.onShow && page.onShow.call(page);
  return page;
}
const evt = (ds) => ({ currentTarget: { dataset: ds || {} }, detail: { value: '' }, touches: [{ clientX: 0, clientY: 0 }] });
const PAGES = ['index', 'bills', 'stats', 'mine', 'ocr', 'ledger', 'accounts', 'categories', 'tags', 'budget', 'about'];

console.log('--- mount all pages ---');
const pages = {};
PAGES.forEach((n) => {
  step('mount ' + n, () => {
    const opts = n === 'ledger' ? { start: '2026-10-01', end: '2026-11-30', title: '分类 · 餐饮', categoryId: 'cat_e0' } : {};
    pages[n] = mount(n, opts);
    console.log(' ok', n);
  });
});

console.log('--- interactions ---');
step('index keypad + save', () => {
  const p = pages.index;
  ['3', '8', '.', '5', '0'].forEach((k) => p.pressKey.call(p, { currentTarget: { dataset: { key: k } } }));
  if (p.data.amountText !== '38.50') throw new Error('keypad produced ' + p.data.amountText);
  p.switchType.call(p, evt({ type: 'income' }));
  p.switchType.call(p, evt({ type: 'expense' }));
  p.toggleAllCats.call(p);
  p.chooseCategory.call(p, evt({ id: 'cat_e0' }));
  p.openSheet.call(p, evt({ sheet: 'tag' }));
  p.toggleTag.call(p, evt({ id: 'tag_0' }));
  p.closeSheet.call(p);
  p.openSheet.call(p, evt({ sheet: 'note' }));
  p.onNoteInput.call(p, { detail: { value: '冒烟测试' } });
  p.closeSheet.call(p);
  const before = S.getBills().length;
  p.save.call(p);
  if (S.getBills().length !== before + 1) throw new Error('save did not add a bill');
  console.log(' ok save ->', S.getBills().length, 'bills');
});
step('bills filters', () => {
  const p = pages.bills;
  p.prevMonth.call(p); p.nextMonth.call(p);
  p.onKeyword.call(p, { detail: { value: '咖啡' } });
  p.clearKeyword.call(p);
  p.openAccountSheet.call(p); p.chooseAccountFilter.call(p, evt({ id: '' }));
  p.onTouchStart.call(p, evt({ id: 'x', gi: 0, bi: 0, offset: 0 }));
  p.onTouchEnd.call(p);
  console.log(' ok bills groups', p.data.groups.length);
});
step('bills custom range + tag breakdown', () => {
  const p = pages.bills;
  p.openTimeSheet.call(p);
  p.switchTimeMode.call(p, evt({ mode: 'custom' }));
  if (p.data.mode !== 'custom') throw new Error('custom mode not set');
  p.applyQuickRange.call(p, evt({ key: 'last30' }));
  p.onStartChange.call(p, { detail: { value: '2026-01-01' } });
  p.onEndChange.call(p, { detail: { value: '2026-12-31' } });
  const wideCount = p.data.summary.count;
  if (!wideCount) throw new Error('custom range returned no bills');
  if (!p.data.tagList.length) throw new Error('tag breakdown empty');
  const tagId = p.data.tagList[0].id;
  p.toggleTagPanel.call(p);
  p.toggleTagFilter.call(p, evt({ id: tagId }));
  if (p.data.summary.count > wideCount) throw new Error('tag filter widened result');
  if (p.data.summary.count <= 0) throw new Error('tag filter produced no records');
  const expenseOnly = p.data.summary.count;
  p.switchTypeFilter.call(p, evt({ type: 'income' }));
  if (p.data.summary.count > expenseOnly) throw new Error('income filter widened result');
  p.clearTags.call(p);
  p.clearFilters.call(p);
  if (p.data.mode !== 'month') throw new Error('clearFilters did not restore month mode');
  console.log(' ok range', p.data.rangeLabel, 'wide', wideCount, 'tags', p.data.tagList.length);
});
step('stats modes + drilldown', () => {
  const p = pages.stats;
  ['week', 'month', 'custom'].forEach((m) => p.switchMode.call(p, evt({ mode: m })));
  p.prevRange.call(p); p.nextRange.call(p);
  p.switchTrend.call(p, evt({ type: 'income' }));
  p.onTrendTap.call(p, evt({ text: '11/08 收入 100.00' }));
  p.goCategory.call(p, evt({ id: 'cat_e0' }));
  p.goTag.call(p, evt({ id: 'tag_0' }));
  p.goAccount.call(p, evt({ id: 'acc_0' }));
  console.log(' ok stats catList', p.data.catList.length, 'trend', p.data.trend.length);
});
step('mine data actions', () => {
  const p = pages.mine;
  p.openOcrConfig.call(p);
  p.onEndpointInput.call(p, { detail: { value: '' } });
  p.saveOcrConfig.call(p);
  p.exportJson.call(p);
  p.importJson.call(p);
  console.log(' ok mine total', p.data.totalText);
});
step('accounts CRUD', () => {
  const p = pages.accounts;
  p.openAdd.call(p);
  p.onName.call(p, { detail: { value: '测试账户' } });
  p.onInitial.call(p, { detail: { value: '100.50' } });
  p.onTypeChange.call(p, { detail: { value: '1' } });
  p.save.call(p);
  const id = p.data.items[p.data.items.length - 1].id;
  p.openEdit.call(p, evt({ id: id }));
  p.setDefault.call(p);
  p.closeSheet.call(p);
  console.log(' ok accounts', p.data.items.length);
});
step('categories CRUD', () => {
  const p = pages.categories;
  p.switchType.call(p, evt({ type: 'income' }));
  p.switchType.call(p, evt({ type: 'expense' }));
  p.openAdd.call(p);
  p.onName.call(p, { detail: { value: '宠物' } });
  p.onIcon.call(p, { detail: { value: '🐾' } });
  p.onBudget.call(p, { detail: { value: '300' } });
  p.save.call(p);
  p.openEdit.call(p, evt({ id: 'cat_e0' }));
  p.save.call(p);
  console.log(' ok categories', p.data.items.length);
});
step('tags CRUD', () => {
  const p = pages.tags;
  p.openAdd.call(p);
  p.onName.call(p, { detail: { value: '测试标签' } });
  p.save.call(p);
  p.openEdit.call(p, evt({ id: 'tag_0' }));
  p.save.call(p);
  console.log(' ok tags', p.data.items.length);
});
step('budget save', () => {
  const p = pages.budget;
  p.onTotal.call(p, { detail: { value: '5000' } });
  p.onItem.call(p, { currentTarget: { dataset: { index: '0' } }, detail: { value: '1200' } });
  p.save.call(p);
  console.log(' ok budget', p.data.preview.setText, p.data.preview.pct + '%');
});
step('ocr parse + fill', () => {
  const p = pages.ocr;
  p.useSample.call(p);
  p.parseText.call(p);
  if (p.data.stage !== 'result') throw new Error('parse did not reach result: ' + p.data.stage);
  p.onNote.call(p, { detail: { value: '巷口咖啡' } });
  p.onType.call(p, evt({ type: 'income' }));
  p.onType.call(p, evt({ type: 'expense' }));
  p.onAccount.call(p, { detail: { value: '0' } });
  p.onCategory.call(p, { detail: { value: '0' } });
  p.fillForm.call(p);
  if (!app.globalData.pendingDraft || app.globalData.pendingDraft.amount !== 3850) {
    throw new Error('pendingDraft wrong: ' + JSON.stringify(app.globalData.pendingDraft));
  }
  console.log(' ok ocr ->', app.globalData.pendingDraft.amountText || app.globalData.pendingDraft.amount);
});

step('mine clear-password guard', () => {
  const p = pages.mine;
  // 未设置密码：不允许直接进入清空流程
  p.clearAll.call(p);
  if (p.data.pwdSheet) throw new Error('clearAll opened verify sheet without a password');
  p.openPwdSet.call(p);
  if (p.data.pwdMode !== 'set') throw new Error('pwdMode should be set');
  p.onPwdNew.call(p, { detail: { value: 'a1b2c3' } });
  p.onPwdConfirm.call(p, { detail: { value: 'a1b2c3' } });
  p.savePwd.call(p);
  if (!S.hasClearPassword()) throw new Error('password not saved');
  p.clearAll.call(p);
  if (!p.data.pwdSheet) throw new Error('verify sheet not opened');
  const before = S.getBills().length;
  p.onPwdInput.call(p, { detail: { value: 'wrong-password' } });
  p.submitPwd.call(p);
  if (!p.data.pwdSheet || !p.data.pwdError) throw new Error('wrong password was accepted');
  if (S.getBills().length !== before) throw new Error('wrong password changed data');
  p.onPwdInput.call(p, { detail: { value: 'a1b2c3' } });
  p.submitPwd.call(p); // showModal 桩返回 confirm:false，不应真正清空
  if (S.getBills().length !== before) throw new Error('cancelled confirm still cleared data');
  S.applySeed(DEMO.buildDemo());
  S.importAll(S.exportAll());
  if (!S.hasClearPassword()) throw new Error('password lost after seed/import');
  console.log(' ok password guard, bills kept', S.getBills().length);
});
step('mine clear-all with correct password', () => {
  const p = pages.mine;
  p.clearAll.call(p);
  p.onPwdInput.call(p, { detail: { value: 'a1b2c3' } });
  const origModal = wx.showModal;
  wx.showModal = (o) => { if (o.success) o.success({ confirm: true }); };
  try { p.submitPwd.call(p); } finally { wx.showModal = origModal; }
  if (S.getBills().length !== 0) throw new Error('clear-all did not reset bills');
  if (!S.hasClearPassword()) throw new Error('clear-all removed the password');
  console.log(' ok clear-all executed, password retained');
});

setTimeout(() => {
  console.log('\n--- result ---');
  if (failures.length) {
    failures.forEach((f) => console.log('FAIL', f));
    process.exit(1);
  }
  console.log('SMOKE: PASS (' + PAGES.length + ' pages)');
}, 200);
