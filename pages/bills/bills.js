const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const DEMO = require('../../utils/demo');

const OPEN = -176; // rpx：露出两个操作按钮
const QUICK_RANGES = [
  { key: 'week', label: '近 7 天' },
  { key: 'month', label: '本月' },
  { key: 'last30', label: '近 30 天' },
  { key: 'last90', label: '近 90 天' },
  { key: 'year', label: '今年' },
];

Page({
  data: {
    month: '', monthLabel: '', navLabel: '',
    // 时间筛选：按月 / 自定义区间
    mode: 'month', customStart: '', customEnd: '', rangeLabel: '', scopeText: '',
    timeChipLabel: '按月', filterActive: false, timeSheet: false,
    quickRanges: QUICK_RANGES,
    // 标签与收支类型
    tagIds: [], tagOptions: [], tagList: [], tagPanelOpen: false,
    typeFilter: '',
    accountId: '', accountLabel: '全部账户', accounts: [],
    keyword: '', accountSheet: false,
    summary: { incomeText: '0.00', expenseText: '0.00', balanceText: '0.00', count: 0 },
    groups: [], hasAnyBills: false,
  },

  onLoad() {
    const info = wx.getSystemInfoSync();
    this._ratio = 750 / (info.windowWidth || 375);
    this._offsets = {};
    const today = F.today();
    this.setData({
      month: F.thisMonth(),
      customStart: F.formatDate(F.startOfMonth(new Date())),
      customEnd: today,
    });
    this.refresh();
  },
  onShow() { this.refresh(); },

  // 当前生效的时间范围。自定义区间若起止倒置会自动纠正。
  range() {
    const d = this.data;
    if (d.mode === 'month') {
      const start = d.month + '-01';
      const end = F.formatDate(F.endOfMonth(start));
      const mk = start.split('-');
      const label = mk[0] + '年' + Number(mk[1]) + '月';
      return { start: start, end: end, label: label, short: label };
    }
    let start = d.customStart, end = d.customEnd;
    if (start > end) { const t = start; start = end; end = t; }
    return {
      start: start, end: end,
      label: start + ' ~ ' + end,
      short: F.shortLabel(start) + ' – ' + F.shortLabel(end),
    };
  },

  refresh() {
    const d = this.data;
    const r = this.range();
    const cats = S.getCategories(), tags = S.getTags(), accounts = S.getAccounts();
    const allBills = S.getBills();
    const decorated = A.decorate(allBills, cats, tags, accounts);
    // 先按时间 / 账户 / 关键词 / 收支类型过滤，标签面板基于这个集合，方便在各标签间切换。
    const base = A.filterBills(decorated, {
      start: r.start, end: r.end, accountId: d.accountId,
      keyword: d.keyword, type: d.typeFilter,
    });
    const tagList = A.tagBreakdown(base, tags, d.tagIds);
    const filtered = d.tagIds.length
      ? A.filterBills(base, { tagIds: d.tagIds, tagMatch: 'any' })
      : base;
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
    const monthLabel = mk[0] + '年' + Number(mk[1]) + '月';

    const tagOptions = tags.map(function (t) {
      return { id: t.id, name: t.name, selected: d.tagIds.indexOf(t.id) >= 0 };
    });
    const selectedNames = d.tagIds.map(function (id) {
      const t = tags.find(function (x) { return x.id === id; });
      return t ? '#' + t.name : '';
    }).filter(Boolean);
    const typeText = d.typeFilter === 'expense' ? '仅支出' : (d.typeFilter === 'income' ? '仅收入' : '');
    const scopeParts = [r.short];
    if (selectedNames.length) scopeParts.push(selectedNames.join(' '));
    if (typeText) scopeParts.push(typeText);
    if (d.keyword) scopeParts.push('“' + d.keyword + '”');
    const quickRanges = QUICK_RANGES.map(function (q) {
      return Object.assign({}, q, { active: d.mode === 'custom' && d.customStart === quickStart(q.key) && d.customEnd === F.today() });
    });

    this.setData({
      monthLabel: monthLabel,
      navLabel: d.mode === 'custom' ? r.short : monthLabel,
      rangeLabel: r.label,
      scopeText: scopeParts.join(' · '),
      timeChipLabel: d.mode === 'custom' ? '自定义' : '按月',
      filterActive: d.mode === 'custom' || d.tagIds.length > 0 || !!d.typeFilter,
      accountLabel: account ? account.name : '全部账户',
      accounts: balances,
      groups: groups,
      tagList: tagList,
      tagOptions: tagOptions,
      quickRanges: quickRanges,
      hasAnyBills: allBills.length > 0,
      summary: {
        incomeText: F.money(sum.income), expenseText: F.money(sum.expense),
        balanceText: F.money(sum.balance), count: sum.count,
      },
    });
  },

  // ---- 时间筛选 ----
  openTimeSheet() { this.setData({ timeSheet: true, accountSheet: false }); },
  closeTimeSheet() { this.setData({ timeSheet: false }); },
  switchTimeMode(e) {
    this.setData({ mode: e.currentTarget.dataset.mode });
    this._offsets = {};
    this.refresh();
  },
  onMonthChange(e) { this.setData({ month: e.detail.value }); this._offsets = {}; this.refresh(); },
  onStartChange(e) {
    const v = e.detail.value;
    const patch = { customStart: v, mode: 'custom' };
    if (v > this.data.customEnd) patch.customEnd = v;
    this.setData(patch);
    this._offsets = {};
    this.refresh();
  },
  onEndChange(e) {
    const v = e.detail.value;
    const patch = { customEnd: v, mode: 'custom' };
    if (v < this.data.customStart) patch.customStart = v;
    this.setData(patch);
    this._offsets = {};
    this.refresh();
  },
  applyQuickRange(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ mode: 'custom', customStart: quickStart(key), customEnd: F.today() });
    this._offsets = {};
    this.refresh();
  },
  prevMonth() {
    if (this.data.mode === 'custom') { wx.showToast({ title: '自定义区间请直接选日期', icon: 'none' }); return; }
    this.setData({ month: F.monthKey(F.addMonths(this.data.month + '-01', -1)) });
    this._offsets = {};
    this.refresh();
  },
  nextMonth() {
    if (this.data.mode === 'custom') { wx.showToast({ title: '自定义区间请直接选日期', icon: 'none' }); return; }
    this.setData({ month: F.monthKey(F.addMonths(this.data.month + '-01', 1)) });
    this._offsets = {};
    this.refresh();
  },

  // ---- 标签 / 收支类型筛选 ----
  toggleTagFilter(e) {
    const id = e.currentTarget.dataset.id;
    const ids = this.data.tagIds.slice();
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1); else ids.push(id);
    this.setData({ tagIds: ids });
    this._offsets = {};
    this.refresh();
  },
  clearTags() { this.setData({ tagIds: [] }); this._offsets = {}; this.refresh(); },
  switchTypeFilter(e) {
    this.setData({ typeFilter: e.currentTarget.dataset.type || '' });
    this._offsets = {};
    this.refresh();
  },
  toggleTagPanel() { this.setData({ tagPanelOpen: !this.data.tagPanelOpen }); },

  onKeyword(e) { this.setData({ keyword: e.detail.value }); this.refresh(); },
  clearKeyword() { this.setData({ keyword: '' }); this.refresh(); },
  clearFilters() {
    this.setData({
      keyword: '', accountId: '', month: F.thisMonth(), mode: 'month',
      customStart: F.formatDate(F.startOfMonth(new Date())), customEnd: F.today(),
      tagIds: [], typeFilter: '', timeSheet: false, accountSheet: false,
    });
    this._offsets = {};
    this.refresh();
  },

  openAccountSheet() { this.setData({ accountSheet: true, timeSheet: false }); },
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
    this.setData({ month: F.thisMonth(), mode: 'month', keyword: '', accountId: '', tagIds: [], typeFilter: '' });
    this.refresh();
    wx.showToast({ title: '示例账本已载入', icon: 'none' });
  },
  goRecord() { wx.switchTab({ url: '/pages/index/index' }); },
});

function quickStart(key) {
  const today = F.today();
  if (key === 'week') return F.formatDate(F.addDays(new Date(), -6));
  if (key === 'month') return F.formatDate(F.startOfMonth(new Date()));
  if (key === 'last30') return F.formatDate(F.addDays(new Date(), -29));
  if (key === 'last90') return F.formatDate(F.addDays(new Date(), -89));
  return today.slice(0, 4) + '-01-01';
}
