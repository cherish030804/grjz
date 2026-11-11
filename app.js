const store = require('./utils/store');
const KB = require('./utils/keyboard');

App({
  globalData: {
    appName: '分厘',
    // 跨 tab 传递：编辑草稿、OCR / 文字解析预填充草稿
    pendingEdit: null,
    pendingDraft: null,
  },

  onLaunch() {
    store.init();
    // 键盘高度全局广播：固定弹层靠它抬到键盘上方，见 utils/keyboard.js
    KB.broadcast();
  },
});
