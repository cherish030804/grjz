// 本地冒烟测试：用桩件跑一遍所有页面的生命周期和主要交互，抓运行时异常。
// 运行：node tools/smoke.js
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const mem = {};
const disk = {};
const app = { globalData: {} };
let lastPage = null;
let kbHandler = null;
let chosenFile = null;
const shared = [];
const opened = [];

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
  getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 700, pixelRatio: 2 }),
  showToast: () => {}, showLoading: () => {}, hideLoading: () => {},
  showModal: (o) => { if (o.success) o.success({ confirm: false }); },
  switchTab: () => {}, navigateTo: () => {}, setNavigationBarTitle: () => {},
  setClipboardData: (o) => { if (o.success) o.success(); },
  getClipboardData: (o) => { if (o.success) o.success({ data: '' }); },
  createSelectorQuery: () => {
    const q = {
      in: () => q, select: () => q, selectAll: () => q,
      fields: () => q, boundingClientRect: () => q,
      exec: (cb) => cb([null]),
    };
    return q;
  },
  chooseMedia: () => {}, chooseImage: () => {},
  getFileSystemManager: () => ({
    copyFileSync: () => {},
    readFileSync: (p) => (p in disk ? disk[p] : ''),
    writeFileSync: (p, data) => { disk[p] = data; },
    unlinkSync: (p) => { delete disk[p]; },
  }),
  chooseMessageFile: (o) => { chosenFile ? o.success && o.success({ tempFiles: [chosenFile] }) : o.fail && o.fail({ errMsg: 'cancel' }); },
  shareFileMessage: (o) => { shared.push(o.fileName); if (o.success) o.success(); },
  openDocument: (o) => { opened.push(o.filePath); if (o.success) o.success(); },
  request: () => {},
  onKeyboardHeightChange: (cb) => { kbHandler = cb; },
  offKeyboardHeightChange: () => { kbHandler = null; },
  hideKeyboard: () => {},
  env: { USER_DATA_PATH: '/tmp' },
};
global.getApp = () => app;
global.Page = (cfg) => { lastPage = cfg; };

const root = path.join(__dirname, '..');
const S = require(path.join(root, 'utils/store'));
const R = require(path.join(root, 'utils/reorder'));
const DEMO = require(path.join(root, 'utils/demo'));
const EB = require(path.join(root, 'utils/excel-bills'));
const XLSX = require(path.join(root, 'utils/xlsx'));
const { inflateRaw } = require(path.join(root, 'utils/inflate'));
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
  p.chooseCategory.call(p, evt({ id: 'cat_e0' }));
  p.openSheet.call(p, evt({ sheet: 'tag' }));
  p.toggleTag.call(p, evt({ id: 'tag_0' }));
  p.closeSheet.call(p);
  // 备注已常驻首屏：点输入框 -> 数字键盘让位 -> 输入 -> 完成 -> 键盘回来
  p.onNoteAction.call(p);
  if (!p.data.noteEditing) throw new Error('note action did not enter editing');
  p.onNoteInput.call(p, { detail: { value: '冒烟测试' } });
  p.onNoteDone.call(p);
  if (p.data.noteEditing || p.data.noteFocus) throw new Error('note done did not restore keypad');
  const before = S.getBills().length;
  p.save.call(p);
  if (S.getBills().length !== before) throw new Error('save wrote to store before confirmation');
  if (!p.data.confirmSheet) throw new Error('confirm sheet not shown');
  const c = p.data.confirm;
  if (c.amountText !== '¥38.50') throw new Error('confirm amount wrong: ' + c.amountText);
  if (c.typeText !== '支出' || c.okText !== '确认记下') throw new Error('confirm type/button wrong');
  if (!c.categoryText || !c.accountText || !c.dateText) throw new Error('confirm detail missing');
  if (c.noteText !== '冒烟测试') throw new Error('confirm note wrong: ' + c.noteText);
  // 返回修改：不写库，表单原样保留
  p.cancelConfirm.call(p);
  if (p.data.confirmSheet) throw new Error('cancel did not close confirm sheet');
  if (S.getBills().length !== before) throw new Error('cancel wrote to store');
  if (p.data.amountText !== '38.50' || p.data.note !== '冒烟测试') throw new Error('cancel cleared the form');
  // 再次保存并确认，才真正落库
  p.save.call(p);
  p.confirmSave.call(p);
  if (S.getBills().length !== before + 1) throw new Error('confirmSave did not add a bill');
  if (p.data.confirmSheet) throw new Error('confirmSave left sheet open');
  if (p.data.amountText !== '0') throw new Error('form not reset after save');
  console.log(' ok confirm save ->', S.getBills().length, 'bills');
});
step('index quick bar: account chips + note keyboard switch', () => {
  const p = mount('index');
  if (p.data.accounts.length < 2) throw new Error('demo accounts missing');
  const target = p.data.accounts[1];
  p.chooseAccount.call(p, evt({ id: target.id }));
  if (p.data.accountId !== target.id || p.data.accountName !== target.name) {
    throw new Error('account chip did not switch account');
  }

  p.onNoteFocus.call(p);
  if (!p.data.noteEditing || !p.data.noteFocus) throw new Error('focus did not hide keypad');
  p.onNoteInput.call(p, { detail: { value: '午餐 AA' } });
  if (p.data.note !== '午餐 AA') throw new Error('note not written immediately');
  // 真机顺序：点「完成」会先触发 blur，再触发 tap；延迟恢复不能抢在 tap 前把状态改掉
  p.onNoteBlur.call(p);
  p.onNoteAction.call(p);
  if (p.data.noteEditing || p.data.noteFocus) throw new Error('done after blur reopened input');
  if (p.data.note !== '午餐 AA') throw new Error('note lost after done');

  // 保存时若仍在输入态，应先收起输入法再弹核对层
  p.onNoteAction.call(p);
  ['1', '2'].forEach((k) => p.pressKey.call(p, { currentTarget: { dataset: { key: k } } }));
  p.save.call(p);
  if (p.data.noteEditing) throw new Error('save left input method open');
  if (!p.data.confirmSheet || p.data.confirm.noteText !== '午餐 AA') throw new Error('confirm note wrong');
  p.cancelConfirm.call(p);

  // 只失焦、不点完成：应延迟自动恢复数字键盘（在末尾异步块里断言）
  const probe = mount('index');
  probe.onNoteFocus.call(probe);
  probe.onNoteBlur.call(probe);
  global.__noteBlurProbe = probe;
  console.log(' ok quick bar, account', target.name);
});
step('index edit requires confirmation', () => {
  const p = mount('index');
  const bill = S.getBills()[0];
  if (!bill) throw new Error('no bill to edit');
  p.applyBill.call(p, bill, true);
  const before = S.getBills().length;
  p.save.call(p);
  if (!p.data.confirmSheet) throw new Error('edit did not show confirm sheet');
  if (p.data.confirm.title !== '确认修改这笔账' || p.data.confirm.okText !== '确认修改') {
    throw new Error('edit confirm wording wrong');
  }
  if (S.getBills().length !== before) throw new Error('edit save wrote before confirmation');
  p.cancelConfirm.call(p);
  if (S.getBills().length !== before) throw new Error('edit cancel changed store');
  p.save.call(p);
  p.confirmSave.call(p);
  if (S.getBills().length !== before) throw new Error('edit confirm should not add a bill');
  console.log(' ok edit confirm, bills unchanged', before);
});
step('bills unified filter + list', () => {
  const p = pages.bills;
  p.openFilterSheet.call(p);
  p.prevMonth.call(p); p.nextMonth.call(p);
  p.onNoteKeyword.call(p, { detail: { value: '咖啡' } });
  p.clearNoteKeyword.call(p);
  p.chooseAccountFilter.call(p, evt({ id: '' }));
  p.onTouchStart.call(p, evt({ id: 'x', gi: 0, bi: 0, offset: 0 }));
  p.onTouchEnd.call(p);
  console.log(' ok bills groups', p.data.groups.length);
});
step('bills custom range + tag breakdown', () => {
  const p = pages.bills;
  p.openFilterSheet.call(p);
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
step('bills unified sheet defaults + category/note/account', () => {
  const p = mount('bills');
  const thisMonth = p.data.month;
  const total = p.data.summary.count;
  if (p.data.mode !== 'month') throw new Error('default mode is not month');
  if (p.data.activeCount !== 0 || p.data.activeSummary) throw new Error('default should have no active filters');
  if (p.data.filterSheet) throw new Error('sheet should be closed by default');

  p.openFilterSheet.call(p);
  if (!p.data.filterSheet) throw new Error('openFilterSheet did not open');
  p.prevMonth.call(p);
  if (p.data.month === thisMonth) throw new Error('stepper did not change month');
  p.applyMonthQuick.call(p, evt({ key: 'this' }));
  if (p.data.month !== thisMonth) throw new Error('back-to-this-month failed');
  p.applyMonthQuick.call(p, evt({ key: 'last' }));
  p.applyMonthQuick.call(p, evt({ key: 'this' }));

  // 分类多选：命中任一，留空不限
  const c1 = p.data.categoryOptions[0].id, c2 = p.data.categoryOptions[1].id;
  p.toggleCategoryFilter.call(p, evt({ id: c1 }));
  const one = p.data.summary.count;
  if (one > total) throw new Error('category filter widened result');
  p.toggleCategoryFilter.call(p, evt({ id: c2 }));
  if (p.data.summary.count < one) throw new Error('multi-category should match any');
  if (p.data.activeCount !== 1) throw new Error('category group should count as one active filter');
  p.clearCategories.call(p);
  if (p.data.summary.count !== total) throw new Error('clearCategories did not restore');

  // 备注关键词：只匹配备注，可与其它条件组合
  const monthBills = S.getBills().filter((b) => b.date.slice(0, 7) === thisMonth);
  const withNote = monthBills.find((b) => b.note && b.note.trim().length > 1);
  if (withNote) {
    const kw = withNote.note.trim().slice(0, 2);
    p.onNoteKeyword.call(p, { detail: { value: kw } });
    if (p.data.summary.count > total) throw new Error('note keyword widened result');
    if (p.data.activeSummary.indexOf(kw) < 0) throw new Error('summary missing note keyword');
  }

  // 账户来源 + 组合 + 重置
  const acc = p.data.accounts[0];
  p.chooseAccountFilter.call(p, evt({ id: acc.id }));
  if (p.data.accountLabel !== acc.name) throw new Error('account label not updated');
  if (p.data.summary.count > total) throw new Error('account filter widened result');
  p.toggleCategoryFilter.call(p, evt({ id: c1 }));
  p.toggleTagFilter.call(p, evt({ id: p.data.tagOptions[0].id }));
  if (p.data.activeCount < 3) throw new Error('combined filters not counted');
  if (p.data.activeSummary.indexOf(acc.name) < 0) throw new Error('summary missing account');

  p.clearFilters.call(p);
  if (p.data.mode !== 'month' || p.data.month !== thisMonth) throw new Error('reset did not restore this month');
  if (p.data.activeCount !== 0 || p.data.activeSummary) throw new Error('reset left active filters');
  if (p.data.filterSheet) throw new Error('reset left sheet open');
  if (p.data.summary.count !== total) throw new Error('reset did not restore result');
  console.log(' ok unified sheet, total', total, 'account', acc.name);
});
step('tag breakdown follows active filters', () => {
  const p = mount('bills');
  const countBefore = p.data.tagList.reduce((n, t) => n + t.count, 0);
  p.toggleCategoryFilter.call(p, evt({ id: p.data.categoryOptions[0].id }));
  const countAfter = p.data.tagList.reduce((n, t) => n + t.count, 0);
  if (countAfter > countBefore) throw new Error('tag breakdown did not follow category filter');
  const tagId = p.data.tagList.length ? p.data.tagList[0].id : '';
  if (tagId) {
    p.toggleTagFilter.call(p, evt({ id: tagId }));
    if (!p.data.tagList.some((t) => t.id === tagId)) throw new Error('tag panel lost selected tag');
    p.clearTags.call(p);
  }
  console.log(' ok tag breakdown', countBefore, '->', countAfter);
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

step('ocr-parse: 备注 = 付款对象 + 交易单号', () => {
  const OCR = require(path.join(root, 'utils/ocr-parse'));
  const pdd = OCR.parse(OCR.SAMPLE_ORDER, { accounts: [], categories: [] });
  if (!pdd.ok || pdd.amountFen !== 13200) throw new Error('amount wrong: ' + pdd.amountFen);
  if (pdd.merchant !== '拼多多') throw new Error('merchant wrong: ' + pdd.merchant);
  if (pdd.tradeNo !== '450000054620261111413599748') throw new Error('tradeNo wrong: ' + pdd.tradeNo);
  if (pdd.note !== '拼多多 450000054620261111413599748') throw new Error('note wrong: ' + pdd.note);
  if (pdd.missing.length) throw new Error('unexpected missing fields: ' + pdd.missing.join());
  if (/单号/.test(pdd.merchant)) throw new Error('field label mistaken for merchant');
  const cafe = OCR.parse(OCR.SAMPLE, { accounts: [], categories: [] });
  if (!/巷口咖啡/.test(cafe.note) || !/4200002398202611088812/.test(cafe.note)) throw new Error('sample note missing tradeNo');
  if (OCR.buildNote('拼多多', '') !== '拼多多') throw new Error('note without tradeNo has trailing space');
  // 标签与号码被 OCR 拆成两行时也能取到交易单号
  const split = OCR.parse('微信支付\n-132.00\n交易单号\n450000054620261111413599748\n拼多多\n2026-11-11 11:47', {});
  if (split.tradeNo !== '450000054620261111413599748') throw new Error('split-line tradeNo not found');
  console.log(' ok ocr note ->', pdd.note);
});

step('tags: recent-first order + add/delete from index sheet and manage page', () => {
  const bills = S.getBills();
  const last = R.tagLastUsed(bills);
  const ordered = R.orderTags(S.getTags(), bills);
  for (let i = 1; i < ordered.length; i++) {
    const a = last[ordered[i - 1].id] || '', b = last[ordered[i].id] || '';
    if (a < b) throw new Error('orderTags not sorted by last used');
  }
  if (!S.getTags().some((t) => t.last_used_at)) throw new Error('last_used_at not persisted');
  if (S.getTagsOrdered().map((t) => t.id).join() !== ordered.map((t) => t.id).join()) throw new Error('store order mismatch');
  // 两套各自按同一规则排序
  const expenseOrdered = R.orderTags(S.getTags('expense'), bills);
  const incomeOrdered = R.orderTags(S.getTags('income'), bills);
  if (S.getTagsOrdered('expense').map((t) => t.id).join() !== expenseOrdered.map((t) => t.id).join()) throw new Error('expense tag order mismatch');
  if (S.getTagsOrdered('income').map((t) => t.id).join() !== incomeOrdered.map((t) => t.id).join()) throw new Error('income tag order mismatch');
  const b = mount('bills');
  if (b.data.tagOptions.map((t) => t.id).join() !== ordered.map((t) => t.id).join()) throw new Error('bills filter tags not recent-first');

  const p = mount('index');
  // 记账页当前是「支出」，只应看到支出这一套
  if (p.data.tags.map((t) => t.id).join() !== expenseOrdered.map((t) => t.id).join()) throw new Error('index tags not expense-only + recent-first');
  const tagCount = S.getTags().length;
  // 新结构：说明收进「?」，新增收进「＋」，输入行默认不展开
  if (p.data.tagAdding || p.data.tagTip) throw new Error('tag sheet should start collapsed');
  p.openTagAdd.call(p);
  if (!p.data.tagAdding) throw new Error('add row did not open');
  p.onNewTagInput.call(p, { detail: { value: '测试新标签' } });
  p.addTag.call(p);
  if (S.getTags().length !== tagCount + 1) throw new Error('index sheet did not add tag');
  if (p.data.tagAdding) throw new Error('add row should close after adding');
  const added = S.getTags().find((t) => t.name === '测试新标签');
  if (!added || p.data.tagIds.indexOf(added.id) < 0) throw new Error('new tag not auto-selected');

  // 长按删除后系统补发的 tap 不应改勾选
  p.deleteTagByLong.call(p, evt({ id: added.id }));
  const before = p.data.tagIds.slice();
  p.toggleTag.call(p, evt({ id: added.id }));
  if (p.data.tagIds.join() !== before.join()) throw new Error('tap right after longpress still toggles selection');

  // 删除：临时让确认框走「确定」
  const oldModal = wx.showModal;
  wx.showModal = (o) => { if (o.success) o.success({ confirm: true }); };
  try {
    p.deleteTag.call(p, evt({ id: added.id }));
    if (S.getTags().some((t) => t.id === added.id)) throw new Error('index sheet did not delete tag');
    if (p.data.tagIds.indexOf(added.id) >= 0) throw new Error('deleted tag still selected');
    const t = mount('tags');
    if (t.data.items.map((x) => x.id).join() !== S.getTagsOrdered('expense').map((x) => x.id).join()) throw new Error('manage page not expense-only + recent-first');
    if (!/最近|还没用过/.test(t.data.items[0].subText)) throw new Error('manage page missing last-used text');
    const victim = t.data.items[0].id;
    t.deleteRow.call(t, evt({ id: victim }));
    if (S.getTags().some((x) => x.id === victim)) throw new Error('manage page did not delete tag');
  } finally {
    wx.showModal = oldModal;
  }
  console.log(' ok tags recent-first + add/delete in both places');
});

step('tags: 支出/收入两套独立，管理与排序规则一致', () => {
  const e0 = S.getTags('expense'), i0 = S.getTags('income');
  if (!e0.length || !i0.length) throw new Error('two tag sets missing');
  if (S.getTags().length !== e0.length + i0.length) throw new Error('tag sets overlap');

  // 同名跨两套允许，同一套内仍然拒绝重名
  const a = S.addTag({ name: '双套同名', type: 'expense' });
  const b = S.addTag({ name: '双套同名', type: 'income' });
  const c = S.addTag({ name: '双套同名', type: 'income' });
  if (!a.ok || !b.ok) throw new Error('same name across two sets was rejected');
  if (c.ok) throw new Error('duplicate name inside one set was accepted');
  const incomeOnly = S.addTag({ name: '收入专用', type: 'income' });
  if (!incomeOnly.ok || S.getTags('expense').some((t) => t.name === '收入专用')) {
    throw new Error('income-only tag leaked into expense set');
  }

  // 记账页按收支类型换一套；切换时另一套已选标签必须清空
  const idx = mount('index');
  if (idx.data.tagTypeText !== '支出') throw new Error('index default tag scope wrong');
  idx.toggleTag.call(idx, evt({ id: a.data.id }));
  if (idx.data.tagIds.indexOf(a.data.id) < 0) throw new Error('expense tag not selectable on expense');
  idx.switchType.call(idx, evt({ type: 'income' }));
  if (idx.data.tagIds.length) throw new Error('expense tags leaked into income bill');
  if (idx.data.tagTypeText !== '收入') throw new Error('index tag scope text not updated');
  if (idx.data.tags.some((t) => t.type !== 'income')) throw new Error('index still lists expense tags on income');
  idx.openSheet.call(idx, evt({ sheet: 'tag' }));
  if (!/收入标签/.test(idx.data.sheetTitle)) throw new Error('tag sheet title not scope-aware');
  idx.onNewTagInput.call(idx, { detail: { value: '从收入弹层加的' } });
  idx.addTag.call(idx);
  if (!S.getTags('income').some((t) => t.name === '从收入弹层加的')
    || S.getTags('expense').some((t) => t.name === '从收入弹层加的')) {
    throw new Error('index sheet added tag to the wrong set');
  }

  // 管理页带 type 打开对应一套；切换 segment 后换成另一套
  const ti = mount('tags', { type: 'income' });
  if (ti.data.type !== 'income' || ti.data.items.some((x) => x.type !== 'income')) throw new Error('tags page did not open income set');
  if (!ti.data.items.some((x) => x.name === '收入专用')) throw new Error('income-only tag missing on tags page');
  ti.switchType.call(ti, evt({ type: 'expense' }));
  if (ti.data.typeText !== '支出' || ti.data.items.some((x) => x.type !== 'expense')) throw new Error('tags page segment switch wrong');
  if (ti.data.items.some((x) => x.name === '收入专用')) throw new Error('expense list shows income-only tag');

  // 在收入这套里删除，支出这套的同名标签必须还在
  const back = mount('tags', { type: 'income' });
  const oldModal = wx.showModal;
  wx.showModal = (o) => { if (o.success) o.success({ confirm: true }); };
  try {
    back.deleteRow.call(back, evt({ id: b.data.id }));
  } finally {
    wx.showModal = oldModal;
  }
  if (S.getTags('income').some((t) => t.id === b.data.id)) throw new Error('income tag not deleted');
  if (!S.getTags('expense').some((t) => t.id === a.data.id)) throw new Error('deleting income tag removed expense tag');

  // 账单筛选切「仅收入」时收窄候选，并清掉不再适用的已选标签
  const bl = mount('bills');
  bl.toggleTagFilter.call(bl, evt({ id: a.data.id }));
  if (bl.data.tagIds.indexOf(a.data.id) < 0) throw new Error('bills filter did not select expense tag');
  bl.switchTypeFilter.call(bl, evt({ type: 'income' }));
  if (bl.data.tagIds.length) throw new Error('bills filter kept expense tag after switching to income');
  if (bl.data.tagOptions.some((t) => S.getTags('expense').some((e) => e.id === t.id))) throw new Error('bills filter still lists expense tags');
  if (!/收入标签/.test(bl.data.tagScopeText)) throw new Error('bills filter scope text missing');
  console.log(' ok two tag sets isolated, identical CRUD/order rules');
});

// 拖动排序用的假格子坐标：cols=1 表示纵向列表
function fakeRects(n, cols) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ left: (i % cols) * 100, top: Math.floor(i / cols) * 100, width: 100, height: 100 });
  }
  return out;
}
function fireTouch(page, handler, rect) {
  page[handler].call(page, {
    touches: [{ clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }],
    currentTarget: { dataset: {} },
  });
}

step('static guard: fixed sheet + native input keyboard layout', () => {
  const css = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
  // 底部弹层一旦重新出现 transform 动画，安卓原生 input 的文字层就会跟背景框错位
  if (/@keyframes\s+sheet-in/.test(css)) throw new Error('sheet-in transform animation came back');
  const sheet = css.match(/\.sheet\s*\{[^}]*\}/);
  if (!sheet) throw new Error('.sheet rule missing');
  if (/\banimation\s*:|transform\s*:/.test(sheet[0])) throw new Error('.sheet must not animate or transform');
  if (/input,\s*textarea\s*\{[^}]*font-family:\s*inherit/.test(css)) throw new Error('input font-family: inherit came back');
  if (/font-feature-settings/.test(css)) throw new Error('font-feature-settings breaks digits on some Android builds');
  if (/font-variant-numeric:\s*tabular-nums/.test(css)) throw new Error('tabular-nums breaks digits on some Android builds');
  // 单行 input 不许再设 line-height：安卓原生输入框会把文字层画到框外
  ['field-input', 'search-input', 'bi-input', 'quick-note-input', 'result-input'].forEach((cls) => {
    const files = ['app.wxss', 'pages/bills/bills.wxss', 'pages/budget/budget.wxss',
      'pages/index/index.wxss', 'pages/ocr/ocr.wxss'];
    files.forEach((f) => {
      const body = fs.readFileSync(path.join(root, f), 'utf8');
      const re = new RegExp('\\.' + cls + '\\s*\\{[^}]*\\}');
      const m = body.match(re);
      if (m && /line-height\s*:/.test(m[0])) throw new Error(f + ' .' + cls + ' must not set line-height');
    });
  });
  // 每个 input / textarea 必须关闭 adjust-position 并绑定键盘高度；含输入框的弹层必须抬升
  const wxmls = fs.readdirSync(path.join(root, 'pages')).filter((d) =>
    fs.existsSync(path.join(root, 'pages', d, d + '.wxml')));
  let inputCount = 0;
  wxmls.forEach((d) => {
    const wxml = fs.readFileSync(path.join(root, 'pages', d, d + '.wxml'), 'utf8');
    const tags = wxml.match(/<(?:input|textarea)\b[^>]*?\/>/g) || [];
    inputCount += tags.length;
    tags.forEach((tag) => {
      if (!/adjust-position="\{\{false\}\}"/.test(tag)) throw new Error(d + ' input missing adjust-position=false');
      if (!/bindkeyboardheightchange="onKeyboardHeightChange"/.test(tag)) throw new Error(d + ' input missing keyboard height handler');
    });
    if (!tags.length) return;
    // 逐段判断：含输入框的弹层必须抬升；纯展示弹层（核对层）不必
    const sheetRe = /<view class="sheet(?:\s[^"]*)?"[^>]*>/g;
    const starts = [];
    let m;
    while ((m = sheetRe.exec(wxml))) starts.push({ tag: m[0], index: m.index, end: sheetRe.lastIndex });
    starts.forEach((s, k) => {
      const until = k + 1 < starts.length ? starts[k + 1].index : wxml.length;
      const segment = wxml.slice(s.end, until);
      if (!/<(?:input|textarea)\b/.test(segment)) return;
      if (!/keyboardHeight/.test(s.tag)) throw new Error(d + ' sheet with inputs missing keyboard lift style');
    });
    // 输入框不在弹层里的页面，可滚动容器必须留出键盘高度的底部空间
    if (!/keyboardHeight/.test(wxml)) throw new Error(d + ' has inputs but no keyboard-aware container');
  });
  if (!inputCount) throw new Error('no inputs found');
  const KB = require(path.join(root, 'utils/keyboard'));
  const fake = { data: KB.initial(), setData(patch) { Object.assign(this.data, patch); } };
  KB.setHeight(fake, 320);
  if (fake.data.keyboardHeight !== 320 || fake.data.sheetMaxHeight !== '356px') throw new Error('keyboard lift wrong');
  KB.setHeight(fake, 0);
  if (fake.data.keyboardHeight !== 0 || fake.data.sheetMaxHeight !== '78vh') throw new Error('keyboard reset wrong');
  const wrapped = KB.withKeyboard({ data: { a: 1 }, closeSheet() { this.data.closed = true; } });
  if (wrapped.data.keyboardHeight !== 0 || typeof wrapped.onKeyboardHeight !== 'function') throw new Error('withKeyboard injection failed');
  if (!/KB\.broadcast\(\)/.test(fs.readFileSync(path.join(root, 'app.js'), 'utf8'))) throw new Error('app.js must register keyboard broadcast');
  global.getCurrentPages = () => [pages.categories];
  KB.broadcast();
  if (typeof kbHandler !== 'function') throw new Error('broadcast did not register a listener');
  kbHandler({ height: 300 });
  if (pages.categories.data.keyboardHeight !== 300) throw new Error('broadcast did not lift the sheet');
  pages.categories.closeSheet.call(pages.categories);
  if (pages.categories.data.keyboardHeight !== 0) throw new Error('closing a sheet did not reset keyboard height');
  console.log(' ok static guard:', inputCount, 'inputs, keyboard lift verified');
});

step('reorder helpers + manual/auto modes', () => {
  const cats = S.getCategories();
  const bills = S.getBills();
  const auto = R.orderCategories(cats, 'expense', bills, 'auto');
  const manual = R.orderCategories(cats, 'expense', bills, 'manual');
  if (!auto.length || !manual.length) throw new Error('orderCategories returned empty list');
  const rects = fakeRects(6, 5);
  if (R.hitIndex(rects, 350, 150) !== 3) throw new Error('hitIndex missed grid cell');
  if (R.hitIndex([], 1, 1) !== -1) throw new Error('hitIndex should return -1 for no rects');
  const moved = R.moveItem(['a', 'b', 'c', 'd'], 0, 2);
  if (moved.join('') !== 'bcad') throw new Error('moveItem wrong: ' + moved.join(''));
  console.log(' ok helpers, expense cats', auto.length);
});

step('index: multi-row grid + drag reorder + persistence', () => {
  const p = mount('index');
  const total = p.data.categories.length;
  if (!total) throw new Error('no categories on index');
  if (p.data.totalCategories !== total) throw new Error('totalCategories not set');
  if (p.data.gridCells.length !== Math.min(total, p.data.collapsedCount)) throw new Error('collapsed grid wrong');
  p.toggleCats.call(p);
  if (!p.data.catExpanded || p.data.gridCells.length !== total) throw new Error('expand did not show all');
  p.toggleCats.call(p);

  // 常态点选分类仍然有效
  const pickId = p.data.categories[1].id;
  p.onCatTap.call(p, evt({ id: pickId }));
  if (p.data.categoryId !== pickId) throw new Error('onCatTap did not select category');

  // 长按直接进入排序态
  const lp = mount('index');
  lp.onCatLongPress.call(lp, { currentTarget: { dataset: { index: '2' } } });
  if (!lp.data.sortMode || lp.data.dragIndex !== 2) throw new Error('long press did not start sorting');

  // 只点一下、没有真的换位：不应切成自定义顺序
  const tapOnly = mount('index');
  tapOnly.enterSort.call(tapOnly);
  tapOnly._cellRects = fakeRects(tapOnly.data.categories.length, 5);
  fireTouch(tapOnly, 'onCatTouchStart', tapOnly._cellRects[0]);
  tapOnly.onCatTouchEnd.call(tapOnly);
  if (S.getCategorySortMode() !== 'auto') throw new Error('tap without move switched to manual order');

  // 点「排序」进入，拖 0 -> 3，松手落库
  p.enterSort.call(p);
  if (!p.data.sortMode || p.data.gridCells.length !== total) throw new Error('sort mode grid wrong');
  p._cellRects = fakeRects(total, 5);
  const firstId = p.data.categories[0].id;
  fireTouch(p, 'onCatTouchStart', p._cellRects[0]);
  fireTouch(p, 'onCatTouchMove', p._cellRects[3]);
  if (p.data.categories[0].id === firstId) throw new Error('drag did not reorder grid');
  if (p.data.categories[3].id !== firstId) throw new Error('dragged item not at target index');
  p.onCatTouchEnd.call(p);
  if (S.getCategorySortMode() !== 'manual') throw new Error('drag did not switch to manual order');
  const saved = S.getCategories().find((c) => c.id === firstId);
  if (!saved || saved.sort !== 3) throw new Error('sort value not persisted');

  p.exitSort.call(p);
  if (p.data.sortMode || p.data.catExpanded) throw new Error('exitSort did not reset flags');
  if (p.data.categories[3].id !== firstId) throw new Error('refresh lost manual order');
  console.log(' ok index grid', total, 'cats, dragged to #3');
});

step('categories: drag reorder + restore smart order', () => {
  const p = mount('categories');
  const total = p.data.items.length;
  if (!total) throw new Error('no category rows');
  p.toggleSort.call(p);
  if (!p.data.sortMode) throw new Error('toggleSort did not enter sort mode');
  p._listRects = fakeRects(total, 1);
  const firstId = p.data.items[0].id;
  fireTouch(p, 'onListTouchStart', p._listRects[0]);
  fireTouch(p, 'onListTouchMove', p._listRects[2]);
  if (p.data.items[2].id !== firstId) throw new Error('list drag did not move row');
  p.onListTouchEnd.call(p);
  if (S.getCategorySortMode() !== 'manual') throw new Error('list drag did not persist');
  p.toggleSort.call(p); // 再点一次即「完成」
  if (p.data.sortMode) throw new Error('toggleSort did not exit sort mode');
  if (!p.data.manualOrder) throw new Error('manualOrder flag missing');
  p.restoreAuto.call(p);
  if (S.getCategorySortMode() !== 'auto' || p.data.manualOrder) throw new Error('restoreAuto failed');
  console.log(' ok categories drag', total, 'rows + restore auto');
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

step('tags: 旧版无 type 数据迁移（按账单引用拆分）', () => {
  const mk = (id, type, tags) => ({
    id: id, type: type, amount: 100, category_id: '', tags: tags,
    date: '2026-11-01', time: '2026-11-01 10:00:00', note: '', account_id: '',
  });
  mem[S.K.tags] = [
    { id: 'old_e', name: '只支出', use_count: 0 },
    { id: 'old_i', name: '只收入', use_count: 0 },
    { id: 'old_b', name: '两边都用', use_count: 0 },
  ];
  mem[S.K.bills] = [
    mk('b1', 'expense', ['old_e', 'old_b']),
    mk('b2', 'income', ['old_i', 'old_b']),
  ];
  if (!S.migrateTagTypes()) throw new Error('migration was skipped');
  const onlyE = S.getTags().find((t) => t.id === 'old_e');
  const onlyI = S.getTags().find((t) => t.id === 'old_i');
  const both = S.getTags().find((t) => t.id === 'old_b');
  const clone = S.getTags('income').find((t) => t.name === '两边都用');
  if (!onlyE || S.tagType(onlyE) !== 'expense') throw new Error('expense-only tag not assigned to expense');
  if (!onlyI || S.tagType(onlyI) !== 'income') throw new Error('income-only tag not assigned to income');
  if (!both || S.tagType(both) !== 'expense' || !clone || clone.id === both.id) throw new Error('shared tag was not split');
  const expBill = S.getBills().find((b) => b.id === 'b1');
  const incBill = S.getBills().find((b) => b.id === 'b2');
  if (expBill.tags.indexOf('old_b') < 0) throw new Error('expense bill lost its tag');
  if (incBill.tags.indexOf(clone.id) < 0 || incBill.tags.indexOf('old_b') >= 0) throw new Error('income bill was not re-linked to the clone');
  if (S.migrateTagTypes()) throw new Error('migration is not idempotent');
  S.resetAll();
  if (S.getTags('expense').length !== 8 || S.getTags('income').length !== 8) throw new Error('reset did not restore two default sets');
  console.log(' ok legacy tags split into two sets');
});

step('excel: inflate 与 zlib 对齐（stored / 固定 / 动态霍夫曼）', () => {
  const samples = ['', 'a', 'hello 世界', 'x'.repeat(5000),
    Array.from({ length: 200 }, (_, i) => '行' + i).join('\n')];
  samples.forEach((s) => {
    [0, 1, 9].forEach((level) => {
      const def = zlib.deflateRawSync(Buffer.from(s, 'utf8'), { level });
      const got = Buffer.from(inflateRaw(new Uint8Array(def))).toString('utf8');
      if (got !== s) throw new Error('inflate 与 zlib 不一致：level ' + level + ' len ' + s.length);
    });
  });
  console.log(' ok inflate matches zlib,', samples.length * 3, 'cases');
});

step('excel: xlsx 往返保留中文 / emoji / 特殊字符 / 数字', () => {
  const rows = [
    ['日期', '金额', '备注'],
    ['2026-11-11', 132.5, '拼多多 & <测试> "引号" 😀'],
    ['2026-11-10', 0.01, ''],
  ];
  const bytes = XLSX.buildXlsx([{ name: '账单', rows: rows }, { name: '说明', rows: [['字段', '说明']] }]);
  const back = XLSX.readXlsx(bytes);
  if (back.sheets.map((s) => s.name).join() !== '账单,说明') throw new Error('sheet names lost');
  if (back.rows[1][2] !== '拼多多 & <测试> "引号" 😀') throw new Error('unicode/escape round trip failed: ' + back.rows[1][2]);
  if (back.rows[1][1] !== 132.5) throw new Error('number cell lost');
  if (XLSX.readXlsx(bytes, { index: 1 }).name !== '说明') throw new Error('second sheet unreadable');
  console.log(' ok xlsx round trip', bytes.length, 'bytes');
});

step('excel: 导出按时间段筛选并写出 .xlsx', () => {
  S.applySeed(DEMO.buildDemo());
  const m = mount('mine');
  m.openExportExcel.call(m);
  if (!m.data.exportSheet) throw new Error('export sheet not opened');
  // 默认是近 3 个月，先确认它和「全部」不一致，再切回全部
  const start3 = EB.rangeStart('3m');
  if (m.data.exportCount !== S.getBills().filter((b) => EB.inRange(b, start3)).length) throw new Error('默认近3个月 笔数不对');
  m.pickExportRange.call(m, evt({ key: 'all' }));
  if (m.data.exportCount !== S.getBills().length) throw new Error('全部 笔数不对');

  m.pickExportRange.call(m, evt({ key: '3m' }));
  const start = EB.rangeStart('3m');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new Error('rangeStart 不是日期字符串：' + start);
  const expect = S.getBills().filter((b) => EB.inRange(b, start)).length;
  if (m.data.exportCount !== expect) throw new Error('近3个月 笔数不对');

  // 用一个更晚的起点，确认「按时间段」真的在筛
  const cut = '2026-11-01';
  const cutCount = S.getBills().filter((b) => b.date >= cut).length;
  if (!cutCount || cutCount >= S.getBills().length) throw new Error('示例数据应有一部分在 ' + cut + ' 之前');
  const rowsCut = EB.buildRows(S.getBills(), { categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags() }, { start: cut });
  if (rowsCut.length !== cutCount + 1) throw new Error('按起点筛选的行数不对');

  m.pickExportRange.call(m, evt({ key: 'all' }));
  m.doExport.call(m);
  const written = Object.keys(disk).filter((p) => /\.xlsx$/.test(p));
  if (!written.length) throw new Error('没有写出 xlsx');
  const book = XLSX.readXlsx(disk[written[0]]);
  if (book.rows[0].join() !== EB.COLUMNS.map((c) => c.label).join()) throw new Error('表头与 COLUMNS 不一致');
  if (book.rows.length !== S.getBills().length + 1) throw new Error('导出行数不对：' + book.rows.length);
  if (book.sheets.map((s) => s.name).join() !== '账单,说明') throw new Error('缺少说明页');
  console.log(' ok export', expect, 'rows ->', written[0].split('/').pop());
});

step('excel: 导入预览 → 自动建分类/标签/账户 → 追加写入并判重', () => {
  const rows = [
    EB.COLUMNS.map((c) => c.label),
    ['2026-11-11', '09:30', '支出', 28.5, '咖啡', '云闪付', '提神、工作日', '手冲'],
    ['2026-11-10', '20:10', '收入', 300, '副业', '微信', '', '朋友转账'],
    ['2026-13-99', '20:10', '支出', 10, '咖啡', '云闪付', '', '坏日期'],
  ];
  const bytes = XLSX.buildXlsx([{ name: '账单', rows: rows }]);
  disk['/tmp/import.xlsx'] = bytes.buffer;
  chosenFile = { path: '/tmp/import.xlsx', name: '账单.xlsx' };

  const m = mount('mine');
  m.importExcel.call(m);
  if (!m.data.importSheet) throw new Error('导入预览没弹出来');
  if (m.data.importValid !== 2) throw new Error('可导入条数不对：' + m.data.importValid);
  if (m.data.importDup !== 0) throw new Error('不该有重复：' + m.data.importDup);
  if (m.data.importInvalid !== 1) throw new Error('无效行没识别出来');
  if (!/分类 2/.test(m.data.importNewText)) throw new Error('新建分类提示不对：' + m.data.importNewText);
  if (!/标签 2/.test(m.data.importNewText)) throw new Error('新建标签提示不对：' + m.data.importNewText);
  if (!/账户 1/.test(m.data.importNewText)) throw new Error('新建账户提示不对：' + m.data.importNewText);

  const before = S.getBills().length;
  m.doImport.call(m);
  if (S.getBills().length !== before + 2) throw new Error('追加写入条数不对');

  const added = S.getBills().find((b) => b.note === '手冲');
  if (!added) throw new Error('导入的账单没写进去');
  const cat = S.getCategories().find((c) => c.name === '咖啡' && c.type === 'expense');
  if (!cat || added.category_id !== cat.id) throw new Error('新分类没建或没挂上');
  const tag = S.getTags().find((t) => t.name === '提神' && t.type === 'expense');
  if (!tag || added.tags.indexOf(tag.id) < 0) throw new Error('新标签没建或没挂上');
  const acc = S.getAccounts().find((a) => a.name === '云闪付');
  if (!acc || added.account_id !== acc.id) throw new Error('新账户没建或没挂上');
  if (S.getBills().find((b) => b.note === '朋友转账').type !== 'income') throw new Error('收入方向丢了');

  // 再导一次同一份：应全部判为重复，不重复写库
  const again = mount('mine');
  again.importExcel.call(again);
  if (again.data.importValid !== 0) throw new Error('重复导入仍可写入 ' + again.data.importValid + ' 笔');
  if (again.data.importDup !== 2) throw new Error('重复条数不对：' + again.data.importDup);
  console.log(' ok import 2 rows, dedupe on re-import, 3 records auto-created');
});

step('index tag sheet: 说明收进 ?、新增收进 ＋、无常驻小字', () => {
  const wxml = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
  const from = wxml.indexOf('sheet === \'tag\'');
  const to = wxml.indexOf('sheet === \'date\'');
  const block = wxml.slice(from, to);
  if (!/tag-add-fab/.test(block)) throw new Error('缺少右上角 ＋');
  if (!/bindlongpress="deleteTagByLong"/.test(block)) throw new Error('长按删除不见了');
  if (!/tag-add-line" wx:if="\{\{tagAdding\}\}"/.test(block)) throw new Error('新增输入行应默认隐藏');
  if (/sheet-note/.test(block)) throw new Error('标签弹层又塞回小字说明了');
  console.log(' ok tag sheet structure');
});

setTimeout(() => {
  // 备注失焦后 120ms 应自动恢复数字键盘
  const probe = global.__noteBlurProbe;
  if (probe && probe.data.noteEditing) failures.push('index note blur did not restore keypad');
  console.log('\n--- result ---');
  if (failures.length) {
    failures.forEach((f) => console.log('FAIL', f));
    process.exit(1);
  }
  console.log('SMOKE: PASS (' + PAGES.length + ' pages)');
}, 200);
