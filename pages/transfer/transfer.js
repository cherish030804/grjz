const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const T = require('../../utils/transfer');

// 转账在账本里是「一进一出」两条账单，分类只用于让记录自洽。
// 统计层会把 pair_id 全部排除，所以挂哪一类都不会虚增收支或占用预算。
function fallbackCategory(type) {
  const cats = S.getCategories().filter(function (c) { return c.type === type; });
  const other = cats.find(function (c) { return c.name === '其他'; });
  return (other || cats[0] || {}).id || '';
}

Page(KB.withKeyboard({
  data: {
    accounts: [], accountCount: 0,
    pairs: [], pairCount: 0, pairTotalText: '0.00',
    showEditor: false, formError: '',
    form: { amount: '', date: '', from_account_id: '', to_account_id: '', note: '' },
    fromNames: [], fromIds: [], fromIndex: 0,
    toNames: [], toIds: [], toIndex: 0,
  },

  onLoad() { this.refresh(); },
  onShow() { this.refresh(); },
  // 切换账号后表单里可能还留着上一个账本的账户 id，必须整表重建。
  onAccountSwitch() {
    this.setData({ showEditor: false, formError: '' });
    this.refresh();
  },

  refresh() {
    const accounts = S.getAccounts();
    const am = {};
    accounts.forEach(function (a) { am[a.id] = a.name; });
    const balances = A.accountBalances(accounts, S.getBills()).map(function (a) {
      return { id: a.id, name: a.name, icon: a.icon, balanceText: a.balanceText };
    });
    const groups = T.groupPairs(S.getBills());
    const pairs = groups.map(function (g) {
      const out = g.out || {}, inc = g.in || {};
      return {
        pair_id: g.pair_id, date: g.date, note: g.note || '账户间转账',
        amountText: F.money(g.amount),
        fromName: am[out.account_id] || '已删除账户',
        toName: am[inc.account_id] || '已删除账户',
        complete: !!(g.out && g.in),
      };
    });
    const total = groups.reduce(function (s, g) { return s + (g.amount || 0); }, 0);
    this.setData({
      accounts: balances, accountCount: accounts.length,
      pairs: pairs, pairCount: pairs.length, pairTotalText: F.money(total),
    });
  },

  openEditor() {
    if (this.data.accountCount < 2) {
      wx.showToast({ title: '先在「账户管理」里建两个账户', icon: 'none' });
      return;
    }
    const ids = this.data.accounts.map(function (a) { return a.id; });
    this.setData({
      showEditor: true, formError: '',
      fromNames: this.data.accounts.map(function (a) { return a.name; }),
      toNames: this.data.accounts.map(function (a) { return a.name; }),
      fromIds: ids, toIds: ids,
      fromIndex: 0, toIndex: 1,
      form: {
        amount: '', date: F.today(),
        from_account_id: ids[0] || '', to_account_id: ids[1] || '',
        note: '',
      },
    });
  },
  closeEditor() { this.setData({ showEditor: false, formError: '' }); },

  onFormInput(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    const patch = {};
    patch['form.' + field] = e.detail.value;
    this.setData(patch);
  },
  onFrom(e) {
    const i = Number(e.detail.value);
    this.setData({ fromIndex: i, 'form.from_account_id': this.data.fromIds[i] || '' });
  },
  onTo(e) {
    const i = Number(e.detail.value);
    this.setData({ toIndex: i, 'form.to_account_id': this.data.toIds[i] || '' });
  },
  onDate(e) { this.setData({ 'form.date': e.detail.value }); },
  swapAccounts() {
    const d = this.data;
    this.setData({
      fromIndex: d.toIndex, toIndex: d.fromIndex,
      'form.from_account_id': d.form.to_account_id,
      'form.to_account_id': d.form.from_account_id,
    });
  },

  save() {
    const f = this.data.form;
    const fen = F.yuanToFen(f.amount || '0');
    if (!fen || fen <= 0) { this.setData({ formError: '金额要大于 0' }); return; }
    if (!f.from_account_id || !f.to_account_id) { this.setData({ formError: '两个账户都要选' }); return; }
    if (f.from_account_id === f.to_account_id) { this.setData({ formError: '转出和转入不能是同一个账户' }); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date || '')) { this.setData({ formError: '日期不对' }); return; }
    const accounts = S.getAccounts();
    const has = function (id) { return accounts.some(function (a) { return a.id === id; }); };
    if (!has(f.from_account_id) || !has(f.to_account_id)) {
      this.setData({ formError: '账户已不存在，请重新选择' });
      return;
    }
    const res = S.addTransferPair({
      amount: fen, date: f.date,
      from_account_id: f.from_account_id, to_account_id: f.to_account_id,
      expense_category_id: fallbackCategory('expense'),
      income_category_id: fallbackCategory('income'),
      note: String(f.note || '').trim() || '账户间转账',
    });
    if (!res.ok) { this.setData({ formError: '保存失败，请重试' }); return; }
    this.setData({ showEditor: false, formError: '' });
    this.refresh();
    wx.showToast({ title: '已记下 ¥' + F.money(fen), icon: 'none' });
  },

  deletePair(e) {
    const pid = e.currentTarget.dataset.id;
    if (!pid) return;
    const that = this;
    wx.showModal({
      title: '删除这笔转账？',
      content: '转出与转入两条会一起删除，账户余额随之恢复；可以用「撤销上一步」找回。',
      confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        const out = S.removeTransferPair(pid);
        if (!out.ok) { wx.showToast({ title: out.message || '删除失败，请重试', icon: 'none' }); return; }
        that.refresh();
        wx.showToast({ title: '整对已删除', icon: 'none' });
      },
    });
  },

  goAccounts() { wx.navigateTo({ url: '/pages/accounts/accounts' }); },
}));
