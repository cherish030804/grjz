const KB = require('./utils/keyboard');

App({
  globalData: {
    appName: '分厘',
    // 跨 tab 传递：编辑草稿、OCR / 文字解析预填充草稿
    pendingEdit: null,
    pendingDraft: null,
  },

  onLaunch() {
    // 仅注册键盘高度广播（通用 UI 能力，不触碰任何账本数据）；
    // 分厘 store / identity 的初始化已迁到 utils/ledgerBoot.js，只在进入记账本时执行。
    KB.broadcast();
  },
});
