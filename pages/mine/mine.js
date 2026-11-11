const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const DEMO = require('../../utils/demo');
const EB = require('../../utils/excel-bills');
const XLSX = require('../../utils/xlsx');

const PATHS = {
  accounts: '/pages/accounts/accounts',
  categories: '/pages/categories/categories',
  tags: '/pages/tags/tags',
  budget: '/pages/budget/budget',
  ocr: '/pages/ocr/ocr',
  about: '/pages/about/about',
};

Page(KB.withKeyboard({
  data: {
    totalText: '0.00', accountCount: 0, billCount: 0, categoryCount: 0, tagCount: 0,
    budgetText: '未设置', ocrStatus: '未配置', ocrEndpoint: '', ocrSheet: false,
    hasPwd: false,
    // 校验密码（清空前）
    pwdSheet: false, pwdInput: '', pwdError: '',
    // 设置 / 修改密码
    pwdSetSheet: false, pwdMode: 'set',
    pwdOld: '', pwdNew: '', pwdConfirm: '', pwdSetError: '',
    // 导出 / 导入 Excel
    exportSheet: false, exportRange: '3m', exportCount: 0, exportRangeText: '', exporting: false,
    exportRanges: EB.RANGES,
    importSheet: false, importName: '', importValid: 0, importDup: 0, importInvalid: 0,
    importRange: '', importNewText: '', importBadText: '',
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
      tagCountText: S.getTags('expense').length + ' 支出 / ' + S.getTags('income').length + ' 收入',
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

  // ---- Excel 导出：按时间段生成 .xlsx，再交给微信发送 / 打开 ----
  openExportExcel() {
    this.setData({
      exportSheet: true, exporting: false,
      pwdSheet: false, pwdSetSheet: false, ocrSheet: false, importSheet: false,
    });
    this.refreshExportCount();
  },
  closeExport() { this.setData({ exportSheet: false }); },
  pickExportRange(e) {
    this.setData({ exportRange: e.currentTarget.dataset.key });
    this.refreshExportCount();
  },
  refreshExportCount() {
    const start = EB.rangeStart(this.data.exportRange);
    const count = S.getBills().filter(function (b) { return EB.inRange(b, start); }).length;
    this.setData({
      exportCount: count,
      exportRangeText: start ? start + ' 起' : '全部时间',
    });
  },
  doExport() {
    if (this.data.exporting || !this.data.exportCount) return;
    const that = this;
    const range = this.data.exportRange;
    const start = EB.rangeStart(range);
    this.setData({ exporting: true });
    let filePath = '';
    let name = '';
    try {
      const bytes = EB.buildWorkbook(S.getBills(), {
        categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags(),
      }, { start: start });
      name = '分厘账单_' + EB.rangeLabel(range).replace(/\s+/g, '') + '_' + F.today().replace(/-/g, '') + '.xlsx';
      filePath = wx.env.USER_DATA_PATH + '/' + name;
      wx.getFileSystemManager().writeFileSync(filePath, bytes.buffer);
    } catch (err) {
      this.setData({ exporting: false });
      wx.showModal({ title: '导出失败', content: String((err && err.message) || err), showCancel: false });
      return;
    }
    this.setData({ exporting: false, exportSheet: false });
    wx.showModal({
      title: '文件已生成',
      content: name + '\n共 ' + this.data.exportCount + ' 笔。发给「文件传输助手」保存，换手机后导入这个文件即可。',
      confirmText: '发送到聊天',
      cancelText: '本机打开',
      success(res) {
        if (res.confirm) that.shareFile(filePath, name);
        else that.previewFile(filePath);
      },
    });
  },
  shareFile(filePath, fileName) {
    const that = this;
    if (typeof wx.shareFileMessage !== 'function') { this.previewFile(filePath); return; }
    wx.shareFileMessage({
      filePath: filePath,
      fileName: fileName,
      fail() {
        wx.showModal({
          title: '没有发送出去', content: '可以先在本机打开，再用右上角「···」转发或保存。',
          confirmText: '打开文件',
          success(r) { if (r.confirm) that.previewFile(filePath); },
        });
      },
    });
  },
  previewFile(filePath) {
    wx.openDocument({
      filePath: filePath, fileType: 'xlsx', showMenu: true,
      fail() { wx.showToast({ title: '打不开，装个 Excel 或 WPS 再试', icon: 'none' }); },
    });
  },

  // ---- Excel 导入：选聊天文件 → 预览 → 追加写入 ----
  importExcel() {
    const that = this;
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['xlsx'],
      success(res) {
        const f = res.tempFiles && res.tempFiles[0];
        if (!f) return;
        that.loadImportFile(f.path, f.name || '账单.xlsx');
      },
      fail(err) {
        if (err && /cancel/i.test(String(err.errMsg || ''))) return;
        wx.showToast({ title: '没选到文件', icon: 'none' });
      },
    });
  },
  loadImportFile(path, name) {
    let buffer;
    try {
      buffer = wx.getFileSystemManager().readFileSync(path);
    } catch (e) {
      wx.showModal({ title: '读不到文件', content: '请确认它是 .xlsx，且没有被其他应用占用。', showCancel: false });
      return;
    }
    let plan;
    try {
      const book = XLSX.readXlsx(buffer);
      plan = EB.planImport(book.rows, {
        categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags(), bills: S.getBills(),
      });
    } catch (e) {
      wx.showModal({
        title: '解析失败',
        content: String((e && e.message) || e) + '\n\n只支持 .xlsx；如果是 .xls 或 .csv，请先用 Excel 另存为 .xlsx。',
        showCancel: false,
      });
      return;
    }
    if (!plan.ok) {
      wx.showModal({ title: '表格对不上', content: plan.message, showCancel: false });
      return;
    }
    const parts = [];
    if (plan.newCategories.length) parts.push('分类 ' + plan.newCategories.length);
    if (plan.newTags.length) parts.push('标签 ' + plan.newTags.length);
    if (plan.newAccounts.length) parts.push('账户 ' + plan.newAccounts.length);

    this._importPlan = plan;
    this.setData({
      importSheet: true, importName: name || '账单.xlsx',
      importValid: plan.total,
      importDup: plan.duplicates,
      importInvalid: plan.invalid.length,
      importRange: plan.start ? plan.start + ' ~ ' + plan.end : '',
      importNewText: parts.join(' · '),
      importBadText: plan.invalid.length
        ? '第 ' + plan.invalid[0].row + ' 行：' + plan.invalid[0].reason +
          (plan.invalid.length > 1 ? '（另有 ' + (plan.invalid.length - 1) + ' 行）' : '')
        : '',
      pwdSheet: false, pwdSetSheet: false, ocrSheet: false, exportSheet: false,
    });
  },
  closeImport() {
    this._importPlan = null;
    this.setData({ importSheet: false });
  },
  doImport() {
    const plan = this._importPlan;
    if (!plan || !plan.total) return;
    plan.newCategories.forEach(function (c) { S.addCategory({ name: c.name, type: c.type, icon: '📦' }); });
    plan.newTags.forEach(function (t) { S.addTag({ name: t.name, type: t.type }); });
    plan.newAccounts.forEach(function (a) { S.addAccount({ name: a.name, type: 'other' }); });

    const payloads = EB.toBills(plan.records, {
      categories: S.getCategories(), accounts: S.getAccounts(), tags: S.getTags(),
    });
    const res = S.addBills(payloads);
    this._importPlan = null;
    this.setData({ importSheet: false });
    this.refresh();
    wx.showToast({ title: res.count ? '已导入 ' + res.count + ' 笔' : '没有可写入的记录', icon: 'none' });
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
}));
