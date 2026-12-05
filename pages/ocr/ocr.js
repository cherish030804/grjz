const KB = require('../../utils/keyboard');
const F = require('../../utils/format');
const S = require('../../utils/store');
const A = require('../../utils/analytics');
const OCR = require('../../utils/ocr-parse');
const RU = require('../../utils/rules');

Page(KB.withKeyboard({
  data: {
    stage: 'pick', imagePath: '', savedPath: '', text: '', endpoint: '',
    result: null, accountNames: [], accountIds: [], accountIndex: 0,
    categoryNames: [], categoryIds: [], categoryIndex: 0,
    history: [],
  },

  onLoad() {
    this.setData({ endpoint: S.getMeta().ocr_endpoint || '' });
    this.refreshHistory();
  },
  onShow() {
    this.setData({ endpoint: S.getMeta().ocr_endpoint || '' });
    this.refreshHistory();
  },

  refreshHistory() {
    const cats = S.getCategories(), tags = S.getTags(), accounts = S.getAccounts();
    const list = A.decorate(S.getBills(), cats, tags, accounts).filter(function (b) { return b.source === 'ocr'; });
    this.setData({ history: list.slice(-5).reverse() });
  },

  chooseAlbum() { this.pick(['album']); },
  // 拍照入口已移除：chooseMedia sourceType:['camera'] 会触发 scope.camera，
  // 而本项目隐私指引只申报「选中的照片或视频」等四类，不含摄像头。
  pick(sourceType) {
    const that = this;
    const done = function (temp) {
      if (!temp) return;
      const saved = that.persist(temp);
      that.setData({ imagePath: saved || temp, savedPath: saved || temp, stage: 'pick' });
    };
    if (wx.chooseMedia) {
      wx.chooseMedia({
        count: 1, mediaType: ['image'], sourceType: sourceType, sizeType: ['compressed'],
        success(res) { done(res.tempFiles && res.tempFiles[0] && res.tempFiles[0].tempFilePath); },
        fail(err) { if (err && err.errMsg && err.errMsg.indexOf('cancel') < 0) wx.showToast({ title: '选图失败', icon: 'none' }); },
      });
    } else {
      wx.chooseImage({
        count: 1, sourceType: sourceType, sizeType: ['compressed'],
        success(res) { done(res.tempFilePaths && res.tempFilePaths[0]); },
        fail(err) { if (err && err.errMsg && err.errMsg.indexOf('cancel') < 0) wx.showToast({ title: '选图失败', icon: 'none' }); },
      });
    }
  },

  persist(temp) {
    try {
      const fs = wx.getFileSystemManager();
      const ext = (temp.match(/\.[a-zA-Z0-9]+$/) || ['.jpg'])[0];
      const dest = wx.env.USER_DATA_PATH + '/ocr_' + Date.now() + ext;
      fs.copyFileSync(temp, dest);
      return dest;
    } catch (e) { return ''; }
  },

  // 有接口才联网；没有接口时页面直接走本地文字解析
  runOcr() {
    const that = this;
    const endpoint = this.data.endpoint;
    const path = this.data.savedPath || this.data.imagePath;
    if (!endpoint || !path) { wx.showToast({ title: '先选一张截图', icon: 'none' }); return; }

    // 上传的是**完整账单截图**，可能含商户名、卡号后四位、姓名、地址。
    // 这一步必须让用户明确知道「会外传到你填的那个地址」——
    // 本项目的隐私指引只申报了本地处理的四类信息，未包含向第三方接口上传。
    // 同一页面内对同一接口只确认一次，避免连续识别时反复弹窗。
    if (this._ocrConsentFor === endpoint) {
      this.uploadOcr(endpoint, path);
      return;
    }
    wx.showModal({
      title: '截图将上传到第三方接口',
      content: '本次会把这张账单截图上传到你填写的接口：' + endpoint + '。截图可能包含商户、金额等信息，请确认该地址可信。',
      confirmText: '同意上传',
      cancelText: '取消',
      success(res) {
        if (!res.confirm) return;
        that._ocrConsentFor = endpoint;
        that.uploadOcr(endpoint, path);
      },
    });
  },

  // 用户同意后才走到这里：读图 → base64 → POST
  uploadOcr(endpoint, path) {
    const that = this;
    let base64 = '';
    try { base64 = wx.getFileSystemManager().readFileSync(path, 'base64'); }
    catch (e) { wx.showToast({ title: '读不到这张图', icon: 'none' }); return; }

    this.setData({ stage: 'loading' });
    wx.showLoading({ title: '识别中', mask: true });
    wx.request({
      url: endpoint, method: 'POST',
      header: { 'content-type': 'application/json' },
      data: { image: base64 }, timeout: 20000,
      success(res) {
        // 全局 loading 遮罩必须先关，再判断页面是否还活着；
        // 否则「识别中」会永久盖住整个小程序（上一轮 _destroyed 前置导致的回归）。
        wx.hideLoading();
        if (that._destroyed) return;
        const d = res.data;
        let text = '';
        if (typeof d === 'string') text = d;
        else if (d && typeof d === 'object') {
          text = d.text || (d.data && d.data.text) || '';
          if (!text && Array.isArray(d.words)) text = d.words.map(function (w) { return w.words || w; }).join('\n');
        }
        if (!text) {
          that.setData({ stage: 'pick' });
          wx.showToast({ title: '接口没返回文字，试试粘贴', icon: 'none' });
          return;
        }
        that.setData({ text: text });
        that.parseText();
      },
      fail() {
        wx.hideLoading();
        if (that._destroyed) return;
        that.setData({ stage: 'pick' });
        wx.showToast({ title: '接口没连上，试试粘贴文字', icon: 'none' });
      },
    });
  },

  onUnload() {
    // 页面卸载时请求可能仍在途，先撤掉全局遮罩，避免最长 20 秒的全屏卡死。
    wx.hideLoading();
    this._destroyed = true;
  },

  onText(e) { this.setData({ text: e.detail.value }); },
  useSample() { this.setData({ text: OCR.SAMPLE, stage: 'pick' }); wx.showToast({ title: '示例文字已填入', icon: 'none' }); },
  backToText() { this.setData({ stage: 'pick' }); },

  parseText() {
    const text = (this.data.text || '').trim();
    if (!text) { wx.showToast({ title: '先粘贴截图上的文字', icon: 'none' }); return; }
    const accounts = S.getAccounts(), categories = S.getCategories();
    const p = OCR.parse(text, { accounts: accounts, categories: categories });
    if (!p.ok) { this.setData({ stage: 'failed', result: null }); return; }

    // 本机规则优先于解析器里写死的关键词提示；只预填，不改写用户已解析到的金额 / 时间。
    const rules = S.getRules();
    const applied = RU.applyRules({
      type: p.type, note: p.note, category_id: '', account_id: '', tags: [],
    }, rules, { categories: categories, accounts: accounts, tags: S.getTags() });
    if (applied.matched) S.setRules(RU.bumpHit(rules, applied.matched.id));
    this._ruleTags = applied.draft.tags.slice();
    const finalCat = applied.draft.category_id || p.categoryId;
    const finalAcc = applied.draft.account_id || p.accountId;
    const finalNote = applied.draft.note || p.note;

    const categoryOptions = categories.filter(function (c) { return c.type === p.type; });
    let categoryIndex = categoryOptions.findIndex(function (c) { return c.id === finalCat; });
    if (categoryIndex < 0) categoryIndex = 0;
    let accountIndex = accounts.findIndex(function (a) { return a.id === finalAcc; });
    if (accountIndex < 0) {
      const def = S.getMeta().default_account;
      accountIndex = Math.max(0, accounts.findIndex(function (a) { return a.id === def; }));
    }
    const cat = categoryOptions[categoryIndex];
    const acc = accounts[accountIndex];
    this.setData({
      stage: 'result',
      accountNames: accounts.map(function (a) { return a.name; }),
      accountIds: accounts.map(function (a) { return a.id; }),
      accountIndex: accountIndex,
      categoryNames: categoryOptions.map(function (c) { return c.name; }),
      categoryIds: categoryOptions.map(function (c) { return c.id; }),
      categoryIndex: categoryIndex,
      result: {
        amountFen: p.amountFen, amountText: p.amountPlain, amountHint: p.amountHint,
        note: finalNote, date: p.date, time: p.time || F.formatTime(new Date()),
        type: p.type,
        accountName: acc ? acc.name : '',
        categoryName: cat ? cat.name : '',
        missingText: p.missing.length ? p.missing.join('、') : '',
      },
    });
  },

  onNote(e) { this.setData({ 'result.note': e.detail.value }); },
  // 核对页的实付金额可以直接改：识别到优惠前的订单金额时，用户能就地纠正
  onAmount(e) {
    const v = e.detail.value;
    const fen = F.yuanToFen(v);
    this.setData({
      'result.amountText': v,
      'result.amountFen': fen && fen > 0 && fen < 100000000 ? fen : 0,
    });
  },
  onAmountBlur() {
    const r = this.data.result;
    if (!r) return;
    this.setData({ 'result.amountText': r.amountFen ? F.money(r.amountFen).replace(/,/g, '') : '0' });
  },
  onType(e) {
    const type = e.currentTarget.dataset.type;
    const categories = S.getCategories().filter(function (c) { return c.type === type; });
    this.setData({
      'result.type': type,
      categoryNames: categories.map(function (c) { return c.name; }),
      categoryIds: categories.map(function (c) { return c.id; }),
      categoryIndex: 0,
      'result.categoryName': categories.length ? categories[0].name : '',
    });
  },
  onAccount(e) {
    const i = Number(e.detail.value);
    this.setData({ accountIndex: i, 'result.accountName': this.data.accountNames[i] || '' });
  },
  onCategory(e) {
    const i = Number(e.detail.value);
    this.setData({ categoryIndex: i, 'result.categoryName': this.data.categoryNames[i] || '' });
  },

  fillForm() {
    const r = this.data.result;
    if (!r) return;
    if (!r.amountFen) { wx.showToast({ title: '金额不对，改一下再填', icon: 'none' }); return; }
    const draft = {
      type: r.type,
      amount: r.amountFen,
      category_id: this.data.categoryIds[this.data.categoryIndex] || '',
      tags: (this._ruleTags || []).slice(),
      date: r.date,
      time: r.date + ' ' + r.time + ':00',
      note: r.note,
      account_id: this.data.accountIds[this.data.accountIndex] || '',
      source: 'ocr',
      screenshot_path: this.data.savedPath,
    };
    getApp().globalData.pendingDraft = draft;
    wx.switchTab({ url: '/pages/index/index' });
  },
  goManual() {
    getApp().globalData.pendingDraft = null;
    wx.switchTab({ url: '/pages/index/index' });
  },
  editHistory(e) {
    getApp().globalData.pendingEdit = e.currentTarget.dataset.id;
    wx.switchTab({ url: '/pages/index/index' });
  },
}));
