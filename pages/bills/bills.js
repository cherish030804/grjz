const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const DEMO = require('../../utils/demo');

const OPEN = -176; // rpx：露出两个操作按钮

Page({
  data: {
    month: '', monthLabel: '',
    accountId: '', accountLabel: '全部账户', accounts: [],
    keyword: '', accountSheet: false,
    summary: { incomeText: '0.00', expenseText: '0.00', balanceText: '0.00', count: 0 },
    groups: [], hasAnyBills: false,
  },

  onLoad() {
    const info = wx.getSystemInfoSync();
    this._ratio = 750 / (info.windowWidth || 375);
    this._offsets = {};
    this.setData({ month: F.thisMonth() });
    this.refresh();
  },
  onShow() { this.refresh(); },

  refresh() {
    const d = this.data;
    const start = d.month + '-01';
    const end = F.formatDate(F.endOfMonth(d.month + '-01'));
    const cats = S.getCategories(), tags = S.getTags(), accounts = S.getAccounts();
    const allBills = S.getBills();
    const decorated = A.decorate(allBills, cats, tags, accounts);
    const filtered = A.filterBills(decorated, {
      start: start, end: end, accountId: d.accountId, keyword: d.keyword,
    });
    const sum = A.summary(filtered);
    const offsets = this._offsets || {};
    const groups = A.groupByDay(filtered).map(function (g) {
      return Object.assign({}, g, {
        items: g.items.map(function (b) { return Object.assign({}, b, { offset: offsets[b.id] || 0 }); }),
      });
    });
    const balances = A.accountBalances(accounts, allBills);
    const account = balances.find(function (a) { return a.id === d.accountId; });
    const mk = d.month.split('-');

    this.setData({
      monthLabel: mk[0] + '年' + Number(mk[1]) + '月',
      accountLabel: account ? account.name : '全部账户',
      accounts: balances,
      groups: groups,
      hasAnyBills: allBills.length > 0,
      summary: {
        incomeText: F.money(sum.income), expenseText: F.money(sum.expense),
        balanceText: F.money(sum.balance), count: sum.count,
      },
    });
  },

  prevMonth() { this.setData({ month: F.monthKey(F.addMonths(this.data.month + '-01', -1)) }); this._offsets = {}; this.refresh(); },
  nextMonth() { this.setData({ month: F.monthKey(F.addMonths(this.data.month + '-01', 1)) }); this._offsets = {}; this.refresh(); },
  onMonthChange(e) { this.setData({ month: e.detail.value }); this._offsets = {}; this.refresh(); },
  onKeyword(e) { this.setData({ keyword: e.detail.value }); this.refresh(); },
  clearKeyword() { this.setData({ keyword: '' }); this.refresh(); },
  clearFilters() { this.setData({ keyword: '', accountId: '', month: F.thisMonth() }); this._offsets = {}; this.refresh(); },

  openAccountSheet() { this.setData({ accountSheet: true }); },
  closeAccountSheet() { this.setData({ accountSheet: false }); },
  chooseAccountFilter(e) {
    this.setData({ accountId: e.currentTarget.dataset.id, accountSheet: false });
    this._offsets = {};
    this.refresh();
  },

  // 左滑露出操作
  onTouchStart(e) {
    this._sx = e.touches[0].clientX;
    this._sy = e.touches[0].clientY;
    this._startOffset = Number(e.currentTarget.dataset.offset) || 0;
    this._moved = false;
    this._gi = e.currentTarget.dataset.gi;
    this._bi = e.currentTarget.dataset.bi;
    this._id = e.currentTarget.dataset.id;
  },
  onTouchMove(e) {
    const dx = e.touches[0].clientX - this._sx;
    const dy = e.touches[0].clientY - this._sy;
    if (!this._moved && Math.abs(dx) < 6) return;
    if (Math.abs(dy) > Math.abs(dx) * 1.2) return;
    this._moved = true;
    const off = F.clamp(this._startOffset + dx * this._ratio, OPEN, 0);
    const key = 'groups[' + this._gi + '].items[' + this._bi + '].offset';
    const patch = {}; patch[key] = off;
    this.setData(patch);
    this._offsets[this._id] = off;
  },
  onTouchEnd() {
    if (!this._moved) return;
    const off = this._offsets[this._id] || 0;
    const final = off < OPEN / 2 ? OPEN : 0;
    this.setOffset(this._id, final);
  },
  onBillTap(e) {
    if (this._moved) { this._moved = false; return; }
    const id = e.currentTarget.dataset.id;
    this.setOffset(id, (this._offsets[id] || 0) === OPEN ? 0 : OPEN);
  },
  setOffset(id, off) {
    const offsets = Object.assign({}, this._offsets);
    Object.keys(offsets).forEach(function (k) { if (k !== id) offsets[k] = 0; });
    offsets[id] = off;
    this._offsets = offsets;
    this.refresh();
  },

  editBill(e) {
    const id = e.currentTarget.dataset.id;
    getApp().globalData.pendingEdit = id;
    wx.switchTab({ url: '/pages/index/index' });
  },
  deleteBill(e) {
    const id = e.currentTarget.dataset.id;
    const that = this;
    wx.showModal({
      title: '删掉这一笔？', content: '删除后不能恢复。', confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        S.removeBill(id);
        delete that._offsets[id];
        that.refresh();
        wx.showToast({ title: '已删除', icon: 'none' });
      },
    });
  },

  loadDemo() {
    S.applySeed(DEMO.buildDemo());
    this._offsets = {};
    this.setData({ month: F.thisMonth(), keyword: '', accountId: '' });
    this.refresh();
    wx.showToast({ title: '示例账本已载入', icon: 'none' });
  },
  goRecord() { wx.switchTab({ url: '/pages/index/index' }); },
});
