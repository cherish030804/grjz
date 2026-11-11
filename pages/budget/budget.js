const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');

Page(KB.withKeyboard({
  data: {
    month: '', monthLabel: '', totalInput: '0', items: [],
    preview: { isSet: false, isOver: false, state: 'ok', pct: 0, width: 0, spentText: '0.00', setText: '0.00' },
  },
  onLoad() { this.setData({ month: F.thisMonth() }); this.refresh(); },
  onShow() { if (this.data.month && !this._dirty) this.refresh(); },

  refresh() {
    const month = this.data.month;
    const b = S.getBudget(month);
    const items = S.getCategories().filter(function (c) { return c.type === 'expense'; }).map(function (c) {
      const fen = (b.category_budgets || {})[c.id] || 0;
      return { id: c.id, name: c.name, icon: c.icon, value: fen ? F.money(fen).replace(/,/g, '') : '' };
    });
    const preview = A.budgetProgress(month, S.getBills(), S.getCategories(), b).total;
    const mk = month.split('-');
    this.setData({
      monthLabel: mk[0] + '年' + Number(mk[1]) + '月',
      totalInput: b.total_budget ? F.money(b.total_budget).replace(/,/g, '') : '',
      items: items, preview: preview,
    });
    this._dirty = false;
  },

  onMonth(e) { this.setData({ month: e.detail.value }); this.refresh(); },
  onTotal(e) { this.setData({ totalInput: e.detail.value }); this._dirty = true; },
  onItem(e) {
    const i = Number(e.currentTarget.dataset.index);
    const key = 'items[' + i + '].value';
    const patch = {}; patch[key] = e.detail.value;
    this.setData(patch);
    this._dirty = true;
  },

  save() {
    const total = F.yuanToFen(this.data.totalInput || '0');
    if (total === null || total < 0) { wx.showToast({ title: '总预算填个非负数字', icon: 'none' }); return; }
    const map = {};
    for (let i = 0; i < this.data.items.length; i++) {
      const item = this.data.items[i];
      const fen = F.yuanToFen(item.value || '0');
      if (fen === null || fen < 0) { wx.showToast({ title: item.name + ' 的预算不对', icon: 'none' }); return; }
      if (fen > 0) map[item.id] = fen;
    }
    S.setBudget(this.data.month, total, map);
    this.refresh();
    wx.showToast({ title: '预算已保存', icon: 'none' });
  },
}));
