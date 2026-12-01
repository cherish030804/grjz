const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const DEMO = require('../../utils/demo');
const BE = require('../../utils/bill-edit');
const BT = require('../../utils/bill-time');
const M = require('../../utils/app-modes');
const LOG = require('../../utils/op-log');
const P = require('../../utils/palette');

// 分类与标签都分「支出 / 收入」两套，全站统一用 store.scopeOf 判定归属：
// 同名跨套按 id 区分、不按名字合并；每一套独立分组、独立多选、独立「不限」。
const SCOPES = ['expense', 'income'];
const scopeOf = S.scopeOf;
const scopeLabel = function (scope) { return scope === 'income' ? '收入' : '支出'; };

const OPEN = -264; // rpx：露出「详情 / 编辑 / 删除」三个按钮（各 88rpx）
const SOURCE_TEXT = {
  manual: '手动记账',
  ocr: '截图识别',
  import: '账单导入',
  recurring: '周期账单',
  transfer: '账户间转账',
  template: '常用模板',
};
const QUICK_RANGES = [
  { key: 'last3m', label: '近 3 个月' },
  { key: 'week', label: '近 7 天' },
  { key: 'month', label: '本月' },
  { key: 'last30', label: '近 30 天' },
  { key: 'last90', label: '近 90 天' },
  { key: 'year', label: '今年' },
  { key: 'all', label: '全部记录' },
];

// 默认时间：滚动近 3 个月（今天往前推 3 个月的同一天 → 今天），与导出口径一致。
// 页面加载、切账号、重置、载入示例都回到这里，保证「上月记录」默认可见。
function defaultRange() {
  return {
    customStart: F.formatDate(F.addMonths(F.today(), -3)),
    customEnd: F.today(),
  };
}

Page(KB.withKeyboard({
  data: {
    month: '', monthLabel: '', navLabel: '',
    // 时间：默认滚动近 3 个月（custom 区间）；按月 / 自定义区间可切换
    mode: 'custom', customStart: '', customEnd: '', rangeLabel: '', scopeText: '',
    quickRanges: QUICK_RANGES,
    // 统一筛选弹层
    filterSheet: false, activeCount: 0, activeSummary: '',
    // 条件：账户 / 分类 / 标签 / 收支类型 / 备注，留空即不限
    accountId: '', accountLabel: '全部账户', accounts: [],
    // 分类 / 标签：筛选候选按支出 / 收入拆成两个独立区块
    categoryIds: [], categoryGroups: [],
    tagIds: [], tagGroups: [],
    // 标签收支面板同样按两套分区；tagList 只是两组的扁平视图，供计数与回归用例使用
    tagList: [], tagStatGroups: [], tagPanelOpen: false,
    typeFilter: '', noteKeyword: '',
    summary: { incomeText: '0.00', expenseText: '0.00', balanceText: '0.00', count: 0 },
    groups: [], hasAnyBills: false,
    // 账单详情弹层：整笔账单的完整字段，长备注在这里换行展示
    detailSheet: false, detail: {},
    // 就地编辑：独立表单，不跳首页
    editSheet: false, edit: {}, editConfirm: false, editConfirmData: {},
  },

  onLoad() {
    if (M.leaveForWorklog('/pages/bills/bills', this)) return;
    // 精简预览容器可能没有这个同步 API；取不到就退回通用宽度，不能让整页白屏。
    let info = null;
    try { info = typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null; } catch (e) {}
    this._ratio = 750 / ((info && info.windowWidth) || 375);
    this._offsets = {};
    const today = F.today();
    this.setData({
      month: F.thisMonth(),
      mode: 'custom',
      customStart: defaultRange().customStart,
      customEnd: today,
    });
    this.refresh();
  },
  onShow() {
    // 工量本用户在原生 tabBar 上误触「账单」时回到工量本的「记录」，不接管本页。
    if (M.leaveForWorklog('/pages/bills/bills', this)) return;
    // 老版本导入 / OCR 只写了裸 HH:MM，展示会变成 NaN:NaN。进入账单页先修一次：
    // 幂等、无变化不写库，不动金额、分类、备注，也不进撤销日志。
    S.migrateBillTimes();
    this.refresh();
  },

  // 切换账号后清掉指向旧账本 id 的筛选条件，否则会筛出空结果或带上旧名称。
  onAccountSwitch() {
    this._offsets = {};
    this.setData({
      mode: 'custom', month: F.thisMonth(),
      customStart: defaultRange().customStart,
      customEnd: defaultRange().customEnd,
      accountId: '', accountLabel: '全部账户',
      categoryIds: [], tagIds: [], typeFilter: '', noteKeyword: '',
      tagPanelOpen: false, filterSheet: false, activeCount: 0, activeSummary: '',
      detailSheet: false, detail: {},
      editSheet: false, edit: {}, editConfirm: false, editConfirmData: {},
    });
    this.refresh();
  },

  // 当前生效的时间范围。自定义区间若起止倒置会自动纠正。
  range() {
    const d = this.data;
    // 全部记录：空起止让 filterBills 跳过日期判断，未来日期的账单也不会被漏掉。
    if (d.mode === 'all') {
      return { start: '', end: '', label: '全部记录', short: '全部记录' };
    }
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
    const toneMap = {};
    P.withTones(cats).forEach(function (c) { toneMap[c.id] = c.tone; });
    const allBills = S.getBills();
    const decorated = A.decorate(allBills, cats, tags, accounts);
    // base = 除「标签」以外的全部筛选结果。标签收支面板基于它统计，
    // 这样改时间/账户/分类/备注/类型时面板会跟着变，又能继续在各标签间点选切换。
    const base = A.filterBills(decorated, {
      start: r.start, end: r.end, accountId: d.accountId,
      categoryIds: d.categoryIds, noteKeyword: d.noteKeyword, type: d.typeFilter,
    });
    // 标签收支面板按两套分区展示，不再用「支 / 收」小标记把两套混在一张表里。
    const tagList = A.tagBreakdown(base, tags, d.tagIds).map(function (t) {
      const own = tags.find(function (x) { return x.id === t.id; });
      return Object.assign({}, t, { scope: own ? scopeOf(own) : 'expense' });
    });
    const tagStatGroups = SCOPES.map(function (scope) {
      const items = tagList.filter(function (t) { return t.scope === scope; });
      return { key: scope, label: scopeLabel(scope) + '标签', count: items.length, items: items };
    });
    const filtered = d.tagIds.length
      ? A.filterBills(base, { tagIds: d.tagIds, tagMatch: 'any' })
      : base;
    const sum = A.summary(filtered);
    const offsets = this._offsets || {};
    const groups = A.groupByDay(filtered).map(function (g) {
      return Object.assign({}, g, {
        items: g.items.map(function (b) {
          return Object.assign({}, b, { offset: offsets[b.id] || 0, tone: toneMap[b.category_id] || 1 });
        }),
      });
    });
    const balances = A.accountBalances(accounts, allBills);
    const account = balances.find(function (a) { return a.id === d.accountId; });
    const mk = d.month.split('-');
    const monthLabel = mk[0] + '年' + Number(mk[1]) + '月';

    // 分类 / 标签的候选统一按支出 / 收入拆成两个独立区块，和导出面板同口径。
    const categoryGroups = this.buildScopeGroups(cats, d.categoryIds, '分类');
    const tagGroups = this.buildScopeGroups(tags, d.tagIds, '标签');
    const typeText = d.typeFilter === 'expense' ? '仅支出' : (d.typeFilter === 'income' ? '仅收入' : '');

    // 摘要也按两套分开写，避免出现「分类 餐饮/工资」这种把两套混在一起的描述。
    const scopeParts = function (ids, list, noun, sep) {
      const groups = { expense: [], income: [] };
      (ids || []).forEach(function (id) {
        const x = list.find(function (v) { return v.id === id; });
        if (!x) return;
        groups[scopeOf(x)].push((noun === '标签' ? '#' : '') + x.name);
      });
      const out = [];
      SCOPES.forEach(function (scope) {
        const names = groups[scope];
        if (!names.length) return;
        const text = names.length > 2 ? names.slice(0, 2).join(sep) + ' 等 ' + names.length : names.join(sep);
        out.push(scopeLabel(scope) + noun + ' ' + text);
      });
      return out;
    };
    // 每一套分别算一项生效条件：同时选了支出分类和收入分类，角标记 2。
    const scopeCount = function (ids, list) {
      const hit = {};
      (ids || []).forEach(function (id) {
        const x = list.find(function (v) { return v.id === id; });
        if (x) hit[scopeOf(x)] = true;
      });
      return Object.keys(hit).length;
    };

    // 默认就是近 3 个月，此时不算「自定义」生效条件，避免一进页面就带筛选角标。
    const def = defaultRange();
    const isDefaultCustom = d.mode === 'custom' && d.customStart === def.customStart && d.customEnd === def.customEnd;

    const extras = [];
    if (d.mode === 'custom' && !isDefaultCustom) extras.push('自定义 ' + r.short);
    if (account) extras.push(account.name);
    scopeParts(d.categoryIds, cats, '分类', '/').forEach(function (p) { extras.push(p); });
    scopeParts(d.tagIds, tags, '标签', ' ').forEach(function (p) { extras.push(p); });
    if (typeText) extras.push(typeText);
    if (d.noteKeyword) extras.push('备注“' + d.noteKeyword + '”');
    const activeCount = ((d.mode === 'custom' && !isDefaultCustom) ? 1 : 0) + (account ? 1 : 0)
      + scopeCount(d.categoryIds, cats) + scopeCount(d.tagIds, tags)
      + (d.typeFilter ? 1 : 0) + (d.noteKeyword ? 1 : 0);

    const quickRanges = QUICK_RANGES.map(function (q) {
      const active = d.mode === 'all'
        ? q.key === 'all'
        : (d.mode === 'custom' && d.customStart === quickStart(q.key) && d.customEnd === F.today());
      return Object.assign({}, q, { active: active });
    });

    this.setData({
      monthLabel: monthLabel,
      navLabel: d.mode === 'all' ? '全部记录' : (isDefaultCustom ? '近 3 个月' : (d.mode === 'custom' ? r.short : monthLabel)),
      rangeLabel: r.label,
      scopeText: r.short,
      activeSummary: extras.join(' · '),
      activeCount: activeCount,
      accountLabel: account ? account.name : '全部账户',
      accounts: balances,
      groups: groups,
      tagList: tagList,
      tagStatGroups: tagStatGroups,
      tagGroups: tagGroups,
      categoryGroups: categoryGroups,
      quickRanges: quickRanges,
      hasAnyBills: allBills.length > 0,
      summary: {
        incomeText: F.money(sum.income), expenseText: F.money(sum.expense),
        balanceText: F.money(sum.balance), count: sum.count,
      },
    });
  },

  // ---- 统一筛选弹层 ----
  // 分类 / 标签按收支拆成两个独立区块，各自维护自己的一组选项与「不限」。
  // 收支选「仅支出 / 仅收入」时另一套禁用，避免选了却永远筛不中。
  buildScopeGroups(list, ids, noun) {
    const active = this.data.typeFilter;
    return SCOPES.map(function (scope) {
      const options = (list || []).filter(function (x) {
        return scopeOf(x) === scope;
      }).map(function (x) {
        return { id: x.id, name: x.name, selected: (ids || []).indexOf(x.id) >= 0 };
      });
      const selectedCount = options.filter(function (o) { return o.selected; }).length;
      const disabled = !!active && active !== scope;
      return {
        key: scope,
        label: scopeLabel(scope) + noun,
        disabled: disabled,
        selectedCount: selectedCount,
        countText: disabled ? '当前收支下不可用'
          : (selectedCount ? '已选 ' + selectedCount : '可多选，留空不限'),
        options: options,
      };
    });
  },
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
    if (key === 'all') {
      // 「全部记录」是独立时间模式，不用极早日期模拟：空起止才算真正不限时间。
      this.setData({ mode: 'all' });
    } else {
      this.setData({ mode: 'custom', customStart: quickStart(key), customEnd: F.today() });
    }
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
  // 禁用区块被点到时不能只是静默不变，给一句明确反馈。
  rejectScope(e) {
    const group = e && e.currentTarget && e.currentTarget.dataset
      ? e.currentTarget.dataset.group : '';
    if (group && this.data.typeFilter && this.data.typeFilter !== group) {
      wx.showToast({ title: '先切到「全部」或对应收支', icon: 'none' });
      return true;
    }
    return false;
  },
  toggleIds(key, e) {
    if (this.rejectScope(e)) return;
    const ds = e.currentTarget.dataset || {};
    const id = ds.id;
    if (!id) return;
    const ids = (this.data[key] || []).slice();
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1); else ids.push(id);
    const patch = {}; patch[key] = ids;
    this.setData(patch);
    this._offsets = {};
    this.refresh();
  },
  toggleCategoryFilter(e) { this.toggleIds('categoryIds', e); },
  toggleTagFilter(e) { this.toggleIds('tagIds', e); },
  // 分组的「不限」只清本组（支出 / 收入），不碰另一套的已选；不带 group 则清空全部。
  clearScopedIds(key, list, e) {
    const group = e && e.currentTarget && e.currentTarget.dataset
      ? e.currentTarget.dataset.group : '';
    let ids = [];
    if (group) {
      ids = (this.data[key] || []).filter(function (id) {
        const x = (list || []).find(function (v) { return v.id === id; });
        return !x || scopeOf(x) !== group;
      });
    }
    const patch = {}; patch[key] = ids;
    this.setData(patch);
    this._offsets = {};
    this.refresh();
  },
  clearCategories(e) { this.clearScopedIds('categoryIds', S.getCategories(), e); },
  clearTags(e) { this.clearScopedIds('tagIds', S.getTags(), e); },
  switchTypeFilter(e) {
    const next = e.currentTarget.dataset.type || '';
    const patch = { typeFilter: next };
    // 切到「仅支出 / 仅收入」时，把另一套里已选的分类和标签都清掉。
    // 否则会和收支条件取交集，结果必然是 0 笔，用户却看不出原因。
    if (next) {
      const prune = function (ids, list) {
        return (ids || []).filter(function (id) {
          const x = (list || []).find(function (v) { return v.id === id; });
          return !!x && scopeOf(x) === next;
        });
      };
      patch.categoryIds = prune(this.data.categoryIds, S.getCategories());
      patch.tagIds = prune(this.data.tagIds, S.getTags());
    }
    this.setData(patch);
    this._offsets = {};
    this.refresh();
  },
  toggleTagPanel() { this.setData({ tagPanelOpen: !this.data.tagPanelOpen }); },

  // ---- 备注关键词 ----
  onNoteKeyword(e) { this.setData({ noteKeyword: e.detail.value }); this.refresh(); },
  clearNoteKeyword() { this.setData({ noteKeyword: '' }); this.refresh(); },
  // 搜索是逐字刷新的，只有用户按了「搜索」键才算一次真正的查询，否则日志会被键盘敲击刷满。
  onSearchConfirm() {
    const kw = String(this.data.noteKeyword || '').trim();
    if (!kw) return;
    LOG.add(LOG.KEY_LEDGER, '查询账单', '关键词「' + kw.slice(0, 20) + '」· 命中 ' + ((this.data.summary && this.data.summary.count) || 0) + ' 笔');
  },
  onKeyword(e) { this.onNoteKeyword(e); },
  clearKeyword() { this.clearNoteKeyword(); },

  // 重置：回到默认近 3 个月，并清空全部条件
  clearFilters() {
    const def = defaultRange();
    this.setData({
      noteKeyword: '', accountId: '', month: F.thisMonth(), mode: 'custom',
      customStart: def.customStart, customEnd: def.customEnd,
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

  // 详情：把这一笔的所有字段摊开，备注 / 交易单号这类长文本换行显示，不做省略
  openDetail(e) {
    const id = e.currentTarget.dataset.id;
    const bill = S.getBills().find(function (b) { return b.id === id; });
    if (!bill) return;
    const cats = S.getCategories(), tags = S.getTags(), accounts = S.getAccounts();
    const cat = cats.find(function (c) { return c.id === bill.category_id; });
    const acc = accounts.find(function (a) { return a.id === bill.account_id; });
    const isIncome = bill.type === 'income';
    const isTransfer = !!bill.pair_id;
    // 分类 / 标签 / 账户被删掉后，用账单上冻结的名字：看历史账单时不能变成「未分类」。
    const tagNames = (bill.tags || []).map(function (tid, i) {
      const t = tags.find(function (x) { return x.id === tid; });
      if (t) return t.name;
      return (Array.isArray(bill.tag_names) ? bill.tag_names[i] : '') || '';
    }).filter(Boolean);
    const catName = cat ? cat.name : (bill.category_name || '');
    const accName = acc ? acc.name : (bill.account_name || '');
    const clock = BT.clockOf(bill.time) || F.formatTime(new Date());
    const sideText = bill.transfer_side === 'in' ? '转入' : (bill.transfer_side === 'out' ? '转出' : '');

    const rows = [];
    const push = function (label, value, opt) {
      if (value === undefined || value === null || value === '') return;
      rows.push(Object.assign({ label: label, value: String(value) }, opt || {}));
    };
    push('收支', isIncome ? '收入' : '支出');
    push('分类', catName || '未分类');
    push('账户', accName || '未指定');
    push('日期', F.relativeLabel(bill.date) + '（' + bill.date + '）');
    push('时间', clock);
    push('标签', tagNames.length ? tagNames.map(function (n) { return '#' + n; }).join('  ') : '');
    // 备注即使为空也占一行，避免用户以为漏掉了
    rows.push({ label: '备注', value: bill.note || '（没有备注）', multiline: true });
    push('来源', SOURCE_TEXT[bill.source] || bill.source || '手动记账');
    if (isTransfer) push('转账', (sideText ? sideText : '转账') + ' · 与另一条成对记录');
    if (bill.recurring_id) {
      const tpl = S.getRecurring().find(function (t) { return t.id === bill.recurring_id; });
      push('周期模板', tpl ? tpl.name : '模板已删除');
    }
    push('截图', bill.screenshot_path ? '已保存到本机' : '');
    push('记录创建', bill.created_at);
    if (bill.updated_at && bill.updated_at !== bill.created_at) push('最后修改', bill.updated_at);
    push('记录 ID', bill.id);

    this.setData({
      detailSheet: true,
      detail: {
        id: bill.id,
        icon: cat && cat.icon ? cat.icon : (catName ? '档' : '他'),
        categoryName: catName || '未分类',
        kindText: (isIncome ? '收入' : '支出') + (accName ? ' · ' + accName : ''),
        amountText: (isIncome ? '+' : '−') + F.money(bill.amount),
        isIncome: isIncome,
        isTransfer: isTransfer,
        rows: rows,
      },
    });
    // 与工量本「查看记录」同口径：打开详情就留一条痕，同一笔连续开关只记一次。
    if (this._loggedDetail !== bill.id) {
      this._loggedDetail = bill.id;
      LOG.add(LOG.KEY_LEDGER, '查看账单',
        bill.date + ' ' + clock + ' · ' + (catName || '未分类') + ' · '
        + (isIncome ? '+' : '') + F.money(bill.amount) + ' 元');
    }
  },
  closeDetail() { this.setData({ detailSheet: false }); },
  editFromDetail() {
    const d = this.data.detail || {};
    if (d.isTransfer) {
      wx.showToast({ title: '转账请整对删掉后重记', icon: 'none' });
      return;
    }
    this.setData({ detailSheet: false });
    if (d.id) this.openEdit(d.id);
  },

  editBill(e) { this.openEdit(e.currentTarget.dataset.id); },
  openEdit(id) {
    const bill = S.getBills().find(function (b) { return b.id === id; });
    if (!bill) { wx.showToast({ title: '这笔账单不在了', icon: 'none' }); return; }
    if (bill.pair_id) {
      wx.showModal({
        title: '这是一笔账户间转账',
        content: '转账由一进一出两条组成，单条修改会让两边对不上。请到「管理 → 账户间转账」里整对删除后重记。',
        showCancel: false, confirmText: '知道了',
      });
      return;
    }
    // 就地编辑：分类/账户/标签都取自当前账本，和首页表单完全独立，
    // 不会覆盖首页正在填的金额、备注与分类，也不走 pendingEdit 跳转。
    this._offsets = {};
    const form = BE.formOf(bill, { categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags() });
    this.setData({ editSheet: true, editConfirm: false, edit: form });
  },
  closeEdit() {
    this.setData({ editSheet: false, editConfirm: false, edit: {} });
    this.refresh();
  },
  editSwitchType(e) {
    const next = e.currentTarget.dataset.type;
    if (next === this.data.edit.type) return;
    // 两套标签不通用：换收支就把不属于这套的已选标签丢掉
    const form = this.data.edit;
    const fresh = BE.formOf({
      id: form.id, type: next, amount: F.yuanToFen(form.amountStr || '0'),
      category_id: '', account_id: form.accountId, date: form.date,
      time: form.date + ' ' + form.time, note: form.note, tags: [],
    }, { categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags() });
    this.setData({ 'edit.type': next, 'edit.tagIds': [], 'edit.categoryId': fresh.categoryId, 'edit.categories': fresh.categories, 'edit.tags': fresh.tags });
  },
  // 金额直接改：输入框里打什么就存什么，只挡非法字符（第二个小数点 / 三位小数 / 超 9 位）
  editOnAmount(e) {
    const s = BE.cleanAmount(e && e.detail ? e.detail.value : '');
    this.setData({ 'edit.amountStr': s, 'edit.error': '' });
    // 返回清洗后的值，输入框会立刻回写成合法内容
    return s;
  },
  editChooseCategory(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({
      'edit.categoryId': id,
      'edit.error': '',
      'edit.categories': (this.data.edit.categories || []).map(function (c) {
        return Object.assign({}, c, { selected: c.id === id });
      }),
    });
  },
  editChooseAccount(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({
      'edit.accountId': id,
      'edit.error': '',
      'edit.accounts': (this.data.edit.accounts || []).map(function (a) {
        return Object.assign({}, a, { selected: a.id === id });
      }),
    });
  },
  editToggleTag(e) {
    const id = e.currentTarget.dataset.id;
    const ids = (this.data.edit.tagIds || []).slice();
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1); else ids.push(id);
    this.setData({
      'edit.tagIds': ids,
      'edit.tags': (this.data.edit.tags || []).map(function (t) {
        return Object.assign({}, t, { selected: ids.indexOf(t.id) >= 0 });
      }),
    });
  },
  editOnNote(e) { this.setData({ 'edit.note': e.detail.value }); },
  editClearNote() { this.setData({ 'edit.note': '' }); },
  editOnDate(e) { this.setData({ 'edit.date': e.detail.value }); },
  editOnTime(e) { this.setData({ 'edit.time': e.detail.value }); },

  // 先校验，再弹二次确认；确认后才写库
  saveEdit() {
    const form = this.data.edit || {};
    const res = BE.buildPatch(form);
    if (!res.ok) { this.setData({ 'edit.error': res.error }); return; }
    const patch = res.patch;
    const cat = (form.categories || []).find(function (c) { return c.id === patch.category_id; });
    const acc = (form.accounts || []).find(function (a) { return a.id === patch.account_id; });
    const tagsText = (form.tags || []).filter(function (t) { return patch.tags.indexOf(t.id) >= 0; })
      .map(function (t) { return '#' + t.name; }).join(' ') || '无标签';
    this.setData({
      editConfirm: true,
      editConfirmData: {
        typeText: patch.type === 'income' ? '收入' : '支出',
        amountText: '¥' + F.money(patch.amount),
        isIncome: patch.type === 'income',
        categoryText: cat ? cat.name : '未分类',
        accountText: acc ? acc.name : '未指定',
        dateText: patch.date + ' ' + (BT.clockOf(patch.time) || ''),
        tagsText: tagsText,
        noteText: patch.note || '无备注',
      },
    });
    this._pendingEditPatch = patch;
  },
  cancelEditConfirm() {
    // 回到表单，保留刚才的修改，不清空
    this._pendingEditPatch = null;
    this.setData({ editConfirm: false });
  },
  confirmEdit() {
    const patch = this._pendingEditPatch;
    const id = (this.data.edit || {}).id;
    this._pendingEditPatch = null;
    if (!patch || !id) { this.setData({ editConfirm: false }); return; }
    const res = S.updateBill(id, patch);
    if (!res || !res.ok) {
      // 只关确认层，保留编辑表单：写失败时用户刚改的内容不能丢，可以重试或取消。
      this.setData({ editConfirm: false });
      wx.showToast({
        title: res && res.error === 'NOT_FOUND' ? '这笔账单已不存在，请刷新列表' : '更新失败：存储空间不足，请清理后重试',
        icon: 'none',
      });
      return;
    }
    this.setData({ editConfirm: false, editSheet: false, edit: {} });
    this.refresh();
    wx.showToast({ title: '已更新', icon: 'none' });
  },
  deleteBill(e) {
    const id = e.currentTarget.dataset.id;
    const that = this;
    const bill = S.getBills().find(function (b) { return b.id === id; });
    const isPair = !!(bill && bill.pair_id);
    wx.showModal({
      title: isPair ? '删掉这笔转账？' : '删掉这一笔？',
      content: isPair ? '转出与转入两条会一起删除，可以用「撤销上一步」找回。' : '删除后可以在「管理 → 数据管理 → 撤销上一步」找回（最近 20 步内）。',
      confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        const out = S.removeBill(id);
        if (!out || !out.ok) {
          that.refresh();
          wx.showToast({ title: (out && out.message) || '删除失败，请重试', icon: 'none' });
          return;
        }
        delete that._offsets[id];
        that.refresh();
        wx.showToast({ title: isPair ? '整对已删除' : '已删除', icon: 'none' });
      },
    });
  },

  loadDemo() {
    const out = S.applySeed(DEMO.buildDemo());
    if (!out || !out.ok) { wx.showToast({ title: (out && out.message) || '载入失败，请重试', icon: 'none' }); return; }
    this._offsets = {};
    const def = defaultRange();
    this.setData({
      month: F.thisMonth(), mode: 'custom', customStart: def.customStart, customEnd: def.customEnd,
      noteKeyword: '', accountId: '', categoryIds: [], tagIds: [], typeFilter: '',
    });
    this.refresh();
    wx.showToast({ title: '示例账本已载入', icon: 'none' });
  },
  goRecord() { wx.switchTab({ url: '/pages/index/index' }); },
}));

function quickStart(key) {
  const today = F.today();
  if (key === 'last3m') return F.formatDate(F.addMonths(today, -3));
  if (key === 'week') return F.formatDate(F.addDays(new Date(), -6));
  if (key === 'month') return F.formatDate(F.startOfMonth(new Date()));
  if (key === 'last30') return F.formatDate(F.addDays(new Date(), -29));
  if (key === 'last90') return F.formatDate(F.addDays(new Date(), -89));
  return today.slice(0, 4) + '-01-01';
}
