// 支付截图文字 -> 记账草稿。
// OCR 服务返回的文本、或用户粘贴的账单文字，都走这一个解析器。
const F = require('./format');

const SAMPLE = [
  '微信支付',
  '支付成功',
  '¥38.50',
  '收款方  巷口咖啡（南山店）',
  '付款方式  零钱',
  '2026-11-08 14:32',
  '订单号  4200002398202611088812',
].join('\n');

const HEADER_WORDS = /^(微信支付|支付宝|账单|账单详情|交易成功|支付成功|付款成功|已完成|收付款|交易时间|支付方式|订单信息|服务通知)$/;
const NOISE_LINE = /(订单号|单号|流水号|交易单号|商户单号|订单编号|支付时间|创建时间)/;

function cleanLines(text) {
  return String(text || '').replace(/\r/g, '').split('\n')
    .map(function (l) { return l.replace(/\s+/g, ' ').trim(); })
    .filter(Boolean);
}

function pickAmount(lines) {
  const candidates = [];
  lines.forEach(function (line, i) {
    if (NOISE_LINE.test(line) && !/[¥￥]/.test(line)) return;
    let m;
    const labelled = /(?:实付|付款金额|支付金额|交易金额|消费金额|金额|合计|到账金额|收款金额)\s*[:：]?\s*[¥￥]?\s*(-?\d+(?:\.\d{1,2})?)/g;
    while ((m = labelled.exec(line))) candidates.push({ value: m[1], weight: 12, line: i });
    const withSymbol = /[¥￥]\s*(-?\d+(?:\.\d{1,2})?)/g;
    while ((m = withSymbol.exec(line))) candidates.push({ value: m[1], weight: 10, line: i });
    const withYuan = /(-?\d+(?:\.\d{1,2})?)\s*元/g;
    while ((m = withYuan.exec(line))) candidates.push({ value: m[1], weight: 8, line: i });
    if (/^-?\d+\.\d{2}$/.test(line)) candidates.push({ value: line, weight: 7, line: i });
    const negative = /(?:^|[^\d.])(-\d+(?:\.\d{1,2})?)(?!\d)/g;
    while ((m = negative.exec(line))) candidates.push({ value: m[1], weight: 6, line: i });
  });
  const valid = candidates.map(function (c) {
    const fen = F.yuanToFen(String(c.value).replace('-', ''));
    return { fen: fen, weight: c.weight, line: c.line };
  }).filter(function (c) { return c.fen !== null && c.fen > 0 && c.fen < 100000000; });
  if (!valid.length) return 0;
  valid.sort(function (a, b) { return b.weight - a.weight || a.line - b.line; });
  return valid[0].fen;
}

function pickNote(lines) {
  const labelled = /(?:收款方|商户名称|商户|收款人|付款给|转账给|交易对方|对方|收款商家|店名)\s*[:：]?\s*(.{2,28})/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(labelled);
    if (m) {
      const val = m[1].replace(/(付款方式|支付方式|支付时间|交易时间|商品说明).*$/, '').trim();
      if (val && !/^\d/.test(val)) return val;
    }
  }
  const shop = /(咖啡|餐厅|饭店|超市|便利店|商城|旗舰店|书店|药房|医院|影院|地铁|打车|出行|酒店|面馆|茶饮|面包|水果|生鲜|有限公司)/;
  for (let i = 0; i < lines.length; i++) {
    if (shop.test(lines[i]) && !NOISE_LINE.test(lines[i]) && !/[¥￥\d]{6,}/.test(lines[i])) {
      return lines[i].replace(/[¥￥]\s*-?\d+(\.\d+)?/g, '').trim();
    }
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/[\u4e00-\u9fa5]/.test(l) && !HEADER_WORDS.test(l) && !NOISE_LINE.test(l) && l.length <= 24 && !/^\d/.test(l)) return l;
  }
  return '';
}

function pickTime(lines) {
  const text = lines.join(' ');
  let m = text.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})日?\s*(\d{1,2}):(\d{2})/);
  if (m) return { date: m[1] + '-' + F.pad(+m[2]) + '-' + F.pad(+m[3]), time: F.pad(+m[4]) + ':' + m[5] };
  m = text.match(/(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})/);
  if (m) {
    const y = new Date().getFullYear();
    return { date: y + '-' + F.pad(+m[1]) + '-' + F.pad(+m[2]), time: F.pad(+m[3]) + ':' + m[4] };
  }
  m = text.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (m) return { date: m[1] + '-' + F.pad(+m[2]) + '-' + F.pad(+m[3]), time: '' };
  m = text.match(/(今天|昨天)\s*(\d{1,2}):(\d{2})/);
  if (m) {
    const d = m[1] === '昨天' ? F.addDays(new Date(), -1) : new Date();
    return { date: F.formatDate(d), time: F.pad(+m[2]) + ':' + m[3] };
  }
  return null;
}

function pickType(text) {
  if (/(已收款|收款成功|入账|收入|退款|转入|红包已领取|到账|转入零钱|工资)/.test(text)) return 'income';
  return 'expense';
}

function pickAccountType(text) {
  if (/(支付宝|花呗|余额宝)/.test(text)) return 'alipay';
  if (/(微信支付|零钱|微信零钱|微信转账)/.test(text)) return 'wechat';
  if (/(银行|储蓄卡|信用卡|尾号|云闪付|扣款短信)/.test(text)) return 'bank';
  if (/现金/.test(text)) return 'cash';
  return '';
}

const CATEGORY_HINTS = [
  [/咖啡|餐厅|面馆|外卖|茶饮|面包|food|饭|餐饮|奶茶|食堂|烧烤|火锅/, '餐饮'],
  [/地铁|打车|公交|停车|加油|高铁|机票|出行|滴滴|出租车|共享单车/, '交通'],
  [/超市|便利店|商城|旗舰店|淘宝|京东|拼多多|水果|生鲜|服饰|购物/, '购物'],
  [/房租|物业|水电|燃气|宽带|居住/, '居住'],
  [/影院|电影|游戏|演出|KTV|娱乐/, '娱乐'],
  [/药房|医院|诊所|体检|医疗/, '医疗'],
  [/书店|课程|学费|教育|培训/, '教育'],
  [/话费|流量|会员|订阅|通讯/, '通讯'],
  [/红包|礼金|人情|礼物/, '人情'],
];

function parse(text, options) {
  const opts = options || {};
  const lines = cleanLines(text);
  const joined = lines.join('\n');
  const amountFen = pickAmount(lines);
  const note = pickNote(lines);
  const hit = pickTime(lines);
  const now = new Date();
  const date = hit ? hit.date : F.formatDate(now);
  const time = hit && hit.time ? hit.time : F.formatTime(now);
  const type = pickType(joined);
  const accType = pickAccountType(joined);
  const accounts = opts.accounts || [];
  const account = accType ? accounts.find(function (a) { return a.type === accType; }) : null;
  const categories = opts.categories || [];
  let categoryId = '';
  if (note) {
    for (let i = 0; i < CATEGORY_HINTS.length; i++) {
      if (CATEGORY_HINTS[i][0].test(note)) {
        const found = categories.find(function (c) { return c.type === 'expense' && c.name === CATEGORY_HINTS[i][1]; });
        if (found) { categoryId = found.id; break; }
      }
    }
  }
  const missing = [];
  if (!amountFen) missing.push('金额');
  if (!note) missing.push('商户');
  if (!hit) missing.push('时间');
  return {
    ok: !!amountFen,
    amountFen: amountFen,
    amountText: amountFen ? F.money(amountFen) : '',
    note: note,
    date: date,
    time: time,
    type: type,
    accountType: accType,
    accountId: account ? account.id : '',
    accountName: account ? account.name : '',
    categoryId: categoryId,
    missing: missing,
    sourceText: String(text || '').slice(0, 2000),
  };
}

module.exports = { parse, SAMPLE };
