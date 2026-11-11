const KB = require('../../utils/keyboard');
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

Page(KB.withKeyboard({
  data: {
    month: '', monthLabel: '', navLabel: '',
    // 时间：按月（默认本月） / 自定义区间
    mode: 'month', customStart: '', customEnd: '', rangeLabel: '', scopeText: '',
    quickRanges: QUICK_RANGES,
    // 统一筛选弹层
    filterSheet: false, activeCount: 0, activeSummary: '',
    // 条件：账户 / 分类 / 标签 / 收支类型 / 备注，留空即不限
    accountId: '', accountLabel: '全部账户', accounts: [],
    categoryIds: [], categoryOptions: [],
    tagIds: [], tagOptions: [], tagList: [], tagPanelOpen: false, tagScopeText: '',
    typeFilter: '', noteKeyword: '',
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
    // 标签选项与记账页一致：最近用过的排前面
    const cats = S.getCategories(), tags = S.getTagsOrdered(), accounts = S.getAccounts();
    const allBills = S.getBills();
    const decorated = A.decorate(allBills, cats, tags, accounts);
    // base = 除「标签」以外的全部筛选结果。标签收支面板基于它统计，
    // 这样改时间/账户/分类/备注/类型时面板会跟着变，又能继续在各标签间点选切换。
    const base = A.filterBills(decorated, {
      start: r.start, end: r.end, accountId: d.accountId,
      categoryIds: d.categoryIds, noteKeyword: d.noteKeyword, type: d.typeFilter,
    });
    // 两套标签可能在统计里同名，给每行补一个「支 / 收」标记
    const tagList = A.tagBreakdown(base, tags, d.tagIds).map(function (t) {
      const own = tags.find(function (x) { return x.id === t.id; });
      return Object.assign({}, t, {
        scopeMark: own ? (S.tagType(own) === 'income' ? '收' : '支') : '?',
      });
    });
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

    const categoryOptions = cats.map(function (c) {
      return { id: c.id, name: c.name, selected: d.categoryIds.indexOf(c.id) >= 0 };
    });
    // 选定「仅支出 / 仅收入」时，标签候选也只给对应的一套；
    // 「全部」时两套并列，仍按最近使用顺序排。
    const scopedTags = d.typeFilter
      ? tags.filter(function (t) { return S.tagType(t) === d.typeFilter; })
      : tags;
    const tagOptions = scopedTags.map(function (t) {
      return {
        id: t.id, name: t.name, selected: d.tagIds.indexOf(t.id) >= 0,
        // 「全部」时两套并列，同名标签靠这个小标记区分
        showScope: !d.typeFilter,
        scopeMark: S.tagType(t) === 'income' ? '收' : '支',
      };
    });
    const namesOf = function (ids, list) {
      return ids.map(function (id) {
        const x = list.find(function (v) { return v.id === id; });
        return x ? x.name : '';
      }).filter(Boolean);
    };
    const catNames = namesOf(d.categoryIds, cats);
    const tagNames = namesOf(d.tagIds, tags).map(function (n) { return '#' + n; });
    const typeText = d.typeFilter === 'expense' ? '仅支出' : (d.typeFilter === 'income' ? '仅收入' : '');

    const extras = [];
    if (d.mode === 'custom') extras.push('自定义 ' + r.short);
    if (account) extras.push(account.name);
    if (catNames.length) extras.push(catNames.length > 2 ? catNames.slice(0, 2).join('/') + ' 等' + catNames.length + '类' : catNames.join('/'));
    if (tagNames.length) extras.push(tagNames.length > 2 ? tagNames.slice(0, 2).join(' ') + ' 等' + tagNames.length + '个' : tagNames.join(' '));
    if (typeText) extras.push(typeText);
    if (d.noteKeyword) extras.push('备注“' + d.noteKeyword + '”');
    const activeCount = (d.mode === 'custom' ? 1 : 0) + (account ? 1 : 0)
      + (d.categoryIds.length ? 1 : 0) + (d.tagIds.length ? 1 : 0)
      + (d.typeFilter ? 1 : 0) + (d.noteKeyword ? 1 : 0);

    const quickRanges = QUICK_RANGES.map(function (q) {
      return Object.assign({}, q, { active: d.mode === 'custom' && d.customStart === quickStart(q.key) && d.customEnd === F.today() });
    });

    this.setData({
      monthLabel: monthLabel,
      navLabel: d.mode === 'custom' ? r.short : monthLabel,
      rangeLabel: r.label,
      scopeText: r.short,
      activeSummary: extras.join(' · '),
      activeCount: activeCount,
      accountLabel: account ? account.name : '全部账户',
      accounts: balances,
      groups: groups,
      tagList: tagList,
      tagOptions: tagOptions,
      tagScopeText: d.typeFilter === 'income' ? '仅显示收入标签'
        : (d.typeFilter === 'expense' ? '仅显示支出标签' : '支出与收入两套标签'),
      categoryOptions: categoryOptions,
      quickRanges: quickRanges,
      hasAnyBills: allBills.length > 0,
      summary: {
        incomeText: F.money(sum.income), expenseText: F.money(sum.expense),
        balanceText: F.money(sum.balance), count: sum.count,
      },
    });
  },

  // ---- 统一筛选弹层 ----
  openFilterSheet() { this.setData({ filterSheet: true }); },
  closeFilterSheet() { this.setData({ filterSheet: false }); },
  // 兼容旧入口名（顶部/测试脚本里可能出现的调用）
  openTimeSheet() { this.openFilterSheet(); },
  closeTimeSheet() { this.closeFilterSheet(); },
  openAccountSheet() { this.openFilterSheet(); },
  closeAccountSheet() { this.closeFilterSheet(); },

  // ---- 时间 ----
  switchTimeMode(e) {
    this.setData({ mode: e.currentTarget.dataset.mode });
    this._offsets = {};
    this.refresh();
  },
  onMonthChange(e) { this.setData({ month: e.detail.value, mode: 'month' }); this._offsets = {}; this.refresh(); },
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
  applyMonthQuick(e) {
    const key = e.currentTarget.dataset.key;
    const month = key === 'last'
      ? F.monthKey(F.addMonths(F.thisMonth() + '-01', -1))
      : F.thisMonth();
    this.setData({ mode: 'month', month: month });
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

  // ---- 账户来源（单选） ----
  chooseAccountFilter(e) {
    this.setData({ accountId: e.currentTarget.dataset.id || '' });
    this._offsets = {};
    this.refresh();
  },

  // ---- 分类 / 标签 / 收支类型 ----
  toggleCategoryFilter(e) {
    const id = e.currentTarget.dataset.id;
    const ids = this.data.categoryIds.slice();
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1); else ids.push(id);
    this.setData({ categoryIds: ids });
    this._offsets = {};
    this.refresh();
  },
  clearCategories() { this.setData({ categoryIds: [] }); this._offsets = {}; this.refresh(); },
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
    const next = e.currentTarget.dataset.type || '';
    const patch = { typeFilter: next };
    // 换成另一套标签时，把不属于这套的已选标签清掉，避免出现看不见的筛选条件
    if (next) {
      const owned = S.getTags(next).map(function (t) { return t.id; });
      patch.tagIds = this.data.tagIds.filter(function (id) { return owned.indexOf(id) >= 0; });
    }
    this.setData(patch);
    this._offsets = {};
    this.refresh();
  },
  toggleTagPanel() { this.setData({ tagPanelOpen: !this.data.tagPanelOpen }); },

  // ---- 备注关键词 ----
  onNoteKeyword(e) { this.setData({ noteKeyword: e.detail.value }); this.refresh(); },
  clearNoteKeyword() { this.setData({ noteKeyword: '' }); this.refresh(); },
  onKeyword(e) { this.onNoteKeyword(e); },
  clearKeyword() { this.clearNoteKeyword(); },

  // 重置：回到默认本月，并清空全部条件
  clearFilters() {
    this.setData({
      noteKeyword: '', accountId: '', month: F.thisMonth(), mode: 'month',
      customStart: F.formatDate(F.startOfMonth(new Date())), customEnd: F.today(),
      categoryIds: [], tagIds: [], typeFilter: '', filterSheet: false,
    });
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
    this.setData({
      month: F.thisMonth(), mode: 'month', noteKeyword: '', accountId: '',
      categoryIds: [], tagIds: [], typeFilter: '',
    });
    this.refresh();
    wx.showToast({ title: '示例账本已载入', icon: 'none' });
  },
  goRecord() { wx.switchTab({ url: '/pages/index/index' }); },
}));

function quickStart(key) {
  const today = F.today();
  if (key === 'week') return F.formatDate(F.addDays(new Date(), -6));
  if (key === 'month') return F.formatDate(F.startOfMonth(new Date()));
  if (key === 'last30') return F.formatDate(F.addDays(new Date(), -29));
  if (key === 'last90') return F.formatDate(F.addDays(new Date(), -89));
  return today.slice(0, 4) + '-01-01';
}
