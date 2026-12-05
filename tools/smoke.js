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
let clipboard = '';
// 需要「点确认才继续」的流程（导入二次确认、三道确认清空）用 withConfirm 包一层，
// 默认仍是 confirm:false —— 大多数用例靠这一点验证「不确认就不动数据」。
let autoConfirm = false;
const shared = [];
const opened = [];
const navs = [];
const relaunches = [];
const modals = [];
const toasts = [];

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
  // 真机 getStorageSync 返回解除序列化的副本，不是内部引用；桩件也返回浅拷贝，
  // 否则「先改数组再写盘」的写法会在写失败时把桩件内存改脏，掩盖真实的写失败行为。
  getStorageSync: (k) => {
    if (!(k in mem)) return '';
    const v = mem[k];
    return Array.isArray(v) ? v.slice() : (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
  },
  setStorageSync: (k, v) => { mem[k] = v; },
  removeStorageSync: (k) => { delete mem[k]; },
  getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 700, pixelRatio: 2 }),
  showToast: (o) => { toasts.push(o); }, showLoading: () => {}, hideLoading: () => {},
  showModal: (o) => { modals.push(o); if (o.success) o.success({ confirm: autoConfirm }); },
  switchTab: () => {}, navigateTo: (o) => { navs.push(o && o.url); }, setNavigationBarTitle: () => {},
  reLaunch: (o) => { relaunches.push(o && o.url); },
  setClipboardData: (o) => { if (o.success) o.success(); },
  getClipboardData: (o) => { if (o.success) o.success({ data: clipboard }); },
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
    // 1.7：导出文件看板需要列目录与取大小；桩件按 disk 的 key 模拟真实文件系统。
    readdirSync: (dir) => {
      const prefix = String(dir).replace(/[\\/]+$/, '') + '/';
      return Object.keys(disk).filter((p) => p.indexOf(prefix) === 0).map((p) => p.slice(prefix.length));
    },
    statSync: (p) => {
      const b = disk[p];
      const size = b && b.byteLength !== undefined ? b.byteLength
        : (b && b.length !== undefined ? b.length : 0);
      return { size: size, isDirectory: () => false };
    },
  }),
  chooseMessageFile: (o) => { chosenFile ? o.success && o.success({ tempFiles: [chosenFile] }) : o.fail && o.fail({ errMsg: 'cancel' }); },
  showActionSheet: (o) => { if (o.success) o.success({ tapIndex: 0 }); },
  getStorageInfoSync: () => ({ keys: Object.keys(mem), currentSize: 0, limitSize: 10240 }),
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
const ZIP = require(path.join(root, 'utils/zip'));
const BT = require(path.join(root, 'utils/bill-time'));
const AN = require(path.join(root, 'utils/analytics'));
const BE = require(path.join(root, 'utils/bill-edit'));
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
  const page = Object.assign({}, cfg, {
    data: JSON.parse(JSON.stringify(cfg.data || {})),
    options: options || {}, // 真机 Page 实例带 this.options，guide 的 ?key= 深链依赖它
  });
  page.setData = function (patch) { Object.keys(patch).forEach((k) => setPath(page.data, k, patch[k])); };
  page.onLoad && page.onLoad.call(page, options || {});
  page.onShow && page.onShow.call(page);
  return page;
}
const evt = (ds) => ({ currentTarget: { dataset: ds || {} }, detail: { value: '' }, touches: [{ clientX: 0, clientY: 0 }] });
// 让接下来的 showModal 全部按「用户点了确认」走；用完必须复位，
// 否则后面验证「不确认就不写库」的用例会失效。
const withConfirm = (fn) => {
  autoConfirm = true;
  try { return fn(); } finally { autoConfirm = false; }
};
// 分类 / 标签按支出、收入分组后的扁平视图，仅供断言取值
const flatOptions = (groups) => (groups || []).reduce((out, g) => out.concat(g.options || []), []);
const groupOf = (groups, key) => (groups || []).find((g) => g.key === key);
const PAGES = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).pages
  .map((p) => p.split('/').pop());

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
step('index edit write failure keeps form and does not report success', () => {
  const p = mount('index');
  const cats = S.getCategories(), accs = S.getAccounts();
  const bill = S.addBill({
    type: 'expense', amount: 1234, category_id: cats[0].id, account_id: accs[0].id,
    date: '2026-11-14', time: '09:51', note: '首页编辑写失败', tags: [],
  });
  p.applyBill.call(p, bill, true);
  p.setData({ amountStr: '20.00', amountText: '20.00', amountFen: 2000, note: '改到一半' });
  p.save.call(p);
  if (!p.data.confirmSheet) throw new Error('edit confirm not shown');
  const orig = global.wx.setStorageSync;
  let failed = false;
  global.wx.setStorageSync = function (k, v) {
    if (k === S.K.bills && !failed) { failed = true; throw new Error('quota exceeded'); }
    return orig(k, v);
  };
  try { p.confirmSave.call(p); } finally { global.wx.setStorageSync = orig; }
  const still = S.getBills().find((b) => b.id === bill.id);
  if (still.amount !== 1234 || still.note !== '首页编辑写失败') throw new Error('write failure changed the bill');
  if (p.data.confirmSheet) throw new Error('confirm sheet should be closed after failure');
  if (!p.data.isEdit || p.data.editId !== bill.id) throw new Error('edit state lost after failure');
  if (p.data.amountStr !== '20.00' || p.data.note !== '改到一半') throw new Error('form cleared after failure');
  const t = toasts[toasts.length - 1];
  if (!t || /已更新/.test(String(t.title))) throw new Error('write failure reported as success');

  // 恢复写能力后重试，仍应正常保存
  p.save.call(p);
  p.confirmSave.call(p);
  const after = S.getBills().find((b) => b.id === bill.id);
  if (after.amount !== 2000 || after.note !== '改到一半') throw new Error('retry did not save');
  S.removeBill(bill.id);
  console.log(' ok edit write failure keeps draft, retry saves');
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
step('1.5: bill detail sheet keeps full note, transfer flag, edit path', () => {
  const FMT = require(path.join(root, 'utils/format'));
  const p = pages.bills;
  const cats = S.getCategories(), accs = S.getAccounts();
  // 备注故意长到会被列表省略号截断，详情里必须原样完整返回
  const longNote = '赖记包子 2026111323001436981427238170 支付宝交易单号 2026111322001436981427238170 长备注不截断';
  const bill = S.addBill({
    type: 'expense', amount: 488, category_id: cats[0].id, account_id: accs[0].id,
    date: FMT.today(), note: longNote, tags: [],
  });
  p.refresh();
  p.openDetail({ currentTarget: { dataset: { id: bill.id } } });
  if (!p.data.detailSheet) throw new Error('detail sheet not opened');
  const noteRow = p.data.detail.rows.filter(function (x) { return x.label === '备注'; })[0];
  if (!noteRow || noteRow.value !== longNote) throw new Error('detail note truncated');
  if (!noteRow.multiline) throw new Error('long note should render multiline');
  ['来源', '记录 ID', '账户', '日期'].forEach(function (label) {
    if (!p.data.detail.rows.some(function (x) { return x.label === label; })) throw new Error('detail missing row: ' + label);
  });
  if (p.data.detail.isTransfer) throw new Error('normal bill flagged as transfer');
  p.editFromDetail();
  if (p.data.detailSheet) throw new Error('detail sheet not closed after edit');
  // 就地编辑：不跳首页、不写 pendingEdit
  if (getApp().globalData.pendingEdit) throw new Error('edit must not route through index page');
  if (!p.data.editSheet) throw new Error('edit sheet not opened');
  if (p.data.edit.id !== bill.id) throw new Error('edit sheet bound to wrong bill');
  if (p.data.edit.note !== longNote) throw new Error('edit form should keep full note');
  p.closeEdit();

  // 转账：详情标出「不计收支」，且不允许从详情进单条编辑
  const pair = S.addTransferPair({
    amount: 10000, from_account_id: accs[0].id,
    to_account_id: (accs[1] || accs[0]).id, date: FMT.today(), note: '转到另一张卡',
  });
  const outBill = pair.data.filter(function (b) { return b.transfer_side === 'out'; })[0];
  p.openDetail({ currentTarget: { dataset: { id: outBill.id } } });
  if (!p.data.detail.isTransfer) throw new Error('transfer detail missing flag');
  if (!p.data.detail.rows.some(function (x) { return x.label === '转账'; })) throw new Error('transfer row missing');
  p.editFromDetail();
  if (p.data.editSheet) throw new Error('transfer must not open edit sheet');
  p.closeDetail();
  S.removeTransferPair(pair.pair_id);

  p.openDetail({ currentTarget: { dataset: { id: bill.id } } });
  p.closeDetail();
  if (p.data.detailSheet) throw new Error('closeDetail failed');
  S.removeBill(bill.id);
  p.refresh();
});

step('1.5: in-place bill edit sheet + index form reset', () => {
  const FMT = require(path.join(root, 'utils/format'));
  const p = pages.bills;
  const cats = S.getCategories(), accs = S.getAccounts();
  const bill = S.addBill({
    type: 'expense', amount: 2500, category_id: cats[0].id, account_id: accs[0].id,
    date: FMT.today(), note: '原始备注', tags: [],
  });
  p.refresh();
  p.editBill({ currentTarget: { dataset: { id: bill.id } } });
  if (!p.data.editSheet || p.data.edit.amountStr !== '25.00') throw new Error('edit sheet not prefilled');
  if ((p.data.edit.categories || []).length === 0 || (p.data.edit.accounts || []).length === 0) throw new Error('edit options empty');
  // 金额直接输入：清洗规则与首页键盘一致（9 位整数 + 2 位小数）
  const typeAmount = (v) => p.editOnAmount({ detail: { value: v } });
  typeAmount('25.5');
  if (p.data.edit.amountStr !== '25.5') throw new Error('amount input broken: ' + p.data.edit.amountStr);
  typeAmount('25.505');
  if (p.data.edit.amountStr !== '25.50') throw new Error('third decimal not blocked: ' + p.data.edit.amountStr);
  typeAmount('12.3.4');
  if (p.data.edit.amountStr !== '12.34') throw new Error('second dot not dropped: ' + p.data.edit.amountStr);
  typeAmount('12a3元');
  if (p.data.edit.amountStr !== '123') throw new Error('non-digit not stripped: ' + p.data.edit.amountStr);
  typeAmount('1234567890');
  if (p.data.edit.amountStr !== '123456789') throw new Error('9-digit cap broken: ' + p.data.edit.amountStr);
  p.editOnNote({ detail: { value: '改过的备注' } });
  p.editChooseAccount({ currentTarget: { dataset: { id: accs[(accs.length > 1 ? 1 : 0)].id } } });
  if (!p.data.edit.accounts.some(function (a) { return a.selected; })) throw new Error('account select broken');

  // 空金额不允许保存，且不进入确认层
  typeAmount('');
  if (p.data.edit.amountStr !== '') throw new Error('amount not cleared');
  p.saveEdit();
  if (p.data.editConfirm || !p.data.edit.error) throw new Error('empty amount should be blocked');

  typeAmount('30');
  p.saveEdit();
  if (!p.data.editConfirm) throw new Error('edit confirm not shown');
  if (S.getBills().find(function (b) { return b.id === bill.id; }).amount !== 2500) throw new Error('bill written before confirm');
  p.cancelEditConfirm();
  if (!p.data.editSheet || p.data.editConfirm) throw new Error('cancel should return to form');
  p.saveEdit();
  p.confirmEdit();
  const after = S.getBills().find(function (b) { return b.id === bill.id; });
  if (after.amount !== 3000) throw new Error('amount not updated');
  if (after.note !== '改过的备注') throw new Error('note not updated');
  if (after.id !== bill.id || after.created_at !== bill.created_at) throw new Error('id/created_at must be kept');
  if (p.data.editSheet || p.data.editConfirm || p.data.edit.id) throw new Error('edit sheet not closed after save');

  // 首页表单重置：只清当前这笔，不动已有账单
  const ip = pages.index;
  ip.setData({ amountStr: '99.9', amountText: '99.9', amountFen: 9990, note: '首页草稿', tagIds: [] });
  ip.refresh();
  const billsBefore = S.getBills().length;
  ip.openReset();
  if (!ip.data.resetSheet) throw new Error('reset sheet not opened');
  ip.confirmReset();
  if (!ip.data.resetSheet) throw new Error('reset must require confirmation');
  if (ip.data.amountStr !== '99.9') throw new Error('form cleared without confirm');
  ip.toggleResetConfirm();
  ip.confirmReset();
  if (ip.data.resetSheet || ip.data.resetChecked) throw new Error('reset sheet not closed');
  if (ip.data.amountStr !== '' || ip.data.note !== '' || ip.data.type !== 'expense') throw new Error('form not reset');
  if (ip.data.tagIds.length || ip.data.isEdit) throw new Error('reset left stale state');
  if (S.getBills().length !== billsBefore) throw new Error('reset must not touch bills');
  S.removeBill(bill.id);
  p.refresh();
});

step('1.5: guide page covers each feature, entries wired', () => {
  const g = pages.guide;
  const keys = g.data.sections.map(function (s) { return s.key; });
  ['recurring', 'board', 'transfer', 'undo', 'health', 'rules'].forEach(function (k) {
    if (keys.indexOf(k) < 0) throw new Error('guide missing section: ' + k);
  });
  g.data.sections.forEach(function (s) {
    if (!s.what || s.what.length < 20) throw new Error('section without explanation: ' + s.key);
    if (!s.how.length) throw new Error('section without usage steps: ' + s.key);
    if (!s.clean.length) throw new Error('section without cleanup: ' + s.key);
    s.how.forEach(function (row, i) { if (row.key !== 'h' + i) throw new Error('step key broken'); });
  });
  const first = g.data.sections[0];
  if (!first.isOpen) throw new Error('default section should be open');
  g.toggle({ currentTarget: { dataset: { key: 'transfer' } } });
  if (!g.data.sections.filter(function (s) { return s.key === 'transfer'; })[0].isOpen) throw new Error('toggle open failed');
  if (g.data.sections[0].isOpen) throw new Error('accordion should close others');
  g.expandAll();
  if (g.data.sections.some(function (s) { return !s.isOpen; })) throw new Error('expandAll failed');
  g.collapseAll();
  if (g.data.sections.some(function (s) { return s.isOpen; })) throw new Error('collapseAll failed');

  // 入口：我的页与周期页都能进来，并带上对应小节
  const mp = pages.mine;
  const before = navs.length;
  mp.goGuide({ currentTarget: { dataset: { key: 'board' } } });
  const rp = pages.recurring;
  rp.switchPane({ currentTarget: { dataset: { pane: 'board' } } });
  rp.goGuide();
  if (navs.length < before + 2) throw new Error('guide entries not wired');
  if (!navs.some(function (u) { return /pages\/guide\/guide/.test(String(u)); })) throw new Error('guide not opened');
  if (!navs.some(function (u) { return /key=board/.test(String(u)); })) throw new Error('guide section param missing');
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
  if (p.data.mode !== 'custom') throw new Error('clearFilters did not restore default custom range');
  console.log(' ok range', p.data.rangeLabel, 'wide', wideCount, 'tags', p.data.tagList.length);
});
step('bills unified sheet defaults + category/note/account', () => {
  const p = mount('bills');
  const thisMonth = p.data.month;
  const total = p.data.summary.count;
  // 默认滚动近 3 个月（custom），且默认区间不算生效筛选，角标为 0
  if (p.data.mode !== 'custom') throw new Error('default mode is not custom(last3m)');
  if (p.data.activeCount !== 0 || p.data.activeSummary) throw new Error('default should have no active filters');
  if (p.data.filterSheet) throw new Error('sheet should be closed by default');
  const F = require('../utils/format');
  if (p.data.customStart !== F.formatDate(F.addMonths(F.today(), -3))) throw new Error('default start is not 3 months ago');
  if (p.data.customEnd !== F.today()) throw new Error('default end is not today');

  p.openFilterSheet.call(p);
  if (!p.data.filterSheet) throw new Error('openFilterSheet did not open');
  // 按月步进只在 month 模式下生效：先切回 month 再验证 ‹ › 与快捷月
  p.switchTimeMode.call(p, evt({ mode: 'month' }));
  p.prevMonth.call(p);
  if (p.data.month === thisMonth) throw new Error('stepper did not change month');
  p.applyMonthQuick.call(p, evt({ key: 'this' }));
  if (p.data.month !== thisMonth) throw new Error('back-to-this-month failed');
  p.applyMonthQuick.call(p, evt({ key: 'last' }));
  p.applyMonthQuick.call(p, evt({ key: 'this' }));
  // 切回默认近 3 个月，后续分类/账户断言基于初始 total
  p.switchTimeMode.call(p, evt({ mode: 'custom' }));
  p.applyQuickRange.call(p, evt({ key: 'last3m' }));
  if (p.data.summary.count !== total) throw new Error('last3m quick did not restore default total');

  // 全部记录：独立时间模式，不设起止，笔数等于账本全部（转账配对不计），不算时间筛选角标
  p.applyQuickRange.call(p, evt({ key: 'all' }));
  if (p.data.mode !== 'all') throw new Error('all quick did not set mode');
  if (p.data.summary.count !== AN.summary(S.getBills()).count) throw new Error('all quick did not show every bill');
  if (p.data.navLabel !== '全部记录' || p.data.rangeLabel !== '全部记录') throw new Error('all quick label wrong');
  if (p.data.activeCount !== 0 || p.data.activeSummary) throw new Error('all quick should not count as a filter');
  if (!p.data.quickRanges.some((q) => q.key === 'all' && q.active)) throw new Error('all chip not highlighted');
  p.switchTimeMode.call(p, evt({ mode: 'all' }));
  if (p.data.mode !== 'all' || p.data.summary.count !== AN.summary(S.getBills()).count) throw new Error('all segment did not work');
  p.applyQuickRange.call(p, evt({ key: 'last3m' }));
  if (p.data.mode !== 'custom' || p.data.summary.count !== total) throw new Error('could not leave all view');

  // 分类多选：同一个支出分组里选两个，命中任一；两组分开后仍只算一项生效条件
  const expenseCats = groupOf(p.data.categoryGroups, 'expense').options;
  const c1 = expenseCats[0].id, c2 = expenseCats[1].id;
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
  p.toggleTagFilter.call(p, evt({ id: flatOptions(p.data.tagGroups)[0].id }));
  if (p.data.activeCount < 3) throw new Error('combined filters not counted');
  if (p.data.activeSummary.indexOf(acc.name) < 0) throw new Error('summary missing account');

  p.clearFilters.call(p);
  if (p.data.mode !== 'custom' || p.data.customStart !== F.formatDate(F.addMonths(F.today(), -3))) throw new Error('reset did not restore default last3m');
  if (p.data.activeCount !== 0 || p.data.activeSummary) throw new Error('reset left active filters');
  if (p.data.filterSheet) throw new Error('reset left sheet open');
  if (p.data.summary.count !== total) throw new Error('reset did not restore result');
  console.log(' ok unified sheet, total', total, 'account', acc.name);
});
step('tag breakdown follows active filters', () => {
  const p = mount('bills');
  const countBefore = p.data.tagList.reduce((n, t) => n + t.count, 0);
  p.toggleCategoryFilter.call(p, evt({ id: flatOptions(p.data.categoryGroups)[0].id }));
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
step('scope split everywhere: bills filters / tag panel / stats boards', () => {
  const b = mount('bills');
  const st = mount('stats');
  const cats = S.getCategories(), tags = S.getTags();
  const expenseCats = cats.filter((c) => S.scopeOf(c) === 'expense').map((c) => c.id);
  const incomeCats = cats.filter((c) => S.scopeOf(c) === 'income').map((c) => c.id);
  const expenseTags = tags.filter((t) => S.scopeOf(t) === 'expense').map((t) => t.id);
  const incomeTags = tags.filter((t) => S.scopeOf(t) === 'income').map((t) => t.id);
  if (!expenseCats.length || !incomeCats.length || !expenseTags.length || !incomeTags.length) throw new Error('demo missing one scope');

  // 账单筛选：分类与标签各拆成支出 / 收入两组，组内不能串套
  ['categoryGroups', 'tagGroups'].forEach((field) => {
    const groups = b.data[field];
    if (!groups || groups.length !== 2) throw new Error(field + ' not split into two groups');
    if (groups[0].key !== 'expense' || groups[1].key !== 'income') throw new Error(field + ' group order wrong');
  });
  const cg = groupOf(b.data.categoryGroups, 'expense'), cig = groupOf(b.data.categoryGroups, 'income');
  const tg = groupOf(b.data.tagGroups, 'expense'), tig = groupOf(b.data.tagGroups, 'income');
  if (cg.options.some((o) => incomeCats.indexOf(o.id) >= 0)) throw new Error('expense category group mixed income cats');
  if (cig.options.some((o) => expenseCats.indexOf(o.id) >= 0)) throw new Error('income category group mixed expense cats');
  if (tg.options.some((o) => incomeTags.indexOf(o.id) >= 0)) throw new Error('expense tag group mixed income tags');
  if (tig.options.some((o) => expenseTags.indexOf(o.id) >= 0)) throw new Error('income tag group mixed expense tags');

  // 两套各选一个：摘要分开写、角标各算一项
  b.toggleCategoryFilter.call(b, evt({ id: cg.options[0].id, group: 'expense' }));
  b.toggleCategoryFilter.call(b, evt({ id: cig.options[0].id, group: 'income' }));
  b.toggleTagFilter.call(b, evt({ id: tg.options[0].id, group: 'expense' }));
  b.toggleTagFilter.call(b, evt({ id: tig.options[0].id, group: 'income' }));
  if (b.data.categoryIds.length !== 2 || b.data.tagIds.length !== 2) throw new Error('cross-scope selection not kept');
  ['支出分类', '收入分类', '支出标签', '收入标签'].forEach((w) => {
    if (b.data.activeSummary.indexOf(w) < 0) throw new Error('summary not split by scope: ' + w);
  });
  if (b.data.activeCount !== 4) throw new Error('activeCount should count each scope group separately');

  // 分组「不限」只清本组，不影响另一套
  b.clearCategories.call(b, evt({ group: 'expense' }));
  if (b.data.categoryIds.length !== 1 || b.data.categoryIds[0] !== cig.options[0].id) throw new Error('per-group unlimited cleared the other scope');
  b.clearTags.call(b, evt({ group: 'income' }));
  if (b.data.tagIds.length !== 1 || b.data.tagIds[0] !== tg.options[0].id) throw new Error('per-group tag unlimited cleared the other scope');

  // 两套各再选回一个，切「仅收入」时只清掉支出那一套，收入那套的已选要保留
  b.toggleCategoryFilter.call(b, evt({ id: cg.options[0].id, group: 'expense' }));
  b.toggleTagFilter.call(b, evt({ id: tig.options[0].id, group: 'income' }));
  b.switchTypeFilter.call(b, evt({ type: 'income' }));
  if (b.data.categoryIds.length !== 1 || b.data.categoryIds[0] !== cig.options[0].id) throw new Error('income category should be kept after prune');
  if (b.data.tagIds.length !== 1 || b.data.tagIds[0] !== tig.options[0].id) throw new Error('income tag should be kept after prune');
  if (!groupOf(b.data.categoryGroups, 'expense').disabled || !groupOf(b.data.tagGroups, 'expense').disabled) throw new Error('expense groups not disabled');
  if (groupOf(b.data.categoryGroups, 'income').disabled) throw new Error('income group should stay enabled');
  const toastBefore = toasts.length;
  b.toggleCategoryFilter.call(b, evt({ id: cg.options[0].id, group: 'expense' }));
  b.toggleTagFilter.call(b, evt({ id: tg.options[0].id, group: 'expense' }));
  if (b.data.categoryIds.length !== 1 || b.data.tagIds.length !== 1) throw new Error('disabled group still selectable');
  if (toasts.length <= toastBefore) throw new Error('disabled group gave no feedback');
  b.clearFilters.call(b);

  // 标签收支面板也要分区，且不再靠「支 / 收」小标记混排
  const statGroups = b.data.tagStatGroups;
  if (!statGroups || statGroups.length !== 2) throw new Error('tag stat panel not split');
  if (statGroups[0].items.some((t) => incomeTags.indexOf(t.id) >= 0)) throw new Error('expense tag stat group mixed');
  if (statGroups[1].items.some((t) => expenseTags.indexOf(t.id) >= 0)) throw new Error('income tag stat group mixed');
  if (b.data.tagList.some((t) => t.scopeMark)) throw new Error('bills legacy scope mark still used');

  // 统计页：标签榜分区 + 收入分类独立成榜 + 支出环形图不串套
  if (!st.data.tagGroups || st.data.tagGroups.length !== 2) throw new Error('stats tag board not split');
  if (st.data.tagGroups[0].items.some((t) => incomeTags.indexOf(t.id) >= 0)) throw new Error('stats expense tag group mixed');
  if (st.data.tagGroups[1].items.some((t) => expenseTags.indexOf(t.id) >= 0)) throw new Error('stats income tag group mixed');
  st.data.tagGroups.forEach((g) => { if (g.items.length > 12) throw new Error('stats tag group not capped'); });
  if (st.data.tagList.some((t) => t.scopeMark)) throw new Error('stats legacy scope mark still used');
  if (!Array.isArray(st.data.incomeCatList)) throw new Error('stats income category board missing');
  if (st.data.incomeCatList.some((c) => expenseCats.indexOf(c.id) >= 0)) throw new Error('stats income board mixed expense cats');
  if (st.data.catList.some((c) => incomeCats.indexOf(c.id) >= 0)) throw new Error('stats expense donut mixed income cats');
  console.log(' ok split, cats', cg.options.length, '/', cig.options.length, 'tags', tg.options.length, '/', tig.options.length);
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
  // 数据管理已独立成二级页：管理页只负责跳转，不再自己跑导出 / 导入
  if (typeof p.openDataSheet === 'function') throw new Error('mine 仍保留数据管理弹层');
  if (typeof p.exportJson === 'function' || typeof p.importJson === 'function') {
    throw new Error('mine 仍保留 JSON 导出 / 恢复（应迁到 data-management）');
  }
  const before = navs.length;
  p.goDataManagement.call(p);
  if (navs.length !== before + 1 || navs[navs.length - 1] !== '/pages/data-management/data-management') {
    throw new Error('数据管理入口没跳到新页面：' + navs[navs.length - 1]);
  }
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

step('ocr-parse: 优惠券订单按实付金额记账（4.88 而不是 5.00）', () => {
  const OCR = require(path.join(root, 'utils/ocr-parse'));
  const cases = [
    ['SAMPLE_DISCOUNT', 488, 500, 12, '赖记包子'],
    ['SAMPLE_WECHAT_COUPON', 488, 500, 12, '巷口咖啡（南山店）'],
    ['SAMPLE_BANK_SMS', 488, 500, 12, ''],
    ['SAMPLE_DERIVE', 488, 500, 12, ''],
  ];
  cases.forEach((row) => {
    const p = OCR.parse(OCR[row[0]], { accounts: [], categories: [] });
    if (!p.ok || p.amountFen !== row[1]) throw new Error(row[0] + ' paid amount wrong: ' + p.amountFen);
    if (p.amountDetail.orderFen !== row[2] || p.amountDetail.discountFen !== row[3]) {
      throw new Error(row[0] + ' detail wrong: ' + JSON.stringify(p.amountDetail));
    }
    if (!/实付|推算/.test(p.amountHint)) throw new Error(row[0] + ' missing paid hint');
    if (row[4] && p.merchant !== row[4]) throw new Error(row[0] + ' merchant wrong: ' + p.merchant);
  });
  if (!OCR.parse(OCR.SAMPLE_DERIVE, {}).amountDetail.derived) throw new Error('derive flag missing');
  // 普通截图不受影响
  if (OCR.parse(OCR.SAMPLE, {}).amountFen !== 3850) throw new Error('plain wechat sample regressed');
  if (OCR.parse(OCR.SAMPLE_ORDER, {}).amountFen !== 13200) throw new Error('order sample regressed');
  // 没有优惠信息时，订单金额本身就是付款金额
  const noCoupon = OCR.parse('账单详情\n订单金额 5.00\n支付时间 2026-11-13 08:56', {});
  if (noCoupon.amountFen !== 500 || noCoupon.amountHint) throw new Error('no-coupon order amount wrong');
  // 标签与金额被 OCR 拆成两行，仍要认出实付和优惠
  const split = OCR.parse('账单详情\n赖记包子\n-4.88\n订单金额\n5.00\n到店支付立减券\n-0.12', {});
  if (split.amountFen !== 488 || split.amountDetail.discountFen !== 12) {
    throw new Error('split lines wrong: ' + JSON.stringify(split.amountDetail));
  }
  // 实付 / 订单 / 优惠 / 余额挤在一行
  const mixed = OCR.parse('微信支付 支出4.88元 订单金额5.00元 优惠0.12元 余额999.00元', {});
  if (mixed.amountFen !== 488 || mixed.amountDetail.discountFen !== 12) throw new Error('mixed line wrong');
  // 余额、积分、尾号、单号都不能当金额
  const balance = OCR.parse('【银行】您尾号1234卡余额1234.56元，立即领取2积分\n订单号 2026111323001436981427', {});
  if (balance.amountFen) throw new Error('balance mistaken for amount: ' + balance.amountFen);
  if (OCR.parse('支付成功\n¥1,286.40\n交易单号 4200002398202611088812', {}).amountFen !== 128640) {
    throw new Error('thousands separator wrong');
  }

  // 核对页：展示实付提示，且金额可就地修改后再填表
  const p = pages.ocr;
  p.setData({ text: OCR.SAMPLE_DISCOUNT, stage: 'pick' });
  p.parseText.call(p);
  if (p.data.stage !== 'result' || p.data.result.amountFen !== 488) throw new Error('result page amount wrong');
  if (!/实付/.test(p.data.result.amountHint)) throw new Error('result page hint missing');
  p.fillForm.call(p);
  if (!app.globalData.pendingDraft || app.globalData.pendingDraft.amount !== 488) throw new Error('draft not paid amount');
  p.onAmount.call(p, { detail: { value: '6.66' } });
  if (p.data.result.amountFen !== 666) throw new Error('amount edit not applied');
  p.onAmountBlur.call(p);
  if (p.data.result.amountText !== '6.66') throw new Error('blur normalize wrong: ' + p.data.result.amountText);
  p.fillForm.call(p);
  if (app.globalData.pendingDraft.amount !== 666) throw new Error('edited amount not written to draft');
  p.onAmount.call(p, { detail: { value: '' } });
  p.fillForm.call(p);
  if (app.globalData.pendingDraft.amount !== 666) throw new Error('empty amount should not be written');
  console.log(' ok discount orders -> 4.88 paid, not 5.00');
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
  // 账单筛选里两套各自按最近使用排序，分组内顺序与 orderTags 一致
  ['expense', 'income'].forEach((scope) => {
    const expected = R.orderTags(S.getTags(scope), bills).map((t) => t.id).join();
    const group = groupOf(b.data.tagGroups, scope);
    if (!group) throw new Error('bills tag group missing: ' + scope);
    if (group.options.map((t) => t.id).join() !== expected) throw new Error('bills ' + scope + ' tags not recent-first');
  });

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

  // 账单筛选切「仅收入」时，两套分类/标签都只留收入那一套，支出组禁用
  const bl = mount('bills');
  bl.toggleTagFilter.call(bl, evt({ id: a.data.id, group: 'expense' }));
  if (bl.data.tagIds.indexOf(a.data.id) < 0) throw new Error('bills filter did not select expense tag');
  const anExpenseCat = S.getCategories().find((c) => S.scopeOf(c) === 'expense');
  bl.toggleCategoryFilter.call(bl, evt({ id: anExpenseCat.id, group: 'expense' }));
  bl.switchTypeFilter.call(bl, evt({ type: 'income' }));
  if (bl.data.tagIds.length) throw new Error('bills filter kept expense tag after switching to income');
  if (bl.data.categoryIds.length) throw new Error('bills filter kept expense category after switching to income');
  const incomeTagGroup = groupOf(bl.data.tagGroups, 'income');
  const expenseTagGroup = groupOf(bl.data.tagGroups, 'expense');
  const expenseCatGroup = groupOf(bl.data.categoryGroups, 'expense');
  if (incomeTagGroup.label !== '收入标签') throw new Error('bills income tag group label missing');
  if (incomeTagGroup.options.some((t) => S.getTags('expense').some((e) => e.id === t.id))) throw new Error('bills income tag group still lists expense tags');
  if (incomeTagGroup.disabled || !expenseTagGroup.disabled || !expenseCatGroup.disabled) throw new Error('bills scope groups not disabled correctly');
  if (expenseTagGroup.countText !== '当前收支下不可用') throw new Error('disabled group missing state text');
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
  // 每个 input / textarea 必须关闭 adjust-position；含输入框的弹层必须是位置全静态的 .sheet-form
  const wxmls = fs.readdirSync(path.join(root, 'pages')).filter((d) =>
    fs.existsSync(path.join(root, 'pages', d, d + '.wxml')));
  let inputCount = 0;
  wxmls.forEach((d) => {
    const wxml = fs.readFileSync(path.join(root, 'pages', d, d + '.wxml'), 'utf8');
    // 聚焦后再改弹层几何，原生文字层就会留在旧位置：这三组键盘态必须绝迹
    ['kbCompact', 'kbTyping', 'sheetMaxHeight', "' kb-on'"].forEach((token) => {
      if (wxml.indexOf(token) >= 0) throw new Error(d + ' still uses keyboard-driven sheet state: ' + token);
    });
    const tags = wxml.match(/<(?:input|textarea)\b[^>]*?\/>/g) || [];
    inputCount += tags.length;
    tags.forEach((tag) => {
      if (!/adjust-position="\{\{false\}\}"/.test(tag)) throw new Error(d + ' input missing adjust-position=false');
      if (!/bindkeyboardheightchange="onKeyboardHeightChange"/.test(tag)) throw new Error(d + ' input missing keyboard height handler');
    });
    if (!tags.length) return;
    // 逐段判断：含输入框的弹层必须是 sheet-form（全屏、位置全静态、不绑 style）
    const sheetRe = /<view class="(sheet(?: [^"]*)?)"([^>]*)>/g;
    const starts = [];
    let m;
    while ((m = sheetRe.exec(wxml))) starts.push({ cls: m[1], attrs: m[2], index: m.index, end: sheetRe.lastIndex });
    starts.forEach((s, k) => {
      const until = k + 1 < starts.length ? starts[k + 1].index : wxml.length;
      const segment = wxml.slice(s.end, until);
      if (!/<(?:input|textarea)\b/.test(segment)) return;
      if (s.cls.split(/\s+/).indexOf('sheet-form') < 0) throw new Error(d + ' sheet with inputs must be .sheet-form');
      if (/style=/.test(s.attrs)) throw new Error(d + ' form sheet must not bind style (it would reflow after focus)');
      // 1.2.4：主操作默认放标题栏。底栏贴着屏幕底部，键盘一弹就被盖住，保存点不到。
      // 例外：显式标了 .sheet-commit-foot 的弹层把主按钮放底栏（拇指够得着），
      // 但必须同时保留标题栏出口（下面那条 sheet-action / sheet-close 断言仍然生效）。
      const footAt = segment.indexOf('class="sheet-foot');
      if (footAt >= 0 && segment.slice(footAt).indexOf('btn-primary') >= 0 &&
        s.cls.split(/\s+/).indexOf('sheet-commit-foot') < 0) {
        throw new Error(d + ' primary action must sit in the sheet header, not the footer');
      }
      if (segment.indexOf('sheet-action') < 0 && segment.indexOf('sheet-close') < 0) {
        throw new Error(d + ' form sheet header has neither primary action nor close');
      }
    });
    // 输入框直接铺在整页可滚容器上的页面（预算 / 识别 / 规则 / 周期 / 转账），
    // 容器必须留出键盘高度的底部空白，否则键盘盖住的内容滚不出来
    const segs = starts.map((x, k) => ({ from: x.index, to: k + 1 < starts.length ? starts[k + 1].index : wxml.length }));
    const tagRe2 = /<(?:input|textarea)\b[^>]*?\/>/g;
    let outsideInput = false;
    let tm;
    while ((tm = tagRe2.exec(wxml))) {
      if (!segs.some((x) => tm.index > x.from && tm.index < x.to)) { outsideInput = true; break; }
    }
    const pageScroller = /^\s*<scroll-view class="page\b/.test(wxml);
    if (pageScroller && outsideInput && !/keyboardHeight/.test(wxml)) {
      throw new Error(d + ' page scroller missing keyboard padding');
    }
  });
  if (!inputCount) throw new Error('no inputs found');
  // 表单弹层必须全屏且四边定位固定（top/bottom 都写死，键盘弹起时面板里没有节点移动）
  const formCss = css.match(/\.sheet-form\s*\{[^}]*\}/);
  if (!formCss) throw new Error('.sheet-form rule missing');
  if (!/top:\s*0/.test(formCss[0]) || !/bottom:\s*0/.test(formCss[0])) throw new Error('.sheet-form must pin top and bottom');
  if (!/max-height:\s*none/.test(formCss[0])) throw new Error('.sheet-form must drop the vh max-height');
  const KB = require(path.join(root, 'utils/keyboard'));
  const fake = { data: KB.initial(), setData(patch) { Object.assign(this.data, patch); } };
  KB.setHeight(fake, 320);
  if (fake.data.keyboardHeight !== 320) throw new Error('keyboard height not applied');
  KB.setHeight(fake, 0);
  if (fake.data.keyboardHeight !== 0) throw new Error('keyboard reset wrong');
  const wrapped = KB.withKeyboard({ data: { a: 1 }, closeSheet() { this.data.closed = true; } });
  if (wrapped.data.keyboardHeight !== 0 || typeof wrapped.onKeyboardHeight !== 'function') throw new Error('withKeyboard injection failed');
  if (!/KB\.broadcast\(\)/.test(fs.readFileSync(path.join(root, 'app.js'), 'utf8'))) throw new Error('app.js must register keyboard broadcast');
  global.getCurrentPages = () => [pages.categories];
  KB.broadcast();
  if (typeof kbHandler !== 'function') throw new Error('broadcast did not register a listener');
  kbHandler({ height: 300 });
  if (pages.categories.data.keyboardHeight !== 300) throw new Error('broadcast did not reach the page');
  pages.categories.closeSheet.call(pages.categories);
  if (pages.categories.data.keyboardHeight !== 0) throw new Error('closing a sheet did not reset keyboard height');
  // 上一次的键盘高度不能带进下一次打开的弹层
  pages.categories.setData({ keyboardHeight: 260 });
  pages.categories.openAdd();
  if (pages.categories.data.keyboardHeight) throw new Error('open* must clear residual keyboard height');
  pages.categories.closeSheet.call(pages.categories);
  console.log(' ok static guard:', inputCount, 'inputs, static form sheets verified');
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

step('mine 密码功能已移除：无密码入口、示例与清空都在数据管理页且需确认', () => {
  const p = pages.mine;
  const wxml = fs.readFileSync(path.join(root, 'pages', 'mine', 'mine.wxml'), 'utf8');
  if (/pwd-native|pwdSheet|密码/.test(wxml)) throw new Error('mine.wxml 仍有密码入口');
  ['openPwdSet', 'savePwd', 'submitPwd', 'onPwdInput', 'onPwdNew', 'onPwdConfirm'].forEach(function (fn) {
    if (typeof p[fn] === 'function') throw new Error('mine 仍保留密码处理器：' + fn);
  });
  if (typeof S.hasClearPassword === 'function') throw new Error('store 仍导出密码函数');
  // 载入示例：showModal 桩默认 confirm:false，取消时不应改动数据
  const dm = mount('data-management');
  const before = S.getBills().length;
  dm.onLoadDemo.call(dm);
  if (S.getBills().length !== before) throw new Error('loadDemo 未经确认就写入');
  // 清空全部数据：改成三道确认，只点一次不应动手
  dm.onWipeAll.call(dm);
  if (S.getBills().length !== before) throw new Error('清空第一道确认就动了数据');
  // 三道都点确认后才真正清空
  withConfirm(() => dm.onWipeAll.call(dm));
  if (S.getBills().length !== 0) throw new Error('三道确认后 clear-all 未重置账单');
  // 载入示例 / JSON 恢复后账本仍可用
  S.applySeed(DEMO.buildDemo());
  const res = S.importAll(S.exportAll());
  if (!res.ok || !S.getBills().length) throw new Error('移除密码后 seed/import 失效');
  console.log(' ok 无密码入口，示例二次确认，清空三道确认，seed/import 正常', S.getBills().length);
});

step('操作日志：保留 14 天、不封顶、时间格式化、双账本隔离', () => {
  const LOG = require(path.join(root, 'utils/op-log'));
  const KEY = '__smoke__opLog';
  const DAY = 24 * 60 * 60 * 1000;
  LOG.clear(KEY);
  for (let i = 0; i < 80; i++) LOG.add(KEY, '操作' + i, '详情' + i);
  const list = LOG.list(KEY);
  if (list.length !== 80) throw new Error('操作日志不应再按条数截断，实际 ' + list.length);
  if (list[0].action !== '操作79') throw new Error('最新一条应排在最前');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(list[0].timeText)) throw new Error('日志时间格式不对');
  if (LOG.KEY_LEDGER === LOG.KEY_WORKLOG) throw new Error('两本账本日志 key 必须隔离');

  // 过期日志要连本地存储一起清掉，而不只是列表里过滤
  wx.setStorageSync(KEY, JSON.stringify([
    { at: Date.now() - (LOG.RETAIN_DAYS + 1) * DAY, action: '过期', detail: '' },
    { at: Date.now() - (LOG.RETAIN_DAYS - 1) * DAY, action: '保留', detail: '' },
  ]));
  const kept = LOG.list(KEY);
  if (kept.length !== 1 || kept[0].action !== '保留') throw new Error('14 天保留期过滤不对：' + kept.length);
  if (JSON.parse(wx.getStorageSync(KEY)).length !== 1) throw new Error('过期日志没有从本地存储删除');

  LOG.clear(KEY);
  console.log(' ok 日志保留 14 天、不封顶、过期自动删除、双账本隔离');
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

step('excel: 日期/时间列按文本格式导出，编辑后不会被重新解析', () => {
  const rows = [
    EB.COLUMNS.map((c) => c.label),
    ['2026-11-14', '11:47', '支出', 28.5, '餐饮', '微信', '必要', '午餐', 'bill_demo_1'],
    ['2026-11-13', '', '支出', 4.88, '餐饮', '微信', '', '晚饭', 'bill_demo_2'],
  ];
  const bytes = XLSX.buildXlsx([{
    name: '账单', rows: rows, boldRows: [0], numCols: [3],
    textCols: [0, 1, 4, 5, 6, 7, 8],
  }]);
  const files = ZIP.readZip(bytes);
  const styles = ZIP.readText(files, 'xl/styles.xml');
  if (!/cellXfs count="4"/.test(styles)) throw new Error('样式表缺第 4 个 xf');
  if (!/numFmtId="49"/.test(styles)) throw new Error('没有 @ 文本格式');
  if (!/quotePrefix="1"/.test(styles)) throw new Error('没有 quotePrefix，编辑后仍会被 Excel 重新解析');

  const xml = ZIP.readText(files, 'xl/worksheets/sheet1.xml');
  if (!/<c r="A2" s="3" t="inlineStr"><is><t[^>]*>2026-11-14<\/t>/.test(xml)) throw new Error('日期不是文本样式');
  if (!/<c r="B2" s="3" t="inlineStr"><is><t[^>]*>11:47<\/t>/.test(xml)) throw new Error('时间不是文本样式');
  if (!/<c r="D2" s="2"><v>28\.5<\/v><\/c>/.test(xml)) throw new Error('金额被误设成文本，会失去求和能力');
  if (!/<c r="A1" s="1"/.test(xml)) throw new Error('表头粗体丢了');
  if (!/<c r="B3" s="3"\/>/.test(xml)) throw new Error('空时间格没继承文本样式，补填仍会被解析');
  // 值本身不能塞可见的前缀引号 / 空格，否则判重键与回导契约都被破坏
  if (/&apos;2026|&#39;2026|>[\s']+2026-11-14/.test(xml)) throw new Error('日期被塞了可见前缀');

  const back = XLSX.readXlsx(bytes);
  if (back.rows[1][0] !== '2026-11-14' || back.rows[1][1] !== '11:47' || back.rows[1][3] !== 28.5) {
    throw new Error('文本样式破坏了往返读值');
  }
  if (back.rows[2][1] !== '') throw new Error('空时间格读回不是空字符串');
  console.log(' ok date/time cells forced to text,', bytes.length, 'bytes');
});

step('excel: 三页日期列都是文本 + 已被改成序列号的历史文件仍可回导', () => {
  const ctx = {
    categories: [{ id: 'c1', name: '餐饮', type: 'expense' }],
    accounts: [{ id: 'a1', name: '微信' }],
    tags: [], bills: [],
  };
  const bills = [
    { id: 'b1', date: '2026-11-14', time: '11:47', type: 'expense', amount: 2880, category_id: 'c1', account_id: 'a1', tags: [], note: '午餐' },
    { id: 'b2', date: '2026-11-13', time: '', type: 'expense', amount: 488, category_id: 'gone', category_name: '餐饮', account_id: 'a1', tags: [], note: '晚饭' },
  ];
  const bytes = EB.buildWorkbook(bills, ctx, { filterText: '仅支出' });
  const files = ZIP.readZip(bytes);
  const main = ZIP.readText(files, 'xl/worksheets/sheet1.xml');
  if (!/<c r="A2" s="3" t="inlineStr">/.test(main)) throw new Error('账单页日期没设文本');
  if (!/<c r="B2" s="3" t="inlineStr">/.test(main)) throw new Error('账单页时间没设文本');
  if (!/<c r="D2" s="2"><v>28\.8<\/v><\/c>/.test(main)) throw new Error('账单页金额不是数值');
  const intro = ZIP.readText(files, 'xl/worksheets/sheet2.xml');
  if (!/<c r="C2" s="3" t="inlineStr">/.test(intro)) throw new Error('说明页示例日期没设文本');
  if (!/日期与时间格式/.test(intro) || !/文本格式/.test(intro)) throw new Error('说明页没写格式口径');
  const refs = ZIP.readText(files, 'xl/worksheets/sheet3.xml');
  if (!/<c r="A2" s="3" t="inlineStr">/.test(refs)) throw new Error('引用异常页日期没设文本');

  // 旧文件：用户已经把日期编辑成真日期、时间编辑成时间小数，回导仍要认得
  const edited = [
    EB.COLUMNS.map((c) => c.label),
    [46340, 0.4909722222222222, '支出', 28.8, '餐饮', '微信', '', '午餐', ''],
  ];
  const plan = EB.planImport(edited, ctx, {});
  if (!plan.ok || plan.total !== 1) throw new Error('序列号文件没导入成功：' + (plan.message || JSON.stringify(plan.invalid)));
  if (plan.records[0].date !== '2026-11-14' || plan.records[0].time !== '11:47') {
    throw new Error('序列号没还原：' + JSON.stringify(plan.records[0]));
  }
  console.log(' ok 3 sheets text-formatted, edited serial date/time still importable');
});

step('excel: 导出按时间段筛选并写出 .xlsx', () => {
  S.applySeed(DEMO.buildDemo());
  const m = mount('data-management');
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
  // 前两页固定是「账单」「说明」；只有存在失效引用时才追加「引用异常」页。
  if (book.sheets.slice(0, 2).map((s) => s.name).join() !== '账单,说明') throw new Error('缺少说明页');
  if (book.sheets.length > 2 && book.sheets[2].name !== '引用异常') throw new Error('第三页应为引用异常');
  console.log(' ok export', expect, 'rows ->', written[0].split('/').pop());
});

step('excel: 0 笔不静默 + 分享留在 tap 手势内 + 失败有反馈', () => {
  const seed = DEMO.buildDemo();
  // 全部账单挪到很久以前：默认「近 3 个月」会被筛成 0 笔
  const oldBills = seed.bills.map((b) => Object.assign({}, b, { date: '2020-01-01' }));
  S.applySeed(Object.assign({}, seed, { bills: oldBills }));

  const m = mount('data-management');
  let before = modals.length;
  m.openExportExcel.call(m);
  if (m.data.exportRange !== 'all') throw new Error('0 笔时没有自动回退到「全部」');
  if (m.data.exportCount !== oldBills.length) throw new Error('回退后笔数不对');

  // 用户手动选回近 3 个月 -> 0 笔，但按钮不再被禁用，点下去必须有明确反馈
  m.pickExportRange.call(m, evt({ key: '3m' }));
  if (m.data.exportCount !== 0 || !m.data.exportEmptyHint) throw new Error('0 笔没给出提示');
  if (!m.data.exportCanPickAll) throw new Error('没有「选全部」快捷入口');
  m.doExport.call(m);
  if (modals.length !== before + 1) throw new Error('0 笔时仍然静默返回');
  if (!/账单/.test(String(modals[modals.length - 1].title))
      || !/放宽/.test(String(modals[modals.length - 1].content))) throw new Error('0 笔提示文案不对');
  if (m.data.doneSheet) throw new Error('0 笔却生成了文件');

  m.pickExportAll.call(m);
  if (m.data.exportRange !== 'all' || m.data.exportCount !== oldBills.length) throw new Error('「选全部」没生效');
  before = modals.length;
  const sharedBefore = shared.length;
  m.doExport.call(m);
  if (!m.data.doneSheet || !m.data.donePath || m.data.exportSheet) throw new Error('成功后没进结果弹层');
  // 关键回归点：生成文件这一步绝不能再弹 wx.showModal 来承接分享（异步回调会丢手势）
  if (modals.length !== before) throw new Error('doExport 仍在用 showModal 承接导出后动作');
  if (shared.length !== sharedBefore) throw new Error('分享 API 仍在 doExport 内被间接调用');

  m.shareDoneFile.call(m);
  if (shared.length !== sharedBefore + 1) throw new Error('点「发送到聊天」没有触发分享');
  if (m.data.doneSheet) throw new Error('分享成功后结果弹层没关');

  const openedBefore = opened.length;
  m.doExport.call(m);
  m.openDoneFile.call(m);
  if (opened.length !== openedBefore + 1) throw new Error('点「本机打开」没有触发 openDocument');

  // 空账本：也要给明路，不能只剩一个点了没反应的按钮
  S.applySeed(Object.assign({}, seed, { bills: [] }));
  const empty = mount('data-management');
  before = modals.length;
  empty.openExportExcel.call(empty);
  if (!/还没有账单/.test(empty.data.exportEmptyHint)) throw new Error('空账本提示不对');
  empty.doExport.call(empty);
  if (modals.length !== before + 1) throw new Error('空账本点生成文件没有反馈');

  // 写文件失败（例如宿主没有 USER_DATA_PATH）：要弹错误并复位 exporting，不能卡在「正在生成…」
  S.applySeed(seed);
  const savedBase = global.wx.env.USER_DATA_PATH;
  global.wx.env.USER_DATA_PATH = '';
  const failPage = mount('data-management');
  before = modals.length;
  failPage.openExportExcel.call(failPage);
  failPage.doExport.call(failPage);
  global.wx.env.USER_DATA_PATH = savedBase;
  if (modals.length !== before + 1 || !/导出失败/.test(String(modals[modals.length - 1].title))) {
    throw new Error('写文件失败没有明确反馈');
  }
  if (failPage.data.exporting || failPage.data.doneSheet) throw new Error('失败后状态没复位');

  // 静态护栏：防止以后又退回「按钮禁用 + 静默 return + modal 回调里分享」
  const js = fs.readFileSync(path.join(root, 'pages/data-management/data-management.js'), 'utf8');
  const wxml = fs.readFileSync(path.join(root, 'pages/data-management/data-management.wxml'), 'utf8');
  if (/disabled="\{\{exporting \|\| !exportCount\}\}"/.test(wxml)) throw new Error('生成文件按钮又被 0 笔禁用了');
  if (/if \(this\.data\.exporting \|\| !this\.data\.exportCount\)/.test(js)) throw new Error('doExport 又出现静默 return');
  const doBlock = js.slice(js.indexOf('doExport() {'), js.indexOf('closeDone() {'));
  if (/shareFileMessage|cancelText/.test(doBlock)) throw new Error('分享又在 doExport / modal 回调里了');

  S.applySeed(DEMO.buildDemo());
  console.log(' ok empty range hinted, share on tap, failures reported');
});

step('excel: 导出筛选纯函数（分类/标签/备注/收支/账户/金额/转账/日期）', () => {
  const bills = [
    { id: 'b1', date: '2026-11-10', type: 'expense', amount: 2850, category_id: 'c1', account_id: 'a1', tags: ['t1'], note: '午餐 KFC 拼多多' },
    { id: 'b2', date: '2026-11-09', type: 'income', amount: 30000, category_id: 'c2', account_id: 'a2', tags: ['t2'], note: '副业结算' },
    { id: 'b3', date: '2026-10-01', type: 'expense', amount: 12000, category_id: 'c1', account_id: 'a1', tags: ['t1', 't2'], note: '超市 SHOPPING' },
    { id: 'b4', date: '2026-11-08', type: 'expense', amount: 500, category_id: 'c3', account_id: 'a2', tags: [], note: '', pair_id: 'p1' },
  ];
  const ctx = {
    categories: [{ id: 'c1', name: '餐饮' }, { id: 'c2', name: '工资' }, { id: 'c3', name: '交通' }],
    accounts: [{ id: 'a1', name: '微信' }, { id: 'a2', name: '银行卡' }],
    tags: [{ id: 't1', name: '必要' }, { id: 't2', name: '副业' }],
  };
  const ids = (f) => EB.filterExportBills(bills, f).map((b) => b.id).join(',');
  if (EB.filterExportBills(bills, {}).length !== 4) throw new Error('无条件应返回全部');
  if (ids({ type: 'expense' }) !== 'b1,b3,b4') throw new Error('收支筛选不对');
  if (ids({ categoryIds: ['c1'] }) !== 'b1,b3') throw new Error('分类筛选不对');
  if (ids({ tagIds: ['t1', 't2'] }) !== 'b1,b2,b3') throw new Error('标签应命中任一');
  if (ids({ noteKeyword: 'kfc' }) !== 'b1') throw new Error('备注包含不区分大小写');
  if (ids({ noteKeyword: 'shopping' }) !== 'b3') throw new Error('备注包含不对');
  if (ids({ accountIds: ['a1'] }) !== 'b1,b3') throw new Error('账户筛选不对');
  if (ids({ minAmount: '20', maxAmount: '30' }) !== 'b1') throw new Error('金额区间按元换算不对');
  if (ids({ minAmount: '100', maxAmount: '20' }) !== 'b1') throw new Error('金额上下限填反没自动对调');
  if (ids({ excludeTransfer: true }) !== 'b1,b2,b3') throw new Error('排除转账不对');
  if (ids({ start: '2026-11-01' }) !== 'b1,b2,b4') throw new Error('时间段起点不对');
  if (ids({ dateFrom: '2026-11-01', dateTo: '2026-11-09' }) !== 'b2,b4') throw new Error('精确起止不对');
  if (ids({ type: 'expense', categoryIds: ['c1'], noteKeyword: 'KFC' }) !== 'b1') throw new Error('条件应取交集');

  const desc = EB.describeExportFilters({ type: 'expense', categoryIds: ['c1'], noteKeyword: 'KFC' }, ctx);
  if (desc.count !== 3 || !/仅支出/.test(desc.summary) || !/分类 餐饮/.test(desc.summary) || !/备注含「KFC」/.test(desc.summary)) {
    throw new Error('筛选摘要不对：' + desc.summary);
  }
  const bytes = EB.buildWorkbook(bills, ctx, { filterText: desc.summary });
  const intro = XLSX.readXlsx(bytes, { index: 1 }).rows;
  if (!intro.some((r) => r[0] === '本次导出条件' && /仅支出/.test(String(r[1])))) {
    throw new Error('说明页没写导出条件');
  }
  console.log(' ok filterExportBills 14 assertions, conditions written to intro sheet');
});

step('excel: 组合筛选计数与 xlsx 内容一致 + 切账号清空条件', () => {
  const seed = DEMO.buildDemo();
  const bills = seed.bills.map(function (b, i) {
    return Object.assign({}, b, { date: '2026-11-10', note: i % 2 ? '午餐AA' : '咖啡BB' });
  });
  S.applySeed(Object.assign({}, seed, { bills: bills }));
  const m = mount('data-management');
  m.openExportExcel.call(m);
  m.toggleExportFilterPanel.call(m);
  if (!m.data.exportFilterOpen) throw new Error('筛选面板没展开');
  if (!m.data.exportCategoryGroups.length || !m.data.exportTagGroups.length || !m.data.exportAccountOptions.length) {
    throw new Error('分类/标签/账户选项没生成');
  }
  const total = m.data.exportCount;
  if (total !== bills.length) throw new Error('无筛选时笔数不对：' + total);

  m.onExportNote.call(m, { detail: { value: '午餐' } });
  const noteCount = m.data.exportCount;
  if (noteCount <= 0 || noteCount >= total) throw new Error('备注包含没生效：' + noteCount);
  if (m.data.exportFilterCount !== 1 || !/备注含/.test(m.data.exportFilterSummary)) throw new Error('筛选摘要没更新');

  m.switchExportType.call(m, evt({ type: 'expense' }));
  if (m.data.exportCount > noteCount) throw new Error('收支筛选没叠加');
  if (m.data.exportFilterCount !== 2) throw new Error('条件数不对');

  m.toggleExportCategory.call(m, evt({ id: m.data.exportCategoryGroups[0].options[0].id, group: 'expense' }));
  m.toggleExportTag.call(m, evt({ id: m.data.exportTagGroups[0].options[0].id, group: 'expense' }));
  m.toggleExportAccount.call(m, evt({ id: m.data.exportAccountOptions[0].id }));
  if (!m.data.exportCategoryIds.length || !m.data.exportTagIds.length || !m.data.exportAccountIds.length) {
    throw new Error('多选条件没写进 data');
  }
  m.onExportAmount.call(m, { currentTarget: { dataset: { key: 'min' } }, detail: { value: '1' } });
  m.onExportAmount.call(m, { currentTarget: { dataset: { key: 'max' } }, detail: { value: '99999' } });
  m.onExportDate.call(m, { currentTarget: { dataset: { key: 'from' } }, detail: { value: '2026-11-01' } });
  m.toggleExcludeTransfer.call(m);
  if (m.data.exportFilterCount !== 8) throw new Error('应有 8 项生效条件：' + m.data.exportFilterCount);

  m.resetExportFilters.call(m);
  if (m.data.exportCount !== total || m.data.exportFilterCount !== 0) throw new Error('清空筛选没恢复');

  // 预览笔数、xlsx 行数、说明页条件、结果弹层四者必须一致
  m.onExportNote.call(m, { detail: { value: '咖啡' } });
  const expect = m.data.exportCount;
  if (!expect) throw new Error('备注「咖啡」没筛出数据');
  const before = modals.length;
  m.doExport.call(m);
  if (modals.length !== before || !m.data.doneSheet) throw new Error('筛选后导出失败');
  if (m.data.doneCount !== expect) throw new Error('结果弹层笔数与预览不一致');
  if (!/备注含/.test(m.data.doneFilter) || !/备注含/.test(String(m.data.exportFilterText))) {
    throw new Error('导出条件文案缺失');
  }
  const book = XLSX.readXlsx(disk[m.data.donePath]);
  if (book.rows.length !== expect + 1) throw new Error('xlsx 行数与筛选笔数不一致');
  if (!book.rows.slice(1).every((r) => String(r[7]).indexOf('咖啡') >= 0)) throw new Error('xlsx 里有不符合条件的行');
  const intro = XLSX.readXlsx(disk[m.data.donePath], { index: 1 }).rows;
  if (!intro.some((r) => r[0] === '本次导出条件' && /备注含/.test(String(r[1])))) throw new Error('说明页没写筛选条件');

  m.onAccountSwitch.call(m);
  if (m.data.exportNoteKeyword || m.data.exportCategoryIds.length || m.data.exportType) {
    throw new Error('切账号没清筛选条件');
  }
  S.applySeed(DEMO.buildDemo());
  console.log(' ok 8 conditions, preview = xlsx rows = result sheet');
});

step('excel: 分类/标签按收支分开管理，切收支自动清理另一套', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  S.applySeed(DEMO.buildDemo());
  const snap = {
    categories: clone(S.getCategories()), tags: clone(S.getTags()),
    accounts: clone(S.getAccounts()), rules: clone(S.getRules()), undo: clone(S.getUndo()),
  };
  // 确保两套都有数据可点；用完恢复，避免污染后面的用例
  S.addCategory({ name: '测试收入分类', type: 'income', icon: '收' });
  S.addTag({ name: '测试收入标签', type: 'income' });

  const m = mount('data-management');
  m.openExportExcel.call(m);
  const groups = m.data.exportCategoryGroups;
  const tg = m.data.exportTagGroups;
  if (groups.length !== 2 || groups[0].key !== 'expense' || groups[1].key !== 'income') throw new Error('分类没分成两套');
  if (groups[0].label !== '支出分类' || groups[1].label !== '收入分类') throw new Error('分类分组标题不对');
  if (tg.length !== 2 || tg[0].label !== '支出标签' || tg[1].label !== '收入标签') throw new Error('标签分组标题不对');
  if (!groups[0].options.length || !groups[1].options.length || !tg[0].options.length || !tg[1].options.length) {
    throw new Error('四个分组都应可点');
  }
  // 分组纯净：支出组不能混进 income，收入组必须全是 income
  const cats = S.getCategories(), tags = S.getTagsOrdered();
  const typeOf = (list, id) => ((list.find((x) => x.id === id) || {}).type);
  if (groups[0].options.some((o) => typeOf(cats, o.id) === 'income')) throw new Error('支出分类组混进了收入分类');
  if (groups[1].options.some((o) => typeOf(cats, o.id) !== 'income')) throw new Error('收入分类组混进了支出分类');
  if (tg[0].options.some((o) => typeOf(tags, o.id) === 'income')) throw new Error('支出标签组混进了收入标签');
  if (tg[1].options.some((o) => typeOf(tags, o.id) !== 'income')) throw new Error('收入标签组混进了支出标签');

  const expCat = groups[0].options[0], incCat = groups[1].options[0];
  const expTag = tg[0].options[0], incTag = tg[1].options[0];
  // 「全部」下两套可同时选，摘要分开写、各算一项条件
  m.toggleExportCategory.call(m, evt({ id: expCat.id, group: 'expense' }));
  m.toggleExportCategory.call(m, evt({ id: incCat.id, group: 'income' }));
  m.toggleExportTag.call(m, evt({ id: expTag.id, group: 'expense' }));
  m.toggleExportTag.call(m, evt({ id: incTag.id, group: 'income' }));
  if (m.data.exportCategoryIds.length !== 2 || m.data.exportTagIds.length !== 2) throw new Error('两套选中没有各自保留');
  if (!/支出分类/.test(m.data.exportFilterSummary) || !/收入分类/.test(m.data.exportFilterSummary)) throw new Error('分类摘要没分组');
  if (!/支出标签/.test(m.data.exportFilterSummary) || !/收入标签/.test(m.data.exportFilterSummary)) throw new Error('标签摘要没分组');
  if (m.data.exportFilterCount !== 4) throw new Error('四组条件应各计一项：' + m.data.exportFilterCount);

  // 切到「仅支出」：收入侧自动清空并禁用，支出侧保留
  m.switchExportType.call(m, evt({ type: 'expense' }));
  if (m.data.exportCategoryIds.length !== 1 || m.data.exportCategoryIds[0] !== expCat.id) throw new Error('切收支没清掉收入分类');
  if (m.data.exportTagIds.length !== 1 || m.data.exportTagIds[0] !== expTag.id) throw new Error('切收支没清掉收入标签');
  const after = m.data.exportCategoryGroups, afterTags = m.data.exportTagGroups;
  if (!after[1].disabled || after[1].selectedCount !== 0 || !afterTags[1].disabled) throw new Error('收入分组没禁用/没清空');
  if (after[0].disabled || after[0].selectedCount !== 1) throw new Error('支出分组状态不对');

  // 禁用组的 chip 不可点，且要有明确反馈
  const t = toasts.length;
  m.toggleExportCategory.call(m, evt({ id: incCat.id, group: 'income' }));
  if (toasts.length !== t + 1) throw new Error('点禁用组没有反馈');
  if (m.data.exportCategoryIds.length !== 1) throw new Error('禁用组的选项被选进去了');

  // 各组的「不限」只清本组，不动另一套
  m.switchExportType.call(m, evt({ type: '' }));
  m.toggleExportCategory.call(m, evt({ id: incCat.id, group: 'income' }));
  m.clearExportIds.call(m, evt({ key: 'exportCategoryIds', group: 'income' }));
  if (m.data.exportCategoryIds.indexOf(expCat.id) < 0 || m.data.exportCategoryIds.indexOf(incCat.id) >= 0) {
    throw new Error('按组「不限」误清了另一套');
  }

  wx.setStorageSync(S.K.categories, snap.categories);
  wx.setStorageSync(S.K.tags, snap.tags);
  wx.setStorageSync(S.K.accounts, snap.accounts);
  wx.setStorageSync(S.K.rules, snap.rules);
  wx.setStorageSync(S.K.undo, snap.undo);
  S.applySeed(DEMO.buildDemo());
  console.log(' ok 4 groups isolated, scope switch prunes the other side');
});

step('import: 剪贴板表格解析（TSV / 引号 / CSV / 空值）', () => {
  const head = EB.COLUMNS.map((c) => c.label).join('\t');
  const tsv = head + '\n'
    + '2026-11-11\t09:30\t支出\t28.5\t咖啡\t微信\t提神\t"手冲, 加冰"\tid_1\n'
    + '2026-11-10\t20:10\t收入\t300\t副业\t银行卡\t\t"含""引号""的备注"\tid_2\n\n';
  const rows = EB.parseClipboardRows(tsv);
  if (rows.length !== 3) throw new Error('尾部空行没去掉：' + rows.length);
  if (rows[0][0] !== '日期' || rows[0][8] !== '记录ID') throw new Error('表头列数不对');
  if (rows[1][7] !== '手冲, 加冰') throw new Error('引号里的逗号被误当分隔符：' + rows[1][7]);
  if (rows[2][7] !== '含"引号"的备注') throw new Error('双引号转义没还原：' + rows[2][7]);
  if (rows[2][6] !== '') throw new Error('空单元格没保留');
  const csv = EB.parseClipboardRows('日期,金额,收支,分类,账户\n2026-11-11,28.5,支出,咖啡,微信\n');
  if (csv.length !== 2 || csv[1][1] !== '28.5') throw new Error('CSV 逗号分隔没识别');
  const multi = EB.parseClipboardRows('A\tB\n"跨\n行备注"\t2\n');
  if (multi.length !== 2 || multi[1][0] !== '跨\n行备注') throw new Error('引号内换行没保留');
  // TSV 备注里逗号很多时不能被误判成 CSV，否则整行挤进一列
  const commaNote = EB.parseClipboardRows('日期\t金额\t备注\n2026-11-11\t28.5\t咖啡,加冰,少糖,不要吸管\n2026-11-10\t30\t午饭,加饭\n');
  if (commaNote.length !== 3 || commaNote[1][2] !== '咖啡,加冰,少糖,不要吸管') {
    throw new Error('TSV 备注里的逗号把分隔符带偏了：' + JSON.stringify(commaNote[1]));
  }
  const csvQuoted = EB.parseClipboardRows('日期,金额,备注\n2026-11-11,28.5,"咖啡,加冰,少糖"\n');
  if (csvQuoted.length !== 2 || csvQuoted[1][2] !== '咖啡,加冰,少糖') throw new Error('CSV 引号内逗号没保留');
  if (EB.parseClipboardRows('  \n ').length !== 0) throw new Error('空剪贴板应返回空数组');
  console.log(' ok clipboard TSV/CSV/quoted cells');
});

step('import: 失败路径都有反馈 + 粘贴导入兜底通道可用', () => {
  S.applySeed(DEMO.buildDemo());
  // buildDemo 不含分类/标签，applySeed 会保留现有这套；先留快照，用例结束还原，
  // 否则这里新建的分类会污染后面的导入判重断言。
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const snap = {
    categories: clone(S.getCategories()), tags: clone(S.getTags()),
    accounts: clone(S.getAccounts()), rules: clone(S.getRules()),
  };
  const m = mount('data-management');
  const savedChoose = global.wx.chooseMessageFile;

  // 1) API 不存在：旧代码会直接抛 TypeError，页面「点了没反应」
  delete global.wx.chooseMessageFile;
  let n = modals.length;
  m.importExcel.call(m);
  if (modals.length !== n + 1 || !/选不了聊天文件/.test(String(modals[n].title))) throw new Error('API 缺失时没有反馈');

  // 2) success 但 tempFiles 为空 / path 缺失
  global.wx.chooseMessageFile = (o) => o.success && o.success({ tempFiles: [] });
  n = modals.length;
  m.importExcel.call(m);
  if (modals.length !== n + 1) throw new Error('空 tempFiles 仍静默返回');

  // 3) 非 cancel 的 fail
  global.wx.chooseMessageFile = (o) => o.fail && o.fail({ errMsg: 'chooseMessageFile:fail auth deny' });
  n = modals.length;
  m.importExcel.call(m);
  if (modals.length !== n + 1) throw new Error('fail 没有明确反馈');

  // 4) 调用本身抛异常
  global.wx.chooseMessageFile = () => { throw new Error('boom'); };
  n = modals.length;
  m.importExcel.call(m);
  if (modals.length !== n + 1) throw new Error('同步异常没被兜住');

  // 5) 主动取消仍然静默（不打扰用户）
  global.wx.chooseMessageFile = (o) => o.fail && o.fail({ errMsg: 'chooseMessageFile:fail cancel' });
  n = modals.length;
  m.importExcel.call(m);
  if (modals.length !== n) throw new Error('用户取消不该弹提示');
  global.wx.chooseMessageFile = savedChoose;

  // 6) 非 .xlsx 文件要在解析前就说明白
  chosenFile = { path: '/tmp/import.csv', name: '账单.csv' };
  n = modals.length;
  m.importExcel.call(m);
  if (modals.length !== n + 1 || !/只支持/.test(String(modals[n].title))) throw new Error('非 xlsx 没提前说明');
  chosenFile = null;

  // 7) 0 笔可导入时按钮不再禁用，点「导入」要弹出明确结论与出路
  const empty = mount('data-management');
  const n0 = modals.length;
  empty.doImport.call(empty);
  if (modals.length !== n0 + 1 || !/没有新增记录/.test(String(modals[n0].title))) {
    throw new Error('0 笔时没有明确反馈');
  }
  const importWxml = fs.readFileSync(path.join(root, 'pages/data-management/data-management.wxml'), 'utf8');
  if (/bindtap="doImport"[^>]*disabled=/.test(importWxml)) throw new Error('导入按钮又被 0 笔禁用了');

  // 8) 兜底通道：复制表格区域 → 预览 → 写入，完全不依赖 chooseMessageFile
  const head = EB.COLUMNS.map((c) => c.label).join('\t');
  clipboard = head + '\n2026-11-12\t10:00\t支出\t12.5\t粘贴专用分类\t微信\t\t粘贴测试备注\tpaste_1\n';
  n = modals.length;
  const p = mount('data-management');
  p.importExcelText.call(p);
  if (modals.length !== n) throw new Error('粘贴导入不该弹错误：' + String(modals[n] && modals[n].title));
  if (!p.data.importSheet || p.data.importValid !== 1) throw new Error('粘贴导入没进预览：' + p.data.importValid);
  const before = S.getBills().length;
  withConfirm(() => p.doImport.call(p));
  if (S.getBills().length !== before + 1) throw new Error('粘贴导入没写入账本');
  if (!S.getBills().some((b) => b.note === '粘贴测试备注')) throw new Error('粘贴的备注丢失');

  // 9) 空剪贴板也有明确提示
  clipboard = '';
  n = modals.length;
  p.importExcelText.call(p);
  if (modals.length !== n + 1 || !/剪贴板里没有表格/.test(String(modals[n].title))) throw new Error('空剪贴板没提示');

  wx.setStorageSync(S.K.categories, snap.categories);
  wx.setStorageSync(S.K.tags, snap.tags);
  wx.setStorageSync(S.K.accounts, snap.accounts);
  wx.setStorageSync(S.K.rules, snap.rules);
  S.applySeed(DEMO.buildDemo());
  console.log(' ok every import failure reports, clipboard fallback writes 1 bill');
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

  const m = mount('data-management');
  m.importExcel.call(m);
  if (!m.data.importSheet) throw new Error('导入预览没弹出来');
  if (m.data.importValid !== 2) throw new Error('可导入条数不对：' + m.data.importValid);
  if (m.data.importDup !== 0) throw new Error('不该有重复：' + m.data.importDup);
  if (m.data.importInvalid !== 1) throw new Error('无效行没识别出来');
  if (!/分类 2/.test(m.data.importNewText)) throw new Error('新建分类提示不对：' + m.data.importNewText);
  if (!/标签 2/.test(m.data.importNewText)) throw new Error('新建标签提示不对：' + m.data.importNewText);
  if (!/账户 1/.test(m.data.importNewText)) throw new Error('新建账户提示不对：' + m.data.importNewText);

  const before = S.getBills().length;
  withConfirm(() => m.doImport.call(m));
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
  const again = mount('data-management');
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

// ---- 本机账号：登录 / 切换 / 退出 三态，以及整套账本隔离 ----
const I = require(path.join(root, 'utils/identity'));
const addNote = (note) => S.addBill({
  type: 'expense', amount: 1000,
  category_id: S.getCategories()[0].id,
  account_id: S.getAccounts()[0].id,
  note: note,
});

step('identity: first login carries over existing local bills (no copy, no loss)', () => {
  // 模拟老用户：有本地账本、没有 identity key
  S.applySeed(DEMO.buildDemo());
  delete mem['fenli.v1.identity'];
  Object.keys(mem).forEach((k) => { if (k.indexOf('fenli.v1.profile.') === 0) delete mem[k]; });
  const oldCount = S.getBills().length;
  const oldIds = S.getBills().map((b) => b.id).join(',');
  if (!oldCount) throw new Error('seed produced no bills');

  I.init();
  if (I.isLoggedIn() || I.describe().state !== 'guest') throw new Error('fresh install must start logged out');
  if (S.getBills().length !== oldCount) throw new Error('init() changed existing local bills');

  const res = I.login({ nickName: '阿明', avatarUrl: '' });
  if (!res.ok) throw new Error('login failed: ' + res.error);
  if (!I.isLoggedIn() || I.describe().state !== 'logged') throw new Error('logged state wrong');
  if (S.getBills().length !== oldCount || S.getBills().map((b) => b.id).join(',') !== oldIds) {
    throw new Error('existing bills were rewritten or lost on first login');
  }
  if (S.archiveBillCount(I.GUEST) !== 0) throw new Error('guest ledger should be blank after carry-over');
  if (S.archiveBillCount(I.activeId()) !== oldCount) throw new Error('profile archive should hold the old ledger');
  if (I.describe().list.length !== 1) throw new Error('login should create exactly one profile');
  console.log(' ok first login carried', oldCount, 'bills into one profile');
});

step('identity: switching isolates whole ledger, no cross-talk / duplicate / loss', () => {
  const A = I.activeId();
  addNote('A-ONLY');
  const countA = S.getBills().length;

  const r2 = I.login({ nickName: '小美', avatarUrl: '' });
  if (!r2.ok) throw new Error('add profile failed: ' + r2.error);
  const B = I.activeId();
  if (B === A) throw new Error('new profile id reused');
  if (S.getBills().length !== 0) throw new Error('new profile must start with a blank ledger');
  if (!S.getCategories().length || !S.getAccounts().length) throw new Error('new profile missing default categories/accounts');
  if (S.getBills().some((b) => b.note === 'A-ONLY')) throw new Error('bill leaked from A to B');

  addNote('B-1');
  addNote('B-2');
  if (S.getBills().length !== 2) throw new Error('B bills not written');

  let back = I.switchTo(A);
  if (!back.ok) throw new Error('switch back to A failed: ' + back.error);
  const billsA = S.getBills();
  if (billsA.length !== countA) throw new Error('A bills lost on switch back: ' + billsA.length + ' vs ' + countA);
  if (!billsA.some((b) => b.note === 'A-ONLY')) throw new Error('A-only bill missing');
  if (billsA.some((b) => b.note === 'B-1' || b.note === 'B-2')) throw new Error('B bills leaked into A');
  const ids = billsA.map((b) => b.id);
  if (new Set(ids).size !== ids.length) throw new Error('duplicate bill ids after switching');

  back = I.switchTo(B);
  if (!back.ok) throw new Error('switch back to B failed');
  const billsB = S.getBills();
  if (billsB.length !== 2) throw new Error('B bills lost: ' + billsB.length);
  if (billsB.filter((b) => b.note === 'B-1').length !== 1 || billsB.filter((b) => b.note === 'B-2').length !== 1) {
    throw new Error('B bills duplicated');
  }
  // 账单的分类/账户引用必须仍指向当前账号自己的档案
  const catIds = S.getCategories().map((c) => c.id);
  const accIds = S.getAccounts().map((a) => a.id);
  billsB.forEach((b) => {
    if (catIds.indexOf(b.category_id) < 0) throw new Error('bill references a category from another account');
    if (accIds.indexOf(b.account_id) < 0) throw new Error('bill references an account from another account');
  });
  console.log(' ok isolated A(' + countA + ') / B(2), no cross-talk, no duplicate, no loss');
});

step('identity: logout -> guest ledger, re-login does not create profiles', () => {
  const B = I.activeId();
  const profileCount = I.list().length;
  const out = I.logout();
  if (!out.ok) throw new Error('logout failed: ' + out.error);
  if (I.isLoggedIn() || I.describe().state !== 'guest') throw new Error('guest state wrong after logout');
  if (S.getBills().length !== 0) throw new Error('guest ledger should be blank');

  addNote('GUEST-1');
  if (S.getBills().length !== 1) throw new Error('guest cannot record bills');

  const sw = I.switchTo(B);
  if (!sw.ok) throw new Error('re-login failed: ' + sw.error);
  if (!I.isLoggedIn()) throw new Error('not logged in after re-login');
  if (I.list().length !== profileCount) throw new Error('switching must not create new profiles');
  if (S.getBills().some((b) => b.note === 'GUEST-1')) throw new Error('guest bill leaked into profile');

  I.switchTo(I.GUEST);
  if (!S.getBills().some((b) => b.note === 'GUEST-1')) throw new Error('guest bill lost');
  console.log(' ok logout / guest bookkeeping / re-login keeps both ledgers');
});

step('identity: mine page shows guest / logged / switching states', () => {
  const m = mount('mine');
  if (m.data.idLogged || m.data.idState !== 'guest') throw new Error('mine guest state wrong');
  m.openSwitch.call(m);
  if (!m.data.switchSheet || m.data.idState !== 'switching') throw new Error('mine switching state missing');
  m.closeSwitch.call(m);
  if (m.data.switchSheet || m.data.idState !== 'guest') throw new Error('mine did not leave switching state');

  const A = I.list()[0].id;
  m.pickIdentity.call(m, { currentTarget: { dataset: { id: A } } });
  if (!m.data.idLogged || m.data.idState !== 'logged') throw new Error('mine logged state wrong after pick');
  if (m.data.switchSheet) throw new Error('switch sheet left open');
  m.doLogout.call(m);
  if (m.data.idLogged) throw new Error('mine did not return to guest after logout');
  console.log(' ok mine guest / switching / logged states');
});

step('identity: switch clears stale drafts and filters on other tabs', () => {
  const idx = mount('index');
  const bl = mount('bills');
  const st = mount('stats');
  idx.setData({ amountStr: '99.00', note: 'OLD', categoryId: 'cat_from_A', tagIds: ['tag_from_A'] });
  bl.setData({ accountId: 'acc_from_A', categoryIds: ['cat_from_A'], tagIds: ['tag_from_A'] });
  st.setData({ accountId: 'acc_from_A' });
  getApp().globalData.pendingEdit = 'bill_from_other_account';
  getApp().globalData.pendingDraft = { note: 'stale' };
  global.getCurrentPages = () => [idx, bl, st];

  const A = I.list()[0].id;
  const r = I.switchTo(A);
  if (!r.ok) throw new Error('switch failed: ' + r.error);
  if (getApp().globalData.pendingEdit !== null || getApp().globalData.pendingDraft !== null) {
    throw new Error('cross-account edit/OCR drafts not cleared');
  }
  if (idx.data.amountStr !== '' || idx.data.note !== '' || idx.data.tagIds.length) throw new Error('stale index form not cleared');
  if (bl.data.accountId !== '' || bl.data.categoryIds.length || bl.data.tagIds.length) throw new Error('stale bill filters not cleared');
  if (st.data.accountId !== '') throw new Error('stale stats filter not cleared');
  console.log(' ok stale drafts / filters cleared on account switch');
});

step('identity: local-only profile, zero network upload code', () => {
  // 只检查真实代码，注释里说明「不做什么」的句子不算调用
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ['utils/identity.js', 'utils/store.js', 'pages/mine/mine.js', 'app.js'].forEach((f) => {
    const src = strip(fs.readFileSync(path.join(root, f), 'utf8'));
    if (/wx\.login\b/.test(src)) throw new Error(f + ' calls wx.login');
    if (/wx\.request\b|wx\.uploadFile\b|wx\.cloud\b|uploadFile\s*\(/.test(src)) {
      throw new Error(f + ' contains network upload logic');
    }
  });
  const state = I.state();
  if (!state.profiles.length) throw new Error('no local profiles');
  state.profiles.forEach((p) => {
    if (p.openid || p.unionid || p.session_key) throw new Error('profile stores wechat identity secrets');
    if (!p.code || !p.id) throw new Error('profile missing local identifier');
  });
  if (!mem['fenli.v1.identity']) throw new Error('identity state not stored locally');
  console.log(' ok profiles stored locally, no wx.login / request / cloud code');
});

step('1.3: legacy storage without new keys is safe', () => {
  S.applySeed(DEMO.buildDemo());
  ['rules', 'templates', 'recurring', 'undo'].forEach((k) => delete mem[S.K[k]]);
  if (S.getRules().length || S.getTemplates().length || S.getRecurring().length || S.getUndo().length) {
    throw new Error('missing new keys did not fall back to empty arrays');
  }
  const before = S.getBills().length;
  S.init();
  ['rules', 'templates', 'recurring', 'undo'].forEach((k) => {
    if (!Array.isArray(mem[S.K[k]])) throw new Error(k + ' not initialized');
  });
  if (S.getBills().length !== before) throw new Error('init changed existing bills');
  console.log(' ok legacy data works without new keys');
});

step('1.3: undo add / update / remove bill', () => {
  S.applySeed(DEMO.buildDemo());
  const n = S.getBills().length;
  const cat = S.getCategories().find((c) => c.type === 'expense');
  const acc = S.getAccounts()[0];
  S.addBill({ type: 'expense', amount: 1234, category_id: cat.id, account_id: acc.id, date: '2026-11-13', time: '2026-11-13 12:00:00', note: '撤销测试' });
  if (S.getBills().length !== n + 1) throw new Error('addBill did not write');
  if (!S.undoLast().ok || S.getBills().length !== n) throw new Error('undo add failed');

  const target = S.getBills()[0];
  const oldNote = target.note;
  S.updateBill(target.id, { note: '改过' });
  if (S.getBills().find((b) => b.id === target.id).note !== '改过') throw new Error('updateBill did not write');
  S.undoLast();
  if (S.getBills().find((b) => b.id === target.id).note !== oldNote) throw new Error('undo update failed');

  S.removeBill(target.id);
  if (S.getBills().some((b) => b.id === target.id)) throw new Error('removeBill did not delete');
  S.undoLast();
  if (!S.getBills().some((b) => b.id === target.id) || S.getBills().length !== n) throw new Error('undo remove failed');
  console.log(' ok undo add / update / remove, bill count restored');
});

step('1.3: undo batch import + clear-all checkpoint', () => {
  S.applySeed(DEMO.buildDemo());
  const n = S.getBills().length;
  const cat = S.getCategories().find((c) => c.type === 'expense');
  const acc = S.getAccounts()[0];
  const one = { type: 'expense', amount: 900, category_id: cat.id, account_id: acc.id, date: '2026-11-13', note: '批量1' };
  S.addBills([one, Object.assign({}, one, { amount: 800, note: '批量2' })]);
  if (S.getBills().length !== n + 2) throw new Error('addBills did not write');
  S.undoLast();
  if (S.getBills().length !== n) throw new Error('undo batch import failed');

  S.resetAll();
  if (S.getBills().length !== 0) throw new Error('resetAll did not clear');
  const r = S.undoLast();
  if (!r.ok) throw new Error('undo clear-all failed: ' + r.error);
  if (S.getBills().length !== n) throw new Error('checkpoint did not restore bills: ' + S.getBills().length);
  console.log(' ok undo batch import + clear-all restored', n, 'bills from checkpoint');
});

step('1.3: undo log cleared on account switch', () => {
  S.applySeed(DEMO.buildDemo());
  const cat = S.getCategories().find((c) => c.type === 'expense');
  const acc = S.getAccounts()[0];
  S.addBill({ type: 'expense', amount: 700, category_id: cat.id, account_id: acc.id, date: '2026-11-13', note: 'A 的操作' });
  if (!S.undoInfo().available) throw new Error('undo log missing before switch');
  const other = I.activeId() === I.GUEST ? (I.list()[0] && I.list()[0].id) : I.GUEST;
  if (!other) throw new Error('no profile to switch to');
  const r = I.switchTo(other);
  if (!r.ok) throw new Error('switch failed: ' + r.error);
  if (S.undoInfo().available) throw new Error('undo log survived account switch');
  console.log(' ok undo log isolated per account');
});

step('1.3: export schema + backward-compatible import', () => {
  S.applySeed(DEMO.buildDemo());
  mem[S.K.rules] = [{ id: 'r1', keyword: '包子', category_id: 'cat_e0', enabled: true }];
  const json = S.exportAll();
  const data = JSON.parse(json);
  if (data.schema !== 1 || !Array.isArray(data.fields) || data.fields.indexOf('rules') < 0) throw new Error('schema/fields missing');
  if (!Array.isArray(data.rules) || data.rules.length !== 1) throw new Error('rules not exported');
  const legacy = JSON.stringify({
    app: '分厘', version: 1, bills: data.bills, categories: data.categories,
    tags: data.tags, accounts: data.accounts, budgets: data.budgets,
  });
  const r1 = S.importAll(legacy);
  if (!r1.ok || r1.schema !== 0) throw new Error('legacy import misdetected schema');
  if (S.getRules().length) throw new Error('legacy import kept another ledger rules');
  const r2 = S.importAll(json);
  if (!r2.ok || S.getRules().length !== 1) throw new Error('schema import did not restore rules');
  console.log(' ok schema versioned export, legacy import safe');
});

step('1.3: integrity check + storage usage', () => {
  const H = require(path.join(root, 'utils/health'));
  const clean = {
    bills: [{ id: 'b1', type: 'expense', amount: 100, date: '2026-11-13', category_id: 'c1', account_id: 'a1', tags: [] }],
    categories: [{ id: 'c1' }], accounts: [{ id: 'a1' }], tags: [], budgets: [],
  };
  if (!H.checkIntegrity(clean).ok) throw new Error('clean ledger flagged');
  const bad = Object.assign({}, clean, {
    bills: [
      { id: 'x', type: 'expense', amount: 1.5, date: '2026-13-99', category_id: 'gone', account_id: 'gone', tags: ['nope'] },
      { id: 'x', type: 'weird', amount: 100, date: '2026-11-13', category_id: 'c1', account_id: 'a1', tags: [], pair_id: 'p1' },
    ],
  });
  const r = H.checkIntegrity(bad);
  const kinds = r.issues.map((i) => i.kind);
  ['BAD_AMOUNT', 'BAD_DATE', 'MISSING_CATEGORY', 'MISSING_ACCOUNT', 'MISSING_TAG', 'DUPLICATE_ID', 'BAD_TYPE', 'BROKEN_PAIR']
    .forEach((k) => { if (kinds.indexOf(k) < 0) throw new Error('missing issue kind ' + k); });
  const u = H.usage([{ key: 'bills', label: '账单', value: bad.bills }]);
  if (!u.rows.length || !u.limitText || typeof u.pct !== 'number') throw new Error('usage report incomplete');
  console.log(' ok integrity detected', r.issueCount, 'issues; usage', u.pct + '%');
});

step('1.3: beancount / ledger text export', () => {
  const B = require(path.join(root, 'utils/beancount'));
  const ctx = {
    categories: [{ id: 'cat_e0', name: '餐饮' }, { id: 'cat_i0', name: '工资' }],
    accounts: [{ id: 'acc_1', name: '支付宝', type: 'alipay' }, { id: 'acc_2', name: '银行卡', type: 'bank' }],
    tags: [{ id: 'tag_0', name: '必要' }],
  };
  const bills = [
    { id: 'b1', type: 'expense', amount: 488, date: '2026-11-13', time: '2026-11-13 08:56:00', note: '赖记包子', category_id: 'cat_e0', account_id: 'acc_1', tags: ['tag_0'] },
    { id: 'b2', type: 'income', amount: 500000, date: '2026-11-01', time: '2026-11-01 09:00:00', note: '工资', category_id: 'cat_i0', account_id: 'acc_2', tags: [] },
    { id: 't1', type: 'expense', amount: 10000, date: '2026-11-05', time: '2026-11-05 10:00:00', note: '转出', category_id: 'cat_e0', account_id: 'acc_1', tags: [], pair_id: 'pair_1' },
    { id: 't2', type: 'income', amount: 10000, date: '2026-11-05', time: '2026-11-05 10:00:00', note: '转入', category_id: 'cat_i0', account_id: 'acc_2', tags: [], pair_id: 'pair_1' },
  ];
  const r = B.build(bills, ctx, { format: 'beancount' });
  if (r.entries !== 3) throw new Error('transfer pair not merged: ' + r.entries);
  if (!/Expenses:Food:Dining\s+4\.88\s+CNY/.test(r.text)) throw new Error('expense posting wrong');
  if (!/Income:Salary\s+-5000\.00\s+CNY/.test(r.text)) throw new Error('income posting wrong');
  if (!/#transfer/.test(r.text)) throw new Error('transfer tag missing');
  if (!/^#tag_tag0$/m.test('#tag_tag0')) throw new Error('sanity');
  const l = B.build(bills, ctx, { format: 'ledger' });
  if (!/2026\/11\/13/.test(l.text) || !/¥4\.88/.test(l.text)) throw new Error('ledger format wrong');
  const unk = B.build([Object.assign({}, bills[0], { account_id: 'gone' })], ctx, { format: 'beancount' });
  if (unk.unknownAccounts !== 1 || !/Assets:Unknown/.test(unk.text)) throw new Error('unknown account fallback missing');
  console.log(' ok beancount/ledger postings, transfer merged, unknown-account fallback');
});

step('1.4: rules prefill on manual save, manual choice wins', () => {
  const RU = require(path.join(root, 'utils/rules'));
  S.applySeed(DEMO.buildDemo());
  const cats = S.getCategories();
  const dining = cats.find((c) => c.type === 'expense' && c.name === '餐饮');
  const other = cats.find((c) => c.type === 'expense' && c.id !== dining.id);
  const tag = S.getTags('expense')[0];
  S.setRules([RU.makeRule({ keyword: '包子', type: 'expense', category_id: dining.id, tag_ids: [tag.id] })]);
  const idx = mount('index');
  idx.setData({ amountStr: '4.88', note: '赖记包子' });
  idx.save.call(idx);
  if (!idx.data.confirmSheet) throw new Error('confirm sheet did not open');
  if (idx.data.confirm.categoryText !== '餐饮') throw new Error('rule did not prefill category');
  if (!/规则/.test(idx.data.confirm.hintText)) throw new Error('rule hint missing');
  if (!/#/.test(idx.data.confirm.tagsText)) throw new Error('rule did not prefill tag');
  if (S.getRules()[0].hit_count !== 1) throw new Error('hit count not bumped');
  idx.cancelConfirm.call(idx);

  idx.chooseCategory.call(idx, { currentTarget: { dataset: { id: other.id } } });
  idx.setData({ amountStr: '9.00', note: '赖记包子' });
  idx.save.call(idx);
  if (idx.data.confirm.categoryText !== other.name) throw new Error('rule overwrote user category choice');
  idx.cancelConfirm.call(idx);
  console.log(' ok rules prefill + manual choice respected');
});

step('1.4: rule/template CRUD, use-template and copy-last drafts', () => {
  const RU = require(path.join(root, 'utils/rules'));
  S.applySeed(DEMO.buildDemo());
  const p = mount('rules');
  p.seedRules.call(p);
  if (!S.getRules().length || !p.data.ruleRows.length) throw new Error('preset rules not loaded');
  p.toggleRule.call(p, { currentTarget: { dataset: { id: S.getRules()[0].id } } });
  if (S.getRules()[0].enabled !== false) throw new Error('rule toggle failed');

  p.openEditor.call(p, { currentTarget: { dataset: { kind: 'template' } } });
  p.onFormInput.call(p, { currentTarget: { dataset: { field: 'name' } }, detail: { value: '午饭' } });
  p.onFormInput.call(p, { currentTarget: { dataset: { field: 'amount' } }, detail: { value: '18.50' } });
  p.saveEditor.call(p);
  const tpl = S.getTemplates()[0];
  if (!tpl || tpl.name !== '午饭' || tpl.amount !== 1850) throw new Error('template not saved');
  p.useTemplate.call(p, { currentTarget: { dataset: { id: tpl.id } } });
  const draft = getApp().globalData.pendingDraft;
  if (!draft || draft.amount !== 1850 || draft.source !== 'template') throw new Error('template draft wrong');
  if (S.getTemplates()[0].use_count !== 1) throw new Error('template use count wrong');
  getApp().globalData.pendingDraft = null;
  p.copyLast.call(p);
  if (!getApp().globalData.pendingDraft || !getApp().globalData.pendingDraft.amount) throw new Error('copy-last draft empty');
  getApp().globalData.pendingDraft = null;
  console.log(' ok rules/templates CRUD + use-template + copy-last');
});

step('1.4: chinese bill import wizard (wechat / alipay / non-flow / refund)', () => {
  const EB = require(path.join(root, 'utils/excel-bills'));
  const ctx = { categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags(), bills: [] };
  const head = ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'];
  const wxRows = [
    ['微信支付账单明细'], ['导出时间：2026-11-13'], ['共 4 笔'], head,
    ['2026-11-13 08:56:00', '商户消费', '赖记包子', '包子', '支出', '¥4.88', '零钱', '支付成功', '4200002398202611130001', '', ''],
    ['2026-11-12 12:00:00', '转账', '朋友', '', '不计收支', '¥100.00', '零钱', '已存入零钱', '4200002398202611120002', '', ''],
    ['2026-11-11 09:00:00', '退款', '某店', '', '退款', '¥12.00', '零钱', '已退款', '4200002398202611110003', '', ''],
    ['2026-11-10 18:00:00', '商户消费', '公司', '工资', '收入', '¥5,000.00', '银行卡', '支付成功', '4200002398202611100004', '', ''],
  ];
  const plan = EB.planImport(wxRows, ctx, {});
  if (plan.source !== 'wechat' || plan.skippedRows !== 3) throw new Error('wechat header/source detection wrong');
  if (plan.total !== 2 || plan.skippedNonFlow !== 1 || plan.refundCount !== 1) throw new Error('non-flow/refund filtering wrong');
  if (!/备注←交易对方/.test(plan.mappingText)) throw new Error('merchant column fallback missing');
  if (!plan.records.some((r) => r.note === '赖记包子')) throw new Error('merchant name lost');
  if (!plan.records.some((r) => r.type === 'income' && r.amount === 500000)) throw new Error('income row mis-typed');
  const dup = EB.planImport(wxRows, Object.assign({}, ctx, {
    bills: [{ id: 'x', date: '2026-11-13', time: '08:56', type: 'expense', amount: 488, note: '赖记包子 4200002398202611130001', category_id: '', account_id: '' }],
  }), {});
  if (dup.total !== 1 || dup.duplicates !== 1) throw new Error('trade-no dedupe failed');
  const aliRows = [
    ['支付宝交易明细'],
    ['交易时间', '交易分类', '交易对方', '商品说明', '收/支', '金额', '收/付款方式', '交易状态', '交易订单号', '商家订单号', '备注'],
    ['2026-11-09 10:00:00', '餐饮美食', '食堂', '午饭', '支出', '¥12.50', '余额宝', '交易成功', '2026110922001470000001', '', ''],
  ];
  const ali = EB.planImport(aliRows, ctx, {});
  if (ali.source !== 'alipay' || ali.total !== 1) throw new Error('alipay detection wrong');
  console.log(' ok chinese bill wizard: source, mapping, non-flow, refund, trade-no dedupe');
});

step('1.4: budget rollover + daily available + insight', () => {
  const F = require(path.join(root, 'utils/format'));
  const INS = require(path.join(root, 'utils/insight'));
  S.applySeed(DEMO.buildDemo());
  const month = F.thisMonth(), pm = INS.prevMonth(month);
  const bills = [
    { type: 'income', amount: 1000000, date: pm + '-01', category_id: '', account_id: '' },
    { type: 'expense', amount: 300000, date: pm + '-15', category_id: '', account_id: '' },
    { type: 'expense', amount: 100000, date: month + '-05', category_id: '', account_id: '' },
  ];
  const budgets = [
    { month: pm, total_budget: 500000, category_budgets: {} },
    { month: month, total_budget: 400000, category_budgets: {}, carry_over: true },
  ];
  const roll = INS.rollover(month, bills, budgets);
  if (roll.prevLeftover !== 200000 || roll.carryOver !== 200000 || roll.effective !== 600000) throw new Error('rollover math wrong');
  const daily = INS.dailyAvailable(month, roll.spent, roll.effective, month + '-05');
  if (daily.rest !== 500000 || daily.perDay <= 0 || daily.remainingDays < 1) throw new Error('daily available wrong');
  const legacy = INS.rollover(month, bills, [budgets[0], { month: month, total_budget: 400000, category_budgets: {} }]);
  if (legacy.enabled || legacy.carryOver !== 0) throw new Error('legacy budget did not default to no rollover');

  const bp = mount('budget');
  bp.toggleCarry.call(bp);
  bp.setData({ totalInput: '100.00' });
  bp.save.call(bp);
  if (!S.getBudget(month).carry_over) throw new Error('carry_over not persisted');

  const mom = INS.momCompare([
    { type: 'expense', amount: 30000, date: month + '-03', category_id: 'cat_e0' },
    { type: 'expense', amount: 20000, date: pm + '-03', category_id: 'cat_e0' },
  ], month);
  if (mom.expensePct !== 50) throw new Error('mom comparison wrong');
  const heat = INS.calendarHeat(bills, month, month + '-05');
  if (heat.cells.filter((c) => !c.blank).length !== INS.daysInMonth(month)) throw new Error('heat cells count wrong');
  if (!heat.cells.some((c) => c.level > 0 && c.isToday)) throw new Error('heat level/today wrong');
  const flow = INS.cashFlow([
    { type: 'income', amount: 100000, date: month + '-02', category_id: 'cat_i0' },
    { type: 'expense', amount: 30000, date: month + '-03', category_id: 'cat_e0' },
  ], month, [{ id: 'cat_i0', name: '工资' }, { id: 'cat_e0', name: '餐饮' }]);
  if (flow.totalIncome !== 100000 || flow.totalExpense !== 30000 || flow.balance !== 70000) throw new Error('cash flow wrong');
  // 分类超过 6 个时，展示只取 Top6，但总额 / 结余必须按全量算。
  const many = [], manyCats = [];
  for (let i = 0; i < 7; i++) {
    many.push({ type: 'income', amount: 10000 + i, date: month + '-02', category_id: 'fi' + i });
    many.push({ type: 'expense', amount: 5000 + i, date: month + '-03', category_id: 'fe' + i });
    manyCats.push({ id: 'fi' + i, name: '收' + i }, { id: 'fe' + i, name: '支' + i });
  }
  const flow7 = INS.cashFlow(many, month, manyCats);
  const in7 = many.filter((b) => b.type === 'income').reduce((s, b) => s + b.amount, 0);
  const out7 = many.filter((b) => b.type === 'expense').reduce((s, b) => s + b.amount, 0);
  if (flow7.incomes.length !== 6 || flow7.expenses.length !== 6) throw new Error('cash flow should show top 6');
  if (flow7.totalIncome !== in7 || flow7.totalExpense !== out7 || flow7.balance !== in7 - out7) {
    throw new Error('cash flow totals dropped categories beyond top 6');
  }
  const st = mount('stats');
  if (!st.data.insight || st.data.insight.perDayText === undefined) throw new Error('stats insight missing');
  if (!st.data.heatCells.length || st.data.weekNames.length !== 7) throw new Error('stats heat missing');
  console.log(' ok rollover, daily available, mom, heat, cashflow, stats wired');
});

step('1.4: rules/templates isolated per account', () => {
  const RU = require(path.join(root, 'utils/rules'));
  S.applySeed(DEMO.buildDemo());
  S.setRules([RU.makeRule({ keyword: 'A 专属', type: 'expense' })]);
  S.setTemplates([RU.makeTemplate({ name: 'A 模板', amount: 1000 })]);
  const cur = I.activeId();
  const other = I.list().map((p) => p.id).find((id) => id !== cur) || I.GUEST;
  if (other === cur) throw new Error('no second account to test');
  I.switchTo(other);
  if (S.getRules().length || S.getTemplates().length) throw new Error('rules/templates leaked across accounts');
  S.setRules([RU.makeRule({ keyword: 'B 专属', type: 'expense' })]);
  I.switchTo(cur);
  const back = S.getRules();
  if (back.length !== 1 || back[0].keyword !== 'A 专属') throw new Error('A rules not restored after switch back');
  if (S.getTemplates().length !== 1 || S.getTemplates()[0].name !== 'A 模板') throw new Error('A templates not restored');
  console.log(' ok new keys isolated per account, no cross-talk');
});

step('1.5: default icon migration is idempotent and keeps custom icons', () => {
  const legacy = S.getCategories().map(function (c) {
    return c.is_default ? Object.assign({}, c, { icon: '🍚' }) : c;
  }).concat([{ id: 'cat_custom_icon', name: '宠物', type: 'expense', icon: '🐾', is_default: false, sort: 99 }]);
  const meta = Object.assign({}, S.getMeta());
  delete meta.icon_version;
  wx.setStorageSync(S.K.meta, meta);
  wx.setStorageSync(S.K.categories, legacy);
  S.init();
  const after = S.getCategories();
  if (after.find(function (c) { return c.id === 'cat_e0'; }).icon !== '食') throw new Error('default expense icon not migrated');
  if (after.find(function (c) { return c.id === 'cat_i0'; }).icon !== '薪') throw new Error('default income icon not migrated');
  if (after.find(function (c) { return c.id === 'cat_custom_icon'; }).icon !== '🐾') throw new Error('custom icon was overwritten');
  if (Number(S.getMeta().icon_version) !== 2) throw new Error('icon_version not persisted');
  const snapshot = JSON.stringify(after);
  S.init();
  S.migrateDefaultIcons();
  if (JSON.stringify(S.getCategories()) !== snapshot) throw new Error('migration is not idempotent');
  wx.setStorageSync(S.K.categories, after.filter(function (c) { return c.id !== 'cat_custom_icon'; }));
  console.log(' ok default icons migrated once, custom icon untouched');
});

step('1.5: transfer pair write, stat exclusion, balances, pair delete + undo', () => {
  const TR = require(path.join(root, 'utils/transfer'));
  const AN = require(path.join(root, 'utils/analytics'));
  const INS = require(path.join(root, 'utils/insight'));
  const H = require(path.join(root, 'utils/health'));
  const F = require(path.join(root, 'utils/format'));
  S.applySeed(DEMO.buildDemo());
  const accs = S.getAccounts(), cats = S.getCategories();
  // 桩件的 getStorageSync 直接返回同一数组引用，这里必须拷贝一份再比较写入前后。
  const baseBills = S.getBills().slice();
  const baseSum = AN.summary(baseBills);
  const balanceBefore = AN.accountBalances(accs, baseBills);
  const totalBefore = balanceBefore.reduce(function (s, a) { return s + a.balance; }, 0);
  const catE = cats.find(function (c) { return c.type === 'expense' && c.name === '其他'; });
  const catI = cats.find(function (c) { return c.type === 'income' && c.name === '其他'; });
  const input = {
    amount: 12345, from_account_id: accs[0].id, to_account_id: accs[1].id,
    expense_category_id: catE.id, income_category_id: catI.id, note: '冒烟转账',
  };
  const made = S.addTransferPair(input);
  const afterBills = S.getBills();
  const pair = afterBills.filter(function (b) { return b.pair_id === made.pair_id; });
  if (!made.ok || afterBills.length !== baseBills.length + 2 || pair.length !== 2) throw new Error('pair not written as two bills');
  if (!pair.some(function (b) { return b.transfer_side === 'out'; }) || !pair.some(function (b) { return b.transfer_side === 'in'; })) throw new Error('transfer sides missing');
  if (pair[0].amount !== 12345 || pair[1].amount !== 12345) throw new Error('pair amounts differ');
  const sum = AN.summary(afterBills);
  if (sum.income !== baseSum.income || sum.expense !== baseSum.expense || sum.count !== baseSum.count) throw new Error('transfer leaked into summary');
  if (AN.excludeTransfers(afterBills).length !== baseBills.length) throw new Error('excludeTransfers wrong');
  if (AN.byCategory(afterBills, cats, 'expense').length !== AN.byCategory(baseBills, cats, 'expense').length) throw new Error('transfer leaked into category totals');
  if (INS.sumOf(INS.inMonth(afterBills, F.thisMonth())).expense !== INS.sumOf(INS.inMonth(baseBills, F.thisMonth())).expense) throw new Error('transfer leaked into insight');
  const balanceAfter = AN.accountBalances(accs, afterBills);
  if (balanceAfter.reduce(function (s, a) { return s + a.balance; }, 0) !== totalBefore) throw new Error('total balance changed by transfer');
  const bf = balanceBefore.find(function (a) { return a.id === accs[0].id; });
  const bt = balanceBefore.find(function (a) { return a.id === accs[1].id; });
  const af = balanceAfter.find(function (a) { return a.id === accs[0].id; });
  const at = balanceAfter.find(function (a) { return a.id === accs[1].id; });
  if (af.balance !== bf.balance - 12345 || at.balance !== bt.balance + 12345) throw new Error('account balances not moved');
  const decorated = AN.decorate(afterBills, cats, S.getTags(), accs);
  const groups = AN.groupByDay(decorated);
  const shown = [].concat.apply([], groups.map(function (g) { return g.items; })).filter(function (b) { return b.isTransfer; });
  if (shown.length !== 2 || shown[0].transferBadge !== '转账') throw new Error('transfer not visible in bill list');
  const dayTotal = groups.reduce(function (s, g) { return s + g.income + g.expense; }, 0);
  const baseDayTotal = AN.groupByDay(AN.decorate(baseBills, cats, S.getTags(), accs))
    .reduce(function (s, g) { return s + g.income + g.expense; }, 0);
  if (dayTotal !== baseDayTotal) throw new Error('day totals inflated by transfer');
  const check = H.checkIntegrity({ bills: afterBills, categories: cats, tags: S.getTags(), accounts: accs, budgets: S.getBudgets() });
  if (check.counts.BROKEN_PAIR || check.counts.PAIR_AMOUNT_MISMATCH) throw new Error('valid pair flagged by integrity check');
  S.removeBill(pair[0].id);
  if (S.getBills().filter(function (b) { return b.pair_id === made.pair_id; }).length) throw new Error('single delete did not remove the whole pair');
  if (!S.undoLast().ok || S.getBills().filter(function (b) { return b.pair_id === made.pair_id; }).length !== 2) throw new Error('undo did not restore pair');
  S.clearUndo();
  const made2 = S.addTransferPair(input);
  if (!S.undoLast().ok || S.getBills().filter(function (b) { return b.pair_id === made2.pair_id; }).length) throw new Error('addTransferPair undo failed');
  const broken = TR.makePair(input);
  broken[0].amount = 1;
  const badCheck = H.checkIntegrity({ bills: broken, categories: cats, tags: S.getTags(), accounts: accs, budgets: [] });
  if (!badCheck.counts.PAIR_AMOUNT_MISMATCH) throw new Error('mismatched pair not detected');
  console.log(' ok pair write, stat exclusion, balance, pair delete, undo, integrity');
});

step('1.5: recurring due dates, atomic generation + undo, subscription board', () => {
  const RC = require(path.join(root, 'utils/recurring'));
  const AN = require(path.join(root, 'utils/analytics'));
  const F = require(path.join(root, 'utils/format'));
  const biweekly = RC.makeRecurring({ name: '双周订阅', amount: 1999, cadence: 'weekly', day: 0, interval: 2, last_generated: '2026-11-01' });
  if (biweekly.day !== 0) throw new Error('weekly day 0 (Sunday) swallowed');
  const wd = RC.dueDates(biweekly, '2026-12-31');
  if (wd[0] !== '2026-11-15' || wd[1] !== '2026-11-29') throw new Error('weekly interval wrong: ' + wd.join(','));
  const monthly = RC.makeRecurring({ name: '房租', amount: 200000, cadence: 'monthly', day: 31, last_generated: '2026-01-31' });
  const md = RC.dueDates(monthly, '2026-04-30');
  if (md[0] !== '2026-02-28') throw new Error('month-end clamp wrong: ' + md.join(','));

  S.applySeed(DEMO.buildDemo());
  const oldDate = F.formatDate(F.addDays(new Date(), -70));
  const tpl = RC.makeRecurring({
    name: '房租', amount: 200000, cadence: 'monthly', day: 1,
    category_id: 'cat_e3', account_id: 'acc_2', note: '房租', last_generated: oldDate,
  });
  S.setRecurring([tpl]);
  const due = RC.dueTemplates(S.getRecurring(), F.today());
  if (!due.length || !due[0].count) throw new Error('no due templates found');
  const before = S.getBills().length;
  const page = mount('recurring');
  const gen = page.applyDue.call(page, null);
  if (!gen.ok || S.getBills().length !== before + due[0].count) throw new Error('generation count wrong');
  const generated = S.getBills().filter(function (b) { return b.recurring_id === tpl.id; });
  if (generated.length !== due[0].count || generated.some(function (b) { return b.source !== 'recurring'; })) throw new Error('recurring id/source missing');
  if (S.getRecurring()[0].last_generated !== due[0].dates[due[0].dates.length - 1]) throw new Error('last_generated not advanced');
  if (RC.dueTemplates(S.getRecurring(), F.today()).length) throw new Error('same period still due after generation');
  if (!S.undoLast().ok) throw new Error('undo generation failed');
  if (S.getBills().length !== before) throw new Error('undo did not remove generated bills');
  if (S.getRecurring()[0].last_generated !== oldDate) throw new Error('undo did not roll back last_generated');
  if (!RC.dueTemplates(S.getRecurring(), F.today()).length) throw new Error('cannot regenerate after undo');
  S.setRecurring([]);

  const tags = [{ id: 'tag_sub', name: '订阅' }];
  // 订阅看板只统计 <= today 的记录；日期必须相对今天取过去值，避免月初运行时把当月记成未来。
  const subRecent = F.formatDate(F.addDays(new Date(), -1));
  const subPrev = F.formatDate(F.addDays(new Date(), -32));
  const subTransfer = F.formatDate(F.addDays(new Date(), -2));
  const subBills = [
    { id: 's1', type: 'expense', amount: 1500, date: subRecent, tags: ['tag_sub'], note: '云会员', category_id: 'cat_e7', account_id: 'acc_0' },
    { id: 's2', type: 'expense', amount: 1500, date: subPrev, tags: ['tag_sub'], note: '云会员', category_id: 'cat_e7', account_id: 'acc_0' },
    { id: 's3', type: 'expense', amount: 99999, date: subTransfer, tags: ['tag_sub'], note: '转账', pair_id: 'px', category_id: 'cat_e7', account_id: 'acc_0' },
  ];
  const board = RC.subscriptionBoard(subBills.slice(0, 2), tags, F.today());
  if (board.count !== 1 || board.rows[0].total !== 3000 || board.rows[0].yearly <= 0) throw new Error('subscription board wrong');
  const dirty = RC.subscriptionBoard(subBills, tags, F.today());
  if (dirty.count !== 2) throw new Error('transfer row is not visible when not excluded');
  const clean = RC.subscriptionBoard(AN.statBills(subBills), tags, F.today());
  if (clean.count !== 1 || clean.rows[0].total !== 3000) throw new Error('transfer leaked into subscription board');
  console.log(' ok weekly/monthly due dates, atomic generation + undo, subscription board');
});

step('1.5: recurring / transfer pages wired, form validation, pair delete', () => {
  const TR = require(path.join(root, 'utils/transfer'));
  const F = require(path.join(root, 'utils/format'));
  const inp = function (field, value) { return { currentTarget: { dataset: { field: field } }, detail: { value: value } }; };
  S.applySeed(DEMO.buildDemo());
  S.setRecurring([]);
  const rp = mount('recurring');
  rp.switchPane.call(rp, evt({ pane: 'board' }));
  if (rp.data.pane !== 'board' || !rp.data.subYearlyText) throw new Error('recurring board pane missing');
  rp.switchPane.call(rp, evt({ pane: 'templates' }));
  rp.openEditor.call(rp, evt({}));
  rp.onFormInput.call(rp, inp('name', '月费'));
  rp.onFormInput.call(rp, inp('amount', '19.90'));
  rp.pickCadence.call(rp, evt({ cadence: 'weekly' }));
  if (rp.data.dayNames.length !== 7) throw new Error('weekly day options wrong');
  rp.pickCadence.call(rp, evt({ cadence: 'monthly' }));
  rp.saveEditor.call(rp);
  const tpl = S.getRecurring()[0];
  if (!tpl || tpl.name !== '月费' || tpl.amount !== 1990 || !tpl.category_id || !tpl.account_id) throw new Error('recurring template not saved');
  if (!tpl.last_generated) throw new Error('new template should start from today');
  rp.refresh.call(rp);
  if (rp.data.rows.length !== 1 || !rp.data.rows[0].cadenceText) throw new Error('recurring rows not refreshed');
  rp.onAccountSwitch.call(rp);
  if (rp.data.showEditor) throw new Error('editor not closed on account switch');

  const tp = mount('transfer');
  tp.openEditor.call(tp, evt({}));
  tp.onFormInput.call(tp, inp('amount', '100.00'));
  tp.save.call(tp);
  const pairs = TR.groupPairs(S.getBills());
  if (pairs.length !== 1 || pairs[0].amount !== 10000) throw new Error('transfer page did not save pair');
  tp.refresh.call(tp);
  if (tp.data.pairCount !== 1 || tp.data.pairTotalText !== F.money(pairs[0].amount)) throw new Error('transfer record list wrong');
  tp.openEditor.call(tp, evt({}));
  tp.onTo.call(tp, { detail: { value: '0' } });
  tp.onFormInput.call(tp, inp('amount', '5'));
  tp.save.call(tp);
  if (!tp.data.formError) throw new Error('same-account transfer not rejected');
  tp.closeEditor.call(tp);
  tp.openEditor.call(tp, evt({}));
  tp.swapAccounts.call(tp);
  if (tp.data.form.from_account_id === tp.data.form.to_account_id) throw new Error('swap accounts failed');
  tp.closeEditor.call(tp);
  const origModal = wx.showModal;
  wx.showModal = function (o) { if (o.success) o.success({ confirm: true }); };
  try { tp.deletePair.call(tp, evt({ id: pairs[0].pair_id })); } finally { wx.showModal = origModal; }
  if (TR.groupPairs(S.getBills()).length) throw new Error('page delete-pair failed');
  console.log(' ok recurring CRUD/board/switch, transfer form validation + pair delete');
});

step('1.5: recurring templates and transfers isolated per account', () => {
  const RC = require(path.join(root, 'utils/recurring'));
  const TR = require(path.join(root, 'utils/transfer'));
  S.applySeed(DEMO.buildDemo());
  const accs = S.getAccounts(), cats = S.getCategories();
  const catE = cats.find(function (c) { return c.type === 'expense'; });
  const catI = cats.find(function (c) { return c.type === 'income'; });
  S.setRecurring([RC.makeRecurring({ name: 'A 房租', amount: 100000, category_id: catE.id, account_id: accs[0].id, last_generated: '2026-01-01' })]);
  const made = S.addTransferPair({
    amount: 5000, from_account_id: accs[0].id, to_account_id: accs[1].id,
    expense_category_id: catE.id, income_category_id: catI.id,
  });
  const cur = I.activeId();
  const other = I.list().map(function (p) { return p.id; }).find(function (id) { return id !== cur; }) || I.GUEST;
  if (other === cur) throw new Error('no second account to test');
  I.switchTo(other);
  if (S.getRecurring().length) throw new Error('recurring leaked across accounts');
  if (TR.groupPairs(S.getBills()).length) throw new Error('transfer leaked across accounts');
  I.switchTo(cur);
  if (S.getRecurring().length !== 1 || S.getRecurring()[0].name !== 'A 房租') throw new Error('A templates not restored');
  if (TR.groupPairs(S.getBills()).filter(function (g) { return g.pair_id === made.pair_id; }).length !== 1) throw new Error('A transfers not restored');
  console.log(' ok templates and transfer pairs isolated per account');
});

step('1.5: integrity check covers recurring template references', () => {
  const H = require(path.join(root, 'utils/health'));
  const RC = require(path.join(root, 'utils/recurring'));
  const cats = S.getCategories(), accs = S.getAccounts();
  const good = RC.makeRecurring({ name: '正常', amount: 1000, category_id: cats[0].id, account_id: accs[0].id });
  const bad = RC.makeRecurring({ name: '坏模板', amount: 1000, category_id: 'cat_missing', account_id: 'acc_missing' });
  const base = { bills: [], categories: cats, tags: S.getTags(), accounts: accs, budgets: [] };
  const ok = H.checkIntegrity(Object.assign({}, base, { recurring: [good] }));
  if (!ok.ok) throw new Error('valid recurring template flagged');
  const nok = H.checkIntegrity(Object.assign({}, base, { recurring: [good, bad] }));
  if (!nok.counts.MISSING_RECURRING_CATEGORY || !nok.counts.MISSING_RECURRING_ACCOUNT) throw new Error('bad template references not detected');
  console.log(' ok recurring template references checked');
});

step('1.5: new modules stay local, no default emoji, page list complete', () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const files = [
    'utils/store.js', 'utils/analytics.js', 'utils/insight.js',
    'utils/recurring.js', 'utils/transfer.js', 'utils/health.js', 'utils/export-files.js',
    'utils/bill-time.js', 'utils/bill-edit.js',
    'pages/recurring/recurring.js', 'pages/transfer/transfer.js',
  ];
  files.forEach(function (f) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const code = strip(src);
    if (/wx\.(request|uploadFile|cloud|login)\b/.test(code)) throw new Error(f + ' contains a network/login call');
    if (/📦|🍚|🚗|🛍|🏠|🎮|🏥|📚|📱|🎁/.test(src)) throw new Error(f + ' still ships a default emoji');
  });
  const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  ['pages/recurring/recurring', 'pages/transfer/transfer'].forEach(function (p) {
    if (appJson.pages.indexOf(p) < 0) throw new Error(p + ' missing from app.json');
  });
  ['recurring', 'transfer'].forEach(function (n) {
    ['js', 'json', 'wxml', 'wxss'].forEach(function (ext) {
      if (!fs.existsSync(path.join(root, 'pages', n, n + '.' + ext))) throw new Error(n + '.' + ext + ' missing');
    });
  });
  console.log(' ok new modules local-only, icon cleanup, page registration');
});

// 1.6：账单引用的分类 / 标签被删除后，历史语义不能丢。
// 数据层冻结名字 → 展示层用快照兜底 → 导出写显式占位 → 回导不猜默认值。
step('1.6: 已删除分类/标签的账单——冻结名字、导出占位、回导不猜', () => {
  const AN = require(path.join(root, 'utils/analytics'));
  const BC = require(path.join(root, 'utils/beancount'));
  const H = require(path.join(root, 'utils/health'));

  S.applySeed(DEMO.buildDemo());
  const cat = S.getCategories().find((c) => c.type === 'expense');
  const acc = S.getAccounts()[0];
  const tag = S.getTags('expense')[0];
  if (!cat || !acc || !tag) throw new Error('示例数据缺少分类/账户/标签');

  const bill = S.addBill({
    type: 'expense', amount: 3850, category_id: cat.id, tags: [tag.id],
    date: '2026-11-01', time: '12:00', note: '测试孤儿引用', account_id: acc.id,
  });
  // 写入时就冻结快照
  if (bill.category_name !== cat.name) throw new Error('账单没冻结分类名');
  if (bill.account_name !== acc.name) throw new Error('账单没冻结账户名');
  if (!Array.isArray(bill.tag_names) || bill.tag_names[0] !== tag.name) throw new Error('账单没冻结标签名');

  // 删分类：不再拒绝，先把名字冻结到账单上
  const rc = S.removeCategory(cat.id);
  if (!rc.ok) throw new Error('删除分类被拒绝：' + rc.error);
  if (!(rc.archived >= 1)) throw new Error('删除分类没有冻结任何账单');
  const afterCat = S.getBills().find((b) => b.id === bill.id);
  if (afterCat.category_id !== cat.id) throw new Error('删除分类后账单的 category_id 被抹掉了');
  if (afterCat.category_name !== cat.name) throw new Error('删除分类后快照丢了');

  // 删标签：账单保留该 id，tag_names 按 index 对齐
  const rt = S.removeTag(tag.id);
  if (!rt.ok) throw new Error('删除标签被拒绝：' + rt.error);
  if (!(rt.archived >= 1)) throw new Error('删除标签没有冻结任何账单');
  const afterTag = S.getBills().find((b) => b.id === bill.id);
  if ((afterTag.tags || []).indexOf(tag.id) < 0) throw new Error('删除标签后账单的 tags 被摘掉了');
  if (!Array.isArray(afterTag.tag_names) || afterTag.tag_names[0] !== tag.name) throw new Error('tag_names 与 tags 没对齐');

  // 展示层：显示当时的名字，并标成「已归档」
  const dec = AN.decorate([afterTag], S.getCategories(), S.getTags(), S.getAccounts())[0];
  if (dec.categoryName !== cat.name || !dec.categoryArchived) throw new Error('decorate 没用快照名兜底');
  if (dec.tagNames[0] !== tag.name) throw new Error('decorate 丢了已删除标签的名字');

  // 统计层：按快照名归组，不并进「未分类」
  const catRow = AN.byCategory([afterTag], S.getCategories(), 'expense').find((x) => x.id === cat.id);
  if (!catRow || catRow.name !== cat.name || !catRow.archived) throw new Error('byCategory 没用快照名');
  const tagRow = AN.byTag([afterTag], S.getTags()).find((x) => x.id === tag.id);
  if (!tagRow || tagRow.name !== tag.name || !tagRow.archived) throw new Error('byTag 没用快照名');

  // 自检：已归档不算异常，真孤儿才算
  const ck = H.checkIntegrity({
    bills: S.getBills(), categories: S.getCategories(), tags: S.getTags(),
    accounts: S.getAccounts(), budgets: S.getBudgets(), recurring: S.getRecurring(),
  });
  if (ck.counts.MISSING_CATEGORY || ck.counts.MISSING_TAG) throw new Error('已归档的引用被误报成异常');
  if (!(ck.archivedCount >= 2)) throw new Error('自检没统计到已归档引用');

  // 导出：写显式占位，不是空字符串
  const ctx = { categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags() };
  const rows = EB.buildRows([afterTag], ctx, {});
  const line = rows[1];
  if (line[4] !== EB.goneLabel('category', cat.name)) throw new Error('导出没写分类占位：' + line[4]);
  if (line[6] !== EB.goneLabel('tag', tag.name)) throw new Error('导出没写标签占位：' + line[6]);
  const g = EB.parseGone(line[4]);
  if (!g || g.kind !== 'category' || g.name !== cat.name) throw new Error('占位解析不对');

  // 引用异常页：只在有失效引用时出现，且标出「已归档」
  const refs = EB.missingRefs([afterTag], ctx);
  if (refs.length !== 2) throw new Error('引用异常条数不对：' + refs.length);
  const wb = XLSX.readXlsx(EB.buildWorkbook([afterTag], ctx, {}), { index: 2 });
  if (wb.name !== '引用异常') throw new Error('缺少引用异常页');
  if (!wb.rows.some((r) => r[3] === '分类' && r[6] === '已归档')) throw new Error('引用异常页没标已归档');

  // 回导：占位行整行不导入，绝不猜成「其他」
  const plan = EB.planImport([rows[0], line], ctx, {});
  if (!plan.ok) throw new Error('回导解析失败');
  if (plan.total !== 0 || plan.records.length) throw new Error('占位行被写进账本了');
  if (plan.needsReviewCount !== 1) throw new Error('占位行没进待人工处理：' + plan.needsReviewCount);

  // 没填分类 / 账户的普通行仍然导入，但要如实报数
  const plain = [rows[0], ['2026-11-02', '09:00', '支出', 12.5, '', '', '', '普通行', 'bill_plain']];
  const p2 = EB.planImport(plain, ctx, {});
  if (p2.total !== 1 || p2.needsReviewCount) throw new Error('普通行导入被误拦');
  if (p2.defaultedCategory !== 1 || p2.defaultedAccount !== 1) throw new Error('兜底计数没报出来');
  if (p2.records[0].categoryName !== '其他') throw new Error('空分类没落到「其他」');

  // 真孤儿：连当时的名字都没有 → 空名字占位 + 自检报 MISSING
  const orphan = Object.assign({}, afterTag, { id: 'bill_orphan', category_name: '', tag_names: [''] });
  const orows = EB.buildRows([orphan], ctx, {});
  if (orows[1][4] !== EB.goneLabel('category', '')) throw new Error('真孤儿没写占位：' + orows[1][4]);
  const ock = H.checkIntegrity({
    bills: [orphan], categories: S.getCategories(), tags: S.getTags(), accounts: S.getAccounts(),
  });
  if (!ock.counts.MISSING_CATEGORY || !ock.counts.MISSING_TAG) throw new Error('真孤儿没被报成异常');
  if (ock.archivedCount !== 0 || ock.ok) throw new Error('真孤儿被当成了已归档');

  // 纯文本账本也用快照名，不写「未分类」
  const bc = BC.build([afterTag], ctx, {});
  if (bc.text.indexOf(cat.name) < 0) throw new Error('beancount 没用快照分类名');

  // 回填幂等：快照齐全后再跑一次不应再改动任何账单
  if (S.backfillRefNames() !== 0) throw new Error('backfillRefNames 不幂等');
  console.log(' ok deleted refs: snapshot frozen, export placeholder, import needs review');
});

// 1.7：真孤儿批量修复 + 本机导出文件看板 + 删除文案 / 历史名字说明。
// 构造「连当时的名字都没有」的脏账单：模拟老备份、手改过的 JSON 或外部导入。
function makeDirtyBills() {
  const accs = S.getAccounts();
  return [
    {
      id: 'bill_orphan_e', type: 'expense', amount: 1000,
      category_id: 'cat_gone', category_name: '',
      account_id: accs[0].id, account_name: accs[0].name,
      tags: ['tag_gone'], tag_names: [''],
      date: '2026-11-01', time: '12:00', note: '孤儿支出',
      source: 'manual', created_at: '2026-11-01 12:00', updated_at: '2026-11-01 12:00',
    },
    {
      id: 'bill_orphan_i', type: 'income', amount: 5000,
      category_id: 'cat_gone_i', category_name: '',
      account_id: 'acc_gone', account_name: '',
      tags: [], tag_names: [],
      date: '2026-11-02', time: '09:00', note: '孤儿收入',
      source: 'manual', created_at: '2026-11-02 09:00', updated_at: '2026-11-02 09:00',
    },
    {
      // 已归档：实体删了但名字还在，任何修复都不许碰它
      id: 'bill_archived', type: 'expense', amount: 2000,
      category_id: 'cat_gone_2', category_name: '旧分类',
      account_id: accs[0].id, account_name: accs[0].name,
      tags: [], tag_names: [],
      date: '2026-10-30', time: '08:00', note: '已归档，不该被动',
      source: 'manual', created_at: '2026-10-30 08:00', updated_at: '2026-10-30 08:00',
    },
  ];
}

step('1.7: 真孤儿批量修复——不猜、不碰归档、类型匹配、检查点可撤销', () => {
  const H = require(path.join(root, 'utils/health'));
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  const cats = S.getCategories(), accs = S.getAccounts(), tags = S.getTags();
  const catE = cats.find((c) => c.type === 'expense');
  const catI = cats.find((c) => c.type === 'income');
  const dirty = makeDirtyBills();
  wx.setStorageSync(S.K.bills, dirty);
  const ctx = { categories: cats, tags: tags, accounts: accs };

  const plan = H.orphanPlan(Object.assign({ bills: dirty }, ctx));
  if (plan.categoryCount !== 2 || plan.accountCount !== 1 || plan.tagCount !== 1) {
    throw new Error('orphanPlan 计数不对：' + JSON.stringify(plan));
  }
  if (plan.expenseCount !== 1 || plan.incomeCount !== 1 || plan.billCount !== 2) {
    throw new Error('收支拆分 / 涉及笔数不对');
  }
  if (!plan.available || !/分类 2/.test(plan.summary)) throw new Error('概要不对');

  // 一个目标都不选：只能摘掉无名字的标签，分类 / 账户绝不猜「其他」
  const none = H.applyRepair(dirty, {}, ctx, 'T');
  if (none.fixedCategory || none.fixedAccount || none.total !== 1) throw new Error('没选目标却改了分类/账户');
  if (none.bills[0].category_id !== 'cat_gone') throw new Error('无目标时分类被改写');

  // 收入分类错配给支出账单：宁可不改，也不能挂错
  const wrong = H.applyRepair(dirty, {
    expenseCategoryId: catI.id, incomeCategoryId: catE.id, accountId: accs[0].id,
  }, ctx, 'T');
  if (wrong.fixedCategory !== 0) throw new Error('收支类型不匹配的目标被接受了');

  const opts = {
    expenseCategoryId: catE.id, incomeCategoryId: catI.id,
    accountId: accs[0].id, dropOrphanTags: true,
  };
  const good = H.applyRepair(dirty, opts, ctx, 'T');
  if (good.fixedCategory !== 2 || good.fixedAccount !== 1 || good.droppedTags !== 1 || good.total !== 4) {
    throw new Error('修复计数不对：' + JSON.stringify(good));
  }
  if (good.bills[0].category_id !== catE.id || good.bills[0].category_name !== catE.name) throw new Error('支出分类没修好');
  if (good.bills[0].tags.length !== 0 || good.bills[0].tag_names.length !== 0) throw new Error('tags 与 tag_names 没同步摘掉');
  if (good.bills[1].account_id !== accs[0].id || good.bills[1].category_id !== catI.id) throw new Error('收入分类 / 账户没修好');
  if (good.bills[2] !== dirty[2]) throw new Error('已归档账单被改写了');
  if (good.bills[0].updated_at !== 'T') throw new Error('没打更新时间');

  // store 落地 + 检查点撤销整体恢复
  const before = JSON.parse(JSON.stringify(S.getBills()));
  const res = S.repairOrphans(opts);
  if (!res.ok || res.data.total !== 4) throw new Error('store 修复没落地');
  if (S.getBills().find((b) => b.id === 'bill_archived').category_name !== '旧分类') throw new Error('归档快照被动了');
  const undone = S.undoLast();
  if (!undone.ok || undone.op !== 'checkpoint') throw new Error('没记成检查点撤销');
  if (JSON.stringify(S.getBills()) !== JSON.stringify(before)) throw new Error('检查点撤销没有整体恢复账本');
  S.applySeed(DEMO.buildDemo());
  console.log(' ok orphan repair: explicit targets only, archived untouched, checkpoint undo');
});

step('1.7: 数据健康页修复弹层——选目标后才可提交，确认后落库可撤销', () => {
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  const cats = S.getCategories(), accs = S.getAccounts();
  const catE = cats.find((c) => c.type === 'expense');
  const catI = cats.find((c) => c.type === 'income');
  wx.setStorageSync(S.K.bills, makeDirtyBills());
  const h = mount('health');
  if (!h.data.orphanAvailable || !/分类 2/.test(h.data.orphanText)) throw new Error('页面没显示真孤儿概要');
  h.openRepairSheet.call(h);
  if (!h.data.repairSheet) throw new Error('修复弹层没打开');
  if (h.data.repairCanSubmit) throw new Error('没选目标就允许提交');
  if (!h.data.repairExpenseOptions.length || !h.data.repairIncomeOptions.length || !h.data.repairAccountOptions.length) {
    throw new Error('目标选项没生成');
  }
  if (!h.data.repairNeedExpense || !h.data.repairNeedIncome || !h.data.repairNeedAccount || h.data.repairTagCount !== 1) {
    throw new Error('需要修复的类别判断不对');
  }
  h.pickRepairExpense.call(h, evt({ id: catE.id }));
  h.pickRepairIncome.call(h, evt({ id: catI.id }));
  h.pickRepairAccount.call(h, evt({ id: accs[0].id }));
  if (!h.data.repairCanSubmit) throw new Error('选完目标仍不能提交');
  if (!h.data.repairPreviewRows.some((r) => r.text.indexOf(catE.name) >= 0)) throw new Error('执行预览没写目标分类名');

  const orig = wx.showModal;
  wx.showModal = (o) => { modals.push(o); if (o.success) o.success({ confirm: true }); };
  try { h.confirmRepair.call(h); } finally { wx.showModal = orig; }
  if (h.data.repairSheet) throw new Error('修复后弹层没关');
  const fixed = S.getBills();
  if (fixed.find((b) => b.id === 'bill_orphan_e').category_id !== catE.id) throw new Error('页面确认后没落库');
  if (fixed.find((b) => b.id === 'bill_archived').category_name !== '旧分类') throw new Error('页面修复碰了归档快照');
  if (!S.undoInfo().available || !/批量修复/.test(S.undoInfo().label)) throw new Error('没有可撤销的检查点');
  S.undoLast();
  S.applySeed(DEMO.buildDemo());
  console.log(' ok health repair sheet wired');
});

step('1.7: 本机导出文件白名单扫描与清理——不碰检查点/头像', () => {
  const EF = require(path.join(root, 'utils/export-files'));
  Object.keys(disk).forEach((k) => { if (k.indexOf('/tmp/分厘') === 0) delete disk[k]; });
  disk['/tmp/分厘账单_全部_20261114_120000.xlsx'] = new Uint8Array(12).buffer;
  disk['/tmp/分厘账本_beancount_20261114.txt'] = 'hello';
  disk['/tmp/fenli_checkpoint_cp_x.json'] = '{}';
  disk['/tmp/avatar.png'] = 'x';
  const fsm = wx.getFileSystemManager();
  const info = EF.scan(fsm, '/tmp');
  if (!info.available || info.count !== 2 || info.total !== 17) {
    throw new Error('扫描结果不对：' + JSON.stringify(info));
  }
  if (!info.files.every((f) => /^分厘/.test(f.name))) throw new Error('扫进了非导出文件');
  if (EF.isExportFile('fenli_checkpoint_cp_x.json') || EF.isExportFile('../evil.xlsx')) throw new Error('白名单判定有漏洞');
  const evil = EF.remove(fsm, '/tmp', [
    { name: 'fenli_checkpoint_cp_x.json' }, { name: 'avatar.png' }, { name: '../evil.txt' },
  ]);
  if (evil.removed !== 0 || evil.kept !== 3) throw new Error('伪造文件被删了');
  const out = EF.remove(fsm, '/tmp', info.files);
  if (out.removed !== 2 || out.failed !== 0) throw new Error('正常清理失败');
  if (disk['/tmp/fenli_checkpoint_cp_x.json'] === undefined || disk['/tmp/avatar.png'] === undefined) {
    throw new Error('误删了撤销检查点 / 头像');
  }
  if (EF.scan(fsm, '/tmp').count !== 0) throw new Error('清理后仍有导出文件');
  console.log(' ok export file whitelist');
});

step('1.7: 数据健康页显示导出文件并在二次确认后清理', () => {
  disk['/tmp/分厘账单_近3个月_20261114_130000.xlsx'] = new Uint8Array(8).buffer;
  const h = mount('health');
  if (!h.data.exportFileAvailable || h.data.exportFileCount !== 1) throw new Error('看板没统计到导出文件');
  if (h.data.exportFileTotal !== '8 B') throw new Error('占用显示不对：' + h.data.exportFileTotal);
  if (!h.data.exportFileRows.length) throw new Error('文件列表为空');
  const orig = wx.showModal;
  wx.showModal = (o) => { modals.push(o); if (o.success) o.success({ confirm: true }); };
  try { h.cleanExportFiles.call(h); } finally { wx.showModal = orig; }
  if (h.data.exportFileCount !== 0) throw new Error('清理后看板没刷新');
  if (disk['/tmp/fenli_checkpoint_cp_x.json'] === undefined) throw new Error('撤销检查点被误删');
  delete disk['/tmp/fenli_checkpoint_cp_x.json'];
  delete disk['/tmp/avatar.png'];
  console.log(' ok export file board + confirm cleanup');
});

step('excel: 判重分级 —— 内容相同按条数抵扣，不误吞同日多笔消费', () => {
  const head = EB.COLUMNS.map((c) => c.label);
  const line = (id) => ['2026-11-14', '12:00', '支出', 18, '餐饮', '微信', '', '便利店', id || ''];
  const ctx = {
    categories: [{ id: 'c1', name: '餐饮', type: 'expense' }],
    accounts: [{ id: 'a1', name: '微信' }], tags: [], bills: [],
  };
  const old = (id) => ({
    id: id, date: '2026-11-14', time: '12:00', type: 'expense',
    amount: 1800, note: '便利店', category_id: 'c1', account_id: 'a1',
  });
  const row = line('');

  // 本机 0 笔、文件里 2 笔完全相同：两笔都是真实消费，都要导入
  const none = EB.planImport([head, row, row], ctx, {});
  if (none.total !== 2 || none.duplicates !== 0) throw new Error('同文件内合法重复消费被误吞');

  // 本机 1 笔、文件里 2 笔：只抵扣 1 笔，第 2 笔是新增
  const one = Object.assign({}, ctx, { bills: [old('old1')] });
  const p1 = EB.planImport([head, row, row], one, {});
  if (p1.total !== 1 || p1.duplicates !== 1) throw new Error('按条数抵扣不对：' + p1.total + '/' + p1.duplicates);
  if (p1.duplicateReasons.content !== 1) throw new Error('重复原因没归到内容相同');
  if (p1.possibleKept !== 1) throw new Error('疑似但保留的笔数没报出来');

  // 本机 2 笔、文件里 3 笔：跳 2 导 1
  const two = Object.assign({}, ctx, { bills: [old('old1'), old('old2')] });
  const p2 = EB.planImport([head, row, row, row], two, {});
  if (p2.total !== 1 || p2.duplicates !== 2) throw new Error('多笔抵扣不对：' + p2.total + '/' + p2.duplicates);

  // 稳定 ID 命中：精确跳过；ID 相同但内容不同要报冲突，不覆盖已有账单
  const withId = Object.assign({}, ctx, { bills: [Object.assign(old('bill_x'), {
    date: '2020-01-01', time: '08:00', amount: 100, note: '完全不同',
  })] });
  const p3 = EB.planImport([head, line('bill_x')], withId, {});
  if (p3.total !== 0 || p3.duplicateReasons.id !== 1) throw new Error('记录ID 精确判重不对');
  if (p3.conflictCount !== 1 || p3.conflicts[0].row !== 2) throw new Error('ID 相同内容不同没报冲突');
  if (!p3.duplicateRows.length || p3.duplicateRows[0].reason !== '记录ID') throw new Error('重复明细没生成');

  // 三种策略 + 旧参数兼容
  const off = EB.planImport([head, line('bill_x')], withId, { duplicateMode: 'off' });
  if (off.total !== 1 || off.duplicates !== 0) throw new Error('全部导入策略没生效');
  const idOnly = EB.planImport([head, row, row], one, { duplicateMode: 'id' });
  if (idOnly.total !== 2 || idOnly.duplicates !== 0) throw new Error('仅按ID 策略没生效');
  const legacy = EB.planImport([head, line('bill_x')], withId, { skipDuplicates: false });
  if (legacy.total !== 1) throw new Error('旧参数 skipDuplicates:false 不兼容');
  console.log(' ok tiered dedupe: multiset content match, 3 modes, conflict report');
});

step('excel: 0 可导入时给结论、原因分布、明细与一键切换策略', () => {
  S.applySeed(DEMO.buildDemo());
  const ctx = { categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags(), bills: S.getBills() };
  const rows = [EB.COLUMNS.map((c) => c.label)].concat(S.getBills().slice(0, 3).map((b) => [
    b.date, b.time || '', b.type === 'income' ? '收入' : '支出', b.amount / 100,
    (ctx.categories.find((c) => c.id === b.category_id) || {}).name || '餐饮',
    (ctx.accounts.find((a) => a.id === b.account_id) || {}).name || '微信',
    '', b.note || '', b.id,
  ]));
  disk['/tmp/import-all-dup.xlsx'] = XLSX.buildXlsx([{ name: '账单', rows: rows }]).buffer;
  chosenFile = { path: '/tmp/import-all-dup.xlsx', name: '账单.xlsx' };
  const m = mount('data-management');
  m.importExcel.call(m);
  if (!m.data.importSheet) throw new Error('预览没弹出');
  if (m.data.importValid !== 0 || m.data.importDup !== 3) {
    throw new Error('重复统计不对：' + m.data.importValid + '/' + m.data.importDup);
  }
  if (!/按记录ID 3 笔/.test(m.data.importDupReasonText)) throw new Error('重复原因没写清：' + m.data.importDupReasonText);
  if (!/没有新增记录/.test(m.data.importZeroText)) throw new Error('0 笔时没解释');
  if (m.data.importDupRowCount !== 3 || m.data.importDupRows.length !== 3) throw new Error('重复明细不对');
  m.toggleImportDupRows.call(m);
  if (!m.data.importDupOpen) throw new Error('明细没展开');

  // 0 笔时点击按钮要弹结论，确认后一键切到「全部导入」并能真正写入
  const n0 = modals.length;
  const oldShow = wx.showModal;
  wx.showModal = (o) => { modals.push(o); if (o.success) o.success({ confirm: true }); };
  const beforeBills = S.getBills().length;
  m.doImport.call(m);
  wx.showModal = oldShow;
  if (modals.length !== n0 + 1 || !/没有新增记录/.test(String(modals[n0].title))) {
    throw new Error('0 笔点导入没有明确反馈');
  }
  if (m.data.importDupMode !== 'off' || m.data.importValid !== 3) throw new Error('一键切换全部导入没生效');
  withConfirm(() => m.doImport.call(m));
  if (S.getBills().length !== beforeBills + 3) throw new Error('全部导入没写库');
  S.applySeed(DEMO.buildDemo());
  console.log(' ok zero-import explained, reasons + rows + mode switch');
});

step('1.7: 删除文案、说明页新章节、导出筛选不残留（静态护栏）', () => {
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const cat = read('pages/categories/categories.js'), tag = read('pages/tags/tags.js');
  if (!/归档并删除这个分类/.test(cat) || !/归档并删除/.test(tag)) throw new Error('删除确认框没改成「归档并删除」');
  if (!/仍按原分类显示/.test(cat) || !/仍按原标签显示/.test(tag)) throw new Error('没说明历史仍按原名显示');
  const guide = read('pages/guide/guide.js');
  if (!/key: 'refs'/.test(guide)) throw new Error('说明页缺少历史名字章节');
  // 代码实际行为：实体还在时按 id 显示新名，删除才用快照。说明必须如实，不能反过来写。
  if (!/改名会改变历史账单的显示名/.test(guide) || !/别名解析/.test(guide)) throw new Error('改名语义说明不对');
  const health = read('pages/health/health.js');
  if (!/guide\?key=refs/.test(health)) throw new Error('数据健康页没有说明页入口');
  const mine = read('pages/data-management/data-management.js');
  const close = mine.slice(mine.indexOf('closeExport() {'), mine.indexOf('pickExportRange('));
  if (!/resetExportFilters\(\)/.test(close)) throw new Error('关闭导出弹层仍残留筛选条件');
  const done = mine.slice(mine.indexOf('closeDone() {'), mine.indexOf('// 下面两个方法都直接由按钮 tap 调用'));
  if (!/resetExportFilters\(\)/.test(done)) throw new Error('导出完成后仍残留筛选条件');
  if (/icon: '📦'/.test(mine)) throw new Error('导入自动建分类又用回了 emoji');
  const g = mount('guide', { key: 'refs' });
  const open = g.data.sections.find((s) => s.key === 'refs');
  if (!open || !open.isOpen) throw new Error('guide ?key=refs 没展开新章节');
  if (g.data.sections.length !== 9) throw new Error('说明页章节数不对：' + g.data.sections.length);
  console.log(' ok copy, guide section, filter reset guards');
});

// 1.7.2：Excel 导入的日期时间格式 → 账单格式。历史上导入只写裸 HH:MM，
// 而账单页用 F.toDate('09:51') 得到 Invalid Date，界面显示 NaN:NaN。
step('1.7.2: 时间口径 —— 各种 Excel 日期 / 时间写法统一归一', () => {
  const clocks = [
    ['09:51', '09:51'], ['9:5', '09:05'], ['09:51:30', '09:51'],
    ['2026-11-14 09:51:37', '09:51'], ['2026-11-14T09:51:00', '09:51'],
    ['2026/11/14 9:51', '09:51'], ['0.4909722222222222', '11:47'],
    [0.4909722222222222, '11:47'], [46340.4909722222, '11:47'],
    ['上午 9:51', '09:51'], ['下午 3:20', '15:20'], ['9:51 PM', '21:51'],
    ['09时51分', '09:51'], ['0951', '09:51'], ['０９：５１', '09:51'],
    ["'09:51'", '09:51'], ['NaN:NaN', ''], ['', ''],
  ];
  clocks.forEach(function (c) {
    const got = BT.clockOf(c[0]);
    if (got !== c[1]) throw new Error('clockOf ' + JSON.stringify(c[0]) + ' = ' + JSON.stringify(got) + ', 期望 ' + JSON.stringify(c[1]));
  });
  const dates = [
    ['2026-11-14', '2026-11-14'], ['2026/11/14', '2026-11-14'],
    ['2026年11月14日', '2026-11-14'], ['11/14/2026', '2026-11-14'],
    ['14/11/2026', '2026-11-14'], ['20261114', '2026-11-14'],
    [20261114, '2026-11-14'],
    [46340, '2026-11-14'], [46340.4909722222, '2026-11-14'],
    ['2026-11-14T09:51:00', '2026-11-14'], ["'2026-11-14'", '2026-11-14'],
    ['2026-13-99', ''], ['看不懂', ''],
  ];
  dates.forEach(function (d) {
    const got = EB.parseDateCell(d[0]);
    if (got !== d[1]) throw new Error('parseDateCell ' + JSON.stringify(d[0]) + ' = ' + JSON.stringify(got) + ', 期望 ' + JSON.stringify(d[1]));
  });
  // 带小数的日期序列号只能取整数天，否则 WPS 编辑过的「日期+时间」会偏一天
  if (EB.serialToDate(46340.9) !== '2026-11-14') throw new Error('日期序列号小数把日期推到了第二天');
  if (EB.parseTimeCell('2026-11-14 09:51:00') !== '09:51') throw new Error('parseTimeCell 没跟 clockOf 同口径');
  if (BT.stampOf('2026-11-14', '09:51') !== '2026-11-14 09:51:00') throw new Error('stampOf 不是完整时间戳');
  if (!BT.isFullStamp('2026-11-14 09:51:37') || BT.isFullStamp('09:51')) throw new Error('isFullStamp 判定不对');
  console.log(' ok bill-time: 18 clock forms, 12 date forms, serial with fraction');
});

step('1.7.2: Excel 导入 → 写库 → 账单展示全链路不再 NaN:NaN', () => {
  S.applySeed(DEMO.buildDemo());
  const cats = S.getCategories(), accs = S.getAccounts(), tags = S.getTags();
  const ctx = { categories: cats, accounts: accs, tags: tags, bills: S.getBills() };
  const catName = cats.find((c) => c.type === 'expense').name;
  const accName = accs[0].name;
  const head = EB.COLUMNS.map((c) => c.label);
  const rows = [head,
    ['2026-11-14', '09:51', '支出', 36, catName, accName, '', '医疗111', ''],
    ['2026/11/13', '下午 3:20', '支出', 6, catName, accName, '', '公共交通', ''],
    ['20261112', '０９：５１', '支出', 2, catName, accName, '', '公交', ''],
    [46340, '46340.4909722222', '支出', 4.88, catName, accName, '', '赖记包子', ''],
  ];
  const plan = EB.planImport(rows, ctx, {});
  if (!plan.ok || plan.total !== 4) throw new Error('混合格式没解析成功：' + JSON.stringify(plan.invalid));
  if (plan.records.some((r) => !/^\d{2}:\d{2}$/.test(r.time))) throw new Error('导入计划里的时间不是 HH:MM');
  const payloads = EB.toBills(plan.records, ctx);
  if (payloads.some((b) => !BT.isFullStamp(b.time))) throw new Error('写库 time 不是完整时间戳');

  const before = S.getBills().length;
  S.addBills(payloads);
  const added = S.getBills().slice(before);
  if (added.length !== 4 || added.some((b) => !BT.isFullStamp(b.time))) throw new Error('addBills 没写完整时间戳');
  const dec = AN.decorate(added, cats, tags, accs);
  if (dec.some((b) => /NaN/.test(b.timeText))) throw new Error('账单页仍然显示 NaN:NaN');
  if (dec[0].timeText !== '09:51' || dec[1].timeText !== '15:20') throw new Error('展示时钟不对：' + dec.map((b) => b.timeText).join(','));

  // 导出的时间列只写 HH:MM（文本格式），且回导时内容判重能跨「完整戳 / HH:MM」命中
  const bytes = EB.buildWorkbook(added, ctx, {});
  const back = XLSX.readXlsx(bytes).rows;
  const byNote = {};
  back.slice(1).forEach(function (r) { byNote[r[7]] = r; });
  if (byNote['医疗111'][1] !== '09:51' || byNote['公共交通'][1] !== '15:20'
    || byNote['公交'][1] !== '09:51' || byNote['赖记包子'][1] !== '11:47') {
    throw new Error('导出时间列不是 HH:MM：' + JSON.stringify(back.slice(1).map((r) => r[1])));
  }
  const noIdRows = [head].concat(back.slice(1).map(function (r) {
    const out = EB.COLUMNS.map(function (c, i) { return r[i] == null ? '' : r[i]; });
    out[8] = ''; // 去掉记录ID，逼着走内容键判重
    return out;
  }));
  const again = EB.planImport(noIdRows, { categories: cats, accounts: accs, tags: tags, bills: S.getBills() }, {});
  if (again.duplicates !== 4) throw new Error('内容键跨时间格式没命中：' + again.duplicates + '/4');
  S.applySeed(DEMO.buildDemo());
  console.log(' ok import chain: mixed formats -> full stamp -> 09:51, export HH:MM, reimport dedupe');
});

step('1.7.2: 历史脏 time 迁移、所有写入口收口、编辑表单与页面接线', () => {
  S.applySeed(DEMO.buildDemo());
  const cats = S.getCategories(), accs = S.getAccounts(), tags = S.getTags();
  const base = {
    type: 'expense', amount: 100, category_id: cats[0].id, account_id: accs[0].id,
    tags: [], date: '2026-11-14', note: '脏数据', source: 'import',
    created_at: '2026-11-14 09:51:00', updated_at: '2026-11-14 09:51:00',
  };
  const dirty = [
    Object.assign({}, base, { id: 'dirty_hhmm', time: '09:51' }),
    Object.assign({}, base, { id: 'dirty_nan', time: 'NaN:NaN' }),
    Object.assign({}, base, { id: 'dirty_empty', time: '' }),
    Object.assign({}, base, { id: 'clean_full', time: '2026-11-14 20:39:12' }),
  ];
  wx.setStorageSync(S.K.bills, dirty);
  // 即使还没迁移，展示层也必须给出可读时钟，绝不出现 NaN:NaN
  const dec0 = AN.decorate(dirty, cats, tags, accs);
  if (dec0.some((b) => /NaN/.test(b.timeText)) || dec0[0].timeText !== '09:51') throw new Error('迁移前展示层仍有 NaN:NaN');

  const changed = S.migrateBillTimes();
  if (changed !== 3) throw new Error('迁移笔数不对：' + changed);
  const after = S.getBills();
  const get = (id) => after.find((b) => b.id === id);
  if (get('dirty_hhmm').time !== '2026-11-14 09:51:00') throw new Error('裸 HH:MM 没补齐');
  if (get('dirty_nan').time !== '2026-11-14 12:00:00' || get('dirty_empty').time !== '2026-11-14 12:00:00') throw new Error('非法 / 空 time 没兜底');
  if (get('clean_full').time !== '2026-11-14 20:39:12') throw new Error('合法完整戳的秒被改写了');
  if (S.migrateBillTimes() !== 0) throw new Error('迁移不幂等');

  // addBill / updateBill 都收口；只改日期时 time 里的日期要跟着走
  const b = S.addBill({
    type: 'expense', amount: 100, category_id: cats[0].id, account_id: accs[0].id,
    date: '2026-11-14', time: '09:51', note: '收口',
  });
  if (b.time !== '2026-11-14 09:51:00') throw new Error('addBill 没归一 time');
  S.updateBill(b.id, { date: '2026-11-15' });
  const edited = S.getBills().find((x) => x.id === b.id);
  if (edited.time !== '2026-11-15 09:51:00') throw new Error('只改日期后 time 仍留旧日期：' + edited.time);
  const form = BE.formOf(edited, { categories: cats, accounts: accs, tags: tags });
  if (form.time !== '09:51') throw new Error('编辑表单时间不是 HH:MM');

  const billsSrc = fs.readFileSync(path.join(root, 'pages/bills/bills.js'), 'utf8');
  if (!/onShow\(\)[\s\S]{0,220}S\.migrateBillTimes\(\)/.test(billsSrc)) throw new Error('账单页 onShow 没接迁移');
  const storeSrc = fs.readFileSync(path.join(root, 'utils/store.js'), 'utf8');
  if (!/migrateBillTimes,/.test(storeSrc) || !/BT\.normalize\(payload\.time/.test(storeSrc)) throw new Error('store 没导出迁移或没在 buildBill 收口');
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  console.log(' ok legacy repair: migrate 3, idempotent, all write paths + edit form normalized');
});

// 1.7.3：Excel 里「10 点」写成 10.00（输入法把冒号敲成点、或单元格是数值格式），
// 过去落进 clockOf 的 1..1000 解析空洞返回空串，导入层静默补 12:00，
// 用户看到的就是「明明填的 10 点，导入后变成 12 点」。
step('1.7.3: 点号 / 纯整点时间不再被静默改成 12:00', () => {
  const dotClocks = [
    ['10.00', '10:00'], ['10.0', '10:00'], [10, '10:00'], ['9.05', '09:05'],
    ['21.35', '21:35'], ['10.30', '10:30'], ['23.59', '23:59'], ['12.00', '12:00'],
    ['1.00', '01:00'], ['24.00', '00:00'], ['10.75', ''],
    // 既有的 Excel 时间小数 / 日期序列号 / 中文写法不能被点号规则挤掉
    ['0.4166666666666667', '10:00'], [0.4166666666666667, '10:00'],
    [46340.4909722222, '11:47'], [46340, ''], ['0951', '09:51'], ['10点', '10:00'],
  ];
  dotClocks.forEach(function (c) {
    const got = BT.clockOf(c[0]);
    if (got !== c[1]) throw new Error('clockOf ' + JSON.stringify(c[0]) + ' = ' + JSON.stringify(got) + ', 期望 ' + JSON.stringify(c[1]));
  });

  S.applySeed(DEMO.buildDemo());
  const cats = S.getCategories(), accs = S.getAccounts(), tags = S.getTags();
  const catName = cats.find((c) => c.type === 'expense').name;
  const accName = accs[0].name;
  const ctx = { categories: cats, accounts: accs, tags: tags, bills: [] };
  const head = EB.COLUMNS.map((c) => c.label);
  const rows = [head, ['2026-11-15', '10.00', '支出', 10, catName, accName, '', '早餐包子', '']];

  const plan = EB.planImport(rows, ctx, {});
  if (!plan.ok || plan.total !== 1) throw new Error('10.00 这一行没被导入');
  if (plan.records[0].time !== '10:00') throw new Error('计划里的时间仍是 ' + plan.records[0].time);
  if (plan.timeUnknownCount || plan.timeBlank) throw new Error('10.00 不该报时间异常');
  const payloads = EB.toBills(plan.records, ctx);
  if (payloads[0].time !== '2026-11-15 10:00:00') throw new Error('写库不是 10:00:00：' + payloads[0].time);
  const dec = AN.decorate(payloads, cats, tags, accs);
  if (dec[0].timeText !== '10:00') throw new Error('界面显示 ' + dec[0].timeText + '，期望 10:00');

  // 导出时间列写 10:00；去掉记录ID 回导时内容键仍能命中（时间口径一致）
  const back = XLSX.readXlsx(EB.buildWorkbook(payloads, ctx, {})).rows;
  if (back[1][1] !== '10:00') throw new Error('导出时间列不是 10:00：' + back[1][1]);
  const noId = EB.COLUMNS.map((c, i) => back[1][i] == null ? '' : back[1][i]);
  noId[8] = '';
  const again = EB.planImport([head, noId], { categories: cats, accounts: accs, tags: tags, bills: payloads }, {});
  if (again.duplicates !== 1) throw new Error('10:00 回导没判重：' + again.duplicates);
  S.applySeed(DEMO.buildDemo());
  console.log(' ok dot clock: 10.00 -> plan 10:00 -> stored 10:00:00 -> UI 10:00 -> export 10:00 -> dedupe');
});

step('1.7.3: 时间兜底显性化，12:00 旧记录给出疑似提示', () => {
  S.applySeed(DEMO.buildDemo());
  const cats = S.getCategories(), accs = S.getAccounts(), tags = S.getTags();
  const catName = cats.find((c) => c.type === 'expense').name;
  const accName = accs[0].name;
  const ctx = { categories: cats, accounts: accs, tags: tags, bills: [] };
  const head = EB.COLUMNS.map((c) => c.label);

  // 填了但看不懂 + 完全没填：都要在预览里说出来，不能只静默写 12:00
  const plan = EB.planImport([head,
    ['2026-11-15', '十点钟', '支出', 10, catName, accName, '', '早餐包子', ''],
    ['2026-11-15', '', '支出', 20, catName, accName, '', '午饭', ''],
  ], ctx, {});
  if (plan.timeUnknownCount !== 1 || plan.timeUnknownRows[0].value !== '十点钟') throw new Error('没记下看不懂的时间与原值');
  if (plan.timeBlank !== 1) throw new Error('没统计空时间');
  if (plan.records[0].time !== '12:00') throw new Error('兜底口径变了');
  const m = mount('data-management');
  m.showImportPlan.call(m, plan, '账单.xlsx');
  if (!/第 2 行/.test(m.data.importTimeText) || !/十点钟/.test(m.data.importTimeText)
    || !/12:00/.test(m.data.importTimeText)) throw new Error('预览没提示看不懂的时间：' + m.data.importTimeText);
  if (!/1 行没填时间/.test(m.data.importTimeText)) throw new Error('预览没提示空时间');

  // 旧版按 12:00 写坏的账本：修好写法后重导会多出一笔，必须提醒先删旧记录
  const old = [{
    id: 'old-noon', date: '2026-11-15', time: '2026-11-15 12:00:00',
    type: 'expense', amount: 1000, category_id: cats.find((c) => c.type === 'expense').id,
    account_id: accs[0].id, note: '早餐包子',
  }];
  const newRow = [head, ['2026-11-15', '10.00', '支出', 10, catName, accName, '', '早餐包子', '']];
  const p2 = EB.planImport(newRow, Object.assign({}, ctx, { bills: old }), {});
  if (p2.timeSuspectCount !== 1 || p2.timeSuspects[0].clock !== '10:00') throw new Error('没识别疑似 12:00 旧记录');
  if (EB.planImport(newRow, ctx, {}).timeSuspectCount) throw new Error('空账本误报疑似旧记录');
  const m2 = mount('data-management');
  m2.showImportPlan.call(m2, p2, '账单.xlsx');
  if (!/12:00/.test(m2.data.importTimeSuspectText) || !/删除/.test(m2.data.importTimeSuspectText)) {
    throw new Error('预览没提示先删旧记录：' + m2.data.importTimeSuspectText);
  }

  // 页面与说明页接线
  const wxml = fs.readFileSync(path.join(root, 'pages/data-management/data-management.wxml'), 'utf8');
  if (!/importTimeText/.test(wxml) || !/importTimeSuspectText/.test(wxml)) throw new Error('预览页没渲染时间提示');
  const ebSrc = fs.readFileSync(path.join(root, 'utils/excel-bills.js'), 'utf8');
  if (!/点号写法 10\.00/.test(ebSrc)) throw new Error('导出说明页没写点号写法');
  S.applySeed(DEMO.buildDemo());
  console.log(' ok time fallback: explicit row/value warning, blank count, noon-duplicate suspect, UI + intro wired');
});

// 1.7.5：全项目审视后修的一批确定性缺陷。
step('1.7.5: 编辑确认层字段、金额边界、英文收支值、交易单号归一', () => {
  const wxml = fs.readFileSync(path.join(root, 'pages/bills/bills.wxml'), 'utf8');
  if (/\{\{\s*editConfirm\./.test(wxml)) throw new Error('确认层仍把布尔开关 editConfirm 当对象取字段');
  if (!/editConfirmData\.amountText/.test(wxml)) throw new Error('确认层没引用展示对象');

  const bills = [{ id: 'a', date: '2026-11-14', time: '2026-11-14 10:00:00', type: 'expense',
    amount: 1000, category_id: 'c', account_id: 'a', tags: [], note: 'x' }];
  [' ', '　', '¥', '元', ',', '  ¥  '].forEach(function (v) {
    if (EB.filterExportBills(bills, { maxAmount: v }).length !== 1) {
      throw new Error('空白/货币符号被当成 0 元上限：' + JSON.stringify(v));
    }
  });
  if (EB.filterExportBills(bills, { maxAmount: '0' }).length !== 0) throw new Error('用户明确填 0 应该生效');
  ['INCOME', 'Income', 'income', 'credit'].forEach(function (v) {
    if (EB.parseType(v) !== 'income') throw new Error('英文收入值判成支出：' + v);
  });
  if (EB.parseType('支出') !== 'expense' || EB.parseType('收入') !== 'income') throw new Error('中文收支值回归');

  // 本机 note 里是带字母前缀的完整单号，导入「交易单号」列同一串：必须判重
  const keys = EB.tradeNoKeys('XP2526111112004692646850043');
  if (keys.indexOf('2526111112004692646850043') < 0) throw new Error('单号没归一出数字片段');
  const head = EB.COLUMNS.map((c) => c.label).concat(['交易单号']);
  const ctx = {
    categories: [{ id: 'c', name: '餐饮', type: 'expense' }],
    accounts: [{ id: 'a', name: '微信' }], tags: [],
    bills: [{ id: 'old', date: '2026-11-01', time: '2026-11-01 09:00:00', type: 'expense',
      amount: 999, category_id: 'c', account_id: 'a', tags: [],
      note: '商户单号 XP2526111112004692646850043' }],
  };
  const row = ['2026-11-14', '10:00', '支出', 10, '餐饮', '微信', '', '早餐', '', 'XP2526111112004692646850043'];
  const p = EB.planImport([head, row], ctx, {});
  if (p.duplicates !== 1 || (p.duplicateReasons || {}).tradeNo !== 1) {
    throw new Error('带字母前缀的交易单号没判重：' + JSON.stringify(p.duplicateReasons));
  }
  console.log(' ok confirm refs, amount bounds, income values, tradeNo normalization');
});

step('1.7.5: 完整性检查排除转账分类占位，配对校验补齐四项', () => {
  const H = require(path.join(root, 'utils/health'));
  const mk = (o) => Object.assign({
    id: 'x', pair_id: 'pp', transfer_side: 'out', date: '2026-11-14',
    time: '2026-11-14 10:00:00', type: 'expense', amount: 1000,
    category_id: '', account_id: 'a1', tags: [], note: '',
  }, o || {});
  const out = mk({ id: 'p1' });
  const inc = mk({ id: 'p2', transfer_side: 'in', type: 'income', account_id: 'a2' });
  const ctx = { bills: [out, inc], categories: [{ id: 'c', name: '餐饮', type: 'expense' }],
    accounts: [{ id: 'a1', name: '微信' }, { id: 'a2', name: '支付宝' }],
    tags: [], budgets: [], recurring: [] };
  if (H.checkIntegrity(ctx).counts.MISSING_CATEGORY) throw new Error('转账账单的分类占位仍被误报');
  if (H.orphanPlan(ctx).total !== 0) throw new Error('转账账单仍进了真孤儿清单');
  if (H.applyRepair([out, inc], { expenseCategoryId: 'c', accountId: 'a1' }, ctx).changedBills) {
    throw new Error('批量修复改写了转账账单');
  }
  // 普通账单的真孤儿仍要能查、能修
  const orphan = mk({ id: 'p3', pair_id: '', category_id: 'gone', account_id: 'a1' });
  const ctx2 = Object.assign({}, ctx, { bills: [orphan] });
  if (!H.checkIntegrity(ctx2).counts.MISSING_CATEGORY) throw new Error('普通账单的真孤儿被误跳过');
  if (!H.orphanPlan(ctx2).categoryCount) throw new Error('普通账单没进孤儿清单');

  const pairs = [
    ['同向', Object.assign({}, inc, { type: 'expense' })],
    ['跨日', Object.assign({}, inc, { date: '2026-11-15' })],
    ['同账户', Object.assign({}, inc, { account_id: 'a1' })],
    ['同方向标记', Object.assign({}, inc, { transfer_side: 'out' })],
  ];
  pairs.forEach(function (x) {
    const r = H.checkIntegrity(Object.assign({}, ctx, { bills: [out, x[1]] }));
    if (!r.counts.BROKEN_PAIR) throw new Error('坏配对漏报：' + x[0]);
  });
  console.log(' ok transfer placeholder excluded, 4 broken-pair shapes detected');
});

step('1.7.5: 编辑不丢已删除标签、写失败不落半套数据、撤销不假成功', () => {
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  const cats = S.getCategories(), accs = S.getAccounts();
  const cat = cats.find((c) => c.type === 'expense'), acc = accs[0];
  const tag = S.getTags().find((t) => t.type === 'expense');
  const b = S.addBill({ type: 'expense', amount: 1000, category_id: cat.id, account_id: acc.id,
    tags: [], date: '2026-11-14', time: '09:51', note: '带已删除标签' });
  // 模拟删除标签后的归档产物：tags 里还留 id，tag_names 冻结了当时的名字
  const goneId = 'tag_gone_x';
  S.updateBill(b.id, { tags: [] });
  const bills = S.getBills();
  const hit = bills.find((x) => x.id === b.id);
  hit.tags = [tag.id, goneId];
  hit.tag_names = [tag.name, '聚餐AA'];
  mem[S.K.bills] = bills;

  const ctx = { categories: cats, accounts: accs, tags: S.getTags() };
  const form = BE.formOf(hit, ctx);
  if (form.tagIds.indexOf(goneId) < 0) throw new Error('编辑表单丢掉了已删除标签');
  if (!form.tags.some((t) => t.id === goneId && t.selected && t.missing)) throw new Error('没给已删除标签补占位');
  const patch = BE.buildPatch(form).patch;
  if (!S.updateBill(b.id, Object.assign({}, patch, { note: '只改备注' })).ok) throw new Error('编辑保存失败');
  const after = S.getBills().find((x) => x.id === b.id);
  if (after.tag_names[1] !== '聚餐AA' || after.tags.indexOf(goneId) < 0) {
    throw new Error('只改备注抹掉了已删除标签的历史名字：' + JSON.stringify(after.tag_names));
  }

  // 写账单失败：不落库、不记 undo、周期模板不推进
  const orig = global.wx.setStorageSync;
  global.wx.setStorageSync = function (k, v) {
    if (k === S.K.bills) throw new Error('quota exceeded');
    mem[k] = v;
  };
  try {
    const n = S.getBills().length, u = S.getUndo().length;
    if (S.addBill({ type: 'expense', amount: 100, category_id: cat.id, account_id: acc.id,
      tags: [], date: '2026-11-14', time: '09:51', note: '写失败' }) !== null) throw new Error('addBill 写失败仍返回账单');
    if (S.getBills().length !== n || S.getUndo().length !== u) throw new Error('写失败仍改了账本或 undo 日志');
    if (S.addBills([{ type: 'expense', amount: 100, category_id: cat.id, account_id: acc.id,
      tags: [], date: '2026-11-14', time: '09:51', note: '' }]).ok) {
      throw new Error('addBills 写失败仍报 ok');
    }
    S.setRecurring([{ id: 'r1', name: '房租', amount: 1000, category_id: cat.id, account_id: acc.id,
      type: 'expense', cycle: 'monthly', day: 1, interval: 1, enabled: true, last_generated: '2026-10-01' }]);
    const beforeTpl = JSON.stringify(S.getRecurring());
    const r = S.generateRecurring({
      payloads: [{ type: 'expense', amount: 1000, category_id: cat.id, account_id: acc.id,
        tags: [], date: '2026-11-01', time: '09:00', note: '房租' }],
      nextList: [{ id: 'r1', last_generated: '2026-11-01' }],
    });
    if (r.ok) throw new Error('generateRecurring 写失败仍报成功');
    if (JSON.stringify(S.getRecurring()) !== beforeTpl) throw new Error('写失败仍推进了周期模板');
    if (S.getBills().length !== n) throw new Error('写失败留下了补记账单');
  } finally {
    global.wx.setStorageSync = orig;
  }

  // addBills 的账单被外部删掉后撤销：不能「成功」地什么都没恢复还把日志弹掉
  S.clearUndo();
  const res = S.addBills([{ type: 'expense', amount: 200, category_id: cat.id, account_id: acc.id,
    tags: [], date: '2026-11-14', time: '09:51', note: '待撤销' }]);
  const addedId = res.data[0].id;
  mem[S.K.bills] = S.getBills().filter((x) => x.id !== addedId);
  const undo = S.undoLast();
  if (undo.ok || undo.error !== 'UNDO_FAILED') throw new Error('removeBillsRaw 仍恒真，撤销假成功');
  if (S.getUndo().length !== 1) throw new Error('失败的撤销把日志弹掉了');
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  console.log(' ok archived tag kept, write failures atomic, undo no false success');
});

step('1.7.6: 删除 / 转账 / 归档 / 恢复写失败不再假成功', () => {
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  const cats = S.getCategories(), accs = S.getAccounts();
  const ec = cats.find((c) => c.type === 'expense'), ic = cats.find((c) => c.type === 'income');
  const orig = global.wx.setStorageSync;
  const withFail = (keys, fn) => {
    global.wx.setStorageSync = function (k, v) {
      if (keys.indexOf(k) >= 0) throw new Error('quota exceeded');
      mem[k] = v;
    };
    try { return fn(); } finally { global.wx.setStorageSync = orig; }
  };

  // 单笔删除：写失败必须如实返回 WRITE_FAILED，账单还在、undo 不新增
  const b = S.addBill({ type: 'expense', amount: 300, category_id: ec.id, account_id: accs[0].id,
    tags: [], date: '2026-11-14', time: '09:51', note: '删除写失败' });
  const u = S.getUndo().length;
  const r1 = withFail([S.K.bills], () => S.removeBill(b.id));
  if (r1.ok || r1.error !== 'WRITE_FAILED') throw new Error('removeBill 写失败仍报成功');
  if (!S.getBills().some((x) => x.id === b.id)) throw new Error('removeBill 写失败却删掉了账单');
  if (S.getUndo().length !== u) throw new Error('removeBill 写失败仍记了 undo');

  // 撤销写失败：返回 UNDO_FAILED，日志保留以便重试
  const r2 = withFail([S.K.bills], () => S.undoLast());
  if (r2.ok || r2.error !== 'UNDO_FAILED') throw new Error('undoLast 写失败仍报成功');
  if (!S.getBills().some((x) => x.id === b.id)) throw new Error('撤销写失败却改了账单');
  if (S.getUndo().length !== u) throw new Error('撤销写失败把日志弹掉了');

  // 转账整对删除：写失败不能报成功，也不能留下检查点日志
  const pair = S.addTransferPair({ amount: 500, from_account_id: accs[0].id, to_account_id: accs[1].id,
    expense_category_id: ec.id, income_category_id: ic.id, date: '2026-11-14', time: '09:51', note: '转账写失败' });
  const pairCount = S.getBills().length, pairUndo = S.getUndo().length;
  const r3 = withFail([S.K.bills], () => S.removeTransferPair(pair.pair_id));
  if (r3.ok || r3.error !== 'WRITE_FAILED') throw new Error('removeTransferPair 写失败仍报成功');
  if (S.getBills().length !== pairCount) throw new Error('转账删除写失败却改了账单');
  if (S.getUndo().length !== pairUndo) throw new Error('转账删除写失败留下了假撤销日志');

  // 分类 / 标签 / 账户的归档删除：写失败返回 WRITE_FAILED 且实体还在
  const tag = S.addTag({ name: '写失败标签' + Date.now(), type: 'expense' });
  const tagUndo = S.getUndo().length;
  const r4 = withFail([S.K.tags], () => S.removeTag(tag.data.id));
  if (r4.ok || r4.error !== 'WRITE_FAILED') throw new Error('removeTag 写失败仍报成功');
  if (!S.getTags().some((x) => x.id === tag.data.id)) throw new Error('removeTag 写失败却删掉了标签');
  if (S.getUndo().length !== tagUndo) throw new Error('removeTag 写失败留下了假撤销日志');

  // 预算写失败：返回错误对象且不留下假撤销日志
  const budgetUndo = S.getUndo().length;
  const rb = withFail([S.K.budgets], () => S.setBudget('2026-11', 1000, {}));
  if (!rb || !rb.error) throw new Error('setBudget 写失败仍报成功');
  if (S.getUndo().length !== budgetUndo) throw new Error('setBudget 写失败留下了假撤销日志');

  // JSON 恢复：中途写失败要整体回滚，不能落半套账本
  const beforeNote = S.getBills()[0].note;
  const payload = JSON.parse(S.exportAll());
  payload.bills[0].note = 'ROLLBACK-CHECK';
  const r5 = withFail([S.K.meta], () => S.importAll(JSON.stringify(payload)));
  if (r5.ok || r5.error !== 'WRITE_FAILED') throw new Error('importAll 写失败仍报成功');
  if (S.getBills()[0].note !== beforeNote) throw new Error('importAll 写失败后账单没有回滚');

  // 示例账本：同样整体回滚
  const seedCount = S.getBills().length;
  const r6 = withFail([S.K.meta], () => S.applySeed(DEMO.buildDemo()));
  if (!r6 || r6.ok) throw new Error('applySeed 写失败仍报成功');
  if (S.getBills().length !== seedCount) throw new Error('applySeed 写失败后账本没有回滚');

  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  console.log(' ok delete / transfer / archive / restore write failures are atomic');
});

step('1.7.5: 账号切换写 state 失败时回滚活跃账本', () => {
  const I = require(path.join(root, 'utils/identity'));
  S.applySeed(DEMO.buildDemo());
  delete mem['fenli.v1.identity'];
  Object.keys(mem).forEach((k) => { if (k.indexOf('fenli.v1.profile.') === 0) delete mem[k]; });
  I.init();
  if (!I.login({ nickName: '甲', avatarUrl: '' }).ok) throw new Error('建 A 失败');
  const A = I.activeId();
  if (!I.login({ nickName: '乙', avatarUrl: '' }).ok) throw new Error('建 B 失败');
  const B = I.activeId();
  const noteB = 'B-ONLY-' + Date.now();
  S.addBill({ type: 'expense', amount: 100,
    category_id: S.getCategories()[0].id, account_id: S.getAccounts()[0].id,
    tags: [], date: '2026-11-14', time: '09:51', note: noteB });
  const n = S.getBills().length;
  const orig = global.wx.setStorageSync;
  global.wx.setStorageSync = function (k, v) {
    if (k === 'fenli.v1.identity') throw new Error('quota exceeded');
    mem[k] = v;
  };
  let out;
  try { out = I.switchTo(A); } finally { global.wx.setStorageSync = orig; }
  if (out.ok || out.error !== 'STATE_FAILED') throw new Error('切换没有报 STATE_FAILED');
  if (I.activeId() !== B) throw new Error('activeId 被改了');
  if (S.getBills().length !== n || !S.getBills().some((x) => x.note === noteB)) {
    throw new Error('切换失败后活跃账本没回滚，会串号并覆盖存档');
  }
  // 失败后仍能正常切换，账本没坏
  const back = I.switchTo(A);
  if (!back.ok) throw new Error('回滚后正常切换也失败了：' + back.error);
  I.switchTo(B);
  // 收尾还原成未登录状态，别把测试账号留给后面的用例
  delete mem['fenli.v1.identity'];
  Object.keys(mem).forEach((k) => { if (k.indexOf('fenli.v1.profile.') === 0) delete mem[k]; });
  I.init();
  S.applySeed(DEMO.buildDemo());
  console.log(' ok identity state-write failure rolls back active ledger');
});

step('1.7.5: 切换 / 新建账号被中断后启动时补完，不串号', () => {
  const I = require(path.join(root, 'utils/identity'));
  const resetIdentity = () => {
    delete mem['fenli.v1.identity'];
    delete mem[I.SWITCH_KEY];
    Object.keys(mem).forEach((k) => { if (k.indexOf('fenli.v1.profile.') === 0) delete mem[k]; });
  };

  // A) 切换：账本已换入 A，但 state 还写着 B 时进程被杀。
  resetIdentity();
  S.applySeed(DEMO.buildDemo());
  I.init();
  S.addBill({ type: 'expense', amount: 200,
    category_id: S.getCategories()[0].id, account_id: S.getAccounts()[0].id,
    tags: [], date: '2026-11-14', time: '09:51', note: 'A-ONLY' });
  if (!I.login({ nickName: '甲', avatarUrl: '' }).ok) throw new Error('建 A 失败');
  const A = I.activeId();
  if (!I.login({ nickName: '乙', avatarUrl: '' }).ok) throw new Error('建 B 失败');
  const B = I.activeId();
  S.addBill({ type: 'expense', amount: 300,
    category_id: S.getCategories()[0].id, account_id: S.getAccounts()[0].id,
    tags: [], date: '2026-11-14', time: '09:52', note: 'B-ONLY' });

  mem[I.SWITCH_KEY] = { from: B, to: A, profile: null, at: '2026-11-14 09:53:00' };
  if (!S.writeArchive(B, S.snapshot())) throw new Error('模拟切换前存档失败');
  if (!S.restore(S.readArchive(A), S.snapshot())) throw new Error('模拟切换中断失败');
  if (I.activeId() !== B) throw new Error('前置条件应该是 state 仍指向 B');

  I.init();
  if (I.activeId() !== A) throw new Error('启动后没有补完切换：activeId=' + I.activeId());
  if (mem[I.SWITCH_KEY]) throw new Error('补完切换后 journal 没有清除');
  if (!S.getBills().some((x) => x.note === 'A-ONLY')) throw new Error('补完后不是 A 的账本');
  if (S.getBills().some((x) => x.note === 'B-ONLY')) throw new Error('补完后把 B 的账单串进了 A');
  if (S.getUndo().length) throw new Error('补完切换后撤销日志没有清空');

  resetIdentity();
  S.applySeed(DEMO.buildDemo());
  I.init();
  S.addBill({ type: 'expense', amount: 210,
    category_id: S.getCategories()[0].id, account_id: S.getAccounts()[0].id,
    tags: [], date: '2026-11-14', time: '09:55', note: 'A2-ONLY' });
  if (!I.login({ nickName: '甲2', avatarUrl: '' }).ok) throw new Error('建 A2 失败');
  const A2 = I.activeId();
  if (!I.login({ nickName: '乙2', avatarUrl: '' }).ok) throw new Error('建 B2 失败');
  const B2 = I.activeId();
  S.addBill({ type: 'expense', amount: 310,
    category_id: S.getCategories()[0].id, account_id: S.getAccounts()[0].id,
    tags: [], date: '2026-11-14', time: '09:56', note: 'B2-ONLY' });
  mem[I.SWITCH_KEY] = { from: B2, to: A2, profile: null, at: '2026-11-14 09:57:00' };
  if (!S.writeArchive(B2, S.snapshot())) throw new Error('模拟切换前存档失败');
  if (!S.restore(S.readArchive(A2), S.snapshot())) throw new Error('模拟切换中断失败');
  // 补完时 state 写不进去：本次启动必须回滚成 B2 的账本，日志留给下次
  const origSet = global.wx.setStorageSync;
  global.wx.setStorageSync = function (k, v) {
    if (k === 'fenli.v1.identity') throw new Error('quota exceeded');
    mem[k] = v;
  };
  try { I.init(); } finally { global.wx.setStorageSync = origSet; }
  if (I.activeId() !== B2) throw new Error('补完失败时 activeId 不该变');
  if (!mem[I.SWITCH_KEY]) throw new Error('补完失败时日志不该删');
  if (!S.getBills().some((x) => x.note === 'B2-ONLY')) throw new Error('补完失败后没有回滚到 B2 账本');
  I.init();
  if (I.activeId() !== A2 || mem[I.SWITCH_KEY]) throw new Error('恢复写能力后没有补完切换');

  // B) 新建账号：空白账本已换入、账号还没写进 state，journal 里带着 profile。
  resetIdentity();
  const oldProfile = { id: 'u_old', code: 'FL-OLD', nickName: '旧账号', avatarUrl: '', source: 'wechat_local' };
  const fresh = { id: 'u_journal_x', code: 'FL-NEW', nickName: '补完账号', avatarUrl: '', source: 'wechat_local' };
  mem['fenli.v1.identity'] = { version: 1, profiles: [oldProfile], activeId: 'u_old' };
  mem[I.SWITCH_KEY] = { from: 'u_old', to: fresh.id, profile: fresh, at: '2026-11-14 09:54:00' };
  if (!S.writeArchive(fresh.id, S.blankArchive())) throw new Error('写空白存档失败');
  if (!S.restore(S.blankArchive(), S.snapshot())) throw new Error('模拟新建账号中断失败');

  I.init();
  if (I.activeId() !== fresh.id) throw new Error('启动后没有补完新建账号');
  if (!I.list().some((p) => p.id === fresh.id)) throw new Error('journal 里的账号没有补进 state');
  if (mem[I.SWITCH_KEY]) throw new Error('新建账号补完后 journal 没有清除');
  if (S.getBills().length !== 0) throw new Error('补完新建账号后活跃账本不是空白');

  resetIdentity();
  I.init();
  S.applySeed(DEMO.buildDemo());
  console.log(' ok interrupted identity switch / new account finished on next init');
});

step('1.7.5: xlsx 尊重行号与自闭合空行，支持 1904 日期系统', () => {
  const c = (ref, v) => '<c r="' + ref + '" t="inlineStr"><is><t>' + v + '</t></is></c>';
  function mkXlsx(sheet, wb) {
    return ZIP.writeZip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'xl/workbook.xml', data: wb || '<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
      { name: 'xl/worksheets/sheet1.xml', data: '<worksheet>' + sheet + '</worksheet>' },
    ]);
  }
  const row1 = '<row r="1">' + c('A1', '日期') + c('B1', '时间') + '</row>';
  const row5 = '<row r="5">' + c('A5', '2026-11-14') + c('B5', '10:00') + '</row>';
  const skipped = XLSX.readXlsx(mkXlsx('<sheetData>' + row1 + '<row r="2" spans="1:9"/>' + row5 + '</sheetData>')).rows;
  if (skipped.length !== 5 || skipped[4][0] !== '2026-11-14') throw new Error('行号/自闭合空行没正确落位：' + JSON.stringify(skipped));
  const jump = XLSX.readXlsx(mkXlsx('<sheetData>' + row1 + row5 + '</sheetData>')).rows;
  if (jump.length !== 5 || jump[4][0] !== '2026-11-14' || jump[1].length) {
    throw new Error('跳行号没按真实行号补空行：' + JSON.stringify(jump));
  }
  const wb1904 = '<workbook><workbookPr date1904="1"/><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const book = XLSX.readXlsx(mkXlsx('<sheetData>' + row1 + '</sheetData>', wb1904));
  if (!book.date1904) throw new Error('readXlsx 没透出 1904 标志');
  if (EB.parseDateCell(44878) === '2026-11-14') throw new Error('默认口径不该按 1904 换算');
  if (EB.parseDateCell(44878, { date1904: true }) !== '2026-11-14') throw new Error('1904 序列号换算错');
  const head = EB.COLUMNS.map((x) => x.label);
  const p = EB.planImport([head, ['44878', '10:00', '支出', 10, '餐饮', '微信', '', 'x', '']],
    { categories: [{ id: 'c', name: '餐饮', type: 'expense' }],
      accounts: [{ id: 'a', name: '微信' }], tags: [], bills: [] },
    { date1904: book.date1904 });
  if (p.total !== 1 || p.records[0].date !== '2026-11-14') throw new Error('planImport 没把 1904 标志传下去');
  // 页面导入路径要透传这个标志
  const mineJs = fs.readFileSync(path.join(root, 'pages/data-management/data-management.js'), 'utf8');
  if (!/book\.date1904/.test(mineJs) || !/date1904:\s*this\._importDate1904/.test(mineJs)) {
    throw new Error('导入页没把 date1904 传给 planImport');
  }
  console.log(' ok xlsx row numbers, self-closing rows, 1904 workbookPr + import wiring');
});

step('1.7.5: OCR 收支方向不被表头 / 否定语境带偏', () => {
  const O = require(path.join(root, 'utils/ocr-parse'));
  const cases = [
    ['微信支付\n收/支\n-¥10.00\n早餐包子\n2026-11-14 10:00', 'expense'],
    ['微信支付\n本笔不计入收入\n-¥10.00\n早餐包子', 'expense'],
    ['微信转账\n+¥200.00\n已收款\n2026-11-14 10:00', 'income'],
    ['交易类型：支出\n-¥10.00\n早餐包子', 'expense'],
    ['收/支：收入\n+¥200.00\n红包已领取', 'income'],
  ];
  cases.forEach(function (x) {
    const t = O.parse(x[0]).type;
    if (t !== x[1]) throw new Error('收支方向判错：' + x[0].replace(/\n/g, '|') + ' -> ' + t + ', 期望 ' + x[1]);
  });
  console.log(' ok OCR pickType: header/negation noise ignored, explicit label wins');
});

step('版本号：单一来源、我的页保留、账本内部无版本、WXML 无硬编码', () => {
  const V = require(path.join(root, 'utils/version'));
  if (!/^\d+\.\d+\.\d+$/.test(V.VERSION)) throw new Error('VERSION 不是三段式版本号');
  if (V.TEXT !== 'v' + V.VERSION) throw new Error('TEXT 与 VERSION 不一致');
  // 全局版本项保留在「我的」页与关于页；简账本/工量本内部不再展示版本。
  ['profile', 'about'].forEach(function (n) {
    const file = path.join(root, 'pages', n, n + '.js');
    delete require.cache[require.resolve(file)];
    lastPage = null;
    require(file);
    const cfg = lastPage;
    if (!cfg || cfg.data.versionText !== V.TEXT) {
      throw new Error(n + ' 页 data.versionText 不是 ' + V.TEXT);
    }
    const w = fs.readFileSync(path.join(root, 'pages', n, n + '.wxml'), 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '');
    if (w.indexOf('{{versionText}}') < 0) throw new Error(n + ' 页 WXML 未绑定 versionText');
    if (/\bv\d+\.\d+(?:\.\d+)?\b/.test(w)) throw new Error(n + ' 页 WXML 仍有硬编码版本号');
  });
  // 账本内部不展示版本：简账本管理页不得再绑定 versionText
  const mineWxml = fs.readFileSync(path.join(root, 'pages', 'mine', 'mine.wxml'), 'utf8');
  if (mineWxml.indexOf('{{versionText}}') >= 0) throw new Error('简账本管理页仍有版本号');
  const mineJs = fs.readFileSync(path.join(root, 'pages', 'mine', 'mine.js'), 'utf8');
  if (/utils\/version/.test(mineJs)) throw new Error('简账本管理页仍引用版本模块');
  console.log(' ok version single source: ' + V.TEXT + ' in profile + about, none in ledger');
});

step('1.2.5 note info icon: open / close / 定位', () => {
  const file = path.join(root, 'components/note/note.js');
  delete require.cache[require.resolve(file)];
  let def = null;
  const prev = global.Component;
  global.Component = (d) => { def = d; };
  require(file);
  global.Component = prev;
  if (!def || !def.methods) throw new Error('note 组件未导出 methods');
  if (!def.options || !def.options.virtualHost) throw new Error('note 必须 virtualHost（不占布局节点）');
  if (def.properties.title.value !== '') throw new Error('note 标题默认应为空，标题必须由页面写明');
  const inst = { data: Object.assign({}, def.data), setData(p) { Object.assign(this.data, p); } };
  if (inst.data.show !== false) throw new Error('note 默认必须关闭');
  def.methods.open.call(inst);
  if (inst.data.show !== true) throw new Error('open 未打开说明层');
  def.methods.close.call(inst);
  if (inst.data.show !== false) throw new Error('close 未关闭说明层');
  if (typeof def.methods.block !== 'function') throw new Error('缺少 block，遮罩无法拦住滑动');
  const css = fs.readFileSync(path.join(root, 'components/note/note.wxss'), 'utf8');
  if (!/position:\s*fixed/.test(css)) throw new Error('说明层必须 fixed 贴底');
  if (!/z-index:\s*200/.test(css)) throw new Error('说明层 z-index 必须高于弹层（61）');
  if (/translateY/.test(css)) throw new Error('说明层不要用位移（与全站弹层口径一致）');
  console.log(' ok note info icon: open/close wired, fixed + above sheet, no transform');
});

step('1.2.6: 编辑写失败保留草稿、导入整体回滚/撤销、健康页报真实异常数', () => {
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  const FMT = require(path.join(root, 'utils/format'));
  const cats = S.getCategories(), accs = S.getAccounts();
  const cat = cats.find((c) => c.type === 'expense'), acc = accs[0];
  const bill = S.addBill({
    type: 'expense', amount: 2500, category_id: cat.id, account_id: acc.id,
    date: FMT.today(), note: '原始备注', tags: [],
  });

  // 账单页就地编辑：写失败只关确认层，编辑表单和草稿必须原样保留
  const bp = mount('bills');
  bp.refresh();
  bp.editBill({ currentTarget: { dataset: { id: bill.id } } });
  bp.editOnNote({ detail: { value: '失败的修改' } });
  bp.saveEdit();
  if (!bp.data.editConfirm) throw new Error('账单编辑没有进入确认层');
  const orig = global.wx.setStorageSync;
  let failedOnce = false;
  global.wx.setStorageSync = function (k, v) {
    if (k === S.K.bills && !failedOnce) { failedOnce = true; throw new Error('quota exceeded'); }
    return orig(k, v);
  };
  const nToast = toasts.length;
  try { bp.confirmEdit(); } finally { global.wx.setStorageSync = orig; }
  if (!failedOnce) throw new Error('没有模拟到账单写入失败');
  if (!bp.data.editSheet) throw new Error('写失败后编辑弹层被关掉了，用户草稿丢失');
  if (!bp.data.edit || bp.data.edit.note !== '失败的修改') throw new Error('写失败后编辑草稿被清空');
  const untouched = S.getBills().find((b) => b.id === bill.id);
  if (!untouched || untouched.note !== '原始备注' || untouched.amount !== 2500) throw new Error('写失败却改了账单');
  const failToast = toasts[nToast];
  if (!failToast || /已更新/.test(String(failToast.title))) throw new Error('编辑写失败仍提示已更新');
  bp.saveEdit();
  bp.confirmEdit();
  if (bp.data.editSheet) throw new Error('重试成功后编辑弹层没关');
  if (S.getBills().find((b) => b.id === bill.id).note !== '失败的修改') throw new Error('重试没有保存');
  S.removeBill(bill.id);

  // Excel 导入：中途写失败必须整体回滚（分类/账户一起退），成功时只留一条检查点
  const stamp = String(Date.now());
  const newCat = '回滚测试分类' + stamp;
  const newAcc = '回滚测试账户' + stamp;
  const head = EB.COLUMNS.map((c) => c.label).join('\t');
  clipboard = head + '\n2026-11-12\t10:00\t支出\t12.5\t' + newCat + '\t' + newAcc + '\t\t回滚导入\trollback_' + stamp + '\n';
  const imp = mount('data-management');
  imp.importExcelText.call(imp);
  if (!imp.data.importSheet || imp.data.importValid !== 1) throw new Error('导入预览没准备好：' + imp.data.importValid);
  const billsBefore = S.getBills().length, undoBefore = S.getUndo().length;
  const orig2 = global.wx.setStorageSync;
  let billsWriteFailed = false;
  global.wx.setStorageSync = function (k, v) {
    if (k === S.K.bills && !billsWriteFailed) { billsWriteFailed = true; throw new Error('quota exceeded'); }
    return orig2(k, v);
  };
  try { withConfirm(() => imp.doImport.call(imp)); } finally { global.wx.setStorageSync = orig2; }
  if (!billsWriteFailed) throw new Error('导入没有触发账单写入失败');
  const failModal = modals[modals.length - 1];
  if (!failModal || !/已恢复/.test(String(failModal.content))) throw new Error('导入写失败没有说清已回滚');
  if (S.getBills().length !== billsBefore) throw new Error('导入写失败留下了账单');
  if (S.getCategories().some((c) => c.name === newCat)) throw new Error('导入写失败留下了新分类');
  if (S.getAccounts().some((a) => a.name === newAcc)) throw new Error('导入写失败留下了新账户');
  if (S.getUndo().length !== undoBefore) throw new Error('导入写失败留下了假撤销日志');

  // 成功路径：只记一条检查点，撤销一次连新建分类/账户一起退回
  imp.importExcelText.call(imp);
  if (!imp.data.importSheet || imp.data.importValid !== 1) throw new Error('回滚后重新预览失败');
  withConfirm(() => imp.doImport.call(imp));
  if (S.getBills().length !== billsBefore + 1) throw new Error('导入成功但没有写入账单');
  if (!S.getCategories().some((c) => c.name === newCat)) throw new Error('导入没有新建分类');
  if (S.getUndo().length !== undoBefore + 1) throw new Error('一次导入应只留一条撤销记录，实际 ' + S.getUndo().length);
  const undoInfo = S.undoInfo();
  if (undoInfo.op !== 'checkpoint' || !/导入/.test(undoInfo.label)) throw new Error('导入撤销记录不对：' + JSON.stringify(undoInfo));
  const undone = S.undoLast();
  if (!undone.ok) throw new Error('导入撤销失败：' + undone.message);
  if (S.getBills().length !== billsBefore) throw new Error('撤销导入没有退回账单');
  if (S.getCategories().some((c) => c.name === newCat)) throw new Error('撤销导入没有退回新建分类');
  if (S.getAccounts().some((a) => a.name === newAcc)) throw new Error('撤销导入没有退回新建账户');
  if (S.getUndo().length !== undoBefore) throw new Error('撤销导入后日志没弹掉');

  // 删除文案：单笔删除也能撤销，不能再写「不能恢复」
  const billsSrc = fs.readFileSync(path.join(root, 'pages/bills/bills.js'), 'utf8');
  if (/删除后不能恢复/.test(billsSrc)) throw new Error('单笔删除仍在说不能恢复');
  if (!/撤销上一步/.test(billsSrc)) throw new Error('单笔删除没有提示可撤销');

  // 健康页：页面只渲染前 8 条，但提示必须用真实总数
  const many = [];
  for (let i = 0; i < 10; i++) {
    many.push({
      id: 'bad_' + i, type: 'expense', amount: 100, category_id: 'missing_cat',
      account_id: 'missing_acc', date: '2026-11-01', time: '10:00:00', tags: [],
    });
  }
  mem[S.K.bills] = many;
  const hp = mount('health');
  hp.runCheck();
  const healthToast = toasts[toasts.length - 1];
  if (!/发现 20 处异常/.test(String(healthToast.title))) {
    throw new Error('健康页异常总数少报：' + String(healthToast.title));
  }
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  console.log(' ok edit draft kept on failure, import atomic + single undo, health count real');
});

step('账本状态：工量本用户误触原生 tabBar 不会被切成简账本', () => {
  const M = require(path.join(root, 'utils/app-modes'));

  // 1) 只补空位、不覆盖主动选择
  M.mark('worklog');
  if (M.markIfEmpty('ledger') !== 'worklog') throw new Error('markIfEmpty 覆盖了已判定的账本');
  if (M.current() !== 'worklog') throw new Error('markIfEmpty 把账本改成了 ' + M.current());

  // 2) 冷启动按入口页判定；启动器与「我的」是共用页，不判定
  [['packages/worklog/pages/home/home', 'worklog'],
    ['packages/worklog/pages/manage/manage', 'worklog'],
    ['pages/index/index', 'ledger'],
    ['pages/op-log/op-log', 'ledger'],
    ['pages/launcher/launcher', ''],
    ['pages/profile/profile', '']].forEach((pair) => {
    const got = M.guessByPath(pair[0]);
    if (got !== pair[1]) throw new Error('入口页判定错误：' + pair[0] + ' -> ' + (got || '空'));
  });

  // 3) 四个主包 tab 都不接管工量本用户，直接回工量本的同名页，且不改账本状态
  [['index', '/packages/worklog/pages/home/home'],
    ['bills', '/packages/worklog/pages/records/records'],
    ['stats', '/packages/worklog/pages/statistics/statistics'],
    ['mine', '/packages/worklog/pages/manage/manage']].forEach((pair) => {
    M.mark('worklog');
    const before = relaunches.length;
    const page = mount(pair[0]);
    if (relaunches.length === before) throw new Error(pair[0] + ' 没有回到工量本：' + pair[1]);
    const last = relaunches[relaunches.length - 1];
    if (last !== pair[1]) throw new Error(pair[0] + ' 回错了页：' + last);
    if (M.current() !== 'worklog') throw new Error(pair[0] + ' 把账本改成了 ' + M.current());
    if (pair[0] === 'mine' && page.data.billCount !== 0) {
      throw new Error('mine 跳走前还渲染了简账本数据');
    }
  });

  // 4) 「我的」只读状态、不写状态
  M.mark('worklog');
  const prof = mount('profile');
  if (prof.data.currentKey !== 'worklog') throw new Error('profile 未显示当前账本：' + prof.data.currentKey);
  if (M.current() !== 'worklog') throw new Error('profile 改写了账本状态');

  // 5) 简账本自身不受影响：冷启动直达「管理」照常渲染并判定为 ledger
  M.mark('');
  const before2 = relaunches.length;
  const mine = mount('mine');
  if (relaunches.length !== before2) throw new Error('简账本用户被误跳转');
  if (M.current() !== 'ledger') throw new Error('冷启动直达 tab 未判定为 ledger：' + M.current());
  if (!mine.data.billCount) throw new Error('简账本管理页没有读到账单');
  M.mark('ledger');
  console.log(' ok app mode: tab pages never hijack worklog, no auto-switch');
});

step('数据管理：备份落到本机文件 → 列表能看见 → 能直接恢复', () => {
  S.applySeed(DEMO.buildDemo());
  const dm = mount('data-management');
  const before = S.getBills().length;

  dm.onBackupExcel.call(dm);
  if (!dm.data.doneSheet || dm.data.doneKind !== 'backup') throw new Error('备份后没进结果弹层');
  if (dm.data.donePath.indexOf('/tmp/分厘备份_') !== 0) throw new Error('备份文件名不对：' + dm.data.donePath);
  if (!dm.data.doneName.slice(-5) === '.xlsx') throw new Error('备份扩展名不对：' + dm.data.doneName);
  if (!(dm.data.donePath in disk)) throw new Error('备份文件没写到本机');
  if (dm.data.lastBackupText === '尚未备份') throw new Error('最近备份时间没更新');

  // 列表里能看见刚生成的备份（白名单要认得「分厘备份_」前缀）
  dm.refreshBackups.call(dm);
  if (!dm.data.localBackups.some((f) => f.name === dm.data.doneName)) {
    throw new Error('本地备份列表没认出刚生成的备份');
  }

  // 改一笔账，再用刚生成的备份恢复回来
  const anyBill = S.getBills()[0];
  S.updateBill(anyBill.id, { note: '备份后被改掉的备注' });
  dm.restoreFromLocal.call(dm, { name: dm.data.doneName, path: dm.data.donePath });
  const ask = modals[modals.length - 1];
  if (!ask || !/确认恢复/.test(String(ask.title))) throw new Error('恢复前没有二次确认：' + (ask && ask.title));
  withConfirm(() => dm.restoreFromLocal.call(dm, { name: dm.data.doneName, path: dm.data.donePath }));
  if (S.getBills().length !== before) throw new Error('恢复后账单数不对：' + S.getBills().length);
  const back = S.getBills().find((b) => b.id === anyBill.id);
  if (!back || back.note === '备份后被改掉的备注') throw new Error('恢复没有把账单还原');

  // 本地文件占用要能算出来
  dm.onStorageInfo.call(dm);
  if (!dm.data.usageSheet) throw new Error('本地文件占用没打开');
  if (!dm.data.usage.groups.length) throw new Error('占用分组为空');
  if (!/B|KB|MB/.test(String(dm.data.usage.totalText))) throw new Error('占用总量没格式化');
  dm.closeUsage.call(dm);

  // 导出 CSV 也要落到本机
  dm.onExportCsv.call(dm);
  if (dm.data.donePath.slice(-4) !== '.csv') throw new Error('CSV 文件名不对：' + dm.data.donePath);
  if (!(dm.data.donePath in disk)) throw new Error('CSV 没写到本机');
  dm.closeDone.call(dm);
  S.applySeed(DEMO.buildDemo());
  console.log(' ok backup -> file -> list -> restore, usage + csv');
});

// ---- 数据管理（独立二级页）：完整备份往返、三道确认清空、导入双落点 ----
step('数据管理：Excel 完整备份往返（字段不丢）+ JSON 备份同口径', () => {
  const LB = require(path.join(root, 'utils/ledger-backup'));
  S.applySeed(DEMO.buildDemo());
  const snap = S.snapshot();

  const wb = LB.buildWorkbook();
  if (!wb.bytes || !wb.bytes.length) throw new Error('Excel 备份没生成字节');
  if (wb.counts.bills !== snap.bills.length) throw new Error('备份计数与账本不一致');

  const parsed = LB.parseWorkbook(wb.bytes);
  if (!parsed.ok) throw new Error('备份解析失败：' + parsed.error);
  if (parsed.counts.bills !== snap.bills.length) throw new Error('解析后账单数不对');
  if (parsed.counts.accounts !== snap.accounts.length) throw new Error('解析后账户数不对');
  if (parsed.counts.categories !== snap.categories.length) throw new Error('解析后分类数不对');

  const byId = {};
  snap.bills.forEach((b) => { byId[b.id] = b; });
  parsed.data.bills.forEach((x) => {
    const b = byId[x.id];
    if (!b) throw new Error('备份丢了账单：' + x.id);
    ['amount', 'date', 'type', 'category_id', 'account_id', 'note'].forEach((k) => {
      if (JSON.stringify(x[k]) !== JSON.stringify(b[k])) {
        throw new Error('备份字段不一致 ' + k + ' / ' + x.id + '：' + JSON.stringify(x[k]) + ' vs ' + JSON.stringify(b[k]));
      }
    });
    if (JSON.stringify(x.tags) !== JSON.stringify(b.tags)) throw new Error('备份丢了标签：' + x.id);
  });

  const check = LB.validate(parsed.data);
  if (!check.ok) throw new Error('备份自校验失败：' + check.errors.join('；'));

  // 恢复：整本覆盖，条数与内容都对得上
  const res = LB.apply(parsed.data);
  if (!res.ok) throw new Error('恢复失败：' + (res.message || res.error));
  if (S.getBills().length !== snap.bills.length) throw new Error('恢复后账单数不对');
  if (S.getCategories().length !== snap.categories.length) throw new Error('恢复后分类数不对');
  // 恢复会打撤销检查点，一步能退回
  if (S.undoInfo().label.indexOf('恢复') < 0 && !S.undoInfo().available) throw new Error('恢复没留撤销入口');

  // JSON 备份与 Excel 备份指向同一份账
  const j = LB.buildJson();
  const jp = LB.parseJson(j.text);
  if (!jp.ok || jp.counts.bills !== snap.bills.length) throw new Error('JSON 备份口径不一致');

  // 非备份文件要被明确拒绝，而不是尽力解析出半本账
  const wrong = XLSX.buildXlsx([{ name: '账单', rows: [['日期', '金额'], ['2026-11-01', 10]] }]);
  const bad = LB.parseWorkbook(wrong);
  if (bad.ok || !/完整备份/.test(bad.error)) throw new Error('非备份文件没被拒绝');
  console.log(' ok backup round-trip', wb.counts.bills, 'bills, non-backup rejected');
});

step('数据管理：清空本地所有数据必须连过三道确认', () => {
  S.applySeed(DEMO.buildDemo());
  const dm = mount('data-management');
  const before = S.getBills().length;
  const n0 = modals.length;

  // 第一道点取消：一条都不动
  dm.onWipeAll.call(dm);
  if (modals.length !== n0 + 1) throw new Error('第一道确认没弹出来');
  if (S.getBills().length !== before) throw new Error('第一道取消就动了数据');

  // 只有三道都确认才真正清空
  withConfirm(() => dm.onWipeAll.call(dm));
  // 1 次（第一道取消）+ 3 道确认 + 1 次「已清除」结果提示
  if (modals.length !== n0 + 5) throw new Error('确认道数不对，实际 ' + (modals.length - n0) + ' 次弹窗');
  if (S.getBills().length !== 0) throw new Error('三道确认后仍未清空');
  const titles = modals.slice(n0 + 1, n0 + 4).map((m) => String(m.title));
  if (!/清除本地所有数据/.test(titles[0]) || !/再确认/.test(titles[1]) || !/最后确认/.test(titles[2])) {
    throw new Error('三道确认的标题不对：' + titles.join(' / '));
  }
  S.applySeed(DEMO.buildDemo());
  console.log(' ok wipe needs 3 confirmations');
});

step('数据管理：导入「新建账本」另开一本，当前账本一条不动', () => {
  S.applySeed(DEMO.buildDemo());
  const beforeCount = S.getBills().length;
  const beforeProfiles = I.list().length;

  const TAB = '\t', NL = '\n';
  const head = EB.COLUMNS.map((c) => c.label).join(TAB);
  clipboard = head + NL + ['2026-11-20', '12:00', '支出', '66', '新账本分类', '微信', '', '新账本备注', 'new_1'].join(TAB) + NL;
  const dm = mount('data-management');
  dm.importExcelText.call(dm);
  if (!dm.data.importSheet) throw new Error('粘贴导入没进预览');
  if (dm.data.importMode !== 'merge') throw new Error('默认导入方式不是「添加进当前账本」');
  if (!/当前账本/.test(dm.data.importTargetText)) throw new Error('落点提示没写当前账本：' + dm.data.importTargetText);

  // 切到「新建账本」：判重基数换成空账本，落点提示跟着换
  dm.setImportMode.call(dm, evt({ mode: 'newBook' }));
  if (dm.data.importMode !== 'newBook') throw new Error('没切到新建账本');
  if (!/新账本/.test(dm.data.importTargetText)) throw new Error('落点提示没换成新账本：' + dm.data.importTargetText);
  if (!dm.data.importBookName) throw new Error('新账本没给默认名称');
  dm.onBookNameInput.call(dm, { detail: { value: '导入测试账本' } });

  const n0 = modals.length;
  withConfirm(() => dm.doImport.call(dm));
  const ask = modals[n0];
  if (!ask || !/确认新建账本/.test(String(ask.title))) throw new Error('没弹「新建账本」二次确认：' + (ask && ask.title));

  if (I.list().length !== beforeProfiles + 1) throw new Error('没建出新账本');
  const cur = I.current();
  if (!cur || cur.nickName !== '导入测试账本') throw new Error('没有切到新账本：' + (cur && cur.nickName));
  if (S.getBills().length !== 1) throw new Error('新账本里账单数不对：' + S.getBills().length);
  if (!S.getBills().some((b) => b.note === '新账本备注')) throw new Error('新账本没写入表格里的账单');

  // 切回本机账本：原账本一条不少
  I.logout();
  if (S.getBills().length !== beforeCount) throw new Error('新建账本动了原账本：' + S.getBills().length + ' vs ' + beforeCount);
  S.applySeed(DEMO.buildDemo());
  console.log(' ok import newBook: +1 profile, 1 bill, original untouched');
});

step('数据管理：添加进当前账本要二次确认，确认前不写库', () => {
  S.applySeed(DEMO.buildDemo());
  const TAB = '\t', NL = '\n';
  const head = EB.COLUMNS.map((c) => c.label).join(TAB);
  clipboard = head + NL + ['2026-11-21', '08:00', '支出', '9.9', '餐饮', '微信', '', '二次确认备注', 'ck_1'].join(TAB) + NL;
  const dm = mount('data-management');
  dm.importExcelText.call(dm);
  if (!dm.data.importValid) throw new Error('预览没有可导入记录');
  const before = S.getBills().length;
  const n0 = modals.length;
  // 不确认：只弹窗，不写库
  dm.doImport.call(dm);
  if (modals.length !== n0 + 1 || !/确认添加/.test(String(modals[n0].title))) {
    throw new Error('没弹「添加到当前账本」二次确认：' + (modals[n0] && modals[n0].title));
  }
  if (S.getBills().length !== before) throw new Error('没确认就写库了');
  // 确认后才写
  withConfirm(() => dm.doImport.call(dm));
  if (S.getBills().length !== before + 1) throw new Error('确认后没写入');
  S.applySeed(DEMO.buildDemo());
  console.log(' ok import merge: confirm gate then write');
});

step('简账本日志页：写入口全覆盖，页面口径与工量本一致，清空要确认', () => {
  const LOG = require(path.join(root, 'utils/op-log'));
  S.applySeed(DEMO.buildDemo());
  LOG.clear(LOG.KEY_LEDGER);

  // 1) 数据层每个写入口都要落一条日志，漏一个用户就会觉得「我明明改过，日志里没有」
  const base = S.getBills()[0];
  const created = S.addBill({
    type: base.type, amount: 1250, category_id: base.category_id, account_id: base.account_id,
    tags: base.tags || [], date: '2026-11-22', note: '日志用例',
  });
  if (!created) throw new Error('addBill 没写进去');
  S.updateBill(created.id, { amount: 3400, note: '日志用例-改' });
  S.removeBill(created.id);
  S.addAccount({ name: '日志账户', type: 'cash' });
  S.setBudget('2026-11', 300000);

  const actions = LOG.list(LOG.KEY_LEDGER).map((x) => x.action);
  [['记一笔账单', 'addBill'], ['修改账单', 'updateBill'], ['删除账单', 'removeBill'],
    ['新增账户', 'addAccount'], ['调整预算', 'setBudget']].forEach((pair) => {
    if (actions.indexOf(pair[0]) < 0) throw new Error(pair[1] + ' 没有写操作日志（缺「' + pair[0] + '」）');
  });
  // 修改账单要带差异，光写「修改账单」等于没说改了什么
  const upd = LOG.list(LOG.KEY_LEDGER).find((x) => x.action === '修改账单');
  if (!/→/.test(String(upd && upd.detail))) throw new Error('修改账单没记差异：' + (upd && upd.detail));

  // 2) 页面口径与工量本一致：共 N 条 · 只保留最近 14 天
  const pg = mount('op-log');
  if (pg.data.days !== 14) throw new Error('日志页保留天数不是 14：' + pg.data.days);
  if (pg.data.countText !== '共 ' + pg.data.logs.length + ' 条') {
    throw new Error('日志页统计口径不对：' + pg.data.countText);
  }
  if (!pg.data.logs.length) throw new Error('日志页没读到记录');

  // 3) 清空日志必须二次确认，取消时一条都不许删
  const n0 = modals.length;
  pg.clear.call(pg);
  if (modals.length !== n0 + 1) throw new Error('清空日志没弹确认');
  if (LOG.list(LOG.KEY_LEDGER).length !== pg.data.logs.length) throw new Error('没确认就把日志清了');
  withConfirm(() => pg.clear.call(pg));
  if (LOG.list(LOG.KEY_LEDGER).length !== 0) throw new Error('确认后日志没清掉');
  if (pg.data.logs.length !== 0 || pg.data.countText !== '共 0 条') throw new Error('清空后页面没刷新');

  // 4) 打开日志页就等于做了一次本地过期清理：过期条目要连本机存储一起删掉
  const DAY = 24 * 60 * 60 * 1000;
  wx.setStorageSync(LOG.KEY_LEDGER, JSON.stringify([
    { at: Date.now() - 20 * DAY, action: '过期', detail: '' },
    { at: Date.now(), action: '新鲜', detail: '' },
  ]));
  const pg2 = mount('op-log');
  if (pg2.data.logs.length !== 1 || pg2.data.logs[0].action !== '新鲜') {
    throw new Error('日志页没过滤过期条目：' + pg2.data.logs.length);
  }
  if (JSON.parse(wx.getStorageSync(LOG.KEY_LEDGER)).length !== 1) {
    throw new Error('打开日志页没有把过期日志从本机删掉');
  }

  S.applySeed(DEMO.buildDemo());
  console.log(' ok 写入口全落日志、口径「共 N 条 / 14 天」、清空需确认');
});

step('占用面板：日志 / 备份 / 导出可删，删前必须二次确认', () => {
  const LOG = require(path.join(root, 'utils/op-log'));
  S.applySeed(DEMO.buildDemo());
  LOG.clear(LOG.KEY_LEDGER);
  LOG.add(LOG.KEY_LEDGER, '测试日志', '一条记录');

  const BK = '分厘备份_20261128120000.xlsx';
  const EX = '分厘账单_20261128120000.xlsx';
  disk['/tmp/' + BK] = 'x'.repeat(100);
  disk['/tmp/' + EX] = 'y'.repeat(50);
  const countOf = (kw) => Object.keys(disk)
    .filter((p) => p.indexOf('/tmp/') === 0 && p.indexOf(kw) >= 0 && p.indexOf('/', 5) < 0).length;
  const bkBefore = countOf('分厘备份_');

  const dm = mount('data-management');
  dm.onStorageInfo.call(dm);
  const row = (k) => (dm.data.usage.groups || []).filter((g) => g.key === k)[0];
  if (!row('log') || !row('log').deletable) throw new Error('操作日志没有删除入口');
  if (row('data').deletable) throw new Error('账本数据不该有删除入口');
  if (!row('backup').deletable || row('backup').files < 1) throw new Error('备份文件没有删除入口');
  if (!row('export').deletable) throw new Error('导出文件没有删除入口');

  // 不确认：只弹窗，一个文件都不删
  const n0 = modals.length;
  dm.onDeleteUsage.call(dm, { currentTarget: { dataset: { key: 'backup' } } });
  if (modals.length !== n0 + 1 || !/删除全部备份文件/.test(String(modals[n0].title))) {
    throw new Error('没弹「删除全部备份文件」确认：' + (modals[n0] && modals[n0].title));
  }
  if (countOf('分厘备份_') !== bkBefore) throw new Error('没确认就删了备份文件');

  // 确认后才删，并立刻刷新占用
  withConfirm(() => dm.onDeleteUsage.call(dm, { currentTarget: { dataset: { key: 'backup' } } }));
  if (countOf('分厘备份_') !== 0) throw new Error('确认后备份文件没删掉');
  if (row('backup').files !== 0) throw new Error('删完备份占用没刷新：' + row('backup').files);

  withConfirm(() => dm.onDeleteUsage.call(dm, { currentTarget: { dataset: { key: 'export' } } }));
  if (countOf('分厘账单_') !== 0) {
    throw new Error('确认后导出文件没删掉：' + Object.keys(disk).filter((p) => p.indexOf('分厘账单_') >= 0).join(' | '));
  }
  if (row('export').files !== 0) throw new Error('删完导出占用没刷新');

  // 日志：清空后这一行就不该再留删除入口
  withConfirm(() => dm.onDeleteUsage.call(dm, { currentTarget: { dataset: { key: 'log' } } }));
  if (LOG.count(LOG.KEY_LEDGER) !== 0) throw new Error('确认后操作日志没清掉');
  if (row('log').deletable) throw new Error('日志清空后还留着清空入口');
  if (!/B|KB|MB/.test(String(dm.data.usage.totalText))) throw new Error('刷新后总量没格式化');

  S.applySeed(DEMO.buildDemo());
  console.log(' ok 日志 / 备份 / 导出可就地删除，取消不删、确认才删并刷新占用');
});

step('审查修复: 撤销日志写失败如实标记 undoAvailable:false', () => {
  S.applySeed(DEMO.buildDemo());
  S.clearUndo();
  const orig = global.wx.setStorageSync;
  let failUndo = false;
  global.wx.setStorageSync = function (k, v) {
    // 只让 undo 日志写失败，业务 key 正常落库
    if (k === S.K.undo && failUndo) throw new Error('quota exceeded');
    return orig(k, v);
  };
  const cats = S.getCategories(), accs = S.getAccounts();
  const payload = {
    type: 'expense', amount: 1000, category_id: cats[0].id,
    account_id: accs[0].id, date: '2026-11-20', time: '2026-11-20 10:00:00',
    note: 'undo写失败测试', tags: [],
  };
  failUndo = true;
  let res;
  try {
    res = S.runCheckpoint('测试检查点', function () { return S.addBill(payload, { undo: false }); });
  } finally {
    global.wx.setStorageSync = orig;
    failUndo = false;
  }
  if (!res || res.undoAvailable !== false) throw new Error('撤销日志写失败没有标注 undoAvailable:false');
  if (!res.message || !/撤销记录未能保存/.test(res.message)) throw new Error('没有如实告知撤销不可用');
  if (!S.getBills().some((b) => b.note === 'undo写失败测试')) throw new Error('撤销日志失败误伤了业务写入');
  if (S.getUndo().length) throw new Error('写失败的撤销日志竟然落盘了');

  // 正常路径：undoAvailable 不应为 false
  const res2 = S.runCheckpoint('正常检查点', function () { return { ok: true, count: 0 }; });
  if (res2.undoAvailable === false) throw new Error('正常路径误报撤销不可用');
  console.log(' ok undo 写失败如实标记，业务照常完成');
});

step('审查修复: 账号切换清确认态 + 页面卸载清定时器', () => {
  S.applySeed(DEMO.buildDemo());
  const idx = mount('index');
  const cats = S.getCategories(), accs = S.getAccounts();
  // 模拟确认层正打开（save 已置 _confirmOpen=true 并留下待写 payload）
  idx.setData({ amountStr: '12.00', note: '待确认', categoryId: cats[0].id, accountId: accs[0].id });
  idx.save.call(idx);
  if (!idx.data.confirmSheet || idx._confirmOpen !== true) throw new Error('确认层没打开，用例前提不成立');
  // 在确认层打开期间切账号
  const A = I.list()[0].id;
  global.getCurrentPages = () => [idx];
  const r = I.switchTo(A);
  if (!r.ok) throw new Error('切换账号失败: ' + r.error);
  if (idx._confirmOpen !== false || idx._pendingPayload != null) throw new Error('账号切换没清 _confirmOpen/_pendingPayload');
  if (idx.data.confirmSheet) throw new Error('账号切换没关确认层');
  // 清掉后再次保存应能重新弹出确认层（不再被静默 return）
  idx.setData({ amountStr: '8.00', note: '切换后', categoryId: S.getCategories()[0].id, accountId: S.getAccounts()[0].id });
  idx.save.call(idx);
  if (!idx.data.confirmSheet) throw new Error('账号切换后保存被静默吞掉');
  idx.cancelConfirm.call(idx);

  // 三个页面都要有 onUnload 清理定时器，避免卸载后回调 setData
  ['index', 'stats', 'ocr'].forEach((name) => {
    const p = mount(name);
    if (typeof p.onUnload !== 'function') throw new Error(name + ' 缺少 onUnload');
  });

  // index 延时跳账单的句柄必须保存在字段上，便于 onUnload 取消
  const idxSrc = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8');
  if (!/this\._jumpTimer\s*=\s*setTimeout/.test(idxSrc)) throw new Error('延时跳转没有保存 timer 句柄');
  if (!/clearTimeout\(this\._jumpTimer\)/.test(idxSrc)) throw new Error('onUnload 没清 _jumpTimer');

  console.log(' ok 账号切换清确认态、三页 onUnload、延时跳转句柄');
});

step('复审回归: OCR 请求在途卸载时必须关闭全局 loading', () => {
  const p = mount('ocr');
  const fakePath = '/__smoke_ocr_inflight.jpg';
  disk[fakePath] = 'AAAA';
  p.setData({ endpoint: 'http://127.0.0.1:1/ocr', savedPath: fakePath, imagePath: fakePath });

  const origRequest = wx.request, origShow = wx.showLoading, origHide = wx.hideLoading;
  let captured = null, hidden = 0;
  wx.showLoading = () => {};
  wx.hideLoading = () => { hidden += 1; };
  wx.request = (o) => { captured = o; };
  try {
    // 截图会外传到用户填的地址，必须先弹确认；未确认前不得发起请求
    const modalBefore = modals.length;
    p.runOcr();
    if (captured) throw new Error('未确认就把截图上传了');
    if (modals.length !== modalBefore + 1) throw new Error('上传前没有弹确认框');
    const ask = modals[modals.length - 1];
    if (String(ask.title).indexOf('第三方') < 0) throw new Error('确认框没有说明会上传到第三方接口');
    if (String(ask.content).indexOf('127.0.0.1:1') < 0) throw new Error('确认框没有显示接口地址');

    ask.success({ confirm: false });
    if (captured) throw new Error('用户取消后仍然上传了');

    ask.success({ confirm: true });
    if (!captured) throw new Error('runOcr 没有发起 request');

    // 同一页面同一接口只确认一次
    const modalAfterConsent = modals.length;
    p.runOcr();
    if (modals.length !== modalAfterConsent) throw new Error('同一接口重复弹确认框');
    if (!captured) throw new Error('已确认后没有发起 request');

    if (hidden !== 0) throw new Error('请求在途时不应提前关闭 loading');
    p.onUnload();
    hidden = 0;
    const toastBefore = toasts.length;
    if (typeof captured.fail === 'function') captured.fail({ errMsg: 'request:fail test' });
    if (hidden < 1) throw new Error('页面卸载后 fail 回调没有关闭全局 loading（会永久卡死）');
    if (toasts.length !== toastBefore) throw new Error('页面卸载后不应再弹 toast');

    hidden = 0;
    if (typeof captured.success === 'function') captured.success({ data: '识别结果' });
    if (hidden < 1) throw new Error('页面卸载后 success 回调没有关闭全局 loading（会永久卡死）');
  } finally {
    wx.request = origRequest; wx.showLoading = origShow; wx.hideLoading = origHide;
    delete disk[fakePath];
  }
  console.log(' ok OCR 请求在途卸载后逐回调关闭全局 loading');
});

step('复审修复: 撤销入口真实性 / 金额归一 / 恶意行号 / OCR白名单 / 分包守卫', () => {
  const EF = require(path.join(root, 'utils/export-files'));
  const LIFE = require(path.join(root, 'packages/worklog/utils/page-life'));

  // 1) undo 写失败时，undoInfo 不能再显示「可撤销」
  S.clearUndo();
  const origSet = wx.setStorageSync;
  let failUndo = false;
  wx.setStorageSync = function (k, v) {
    if (failUndo && k === S.K.undo) throw new Error('quota');
    return origSet(k, v);
  };
  try {
    failUndo = true;
    const e = S.recordUndo({ op: 'x', label: '测试失败日志' });
    if (e.writeOk !== false) throw new Error('写失败没有标记 writeOk:false');
    if (S.undoInfo().available !== false) throw new Error('undo 写失败后仍显示可撤销');
  } finally {
    failUndo = false;
    wx.setStorageSync = origSet;
  }

  // 1b) 日志里若残留 writeOk:false 的条目（例如老版本写入、或回滚写回），
  // undoInfo 必须直接判为不可用，不能只看条数。
  wx.setStorageSync(S.K.undo, [{ id: 'u_bad', ts: '2026-11-30 00:00:00', op: 'x', label: '未落盘的撤销', writeOk: false }]);
  if (S.undoInfo().available !== false) throw new Error('writeOk:false 条目仍显示可撤销');

  // 2) 检查点文件丢失时也不能显示「可撤销」
  S.clearUndo();
  wx.setStorageSync(S.K.undo, [{
    id: 'u_missing_cp', ts: '2026-11-30 00:00:00', op: 'x', label: '孤儿检查点',
    checkpoint: wx.env.USER_DATA_PATH + '/__smoke_missing_checkpoint__.json',
  }]);
  if (S.undoInfo().available !== false) throw new Error('检查点丢失后仍显示可撤销');
  S.clearUndo();

  // 3) resetAll 的撤销日志写失败必须如实回报
  let failResetUndo = false;
  wx.setStorageSync = function (k, v) {
    if (failResetUndo && k === S.K.undo) throw new Error('quota');
    return origSet(k, v);
  };
  try {
    failResetUndo = true;
    const out = S.resetAll();
    if (!out.ok || out.undoAvailable !== false) throw new Error('清空后撤销写失败没有如实回报');
  } finally {
    failResetUndo = false;
    wx.setStorageSync = origSet;
    S.init(); S.applySeed(DEMO.buildDemo());
  }

  // 4) 备份里整数值的金额字符串归一为整数分
  const seed = JSON.parse(S.exportAll());
  seed.bills = seed.bills.slice(0, 1);
  seed.bills[0].amount = String(seed.bills[0].amount);
  const norm = S.importAll(JSON.stringify(seed));
  if (!norm.ok) throw new Error('金额字符串备份恢复失败');
  if (!Number.isInteger(S.getBills()[0].amount)) throw new Error('金额字符串未归一为整数分');

  // 5) 恶意行号不再分配上亿空行
  const bytes = XLSX.buildXlsx([{ name: '账单', rows: [['日期', '金额'], ['2026-11-11', 1]] }]);
  const files = ZIP.readZip(bytes);
  const sheetKey = Object.keys(files).filter((k) => k.indexOf('xl/worksheets/sheet') === 0)[0];
  const { utf8Encode } = require(path.join(root, 'utils/zip'));
  files[sheetKey].data = utf8Encode('<worksheet><sheetData><row r="100000000">'
    + '<c r="A1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>');
  const evil = ZIP.writeZip(Object.keys(files).map((k) => ({ name: k, data: files[k].data })));
  const evilRows = XLSX.readXlsx(evil).rows;
  if (evilRows.length > 100) throw new Error('恶意行号仍触发大量补空行: ' + evilRows.length);

  // 6) OCR 截图纳入可清理白名单
  if (EF.kindOf('ocr_1764000000000.jpg') !== 'OCR 截图') throw new Error('OCR 截图未纳入白名单');
  if (!EF.isExportFile('ocr_1764000000000.jpg')) throw new Error('OCR 截图白名单判定失败');
  if (EF.isExportFile('fenli_checkpoint_cp_x.json')) throw new Error('检查点被误纳入白名单');

  // 7) 工量本：定时器守卫 + 键盘补偿的结构性约束
  const timerPages = ['welcome', 'record-form', 'book-form', 'record-detail',
    'import-preview', 'employee-detail', 'project-detail'];
  timerPages.forEach((n) => {
    const src = fs.readFileSync(path.join(root, 'packages/worklog/pages', n, n + '.js'), 'utf8');
    if (!/SETUP\.setup\(|LIFE\.withTimers\(/.test(src)) throw new Error(n + ' 未接入统一生命周期守卫');
    if (/setTimeout\(/.test(src)) throw new Error(n + ' 仍有裸 setTimeout');
  });
  const inputPages = ['book-form', 'employees', 'projects', 'record-form', 'records',
    'statistics', 'units', 'welcome', 'work-types'];
  inputPages.forEach((n) => {
    const w = fs.readFileSync(path.join(root, 'packages/worklog/pages', n, n + '.wxml'), 'utf8');
    if (!/wl-keyboard-spacer/.test(w) || !/keyboardHeight/.test(w)) {
      throw new Error(n + ' 缺少键盘底部留白');
    }
    const j = fs.readFileSync(path.join(root, 'packages/worklog/pages', n, n + '.js'), 'utf8');
    if (!/SETUP\.setup\(/.test(j)) throw new Error(n + ' 未接入键盘补偿');
  });
  // page-life 的 later 回调在 onUnload 后不得执行（结果在最末尾的延时断言里检查）
  global.__lifeProbeFired = 0;
  const probe = LIFE.withTimers({});
  probe.later(() => { global.__lifeProbeFired += 1; }, 5);
  probe.onUnload();

  // 8) mine 深链 data-key 已落地，app-modes 跳转失败会清标志
  const mineWxml = fs.readFileSync(path.join(root, 'pages/mine/mine.wxml'), 'utf8');
  if (!/data-key="manage"[^>]*bindtap="goGuide"/.test(mineWxml)) throw new Error('使用说明入口仍无 data-key');
  const modes = fs.readFileSync(path.join(root, 'utils/app-modes.js'), 'utf8');
  if (!/fail\(\)\s*\{[^}]*__modeJumped\s*=\s*false/.test(modes)) throw new Error('跳转失败未清 __modeJumped');

  console.log(' ok 复审修复：撤销真实性 / 金额归一 / 恶意行号 / OCR白名单 / 分包守卫');
});

setTimeout(() => {
  // 备注失焦后 120ms 应自动恢复数字键盘
  if (global.__lifeProbeFired !== 0) failures.push('page-life later callback fired after onUnload');
  const probe = global.__noteBlurProbe;
  if (probe && probe.data.noteEditing) failures.push('index note blur did not restore keypad');
  console.log('\n--- result ---');
  if (failures.length) {
    failures.forEach((f) => console.log('FAIL', f));
    process.exit(1);
  }
  console.log('SMOKE: PASS (' + PAGES.length + ' pages)');
}, 200);
