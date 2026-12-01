const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const P = require('../../utils/palette');

Page({
  data: {
    title: '明细', rangeLabel: '', accountLabel: '全部账户',
    sum: { incomeText: '0.00', expenseText: '0.00', balanceText: '0.00', count: 0 },
    groups: [],
  },

  onLoad(options) {
    this.opts = Object.assign({}, options);
    wx.setNavigationBarTitle({ title: options.title || '明细' });
    this.refresh();
  },
  onShow() { if (this.opts) this.refresh(); },

  refresh() {
    const o = this.opts || {};
    const cats = S.getCategories(), tags = S.getTags(), accounts = S.getAccounts();
    const toneMap = {};
    P.withTones(cats).forEach(function (c) { toneMap[c.id] = c.tone; });
    const decorated = A.decorate(S.getBills(), cats, tags, accounts);
    const filtered = A.filterBills(decorated, {
      start: o.start, end: o.end, accountId: o.accountId,
      categoryId: o.categoryId, tagIds: o.tagId ? [o.tagId] : [],
    });
    const sum = A.summary(filtered);
    const acc = accounts.find(function (a) { return a.id === o.accountId; });
    this.setData({
      title: o.title || '明细',
      rangeLabel: o.start && o.end ? F.shortLabel(o.start) + ' – ' + F.shortLabel(o.end) : '全部时间',
      accountLabel: acc ? acc.name : '全部账户',
      sum: {
        incomeText: F.money(sum.income), expenseText: F.money(sum.expense),
        balanceText: F.money(sum.balance), count: sum.count,
      },
      groups: A.groupByDay(filtered).map(function (g) {
        return Object.assign({}, g, {
          items: g.items.map(function (b) {
            return Object.assign({}, b, { tone: toneMap[b.category_id] || 1 });
          }),
        });
      }),
    });
  },

  editBill(e) {
    const id = e.currentTarget.dataset.id;
    const bill = S.getBills().find(function (b) { return b.id === id; });
    if (bill && bill.pair_id) {
      wx.showModal({
        title: '这是一笔账户间转账',
        content: '转账由一进一出两条组成，请在「管理 → 账户间转账」里整对管理。',
        showCancel: false, confirmText: '知道了',
      });
      return;
    }
    getApp().globalData.pendingEdit = id;
    wx.switchTab({ url: '/pages/index/index' });
  },
});
