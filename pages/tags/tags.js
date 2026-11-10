const S = require('../../utils/store');
const A = require('../../utils/analytics');

Page({
  data: { items: [], sheet: false, editing: false, form: { id: '', name: '' } },
  onLoad() { this.refresh(); },
  onShow() { if (!this.data.sheet) this.refresh(); },

  refresh() {
    const tags = S.getTags(), bills = S.getBills();
    const stats = {};
    A.byTag(bills, tags).forEach(function (t) { stats[t.id] = t; });
    const items = tags.slice().sort(function (a, b) { return (b.use_count || 0) - (a.use_count || 0); }).map(function (t) {
      const s = stats[t.id];
      return { id: t.id, name: t.name, count: s ? s.count : 0, amountText: s ? s.amountText : '0.00' };
    });
    this.setData({ items: items });
  },

  openAdd() { this.setData({ sheet: true, editing: false, form: { id: '', name: '' } }); },
  openEdit(e) {
    const id = e.currentTarget.dataset.id;
    const t = S.getTags().find(function (x) { return x.id === id; });
    if (!t) return;
    this.setData({ sheet: true, editing: true, form: { id: t.id, name: t.name } });
  },
  closeSheet() { this.setData({ sheet: false }); this.refresh(); },
  onName(e) { this.setData({ 'form.name': e.detail.value }); },

  save() {
    const f = this.data.form;
    const name = (f.name || '').trim();
    if (!name) { wx.showToast({ title: '写个标签名', icon: 'none' }); return; }
    const res = f.id ? S.updateTag(f.id, { name: name }) : S.addTag({ name: name });
    if (!res.ok) { wx.showToast({ title: res.message || '保存失败', icon: 'none' }); return; }
    this.setData({ sheet: false });
    this.refresh();
    wx.showToast({ title: f.id ? '已更新' : '已添加', icon: 'none' });
  },
  remove() {
    const id = this.data.form.id;
    const that = this;
    wx.showModal({
      title: '删除这个标签？', content: '它会从所有账单上摘掉，账单保留。',
      confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        S.removeTag(id);
        that.setData({ sheet: false });
        that.refresh();
        wx.showToast({ title: '已删除', icon: 'none' });
      },
    });
  },
});
