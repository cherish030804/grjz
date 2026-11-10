const F = require('../../utils/format');
const S = require('../../utils/store');

Page({
  data: {
    type: 'expense', items: [], sheet: false, editing: false,
    form: { id: '', name: '', icon: '', type: 'expense', budget: '0' },
  },
  onLoad() { this.refresh(); },
  onShow() { if (!this.data.sheet) this.refresh(); },

  refresh() {
    const month = F.thisMonth();
    const cb = S.getBudget(month).category_budgets || {};
    const bills = S.getBills();
    const lastUsed = {};
    bills.forEach(function (b) {
      const t = b.time || '';
      if (!lastUsed[b.category_id] || t > lastUsed[b.category_id]) lastUsed[b.category_id] = t;
    });
    const items = S.getCategories().filter((c) => c.type === this.data.type).sort(function (a, b) {
      const diff = (lastUsed[b.id] || '').localeCompare(lastUsed[a.id] || '');
      return diff || (a.sort || 0) - (b.sort || 0);
    }).map(function (c) {
      const set = cb[c.id] || 0;
      let count = 0;
      bills.forEach(function (b) { if (b.category_id === c.id) count += 1; });
      return {
        id: c.id, name: c.name, icon: c.icon, is_default: c.is_default,
        subText: (set ? '预算 ' + F.money(set) + ' / 月 · ' : '未设预算 · ') + count + ' 笔账单',
      };
    });
    this.setData({ items: items });
  },

  switchType(e) { this.setData({ type: e.currentTarget.dataset.type }); this.refresh(); },
  openAdd() {
    this.setData({ sheet: true, editing: false, form: { id: '', name: '', icon: '📦', type: this.data.type, budget: '0' } });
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

    const payload = { name: name, icon: (f.icon || '').trim() || '📦', type: f.type };
    const res = f.id ? S.updateCategory(f.id, payload) : S.addCategory(payload);
    if (!res.ok) { wx.showToast({ title: '保存失败', icon: 'none' }); return; }
    const id = res.data.id;
    const month = F.thisMonth();
    const b = S.getBudget(month);
    const cb = Object.assign({}, b.category_budgets || {});
    if (f.type === 'expense' && budgetFen > 0) cb[id] = budgetFen;
    else delete cb[id];
    S.setBudget(month, b.total_budget, cb);

    this.setData({ sheet: false, type: f.type });
    this.refresh();
    wx.showToast({ title: f.id ? '已更新' : '已添加', icon: 'none' });
  },

  remove() {
    const id = this.data.form.id;
    const that = this;
    wx.showModal({
      title: '删除这个分类？', content: '有账单的分类不能删除。', confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        const out = S.removeCategory(id);
        if (!out.ok) { wx.showToast({ title: out.message || '删不了', icon: 'none' }); return; }
        const month = F.thisMonth();
        const b = S.getBudget(month);
        const cb = Object.assign({}, b.category_budgets || {});
        delete cb[id];
        S.setBudget(month, b.total_budget, cb);
        that.setData({ sheet: false });
        that.refresh();
        wx.showToast({ title: '已删除', icon: 'none' });
      },
    });
  },
});
