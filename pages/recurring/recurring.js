const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const RC = require('../../utils/recurring');

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function nameMap(list) {
  const m = {};
  (list || []).forEach(function (x) { if (x && x.id) m[x.id] = x.name || ''; });
  return m;
}
function monthDays() {
  const out = [];
  for (let i = 1; i <= 31; i++) out.push(i + ' 日');
  return out;
}

Page(KB.withKeyboard({
  data: {
    pane: 'templates',
    rows: [], dueRows: [], dueCount: 0, dueTotalText: '0.00',
    subRows: [], subCount: 0, subYearlyText: '0.00',
    showEditor: false, editId: '', formError: '',
    form: {
      name: '', type: 'expense', amount: '', cadence: 'monthly',
      day: '1', interval: '1', enabled: true, note: '',
      category_id: '', account_id: '',
    },
    dayNames: monthDays(), dayIndex: 0,
    categoryNames: [], categoryIds: [], categoryIndex: 0,
    accountNames: [], accountIds: [], accountIndex: 0,
  },

  onLoad() { this.refresh(); },
  onShow() { this.refresh(); },
  // 模板表随账号存档换入换出：切换后表单里的旧分类 / 账户 id 必须一起作废。
  onAccountSwitch() {
    this.setData({ showEditor: false, editId: '', formError: '' });
    this.refresh();
  },

  refresh() {
    const cats = S.getCategories(), accs = S.getAccounts();
    const cm = nameMap(cats), am = nameMap(accs);
    const list = S.getRecurring();
    const byId = {};
    list.forEach(function (t) { if (t && t.id) byId[t.id] = t; });
    const due = RC.dueTemplates(list, F.today());
    const dueById = {};
    let dueCount = 0, dueTotal = 0;
    due.forEach(function (d) {
      dueById[d.id] = d.count;
      dueCount += d.count;
      dueTotal += d.count * ((byId[d.id] && byId[d.id].amount) || 0);
    });
    const rows = list.map(function (t) {
      return {
        id: t.id, name: t.name, amountText: F.money(t.amount),
        typeText: t.type === 'income' ? '收入' : '支出',
        cadenceText: RC.cadenceText(t),
        categoryText: cm[t.category_id] || '未指定分类',
        accountText: am[t.account_id] || '未指定账户',
        enabled: t.enabled !== false,
        dueCount: dueById[t.id] || 0,
        lastText: t.last_generated ? '已记到 ' + t.last_generated : '从下一个周期开始',
      };
    });
    const dueRows = due.map(function (d) {
      const dates = d.dates;
      return {
        id: d.id, name: d.name, amountText: d.amountText, count: d.count,
        datesText: dates.slice(0, 3).join('、') + (dates.length > 3 ? ' 等 ' + dates.length + ' 期' : ''),
      };
    });
    // 订阅看板基于真实账单估算，转账不是消费，先排除。
    const board = RC.subscriptionBoard(A.statBills(S.getBills()), S.getTags(), F.today());
    this.setData({
      rows: rows, dueRows: dueRows, dueCount: dueCount, dueTotalText: F.money(dueTotal),
      subRows: board.rows, subCount: board.count, subYearlyText: board.yearlyText,
    });
  },

  switchPane(e) {
    this.setData({ pane: e.currentTarget.dataset.pane === 'board' ? 'board' : 'templates', showEditor: false });
  },

  // 带当前分栏进说明页，看的是同一节
  goGuide() {
    wx.navigateTo({ url: '/pages/guide/guide?key=' + (this.data.pane === 'board' ? 'board' : 'recurring') });
  },

  // ---------- 补记 ----------
  // 不自动写数据：只在打开时把到期期数算出来，由用户点「补记」确认。
  generateDue(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const id = ds.id || '';
    if (!this.data.dueCount) { wx.showToast({ title: '暂时没有到期的周期账单', icon: 'none' }); return; }
    const that = this;
    wx.showModal({
      title: id ? '补记这一条？' : '补记全部到期账单',
      content: id
        ? '会按模板把漏掉的期数一次记入账本，可以用「撤销上一步」整体撤回。'
        : '共 ' + this.data.dueCount + ' 期，合计 ¥' + this.data.dueTotalText
          + '。补记后可以用「撤销上一步」整体撤回。',
      confirmText: '补记',
      success(res) { if (res.confirm) that.applyDue(id ? [id] : null); },
    });
  },

  applyDue(ids) {
    const list = S.getRecurring();
    const byId = {};
    list.forEach(function (t) { if (t && t.id) byId[t.id] = t; });
    const due = RC.dueTemplates(list, F.today()).filter(function (d) {
      return !ids || ids.indexOf(d.id) >= 0;
    });
    const payloads = [], idMap = {};
    due.forEach(function (d) {
      const t = byId[d.id];
      if (!t || !t.category_id || !t.account_id) return;
      RC.generatePayloads(t, d.dates).forEach(function (p) { payloads.push(p); });
      idMap[d.id] = d.dates[d.dates.length - 1];
    });
    if (!payloads.length) {
      wx.showToast({ title: '模板还缺分类或账户，先改一下', icon: 'none' });
      return { ok: false, error: 'INCOMPLETE_TEMPLATE' };
    }
    const res = S.generateRecurring({ payloads: payloads, nextList: RC.markGenerated(list, idMap) });
    if (!res.ok) {
      this.refresh();
      wx.showModal({ title: '补记失败', content: res.message || '写入失败，账单与模板都未改动', showCancel: false });
      return res;
    }
    this.refresh();
    wx.showToast({ title: '已补记 ' + res.count + ' 笔', icon: 'none' });
    return res;
  },

  // ---------- 模板编辑 ----------
  openEditor(e) {
    const id = (e.currentTarget.dataset || {}).id || '';
    const src = S.getRecurring().find(function (t) { return t.id === id; }) || null;
    const form = {
      name: src ? src.name : '',
      type: src ? src.type : 'expense',
      amount: src && src.amount ? F.money(src.amount).replace(/,/g, '') : '',
      cadence: src ? src.cadence : 'monthly',
      day: src ? String(src.day) : '1',
      interval: src ? String(src.interval || 1) : '1',
      enabled: src ? src.enabled !== false : true,
      note: src ? src.note : '',
      category_id: src ? src.category_id : '',
      account_id: src ? src.account_id : '',
    };
    this.setData({ showEditor: true, editId: id, form: form, formError: '' });
    this.syncPickers(form.type, form);
    this.syncDays(form.cadence, Number(form.day));
  },
  closeEditor() { this.setData({ showEditor: false, formError: '' }); },

  syncPickers(type, form) {
    const cats = S.getCategories().filter(function (c) { return (c.type || 'expense') === type; });
    const accs = S.getAccounts();
    let ci = cats.findIndex(function (c) { return c.id === form.category_id; });
    if (ci < 0) ci = cats.length ? 0 : -1;
    let ai = accs.findIndex(function (a) { return a.id === form.account_id; });
    if (ai < 0) ai = accs.length ? 0 : -1;
    this.setData({
      categoryNames: cats.map(function (c) { return c.name; }),
      categoryIds: cats.map(function (c) { return c.id; }),
      categoryIndex: ci,
      accountNames: accs.map(function (a) { return a.name; }),
      accountIds: accs.map(function (a) { return a.id; }),
      accountIndex: ai,
      'form.category_id': ci >= 0 ? cats[ci].id : '',
      'form.account_id': ai >= 0 ? accs[ai].id : '',
    });
  },
  syncDays(cadence, day) {
    const weekly = cadence === 'weekly';
    const names = weekly ? WEEK : monthDays();
    const idx = weekly ? (day || 0) : Math.max(0, (day || 1) - 1);
    this.setData({
      dayNames: names,
      dayIndex: Math.max(0, Math.min(names.length - 1, idx)),
      'form.day': String(weekly ? Math.max(0, Math.min(6, idx)) : idx + 1),
    });
  },

  onFormInput(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    const patch = {};
    patch['form.' + field] = e.detail.value;
    this.setData(patch);
  },
  pickType(e) {
    const type = e.currentTarget.dataset.type === 'income' ? 'income' : 'expense';
    this.setData({ 'form.type': type, 'form.category_id': '' });
    this.syncPickers(type, this.data.form);
  },
  pickCadence(e) {
    const cadence = e.currentTarget.dataset.cadence === 'weekly' ? 'weekly' : 'monthly';
    this.setData({ 'form.cadence': cadence });
    this.syncDays(cadence, 1);
  },
  onDay(e) {
    const i = Number(e.detail.value);
    const weekly = this.data.form.cadence === 'weekly';
    this.setData({ dayIndex: i, 'form.day': String(weekly ? i : i + 1) });
  },
  onCategory(e) {
    const i = Number(e.detail.value);
    this.setData({ categoryIndex: i, 'form.category_id': this.data.categoryIds[i] || '' });
  },
  onAccount(e) {
    const i = Number(e.detail.value);
    this.setData({ accountIndex: i, 'form.account_id': this.data.accountIds[i] || '' });
  },
  toggleEnabled() { this.setData({ 'form.enabled': !this.data.form.enabled }); },

  saveEditor() {
    const d = this.data, f = d.form;
    if (!String(f.name || '').trim()) { this.setData({ formError: '先给这笔起个名字' }); return; }
    const fen = F.yuanToFen(f.amount || '0');
    if (!fen || fen <= 0) { this.setData({ formError: '金额要大于 0' }); return; }
    if (!f.category_id || !f.account_id) { this.setData({ formError: '分类和账户都要选一个' }); return; }
    const old = S.getRecurring().find(function (t) { return t.id === d.editId; }) || {};
    // 新建模板从「今天」起算到期：下一个周期才提醒，不会倒补一堆历史账单。
    const item = RC.makeRecurring({
      id: d.editId || '', name: f.name, type: f.type, amount: fen,
      category_id: f.category_id, account_id: f.account_id,
      note: f.note, cadence: f.cadence, day: f.day, interval: f.interval,
      enabled: f.enabled, tags: old.tags || [],
      last_generated: old.last_generated || F.today(),
      created_at: old.created_at,
    });
    const list = S.getRecurring();
    S.setRecurring(d.editId
      ? list.map(function (t) { return t.id === d.editId ? item : t; })
      : list.concat([item]));
    this.setData({ showEditor: false, editId: '', formError: '' });
    this.refresh();
    wx.showToast({ title: '已保存', icon: 'none' });
  },

  toggleRow(e) {
    const id = e.currentTarget.dataset.id;
    S.setRecurring(S.getRecurring().map(function (t) {
      return t.id === id ? Object.assign({}, t, { enabled: t.enabled === false }) : t;
    }));
    this.refresh();
  },
  deleteRow(e) {
    const id = e.currentTarget.dataset.id;
    const that = this;
    wx.showModal({
      title: '删除这个模板？', content: '已经按它记下的账单不受影响。',
      confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        S.setRecurring(S.getRecurring().filter(function (t) { return t.id !== id; }));
        that.refresh();
        wx.showToast({ title: '已删除', icon: 'none' });
      },
    });
  },
}));
