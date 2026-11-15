const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const RU = require('../../utils/rules');

const PRESET_RULES = [
  { keyword: '外卖', type: 'expense', category: '餐饮', tags: [] },
  { keyword: '餐', type: 'expense', category: '餐饮', tags: [] },
  { keyword: '打车', type: 'expense', category: '交通', tags: [] },
  { keyword: '超市', type: 'expense', category: '购物', tags: [] },
  { keyword: '话费', type: 'expense', category: '通讯', tags: [] },
  { keyword: '工资', type: 'income', category: '工资', tags: [] },
  { keyword: '红包', type: 'income', category: '红包', tags: [] },
  { keyword: '立减券', type: 'expense', category: '餐饮', tags: ['优惠'] },
];

function nameMap(list) {
  const m = {};
  (list || []).forEach(function (x) { if (x && x.id) m[x.id] = x.name || ''; });
  return m;
}

Page(KB.withKeyboard({
  data: {
    pane: 'rules',
    ruleRows: [], tplRows: [],
    showEditor: false, editor: 'rule', editId: '', formError: '',
    form: {
      keyword: '', type: 'expense', category_id: '', account_id: '',
      tag_ids: [], priority: '0', enabled: true,
      name: '', amount: '', note: '',
    },
    categoryNames: [], categoryIds: [], categoryIndex: 0,
    accountNames: [], accountIds: [], accountIndex: 0,
    tagOptions: [],
  },

  onLoad() { this.refresh(); },
  onShow() { this.refresh(); },
  onAccountSwitch() { this.setData({ showEditor: false }); this.refresh(); },

  refresh() {
    const cats = S.getCategories(), accs = S.getAccounts(), tags = S.getTags();
    const cm = nameMap(cats), am = nameMap(accs), tm = nameMap(tags);
    const ruleRows = S.getRules().slice().sort(function (a, b) {
      return (Number(b.priority) || 0) - (Number(a.priority) || 0);
    }).map(function (r) {
      const bits = [];
      if (r.category_id) bits.push(cm[r.category_id] || '已删除分类');
      if (r.account_id) bits.push(am[r.account_id] || '已删除账户');
      (r.tag_ids || []).forEach(function (id) { bits.push('#' + (tm[id] || '已删除')); });
      return {
        id: r.id, keyword: r.keyword, type: r.type, match: r.match,
        enabled: r.enabled !== false, priority: Number(r.priority) || 0,
        hitCount: Number(r.hit_count) || 0,
        effectText: bits.length ? bits.join(' · ') : '只记录命中，不改字段',
        typeText: r.type === 'income' ? '收' : '支',
        matchText: r.match === 'exact' ? '全等' : (r.match === 'prefix' ? '前缀' : '包含'),
      };
    });
    const tplRows = S.getTemplates().map(function (t) {
      return {
        id: t.id, name: t.name, type: t.type,
        amountText: F.money(t.amount), categoryText: cm[t.category_id] || '默认分类',
        accountText: am[t.account_id] || '默认账户',
        note: t.note, useCount: Number(t.use_count) || 0,
        typeText: t.type === 'income' ? '收入' : '支出',
      };
    });
    this.setData({ ruleRows: ruleRows, tplRows: tplRows });
  },

  switchPane(e) { this.setData({ pane: e.currentTarget.dataset.pane || 'rules', showEditor: false }); },

  // ---------- 编辑弹层：规则与模板共用一个表单 ----------
  openEditor(e) {
    const ds = e.currentTarget.dataset || {};
    const kind = ds.kind === 'template' ? 'template' : 'rule';
    const id = ds.id || '';
    const cats = S.getCategories(), accs = S.getAccounts();
    const src = kind === 'rule'
      ? (S.getRules().find(function (r) { return r.id === id; }) || null)
      : (S.getTemplates().find(function (t) { return t.id === id; }) || null);
    const type = src ? src.type : 'expense';
    const form = kind === 'rule'
      ? {
        keyword: src ? src.keyword : '', type: type,
        category_id: src ? src.category_id : '', account_id: src ? src.account_id : '',
        tag_ids: src ? (src.tag_ids || []).slice() : [],
        priority: src ? String(src.priority || 0) : '0',
        enabled: src ? src.enabled !== false : true,
        name: '', amount: '', note: '',
      }
      : {
        keyword: '', type: type, category_id: src ? src.category_id : '',
        account_id: src ? src.account_id : '', tag_ids: [],
        priority: '0', enabled: true,
        name: src ? src.name : '',
        amount: src && src.amount ? F.money(src.amount).replace(/,/g, '') : '',
        note: src ? src.note : '',
      };
    this.setData({
      showEditor: true, editor: kind, editId: id, formError: '', form: form,
    });
    this.syncPickers(type, form);
  },
  closeEditor() { this.setData({ showEditor: false, formError: '' }); },

  syncPickers(type, form) {
    const cats = S.getCategories().filter(function (c) { return (c.type || 'expense') === type; });
    const accs = S.getAccounts();
    const tagOptions = S.getTags(type).map(function (t) {
      return { id: t.id, name: t.name, selected: (form.tag_ids || []).indexOf(t.id) >= 0 };
    });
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
      tagOptions: tagOptions,
      'form.category_id': ci >= 0 ? cats[ci].id : '',
      'form.account_id': ai >= 0 ? accs[ai].id : '',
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
  onCategory(e) {
    const i = Number(e.detail.value);
    this.setData({ categoryIndex: i, 'form.category_id': this.data.categoryIds[i] || '' });
  },
  onAccount(e) {
    const i = Number(e.detail.value);
    this.setData({ accountIndex: i, 'form.account_id': this.data.accountIds[i] || '' });
  },
  toggleTag(e) {
    const id = e.currentTarget.dataset.id;
    const ids = (this.data.form.tag_ids || []).slice();
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1); else ids.push(id);
    this.setData({
      'form.tag_ids': ids,
      tagOptions: this.data.tagOptions.map(function (t) {
        return { id: t.id, name: t.name, selected: ids.indexOf(t.id) >= 0 };
      }),
    });
  },
  toggleEnabled() { this.setData({ 'form.enabled': !this.data.form.enabled }); },

  saveEditor() {
    const d = this.data, f = d.form;
    if (d.editor === 'rule') {
      if (!String(f.keyword || '').trim()) { this.setData({ formError: '先写个关键词' }); return; }
      const list = S.getRules();
      const old = list.find(function (r) { return r.id === d.editId; }) || {};
      const item = RU.makeRule({
        id: d.editId || '', keyword: f.keyword, type: f.type,
        category_id: f.category_id, account_id: f.account_id,
        tag_ids: f.tag_ids, priority: Number(f.priority) || 0,
        enabled: f.enabled, hit_count: old.hit_count, created_at: old.created_at,
      });
      const next = d.editId
        ? list.map(function (r) { return r.id === d.editId ? item : r; })
        : list.concat([item]);
      S.setRules(next);
    } else {
      if (!String(f.name || '').trim()) { this.setData({ formError: '先写个模板名' }); return; }
      const fen = F.yuanToFen(f.amount || '0');
      if (!fen || fen <= 0) { this.setData({ formError: '金额要大于 0' }); return; }
      const list = S.getTemplates();
      const item = RU.makeTemplate({
        id: d.editId || '', name: f.name, type: f.type, amount: fen,
        category_id: f.category_id, account_id: f.account_id,
        tags: f.tag_ids, note: f.note,
        use_count: (list.find(function (t) { return t.id === d.editId; }) || {}).use_count || 0,
        created_at: (list.find(function (t) { return t.id === d.editId; }) || {}).created_at,
      });
      const next = d.editId
        ? list.map(function (t) { return t.id === d.editId ? item : t; })
        : list.concat([item]);
      S.setTemplates(next);
    }
    this.setData({ showEditor: false, formError: '' });
    this.refresh();
    wx.showToast({ title: '已保存', icon: 'none' });
  },

  toggleRule(e) {
    const id = e.currentTarget.dataset.id;
    S.setRules(S.getRules().map(function (r) {
      return r.id === id ? Object.assign({}, r, { enabled: r.enabled === false }) : r;
    }));
    this.refresh();
  },
  deleteRow(e) {
    const id = e.currentTarget.dataset.id;
    const kind = e.currentTarget.dataset.kind;
    const that = this;
    wx.showModal({
      title: '删除这一条？', content: '只删这条规则 / 模板，已经记下的账单不受影响。',
      confirmText: '删除', confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        if (kind === 'template') S.setTemplates(S.getTemplates().filter(function (x) { return x.id !== id; }));
        else S.setRules(S.getRules().filter(function (x) { return x.id !== id; }));
        that.refresh();
        wx.showToast({ title: '已删除', icon: 'none' });
      },
    });
  },

  seedRules() {
    const cats = S.getCategories(), tags = S.getTags('expense');
    const byCat = {};
    cats.forEach(function (c) { byCat[(c.type || 'expense') + '|' + c.name] = c.id; });
    const byTag = {};
    tags.forEach(function (t) { byTag[t.name] = t.id; });
    const exist = {};
    S.getRules().forEach(function (r) { exist[r.keyword] = true; });
    const add = PRESET_RULES.filter(function (p) { return !exist[p.keyword]; }).map(function (p) {
      return RU.makeRule({
        keyword: p.keyword, type: p.type,
        category_id: byCat[p.type + '|' + p.category] || '',
        tag_ids: (p.tags || []).map(function (n) { return byTag[n] || ''; }).filter(Boolean),
      });
    });
    if (!add.length) { wx.showToast({ title: '常用规则已经在了', icon: 'none' }); return; }
    S.setRules(S.getRules().concat(add));
    this.refresh();
    wx.showToast({ title: '已加入 ' + add.length + ' 条', icon: 'none' });
  },

  // ---------- 模板：一键填入记账页 ----------
  useTemplate(e) {
    const id = e.currentTarget.dataset.id;
    const t = S.getTemplates().find(function (x) { return x.id === id; });
    if (!t) return;
    S.setTemplates(RU.bumpTemplateUse(S.getTemplates(), id));
    const draft = RU.templateToDraft(t);
    draft.date = F.today();
    draft.time = F.today() + ' ' + F.formatTime(new Date()) + ':00';
    getApp().globalData.pendingDraft = draft;
    wx.switchTab({ url: '/pages/index/index' });
  },
  copyLast() {
    const bills = S.getBills();
    if (!bills.length) { wx.showToast({ title: '还没有可以复制的账单', icon: 'none' }); return; }
    const b = bills.slice().sort(function (a, z) {
      return ((z.date || '') + (z.time || '')).localeCompare((a.date || '') + (a.time || ''));
    })[0];
    getApp().globalData.pendingDraft = {
      type: b.type, amount: b.amount, category_id: b.category_id,
      account_id: b.account_id, tags: (b.tags || []).slice(), note: b.note || '',
      date: F.today(), time: F.today() + ' ' + F.formatTime(new Date()) + ':00',
      source: 'manual',
    };
    wx.switchTab({ url: '/pages/index/index' });
  },
}));
