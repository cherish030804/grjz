const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const P = require('../../utils/palette');

const TYPES = [
  { key: 'wechat', name: '微信' }, { key: 'alipay', name: '支付宝' },
  { key: 'bank', name: '银行卡' }, { key: 'cash', name: '现金' }, { key: 'other', name: '其他' },
];

Page(KB.withKeyboard({
  data: {
    items: [], sheet: false, editing: false,
    typeNames: TYPES.map(function (t) { return t.name; }),
    form: { id: '', name: '', typeIndex: 0, typeName: '微信', initial: '' },
  },
  onLoad() { this.refresh(); },
  onShow() { if (!this.data.sheet) this.refresh(); },

  refresh() {
    const accounts = S.getAccounts(), bills = S.getBills();
    const balances = A.accountBalances(accounts, bills);
    const def = S.getMeta().default_account;
    const items = P.withTones(balances).map(function (a) {
      const t = TYPES.find(function (x) { return x.key === a.type; });
      return Object.assign({}, a, {
        typeName: t ? t.name : '其他',
        isDefault: def ? def === a.id : false,
      });
    });
    // 没有显式默认时，第一个账户就是默认
    if (!def && items.length) items[0].isDefault = true;
    this.setData({ items: items });
  },

  openAdd() {
    this.setData({ sheet: true, editing: false, form: { id: '', name: '', typeIndex: 0, typeName: '微信', initial: '0' } });
  },
  openEdit(e) {
    const id = e.currentTarget.dataset.id;
    const a = S.getAccounts().find(function (x) { return x.id === id; });
    if (!a) return;
    const idx = Math.max(0, TYPES.findIndex(function (t) { return t.key === a.type; }));
    this.setData({
      sheet: true, editing: true,
      form: {
        id: a.id, name: a.name, typeIndex: idx,
        typeName: TYPES[idx] ? TYPES[idx].name : '其他',
        initial: F.money(a.initial_balance || 0).replace(/,/g, ''),
      },
    });
  },
  closeSheet() { this.setData({ sheet: false }); this.refresh(); },
  onName(e) { this.setData({ 'form.name': e.detail.value }); },
  onInitial(e) { this.setData({ 'form.initial': e.detail.value }); },
  onTypeChange(e) {
    const idx = Number(e.detail.value);
    this.setData({ 'form.typeIndex': idx, 'form.typeName': TYPES[idx] ? TYPES[idx].name : '其他' });
  },

  save() {
    const f = this.data.form;
    const name = (f.name || '').trim();
    if (!name) { wx.showToast({ title: '给账户起个名字', icon: 'none' }); return; }
    const fen = F.yuanToFen(f.initial || '0');
    if (fen === null || fen < 0) { wx.showToast({ title: '余额填个非负数字', icon: 'none' }); return; }
    const payload = { name: name, type: TYPES[f.typeIndex].key, initial_balance: fen };
    const res = f.id ? S.updateAccount(f.id, payload) : S.addAccount(payload);
    if (!res.ok) { wx.showToast({ title: '保存失败', icon: 'none' }); return; }
    this.setData({ sheet: false });
    this.refresh();
    wx.showToast({ title: f.id ? '已更新' : '已添加', icon: 'none' });
  },
  remove() {
    const id = this.data.form.id;
    const that = this;
    wx.showModal({
      title: '删除这个账户？', content: '有流水的账户不能删除。', confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        const out = S.removeAccount(id);
        if (!out.ok) { wx.showToast({ title: out.message || '删不了', icon: 'none' }); return; }
        that.setData({ sheet: false });
        that.refresh();
        wx.showToast({ title: '已删除', icon: 'none' });
      },
    });
  },
  setDefault() {
    S.setMeta({ default_account: this.data.form.id });
    this.refresh();
    wx.showToast({ title: '已设为默认账户', icon: 'none' });
  },
}));
