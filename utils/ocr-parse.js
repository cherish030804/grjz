// 支付截图文字 -> 记账草稿。
// OCR 服务返回的文本、或用户粘贴的账单文字，都走这一个解析器。
// 备注统一拼成「付款对象 + 交易单号」，例如：拼多多 450000054620261111413599748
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

// 微信「交易详情」页那种截图：商户名在金额附近，单号是独立的一行字段
const SAMPLE_ORDER = [
  '拼多多',
  '等518万+人喜欢',
  '小程序',
  '拼着买才便宜',
  '服务',
  '交易详情',
  '-132.00',
  '拼多多',
  '当前状态  支付成功',
  '支付时间  2026年11月11日 11:47:06',
  '商品  商户单号 XP2526111112004692646850043',
  '71',
  '收单机构  财付通支付科技有限公司',
  '支付方式  零钱通',
  '交易单号  450000054620261111413599748',
  '商户单号  XP2526111112004692646850043',
  '71',
].join('\n');

const HEADER_WORDS = /^(微信支付|支付宝|账单|账单详情|交易成功|支付成功|付款成功|已完成|收付款|交易时间|支付方式|订单信息|服务通知)$/;
const NOISE_LINE = /(订单号|单号|流水号|交易号|支付时间|创建时间|交易时间)/;
// 只作为字段名、不能当商户名的行
const FIELD_LINE = /(当前状态|支付时间|交易时间|商品说明|商品名称|收单机构|支付方式|付款方式|交易单号|商户单号|订单号|交易详情|小程序|喜欢|人喜欢|状态|备注|拼着买|科技有限公司|零钱通|支付成功)/;
const LABEL_ONLY = /^(服务|交易详情|小程序|喜欢|当前状态|支付成功|商品|收单机构|支付方式|付款方式|状态|备注|金额|合计)$/;
const BRAND = /(拼多多|美团|淘宝|天猫|京东|饿了么|滴滴|肯德基|麦当劳|星巴克|瑞幸|蜜雪|喜茶|奈雪|盒马|山姆|沃尔玛|永辉|屈臣氏|优衣库|名创|抖音|快手|携程|12306|微信|支付宝|咖啡|餐厅|超市|便利店|旗舰店)/;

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

function amountLineIndex(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (/[¥￥]/.test(lines[i]) || /^-?\d+\.\d{2}$/.test(lines[i])) return i;
  }
  return -1;
}

// 付款对象：优先「收款方 / 商户名称」这类明确字段，其次在金额附近找品牌名。
// 关键点：不要再把「单号」「服务」「交易详情」这些字段行当成商户名。
function pickMerchant(lines, amountLine) {
  const labelled = /(?:收款方|商户名称|商户|收款人|付款给|转账给|交易对方|对方|收款商家|店名|付款对象)\s*[:：]?\s*(.{2,28})/;
  for (let i = 0; i < lines.length; i++) {
    if (NOISE_LINE.test(lines[i])) continue;
    const m = lines[i].match(labelled);
    if (!m) continue;
    const val = m[1].replace(/(付款方式|支付方式|支付时间|交易时间|商品说明).*$/, '').trim();
    if (val && /[\u4e00-\u9fa5A-Za-z]/.test(val) && !/^\d/.test(val) && !/\d{4,}/.test(val)) return val;
  }

  const candidates = [];
  lines.forEach(function (l, i) {
    if (!/[\u4e00-\u9fa5A-Za-z]/.test(l)) return;
    if (/[¥￥\d]/.test(l)) return;                       // 含金额 / 单号 / 人数
    if (l.length < 2 || l.length > 16) return;
    if (HEADER_WORDS.test(l) || NOISE_LINE.test(l) || FIELD_LINE.test(l) || LABEL_ONLY.test(l)) return;
    let score = 0;
    if (BRAND.test(l)) score += 30;                     // 已知平台名最可信
    if (amountLine >= 0 && Math.abs(i - amountLine) <= 2) score += 20; // 金额下方那行通常是商户
    if (i <= 6) score += 6;
    if (l.length <= 6) score += 4;
    score -= i * 0.2;
    candidates.push({ value: l, score: score });
  });
  if (!candidates.length) return '';
  candidates.sort(function (a, b) { return b.score - a.score; });
  return candidates[0].value;
}

// 交易单号：优先「交易单号」，其次订单号 / 流水号；支持标签与号码分两行的 OCR 结果。
function pickTradeNo(lines) {
  const label = /(?:交易单号|支付订单号|商户订单号|订单编号|订单号|流水号|交易号|商户单号)\s*[:：]?\s*([A-Za-z0-9]{8,})/;
  const groups = [/交易单号|支付订单号/, /订单号|订单编号|商户订单号/, /流水号|交易号/, /商户单号/];
  for (let g = 0; g < groups.length; g++) {
    for (let i = 0; i < lines.length; i++) {
      if (!groups[g].test(lines[i])) continue;
      const m = lines[i].match(label);
      if (m) return m[1];
    }
  }
  // 标签单独一行，号码在下面一两行
  for (let i = 0; i < lines.length; i++) {
    if (!/(交易单号|订单号|流水号|商户单号)/.test(lines[i])) continue;
    for (let j = i + 1; j <= i + 2 && j < lines.length; j++) {
      const m = lines[j].match(/^([0-9]{12,}|[A-Za-z0-9]{16,})$/);
      if (m) return m[1];
    }
  }
  const m = lines.join(' ').match(/(?:^|\s)(\d{16,})(?:\s|$)/);
  return m ? m[1] : '';
}

function buildNote(merchant, tradeNo) {
  if (!merchant) return tradeNo;
  if (!tradeNo) return merchant;
  return merchant + ' ' + tradeNo;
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
  const merchant = pickMerchant(lines, amountLineIndex(lines));
  const tradeNo = pickTradeNo(lines);
  const note = buildNote(merchant, tradeNo);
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
  if (!merchant) missing.push('付款对象');
  if (!tradeNo) missing.push('交易单号');
  if (!hit) missing.push('时间');
  return {
    ok: !!amountFen,
    amountFen: amountFen,
    amountText: amountFen ? F.money(amountFen) : '',
    merchant: merchant,
    tradeNo: tradeNo,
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

module.exports = { parse, SAMPLE, SAMPLE_ORDER, pickMerchant, pickTradeNo, buildNote };
