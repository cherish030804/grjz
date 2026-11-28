const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const DEMO = require('../../utils/demo');
const EB = require('../../utils/excel-bills');
const XLSX = require('../../utils/xlsx');
const I = require('../../utils/identity');
const H = require('../../utils/health');
const RU = require('../../utils/rules');
const RC = require('../../utils/recurring');
const T = require('../../utils/transfer');
const V = require('../../utils/version');
const M = require('../../utils/app-modes');

const PATHS = {
  accounts: '/pages/accounts/accounts',
  categories: '/pages/categories/categories',
  tags: '/pages/tags/tags',
  budget: '/pages/budget/budget',
  ocr: '/pages/ocr/ocr',
  about: '/pages/about/about',
  health: '/pages/health/health',
  rules: '/pages/rules/rules',
  recurring: '/pages/recurring/recurring',
  transfer: '/pages/transfer/transfer',
  guide: '/pages/guide/guide',
};

// 分类与标签都分「支出 / 收入」两套，同名跨套靠 id 区分，不能按名字合并。
// 归属判定统一走 store.scopeOf，和账单页 / 统计页 / 导出面板用同一个口径。
const scopeOf = S.scopeOf;

Page(KB.withKeyboard({
  data: {
    totalText: '0.00', accountCount: 0, billCount: 0, categoryCount: 0, tagCount: 0,
    budgetText: '未设置', ocrStatus: '未配置', ocrEndpoint: '', ocrSheet: false,
    hasPwd: false, undoAvailable: false, undoLabel: '', healthText: '查看',
    versionText: V.TEXT,
    switchEntry: M.WORKLOG_ENABLED,
    dueCount: 0, transferCount: 0,
    // 校验密码（清空前）
    pwdSheet: false, pwdInput: '', pwdLen: 0, pwdError: '',
    // 设置 / 修改密码
    pwdSetSheet: false, pwdMode: 'set',
    pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '',
    pwdOldLen: 0, pwdNewLen: 0, pwdConfirmLen: 0,
    // 当前聚焦的密码框（old / new / confirm / input / ''），只用于自绘光标
    pwdFocus: '',
    // 导出 / 导入 Excel
    exportSheet: false, exportRange: '3m', exportCount: 0, exportRangeText: '', exporting: false,
    exportRanges: EB.RANGES, exportEmptyHint: '', exportCanPickAll: false,
    // 导出筛选：收支 / 分类 / 标签 / 账户 / 备注包含 / 金额区间 / 精确日期 / 排除转账
    exportFilterOpen: false, exportFilterCount: 0, exportFilterSummary: '',
    exportFilterStateText: '不限制，导出全部账单', exportFilterText: '',
    exportType: '', exportCategoryIds: [], exportTagIds: [], exportAccountIds: [],
    exportNoteKeyword: '', exportMinAmount: '', exportMaxAmount: '',
    exportDateFrom: '', exportDateTo: '', exportExcludeTransfer: false,
    exportCategoryGroups: [], exportTagGroups: [], exportAccountOptions: [],
    exportCanResetFilters: false,
    // 生成结果：放在自定义弹层里，让「发送到聊天」由按钮 tap 直接触发
    exportDone: false, exportFilePath: '', exportFileName: '', exportDoneCount: 0, exportDoneFilter: '',
    exportDoneRefText: '', exportDoneCheckText: '',
    importSheet: false, importName: '', importValid: 0, importDup: 0, importInvalid: 0,
    importRange: '', importNewText: '', importBadText: '', importDefaultText: '', importReviewText: '',
    importTimeText: '', importTimeSuspectText: '',
    importSource: '', importHeader: '', importMapping: '', importSkipped: '', importRefund: '',
    // 判重报告与策略：0 条可导入时也要能说清「为什么没生效」，并给可操作的出路
    importDupMode: 'smart', importDupOpen: false, importDupReasonText: '',
    importDupRows: [], importDupRowCount: 0,
    importConflictText: '', importPossibleText: '', importZeroText: '',
    // 本机身份：guest / logged / switching 三态，全部只存本机 Storage
    idState: 'guest', idLogged: false, idNick: '', idCode: '', idAvatar: '',
    idBillCount: 0, idGuestCount: 0, idList: [], idHasProfiles: false,
    loginSheet: false, loginMode: 'create', draftNick: '', draftAvatar: '', draftError: '',
    switchSheet: false,
  },

  onLoad() { this.refresh(); },
  onShow() { this.refresh(); },

  refreshIdentity() {
    const d = I.describe();
    this.setData({
      idState: this.data.switchSheet ? 'switching' : d.state,
      idLogged: d.logged, idNick: d.nickName, idCode: d.code, idAvatar: d.avatarUrl,
      idBillCount: d.billCount, idGuestCount: d.guestBillCount,
      idList: d.list, idHasProfiles: d.hasProfiles,
    });
  },

  // 身份切换由 utils/identity.js 广播过来：立刻刷新本页统计与身份卡，
  // 并关掉可能停留在旧账本上的弹层。
  onAccountSwitch() {
    this.setData({
      switchSheet: false, loginSheet: false,
      exportSheet: false, exportDone: false, importSheet: false, ocrSheet: false,
      // 筛选里的 id 属于旧账本，换账号后必须清空，否则会一直筛出 0 笔
      exportFilterOpen: false, exportType: '',
      exportCategoryIds: [], exportTagIds: [], exportAccountIds: [],
      exportNoteKeyword: '', exportMinAmount: '', exportMaxAmount: '',
      exportDateFrom: '', exportDateTo: '', exportExcludeTransfer: false,
    });
    this.refresh();
  },

  onIdentityTap() {
    if (this.data.idLogged) { this.openSwitch(); return; }
    if (this.data.idHasProfiles) { this.openSwitch(); return; }
    this.openLogin();
  },

  openLogin(e) {
    const mode = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.mode) || 'create';
    const cur = I.current();
    this.setData({
      loginSheet: true, switchSheet: false,
      loginMode: mode,
      draftNick: mode === 'edit' && cur ? cur.nickName : '',
      draftAvatar: mode === 'edit' && cur ? cur.avatarUrl : '',
      draftError: '',
    });
    this.refreshIdentity();
  },
  closeLogin() { this.setData({ loginSheet: false, draftError: '' }); },
  onChooseAvatar(e) { this.setData({ draftAvatar: (e && e.detail && e.detail.avatarUrl) || '' }); },
  onDraftNick(e) { this.setData({ draftNick: e.detail.value, draftError: '' }); },

  confirmLogin() {
    const d = this.data;
    const payload = { nickName: d.draftNick || '', avatarUrl: d.draftAvatar || '' };
    const res = d.loginMode === 'edit' ? I.updateProfile(payload) : I.login(payload);
    if (!res.ok) {
      this.setData({ draftError: '保存失败，请检查本机存储空间后重试' });
      return;
    }
    this.setData({ loginSheet: false, draftNick: '', draftAvatar: '', draftError: '' });
    this.refresh();
    wx.showToast({ title: d.loginMode === 'edit' ? '资料已更新' : '已登录本机账号', icon: 'none' });
  },

  openSwitch() {
    this.refreshIdentity();
    this.setData({ switchSheet: true, idState: 'switching', loginSheet: false });
  },
  closeSwitch() {
    this.setData({ switchSheet: false });
    this.refreshIdentity();
  },
  pickIdentity(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    if (id === I.activeId()) { this.closeSwitch(); return; }
    const res = I.switchTo(id);
    if (!res.ok) { wx.showToast({ title: '切换失败，数据未改动', icon: 'none' }); return; }
    this.setData({ switchSheet: false });
    this.refresh();
    const name = id === I.GUEST ? '本机账本' : (res.profile ? res.profile.nickName : '该账号');
    wx.showToast({ title: '已切换到' + name, icon: 'none' });
  },
  doLogout() {
    const res = I.logout();
    if (!res.ok) { wx.showToast({ title: '退出失败，数据未改动', icon: 'none' }); return; }
    this.setData({ switchSheet: false });
    this.refresh();
    wx.showToast({ title: '已回到本机账本', icon: 'none' });
  },
  openEditProfile() { this.openLogin({ currentTarget: { dataset: { mode: 'edit' } } }); },

  refresh() {
    const bills = S.getBills(), accounts = S.getAccounts();
    const balances = A.accountBalances(accounts, bills);
    let total = 0;
    balances.forEach(function (a) { total += a.balance; });
    const budget = S.getBudget(F.thisMonth());
    const meta = S.getMeta();
    const undo = S.undoInfo();
    const check = H.checkIntegrity({
      bills: bills, categories: S.getCategories(), tags: S.getTags(),
      accounts: accounts, budgets: S.getBudgets(), recurring: S.getRecurring(),
    });
    const dueCount = RC.dueTemplates(S.getRecurring(), F.today())
      .reduce(function (s, d) { return s + d.count; }, 0);
    this.setData({
      totalText: F.money(total),
      accountCount: accounts.length,
      billCount: bills.length,
      categoryCount: S.getCategories().length,
      tagCount: S.getTags().length,
      tagCountText: S.getTags('expense').length + ' 支出 / ' + S.getTags('income').length + ' 收入',
      budgetText: budget.total_budget ? F.money(budget.total_budget) + ' / 月' : '未设置',
      ocrStatus: meta.ocr_endpoint ? '已配置' : '未配置',
      ocrEndpoint: meta.ocr_endpoint || '',
      hasPwd: S.hasClearPassword(),
      undoAvailable: undo.available, undoLabel: undo.label,
      healthText: check.ok ? '正常' : (check.issueCount + ' 处待核对'),
      dueCount: dueCount, transferCount: T.groupPairs(bills).length,
    });
    this.refreshIdentity();
  },

  goHealth() { wx.navigateTo({ url: PATHS.health }); },
  goRules() { wx.navigateTo({ url: PATHS.rules }); },
  goRecurring() { wx.navigateTo({ url: PATHS.recurring }); },
  goTransfer() { wx.navigateTo({ url: PATHS.transfer }); },
  // 使用说明：从头看，或带着某一节进来直接展开
  goGuide(e) {
    const key = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) || '';
    wx.navigateTo({ url: PATHS.guide + (key ? '?key=' + key : '') });
  },
  doUndoQuick() {
    const res = S.undoLast();
    if (!res.ok) { wx.showToast({ title: res.message || '撤销失败', icon: 'none' }); return; }
    this.refresh();
    wx.showToast({ title: '已撤销：' + (res.label || '上一步'), icon: 'none' });
  },

  goAccounts() { wx.navigateTo({ url: PATHS.accounts }); },
  goCategories() { wx.navigateTo({ url: PATHS.categories }); },
  goTags() { wx.navigateTo({ url: PATHS.tags }); },
  goBudget() { wx.navigateTo({ url: PATHS.budget }); },
  goOcr() { wx.navigateTo({ url: PATHS.ocr }); },
  goAbout() { wx.navigateTo({ url: PATHS.about }); },
  goLauncher() { wx.navigateTo({ url: M.LAUNCHER }); },
  goProfile() { wx.navigateTo({ url: M.PROFILE }); },

  openOcrConfig() { this.setData({ ocrSheet: true, pwdSheet: false, pwdSetSheet: false }); },
  closeOcrConfig() { this.setData({ ocrSheet: false }); },
  onEndpointInput(e) { this.setData({ ocrEndpoint: e.detail.value }); },
  saveOcrConfig() {
    const url = (this.data.ocrEndpoint || '').trim();
    if (url && !/^https:\/\//.test(url)) { wx.showToast({ title: '接口地址要用 https://', icon: 'none' }); return; }
    S.setMeta({ ocr_endpoint: url });
    this.setData({ ocrSheet: false });
    this.refresh();
    wx.showToast({ title: url ? '已保存' : '已改为本地解析', icon: 'none' });
  },

  loadDemo() {
    const that = this;
    const run = function () {
      const out = S.applySeed(DEMO.buildDemo());
      if (!out || !out.ok) { wx.showToast({ title: (out && out.message) || '载入失败，请重试', icon: 'none' }); return; }
      that.refresh();
      wx.showToast({ title: '示例账本已载入', icon: 'none' });
    };
    if (!S.getBills().length) { run(); return; }
    wx.showModal({
      title: '替换当前账本？', content: '载入示例会覆盖现有账单和账户。建议先导出 JSON 备份。',
      confirmText: '载入示例', success(res) { if (res.confirm) run(); },
    });
  },

  exportJson() {
    const check = H.checkIntegrity({
      bills: S.getBills(), categories: S.getCategories(), tags: S.getTags(),
      accounts: S.getAccounts(), budgets: S.getBudgets(),
    });
    const json = S.exportAll();
    wx.setClipboardData({
      data: json,
      success() {
        wx.showModal({
          title: '备份已复制',
          content: 'JSON 已放进剪贴板，粘贴到备忘录或文件里保存。共 ' + json.length + ' 个字符。'
            + '\n\n只备份当前账号的账本；其它账号请分别切换后导出。'
            + (check.ok ? '\n导出前自检：正常。' : '\n导出前自检：发现 ' + check.issueCount + ' 处引用异常，建议先到「数据健康」核对。'),
          showCancel: false, confirmText: '知道了',
        });
      },
      fail() { wx.showToast({ title: '复制失败，请重试', icon: 'none' }); },
    });
  },

  importJson() {
    const that = this;
    wx.getClipboardData({
      success(res) {
        const text = res.data || '';
        if (!text.trim()) { wx.showToast({ title: '剪贴板是空的', icon: 'none' }); return; }
        wx.showModal({
          title: '用剪贴板覆盖账本？', content: '当前账单、分类、账户和预算都会被替换。',
          confirmText: '覆盖', success(ok) {
            if (!ok.confirm) return;
            const result = S.importAll(text);
            if (!result.ok) { wx.showToast({ title: result.message || '恢复失败', icon: 'none' }); return; }
            that.refresh();
            wx.showToast({ title: '已恢复 ' + result.count + ' 笔', icon: 'none' });
          },
        });
      },
      fail() { wx.showToast({ title: '读不到剪贴板', icon: 'none' }); },
    });
  },

  // ---- Excel 导出：按时间段生成 .xlsx，再交给微信发送 / 打开 ----
  // 真机约束：wx.shareFileMessage 官方限制「仅在点击行为时调用」，
  // 放在 wx.showModal 的 success 异步回调里手势已失效，会静默失败（点了没反应）。
  // 所以生成成功后改为结果弹层，由按钮的 tap 直接发起分享 / 打开。
  openExportExcel() {
    const bills = S.getBills();
    let range = this.data.exportRange || '3m';
    const start = EB.rangeStart(range);
    // 默认近 3 个月。若这个范围一笔都没有、但账本里有更早的账单，
    // 自动回退到「全部」，避免用户面对一个 0 笔、点了没反应的按钮。
    if (!bills.filter(function (b) { return EB.inRange(b, start); }).length && bills.length) range = 'all';
    this.setData({
      exportSheet: true, exportDone: false, exporting: false, exportRange: range,
      pwdSheet: false, pwdSetSheet: false, ocrSheet: false, importSheet: false,
    });
    this.refreshExportCount();
  },
  // 1.7：导出是一次性动作。关闭弹层就把本次筛选清掉，否则下次打开时还带着
  // 上次的「备注含 X / 某分类」条件，容易莫名其妙导出 0 笔。
  // 时间段（近 3 个月 / 全部）属于常用偏好，保留不动。
  closeExport() {
    this.setData({ exportSheet: false, exportFilterOpen: false });
    this.resetExportFilters();
  },
  pickExportRange(e) {
    this.setData({ exportRange: e.currentTarget.dataset.key });
    this.refreshExportCount();
  },
  pickExportAll() {
    this.setData({ exportRange: 'all' });
    this.refreshExportCount();
  },

  // ---- 导出筛选：所有条件改动都走同一个 refreshExportCount ----
  exportContext() {
    return { categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTagsOrdered() };
  },
  exportFilters(start) {
    const d = this.data;
    return {
      start: start === undefined ? EB.rangeStart(d.exportRange) : start,
      dateFrom: d.exportDateFrom, dateTo: d.exportDateTo,
      type: d.exportType,
      categoryIds: d.exportCategoryIds, tagIds: d.exportTagIds, accountIds: d.exportAccountIds,
      noteKeyword: d.exportNoteKeyword,
      minAmount: d.exportMinAmount, maxAmount: d.exportMaxAmount,
      excludeTransfer: d.exportExcludeTransfer,
    };
  },
  // 分类 / 标签按收支拆成两个独立区块，各自维护自己的一组选项。
  // 收支选了「仅支出」时收入区块禁用，避免选了却永远筛不中。
  buildScopeGroups(list, ids, noun) {
    const active = this.data.exportType;
    return ['expense', 'income'].map(function (scope) {
      const options = (list || []).filter(function (x) {
        return scopeOf(x) === scope;
      }).map(function (x) {
        return { id: x.id, name: x.name, selected: (ids || []).indexOf(x.id) >= 0 };
      });
      const selectedCount = options.filter(function (o) { return o.selected; }).length;
      const disabled = !!active && active !== scope;
      return {
        key: scope,
        label: (scope === 'income' ? '收入' : '支出') + noun,
        disabled: disabled,
        selectedCount: selectedCount,
        countText: disabled ? '当前收支下不可用'
          : (selectedCount ? '已选 ' + selectedCount : '可多选，留空不限'),
        options: options,
      };
    });
  },
  // 单一入口：算笔数、重建选项、生成摘要与空态提示。
  // 预览计数和真正导出都用 EB.filterExportBills，不会两边各算一套。
  refreshExportCount() {
    const d = this.data;
    const ctx = this.exportContext();
    const cats = ctx.categories, tags = ctx.tags, accs = ctx.accounts;
    // 分类 / 标签 / 账户被删掉后，把失效 id 从条件里剔掉，别让条件永远筛不中
    const cleanIds = function (ids, list) {
      return (ids || []).filter(function (id) {
        return list.some(function (x) { return x.id === id; });
      });
    };
    const categoryIds = cleanIds(d.exportCategoryIds, cats);
    const tagIds = cleanIds(d.exportTagIds, tags);
    const accountIds = cleanIds(d.exportAccountIds, accs);
    const filters = {
      start: EB.rangeStart(d.exportRange),
      dateFrom: d.exportDateFrom, dateTo: d.exportDateTo,
      type: d.exportType,
      categoryIds: categoryIds, tagIds: tagIds, accountIds: accountIds,
      noteKeyword: d.exportNoteKeyword,
      minAmount: d.exportMinAmount, maxAmount: d.exportMaxAmount,
      excludeTransfer: d.exportExcludeTransfer,
    };
    const all = S.getBills();
    const inTime = all.filter(function (b) { return EB.inRange(b, filters.start); });
    const picked = EB.filterExportBills(all, filters);
    const desc = EB.describeExportFilters(filters, ctx);
    const rangeText = EB.rangeLabel(d.exportRange) + (filters.start ? '（' + filters.start + ' 起）' : '（全部时间）');
    const filterText = rangeText + (desc.count ? ' · ' + desc.summary : ' · 未设置额外筛选');

    let hint = '';
    if (!picked.length) {
      if (!all.length) hint = '当前账号还没有账单，先记一笔再来导出。';
      else if (desc.count) hint = '当前筛选条件下是 0 笔。可以点「清空筛选」放宽条件，或把时间段改成「全部」。';
      else hint = '「' + EB.rangeLabel(d.exportRange) + '」里没有账单。点「选全部」就能导出账本里的 ' + all.length + ' 笔。';
    }

    this.setData({
      exportCount: picked.length,
      exportRangeText: filters.start ? filters.start + ' 起' : '全部时间',
      exportCategoryIds: categoryIds, exportTagIds: tagIds, exportAccountIds: accountIds,
      exportCategoryGroups: this.buildScopeGroups(cats, categoryIds, '分类'),
      exportTagGroups: this.buildScopeGroups(tags, tagIds, '标签'),
      exportAccountOptions: accs.map(function (a) {
        return { id: a.id, name: a.name, selected: accountIds.indexOf(a.id) >= 0 };
      }),
      exportFilterCount: desc.count,
      exportFilterSummary: desc.summary,
      exportFilterStateText: desc.count ? '已启用 ' + desc.count + ' 项' : '不限制，导出全部账单',
      exportFilterText: filterText,
      exportCanResetFilters: desc.count > 0,
      exportEmptyHint: hint,
      exportCanPickAll: !inTime.length && d.exportRange !== 'all' && all.length > 0,
    });
  },
  toggleExportFilterPanel() { this.setData({ exportFilterOpen: !this.data.exportFilterOpen }); },
  switchExportType(e) {
    const type = e.currentTarget.dataset.type || '';
    const ctx = this.exportContext();
    // 切到「仅支出 / 仅收入」时，把另一套里已选的分类和标签清掉。
    // 否则这些条件会和收支条件取交集，结果必然是 0 笔，用户却看不出原因。
    const prune = function (ids, list) {
      return (ids || []).filter(function (id) {
        const x = (list || []).find(function (v) { return v.id === id; });
        return !!x && (!type || scopeOf(x) === type);
      });
    };
    this.setData({
      exportType: type,
      exportCategoryIds: prune(this.data.exportCategoryIds, ctx.categories),
      exportTagIds: prune(this.data.exportTagIds, ctx.tags),
    });
    this.refreshExportCount();
  },
  toggleExportId(key, e) {
    const allowed = ['exportCategoryIds', 'exportTagIds', 'exportAccountIds'];
    if (allowed.indexOf(key) < 0) return;
    const ds = e.currentTarget.dataset || {};
    const group = ds.group;
    if (group && this.data.exportType && this.data.exportType !== group) {
      wx.showToast({ title: '先切到「全部」或对应收支', icon: 'none' });
      return;
    }
    const id = ds.id;
    if (!id) return;
    const ids = (this.data[key] || []).slice();
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1); else ids.push(id);
    const patch = {};
    patch[key] = ids;
    this.setData(patch);
    this.refreshExportCount();
  },
  toggleExportCategory(e) { this.toggleExportId('exportCategoryIds', e); },
  toggleExportTag(e) { this.toggleExportId('exportTagIds', e); },
  toggleExportAccount(e) { this.toggleExportId('exportAccountIds', e); },
  clearExportIds(e) {
    const ds = e.currentTarget.dataset || {};
    const key = ds.key;
    const allowed = ['exportCategoryIds', 'exportTagIds', 'exportAccountIds'];
    if (allowed.indexOf(key) < 0) return;
    let ids = [];
    // 分组的「不限」只清本组（支出/收入），不碰另一套的已选
    if (ds.group) {
      const ctx = this.exportContext();
      const list = key === 'exportCategoryIds' ? ctx.categories
        : (key === 'exportTagIds' ? ctx.tags : ctx.accounts);
      ids = (this.data[key] || []).filter(function (id) {
        const x = (list || []).find(function (v) { return v.id === id; });
        return !x || scopeOf(x) !== ds.group;
      });
    }
    const patch = {};
    patch[key] = ids;
    this.setData(patch);
    this.refreshExportCount();
  },
  onExportNote(e) {
    this.setData({ exportNoteKeyword: e.detail.value });
    this.refreshExportCount();
  },
  clearExportNote() {
    this.setData({ exportNoteKeyword: '' });
    this.refreshExportCount();
  },
  onExportAmount(e) {
    const key = e.currentTarget.dataset.key === 'min' ? 'exportMinAmount' : 'exportMaxAmount';
    const patch = {};
    patch[key] = e.detail.value;
    this.setData(patch);
    this.refreshExportCount();
  },
  onExportDate(e) {
    const isFrom = e.currentTarget.dataset.key === 'from';
    let from = this.data.exportDateFrom, to = this.data.exportDateTo;
    if (isFrom) from = e.detail.value; else to = e.detail.value;
    // 起止倒置自动纠正，和账单页自定义区间一致
    if (from && to && from > to) { if (isFrom) to = from; else from = to; }
    this.setData({ exportDateFrom: from, exportDateTo: to });
    this.refreshExportCount();
  },
  clearExportDates() {
    this.setData({ exportDateFrom: '', exportDateTo: '' });
    this.refreshExportCount();
  },
  toggleExcludeTransfer() {
    this.setData({ exportExcludeTransfer: !this.data.exportExcludeTransfer });
    this.refreshExportCount();
  },
  resetExportFilters() {
    this.setData({
      exportType: '', exportCategoryIds: [], exportTagIds: [], exportAccountIds: [],
      exportNoteKeyword: '', exportMinAmount: '', exportMaxAmount: '',
      exportDateFrom: '', exportDateTo: '', exportExcludeTransfer: false,
    });
    this.refreshExportCount();
  },
  doExport() {
    if (this.data.exporting) return;
    const d = this.data;
    const range = d.exportRange;
    const start = EB.rangeStart(range);
    // 和预览共用同一份筛选函数，重新算一遍，别只信 data 里的旧计数
    const bills = EB.filterExportBills(S.getBills(), this.exportFilters(start));
    if (!bills.length) {
      wx.showModal({
        title: '没有符合条件的账单',
        content: (d.exportEmptyHint || '当前条件下是 0 笔。')
          + '\n\n放宽筛选条件或改选时间段后再试。',
        showCancel: false, confirmText: '知道了',
      });
      return;
    }
    this.setData({ exporting: true });
    let filePath = '';
    let name = '';
    let refText = '';
    let checkText = '';
    try {
      const ctx = this.exportContext();
      // 导出前先扫一遍引用：分类/标签/账户被删掉时，文件里写的是显式占位，
      // 结果弹层必须把这件事说清楚，别让用户以为导出的是一份干净的账。
      const refs = EB.missingRefs(bills, ctx);
      const archivedCount = refs.filter(function (x) { return x.status === 'archived'; }).length;
      const orphanCount = refs.length - archivedCount;
      if (refs.length) {
        refText = (archivedCount ? archivedCount + ' 处引用的分类/标签/账户已被删除，文件里保留了当时的名字' : '')
          + (archivedCount && orphanCount ? '；' : '')
          + (orphanCount ? orphanCount + ' 处连当时的名字都没有，已标成「缺失」写进「引用异常」页，需要人工处理' : '');
      }
      const check = H.checkIntegrity({
        bills: S.getBills(), categories: S.getCategories(), tags: S.getTags(),
        accounts: S.getAccounts(), budgets: S.getBudgets(), recurring: S.getRecurring(),
      });
      if (!check.ok) checkText = '导出前自检发现 ' + check.issueCount + ' 处异常（金额/日期/配对等），详见「数据健康」。';
      const bytes = EB.buildWorkbook(bills, ctx, {
        start: start, filterText: d.exportFilterText, refs: refs,
      });
      // 带时分秒：同一天多次按不同条件导出，不会互相覆盖本机文件
      const now = new Date();
      const hms = F.pad(now.getHours()) + F.pad(now.getMinutes()) + F.pad(now.getSeconds());
      name = '分厘账单_' + EB.rangeLabel(range).replace(/\s+/g, '')
        + (d.exportFilterCount ? '_筛选' : '')
        + '_' + F.today().replace(/-/g, '') + '_' + hms + '.xlsx';
      const base = (wx.env && wx.env.USER_DATA_PATH) || '';
      if (!base) throw new Error('当前环境不支持写本地文件，请改用「导出 JSON」备份到剪贴板');
      filePath = base + '/' + name;
      const data = (typeof Uint8Array !== 'undefined' && bytes instanceof Uint8Array) ? bytes.buffer : bytes;
      wx.getFileSystemManager().writeFileSync(filePath, data);
    } catch (err) {
      this.setData({ exporting: false });
      wx.showModal({ title: '导出失败', content: String((err && err.message) || err), showCancel: false });
      return;
    }
    this.setData({
      exporting: false, exportSheet: false, exportDone: true,
      exportFilePath: filePath, exportFileName: name,
      exportDoneCount: bills.length, exportDoneFilter: d.exportFilterText,
      exportDoneRefText: refText, exportDoneCheckText: checkText,
    });
  },
  closeExportDone() {
    this.setData({
      exportDone: false, exportFilePath: '', exportFileName: '',
      exportDoneCount: 0, exportDoneFilter: '', exportDoneRefText: '', exportDoneCheckText: '',
    });
    // 文件已经生成 / 发送，条件随之清空；下次打开导出是干净的默认状态。
    this.resetExportFilters();
  },
  // 下面两个方法都直接由按钮 tap 调用，保证分享 API 处在用户点击手势内
  shareExportFile() {
    const path = this.data.exportFilePath;
    if (!path) { wx.showToast({ title: '文件已失效，请重新生成', icon: 'none' }); return; }
    const that = this;
    if (typeof wx.shareFileMessage !== 'function') { this.previewExportFile(); return; }
    try {
      wx.shareFileMessage({
        filePath: path,
        fileName: this.data.exportFileName || '分厘账单.xlsx',
        success() { that.closeExportDone(); },
        fail(err) {
          wx.showModal({
            title: '没有发送出去',
            content: '文件已经生成在本机，可以直接打开后从右上角「···」转发或保存。'
              + (err && err.errMsg ? '\n\n' + err.errMsg : ''),
            confirmText: '本机打开', cancelText: '先不打开',
            success(r) { if (r.confirm) that.previewExportFile(); },
          });
        },
      });
    } catch (e) {
      this.previewExportFile();
    }
  },
  previewExportFile() {
    const path = this.data.exportFilePath;
    if (!path) { wx.showToast({ title: '文件已失效，请重新生成', icon: 'none' }); return; }
    const that = this;
    if (typeof wx.openDocument !== 'function') {
      wx.showToast({ title: '此环境打不开文件，请用发送到聊天', icon: 'none' });
      return;
    }
    wx.openDocument({
      filePath: path, fileType: 'xlsx', showMenu: true,
      success() { that.closeExportDone(); },
      fail(err) {
        wx.showModal({
          title: '打不开文件',
          content: '文件已生成在本机。可以回到上一步再点「发送到聊天」，或装个 WPS / Excel 再试。'
            + (err && err.errMsg ? '\n\n' + err.errMsg : ''),
          showCancel: false, confirmText: '知道了',
        });
      },
    });
  },

  // ---- Excel 导入：选聊天文件 / 粘贴表格 → 预览 → 追加写入 ----
  // 两条通道共用 makeImportPlan / showImportPlan，预览与写库口径只有一份。
  // PC 端小程序、低版本基础库里 chooseMessageFile 可能不存在，或调用后既不 success
  // 也不 fail（表现为「点了没反应」），所以每一步失败都要给可执行的替代路径。
  importExcel() {
    const that = this;
    if (typeof wx.chooseMessageFile !== 'function') {
      this.importUnavailable('当前环境不支持从聊天选择文件');
      return;
    }
    try {
      wx.chooseMessageFile({
        count: 1,
        type: 'file',
        // 只按不带点的后缀过滤；带点写法在部分 PC 端会把文件全部过滤掉
        extension: ['xlsx'],
        success(res) {
          const f = res && res.tempFiles && res.tempFiles[0];
          if (!f || !f.path) {
            that.importUnavailable('没有拿到文件路径，可能是聊天里的文件已过期');
            return;
          }
          that.loadImportFile(f.path, f.name || '账单.xlsx');
        },
        fail(err) {
          const msg = String((err && err.errMsg) || '');
          if (/cancel/i.test(msg)) return; // 用户主动取消，不打扰
          that.importUnavailable('打开文件选择器失败：' + msg);
        },
      });
    } catch (e) {
      this.importUnavailable('调用文件选择器出错：' + String((e && e.message) || e));
    }
  },
  importUnavailable(reason) {
    const that = this;
    wx.showModal({
      title: '选不了聊天文件',
      content: reason + '\n\n可以改用「粘贴表格导入」：在 Excel / WPS 里选中含表头的数据区域并复制，回到本页点「粘贴表格导入」即可。电脑上打开小程序时也能走这条路。',
      confirmText: '改用粘贴导入', cancelText: '知道了',
      success(res) { if (res.confirm) that.importExcelText(); },
    });
  },
  // 兜底通道：完全不依赖 chooseMessageFile，PC 端也能导入
  importExcelText() {
    const that = this;
    if (typeof wx.getClipboardData !== 'function') {
      wx.showModal({
        title: '读不到剪贴板',
        content: '当前环境不支持读取剪贴板，请在手机端用「导入 Excel」选聊天里的文件。',
        showCancel: false,
      });
      return;
    }
    wx.getClipboardData({
      success(res) {
        const rows = EB.parseClipboardRows(res && res.data);
        if (rows.length < 2) {
          wx.showModal({
            title: '剪贴板里没有表格',
            content: '先在 Excel / WPS 里选中含表头的数据区域（第一行要有「日期」「金额」等列名）并复制，再回来点「粘贴表格导入」。',
            showCancel: false, confirmText: '知道了',
          });
          return;
        }
        that.makeImportPlan(rows, '粘贴的表格（' + rows.length + ' 行）');
      },
      fail() {
        wx.showModal({
          title: '读不到剪贴板',
          content: '请检查微信是否允许读取剪贴板；也可以改用「导入 Excel」选聊天里的文件。',
          showCancel: false,
        });
      },
    });
  },
  loadImportFile(path, name) {
    if (!path) { this.importUnavailable('文件路径为空'); return; }
    const lowerName = String(name || '').toLowerCase();
    // 只拦「明确是别的后缀」的文件；部分宿主返回的文件名不带扩展名，交给解析器判断即可
    if (/\.[a-z0-9]+$/.test(lowerName) && !/\.xlsx$/.test(lowerName)) {
      wx.showModal({
        title: '只支持 .xlsx',
        content: '这个文件是「' + (name || '未命名') + '」。如果是 .xls 或 .csv，请先用 Excel / WPS 另存为 .xlsx；也可以用「粘贴表格导入」直接复制表格区域。',
        showCancel: false, confirmText: '知道了',
      });
      return;
    }
    let buffer;
    try {
      buffer = wx.getFileSystemManager().readFileSync(path);
    } catch (e) {
      wx.showModal({
        title: '读不到文件',
        content: '请确认它是 .xlsx、没有被其它应用占用，且聊天里的文件没有过期。'
          + '\n\n' + String((e && e.message) || e),
        showCancel: false,
      });
      return;
    }
    let book;
    try {
      book = XLSX.readXlsx(buffer);
    } catch (e) {
      wx.showModal({
        title: '解析失败',
        content: String((e && e.message) || e) + '\n\n只支持 .xlsx；如果是 .xls 或 .csv，请先用 Excel 另存为 .xlsx。',
        showCancel: false,
      });
      return;
    }
    this.makeImportPlan(book.rows, name || '账单.xlsx', book.date1904);
  },
  makeImportPlan(rows, name, date1904) {
    // 保留原始行：切换「重复处理」策略时要用同一份数据重新算一遍，
    // 不能拿上一次已经过滤掉重复行的 plan 再算。每次新导入都回到默认策略。
    this._importRows = rows;
    this._importName = name || '账单.xlsx';
    // Mac Excel 的 1904 日期系统：序列号比 1900 体系少 1462 天，解析日期时要补上。
    this._importDate1904 = !!date1904;
    this.setData({ importDupMode: 'smart', importDupOpen: false });
    this.rebuildImportPlan('smart');
  },
  // 计数、说明、xlsx 说明页与结果弹层只走这一条路径，切换策略不会和预览数字打架
  rebuildImportPlan(mode) {
    if (!this._importRows) return;
    let plan;
    try {
      plan = EB.planImport(this._importRows, {
        categories: S.getCategories(), accounts: S.getAccounts(),
        tags: S.getTags(), bills: S.getBills(),
      }, { duplicateMode: mode, date1904: this._importDate1904 });
    } catch (e) {
      wx.showModal({
        title: '解析失败',
        content: String((e && e.message) || e) + '\n\n请确认第一行是表头，且至少含「日期」「金额」两列。',
        showCancel: false,
      });
      return;
    }
    if (!plan.ok) {
      wx.showModal({ title: '表格对不上', content: plan.message, showCancel: false });
      return;
    }
    this.showImportPlan(plan, this._importName);
  },
  applyImportDupMode(mode) {
    if (['smart', 'id', 'off'].indexOf(mode) < 0) return;
    if (mode === this.data.importDupMode) return;
    this.setData({ importDupMode: mode, importDupOpen: false });
    this.rebuildImportPlan(mode);
  },
  setImportDupMode(e) {
    const ds = e && e.currentTarget && e.currentTarget.dataset;
    this.applyImportDupMode(ds && ds.mode);
  },
  toggleImportDupRows() { this.setData({ importDupOpen: !this.data.importDupOpen }); },
  showImportPlan(plan, name) {
    const parts = [];
    if (plan.newCategories.length) parts.push('分类 ' + plan.newCategories.length);
    if (plan.newTags.length) parts.push('标签 ' + plan.newTags.length);
    if (plan.newAccounts.length) parts.push('账户 ' + plan.newAccounts.length);

    // 引用已被删除的行：整行不导入、不猜默认值，逐条告诉用户是哪一行、为什么。
    const review = plan.needsReview || [];
    const reviewText = review.length
      ? '有 ' + review.length + ' 行不导入：第 ' + review[0].row + ' 行 ' + review[0].reason
        + (review.length > 1 ? '（另有 ' + (review.length - 1) + ' 行同类问题）' : '')
      : '';
    // 兜底不是问题，但必须报数，别让用户以为「全都按表格原样记了」。
    const defParts = [];
    if (plan.defaultedCategory) defParts.push(plan.defaultedCategory + ' 笔没有分类，记入「其他」');
    if (plan.defaultedAccount) {
      defParts.push(plan.defaultedAccount + ' 笔没有账户，记入「' + (plan.defaultAccountName || '默认账户') + '」');
    }
    if (plan.goneTags) defParts.push(plan.goneTags + ' 处标签已被删除，已跳过该项');
    const defaultText = defParts.length ? '已自动补齐：' + defParts.join('；') : '';

    // 时间兜底必须说出来：以前「10.00」被判成看不懂、静默补 12:00，
    // 用户只会看到账本里时间不对，完全不知道要去改表格的哪一格。
    const tu = plan.timeUnknownRows || [];
    const tu0 = tu[0];
    const timeBits = [];
    if (plan.timeUnknownCount) {
      timeBits.push('有 ' + plan.timeUnknownCount + ' 行时间没看懂'
        + (tu0 ? '（第 ' + tu0.row + ' 行写的是「' + tu0.value + '」）' : '')
        + '，已暂按 12:00 导入；建议改成 10:00 这种 HH:MM 写法后重新导入，否则时间会不准');
    }
    if (plan.timeBlank) timeBits.push(plan.timeBlank + ' 行没填时间，按 12:00 补');
    const timeText = timeBits.join('；');
    // 旧版把「10.00」写成 12:00 过的账本：修好写法后重导，旧记录不会被判重，
    // 直接写会多出一笔。这里明确提示先删旧的，别让用户对着两笔一模一样的账发愣。
    const ts = plan.timeSuspects || [];
    const ts0 = ts[0];
    const timeSuspectText = plan.timeSuspectCount && ts0
      ? '有 ' + plan.timeSuspectCount + ' 行与本机一笔 12:00 的账单只差时间（第 ' + ts0.row
        + ' 行 ' + ts0.date + (ts0.note ? ' · ' + ts0.note : '') + ' 现在是 ' + ts0.clock
        + '），可能是之前时间没看懂按 12:00 记的。若只想保留正确时间，请先在账单页删除那笔 12:00 的旧记录，再导入。'
      : '';

    // 判重报告：把「为什么点了导入没写进去」摊开说清楚（bea / Firefly III 的
    // already imported / possible duplicate / conflict 三态），别让用户对着 0 发愣。
    const dr = plan.duplicateReasons || {};
    const reasonBits = [];
    if (dr.id) reasonBits.push('按记录ID ' + dr.id + ' 笔');
    if (dr.tradeNo) reasonBits.push('按交易单号 ' + dr.tradeNo + ' 笔');
    if (dr.content) reasonBits.push('按内容相同 ' + dr.content + ' 笔');
    const dupReasonText = reasonBits.length
      ? '重复 ' + plan.duplicates + ' 笔：' + reasonBits.join('、') + '。' : '';
    const dupRows = (plan.duplicateRows || []).map(function (x) {
      return '第 ' + x.row + ' 行 · ' + x.date + ' · ' + (x.amount / 100).toFixed(2) + ' 元'
        + (x.note ? ' · ' + x.note : '') + ' · ' + x.reason;
    });
    const c0 = (plan.conflicts || [])[0];
    const conflictText = plan.conflictCount && c0
      ? '有 ' + plan.conflictCount + ' 行的「记录ID」与本机账单相同，但日期 / 金额 / 收支不一致'
        + '（第 ' + c0.row + ' 行：本机 ' + c0.oldDate + ' ' + c0.oldAmount + ' 元，文件 '
        + c0.newDate + ' ' + c0.newAmount + ' 元）。已跳过、不会覆盖已有账单；'
        + '若想按文件写入，请切换为「全部导入」。'
      : '';
    const possibleText = plan.possibleKept
      ? '有 ' + plan.possibleKept + ' 笔与已有账单内容相同，但本机对应条数已抵扣完，仍按新记录导入'
        + '（可能是同日多笔相同消费）。'
      : '';
    const zeroText = !plan.total && plan.duplicates
      ? '这份文件里 ' + plan.duplicates + ' 笔在本机账本中都能找到，去重后没有新增记录，'
        + '因此不会写入任何数据。这不是失败：在 Excel 里新增行后再导入，新增的行会被写入。'
      : '';

    this._importPlan = plan;
    this.setData({
      importSheet: true, importName: name || '账单.xlsx',
      importValid: plan.total,
      importDup: plan.duplicates,
      importInvalid: plan.invalid.length,
      importRange: plan.start ? plan.start + ' ~ ' + plan.end : '',
      importNewText: parts.join(' · '),
      importDefaultText: defaultText,
      importTimeText: timeText,
      importTimeSuspectText: timeSuspectText,
      importReviewText: reviewText,
      importBadText: plan.invalid.length
        ? '第 ' + plan.invalid[0].row + ' 行：' + plan.invalid[0].reason +
          (plan.invalid.length > 1 ? '（另有 ' + (plan.invalid.length - 1) + ' 行）' : '')
        : '',
      importSource: plan.sourceName || '通用表格',
      importHeader: (plan.skippedRows ? '已跳过前 ' + plan.skippedRows + ' 行说明，' : '')
        + '表头在第 ' + (plan.headerIndex + 1) + ' 行' + (plan.hasTradeNo ? '，按交易单号判重' : ''),
      importMapping: plan.mappingText || '',
      importDupReasonText: dupReasonText,
      importDupRows: dupRows,
      importDupRowCount: plan.duplicateRowCount || 0,
      importConflictText: conflictText,
      importPossibleText: possibleText,
      importZeroText: zeroText,
      importSkipped: plan.skippedNonFlow ? '不计收支 / 转账 ' + plan.skippedNonFlow + ' 行已跳过，不会虚增收支' : '',
      importRefund: plan.refundCount ? '退款 ' + plan.refundCount + ' 笔已跳过（不记成收入），需要记账请手动补' : '',
      pwdSheet: false, pwdSetSheet: false, ocrSheet: false,
      exportSheet: false, exportDone: false,
    });
  },
  closeImport() {
    this._importPlan = null;
    this._importRows = null;
    this._importDate1904 = false;
    this.setData({ importSheet: false, importDupOpen: false });
  },
  doImport() {
    const plan = this._importPlan;
    if (!plan || !plan.total) {
      // 按钮不再 disabled：0 笔时点一下必须给出明确结论和出路，
      // 否则用户的真实感受就是「点了导入没有任何反应」。
      const that = this;
      const dup = plan ? plan.duplicates : 0;
      wx.showModal({
        title: '没有新增记录',
        content: '这份文件里 ' + dup + ' 笔在本机账本中已存在，去重后没有需要写入的新账单，'
          + '所以没有改动任何数据。\n\n'
          + '· 想核对是不是误判：点「查看重复明细」。\n'
          + '· 想按文件内容重新写入一份：切换为「全部导入」。\n'
          + '· 想补记新账：在 Excel 里新增行后再导入，新增的行会被写入。',
        confirmText: '改为全部导入', cancelText: '知道了',
        success(res) { if (res.confirm) that.applyImportDupMode('off'); },
      });
      return;
    }
    let res;
    try {
      res = S.runCheckpoint('导入 Excel 账单', function () {
        // 新建实体失败会让后面的账单映射错位，必须整体回滚。
        // 同名实体（DUPLICATE）可以继续，toBills 会按名字映射到已存在的那一条。
        let bad = null;
        const noteAdd = function (r) {
          if (!r || r.ok || r.error === 'DUPLICATE') return;
          if (!bad) bad = r;
        };
        plan.newCategories.forEach(function (c) { noteAdd(S.addCategory({ name: c.name, type: c.type, icon: '类' })); });
        plan.newTags.forEach(function (t) { noteAdd(S.addTag({ name: t.name, type: t.type })); });
        plan.newAccounts.forEach(function (a) { noteAdd(S.addAccount({ name: a.name, type: 'other' })); });
        if (bad) {
          return { ok: false, error: bad.error || 'ENTITY_FAILED', message: bad.message || '新建分类 / 标签 / 账户失败' };
        }

        const ctx = {
          categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags(),
        };
        const rules = S.getRules();
        const hits = {};
        const payloads = EB.toBills(plan.records, ctx).map(function (p) {
          // 导入时规则只补标签与备注改名，不覆盖表格里映射好的分类 / 账户。
          const r = RU.applyRules({
            type: p.type, note: p.note, category_id: p.category_id,
            account_id: p.account_id, tags: p.tags,
          }, rules, ctx, { allowCategory: false, allowAccount: false });
          if (r.matched) hits[r.matched.id] = (hits[r.matched.id] || 0) + 1;
          return Object.assign({}, p, { tags: r.draft.tags, note: r.draft.note });
        });
        if (Object.keys(hits).length) S.setRules(RU.bumpHits(rules, hits));
        // 检查点已经是这次导入的唯一撤销记录，addBills 不再重复记一条增量日志。
        return S.addBills(payloads, { undo: false });
      });
    } catch (e) {
      // runCheckpoint 内部会先尝试回滚；这里兜住回滚之后仍可能冒出的异常，不能静默。
      this._importPlan = null;
      this.setData({ importSheet: false });
      wx.showModal({
        title: '导入中断',
        content: '写入时出错：' + String((e && e.message) || e)
          + '\n\n已尝试恢复到导入前的账本，请到「账单」核对。',
        showCancel: false,
      });
      this.refresh();
      return;
    }
    if (!res || !res.ok) {
      this._importPlan = null;
      this.setData({ importSheet: false });
      wx.showModal({
        title: '导入失败',
        content: (res && res.message ? res.message + '\n\n' : '')
          + (res && res.rolledBack ? '已恢复到导入前的账本。' : '回滚未完成；可到「我的 → 撤销上一步」再试一次恢复导入前的账本。'),
        showCancel: false,
      });
      this.refresh();
      return;
    }
    this._importPlan = null;
    this.setData({ importSheet: false });
    this.refresh();
    const check = H.checkIntegrity({
      bills: S.getBills(), categories: S.getCategories(), tags: S.getTags(),
      accounts: S.getAccounts(), budgets: S.getBudgets(),
    });
    wx.showToast({
      title: check.ok
        ? (res.count ? '已导入 ' + res.count + ' 笔' : '没有可写入的记录')
        : '已导入，自检发现 ' + check.issueCount + ' 处异常',
      icon: 'none',
    });
  },

  // ---- 清空保护密码 ----
  openPwdSet() {
    this.setData({
      pwdSetSheet: true, pwdSheet: false, ocrSheet: false,
      pwdMode: S.hasClearPassword() ? 'change' : 'set',
      pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '',
      pwdOldLen: 0, pwdNewLen: 0, pwdConfirmLen: 0, pwdFocus: '',
    });
  },
  closePwdSet() { this.setData({ pwdSetSheet: false, pwdFocus: '' }); },
  // 密码框：原生输入层在聚焦期间不绘制掩码圆点（失焦、切回 WebView 后才出现），
  // 所以输入框整层透明、只当键盘入口，圆点与光标全由 WXML 自绘（见 app.wxss 的 .pwd-box）。
  // 这里的后缀位数既喂给「已输入 N 位」，也喂给自绘圆点的个数。
  onPwdFocus(e) { this.setData({ pwdFocus: (e.currentTarget.dataset || {}).field || '' }); },
  onPwdBlur() { this.setData({ pwdFocus: '' }); },
  onPwdOld(e) { this.setData({ pwdOld: e.detail.value, pwdOldLen: (e.detail.value || '').length, pwdSetError: '' }); },
  onPwdNew(e) { this.setData({ pwdNew: e.detail.value, pwdNewLen: (e.detail.value || '').length, pwdSetError: '' }); },
  onPwdConfirm(e) { this.setData({ pwdConfirm: e.detail.value, pwdConfirmLen: (e.detail.value || '').length, pwdSetError: '' }); },
  savePwd() {
    const d = this.data;
    if (d.pwdMode === 'change' && !S.verifyClearPassword(d.pwdOld || '')) {
      this.setData({ pwdSetError: '原密码不正确' }); return;
    }
    const p = String(d.pwdNew || '');
    if (p.length < 4 || p.length > 32) { this.setData({ pwdSetError: '密码需 4–32 位' }); return; }
    if (p !== String(d.pwdConfirm || '')) { this.setData({ pwdSetError: '两次输入不一致' }); return; }
    S.setClearPassword(p);
    this.setData({
      pwdSetSheet: false, pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '',
      pwdOldLen: 0, pwdNewLen: 0, pwdConfirmLen: 0, pwdFocus: '',
    });
    this.refresh();
    wx.showToast({ title: d.pwdMode === 'change' ? '密码已修改' : '密码已设置', icon: 'none' });
  },
  removePwd() {
    if (!S.verifyClearPassword(this.data.pwdOld || '')) {
      this.setData({ pwdSetError: '原密码不正确' }); return;
    }
    S.clearClearPassword();
    this.setData({
      pwdSetSheet: false, pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '',
      pwdOldLen: 0, pwdNewLen: 0, pwdConfirmLen: 0, pwdFocus: '',
    });
    this.refresh();
    wx.showToast({ title: '已关闭密码保护', icon: 'none' });
  },

  closePwdSheet() { this.setData({ pwdSheet: false, pwdInput: '', pwdLen: 0, pwdError: '', pwdFocus: '' }); },
  onPwdInput(e) { this.setData({ pwdInput: e.detail.value, pwdLen: (e.detail.value || '').length, pwdError: '' }); },
  submitPwd() {
    const that = this;
    if (!S.verifyClearPassword(this.data.pwdInput || '')) {
      this.setData({ pwdError: '密码不正确，请重试', pwdInput: '', pwdLen: 0 });
      return;
    }
    this.setData({ pwdSheet: false, pwdInput: '', pwdLen: 0, pwdError: '', pwdFocus: '' });
    wx.showModal({
      title: '清空全部数据？',
      content: '密码校验通过。账单、分类、标签、账户和预算都会恢复成初始状态，密码本身会保留。清空后可在「数据健康 → 撤销上一步」恢复。',
      confirmText: '清空', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        const out = S.resetAll();
        if (!out || !out.ok) { wx.showToast({ title: (out && out.message) || '清空失败，请重试', icon: 'none' }); return; }
        that.refresh();
        wx.showToast({ title: '已清空', icon: 'none' });
      },
    });
  },

  clearAll() {
    const that = this;
    if (!S.hasClearPassword()) {
      wx.showModal({
        title: '先设置清空密码',
        content: '为防止误删，清空全部数据需要先设置一个密码。设置后只有输入正确密码才能清空。',
        confirmText: '去设置',
        success(res) { if (res.confirm) that.openPwdSet(); },
      });
      return;
    }
    this.setData({ pwdSheet: true, pwdInput: '', pwdLen: 0, pwdError: '', pwdFocus: '', ocrSheet: false, pwdSetSheet: false });
  },
}));
