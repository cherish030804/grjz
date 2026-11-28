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

  goLedger() { wx.switchTab({ url: M.LEDGER_HOME }); },
  goWorklog() {
    if (!this.data.worklogEnabled) return;
    wx.navigateTo({ url: M.WORKLOG_HOME });
  },
  goProfile() { wx.navigateTo({ url: M.PROFILE }); },
});
