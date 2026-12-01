const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const INS = require('../../utils/insight');
const P = require('../../utils/palette');

Page(KB.withKeyboard({
  data: {
    month: '', monthLabel: '', totalInput: '0', items: [],
    preview: { isSet: false, isOver: false, state: 'ok', pct: 0, width: 0, spentText: '0.00', setText: '0.00' },
    carryOver: false, rolloverHint: '',
  },
  onLoad() { this.setData({ month: F.thisMonth() }); this.refresh(); },
  onShow() { if (this.data.month && !this._dirty) this.refresh(); },

  refresh() {
    const month = this.data.month;
    const b = S.getBudget(month);
    const items = P.withTones(S.getCategories().filter(function (c) { return c.type === 'expense'; })).map(function (c) {
      const fen = (b.category_budgets || {})[c.id] || 0;
      return { id: c.id, name: c.name, icon: c.icon, tone: c.tone, value: fen ? F.money(fen).replace(/,/g, '') : '' };
    });
    const preview = A.budgetProgress(month, S.getBills(), S.getCategories(), b).total;
    const roll = INS.rollover(month, S.getBills(), S.getBudgets());
    const daily = INS.dailyAvailable(month, roll.spent, roll.effective, F.today());
    const mk = month.split('-');
    this.setData({
      monthLabel: mk[0] + '年' + Number(mk[1]) + '月',
      totalInput: b.total_budget ? F.money(b.total_budget).replace(/,/g, '') : '',
      items: items, preview: preview,
      carryOver: !!b.carry_over,
      rolloverHint: roll.enabled
        ? '上月结余 ' + roll.prevLeftoverText + ' 已滚入，本月可用 ' + roll.effectiveText
          + '；剩下 ' + daily.remainingDays + ' 天，日均可用 ' + daily.perDayText + '。' + daily.paceHint
        : '上月结余 ' + roll.prevLeftoverText + ' 未滚入。开启后本月额度 = 本月预算 + 上月未花完的部分（超支不滚负数）。',
    });
    this._dirty = false;
  },

  toggleCarry() { this.setData({ carryOver: !this.data.carryOver }); this._dirty = true; },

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
    const out = S.setBudget(this.data.month, total, map, { carry_over: this.data.carryOver });
    if (out && out.error) { wx.showToast({ title: out.message || '保存失败，请重试', icon: 'none' }); return; }
    this.refresh();
    wx.showToast({ title: '预算已保存', icon: 'none' });
  },
}));
