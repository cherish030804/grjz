const WORKLOG_ENABLED = true; // 两套应用均已验收，工量本作为正式入口开放

// 当前所在的应用：只放内存（globalData），不落本地存储。
// 「我的」页用它标出使用者此刻在哪一本账里，冷启动停在 launcher 时为空。
function mark(appKey) {
  try {
    const app = typeof getApp === 'function' ? getApp() : null;
    if (app && app.globalData) app.globalData.appMode = appKey;
  } catch (e) {}
}

function current() {
  try {
    const app = typeof getApp === 'function' ? getApp() : null;
    return (app && app.globalData && app.globalData.appMode) || '';
  } catch (e) {
    return '';
  }
}

module.exports = {
  WORKLOG_ENABLED,
  mark,
  current,
  LAUNCHER: '/pages/launcher/launcher',
  PROFILE: '/pages/profile/profile',
  LEDGER_HOME: '/pages/index/index',
  WORKLOG_HOME: '/packages/worklog/pages/home/home',
};
