const F = require('../../utils/format');
const S = require('../../utils/store');
const DEMO = require('../../utils/demo');
const EB = require('../../utils/excel-bills');
const XLSX = require('../../utils/xlsx');
const H = require('../../utils/health');
const I = require('../../utils/identity');
const LOG = require('../../utils/op-log');
const LB = require('../../utils/ledger-backup');
const EF = require('../../utils/export-files');
const RU = require('../../utils/rules');
const M = require('../../utils/app-modes');
const KB = require('../../utils/keyboard');

const scopeOf = S.scopeOf;

// 导入方式的文案表：合并 / 新建账本两套说辞差得远，集中放一处，
// 免得改了一处忘了另一处，出现「按钮写合并、弹窗说新建」。
const MODE_NOTE = {
  merge: '把表格里的记录写进当前账本：按记录ID / 交易单号判重，已存在的不再写第二遍。',
  newBook: '按表格里的记录另建一本账：新建一个本机账本装这些数据，当前账本一条不动。',
};
const COMMIT_LABEL = {
  merge: '添加进当前账本',
  newBook: '新建账本并写入',
};

// 占用面板里每类文件的删除确认文案：删之前必须把「删了什么、后果是什么」说清楚
const USAGE_DELETE = {
  log: {
    title: '清空操作日志？',
    confirmText: '清空日志',
    content(g) {
      return '将删除本机上的 ' + g.files + ' 条操作记录（' + g.sizeText + '）。\n\n'
        + '只删操作记录，不影响账单与基础资料。此操作不可撤销。';
    },
  },
  backup: {
    title: '删除全部备份文件？',
    confirmText: '全部删除',
    content(g) {
      return '将删除 ' + g.files + ' 个备份文件（' + g.sizeText + '）。\n\n'
        + '删掉后这些备份不能再用来恢复账本。建议先确认最近一次备份已经「发送给聊天」或「保存到手机」。';
    },
  },
  export: {
    title: '删除全部导出文件？',
    confirmText: '全部删除',
    content(g) {
      return '将删除 ' + g.files + ' 个导出文件（' + g.sizeText + '）。\n\n'
        + '刚生成还没发送 / 保存到手机的文件也会被删掉。账单本身不受影响。';
    },
  },
};

Page(KB.withKeyboard({
  data: {
    billCount: 0, accountCount: 0, lastBackupText: '尚未备份', busy: false,
    localBackups: [], localBackupCount: 0,

    // 本地文件占用弹层
    usageSheet: false,
    usage: { groups: [], totalText: '0 B', totalFiles: 0, rootPath: '', bookCount: 0, recordCount: 0 },

    // 生成结果弹层（备份 / 导出共用，靠 doneKind 换标题与计数单位）
    doneSheet: false, doneKind: 'export', doneTitle: '文件已生成', doneName: '', donePath: '',
    doneCount: 0, doneCountLabel: '笔账单', doneFilter: '', doneRefText: '', doneCheckText: '',

    // 导出账单 Excel
    exportSheet: false, exportRange: '3m', exportCount: 0, exportRangeText: '', exporting: false,
    exportRanges: EB.RANGES, exportEmptyHint: '', exportCanPickAll: false,
    exportFilterOpen: false, exportFilterCount: 0, exportFilterSummary: '',
    exportFilterStateText: '不限制，导出全部账单', exportFilterText: '',
    exportType: '', exportCategoryIds: [], exportTagIds: [], exportAccountIds: [],
    exportNoteKeyword: '', exportMinAmount: '', exportMaxAmount: '',
    exportDateFrom: '', exportDateTo: '', exportExcludeTransfer: false,
    exportCategoryGroups: [], exportTagGroups: [], exportAccountOptions: [],
    exportCanResetFilters: false,

    // 导入账单 Excel
    importSheet: false, importName: '', importValid: 0, importDup: 0, importInvalid: 0,
    importRange: '', importNewText: '', importBadText: '', importDefaultText: '', importReviewText: '',
    importTimeText: '', importTimeSuspectText: '',
    importSource: '', importHeader: '', importMapping: '', importSkipped: '', importRefund: '',
    importDupMode: 'smart', importDupOpen: false, importDupReasonText: '',
    importDupRows: [], importDupRowCount: 0,
    importConflictText: '', importPossibleText: '', importZeroText: '',
    importMode: 'merge', importModeNote: MODE_NOTE.merge, importCommitLabel: COMMIT_LABEL.merge,
    importBookName: '', importBookHint: '', importTargetText: '',

    undoAvailable: false, undoLabel: '', healthText: '查看',
  },

  onLoad() {
    if (M.leaveForWorklog('/pages/mine/mine', this)) return;
    this.refresh();
  },
  onShow() {
    if (M.leaveForWorklog('/pages/mine/mine', this)) return;
    this.refresh();
  },

  // 身份切换由 utils/identity.js 广播过来：立刻刷新统计，并关掉所有停留在旧账本上的弹层，
  // 否则切换后还开着「导出预览」，点生成会按新账本算，用户看到的却是旧数字。
  onAccountSwitch() {
    this._importPlan = null;
    this._importRows = null;
    this.setData({
      exportSheet: false, doneSheet: false, importSheet: false, usageSheet: false,
      exportFilterOpen: false, exportType: '',
      exportCategoryIds: [], exportTagIds: [], exportAccountIds: [],
      exportNoteKeyword: '', exportMinAmount: '', exportMaxAmount: '',
      exportDateFrom: '', exportDateTo: '', exportExcludeTransfer: false,
    });
    this.refresh();
  },

  refresh() {
    const meta = S.getMeta();
    const undo = S.undoInfo();
    const check = H.checkIntegrity({
      bills: S.getBills(), categories: S.getCategories(), tags: S.getTags(),
      accounts: S.getAccounts(), budgets: S.getBudgets(), recurring: S.getRecurring(),
    });
    this.setData({
      billCount: S.getBills().length,
      accountCount: S.getAccounts().length,
      lastBackupText: meta.last_backup_at ? String(meta.last_backup_at) : '尚未备份',
      undoAvailable: undo.available, undoLabel: undo.label,
      healthText: check.ok ? '正常' : (check.issueCount + ' 处待核对'),
    });
    this.refreshBackups();
  },

  /* ---------------- 本机备份文件 ---------------- */

  fileManager() {
    try { return typeof wx.getFileSystemManager === 'function' ? wx.getFileSystemManager() : null; }
    catch (e) { return null; }
  },
  filePathBase() { return (wx.env && wx.env.USER_DATA_PATH) || ''; },

  refreshBackups() {
    const info = EF.scan(this.fileManager(), this.filePathBase());
    // 只看完整备份；导出的账单文件归「数据健康」那边的清理入口管。
    const files = (info.files || []).filter(function (f) { return f.name.indexOf(LB.PREFIX) === 0; });
    this.setData({ localBackups: files.slice(0, 8), localBackupCount: files.length });
  },

  onLocalBackupTap(e) {
    const item = this.data.localBackups[e.currentTarget.dataset.index];
    if (!item) return;
    const self = this;
    // 精简预览容器可能没有 showActionSheet；失败时不能静默无反应，
    // 至少给一条可感知的提示，避免用户以为点不动。
    if (typeof wx.showActionSheet !== 'function') {
      wx.showToast({ title: '当前环境不支持此操作', icon: 'none' });
      return;
    }
    wx.showActionSheet({
      itemList: ['恢复这本备份', '发送 / 保存文件'],
      success(res) {
        if (res.tapIndex === 0) self.restoreFromLocal(item);
        if (res.tapIndex === 1) self.deliverFile(item.path, item.name);
      },
      fail() { wx.showToast({ title: '当前环境不支持此操作', icon: 'none' }); },
    });
  },

  restoreFromLocal(item) {
    let parsed;
    const isJson = item.name.slice(-5) === '.json';
    try {
      // JSON 必须按 utf-8 读成字符串：不传编码拿到的是 ArrayBuffer，
      // String(ArrayBuffer) 会变成 "[object ArrayBuffer]"，解析必然失败。
      const raw = isJson
        ? this.fileManager().readFileSync(item.path, 'utf-8')
        : this.fileManager().readFileSync(item.path);
      parsed = isJson ? LB.parseJson(String(raw)) : LB.parseWorkbook(raw);
    } catch (e) {
      parsed = { ok: false, error: '备份文件读取失败：' + String((e && e.message) || e) };
    }
    if (!parsed || !parsed.ok) {
      wx.showModal({ title: '备份文件不可用', content: (parsed && parsed.error) || '读取失败', showCancel: false });
      return;
    }
    this.confirmRestore(parsed, item.name);
  },

  /* ---------------- 备份 ---------------- */

  onBackupExcel() { this.doBackup('xlsx'); },
  onBackupJson() { this.doBackup('json'); },

  doBackup(format) {
    if (this.data.busy) return;
    this.setData({ busy: true });
    wx.showLoading({ title: format === 'json' ? '正在生成完整备份' : '正在生成 Excel 备份' });
    let res;
    let name = '';
    let path = '';
    try {
      res = format === 'json' ? LB.buildJson() : LB.buildWorkbook({ bookLabel: this.bookLabel() });
      name = format === 'json' ? LB.jsonFileName() : LB.fileName();
      const base = this.filePathBase();
      if (!base) throw new Error('当前环境不支持写本地文件，请改用「备份为 JSON」后复制到剪贴板');
      path = base + '/' + name;
      const data = format === 'json' ? res.text : res.bytes;
      this.fileManager().writeFileSync(path, data);
    } catch (e) {
      wx.hideLoading();
      this.setData({ busy: false });
      wx.showModal({ title: '备份失败', content: String((e && e.message) || e), showCancel: false });
      return;
    }
    wx.hideLoading();
    this.setData({ busy: false });

    S.setMeta({ last_backup_at: F.formatStamp(new Date()) });
    LOG.add(LOG.KEY_LEDGER, format === 'json' ? '备份为 JSON（完整）' : '备份为 Excel',
      this.bookLabel() + ' · ' + res.counts.bills + ' 笔账单');
    this.refresh();

    const c = res.counts;
    this.setData({
      doneSheet: true, doneKind: 'backup', doneTitle: '备份已生成',
      doneName: name, donePath: path, doneCount: c.bills, doneCountLabel: '笔账单',
      doneFilter: '账户 ' + c.accounts + ' 个 · 分类 ' + c.categories + ' 个 · 标签 ' + c.tags
        + ' 个 · 预算 ' + c.budgets + ' 个月 · 规则 ' + c.rules + ' 条 · 周期账单 ' + c.recurring + ' 个',
      doneRefText: '备份先存在本机，要长期留存请点「发送到聊天」发给自己（文件传输助手最省事）。',
      doneCheckText: '',
    });
  },

  bookLabel() {
    const p = I.current();
    return p ? (p.nickName + ' 的账本') : '本机账本';
  },

  /* ---------------- 恢复 ---------------- */

  onRestoreExcel() { this.pickRestore('xlsx'); },
  onRestoreJson() { this.pickRestore('json'); },

  pickRestore(format) {
    const self = this;
    const ext = format === 'json' ? '.json' : '.xlsx';
    if (typeof wx.chooseMessageFile !== 'function') {
      this.restoreUnavailable('当前环境不支持从聊天选择文件');
      return;
    }
    try {
      wx.chooseMessageFile({
        count: 1, type: 'file', extension: [format === 'json' ? 'json' : 'xlsx'],
        success(res) {
          const f = res && res.tempFiles && res.tempFiles[0];
          if (!f || !f.path) { self.restoreUnavailable('没有拿到文件路径，可能是聊天里的文件已过期'); return; }
          const lower = String(f.name || '').toLowerCase();
          if (/\.[a-z0-9]+$/.test(lower) && lower.slice(-ext.length) !== ext) {
            wx.showModal({
              title: '文件类型不对',
              content: '这里是「从 ' + (format === 'json' ? 'JSON' : 'Excel') + ' 备份恢复」，需要 ' + ext + ' 文件。'
                + '\n\n当前选的是「' + (f.name || '未命名') + '」。',
              showCancel: false, confirmText: '知道了',
            });
            return;
          }
          let parsed;
          try {
            const raw = format === 'json'
              ? self.fileManager().readFileSync(f.path, 'utf-8')
              : self.fileManager().readFileSync(f.path);
            parsed = format === 'json' ? LB.parseJson(String(raw)) : LB.parseWorkbook(raw);
          } catch (e) {
            parsed = { ok: false, error: '读不到文件：' + String((e && e.message) || e) };
          }
          if (!parsed.ok) { wx.showModal({ title: '备份文件不可用', content: parsed.error, showCancel: false }); return; }
          self.confirmRestore(parsed, f.name || ('备份' + ext));
        },
        fail(err) {
          const msg = String((err && err.errMsg) || '');
          if (/cancel/i.test(msg)) return;
          self.restoreUnavailable('打开文件选择器失败：' + msg);
        },
      });
    } catch (e) {
      this.restoreUnavailable('调用文件选择器出错：' + String((e && e.message) || e));
    }
  },

  restoreUnavailable(reason) {
    wx.showModal({
      title: '选不了聊天文件',
      content: reason + '\n\n可以先把备份文件发到「文件传输助手」，在手机微信里点开小程序再选；'
        + '或者用「从 JSON 备份恢复」——把 JSON 内容复制到剪贴板后从剪贴板恢复。',
      showCancel: false, confirmText: '知道了',
    });
  },

  confirmRestore(parsed, fileName) {
    const check = LB.validate(parsed.data);
    if (!check.ok) {
      wx.showModal({
        title: '备份文件不可用',
        content: check.errors.slice(0, 5).join('\n'),
        showCancel: false,
      });
      return;
    }
    const s = check.summary;
    const warn = check.warnings.length ? ('\n\n提示：' + check.warnings.slice(0, 2).join('\n')) : '';
    const self = this;
    wx.showModal({
      title: '确认恢复',
      content: '文件：' + (fileName || '未知')
        + '\n格式：' + (parsed.format === 'json' ? 'JSON 完整备份' : 'Excel 完整备份')
        + '\n账单 ' + s.bills + ' 笔，账户 ' + s.accounts + ' 个，分类 ' + s.categories + ' 个' + warn
        + '\n\n恢复会整本覆盖当前账本（' + this.data.billCount + ' 笔账单）。'
        + '写入前会先打一个撤销检查点，恢复后可以「撤销上一步」退回。',
      confirmText: '覆盖并恢复', confirmColor: '#c0392b',
      success(res) { if (res.confirm) self.doRestore(parsed); },
    });
  },

  doRestore(parsed) {
    wx.showLoading({ title: '正在恢复' });
    const out = LB.apply(parsed.data);
    wx.hideLoading();
    if (!out.ok) {
      wx.showModal({
        title: '恢复失败',
        content: (out.message || out.error || '写入时出错')
          + (out.rolledBack === false
            ? '\n\n⚠ 自动回滚也失败了，账本可能处于半恢复状态。请先从备份恢复，暂勿继续记账。'
            : '\n\n账本已回滚到恢复前的状态。'),
        showCancel: false,
      });
      this.refresh();
      return;
    }
    LOG.add(LOG.KEY_LEDGER, '从备份恢复',
      (parsed.format === 'json' ? 'JSON' : 'Excel') + ' · ' + out.count + ' 笔账单');
    this.refresh();
    wx.showModal({
      title: '恢复完成',
      content: '已恢复 ' + out.count + ' 笔账单。'
        + (out.warnings && out.warnings.length ? '\n\n提示：' + out.warnings.slice(0, 2).join('\n') : '')
        + (out.undoAvailable === false
          ? '\n\n本机存储空间不足，撤销记录未能保存，本次恢复无法通过「撤销上一步」退回。'
          : '\n\n如需退回，到「撤销上一步」。'),
      showCancel: false,
    });
  },

  /* ---------------- 导出账单 ---------------- */

  openExportExcel() {
    const bills = S.getBills();
    let range = this.data.exportRange || '3m';
    const start = EB.rangeStart(range);
    // 默认近 3 个月。若这个范围一笔都没有、但账本里有更早的账单，
    // 自动回退到「全部」，避免用户面对一个 0 笔、点了没反应的按钮。
    if (!bills.filter(function (b) { return EB.inRange(b, start); }).length && bills.length) range = 'all';
    this.setData({
      exportSheet: true, doneSheet: false, exporting: false, exportRange: range, importSheet: false,
    });
    this.refreshExportCount();
  },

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
      if (!all.length) hint = '当前账本还没有账单，先记一笔再来导出。';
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
    const bills = EB.filterExportBills(S.getBills(), this.exportFilters(start));
    if (!bills.length) {
      wx.showModal({
        title: '没有符合条件的账单',
        content: (d.exportEmptyHint || '当前条件下是 0 笔。') + '\n\n放宽筛选条件或改选时间段后再试。',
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
      const bytes = EB.buildWorkbook(bills, ctx, { start: start, filterText: d.exportFilterText, refs: refs });
      // 带时分秒：同一天多次按不同条件导出，不会互相覆盖本机文件
      const now = new Date();
      const hms = F.pad(now.getHours()) + F.pad(now.getMinutes()) + F.pad(now.getSeconds());
      name = '分厘账单_' + EB.rangeLabel(range).replace(/\s+/g, '')
        + (d.exportFilterCount ? '_筛选' : '')
        + '_' + F.today().replace(/-/g, '') + '_' + hms + '.xlsx';
      const base = this.filePathBase();
      if (!base) throw new Error('当前环境不支持写本地文件，请改用「备份为 JSON」');
      filePath = base + '/' + name;
      const data = (typeof Uint8Array !== 'undefined' && bytes instanceof Uint8Array) ? bytes.buffer : bytes;
      this.fileManager().writeFileSync(filePath, data);
    } catch (err) {
      this.setData({ exporting: false });
      wx.showModal({ title: '导出失败', content: String((err && err.message) || err), showCancel: false });
      return;
    }
    this.setData({
      exporting: false, exportSheet: false, doneSheet: true, doneKind: 'export', doneTitle: 'Excel 已生成',
      doneName: name, donePath: filePath, doneCount: bills.length, doneCountLabel: '笔账单',
      doneFilter: '导出条件：' + d.exportFilterText, doneRefText: refText, doneCheckText: checkText,
    });
    LOG.add(LOG.KEY_LEDGER, '导出账单 Excel', name + ' / ' + bills.length + ' 笔');
  },

  // 备用格式：CSV 纯文本，Excel 打不开时也能用记事本看。
  onExportCsv() {
    const bills = EB.filterExportBills(S.getBills(), { start: EB.rangeStart('all') });
    if (!bills.length) { wx.showToast({ title: '当前账本还没有账单', icon: 'none' }); return; }
    let name = '';
    let path = '';
    try {
      const ctx = this.exportContext();
      const rows = EB.buildRows(bills, ctx, {});
      const csv = rows.map(function (row) {
        return (row || []).map(function (v) {
          const s = v === undefined || v === null ? '' : String(v);
          return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        }).join(',');
      }).join('\r\n');
      // 加 BOM：不加的话 Excel 直接双击打开会按 GBK 解，中文全变乱码。
      const text = '\uFEFF' + csv;
      name = '分厘账单_全部_' + F.today().replace(/-/g, '') + '.csv';
      const base = this.filePathBase();
      if (!base) throw new Error('当前环境不支持写本地文件');
      path = base + '/' + name;
      this.fileManager().writeFileSync(path, text);
    } catch (e) {
      wx.showModal({ title: '导出失败', content: String((e && e.message) || e), showCancel: false });
      return;
    }
    LOG.add(LOG.KEY_LEDGER, '导出账单 CSV（备用）', bills.length + ' 笔');
    this.setData({
      doneSheet: true, doneKind: 'export', doneTitle: 'CSV 已生成',
      doneName: name, donePath: path, doneCount: bills.length, doneCountLabel: '笔账单',
      doneFilter: '备用格式：纯文本，不含关联表；重新导入请用 Excel。',
      doneRefText: '', doneCheckText: '',
    });
  },

  closeDone() {
    this.setData({
      doneSheet: false, donePath: '', doneName: '',
      doneCount: 0, doneFilter: '', doneRefText: '', doneCheckText: '',
    });
    this.resetExportFilters();
  },

  deliverFile(path, name) {
    if (!path) { wx.showToast({ title: '文件已失效，请重新生成', icon: 'none' }); return; }
    if (typeof wx.shareFileMessage !== 'function') {
      wx.showToast({ title: '此环境不支持发送文件', icon: 'none' });
      return;
    }
    wx.shareFileMessage({
      filePath: path, fileName: name || '分厘备份.xlsx',
      fail(err) {
        wx.showModal({
          title: '没有发送出去',
          content: '文件已经生成在本机，可以点「本机打开」后用右上角「···」转发或保存。'
            + (err && err.errMsg ? '\n\n' + err.errMsg : ''),
          showCancel: false, confirmText: '知道了',
        });
      },
    });
  },

  // 下面两个方法都直接由按钮 tap 调用，保证分享 API 处在用户点击手势内
  shareDoneFile() {
    const path = this.data.donePath;
    if (!path) { wx.showToast({ title: '文件已失效，请重新生成', icon: 'none' }); return; }
    const that = this;
    if (typeof wx.shareFileMessage !== 'function') { this.openDoneFile(); return; }
    try {
      wx.shareFileMessage({
        filePath: path,
        fileName: this.data.doneName || '分厘备份.xlsx',
        success() { that.closeDone(); },
        fail(err) {
          wx.showModal({
            title: '没有发送出去',
            content: '文件已经生成在本机，可以直接打开后从右上角「···」转发或保存。'
              + (err && err.errMsg ? '\n\n' + err.errMsg : ''),
            confirmText: '本机打开', cancelText: '先不打开',
            success(r) { if (r.confirm) that.openDoneFile(); },
          });
        },
      });
    } catch (e) {
      this.openDoneFile();
    }
  },

  openDoneFile() {
    const path = this.data.donePath;
    if (!path) { wx.showToast({ title: '文件已失效，请重新生成', icon: 'none' }); return; }
    const that = this;
    if (typeof wx.openDocument !== 'function') {
      wx.showToast({ title: '此环境打不开文件，请用发送到聊天', icon: 'none' });
      return;
    }
    const type = path.slice(-4) === '.csv' ? 'csv' : (path.slice(-5) === '.json' ? 'json' : 'xlsx');
    wx.openDocument({
      filePath: path, fileType: type, showMenu: true,
      success() { that.closeDone(); },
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

  /* ---------------- 导入账单 ---------------- */

  onImportExcel() { this.importExcel(); },

  importExcel() {
    const that = this;
    if (typeof wx.chooseMessageFile !== 'function') {
      this.importUnavailable('当前环境不支持从聊天选择文件');
      return;
    }
    try {
      wx.chooseMessageFile({
        count: 1, type: 'file', extension: ['xlsx'],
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
          if (/cancel/i.test(msg)) return;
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

  importExcelText() {
    const that = this;
    if (typeof wx.getClipboardData !== 'function') {
      wx.showModal({
        title: '读不到剪贴板',
        content: '当前环境不支持读取剪贴板，请在手机端用「Excel 导入账单」选聊天里的文件。',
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
          content: '请检查微信是否允许读取剪贴板；也可以改用「Excel 导入账单」选聊天里的文件。',
          showCancel: false,
        });
      },
    });
  },

  loadImportFile(path, name) {
    if (!path) { this.importUnavailable('文件路径为空'); return; }
    const lowerName = String(name || '').toLowerCase();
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
      buffer = this.fileManager().readFileSync(path);
    } catch (e) {
      wx.showModal({
        title: '读不到文件',
        content: '请确认它是 .xlsx、没有被其它应用占用，且聊天里的文件没有过期。\n\n' + String((e && e.message) || e),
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
    // 保留原始行：切换「重复处理」策略 / 导入方式时要用同一份数据重新算一遍，
    // 不能拿上一次已经过滤掉重复行的 plan 再算。每次新导入都回到默认策略。
    this._importRows = rows;
    this._importName = name || '账单.xlsx';
    // Mac Excel 的 1904 日期系统：序列号比 1900 体系少 1462 天，解析日期时要补上。
    this._importDate1904 = !!date1904;
    this.setData({
      importDupMode: 'smart', importDupOpen: false,
      importMode: 'merge', importModeNote: MODE_NOTE.merge, importCommitLabel: COMMIT_LABEL.merge,
      importBookName: this.bookNameFromFile(this._importName),
    });
    this.rebuildImportPlan('smart');
  },

  // 新账本默认名：取文件名去掉扩展名，和工量本同一套做法。
  bookNameFromFile(name) {
    const s = String(name || '').replace(/\.[a-z0-9]+$/i, '').trim();
    const base = (s || '导入的账本').slice(0, 16);
    return this.uniqueBookName(base);
  },
  uniqueBookName(name) {
    const used = {};
    I.list().forEach(function (p) { used[p.nickName] = true; });
    if (!used[name]) return name;
    for (let i = 2; i < 100; i++) {
      const next = name + '（' + i + '）';
      if (!used[next]) return next;
    }
    return name + '（' + Date.now().toString(36) + '）';
  },

  rebuildImportPlan(mode) {
    if (!this._importRows) return;
    const isNewBook = this.data.importMode === 'newBook';
    let plan;
    try {
      plan = EB.planImport(this._importRows, {
        categories: S.getCategories(), accounts: S.getAccounts(),
        tags: S.getTags(),
        // 新建账本时不拿当前账本参与判重：新账本是空的，什么都不可能"已存在"。
        bills: isNewBook ? [] : S.getBills(),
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

  // 切换「合并 / 新建账本」：判重基数变了（新账本不从当前账本判重），必须重算一遍。
  setImportMode(e) {
    const mode = e.currentTarget.dataset.mode === 'newBook' ? 'newBook' : 'merge';
    if (mode === this.data.importMode) return;
    this.setData({
      importMode: mode, importModeNote: MODE_NOTE[mode], importCommitLabel: COMMIT_LABEL[mode],
      importDupOpen: false,
    });
    this.rebuildImportPlan(this.data.importDupMode);
  },
  onBookNameInput(e) { this.setData({ importBookName: e.detail.value }); },

  showImportPlan(plan, name) {
    const parts = [];
    if (plan.newCategories.length) parts.push('分类 ' + plan.newCategories.length);
    if (plan.newTags.length) parts.push('标签 ' + plan.newTags.length);
    if (plan.newAccounts.length) parts.push('账户 ' + plan.newAccounts.length);

    const review = plan.needsReview || [];
    const reviewText = review.length
      ? '有 ' + review.length + ' 行不导入：第 ' + review[0].row + ' 行 ' + review[0].reason
        + (review.length > 1 ? '（另有 ' + (review.length - 1) + ' 行同类问题）' : '')
      : '';
    const defParts = [];
    if (plan.defaultedCategory) defParts.push(plan.defaultedCategory + ' 笔没有分类，记入「其他」');
    if (plan.defaultedAccount) {
      defParts.push(plan.defaultedAccount + ' 笔没有账户，记入「' + (plan.defaultAccountName || '默认账户') + '」');
    }
    if (plan.goneTags) defParts.push(plan.goneTags + ' 处标签已被删除，已跳过该项');
    const defaultText = defParts.length ? '已自动补齐：' + defParts.join('；') : '';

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
    const ts = plan.timeSuspects || [];
    const ts0 = ts[0];
    const timeSuspectText = plan.timeSuspectCount && ts0
      ? '有 ' + plan.timeSuspectCount + ' 行与本机一笔 12:00 的账单只差时间（第 ' + ts0.row
        + ' 行 ' + ts0.date + (ts0.note ? ' · ' + ts0.note : '') + ' 现在是 ' + ts0.clock
        + '），可能是之前时间没看懂按 12:00 记的。若只想保留正确时间，请先在账单页删除那笔 12:00 的旧记录，再导入。'
      : '';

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
      ? '这份文件里 ' + plan.duplicates + ' 笔在当前账本中都能找到，去重后没有新增记录，'
        + '因此不会写入任何数据。这不是失败：在 Excel 里新增行后再导入，新增的行会被写入。'
      : '';

    const isNewBook = this.data.importMode === 'newBook';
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
      importTargetText: isNewBook
        ? '写入目标：新账本「' + (this.data.importBookName || '导入的账本') + '」'
        : '写入目标：当前账本（已有 ' + this.data.billCount + ' 笔）',
      exportSheet: false, doneSheet: false,
    });
  },

  closeImport() {
    this._importPlan = null;
    this._importRows = null;
    this._importDate1904 = false;
    this.setData({ importSheet: false, importDupOpen: false });
  },

  // 点「添加 / 新建」后还要再问一次：这是唯一会动数据的按钮，
  // 而且两种落点的后果完全不同（一个改当前账本、一个另开一本），必须让人看清再确认。
  doImport() {
    const plan = this._importPlan;
    if (!plan || !plan.total) {
      const that = this;
      const dup = plan ? plan.duplicates : 0;
      wx.showModal({
        title: '没有新增记录',
        content: '这份文件里 ' + dup + ' 笔在当前账本中已存在，去重后没有需要写入的新账单，'
          + '所以没有改动任何数据。\n\n'
          + '· 想核对是不是误判：点「查看重复明细」。\n'
          + '· 想按文件内容重新写入一份：切换为「全部导入」。\n'
          + '· 想补记新账：在 Excel 里新增行后再导入，新增的行会被写入。',
        confirmText: '改为全部导入', cancelText: '知道了',
        success(res) { if (res.confirm) that.applyImportDupMode('off'); },
      });
      return;
    }
    const self = this;
    const isNewBook = this.data.importMode === 'newBook';
    const name = (this.data.importBookName || '').trim() || '导入的账本';
    wx.showModal({
      title: isNewBook ? '确认新建账本？' : '确认添加到当前账本？',
      content: isNewBook
        ? '将新建一个本机账本「' + name + '」，并把表格里的 ' + plan.total + ' 笔写进去。'
          + '\n\n当前账本（' + this.data.billCount + ' 笔）一条不动，导入后会自动切换到新账本。'
        : '将把表格里的 ' + plan.total + ' 笔添加到当前账本（已有 ' + this.data.billCount + ' 笔）。'
          + '\n\n只会追加，不会覆盖已有账单；写完可以用「撤销上一步」整批退回。',
      confirmText: isNewBook ? '新建并写入' : '确认添加',
      cancelText: '再想想',
      success(res) {
        if (!res.confirm) return;
        if (isNewBook) self.commitNewBook(plan, name);
        else self.commitMerge(plan);
      },
    });
  },

  commitMerge(plan) {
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
        return S.addBills(payloads, { undo: false, log: false });
      });
    } catch (e) {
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
          + (res && res.rolledBack ? '已恢复到导入前的账本。' : '回滚未完成；可到「撤销上一步」再试一次恢复导入前的账本。'),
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
    LOG.add(LOG.KEY_LEDGER, '导入账单 Excel（添加进当前账本）',
      '新增 ' + (res.count || 0) + ' 笔，跳过 ' + (res.skipped || 0) + ' 行');
    // runCheckpoint 在撤销日志写失败时标注 undoAvailable:false：
    // 账已导入成功，但不能让用户以为还能撤销，必须明确告知。
    if (res && res.undoAvailable === false) {
      wx.showModal({
        title: '导入完成，但无法撤销',
        content: '账单已写入，可到「账单」查看。' + (res.message || '本机存储空间不足，撤销记录未能保存；请先导出备份。'),
        showCancel: false,
      });
      return;
    }
    wx.showToast({
      title: check.ok
        ? (res.count ? '已添加 ' + res.count + ' 笔' : '没有可写入的记录')
        : '已添加，自检发现 ' + check.issueCount + ' 处异常',
      icon: 'none',
    });
  },

  // 新建账本：先在本机拼好一整本存档（基础资料 + 账单），再交给 identity 落成新账本。
  // 不走「先建空账本再导入」，是因为中途失败会留下一本空账本，用户还得自己删。
  buildArchive(plan) {
    const base = S.blankArchive();
    const now = F.formatStamp(new Date());
    const cats = base.categories.slice();
    const tags = base.tags.slice();
    const accounts = base.accounts.slice();
    plan.newCategories.forEach(function (c) {
      cats.push({
        id: S.uid('cat'), name: c.name, type: c.type || 'expense', icon: '类',
        sort: cats.length, budget: 0, is_default: false, status: 'on', created_at: now,
      });
    });
    plan.newTags.forEach(function (t) {
      tags.push({ id: S.uid('tag'), name: t.name, type: t.type || 'expense', use_count: 0, created_at: now });
    });
    plan.newAccounts.forEach(function (a) {
      accounts.push({
        id: S.uid('acc'), name: a.name, type: 'other',
        initial_balance: 0, sort: accounts.length, created_at: now,
      });
    });
    const cm = {}, tm = {}, am = {};
    cats.forEach(function (c) { cm[c.id] = c.name; });
    tags.forEach(function (t) { tm[t.id] = t.name; });
    accounts.forEach(function (a) { am[a.id] = a.name; });

    const payloads = EB.toBills(plan.records, { categories: cats, tags: tags, accounts: accounts });
    const bills = payloads.map(function (p) { return S.buildBill(p, now, 'import', { cm: cm, tm: tm, am: am }); });
    return {
      bills: bills, categories: cats, tags: tags, accounts: accounts, budgets: [],
      meta: {
        initialized: true, version: 1, tags_version: 2, icon_version: S.ICON_VERSION,
        schema: S.SCHEMA, created_at: now,
      },
      rules: [], templates: [], recurring: [], updated_at: now,
    };
  },

  commitNewBook(plan, name) {
    let archive;
    try {
      archive = this.buildArchive(plan);
    } catch (e) {
      this._importPlan = null;
      this.setData({ importSheet: false });
      wx.showModal({
        title: '导入失败',
        content: '整理数据时出错：' + String((e && e.message) || e) + '\n\n当前账本没有改动。',
        showCancel: false,
      });
      return;
    }
    const res = I.createWithArchive({ nickName: name }, archive);
    if (!res || !res.ok) {
      this._importPlan = null;
      this.setData({ importSheet: false });
      wx.showModal({
        title: '新建账本失败',
        content: '账本没有建成，当前账本没有改动（' + (res && res.error ? res.error : '未知原因') + '）。'
          + '\n\n可以改用「添加进当前账本」，或先释放一点本机存储空间再试。',
        showCancel: false,
      });
      this.refresh();
      return;
    }
    this._importPlan = null;
    this.setData({ importSheet: false });
    this.refresh();
    LOG.add(LOG.KEY_LEDGER, '导入账单 Excel（新建账本）', name + ' · ' + archive.bills.length + ' 笔');
    wx.showModal({
      title: '新账本已建好',
      content: '「' + name + '」已写入 ' + archive.bills.length + ' 笔账单，并且已经切换过去了。'
        + '\n\n原来的账本完整保留，在「我的 → 身份条 → 切换」里能切回去。',
      showCancel: false, confirmText: '知道了',
    });
  },

  /* ---------------- 其他 ---------------- */

  onLoadDemo() {
    const self = this;
    const bills = S.getBills().length;
    const accounts = S.getAccounts().length;
    const budgets = S.getBudgets().length;
    const state = bills || accounts || budgets
      ? '当前账本已有 ' + bills + ' 笔账单、' + accounts + ' 个账户、' + budgets + ' 条预算。载入示例会覆盖这些内容。'
      : '当前账本没有账单数据，载入示例会写入一套可直接体验的演示账单。';
    wx.showModal({
      title: '确认载入示例数据？',
      content: state + '\n\n此操作会写入操作日志，且只影响当前账本。',
      confirmText: '仍然载入', cancelText: '再想想',
      success(res) {
        if (!res.confirm) return;
        const out = S.applySeed(DEMO.buildDemo());
        if (!out || !out.ok) { wx.showToast({ title: (out && out.message) || '载入失败，请重试', icon: 'none' }); return; }
        LOG.add(LOG.KEY_LEDGER, '载入示例数据', state.slice(0, 50));
        self.refresh();
        wx.showToast({ title: '示例账本已载入', icon: 'none' });
      },
    });
  },

  goHealth() { wx.navigateTo({ url: '/pages/health/health' }); },

  doUndoQuick() {
    const res = S.undoLast();
    if (!res.ok) { wx.showToast({ title: res.message || '撤销失败', icon: 'none' }); return; }
    this.refresh();
    wx.showToast({ title: '已撤销：' + (res.label || '上一步'), icon: 'none' });
  },

  onStorageInfo() {
    try {
      const usage = this.usageReport();
      this.setData({ usage: usage, usageSheet: true });
    } catch (e) {
      wx.showModal({ title: '读取失败', content: String((e && e.message) || e), showCancel: false });
    }
  },
  closeUsage() { this.setData({ usageSheet: false }); },

  // 占用面板里的「删除」：日志 / 备份 / 导出三类可以就地清掉，
  // 账本数据（Storage 里的账单等）不给入口，那条路走「清除本地所有数据」。
  onDeleteUsage(e) {
    const key = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) || '';
    const groups = this.data.usage.groups || [];
    const group = groups.filter(function (g) { return g.key === key; })[0];
    if (!group || !group.deletable || this.data.busy) return;
    const self = this;
    const plan = USAGE_DELETE[key];
    if (!plan) return;
    wx.showModal({
      title: plan.title,
      content: plan.content(group),
      confirmText: plan.confirmText,
      cancelText: '取消',
      confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        self.deleteUsageGroup(key);
      },
    });
  },

  // 真删：只删白名单文件（EF.remove 内部再校验一次），绝不碰撤销检查点、头像与截图
  deleteUsageGroup(key) {
    if (key === 'log') {
      LOG.clear(LOG.KEY_LEDGER);
      this.refreshUsage();
      wx.showToast({ title: '操作日志已清空', icon: 'none' });
      return;
    }
    const base = this.filePathBase();
    const fs = this.fileManager();
    const files = (EF.scan(fs, base).files || []).filter(function (f) {
      const isBackup = f.name.indexOf(LB.PREFIX) === 0;
      return key === 'backup' ? isBackup : !isBackup;
    });
    const out = EF.remove(fs, base, files);
    // 删完立刻重算占用，弹层里的数字与进度条跟着变；
    // 备份列表在弹层后面的页面上，也要一起刷新，别留着一排已经不存在的文件
    this.refreshUsage();
    this.refreshBackups();
    wx.showToast({
      title: out.unsupported ? '此环境不支持删除'
        : ('已删除 ' + out.removed + ' 个' + (out.failed ? '，' + out.failed + ' 个失败' : '')),
      icon: 'none',
    });
  },

  refreshUsage() {
    try { this.setData({ usage: this.usageReport() }); } catch (e) {}
  },

  // 本机占用：账本数据（Storage 里那 9 个 key，操作日志单列）+ 本机文件（备份 / 导出）。
  // 操作日志单独一行，是因为它可以就地清空，而账本数据不行。
  usageReport() {
    const files = EF.scan(this.fileManager(), this.filePathBase());
    const log = this.logStat();
    // storageBytes 把 opLog 也算进「账本数据」了，这里减掉，免得两行重复计
    const dataSize = Math.max(0, this.storageBytes() - log.size);
    const groups = [{
      key: 'data', label: '账本数据',
      sizeText: H.formatBytes(dataSize), size: dataSize,
      desc: '账单、分类、标签、账户、预算、规则与订阅',
      files: 0, filesText: '本机存储', pathText: 'wx Storage（本机小程序沙箱）',
      deletable: false,
    }, {
      key: 'log', label: '操作日志',
      sizeText: H.formatBytes(log.size), size: log.size,
      desc: '最近 ' + LOG.RETAIN_DAYS + ' 天的管理操作记录，超期自动清除',
      files: log.count, filesText: log.count + ' 条',
      pathText: 'wx Storage · ' + LOG.KEY_LEDGER,
      deletable: log.count > 0, delText: '清空日志',
    }];
    const backupFiles = (files.files || []).filter(function (f) { return f.name.indexOf(LB.PREFIX) === 0; });
    const exportFiles = (files.files || []).filter(function (f) { return f.name.indexOf(LB.PREFIX) !== 0; });
    const mk = function (key, label, list, desc) {
      const size = list.reduce(function (s, f) { return s + f.size; }, 0);
      return {
        key: key, label: label, sizeText: H.formatBytes(size), size: size,
        desc: desc, files: list.length, filesText: list.length + ' 个',
        pathText: list.length ? (list[0].path.slice(0, 60) + (list.length > 1 ? ' 等 ' + list.length + ' 个' : '')) : '暂无文件',
        deletable: list.length > 0, delText: '全部删除',
      };
    };
    groups.push(mk('backup', '完整备份', backupFiles, '「备份为 Excel / JSON」生成的文件'));
    groups.push(mk('export', '导出文件', exportFiles, '导出的账单 Excel、纯文本账本'));

    const total = groups.reduce(function (s, g) { return s + g.size; }, 0);
    groups.forEach(function (g) { g.share = total ? Math.round(g.size / total * 100) : 0; g.shareText = g.share + '%'; });

    return {
      groups: groups, totalText: H.formatBytes(total),
      totalFiles: (files.files || []).length,
      rootPath: this.filePathBase() || '（此环境不支持读本机文件）',
      bookCount: 1, recordCount: this.data.billCount,
    };
  },

  // 操作日志占的字节：就是那条 Storage 记录的文本长度（和 storageBytes 同一口径）
  logStat() {
    let size = 0;
    try {
      if (typeof wx !== 'undefined' && wx && typeof wx.getStorageSync === 'function') {
        const raw = wx.getStorageSync(LOG.KEY_LEDGER);
        const text = typeof raw === 'string' ? raw : JSON.stringify(raw || '');
        size = text ? text.length : 0;
      }
    } catch (e) {}
    let count = 0;
    try { count = LOG.count(LOG.KEY_LEDGER); } catch (e) {}
    return { count: count, size: size };
  },

  storageBytes() {
    let total = 0;
    try {
      const info = wx.getStorageInfoSync ? wx.getStorageInfoSync() : null;
      if (info && Array.isArray(info.keys)) {
        info.keys.forEach(function (k) {
          if (k.indexOf('fenli.v1.') !== 0) return;
          try {
            const v = wx.getStorageSync(k);
            total += JSON.stringify(v === '' ? null : v).length;
          } catch (e) {}
        });
      }
    } catch (e) {}
    return total;
  },

  /* ---------------- 清除本地所有数据 ---------------- */

  onWipeAll() {
    if (this.data.busy) return;
    const self = this;
    // 第 1 关：把后果说清楚，并提醒先备份
    wx.showModal({
      title: '清除本地所有数据',
      content: '将删除本机上这本账的全部内容：账单、分类、标签、账户、预算、规则、订阅，以及所有备份与导出文件。\n\n'
        + '建议先「备份为 Excel」并发给自己。\n\n确定要继续吗？',
      confirmText: '我已备份', cancelText: '取消',
      success(r1) { if (r1.confirm) self.wipeStep2(); },
    });
  },

  wipeStep2() {
    const self = this;
    let usage = { totalText: '0 B', totalFiles: 0, recordCount: 0 };
    try { usage = this.usageReport(); } catch (e) {}
    // 第 2 关：把「要删掉多少」摆出来，数字对不上时用户能及时收手
    wx.showModal({
      title: '再确认一次',
      content: '即将删除：\n账单 ' + (usage.recordCount || this.data.billCount) + ' 笔\n'
        + '账户 ' + this.data.accountCount + ' 个\n'
        + '本机文件 ' + usage.totalFiles + ' 个，共 ' + usage.totalText + '\n\n这一步会覆盖整本账本。',
      confirmText: '确认删除', cancelText: '再想想', confirmColor: '#c0392b',
      success(r2) { if (r2.confirm) self.wipeStep3(); },
    });
  },

  wipeStep3() {
    const self = this;
    // 第 3 关：最终确认。简账本清空后会留一条撤销检查点，这点必须如实写，
    // 不能照抄工量本「无法恢复」——否则用户以为没救，其实还能退回来。
    wx.showModal({
      title: '最后确认',
      content: '清除后账本回到刚装好时的样子（一套默认分类 / 账户 + 空账单）。\n\n'
        + '本机只会保留最后一次「撤销上一步」的入口；再记一笔账或切换账号之后就真的找不回了。\n\n'
        + '确定清除全部数据吗？',
      confirmText: '清除全部数据', cancelText: '取消', confirmColor: '#c0392b',
      success(r3) { if (r3.confirm) self.doWipe(); },
    });
  },

  doWipe() {
    wx.showLoading({ title: '正在清除' });
    const out = S.resetAll();
    wx.hideLoading();
    if (!out || !out.ok) {
      wx.showModal({
        title: '清除失败',
        content: (out && out.message) || '请重试；如果一直失败，可以重启小程序后再试。',
        showCancel: false,
      });
      return;
    }
    // 备份 / 导出文件是本机文件，resetAll 只清 Storage，这里单独按白名单删。
    let removed = { removed: 0, failed: 0 };
    try {
      const info = EF.scan(this.fileManager(), this.filePathBase());
      if (info.files && info.files.length) {
        removed = EF.remove(this.fileManager(), this.filePathBase(), info.files);
      }
    } catch (e) {}
    LOG.clear(LOG.KEY_LEDGER);
    this.refresh();
    wx.showModal({
      title: '已清除',
      content: '账本已回到初始状态'
        + (removed.removed ? '，并删除 ' + removed.removed + ' 个本机文件' : '')
        + (out.undoAvailable === false
          ? '。\n\n本机存储空间不足，撤销记录未能保存，本次清空无法通过「撤销上一步」退回。'
          : '。\n\n如果误操作，可以在「撤销上一步」退回。'),
      showCancel: false,
      success() { wx.switchTab({ url: '/pages/index/index' }); },
    });
  },
}));
