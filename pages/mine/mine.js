const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const DEMO = require('../../utils/demo');

const PATHS = {
  accounts: '/pages/accounts/accounts',
  categories: '/pages/categories/categories',
  tags: '/pages/tags/tags',
  budget: '/pages/budget/budget',
  ocr: '/pages/ocr/ocr',
  about: '/pages/about/about',
};

Page({
  data: {
    totalText: '0.00', accountCount: 0, billCount: 0, categoryCount: 0, tagCount: 0,
    budgetText: '未设置', ocrStatus: '未配置', ocrEndpoint: '', ocrSheet: false,
    hasPwd: false,
    // 校验密码（清空前）
    pwdSheet: false, pwdInput: '', pwdError: '',
    // 设置 / 修改密码
    pwdSetSheet: false, pwdMode: 'set',
    pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '',
  },

  onLoad() { this.refresh(); },
  onShow() { this.refresh(); },

  refresh() {
    const bills = S.getBills(), accounts = S.getAccounts();
    const balances = A.accountBalances(accounts, bills);
    let total = 0;
    balances.forEach(function (a) { total += a.balance; });
    const budget = S.getBudget(F.thisMonth());
    const meta = S.getMeta();
    this.setData({
      totalText: F.money(total),
      accountCount: accounts.length,
      billCount: bills.length,
      categoryCount: S.getCategories().length,
      tagCount: S.getTags().length,
      budgetText: budget.total_budget ? F.money(budget.total_budget) + ' / 月' : '未设置',
      ocrStatus: meta.ocr_endpoint ? '已配置' : '未配置',
      ocrEndpoint: meta.ocr_endpoint || '',
      hasPwd: S.hasClearPassword(),
    });
  },

  goAccounts() { wx.navigateTo({ url: PATHS.accounts }); },
  goCategories() { wx.navigateTo({ url: PATHS.categories }); },
  goTags() { wx.navigateTo({ url: PATHS.tags }); },
  goBudget() { wx.navigateTo({ url: PATHS.budget }); },
  goOcr() { wx.navigateTo({ url: PATHS.ocr }); },
  goAbout() { wx.navigateTo({ url: PATHS.about }); },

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
      S.applySeed(DEMO.buildDemo());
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
    const json = S.exportAll();
    wx.setClipboardData({
      data: json,
      success() {
        wx.showModal({
          title: '备份已复制', content: 'JSON 已经放进剪贴板，粘贴到备忘录或文件里保存。共 ' + json.length + ' 个字符。',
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

  // ---- 清空保护密码 ----
  openPwdSet() {
    this.setData({
      pwdSetSheet: true, pwdSheet: false, ocrSheet: false,
      pwdMode: S.hasClearPassword() ? 'change' : 'set',
      pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '',
    });
  },
  closePwdSet() { this.setData({ pwdSetSheet: false }); },
  onPwdOld(e) { this.setData({ pwdOld: e.detail.value, pwdSetError: '' }); },
  onPwdNew(e) { this.setData({ pwdNew: e.detail.value, pwdSetError: '' }); },
  onPwdConfirm(e) { this.setData({ pwdConfirm: e.detail.value, pwdSetError: '' }); },
  savePwd() {
    const d = this.data;
    if (d.pwdMode === 'change' && !S.verifyClearPassword(d.pwdOld || '')) {
      this.setData({ pwdSetError: '原密码不正确' }); return;
    }
    const p = String(d.pwdNew || '');
    if (p.length < 4 || p.length > 32) { this.setData({ pwdSetError: '密码需 4–32 位' }); return; }
    if (p !== String(d.pwdConfirm || '')) { this.setData({ pwdSetError: '两次输入不一致' }); return; }
    S.setClearPassword(p);
    this.setData({ pwdSetSheet: false, pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '' });
    this.refresh();
    wx.showToast({ title: d.pwdMode === 'change' ? '密码已修改' : '密码已设置', icon: 'none' });
  },
  removePwd() {
    if (!S.verifyClearPassword(this.data.pwdOld || '')) {
      this.setData({ pwdSetError: '原密码不正确' }); return;
    }
    S.clearClearPassword();
    this.setData({ pwdSetSheet: false, pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '' });
    this.refresh();
    wx.showToast({ title: '已关闭密码保护', icon: 'none' });
  },

  closePwdSheet() { this.setData({ pwdSheet: false, pwdInput: '', pwdError: '' }); },
  onPwdInput(e) { this.setData({ pwdInput: e.detail.value, pwdError: '' }); },
  submitPwd() {
    const that = this;
    if (!S.verifyClearPassword(this.data.pwdInput || '')) {
      this.setData({ pwdError: '密码不正确，请重试', pwdInput: '' });
      return;
    }
    this.setData({ pwdSheet: false, pwdInput: '', pwdError: '' });
    wx.showModal({
      title: '清空全部数据？',
      content: '密码校验通过。账单、分类、标签、账户和预算都会恢复成初始状态，不能撤销。',
      confirmText: '清空', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        S.resetAll();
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
    this.setData({ pwdSheet: true, pwdInput: '', pwdError: '', ocrSheet: false, pwdSetSheet: false });
  },
});
