const M = require('../../utils/app-modes');
const store = require('../../utils/store');
const F = require('../../utils/format');

// 只用于展示的问候语，不参与任何账本判定；按本机时间取值。
function greetingOf(date) {
  const h = date.getHours();
  if (h < 6) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

// 简账本本月笔数。读取失败退化为 0，绝不影响入口可用。
function ledgerMonthCount() {
  try {
    const month = String(F.today()).slice(0, 7);
    const bills = store.getBills();
    let n = 0;
    for (let i = 0; i < bills.length; i++) {
      const b = bills[i];
      if (b && typeof b.date === 'string' && b.date.indexOf(month) === 0) n++;
    }
    return n;
  } catch (e) {
    return 0;
  }
}

Page({
  data: {
    worklogEnabled: M.WORKLOG_ENABLED,
    statusBarPx: 20,
    greeting: '',
    ledgerSummary: '',
    worklogSummary: '员工 · 项目 · 单位',
  },

  onLoad() {
    let h = 20;
    try {
      const info = typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null;
      if (info && typeof info.statusBarHeight === 'number' && info.statusBarHeight > 0) {
        h = info.statusBarHeight;
      }
    } catch (e) {}
    this.setData({
      statusBarPx: h,
      greeting: greetingOf(new Date()),
      ledgerSummary: '本月 ' + ledgerMonthCount() + ' 笔',
    });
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
