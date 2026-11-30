const KB = require('./utils/keyboard');
const store = require('./utils/store');
const identity = require('./utils/identity');
const M = require('./utils/app-modes');
const LOG = require('./utils/op-log');

App({
  globalData: {
    appName: '简易分厘记账',
    // 跨 tab 传递：编辑草稿、OCR / 文字解析预填充草稿
    pendingEdit: null,
    pendingDraft: null,
    // 当前所在的应用（ledger / worklog），只放内存，见 utils/app-modes.js
    appMode: '',
    // 工量本分包启动处理的启动失败标志，由 packages/worklog/services/bootstrap.js 写入， welcome/home/manage 读取。
    bootError: '',
  },

  onLaunch() {
    // 合并双入口时这里曾只剩键盘广播，store / identity 被挪到记账页 onLoad 才初始化。
    // 结果：冷启动后直接点「账单 / 统计 / 管理」tab 会读到空账本，默认分类、账户与
    // 身份状态都缺失，后续记一笔、筛选、备份等按钮表现为「点了没反应」。
    // 初始化必须回到 App 级；utils/ledgerBoot.js 只负责标记当前应用，重复调用是幂等的。
    store.init();
    identity.init();
    KB.broadcast();
    // 操作日志只保留最近 14 天：启动时把过期条目从本机真正删掉
    try { LOG.purgeExpired(LOG.KEY_LEDGER); } catch (e) {}
  },

  // 冷启动 / 从后台回前台：按入口页判定当前应用。
  // 这是唯一「不需要用户操作就能知道自己在哪本账」的时机，也只补空位——
  // 用户主动切过账本后，这里绝不覆盖（markIfEmpty）。
  onShow(options) {
    const guess = M.guessByPath(options && options.path);
    if (guess) M.markIfEmpty(guess);
  },
});
