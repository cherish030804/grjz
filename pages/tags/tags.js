const KB = require('../../utils/keyboard');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const P = require('../../utils/palette');

// 支出、收入各有一套标签：这里的「支出 / 收入」切换的是两套完全独立的列表，
// 但增删改名、重名校验、最近使用优先排序的规则两套完全一样。
Page(KB.withKeyboard({
  data: {
    type: 'expense', typeText: '支出', countsText: '',
    items: [], sheet: false, editing: false,
    form: { id: '', name: '' },
  },

  // 记账页跳过来时会带上当前收支类型，直接打开对应的一套
  onLoad(options) {
    const type = options && options.type === 'income' ? 'income' : 'expense';
    this.setData({ type: type });
    this.refresh();
  },
  onShow() { if (!this.data.sheet) this.refresh(); },

  refresh() {
    const type = this.data.type;
    const tags = P.withTones(S.getTagsOrdered(type));
    const bills = S.getBills();
    const stats = {};
    A.byTag(bills, tags).forEach(function (t) { stats[t.id] = t; });
    const items = tags.map(function (t) {
      const s = stats[t.id];
      const last = t.last_used_at || '';
      return {
        id: t.id, name: t.name, type: S.tagType(t), tone: t.tone,
        count: s ? s.count : 0,
        amountText: s ? s.amountText : '0.00',
        subText: (last ? '最近 ' + last.slice(5, 10) + ' · ' : '还没用过 · ')
          + (s ? s.count : 0) + ' 笔 · 合计 ' + (s ? s.amountText : '0.00'),
      };
    });
    this.setData({
      typeText: type === 'income' ? '收入' : '支出',
      countsText: '支出 ' + S.getTags('expense').length + ' 个 · 收入 ' + S.getTags('income').length + ' 个',
      items: items,
    });
  },

  switchType(e) {
    const type = e.currentTarget.dataset.type === 'income' ? 'income' : 'expense';
    if (type === this.data.type) return;
    this.setData({ type: type, sheet: false, editing: false, form: { id: '', name: '' } });
    this.refresh();
  },

  openAdd() { this.setData({ sheet: true, editing: false, form: { id: '', name: '' } }); },
  openEdit(e) {
    const id = e.currentTarget.dataset.id;
    const t = S.getTags().find(function (x) { return x.id === id; });
    // 兜底：不允许编辑到另一套的标签
    if (!t || S.tagType(t) !== this.data.type) return;
    this.setData({ sheet: true, editing: true, form: { id: t.id, name: t.name } });
  },
  closeSheet() { this.setData({ sheet: false }); this.refresh(); },
  onName(e) { this.setData({ 'form.name': e.detail.value }); },

  save() {
    const f = this.data.form;
    const name = (f.name || '').trim();
    if (!name) { wx.showToast({ title: '写个标签名', icon: 'none' }); return; }
    // 新增时归属当前这套；改名只改名称，不改变归属
    const res = f.id
      ? S.updateTag(f.id, { name: name })
      : S.addTag({ name: name, type: this.data.type });
    if (!res.ok) { wx.showToast({ title: res.message || '保存失败', icon: 'none' }); return; }
    this.setData({ sheet: false });
    this.refresh();
    wx.showToast({ title: f.id ? '已更新' : '已添加', icon: 'none' });
  },

  // 列表行上的 ×：不进编辑弹层，直接确认删除
  deleteRow(e) { this.confirmRemove(e.currentTarget.dataset.id, ''); },
  remove() { this.confirmRemove(this.data.form.id, this.data.form.name); },
  confirmRemove(id, name) {
    if (!id) return;
    const that = this;
    wx.showModal({
      // 1.7：和分类同一套口径——删除只是「归档」，历史账单上的名字不动。
      title: '归档并删除' + this.data.typeText + '标签' + (name ? ' #' + name : '') + '？',
      content: '删除后这个标签不再出现在记账选项里，已记的账不会变：'
        + '账单会保留当时的标签名' + (name ? '「' + name + '」' : '')
        + '，在明细、统计和 Excel 导出里仍按原标签显示。'
        + '另一套（支出 / 收入）标签不受影响，以后新记账不能再选它。',
      confirmText: '归档并删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        const out = S.removeTag(id);
        if (!out || !out.ok) { wx.showToast({ title: (out && out.message) || '删除失败，请重试', icon: 'none' }); return; }
        that.setData({ sheet: false });
        that.refresh();
        wx.showToast({ title: '已归档并删除，历史账未变', icon: 'none' });
      },
    });
  },
}));
