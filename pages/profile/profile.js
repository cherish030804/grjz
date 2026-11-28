const V = require('../../utils/version');
const M = require('../../utils/app-modes');

// 小程序级「我的」：只承载两件与具体账本无关的事——切换应用、查看版本。
// 不读写任何一方的账本数据，分厘 / 工量本的业务设置仍留在各自模块里。
Page({
  data: {
    versionText: V.TEXT,
    worklogEnabled: M.WORKLOG_ENABLED,
    statusBarPx: 20,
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

  onTapApp(e) {
    const key = e.currentTarget.dataset.key;
    if (key === 'worklog') {
      if (!this.data.worklogEnabled) return;
      wx.navigateTo({ url: M.WORKLOG_HOME });
      return;
    }
    wx.switchTab({ url: M.LEDGER_HOME });
  },

  goLauncher() { wx.navigateTo({ url: M.LAUNCHER }); },
  goAbout() { wx.navigateTo({ url: '/pages/about/about' }); },
  goGuide() { wx.navigateTo({ url: '/pages/guide/guide' }); },
});
