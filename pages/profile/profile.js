const V = require('../../utils/version');
const M = require('../../utils/app-modes');

// 小程序级「我的」：整个小程序唯一的「我的」，也是唯一的一处切换入口。
// 只承载与具体账本无关的事——切换应用、版本与说明；不读写任何一方的账本数据。
// 它是原生 tab 页（见 app.json tabBar），所以不再承担任何一本账的业务设置。
Page({
  data: {
    versionText: V.TEXT,
    worklogEnabled: M.WORKLOG_ENABLED,
    statusBarPx: 20,
    currentKey: '',
    apps: [
      {
        key: 'ledger', name: '分厘记账', tag: '本机账本',
        desc: '记一笔收支，看账单与统计', glyph: '¥',
        chips: ['日常记账', '预算', 'Excel 备份'],
      },
      {
        key: 'worklog', name: '工量本', tag: '本机账本',
        desc: '按项目、员工、单位记工作量', glyph: '▤',
        chips: ['工作记录', '按单位统计', '导入导出'],
      },
    ],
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

  // 每次回到这一页都重新取一次：可能刚在另一本账里点过来
  onShow() {
    this.setData({ currentKey: M.current() });
  },

  onTapApp(e) {
    const key = e.currentTarget.dataset.key;
    if (key === 'worklog') {
      if (!this.data.worklogEnabled) {
        wx.showToast({ title: '工量本还在验收中', icon: 'none' });
        return;
      }
      M.mark('worklog');
      wx.navigateTo({ url: M.WORKLOG_HOME });
      return;
    }
    M.mark('ledger');
    wx.switchTab({ url: M.LEDGER_HOME });
  },

  goLauncher() { wx.navigateTo({ url: M.LAUNCHER }); },
  goAbout() { wx.navigateTo({ url: '/pages/about/about' }); },
  goGuide() { wx.navigateTo({ url: '/pages/guide/guide' }); },
});
