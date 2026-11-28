const LOG = require('../../utils/op-log');

Page({
  data: {
    logs: [],
    countText: '共 0 条',
    days: LOG.RETAIN_DAYS,
  },

  onShow() { this.refresh(); },

  refresh() {
    // list() 内部会先剪掉超过保留期的条目并写回本地存储，
    // 所以打开这一页就等于做了一次「本地过期日志清理」，不必等冷启动。
    const logs = LOG.list(LOG.KEY_LEDGER);
    this.setData({
      logs: logs,
      countText: '共 ' + logs.length + ' 条',
    });
  },

  clear() {
    const that = this;
    wx.showModal({
      title: '清空操作日志？',
      content: '只删除操作记录，不影响账单与基础资料。此操作不可撤销。',
      confirmText: '清空日志',
      confirmColor: '#CF4327',
      success(res) {
        if (!res.confirm) return;
        LOG.clear(LOG.KEY_LEDGER);
        that.refresh();
        wx.showToast({ title: '日志已清空', icon: 'none' });
      },
    });
  },
});
