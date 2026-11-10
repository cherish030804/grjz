const store = require('./utils/store');

App({
  globalData: {
    appName: '分厘',
    // 跨 tab 传递：编辑草稿、OCR / 文字解析预填充草稿
    pendingEdit: null,
    pendingDraft: null,
  },

  onLaunch() {
    store.init();
  },
});
