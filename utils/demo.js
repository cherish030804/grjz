// 示例账本：明确的、可一键清空的演示数据，不会在用户首次打开时悄悄写入。
const F = require('./format');

const EXPENSE_ITEMS = [
  ['cat_e0', ['楼下面馆', '公司食堂', '巷口咖啡', '周末火锅', '外卖午餐', '早餐包子'], 1200, 6800, [0, 7]],
  ['cat_e1', ['地铁通勤', '打车回家', '公交充值', '加油', '共享单车'], 300, 4600, [1, 3, 7]],
  ['cat_e2', ['超市日用', '买菜', '网购衬衫', '洗衣液', '手机支架'], 1800, 22000, [2, 7, 6]],
  ['cat_e3', ['房租', '物业费', '电费', '宽带续费'], 6800, 260000, [7]],
  ['cat_e4', ['电影票', '音乐会', '桌游', '展览门票'], 2800, 16800, [5, 6]],
  ['cat_e5', ['药店', '体检', '感冒药'], 1600, 12800, [7]],
  ['cat_e6', ['电子书', '线上课程', '买书'], 2200, 19800, [5]],
  ['cat_e7', ['话费充值', '云会员', '音乐订阅'], 1500, 6800, [4, 7]],
  ['cat_e8', ['同事随礼', '生日礼物', '给家里买东西'], 6800, 38800, [5]],
  ['cat_e9', ['杂项', '手续费', '寄存'], 500, 3600, [6]],
];
const INCOME_ITEMS = [
  ['cat_i0', ['本月工资'], 1280000, 1280000, []],
  ['cat_i1', ['稿费', '周末兼职'], 38000, 120000, []],
  ['cat_i3', ['节日红包', '家人转账'], 8800, 66000, []],
];

function buildDemo() {
  let seed = 20261110;
  function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
  function pick(arr) { return arr[Math.floor(rnd() * arr.length) % arr.length]; }
  function between(a, b) { return Math.round((a + rnd() * (b - a)) / 100) * 100; }

  const today = new Date();
  const bills = [];
  const push = function (date, type, catId, amount, note, tags, accIdx) {
    const d = F.formatDate(date);
    const hh = 7 + Math.floor(rnd() * 14);
    const mm = Math.floor(rnd() * 60);
    bills.push({
      id: 'demo_' + bills.length,
      type: type, amount: amount, category_id: catId, tags: tags,
      date: d,
      time: d + ' ' + F.pad(hh) + ':' + F.pad(mm) + ':00',
      note: note,
      account_id: 'acc_' + accIdx,
      source: 'manual', screenshot_path: '',
      created_at: d + ' ' + F.pad(hh) + ':' + F.pad(mm) + ':00',
      updated_at: d + ' ' + F.pad(hh) + ':' + F.pad(mm) + ':00',
    });
  };

  for (let back = 0; back < 62; back++) {
    const date = F.addDays(today, -back);
    const count = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < count; i++) {
      const item = pick(EXPENSE_ITEMS);
      const tags = item[4].map(function (t) { return 'tag_' + t; });
      if (rnd() > 0.72) tags.push('tag_' + (4 + Math.floor(rnd() * 4)));
      push(date, 'expense', item[0], between(item[2], item[3]), pick(item[1]), tags, Math.floor(rnd() * 4));
    }
  }
  // 工资与额外收入
  for (let m = 0; m < 3; m++) {
    const d = F.addMonths(F.startOfMonth(today), -m);
    d.setDate(10);
    if (d <= today) push(d, 'income', 'cat_i0', 1280000, '本月工资', ['tag_i0'], 2);
  }
  push(F.addDays(today, -12), 'income', 'cat_i1', 68000, '周末兼职', ['tag_i2'], 1);
  push(F.addDays(today, -26), 'income', 'cat_i3', 18800, '节日红包', ['tag_i3'], 0);

  const accounts = [
    { id: 'acc_0', name: '微信', type: 'wechat', initial_balance: 1200000, sort: 0 },
    { id: 'acc_1', name: '支付宝', type: 'alipay', initial_balance: 800000, sort: 1 },
    { id: 'acc_2', name: '银行卡', type: 'bank', initial_balance: 5000000, sort: 2 },
    { id: 'acc_3', name: '现金', type: 'cash', initial_balance: 200000, sort: 3 },
  ];
  const month = F.thisMonth();
  const budgets = [{
    month: month,
    total_budget: 480000,
    category_budgets: {
      cat_e0: 150000, cat_e1: 45000, cat_e2: 90000,
      cat_e3: 260000, cat_e4: 40000, cat_e7: 8000,
    },
  }];
  return { bills: bills, accounts: accounts, budgets: budgets };
}

module.exports = { buildDemo };
