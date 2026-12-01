const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const DEMO = require('../../utils/demo');
const INS = require('../../utils/insight');
const T = require('../../utils/transfer');
const M = require('../../utils/app-modes');
const P = require('../../utils/palette');
const toneFor = P.toneFor;
const colorOfTone = P.colorOfTone;
// 分类 / 标签都分「支出 / 收入」两套，归属判定与账单页、导出面板共用 store.scopeOf。
const SCOPES = ['expense', 'income'];
const scopeOf = S.scopeOf;
const scopeLabel = function (scope) { return scope === 'income' ? '收入' : '支出'; };

Page({
  data: {
    mode: 'month', anchor: '', customStart: '', customEnd: '',
    rangeLabel: '', accountId: '', accountLabel: '全部账户', accounts: [], accountSheet: false,
    sum: { incomeText: '0.00', expenseText: '0.00', balanceText: '0.00', count: 0 },
    budget: { month: '', total: { isSet: false }, items: [] },
    catList: [], incomeCatList: [], donutFailed: false,
    trendType: 'expense', trend: [], trendTip: '点柱子看当天金额', trendMaxText: '0.00',
    // 标签榜按支出 / 收入两套分区；tagList 只是两组的扁平视图，供计数与回归用例使用
    tagGroups: [], tagList: [], tagTotal: 0, accountList: [], hasAnyBills: false,
    insight: {}, heatCells: [], heatMaxText: '0.00', heatMonth: '',
    weekNames: ['日', '一', '二', '三', '四', '五', '六'],
    flowIncome: [], flowExpense: [], flowTotalIncome: '0.00', flowTotalExpense: '0.00', flowBalance: '0.00',
    transferCount: 0,
  },

  onLoad() {
    if (M.leaveForWorklog('/pages/stats/stats', this)) return;
    // 精简预览容器可能没有这个同步 API；取不到就退回默认像素比，不能让整页白屏。
    let info = null;
    try { info = typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null; } catch (e) {}
    this._dpr = (info && info.pixelRatio) || 2;
    this.setData({
      anchor: F.today(),
      customStart: F.formatDate(F.startOfMonth(new Date())),
      customEnd: F.today(),
    });
    this.refresh();
  },
  onShow() {
    // 工量本用户在原生 tabBar 上误触「统计」时回到工量本的「统计」，不接管本页。
    if (M.leaveForWorklog('/pages/stats/stats', this)) return;
    if (this.data.anchor) this.refresh();
  },

  // 切换账号后账户筛选可能指向旧账本 id，回到「全部账户」再重算。
  onAccountSwitch() {
    this.setData({
      mode: 'month', anchor: F.today(),
      customStart: F.formatDate(F.startOfMonth(new Date())),
      customEnd: F.today(),
      accountId: '', accountLabel: '全部账户', accountSheet: false,
      donutFailed: false, trendType: 'expense', trendTip: '点柱子看当天金额',
    });
    this.refresh();
  },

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

    const catTones = {};
    const catList = A.byCategory(filtered, cats, 'expense').map(function (c) {
      const tone = toneFor(c.id, catTones);
      return Object.assign({}, c, { color: colorOfTone(tone), tone: tone, pct: Number(c.ratio.toFixed(2)) });
    });
    // 分类也是两套口径：支出走环形图，收入单独成榜，不混进同一张占比里。
    const incomeCats = A.byCategory(filtered, cats, 'income');
    const maxIncomeCat = incomeCats.reduce(function (m, c) { return Math.max(m, c.amount); }, 0);
    const incomeCatList = incomeCats.map(function (c) {
      return Object.assign({}, c, { width: F.percent(c.amount, maxIncomeCat) });
    });
    // 标签榜按支出 / 收入分区，不再把同名跨套标签混排、靠「支 / 收」小标记区分。
    const tagList = A.byTag(filtered, tags).map(function (t) {
      const own = tags.find(function (x) { return x.id === t.id; });
      return Object.assign({}, t, { scope: own ? scopeOf(own) : 'expense' });
    });
    const tagGroups = SCOPES.map(function (scope) {
      const items = tagList.filter(function (t) { return t.scope === scope; }).slice(0, 12);
      return {
        key: scope,
        label: scopeLabel(scope) + '标签',
        count: items.length,
        countText: items.length ? items.length + ' 个 · 按使用次数' : '这些账单里没有这一套标签',
        items: items,
      };
    });
    let maxAccExpense = 0;
    const accountTones = {};
    const accountList = A.byAccount(filtered, accounts).map(function (a) {
      maxAccExpense = Math.max(maxAccExpense, a.expense);
      return a;
    }).map(function (a) {
      return Object.assign({}, a, {
        tone: toneFor(a.id, accountTones),
        width: F.percent(a.expense, maxAccExpense),
      });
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
    const budgetTones = {};
    budget.items = budget.items.map(function (item) {
      return Object.assign({}, item, { tone: toneFor(item.id, budgetTones) });
    });
    const mk = month.split('-');
    budget.month = mk[0] + '年' + Number(mk[1]) + '月';

    const balances = A.accountBalances(accounts, allBills);
    const account = balances.find(function (a) { return a.id === d.accountId; });

    // 1.4：预算滚存 / 日均可用 / 环比 / 日历热力 / 现金流，全部本地只读计算。
    const budgets = S.getBudgets();
    const roll = INS.rollover(month, allBills, budgets);
    const daily = INS.dailyAvailable(month, roll.spent, roll.effective, F.today());
    const mom = INS.momCompare(allBills, month);
    const heat = INS.calendarHeat(allBills, month, F.today());
    const flow = INS.cashFlow(allBills, month, cats);
    const insight = {
      perDayText: daily.perDayText, restText: daily.restText,
      remainingDays: daily.remainingDays, paceHint: daily.paceHint,
      effectiveText: roll.effectiveText,
      carryText: roll.enabled ? '含上月滚存 ' + roll.carryOverText : '本月未开启滚存',
      momIncomePct: mom.incomePct, momExpensePct: mom.expensePct,
      momIncomeText: mom.incomeText, momExpenseText: mom.expenseText,
      prevMonth: mom.prevMonth,
    };

    this.setData({
      rangeLabel: r.label,
      accountLabel: account ? account.name : '全部账户',
      accounts: balances,
      hasAnyBills: allBills.length > 0,
      transferCount: T.groupPairs(allBills).length,
      sum: {
        incomeText: F.money(sum.income), expenseText: F.money(sum.expense),
        balanceText: F.money(sum.balance), count: sum.count,
      },
      budget: budget,
      catList: catList,
      incomeCatList: incomeCatList,
      tagGroups: tagGroups,
      tagList: tagList,
      tagTotal: tagList.length,
      accountList: accountList,
      trend: trend,
      trendMaxText: F.money(trendMax),
      insight: insight,
      heatCells: heat.cells, heatMaxText: heat.maxText, heatMonth: month,
      flowIncome: flow.incomes, flowExpense: flow.expenses,
      flowTotalIncome: flow.totalIncomeText, flowTotalExpense: flow.totalExpenseText,
      flowBalance: flow.balanceText,
    });
    if (sum.count > 0) {
      clearTimeout(this._donutTimer);
      // 保存句柄并在 onUnload 清理，避免 80ms 内离开页面后 still setData。
      this._donutTimer = setTimeout(() => {
        this._donutTimer = null;
        if (!this._destroyed) this.drawDonut();
      }, 80);
    }
  },

  onUnload() {
    this._destroyed = true;
    clearTimeout(this._donutTimer);
    this._donutTimer = null;
  },

  drawDonut() {
    const list = this.data.catList;
    if (!list.length) { this.setData({ donutFailed: true }); return; }
    const that = this;
    wx.createSelectorQuery().in(this).select('#donut').fields({ node: true, size: true }).exec(function (res) {
      if (that._destroyed) return;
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
        ctx.strokeStyle = '#e8ece9';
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
  goRecurring() { wx.navigateTo({ url: '/pages/recurring/recurring' }); },
  goRecord() { wx.switchTab({ url: '/pages/index/index' }); },
  loadDemo() {
    const out = S.applySeed(DEMO.buildDemo());
    if (!out || !out.ok) { wx.showToast({ title: (out && out.message) || '载入失败，请重试', icon: 'none' }); return; }
    this.setData({ anchor: F.today(), accountId: '' });
    this.refresh();
    wx.showToast({ title: '示例账本已载入', icon: 'none' });
  },
});
