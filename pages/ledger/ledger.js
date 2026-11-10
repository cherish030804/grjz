const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');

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
      groups: A.groupByDay(filtered),
    });
  },

  editBill(e) {
    getApp().globalData.pendingEdit = e.currentTarget.dataset.id;
    wx.switchTab({ url: '/pages/index/index' });
  },
});
