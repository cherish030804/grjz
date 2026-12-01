const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const R = require('../../utils/reorder');
const RU = require('../../utils/rules');
const RC = require('../../utils/recurring');
const BT = require('../../utils/bill-time');
const M = require('../../utils/app-modes');
const P = require('../../utils/palette');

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
    tags: [], tagIds: [], tagsText: '', newTagName: '', tagAdding: false,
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
    // 1.5：打开时只提示到期期数，不自动写账本，由用户在周期页确认补记
    dueCount: 0, dueTotalText: '0.00',
    // 重置表单：二次确认（勾选 + 点按钮）后只清空当前这笔，不动已有账单
    resetSheet: false, resetChecked: false,
  },

  onLoad() {
    // 工量本用户在原生 tabBar 上误触「记账」时回到工量本首页，不接管本页。
    if (M.leaveForWorklog('/pages/index/index', this)) return;
    require('../../utils/ledgerBoot').ensure();
    this._dragIndex = -1;
    this._dragMoved = false;
    this._cellRects = [];
    this._orderDirty = false;
    // 用户主动选过分类 / 账户后，规则不再覆盖这两个字段
    this._catTouched = false;
    this._accTouched = false;
    this.setData({ date: F.today(), time: F.formatTime(new Date()) });
    this.refresh();
  },

  onShow() {
    if (M.leaveForWorklog('/pages/index/index', this)) return;
    this.refresh();
    // 确认框等待用户核对时，不要用编辑/识别草稿覆盖当前表单
    if (this.data.confirmSheet) return;
    this.consumePending();
  },

  // 页面卸载时撤销未触发的定时器：备注键盘恢复与编辑后延时跳账单页，
  // 否则回调会对已销毁页面 setData，或在用户已切走后强制跳转。
  onUnload() {
    clearTimeout(this._noteBlurTimer);
    clearTimeout(this._jumpTimer);
    this._noteBlurTimer = null;
    this._jumpTimer = null;
  },

  // 切换本机账号后由 utils/identity.js 广播：丢弃上一个账号的未提交表单、
  // 确认层与已选标签，分类/账户 id 由 refresh() 重新落到新账本的有效项上。
  onAccountSwitch() {
    this._catTouched = false;
    this._accTouched = false;
    // 核对层打开时切账号会绕过 cancelConfirm/confirmSave，这两个非响应式字段必须在这里清掉，
    // 否则 _confirmOpen 永远停在 true，回到本页后再点保存会被 save() 开头静默 return。
    this._confirmOpen = false;
    this._pendingPayload = null;
    this.setData({
      amountStr: '', amountText: '0', amountFen: 0,
      note: '', noteDraft: '', noteFocus: false, noteEditing: false,
      tagIds: [], tagsText: '', newTagName: '', tagAdding: false,
      categoryId: '', accountId: '',
      date: F.today(), time: F.formatTime(new Date()),
      isEdit: false, editId: '', keypadOn: true,
      source: 'manual', screenshot_path: '',
      confirmSheet: false, confirm: {}, sheet: '', sheetTitle: '',
      resetSheet: false, resetChecked: false,
    });
    this.refresh();
  },

  // 把最新数据补进表单，不覆盖用户已经填好的内容
  refresh() {
    const d = this.data;
    const cats = S.getCategories();
    const bills = S.getBills();
    const accounts = S.getAccounts();
    const meta = S.getMeta();

    // 用户拖过顺序就用固定顺序，否则保持「最近用过的排前面」
    const typeCats = P.withTones(R.orderCategories(cats, d.type, bills, S.getCategorySortMode()));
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

    // 周期账单：只算「有几期到期」，不落库。用户点头才在周期页补记。
    const templates = S.getRecurring();
    const byId = {};
    templates.forEach(function (t) { if (t && t.id) byId[t.id] = t; });
    const due = RC.dueTemplates(templates, F.today());
    const dueCount = due.reduce(function (s, x) { return s + x.count; }, 0);
    const dueTotal = due.reduce(function (s, x) {
      return s + x.count * ((byId[x.id] && byId[x.id].amount) || 0);
    }, 0);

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
      dueCount: dueCount, dueTotalText: F.money(dueTotal),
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
    // 草稿（编辑 / 识别）里的分类与账户视为已确认，规则不再覆盖
    this._catTouched = true;
    this._accTouched = true;
    this.setData({
      type: b.type || 'expense',
      amountStr: F.money(b.amount).replace(/,/g, ''),
      categoryId: b.category_id || '',
      tagIds: (b.tags || []).slice(),
      date: b.date || F.today(),
      time: BT.clockOf(b.time) || F.formatTime(new Date()),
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
    this._catTouched = true;
    this.setData({ categoryId: e.currentTarget.dataset.id });
    this.refresh();
  },

  // ---- 分类多行网格 + 拖动排序 ----
  buildGridCells(list, expanded) {
    const all = list || [];
    const shown = expanded ? all : all.slice(0, COLLAPSED_COUNT);
    return shown.map(function (c) {
      return { id: c.id, name: c.name, icon: c.icon, tone: c.tone };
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
    this.setData({ sheet: sheet, sheetTitle: title, newTagName: '', tagAdding: false });
    this.refresh(); // 确保弹层里是最新的一套标签
  },
  closeSheet() {
    this.setData({ sheet: '', tagAdding: false });
    this.refresh();
  },
  onNewTagInput(e) { this.setData({ newTagName: e.detail.value }); },

  // 标签弹层：说明收进标题旁的信息图标，新增收进右上角「＋」，删除走长按
  openTagAdd() { this.setData({ tagAdding: true }); },
  cancelTagAdd() { this.setData({ tagAdding: false, newTagName: '' }); this.hideKeyboard(); },
  goTags() {
    this.setData({ sheet: '', tagAdding: false });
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
      title: '归档并删除标签 #' + tag.name + '？',
      content: '删除后它不再出现在记账选项里，已记的账会保留当时的标签名「' + tag.name + '」，账单本身不变。',
      confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        const out = S.removeTag(id);
        if (!out || !out.ok) { wx.showToast({ title: (out && out.message) || '删除失败，请重试', icon: 'none' }); return; }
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
    this._accTouched = true;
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

    // 规则只预填「用户没有主动选过」的字段；已确认的分类 / 账户原样保留。
    const ctx = { categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags() };
    const rules = S.getRules();
    const applied = d.isEdit
      ? { draft: { category_id: d.categoryId, account_id: d.accountId, tags: d.tagIds.slice(), note: d.note }, matched: null }
      : RU.applyRules({
        type: d.type, note: d.note,
        category_id: this._catTouched ? d.categoryId : '',
        account_id: this._accTouched ? d.accountId : '',
        tags: d.tagIds.slice(),
      }, rules, ctx);
    const categoryId = applied.draft.category_id || d.categoryId;
    const accountId = applied.draft.account_id || d.accountId;
    const tagIds = applied.draft.tags;
    const note = applied.draft.note || d.note;
    if (applied.matched) S.setRules(RU.bumpHit(rules, applied.matched.id));
    if (!categoryId) { wx.showToast({ title: '先选一个分类', icon: 'none' }); return; }
    if (!accountId) { wx.showToast({ title: '先在「管理」里建一个账户', icon: 'none' }); return; }

    const payload = {
      type: d.type, amount: fen, category_id: categoryId,
      tags: tagIds.slice(), date: d.date, time: d.date + ' ' + d.time + ':00',
      note: note, account_id: accountId,
      source: d.source || 'manual', screenshot_path: d.screenshot_path || '',
    };

    const cat = ctx.categories.find(function (c) { return c.id === categoryId; });
    const acc = ctx.accounts.find(function (a) { return a.id === accountId; });
    const tagsText = tagIds.map(function (id) {
      const t = ctx.tags.find(function (x) { return x.id === id; });
      return t ? '#' + t.name : '';
    }).filter(Boolean).join(' ') || '无标签';
    if (applied.matched) {
      this.setData({ categoryId: categoryId, accountId: accountId, tagIds: tagIds, note: note, noteDraft: note });
    }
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
        accountText: acc ? acc.name : d.accountName,
        dateText: d.date + ' ' + d.time,
        tagsText: tagsText,
        noteText: (note || '').trim() || '无备注',
        hintText: d.isEdit
          ? '确认后会覆盖这笔账单原来的内容；点「返回修改」不保存。'
          : (applied.matched ? '已按本机规则自动预填，请核对后再确认。' : '请核对无误后再确认；点「返回修改」不会记下这笔账。'),
      },
    });
  },

  // 返回修改 / 点遮罩：丢弃待写数据，表单原样保留
  cancelConfirm() {
    this._confirmOpen = false;
    this._pendingPayload = null;
    this.setData({ confirmSheet: false });
    this.refresh(); // 规则预填改过表单，返回修改时把分类 / 标签 / 账户显示同步过来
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
      const res = S.updateBill(d.editId, payload);
      if (!res || !res.ok) {
        // 写失败时绝不提示成功、也不清表单：用户还在编辑态，原样保留可以重试。
        wx.showToast({
          title: res && res.error === 'NOT_FOUND' ? '这笔账单已不存在，请返回列表刷新' : '保存失败：存储空间不足，请清理后重试',
          icon: 'none',
        });
        return;
      }
      wx.showToast({ title: '已更新', icon: 'success' });
      this.clearForm();
      // 保存句柄：400ms 内用户若已切走/卸载，onUnload 会取消，避免强制跳回账单页。
      this._jumpTimer = setTimeout(() => {
        this._jumpTimer = null;
        wx.switchTab({ url: '/pages/bills/bills' });
      }, 400);
      return;
    }

    if (!S.addBill(payload)) {
      wx.showToast({ title: '保存失败：存储空间不足，请清理后重试', icon: 'none' });
      return;
    }
    wx.showToast({ title: '已记下 ' + F.money(payload.amount), icon: 'none', duration: 1200 });
    // 金额、备注、标签清空，分类和账户留着，方便连续记
    this.setData({ amountStr: '', amountText: '0', amountFen: 0, note: '', noteDraft: '', noteFocus: false, noteEditing: false, tagIds: [], source: 'manual', screenshot_path: '' });
    this.refresh();
  },

  clearForm() {
    this._catTouched = false;
    this._accTouched = false;
    this.setData({
      amountStr: '', amountText: '0', amountFen: 0, note: '', noteDraft: '',
      noteFocus: false, noteEditing: false,
      tagIds: [], isEdit: false, editId: '', source: 'manual', screenshot_path: '',
    });
    this.refresh();
  },

  goOcr() { wx.navigateTo({ url: '/pages/ocr/ocr' }); },
  goRecurring() { wx.navigateTo({ url: '/pages/recurring/recurring' }); },
  goBudget() { wx.navigateTo({ url: '/pages/budget/budget' }); },
  goCategories() { wx.navigateTo({ url: '/pages/categories/categories' }); },
  goAccounts() { wx.navigateTo({ url: '/pages/accounts/accounts' }); },

  // ---- 重置表单（二次确认）----
  // 只清「正在填的这一笔」：金额、备注、标签、已选分类与账户回到默认，
  // 不动已有账单、分类、账户、标签、预算与周期模板。
  openReset() {
    this.hideKeyboard();
    this.setData({ resetSheet: true, resetChecked: false });
  },
  cancelReset() { this.setData({ resetSheet: false, resetChecked: false }); },
  toggleResetConfirm() { this.setData({ resetChecked: !this.data.resetChecked }); },
  confirmReset() {
    if (!this.data.resetChecked) {
      wx.showToast({ title: '请先勾选确认', icon: 'none' });
      return;
    }
    this._confirmOpen = false;
    this._pendingPayload = null;
    this._catTouched = false;
    this._accTouched = false;
    this.setData({
      resetSheet: false, resetChecked: false,
      type: 'expense',
      amountStr: '', amountText: '0', amountFen: 0,
      note: '', noteDraft: '', noteFocus: false, noteEditing: false,
      tagIds: [], tagsText: '', newTagName: '', tagAdding: false,
      categoryId: '', accountId: '',
      date: F.today(), time: F.formatTime(new Date()),
      isEdit: false, editId: '', keypadOn: true,
      source: 'manual', screenshot_path: '',
      sheet: '', sheetTitle: '', confirmSheet: false, confirm: {},
      catExpanded: false,
    });
    this.refresh();
    wx.showToast({ title: '表单已重置', icon: 'none' });
  },
}));
