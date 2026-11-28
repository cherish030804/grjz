const KB = require('./utils/keyboard');
const store = require('./utils/store');
const identity = require('./utils/identity');

App({
  globalData: {
    appName: '简易分厘记账',
    // 跨 tab 传递：编辑草稿、OCR / 文字解析预填充草稿
    pendingEdit: null,
    pendingDraft: null,
  },

  onLaunch() {
    // 合并双入口时这里曾只剩键盘广播，store / identity 被挪到记账页 onLoad 才初始化。
    // 结果：冷启动后直接点「账单 / 统计 / 管理」tab 会读到空账本，默认分类、账户与
    // 身份状态都缺失，后续记一笔、筛选、备份等按钮表现为「点了没反应」。
    // 初始化必须回到 App 级；utils/ledgerBoot.js 只负责标记当前应用，重复调用是幂等的。
    store.init();
    identity.init();
    KB.broadcast();
  },
});
