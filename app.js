const store = require('./utils/store');
const KB = require('./utils/keyboard');
const identity = require('./utils/identity');

App({
  globalData: {
    appName: '分厘',
    // 跨 tab 传递：编辑草稿、OCR / 文字解析预填充草稿
    pendingEdit: null,
    pendingDraft: null,
  },

  onLaunch() {
    store.init();
    // 本机账号状态：老用户没有这个 key 时会落为「未登录 / 本机账本」，
    // 已有账本原样保留，不做任何搬迁或改写。
    identity.init();
    // 键盘高度全局广播：固定弹层靠它抬到键盘上方，见 utils/keyboard.js
    KB.broadcast();
  },
});
