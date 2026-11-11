const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const DEMO = require('../../utils/demo');

// 同一色系的深浅，不引入第二套强调色
const COLORS = ['#0B4F31', '#146B43', '#1F8A57', '#35A66E', '#5CC48D', '#8BE0B0', '#A1FFCB', '#BDCFC3', '#9BA19C', '#C9CEC9'];

Page({
  data: {
    mode: 'month', anchor: '', customStart: '', customEnd: '',
    rangeLabel: '', accountId: '', accountLabel: '全部账户', accounts: [], accountSheet: false,
    sum: { incomeText: '0.00', expenseText: '0.00', balanceText: '0.00', count: 0 },
    budget: { month: '', total: { isSet: false }, items: [] },
    catList: [], donutFailed: false,
    trendType: 'expense', trend: [], trendTip: '点柱子看当天金额', trendMaxText: '0.00',
    tagList: [], accountList: [], hasAnyBills: false,
  },

  onLoad() {
    const info = wx.getSystemInfoSync();
    this._dpr = info.pixelRatio || 2;
    this.setData({
      anchor: F.today(),
      customStart: F.formatDate(F.startOfMonth(new Date())),
      customEnd: F.today(),
    });
    this.refresh();
  },
  onShow() { if (this.data.anchor) this.refresh(); },

  range() {
    const d = this.data;
    if (d.mode === 'week') {
      const s = F.startOfWeek(d.anchor);
      const start = F.formatDate(s), end = F.formatDate(F.addDays(s, 6));
      return { start: start, end: end, label: F.shortLabel(start) + ' – ' + F.shortLabel(end) };
    }
    if (d.mode === 'month') {
      const s = F.startOfMonth(d.anchor);
      const start = F.formatDate(s), end = F.formatDate(F.endOfMonth(s));
      const mk = start.split('-');
      return { start: start, end: end, label: mk[0] + '年' + Number(mk[1]) + '月' };
    }
    let start = d.customStart, end = d.customEnd;
    if (start > end) { const t = start; start = end; end = t; }
    return { start: start, end: end, label: start + ' ~ ' + end };
  },

  refresh() {
    const d = this.data;
    const r = this.range();
    const cats = S.getCategories(), tags = S.getTags(), accounts = S.getAccounts();
    const allBills = S.getBills();
    const decorated = A.decorate(allBills, cats, tags, accounts);
    const filtered = A.filterBills(decorated, { start: r.start, end: r.end, accountId: d.accountId });
    const sum = A.summary(filtered);

    const catList = A.byCategory(filtered, cats, 'expense').map(function (c, i) {
      return Object.assign({}, c, { color: COLORS[i % COLORS.length], pct: Number(c.ratio.toFixed(2)) });
    });
    // 两套标签混在一张云图里，同名标签用小标记区分归属
    const tagList = A.byTag(filtered, tags).slice(0, 16).map(function (t) {
      return Object.assign({}, t, { scopeMark: S.tagType(t) === 'income' ? '收' : '支' });
    });
    let maxAccExpense = 0;
    const accountList = A.byAccount(filtered, accounts).map(function (a) {
      maxAccExpense = Math.max(maxAccExpense, a.expense);
      return a;
    }).map(function (a) {
      return Object.assign({}, a, { width: F.percent(a.expense, maxAccExpense) });
    });

    let dates = F.dateRange(r.start, r.end);
    if (dates.length > 62) dates = dates.slice(-62);
    const labelEvery = dates.length <= 10 ? 1 : Math.ceil(dates.length / 7);
    let trendMax = 0;
    const trend = A.dailySeries(filtered, dates, d.trendType).map(function (t, i) {
      trendMax = Math.max(trendMax, t.amount);
      return Object.assign({}, t, {
        showLabel: i % labelEvery === 0 || i === dates.length - 1,
        tip: t.label + '　' + (d.trendType === 'income' ? '收入' : '支出') + ' ¥' + t.amountText,
      });
    });

    const month = F.monthKey(r.start);
    const budget = A.budgetProgress(month, allBills, cats, S.getBudget(month));
    const mk = month.split('-');
    budget.month = mk[0] + '年' + Number(mk[1]) + '月';

    const balances = A.accountBalances(accounts, allBills);
    const account = balances.find(function (a) { return a.id === d.accountId; });

    this.setData({
      rangeLabel: r.label,
      accountLabel: account ? account.name : '全部账户',
      accounts: balances,
      hasAnyBills: allBills.length > 0,
      sum: {
        incomeText: F.money(sum.income), expenseText: F.money(sum.expense),
        balanceText: F.money(sum.balance), count: sum.count,
      },
      budget: budget,
      catList: catList,
      tagList: tagList,
      accountList: accountList,
      trend: trend,
      trendMaxText: F.money(trendMax),
    });
    if (sum.count > 0) {
      const that = this;
      setTimeout(function () { that.drawDonut(); }, 80);
    }
  },

  drawDonut() {
    const list = this.data.catList;
    if (!list.length) { this.setData({ donutFailed: true }); return; }
    const that = this;
    wx.createSelectorQuery().in(this).select('#donut').fields({ node: true, size: true }).exec(function (res) {
      if (!res || !res[0] || !res[0].node) { that.setData({ donutFailed: true }); return; }
      try {
        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        const dpr = that._dpr || 2;
        canvas.width = res[0].width * dpr;
        canvas.height = res[0].height * dpr;
        ctx.scale(dpr, dpr);
        const w = res[0].width, h = res[0].height;
        const cx = w / 2, cy = h / 2;
        const lw = 24;
        const radius = Math.min(w, h) / 2 - lw / 2 - 2;
        ctx.lineWidth = lw;
        ctx.lineCap = 'butt';
        ctx.strokeStyle = '#EAECE8';
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();
        let total = 0;
        list.forEach(function (c) { total += c.amount; });
        let start = -Math.PI / 2;
        list.forEach(function (c) {
          const sweep = total ? (c.amount / total) * Math.PI * 2 : 0;
          if (sweep > 0.02) {
            ctx.strokeStyle = c.color;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, start + 0.012, start + sweep - 0.012);
            ctx.stroke();
          }
          start += sweep;
        });
        that.setData({ donutFailed: false });
      } catch (e) {
        that.setData({ donutFailed: true });
      }
    });
  },

  switchMode(e) { this.setData({ mode: e.currentTarget.dataset.mode }); this.refresh(); },
  prevRange() {
    if (this.data.mode === 'custom') { wx.showToast({ title: '自定义区间请直接选日期', icon: 'none' }); return; }
    const delta = this.data.mode === 'week' ? -7 : 0;
    const next = delta ? F.formatDate(F.addDays(this.data.anchor, delta)) : F.formatDate(F.addMonths(this.data.anchor, -1));
    this.setData({ anchor: next }); this.refresh();
  },
  nextRange() {
    if (this.data.mode === 'custom') { wx.showToast({ title: '自定义区间请直接选日期', icon: 'none' }); return; }
    const delta = this.data.mode === 'week' ? 7 : 0;
    const next = delta ? F.formatDate(F.addDays(this.data.anchor, delta)) : F.formatDate(F.addMonths(this.data.anchor, 1));
    this.setData({ anchor: next }); this.refresh();
  },
  onStartChange(e) { this.setData({ customStart: e.detail.value }); this.refresh(); },
  onEndChange(e) { this.setData({ customEnd: e.detail.value }); this.refresh(); },
  switchTrend(e) { this.setData({ trendType: e.currentTarget.dataset.type, trendTip: '点柱子看当天金额' }); this.refresh(); },
  onTrendTap(e) { this.setData({ trendTip: e.currentTarget.dataset.text }); },

  openAccountSheet() { this.setData({ accountSheet: !this.data.accountSheet }); },
  chooseAccountFilter(e) { this.setData({ accountId: e.currentTarget.dataset.id, accountSheet: false }); this.refresh(); },

  ledgerUrl(extra) {
    const r = this.range();
    const params = Object.assign({ start: r.start, end: r.end, accountId: this.data.accountId }, extra || {});
    const q = Object.keys(params).filter(function (k) { return params[k] !== '' && params[k] !== undefined && params[k] !== null; })
      .map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    return '/pages/ledger/ledger?' + q;
  },
  goCategory(e) {
    const id = e.currentTarget.dataset.id;
    const c = S.getCategories().find(function (x) { return x.id === id; });
    wx.navigateTo({ url: this.ledgerUrl({ categoryId: id, title: '分类 · ' + (c ? c.name : '') }) });
  },
  goTag(e) {
    const id = e.currentTarget.dataset.id;
    const t = S.getTags().find(function (x) { return x.id === id; });
    wx.navigateTo({ url: this.ledgerUrl({ tagId: id, title: '标签 · #' + (t ? t.name : '') }) });
  },
  goAccount(e) {
    const id = e.currentTarget.dataset.id;
    const a = S.getAccounts().find(function (x) { return x.id === id; });
    wx.navigateTo({ url: this.ledgerUrl({ accountId: id, title: '账户 · ' + (a ? a.name : '') }) });
  },
  goBudget() { wx.navigateTo({ url: '/pages/budget/budget' }); },
  goRecord() { wx.switchTab({ url: '/pages/index/index' }); },
  loadDemo() {
    S.applySeed(DEMO.buildDemo());
    this.setData({ anchor: F.today(), accountId: '' });
    this.refresh();
    wx.showToast({ title: '示例账本已载入', icon: 'none' });
  },
});
