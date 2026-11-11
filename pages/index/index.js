const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');

// 账户与备注已常驻首屏，底部弹层只保留标签与日期
const SHEET_TITLES = { tag: '标签', date: '日期与时间' };

Page({
  data: {
    keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'],
    type: 'expense',
    amountStr: '', amountText: '0', amountFen: 0,
    categories: [],
    categoryId: '', categoryName: '',
    tags: [], tagIds: [], tagsText: '', newTagName: '',
    date: '', time: '', dateLabel: '',
    accounts: [], accountId: '', accountName: '',
    note: '', noteDraft: '',
    // 备注输入态：聚焦时收起自绘数字键盘，交给微信输入法
    noteFocus: false, noteEditing: false,
    budget: { isSet: false },
    sheet: '', sheetTitle: '',
    isEdit: false, editId: '', keypadOn: true,
    source: 'manual', screenshot_path: '',
    heroHint: '',
    // 保存前确认：confirmSheet 打开时表单冻结，只有确认后才真正写库
    confirmSheet: false, confirm: {},
  },

  onLoad() {
    this.setData({ date: F.today(), time: F.formatTime(new Date()) });
    this.refresh();
  },

  onShow() {
    this.refresh();
    // 确认框等待用户核对时，不要用编辑/识别草稿覆盖当前表单
    if (this.data.confirmSheet) return;
    this.consumePending();
  },

  // 把最新数据补进表单，不覆盖用户已经填好的内容
  refresh() {
    const d = this.data;
    const cats = S.getCategories();
    const bills = S.getBills();
    const accounts = S.getAccounts();
    const meta = S.getMeta();

    const lastUsed = {};
    bills.forEach(function (b) {
      const t = b.time || '';
      if (!lastUsed[b.category_id] || t > lastUsed[b.category_id]) lastUsed[b.category_id] = t;
    });
    const typeCats = cats.filter(function (c) { return c.type === d.type; }).sort(function (a, b) {
      const diff = (lastUsed[b.id] || '').localeCompare(lastUsed[a.id] || '');
      return diff || (a.sort || 0) - (b.sort || 0);
    });
    this._typeCats = typeCats;

    let categoryId = d.categoryId;
    if (!typeCats.some(function (c) { return c.id === categoryId; })) categoryId = typeCats.length ? typeCats[0].id : '';
    const category = typeCats.find(function (c) { return c.id === categoryId; });

    let accountId = d.accountId || meta.default_account || '';
    const balances = A.accountBalances(accounts, bills);
    if (!balances.some(function (a) { return a.id === accountId; })) accountId = balances.length ? balances[0].id : '';
    const account = balances.find(function (a) { return a.id === accountId; });

    const tagIds = d.tagIds.slice();
    const tagList = S.getTags().slice().sort(function (a, b) {
      return (b.use_count || 0) - (a.use_count || 0);
    }).map(function (t) {
      return { id: t.id, name: t.name, use_count: t.use_count || 0, selected: tagIds.indexOf(t.id) >= 0 };
    });
    const tagsText = tagList.filter(function (t) { return t.selected; }).map(function (t) { return '#' + t.name; }).join(' ');

    const month = F.thisMonth();
    const budget = A.budgetProgress(month, bills, cats, S.getBudget(month)).total;
    const fen = F.yuanToFen(d.amountStr || '0') || 0;
    const dateLabel = d.date === F.today() ? '今天 ' + d.time : F.shortLabel(d.date) + ' ' + d.time;
    const heroHint = category ? category.name + ' · ' + (account ? account.name : '') : '先选一个分类';

    this.setData({
      categories: typeCats,
      categoryId: categoryId, categoryName: category ? category.name : '',
      accounts: balances, accountId: accountId, accountName: account ? account.name : '未设置账户',
      tags: tagList, tagIds: tagIds, tagsText: tagsText,
      budget: budget,
      amountText: d.amountStr || '0', amountFen: fen,
      dateLabel: dateLabel, heroHint: heroHint,
    });
  },

  consumePending() {
    const app = getApp();
    if (!app || !app.globalData) return;
    const g = app.globalData;
    if (g.pendingEdit) {
      const id = g.pendingEdit;
      g.pendingEdit = null;
      const bill = S.getBills().find(function (b) { return b.id === id; });
      if (bill) { this.applyBill(bill, true); return; }
    }
    if (g.pendingDraft) {
      const draft = g.pendingDraft;
      g.pendingDraft = null;
      this.applyBill(draft, false);
      wx.showToast({ title: '已填入识别结果，请核对', icon: 'none', duration: 1800 });
    }
  },

  applyBill(b, isEdit) {
    this.setData({
      type: b.type || 'expense',
      amountStr: F.money(b.amount).replace(/,/g, ''),
      categoryId: b.category_id || '',
      tagIds: (b.tags || []).slice(),
      date: b.date || F.today(),
      time: b.time ? F.formatTime(b.time) : F.formatTime(new Date()),
      note: b.note || '', noteDraft: b.note || '',
      noteFocus: false, noteEditing: false,
      accountId: b.account_id || '',
      source: b.source || 'manual',
      screenshot_path: b.screenshot_path || '',
      isEdit: !!isEdit,
      editId: isEdit ? b.id : '',
      sheet: '',
    });
    this.refresh();
  },

  // 键盘
  pressKey(e) {
    const k = e.currentTarget.dataset.key;
    let s = this.data.amountStr;
    if (k === '⌫') {
      s = s.slice(0, -1);
    } else if (k === '.') {
      if (s.indexOf('.') >= 0) return;
      s = (s || '0') + '.';
    } else {
      if (s === '0') s = k;
      else if (s.indexOf('.') >= 0 && s.split('.')[1].length >= 2) return;
      else if (s.replace('.', '').length >= 9) return;
      else s = s + k;
    }
    this.setData({ amountStr: s, amountText: s || '0', amountFen: F.yuanToFen(s || '0') || 0 });
  },
  clearAmount(e) {
    if (e && e.currentTarget.dataset.key !== '⌫') return;
    this.setData({ amountStr: '', amountText: '0', amountFen: 0 });
  },

  switchType(e) {
    this.setData({ type: e.currentTarget.dataset.type, categoryId: '' });
    this.refresh();
  },
  chooseCategory(e) {
    this.setData({ categoryId: e.currentTarget.dataset.id });
    this.refresh();
  },

  // 弹层：账户与备注已常驻首屏，这里只管标签与日期
  openSheet(e) {
    const sheet = e.currentTarget.dataset.sheet;
    this.setData({ sheet: sheet, sheetTitle: SHEET_TITLES[sheet] || '', newTagName: '' });
  },
  closeSheet() {
    this.setData({ sheet: '' });
    this.refresh();
  },
  onNewTagInput(e) { this.setData({ newTagName: e.detail.value }); },

  // 常驻备注：输入即写入 note；聚焦时自绘数字键盘让位给微信输入法
  onNoteInput(e) {
    const v = e.detail.value;
    this.setData({ note: v, noteDraft: v });
  },
  onNoteFocus() {
    clearTimeout(this._noteBlurTimer);
    this.setData({ noteFocus: true, noteEditing: true });
  },
  onNoteBlur() {
    // 延迟一拍再恢复数字键盘：点「完成」时 blur 会先于 tap 触发，
    // 若这里立即把 noteEditing 置 false，onNoteAction 会误判成「开始输入」而重新唤起输入法。
    // 先撤 focus 标记（blur 已经发生，幂等），noteEditing 留到定时器里再撤。
    clearTimeout(this._noteBlurTimer);
    this.setData({ noteFocus: false });
    this._noteBlurTimer = setTimeout(() => {
      if (this.data.noteFocus) return; // 期间又重新聚焦了
      this.setData({ noteEditing: false });
    }, 120);
  },
  onNoteAction() {
    clearTimeout(this._noteBlurTimer);
    // 右侧按钮常驻渲染，避免 blur 先把按钮移除导致点击丢失
    if (this.data.noteEditing) this.onNoteDone();
    else this.setData({ noteFocus: true, noteEditing: true });
  },
  onNoteDone() {
    clearTimeout(this._noteBlurTimer);
    this.setData({ noteFocus: false, noteEditing: false });
  },
  toggleTag(e) {
    const id = e.currentTarget.dataset.id;
    const ids = this.data.tagIds.slice();
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1); else ids.push(id);
    this.setData({ tagIds: ids });
    this.refresh();
  },
  addTag() {
    const name = (this.data.newTagName || '').trim();
    if (!name) { wx.showToast({ title: '先写个标签名', icon: 'none' }); return; }
    const res = S.addTag({ name: name });
    if (!res.ok) { wx.showToast({ title: res.message || '添加失败', icon: 'none' }); return; }
    this.setData({ tagIds: this.data.tagIds.concat([res.data.id]), newTagName: '' });
    this.refresh();
  },
  chooseAccount(e) {
    this.setData({ accountId: e.currentTarget.dataset.id, sheet: '' });
    this.refresh();
  },
  onDateChange(e) { this.setData({ date: e.detail.value }); this.refresh(); },
  onTimeChange(e) { this.setData({ time: e.detail.value }); this.refresh(); },

  // 第一步：校验后只弹出核对层，绝不写库
  save() {
    if (this._confirmOpen) return;
    // 输入法若还开着，先收起，避免核对层被系统键盘遮住
    if (this.data.noteEditing) this.onNoteDone();
    const d = this.data;
    const fen = F.yuanToFen(d.amountStr || '0');
    if (!fen || fen <= 0) { wx.showToast({ title: '先输入金额', icon: 'none' }); return; }
    if (!d.categoryId) { wx.showToast({ title: '先选一个分类', icon: 'none' }); return; }
    if (!d.accountId) { wx.showToast({ title: '先在「我的」里建一个账户', icon: 'none' }); return; }

    const payload = {
      type: d.type, amount: fen, category_id: d.categoryId,
      tags: d.tagIds.slice(), date: d.date, time: d.date + ' ' + d.time + ':00',
      note: d.note, account_id: d.accountId,
      source: d.source || 'manual', screenshot_path: d.screenshot_path || '',
    };

    const cat = S.getCategories().find(function (c) { return c.id === d.categoryId; });
    this._pendingPayload = payload;
    this._confirmOpen = true;
    this.setData({
      sheet: '', confirmSheet: true,
      confirm: {
        title: d.isEdit ? '确认修改这笔账' : '确认记下这笔账',
        okText: d.isEdit ? '确认修改' : '确认记下',
        typeText: d.type === 'income' ? '收入' : '支出',
        amountText: '¥' + F.money(fen),
        isIncome: d.type === 'income',
        categoryText: cat ? cat.name : '未分类',
        accountText: d.accountName,
        dateText: d.date + ' ' + d.time,
        tagsText: d.tagsText || '无标签',
        noteText: (d.note || '').trim() || '无备注',
        hintText: d.isEdit
          ? '确认后会覆盖这笔账单原来的内容；点「返回修改」不保存。'
          : '请核对无误后再确认；点「返回修改」不会记下这笔账。',
      },
    });
  },

  // 返回修改 / 点遮罩：丢弃待写数据，表单原样保留
  cancelConfirm() {
    this._confirmOpen = false;
    this._pendingPayload = null;
    this.setData({ confirmSheet: false });
  },

  // 第二步：用户核对通过，才真正落库
  confirmSave() {
    const payload = this._pendingPayload;
    if (!payload) { this.cancelConfirm(); return; }
    const d = this.data;
    this._confirmOpen = false;
    this._pendingPayload = null;
    this.setData({ confirmSheet: false });

    if (d.isEdit) {
      S.updateBill(d.editId, payload);
      wx.showToast({ title: '已更新', icon: 'success' });
      this.clearForm();
      setTimeout(function () { wx.switchTab({ url: '/pages/bills/bills' }); }, 400);
      return;
    }

    S.addBill(payload);
    wx.showToast({ title: '已记下 ' + F.money(payload.amount), icon: 'none', duration: 1200 });
    // 金额、备注、标签清空，分类和账户留着，方便连续记
    this.setData({ amountStr: '', amountText: '0', amountFen: 0, note: '', noteDraft: '', noteFocus: false, noteEditing: false, tagIds: [], source: 'manual', screenshot_path: '' });
    this.refresh();
  },

  clearForm() {
    this.setData({
      amountStr: '', amountText: '0', amountFen: 0, note: '', noteDraft: '',
      noteFocus: false, noteEditing: false,
      tagIds: [], isEdit: false, editId: '', source: 'manual', screenshot_path: '',
    });
    this.refresh();
  },

  goOcr() { wx.navigateTo({ url: '/pages/ocr/ocr' }); },
  goBudget() { wx.navigateTo({ url: '/pages/budget/budget' }); },
  goCategories() { wx.navigateTo({ url: '/pages/categories/categories' }); },
  goAccounts() { wx.navigateTo({ url: '/pages/accounts/accounts' }); },
});
