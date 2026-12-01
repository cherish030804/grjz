const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const R = require('../../utils/reorder');
const P = require('../../utils/palette');

Page(KB.withKeyboard({
  data: {
    type: 'expense', items: [], sheet: false, editing: false,
    sortMode: false, dragIndex: -1, manualOrder: false,
    form: { id: '', name: '', icon: '', type: 'expense', budget: '0' },
  },
  onLoad() {
    this._dragIndex = -1;
    this._dragMoved = false;
    this._listRects = [];
    this._orderDirty = false;
    this.refresh();
  },
  onShow() { if (!this.data.sheet) this.refresh(); },

  refresh() {
    const month = F.thisMonth();
    const cb = S.getBudget(month).category_budgets || {};
    const bills = S.getBills();
    const mode = S.getCategorySortMode();
    const ordered = P.withTones(R.orderCategories(S.getCategories(), this.data.type, bills, mode));
    const items = ordered.map(function (c) {
      const set = cb[c.id] || 0;
      let count = 0;
      bills.forEach(function (b) { if (b.category_id === c.id) count += 1; });
      return {
        id: c.id, name: c.name, icon: c.icon, is_default: c.is_default, tone: c.tone,
        subText: (set ? '预算 ' + F.money(set) + ' / 月 · ' : '未设预算 · ') + count + ' 笔账单',
      };
    });
    this.setData({ items: items, manualOrder: mode === 'manual' });
  },

  switchType(e) {
    this.setData({ type: e.currentTarget.dataset.type, sortMode: false, dragIndex: -1 });
    this._dragIndex = -1;
    this.refresh();
  },

  // ---- 拖动排序 ----
  toggleSort() {
    if (this.data.sortMode) { this.exitSort(); return; }
    const that = this;
    this._dragIndex = -1;
    this._dragMoved = false;
    this._listRects = [];
    this.setData({ sortMode: true, dragIndex: -1, sheet: false }, function () {
      that.measureRows();
    });
  },

  exitSort() {
    this._dragIndex = -1;
    this.setData({ sortMode: false, dragIndex: -1 });
    this.refresh();
    if (this._orderDirty) {
      this._orderDirty = false;
      wx.showToast({ title: '顺序已保存', icon: 'none' });
    }
  },

  restoreAuto() {
    S.resetCategoryOrder();
    this.refresh();
    wx.showToast({ title: '已恢复按最近使用排序', icon: 'none' });
  },

  measureRows() {
    const that = this;
    if (typeof wx === 'undefined' || !wx.createSelectorQuery) return;
    wx.createSelectorQuery().in(that).selectAll('.line-item').boundingClientRect(function (rects) {
      that._listRects = rects || [];
    }).exec();
  },

  onListTouchStart(e) {
    if (!this.data.sortMode) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    const idx = R.hitIndex(this._listRects, t.clientX, t.clientY);
    if (idx < 0 || idx >= this.data.items.length) return;
    this._dragIndex = idx;
    this._dragMoved = false;
    this.setData({ dragIndex: idx });
  },

  onListTouchMove(e) {
    if (!this.data.sortMode || this._dragIndex < 0) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    const items = this.data.items;
    const to = R.hitIndex(this._listRects, t.clientX, t.clientY);
    if (to < 0 || to >= items.length || to === this._dragIndex) return;
    const next = R.moveItem(items, this._dragIndex, to);
    this._dragIndex = to;
    this._dragMoved = true;
    this.setData({ items: next, dragIndex: to });
  },

  onListTouchEnd() {
    if (!this.data.sortMode) return;
    const wasDragging = this._dragIndex >= 0 && this._dragMoved === true;
    this._dragIndex = -1;
    this.setData({ dragIndex: -1 });
    if (!wasDragging) return;
    S.reorderCategories(this.data.items.map(function (c) { return c.id; }));
    this._orderDirty = true;
  },

  openAdd() {
    this.setData({ sheet: true, editing: false, form: { id: '', name: '', icon: '类', type: this.data.type, budget: '0' } });
  },
  openEdit(e) {
    const id = e.currentTarget.dataset.id;
    const c = S.getCategories().find(function (x) { return x.id === id; });
    if (!c) return;
    const cb = S.getBudget(F.thisMonth()).category_budgets || {};
    this.setData({
      sheet: true, editing: true,
      form: {
        id: c.id, name: c.name, icon: c.icon, type: c.type,
        budget: F.money(cb[c.id] || 0).replace(/,/g, ''),
      },
    });
  },
  closeSheet() { this.setData({ sheet: false }); this.refresh(); },
  onName(e) { this.setData({ 'form.name': e.detail.value }); },
  onIcon(e) { this.setData({ 'form.icon': e.detail.value }); },
  onBudget(e) { this.setData({ 'form.budget': e.detail.value }); },
  onType(e) { this.setData({ 'form.type': e.currentTarget.dataset.type }); },

  save() {
    const f = this.data.form;
    const name = (f.name || '').trim();
    if (!name) { wx.showToast({ title: '给分类起个名字', icon: 'none' }); return; }
    const budgetFen = F.yuanToFen(f.budget || '0');
    if (f.type === 'expense' && (budgetFen === null || budgetFen < 0)) {
      wx.showToast({ title: '预算填个非负数字', icon: 'none' }); return;
    }
    const exists = S.getCategories().some(function (c) { return c.name === name && c.id !== f.id && c.type === f.type; });
    if (exists) { wx.showToast({ title: '已经有同名分类了', icon: 'none' }); return; }

    const payload = { name: name, icon: (f.icon || '').trim() || '类', type: f.type };
    const res = f.id ? S.updateCategory(f.id, payload) : S.addCategory(payload);
    if (!res.ok) { wx.showToast({ title: '保存失败', icon: 'none' }); return; }
    const id = res.data.id;
    const month = F.thisMonth();
    const b = S.getBudget(month);
    const cb = Object.assign({}, b.category_budgets || {});
    if (f.type === 'expense' && budgetFen > 0) cb[id] = budgetFen;
    else delete cb[id];
    const bo = S.setBudget(month, b.total_budget, cb);
    if (bo && bo.error) { wx.showToast({ title: bo.message || '分类预算保存失败', icon: 'none' }); return; }

    this.setData({ sheet: false, type: f.type });
    this.refresh();
    wx.showToast({ title: f.id ? '已更新' : '已添加', icon: 'none' });
  },

  remove() {
    const id = this.data.form.id;
    const name = (this.data.form.name || '').trim() || '这个分类';
    const that = this;
    wx.showModal({
      // 1.7：把「归档」说在前面。用户最怕的是删了分类后历史账变成「未分类」，
      // 这里明说历史名字会被冻结保留，删除的只是「以后还能不能选它」。
      title: '归档并删除这个分类？',
      content: '删除后「' + name + '」不再出现在记账选项里，已记的账不会变：'
        + '这些账单会保留当时的分类名「' + name + '」，在明细、统计和 Excel 导出里仍按原分类显示，'
        + '不会被改成「其他」或「未分类」。以后新记账不能再选它。',
      confirmText: '归档并删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        const out = S.removeCategory(id);
        if (!out.ok) { wx.showToast({ title: out.message || '删不了', icon: 'none' }); return; }
        const month = F.thisMonth();
        const b = S.getBudget(month);
        const cb = Object.assign({}, b.category_budgets || {});
        delete cb[id];
        const bo = S.setBudget(month, b.total_budget, cb);
        if (bo && bo.error) { wx.showToast({ title: bo.message || '分类预算清理失败', icon: 'none' }); return; }
        that.setData({ sheet: false });
        that.refresh();
        wx.showToast({ title: '已归档并删除，历史账未变', icon: 'none' });
      },
    });
  },
}));
