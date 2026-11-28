const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const I = require('../../utils/identity');
const H = require('../../utils/health');
const RC = require('../../utils/recurring');
const T = require('../../utils/transfer');
const M = require('../../utils/app-modes');

const PATHS = {
  accounts: '/pages/accounts/accounts',
  categories: '/pages/categories/categories',
  tags: '/pages/tags/tags',
  budget: '/pages/budget/budget',
  ocr: '/pages/ocr/ocr',
  about: '/pages/about/about',
  rules: '/pages/rules/rules',
  recurring: '/pages/recurring/recurring',
  transfer: '/pages/transfer/transfer',
  guide: '/pages/guide/guide',
  opLog: '/pages/op-log/op-log',
  data: '/pages/data-management/data-management',
};

// 管理页只做入口聚合：备份恢复、导入导出、清理这些"动数据"的动作全部收在
// pages/data-management（独立二级页，与工量本数据管理页同构），本页不碰账本数据。
Page(KB.withKeyboard({
  data: {
    totalText: '0.00', accountCount: 0, billCount: 0, categoryCount: 0, tagCount: 0,
    budgetText: '未设置', ocrStatus: '未配置', ocrEndpoint: '', ocrSheet: false,
    healthText: '查看', dueCount: 0, transferCount: 0,
    // 本机身份：guest / logged / switching 三态，全部只存本机 Storage
    idState: 'guest', idLogged: false, idNick: '', idCode: '', idAvatar: '',
    idBillCount: 0, idGuestCount: 0, idList: [], idHasProfiles: false,
    loginSheet: false, loginMode: 'create', draftNick: '', draftAvatar: '', draftError: '',
    switchSheet: false,
  },

  onLoad() {
    // 工量本用户从「我的」顺手点了底下的原生 tabBar（那是简账本的导航）：
    // 这不是切换账本的意思，直接送回工量本自己的「管理」，也不再读简账本数据。
    if (M.leaveForWorklog('/pages/mine/mine', this)) return;
    this.refresh();
  },
  onShow() {
    if (M.leaveForWorklog('/pages/mine/mine', this)) return;
    this.refresh();
  },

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
    this.setData({ switchSheet: false, loginSheet: false, ocrSheet: false });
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
      healthText: check.ok ? '正常' : (check.issueCount + ' 处待核对'),
      dueCount: dueCount, transferCount: T.groupPairs(bills).length,
    });
    this.refreshIdentity();
  },

  goRules() { wx.navigateTo({ url: PATHS.rules }); },
  goRecurring() { wx.navigateTo({ url: PATHS.recurring }); },
  goTransfer() { wx.navigateTo({ url: PATHS.transfer }); },
  // 使用说明：从头看，或带着某一节进来直接展开
  goGuide(e) {
    const key = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) || '';
    wx.navigateTo({ url: PATHS.guide + (key ? '?key=' + key : '') });
  },

  goAccounts() { wx.navigateTo({ url: PATHS.accounts }); },
  goCategories() { wx.navigateTo({ url: PATHS.categories }); },
  goTags() { wx.navigateTo({ url: PATHS.tags }); },
  goBudget() { wx.navigateTo({ url: PATHS.budget }); },
  goOcr() { wx.navigateTo({ url: PATHS.ocr }); },
  goAbout() { wx.navigateTo({ url: PATHS.about }); },
  goOpLog() { wx.navigateTo({ url: PATHS.opLog }); },
  // 数据管理：备份恢复、导入导出、健康检查、清理全部收在那个独立页里
  goDataManagement() { wx.navigateTo({ url: PATHS.data }); },

  openOcrConfig() { this.setData({ ocrSheet: true }); },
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
}));
