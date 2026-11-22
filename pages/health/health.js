const S = require('../../utils/store');
const H = require('../../utils/health');
const B = require('../../utils/beancount');
const I = require('../../utils/identity');
const F = require('../../utils/format');
const EF = require('../../utils/export-files');

const ROW_DEFS = [
  ['bills', '账单'], ['categories', '分类'], ['tags', '标签'], ['accounts', '账户'],
  ['budgets', '预算'], ['rules', '自动分类规则'], ['templates', '常用模板'],
  ['recurring', '周期账单'], ['undo', '撤销日志'], ['meta', '设置与元数据'],
];
// store 的 getter 都是不依赖 this 的纯读取，直接复用，页面不接触内部 read()。
const GETTERS = {
  bills: S.getBills, categories: S.getCategories, tags: S.getTags,
  accounts: S.getAccounts, budgets: S.getBudgets,
  rules: S.getRules, templates: S.getTemplates, recurring: S.getRecurring,
  undo: S.getUndo, meta: S.getMeta,
};

Page({
  data: {
    usagePct: 0, usageTotal: '', usageLimit: '', usageLevel: 'ok', usageAdvice: '', usageRows: [],
    archiveRows: [], archiveTotal: '',
    integrityOk: true, integrityChecked: 0, integrityMessage: '', integrityIssues: [], integrityIssueCount: 0,
    integrityArchivedText: '',
    // 1.7：只有「连当时的名字都没有」的真孤儿才提供批量修复
    orphanAvailable: false, orphanText: '', orphanSummary: '',
    repairSheet: false, repairCanSubmit: false, repairPreviewRows: [],
    repairNeedExpense: false, repairNeedIncome: false, repairNeedAccount: false,
    repairTagCount: 0,
    repairExpenseOptions: [], repairIncomeOptions: [], repairAccountOptions: [],
    repairExpenseCatId: '', repairIncomeCatId: '', repairAccountId: '',
    // 1.7：本机导出文件看板（BeeCount B 类磁盘孤儿）
    exportFileAvailable: false, exportFileCount: 0, exportFileTotal: '0 B',
    exportFileRows: [], exportFileNote: '',
    undoAvailable: false, undoLabel: '', undoCount: 0,
    textFormat: 'beancount', textSummary: '',
  },

  onLoad() { this.refresh(); },
  onShow() { this.refresh(); },
  onAccountSwitch() { this.refresh(); },

  ctx() {
    return {
      bills: S.getBills(), categories: S.getCategories(), tags: S.getTags(),
      accounts: S.getAccounts(), budgets: S.getBudgets(), recurring: S.getRecurring(),
    };
  },

  buildText() {
    const c = this.ctx();
    const check = H.checkIntegrity(c);
    return B.build(c.bills, c, { format: this.data.textFormat, integrity: check });
  },

  refresh() {
    const c = this.ctx();
    const entries = ROW_DEFS.map(function (p) {
      return { key: S.K[p[0]], label: p[1], value: GETTERS[p[0]]() };
    });
    const u = H.usage(entries);
    const a = H.archiveUsage(I.list(), S.readArchive, I.activeId());
    const check = H.checkIntegrity(c);
    const plan = H.orphanPlan(c);
    const undo = S.undoInfo();
    const txt = B.build(c.bills, c, { format: this.data.textFormat, integrity: check });

    this.setData({
      usagePct: u.pct, usageTotal: u.totalText, usageLimit: u.limitText,
      usageLevel: u.level, usageAdvice: u.advice,
      usageRows: u.rows.map(function (r) { return Object.assign({}, r, { hasCount: r.count !== null }); }),
      archiveRows: a.rows, archiveTotal: H.formatBytes(a.total),
      integrityOk: check.ok, integrityChecked: check.checked,
      integrityMessage: check.message,
      // 页面只展示前 8 条，但总数必须用真实 issueCount，否则提示会少报。
      integrityIssueCount: check.issueCount,
      integrityIssues: check.issues.slice(0, 8).map(function (i, n) {
        return { id: 'issue_' + n, date: i.date || '—', detail: i.detail || i.kind, note: i.note || '' };
      }),
      // 已归档（分类/标签删了但账单留着当时的名字）单独说一句，不算异常。
      integrityArchivedText: check.archivedCount
        ? '另有 ' + check.archivedCount + ' 处引用已归档：'
          + ['ARCHIVED_CATEGORY', 'ARCHIVED_TAG', 'ARCHIVED_ACCOUNT'].map(function (k) {
            return check.archivedCounts[k] ? (k === 'ARCHIVED_CATEGORY' ? '分类 ' : (k === 'ARCHIVED_TAG' ? '标签 ' : '账户 ')) + check.archivedCounts[k] : '';
          }).filter(Boolean).join(' · ')
          + '。这些账单仍按当时的名字显示与导出。'
        : '',
      orphanAvailable: plan.available, orphanText: plan.message, orphanSummary: plan.summary,
      repairNeedExpense: plan.expenseCount > 0, repairNeedIncome: plan.incomeCount > 0,
      repairNeedAccount: plan.accountCount > 0, repairTagCount: plan.tagCount,
      undoAvailable: undo.available, undoLabel: undo.label, undoCount: undo.count,
      textSummary: '将生成 ' + txt.entries + ' 条分录'
        + (txt.unknownAccounts ? '，' + txt.unknownAccounts + ' 笔缺账户退到 Assets:Unknown' : '')
        + (txt.skipped.length ? '，跳过 ' + txt.skipped.length + ' 笔异常' : ''),
    });
    this.updateRepairForm(plan);
    this.refreshExportFiles();
  },

  runCheck() {
    this.refresh();
    wx.showToast({ title: this.data.integrityOk ? '检查完成，未发现异常' : '发现 ' + this.data.integrityIssueCount + ' 处异常', icon: 'none' });
  },

  // ---- 1.7：真孤儿批量修复 ----
  repairOptions(list, type, selected) {
    return (list || []).filter(function (x) {
      if (!x || !x.id) return false;
      if (!type) return true;
      return (x.type === 'income' ? 'income' : 'expense') === type;
    }).map(function (x) {
      return { id: x.id, name: x.name || '未命名', selected: x.id === selected };
    });
  },

  updateRepairForm(plan) {
    const c = this.ctx();
    const p = plan || H.orphanPlan(c);
    const d = this.data;
    const exp = this.repairOptions(c.categories, 'expense', d.repairExpenseCatId);
    const inc = this.repairOptions(c.categories, 'income', d.repairIncomeCatId);
    const acc = this.repairOptions(c.accounts, '', d.repairAccountId);
    const picked = function (list, id) {
      const hit = (list || []).find(function (x) { return x.id === id; });
      return hit ? hit.name : '';
    };
    const rows = [];
    if (p.expenseCount) rows.push({ key: 'e', text: '支出 ' + p.expenseCount + ' 笔 → ' + (picked(exp, d.repairExpenseCatId) || '（待选支出分类）') });
    if (p.incomeCount) rows.push({ key: 'i', text: '收入 ' + p.incomeCount + ' 笔 → ' + (picked(inc, d.repairIncomeCatId) || '（待选收入分类）') });
    if (p.accountCount) rows.push({ key: 'a', text: '账户 ' + p.accountCount + ' 处 → ' + (picked(acc, d.repairAccountId) || '（待选账户）') });
    if (p.tagCount) rows.push({ key: 't', text: '摘掉 ' + p.tagCount + ' 处没有名字的失效标签引用' });
    const pickedAny = !!(d.repairExpenseCatId || d.repairIncomeCatId || d.repairAccountId);
    const onlyTags = !p.categoryCount && !p.accountCount && p.tagCount > 0;
    // 有分类 / 账户孤儿时必须至少选一个目标才允许提交；只有标签孤儿时无需选择。
    const can = !!(p.total && (pickedAny || onlyTags));
    this.setData({
      repairExpenseOptions: exp, repairIncomeOptions: inc, repairAccountOptions: acc,
      repairPreviewRows: rows, repairCanSubmit: can,
    });
  },

  openRepairSheet() {
    if (!this.data.orphanAvailable) {
      wx.showToast({ title: '当前没有需要修复的失效引用', icon: 'none' });
      return;
    }
    this.updateRepairForm();
    this.setData({ repairSheet: true });
  },
  closeRepairSheet() { this.setData({ repairSheet: false }); },
  pickRepairExpense(e) {
    this.setData({ repairExpenseCatId: e.currentTarget.dataset.id || '' });
    this.updateRepairForm();
  },
  pickRepairIncome(e) {
    this.setData({ repairIncomeCatId: e.currentTarget.dataset.id || '' });
    this.updateRepairForm();
  },
  pickRepairAccount(e) {
    this.setData({ repairAccountId: e.currentTarget.dataset.id || '' });
    this.updateRepairForm();
  },
  confirmRepair() {
    const d = this.data;
    if (!d.repairCanSubmit) {
      wx.showToast({ title: '先选择要改到的分类 / 账户', icon: 'none' });
      return;
    }
    const that = this;
    const lines = d.repairPreviewRows.map(function (r) { return r.text; }).join('；');
    wx.showModal({
      title: '批量修复失效引用？',
      content: '将按你选的目标处理：' + lines + '。\n\n只改「连当时的名字都没有」的真孤儿；'
        + '已归档的历史名字、金额、日期、备注、转账配对都不动。摘掉的标签本来就没有名字，不会丢历史信息。'
        + '未选目标的类别会跳过，可以再修一次。\n\n'
        + '操作前会自动存一份检查点，可在「撤销上一步」整体回退。建议先导出一份备份。',
      confirmText: '确认修复', confirmColor: '#0B4F31',
      success(r) {
        if (!r.confirm) return;
        const res = S.repairOrphans({
          expenseCategoryId: d.repairExpenseCatId,
          incomeCategoryId: d.repairIncomeCatId,
          accountId: d.repairAccountId,
          dropOrphanTags: true,
        });
        if (!res.ok) { wx.showToast({ title: res.message || '修复失败', icon: 'none' }); return; }
        that.setData({
          repairSheet: false,
          repairExpenseCatId: '', repairIncomeCatId: '', repairAccountId: '',
        });
        that.refresh();
        wx.showToast({ title: '已修复 ' + res.data.total + ' 处，可撤销回退', icon: 'none' });
      },
    });
  },

  goRefsHelp() { wx.navigateTo({ url: '/pages/guide/guide?key=refs' }); },

  // ---- 1.7：本机导出文件看板与清理 ----
  fileManager() {
    try { return typeof wx.getFileSystemManager === 'function' ? wx.getFileSystemManager() : null; }
    catch (e) { return null; }
  },
  filePathBase() { return (wx.env && wx.env.USER_DATA_PATH) || ''; },
  refreshExportFiles() {
    const info = EF.scan(this.fileManager(), this.filePathBase());
    this._exportFiles = info.files;
    this.setData({
      exportFileAvailable: info.available,
      exportFileCount: info.count,
      exportFileTotal: info.totalText,
      exportFileRows: info.files.slice(0, 5),
      exportFileNote: info.error || (info.count
        ? '只列出本小程序生成的导出文件；撤销检查点、头像与截图都不会动。'
        : '还没有生成过导出文件。导出的 Excel / 纯文本账本会存在本机，攒多了可以在这里清理。'),
    });
  },
  cleanExportFiles() {
    const files = this._exportFiles || [];
    if (!files.length) { wx.showToast({ title: '没有可清理的导出文件', icon: 'none' }); return; }
    const that = this;
    wx.showModal({
      title: '清理本机导出文件？',
      content: '将删除 ' + files.length + ' 个导出文件，释放 ' + this.data.exportFileTotal + '。'
        + '只删「分厘账单_*.xlsx」与「分厘账本_*.txt」；撤销检查点、头像、截图与账本数据都不动。\n\n'
        + '刚生成还没发送 / 保存的文件也会被删掉，建议先发送再清理。',
      confirmText: '清理', confirmColor: '#CF4327',
      success(r) {
        if (!r.confirm) return;
        const out = EF.remove(that.fileManager(), that.filePathBase(), files);
        that.refreshExportFiles();
        wx.showToast({
          title: out.unsupported ? '此环境不支持清理'
            : ('已清理 ' + out.removed + ' 个' + (out.failed ? '，' + out.failed + ' 个失败' : '')),
          icon: 'none',
        });
      },
    });
  },

  doUndo() {
    const res = S.undoLast();
    if (!res.ok) { wx.showToast({ title: res.message || '撤销失败', icon: 'none' }); return; }
    this.refresh();
    wx.showToast({ title: '已撤销：' + (res.label || '上一步'), icon: 'none' });
  },

  pickFormat(e) {
    this.setData({ textFormat: e.currentTarget.dataset.format || 'beancount' });
    this.refresh();
  },

  copyText() {
    const text = this.buildText().text;
    wx.setClipboardData({
      data: text,
      success() {
        wx.showModal({
          title: '已复制纯文本账本',
          content: '共 ' + text.length + ' 个字符。粘贴到备忘录、笔记或 .txt 文件里保存即可，能直接被 Beancount / ledger 工具读取。',
          showCancel: false, confirmText: '知道了',
        });
      },
      fail() { wx.showToast({ title: '复制失败，请重试', icon: 'none' }); },
    });
  },

  saveText() {
    const txt = this.buildText();
    const name = '分厘账本_' + this.data.textFormat + '_' + F.today().replace(/-/g, '') + '.txt';
    const filePath = wx.env.USER_DATA_PATH + '/' + name;
    try {
      wx.getFileSystemManager().writeFileSync(filePath, txt.text, 'utf8');
    } catch (e) {
      wx.showToast({ title: '生成文件失败，请改用复制', icon: 'none' });
      return;
    }
    this.refreshExportFiles();
    if (typeof wx.shareFileMessage === 'function') {
      wx.shareFileMessage({
        filePath: filePath, fileName: name,
        fail() { wx.showToast({ title: '没发出去，可改用复制', icon: 'none' }); },
      });
    } else {
      wx.showToast({ title: '已存到本机，可改用复制', icon: 'none' });
    }
  },
});
