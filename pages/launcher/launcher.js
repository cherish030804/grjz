const M = require('../../utils/app-modes');

Page({
  data: {
    worklogEnabled: M.WORKLOG_ENABLED,
    statusBarPx: 20,
  },

  onLoad() {
    let h = 20;
    try {
      const info = typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null;
      if (info && typeof info.statusBarHeight === 'number' && info.statusBarHeight > 0) {
        h = info.statusBarHeight;
      }
    } catch (e) {}
    this.setData({ statusBarPx: h });
  },

  goLedger() { M.mark('ledger'); wx.switchTab({ url: M.LEDGER_HOME }); },
  goWorklog() {
    if (!this.data.worklogEnabled) return;
    M.mark('worklog');
    wx.navigateTo({ url: M.WORKLOG_HOME });
  },
  // 「我的」已是原生 tab 页，只能用 switchTab（navigateTo 到 tab 页会被微信拒绝）
  goProfile() { wx.switchTab({ url: M.PROFILE }); },
});
