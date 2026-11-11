const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const R = require('../../utils/reorder');

// 账户与备注已常驻首屏，底部弹层只保留标签与日期
// 标签弹层按当前收支类型显示对应的一套，标题也随之变化
const SHEET_TITLES = { date: '日期与时间' };
const CAT_COLUMNS = 5;
const COLLAPSED_COUNT = CAT_COLUMNS * 2; // 默认两行，展开后显示全部

Page(KB.withKeyboard({
  data: {
    keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'],
    type: 'expense',
    amountStr: '', amountText: '0', amountFen: 0,
    categories: [], gridCells: [], totalCategories: 0,
    collapsedCount: COLLAPSED_COUNT, catExpanded: false,
    sortMode: false, dragIndex: -1,
    categoryId: '', categoryName: '',
    tags: [], tagIds: [], tagsText: '', newTagName: '', tagTip: false, tagAdding: false,
    tagTypeText: '支出',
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
    this._dragIndex = -1;
    this._dragMoved = false;
    this._cellRects = [];
    this._orderDirty = false;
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

    // 用户拖过顺序就用固定顺序，否则保持「最近用过的排前面」
    const typeCats = R.orderCategories(cats, d.type, bills, S.getCategorySortMode());
    this._typeCats = typeCats;

    let categoryId = d.categoryId;
    if (!typeCats.some(function (c) { return c.id === categoryId; })) categoryId = typeCats.length ? typeCats[0].id : '';
    const category = typeCats.find(function (c) { return c.id === categoryId; });

    let accountId = d.accountId || meta.default_account || '';
    const balances = A.accountBalances(accounts, bills);
    if (!balances.some(function (a) { return a.id === accountId; })) accountId = balances.length ? balances[0].id : '';
    const account = balances.find(function (a) { return a.id === accountId; });

    // 支出和收入各有自己的一套标签：切换收支时，另一套已选的标签自动丢弃，
    // 绝不会把支出标签带到收入账单上。两套共用「最近使用优先」这一排序规则。
    const ownedTags = S.getTags(d.type);
    const ownedIds = ownedTags.map(function (t) { return t.id; });
    const tagIds = d.tagIds.filter(function (id) { return ownedIds.indexOf(id) >= 0; });
    const tagList = S.getTagsOrdered(d.type).map(function (t) {
      return {
        id: t.id, name: t.name, type: S.tagType(t), use_count: t.use_count || 0,
        lastUsed: (t.last_used_at || '').slice(5, 10),
        selected: tagIds.indexOf(t.id) >= 0,
      };
    });
    const tagsText = tagList.filter(function (t) { return t.selected; }).map(function (t) { return '#' + t.name; }).join(' ');

    const month = F.thisMonth();
    const budget = A.budgetProgress(month, bills, cats, S.getBudget(month)).total;
    const fen = F.yuanToFen(d.amountStr || '0') || 0;
    const dateLabel = d.date === F.today() ? '今天 ' + d.time : F.shortLabel(d.date) + ' ' + d.time;
    const heroHint = category ? category.name + ' · ' + (account ? account.name : '') : '先选一个分类';

    this.setData({
      categories: typeCats,
      gridCells: this.buildGridCells(typeCats, d.catExpanded),
      totalCategories: typeCats.length,
      categoryId: categoryId, categoryName: category ? category.name : '',
      accounts: balances, accountId: accountId, accountName: account ? account.name : '未设置账户',
      tags: tagList, tagIds: tagIds, tagsText: tagsText,
      tagTypeText: d.type === 'income' ? '收入' : '支出',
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
    const next = e.currentTarget.dataset.type;
    if (next === this.data.type) return;
    const hadTags = this.data.tagIds.length > 0;
    this.setData({ type: next, categoryId: '' });
    this.refresh(); // refresh 会把另一套已选的标签过滤掉
    if (hadTags) {
      wx.showToast({ title: '已切换到' + (next === 'income' ? '收入' : '支出') + '标签', icon: 'none' });
    }
  },
  chooseCategory(e) {
    this.setData({ categoryId: e.currentTarget.dataset.id });
    this.refresh();
  },

  // ---- 分类多行网格 + 拖动排序 ----
  buildGridCells(list, expanded) {
    const all = list || [];
    const shown = expanded ? all : all.slice(0, COLLAPSED_COUNT);
    return shown.map(function (c) {
      return { id: c.id, name: c.name, icon: c.icon };
    });
  },

  toggleCats() {
    const expanded = !this.data.catExpanded;
    this.setData({ catExpanded: expanded, gridCells: this.buildGridCells(this.data.categories, expanded) });
  },

  onCatTap(e) {
    if (this.data.sortMode) return;
    this.chooseCategory(e);
  },

  // 长按图标也能直接进排序态并接着拖
  onCatLongPress(e) {
    if (this.data.sortMode) return;
    this.enterSort();
    this._dragMoved = false;
    const idx = Number(e.currentTarget.dataset.index);
    this._dragIndex = isNaN(idx) ? -1 : idx;
    this.setData({ dragIndex: this._dragIndex });
  },

  enterSort() {
    const that = this;
    const cells = this.buildGridCells(this.data.categories, true);
    this._dragIndex = -1;
    this._dragMoved = false;
    this._cellRects = [];
    this.setData({ sortMode: true, catExpanded: true, dragIndex: -1, gridCells: cells }, function () {
      // 布局稳定后缓存每个格子的位置，拖动时按坐标命中
      if (typeof wx === 'undefined' || !wx.createSelectorQuery) return;
      wx.createSelectorQuery().in(that).selectAll('.cat-cell').boundingClientRect(function (rects) {
        that._cellRects = rects || [];
      }).exec();
    });
  },

  exitSort() {
    this._dragIndex = -1;
    this.setData({ sortMode: false, catExpanded: false, dragIndex: -1 });
    this.refresh();
    if (this._orderDirty) {
      this._orderDirty = false;
      wx.showToast({ title: '顺序已保存', icon: 'none' });
    }
  },

  onCatTouchStart(e) {
    if (!this.data.sortMode) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    const idx = R.hitIndex(this._cellRects, t.clientX, t.clientY);
    if (idx < 0 || idx >= this.data.categories.length) return;
    this._dragIndex = idx;
    this._dragMoved = false;
    this.setData({ dragIndex: idx });
  },

  onCatTouchMove(e) {
    if (!this.data.sortMode || this._dragIndex < 0) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    const list = this.data.categories;
    const to = R.hitIndex(this._cellRects, t.clientX, t.clientY);
    if (to < 0 || to >= list.length || to === this._dragIndex) return;
    const next = R.moveItem(list, this._dragIndex, to);
    this._dragIndex = to;
    this._dragMoved = true;
    this.setData({ categories: next, gridCells: this.buildGridCells(next, true), dragIndex: to });
  },

  onCatTouchEnd() {
    if (!this.data.sortMode) return;
    // 只点一下（没有真的换位）不写库，也不把排序切成手动模式
    const wasDragging = this._dragIndex >= 0 && this._dragMoved === true;
    this._dragIndex = -1;
    this.setData({ dragIndex: -1 });
    if (!wasDragging) return;
    // 松手即落库，避免中途退出丢失顺序
    S.reorderCategories(this.data.categories.map(function (c) { return c.id; }));
    this._orderDirty = true;
  },

  // 弹层：账户与备注已常驻首屏，这里只管标签与日期
  openSheet(e) {
    const sheet = e.currentTarget.dataset.sheet;
    const title = sheet === 'tag'
      ? (this.data.type === 'income' ? '收入标签' : '支出标签')
      : (SHEET_TITLES[sheet] || '');
    this.setData({ sheet: sheet, sheetTitle: title, newTagName: '', tagTip: false, tagAdding: false });
    this.refresh(); // 确保弹层里是最新的一套标签
  },
  closeSheet() {
    this.setData({ sheet: '', tagTip: false, tagAdding: false });
    this.refresh();
  },
  onNewTagInput(e) { this.setData({ newTagName: e.detail.value }); },

  // 标签弹层：说明收进「?」，新增收进右上角「＋」，删除走长按
  toggleTagTip() { this.setData({ tagTip: !this.data.tagTip }); },
  openTagAdd() { this.setData({ tagAdding: true, tagTip: false }); },
  cancelTagAdd() { this.setData({ tagAdding: false, newTagName: '' }); this.hideKeyboard(); },
  goTags() {
    this.setData({ sheet: '', tagTip: false, tagAdding: false });
    wx.navigateTo({ url: '/pages/tags/tags?type=' + this.data.type });
  },
  deleteTagByLong(e) {
    this._tagLongAt = Date.now();
    this.deleteTag(e);
  },
  deleteTag(e) {
    const id = e.currentTarget.dataset.id;
    const tag = this.data.tags.find(function (t) { return t.id === id; });
    if (!tag) return;
    const that = this;
    wx.showModal({
      title: '删除标签 #' + tag.name + '？',
      content: '它会从所有账单上摘掉，账单本身保留。',
      confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        S.removeTag(id);
        that.setData({ tagIds: that.data.tagIds.filter(function (x) { return x !== id; }) });
        that.refresh();
        wx.showToast({ title: '已删除', icon: 'none' });
      },
    });
  },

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
    // 长按删除后系统仍可能补一个 tap，这里吞掉，避免顺手改掉勾选
    if (this._tagLongAt && Date.now() - this._tagLongAt < 400) return;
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
    const res = S.addTag({ name: name, type: this.data.type });
    if (!res.ok) { wx.showToast({ title: res.message || '添加失败', icon: 'none' }); return; }
    this.setData({ tagIds: this.data.tagIds.concat([res.data.id]), newTagName: '', tagAdding: false });
    this.hideKeyboard();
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
    this.hideKeyboard();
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
}));
