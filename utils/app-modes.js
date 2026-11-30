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

// 只在「还没判定过」时写入。给 tab 页 / 冷启动兜底用：
// 这些地方只知道「我这一页属于哪本账」，并不知道用户此刻是否在另一本账里，
// 所以只能补空位，绝不能覆盖用户的主动选择。
function markIfEmpty(appKey) {
  const now = current();
  if (now) return now;
  mark(appKey);
  return appKey;
}

// 主包四个账本 tab 与工量本同名页的对应关系。
// 工量本自己的 tabBar 里「我的」是唯一跳进主包的入口（switchTab 到 /pages/profile/profile），
// 到了「我的」页，底下的原生 tabBar 就是简账本的导航——用户顺手点一下并不等于「我要换账本」。
const WORKLOG_OF_LEDGER_TAB = {
  '/pages/index/index': '/packages/worklog/pages/home/home',
  '/pages/bills/bills': '/packages/worklog/pages/records/records',
  '/pages/stats/stats': '/packages/worklog/pages/statistics/statistics',
  '/pages/mine/mine': '/packages/worklog/pages/manage/manage',
};

// 主包账本 tab 的统一入口守卫：
//   1) 当前是工量本 → 不接管这一页，直接 reLaunch 回工量本的同名页，返回 true；
//   2) 当前是简账本 / 还没判定 → 补空位后返回 false，照常渲染。
// 调用方拿到 true 必须立刻 return，不要再读简账本的数据。
// 第二个参数传 this：同一页实例的 onLoad 与 onShow 会连着触发，只跳一次，
// 避免 reLaunch 连发导致「正在跳转中」的失败。
// 万一跳转不可用（极端环境），返回 false 让页面照常渲染，绝不留白屏，
// 也绝不在跳不走的时候偷偷改写账本状态。
function leaveForWorklog(ledgerPath, ctx) {
  if (current() !== 'worklog') {
    markIfEmpty('ledger');
    return false;
  }
  const url = WORKLOG_OF_LEDGER_TAB[ledgerPath];
  if (!url) return false;
  if (ctx && ctx.__modeJumped) return true;
  try {
    if (typeof wx === 'undefined' || typeof wx.reLaunch !== 'function') return false;
    wx.reLaunch({
      url: url,
      fail() {
        // 跳转真的失败时清掉标志，后续 onShow 才不会被跳过、页面能正常渲染。
        // 同步置位仍然保留：onLoad / onShow 连发时只跳一次，避免两个 reLaunch 互相打架。
        if (ctx) ctx.__modeJumped = false;
      },
    });
    if (ctx) ctx.__modeJumped = true;
  } catch (e) {
    if (ctx) ctx.__modeJumped = false;
    return false;
  }
  return true;
}

// 冷启动 / 从后台回前台时，按入口页路径判定当前应用。
// 启动器与「我的」是小程序级共用页，谁都不属于，保持未判定。
function guessByPath(path) {
  const p = String(path || '');
  if (!p) return '';
  if (p.indexOf('packages/worklog/') === 0) return 'worklog';
  if (p.indexOf('pages/launcher') === 0 || p.indexOf('pages/profile') === 0) return '';
  if (p.indexOf('pages/') === 0) return 'ledger';
  return '';
}

module.exports = {
  WORKLOG_ENABLED,
  mark,
  markIfEmpty,
  current,
  leaveForWorklog,
  guessByPath,
  WORKLOG_OF_LEDGER_TAB,
  LAUNCHER: '/pages/launcher/launcher',
  PROFILE: '/pages/profile/profile',
  LEDGER_HOME: '/pages/index/index',
  WORKLOG_HOME: '/packages/worklog/pages/home/home',
};
