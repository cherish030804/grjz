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

// 支付宝「账单详情」：大字 -4.88 才是实付，下面 5.00 是优惠前的订单金额
const SAMPLE_DISCOUNT = [
  '账单详情',
  '赖记包子',
  '-4.88',
  '交易成功',
  '订单金额 5.00',
  '到店支付立减券 -0.12',
  '支付时间 2026-11-13 08:56:32',
  '付款方式 花呗',
  '商品说明 收钱码收款',
  '收款方全称 **兴(个人)',
  '订单号 2026111323001436981427238170',
  '商家订单号 17945313880242243336984',
].join('\n');

// 微信支付凭证：实付带 ¥，同屏还有订单金额与优惠
const SAMPLE_WECHAT_COUPON = [
  '微信支付',
  '支付成功',
  '¥4.88',
  '收款方 巷口咖啡（南山店）',
  '订单金额 5.00',
  '微信支付优惠 -0.12',
  '支付方式 零钱',
  '2026-11-13 08:56',
].join('\n');

// 银行扣款短信：一行里同时出现实付、订单金额、优惠和余额
const SAMPLE_BANK_SMS = [
  '【工商银行】您尾号1234的储蓄卡11月13日08时56分支出人民币4.88元，',
  '订单金额5.00元，优惠0.12元，余额1234.56元。',
].join('\n');

// 截图只抄到订单金额和优惠，没有实付大字：按「订单 − 优惠」推算
const SAMPLE_DERIVE = [
  '账单详情',
  '订单金额 5.00',
  '优惠券 -0.12',
  '支付时间 2026-11-13 08:56',
].join('\n');

const HEADER_WORDS = /^(微信支付|支付宝|账单|账单详情|交易成功|支付成功|付款成功|已完成|收付款|交易时间|支付方式|订单信息|服务通知)$/;
const NOISE_LINE = /(订单号|单号|流水号|交易号|支付时间|创建时间|交易时间)/;
// 只作为字段名、不能当商户名的行
const FIELD_LINE = /(当前状态|支付时间|交易时间|商品说明|商品名称|收单机构|支付方式|付款方式|交易单号|商户单号|订单号|交易详情|小程序|喜欢|人喜欢|状态|备注|拼着买|科技有限公司|零钱通|支付成功|全称)/;
const LABEL_ONLY = /^(服务|交易详情|小程序|喜欢|当前状态|支付成功|商品|收单机构|支付方式|付款方式|状态|备注|金额|合计)$/;
const BRAND = /(拼多多|美团|淘宝|天猫|京东|饿了么|滴滴|肯德基|麦当劳|星巴克|瑞幸|蜜雪|喜茶|奈雪|盒马|山姆|沃尔玛|永辉|屈臣氏|优衣库|名创|抖音|快手|携程|12306|微信|支付宝|咖啡|餐厅|超市|便利店|旗舰店)/;

function cleanLines(text) {
  return String(text || '').replace(/\r/g, '').split('\n')
    .map(function (l) { return l.replace(/\s+/g, ' ').trim(); })
    .filter(Boolean);
}

// 金额判定：记账只认「实际付出 / 收到的钱」。
// 优惠券订单的截图里往往同时有 订单金额 5.00、立减 -0.12、实付 -4.88，
// 早期版本按标签权重取数会把 5.00 记成支出，这里按「实付 > 大字金额 > 订单原价」重排。
const DISCOUNT_WORD = /(优惠|立减|满减|折扣|抵扣|减免|券|补贴|返现|找零|减)/;
const ORDER_WORD = /(订单金额|商品金额|商品总额|订单总额|订单原价|原价|应付金额|应付款|应收金额|标价|面额|交易原价|订单合计|商品合计)/;
const PAID_WORD = /(实付|实际支付|实际付款|实际金额|付款金额|支付金额|支付总额|本次支付|本次付款|扣款金额|支出金额|消费金额|交易金额|到账金额|收款金额|实收金额|已付金额|合计|共计|总计|支出|消费|扣款|转出|到账|入账)/;
// 紧挨着数字的实付字段（用 pre 结尾判断，避免「支付奖励 2 积分」被当金额）
const PAID_ADJ = /(实付金额|实付款|实付|实际支付|实际付款|实际金额|付款金额|支付金额|支付总额|本次支付|本次付款|扣款金额|支出金额|消费金额|交易金额|到账金额|收款金额|实收金额|已付金额|合计|共计|总计|支出|消费|扣款|转出|到账|入账)(?:\s*(?:人民币|RMB))?\s*[:：]?\s*[¥￥]?\s*$/;
const BALANCE_WORD = /(余额|可用额度|剩余额度|信用额度)/;
const NUMBER_RE = /-?\d+(?:\.\d{1,2})?/g;

// 日期、时间、长单号不是金额，先抹掉，避免 "2026-11-13" 里的 -11 被当成负数金额
function stripNonMoney(line) {
  return line
    .replace(/20\d{2}[-/年]\d{1,2}[-/月]\d{1,2}日?/g, ' ')
    .replace(/\d{1,2}月\d{1,2}日/g, ' ')
    .replace(/\d{1,2}时\d{1,2}分/g, ' ')
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
    .replace(/(\d)[,，](\d)/g, '$1$2')   // ¥1,286.40 先去掉千分位，别拆成两笔
    .replace(/\d{9,}/g, ' ');
}

function toFen(v) {
  const fen = F.yuanToFen(String(v).replace(/[-+]/g, '').replace(/[,，\s]/g, ''));
  return fen && fen > 0 && fen < 100000000 ? fen : 0;
}

// 标签和金额被 OCR 拆成两行时，用上一两行补上下文
function lineContext(lines, i) {
  for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
    if (/\d/.test(lines[j])) break;
    if (DISCOUNT_WORD.test(lines[j])) return 'discount';
    if (ORDER_WORD.test(lines[j])) return 'order';
    if (PAID_WORD.test(lines[j])) return 'paid';
  }
  return '';
}

function pickAmount(lines) {
  const paid = [], order = [], discounts = [];
  lines.forEach(function (line, i) {
    if (NOISE_LINE.test(line) && !/[¥￥]/.test(line)) return;
    const work = stripNonMoney(line);
    const solo = /^[-¥￥\s]?\d+(?:\.\d{1,2})?\s*元?$/.test(line.trim());
    const ctx = lineContext(lines, i);
    const lineDiscounts = [];
    let m;
    NUMBER_RE.lastIndex = 0;
    while ((m = NUMBER_RE.exec(work))) {
      const v = m[0];
      const pre = work.slice(Math.max(0, m.index - 16), m.index);
      const suf = work.slice(m.index + v.length, m.index + v.length + 4);
      const fen = toFen(v);
      if (!fen) continue;
      const hasSym = /[¥￥]\s*$/.test(pre);
      const hasYuan = /^\s*元/.test(suf);
      const hasDecimal = /\.\d{2}$/.test(v);
      const negative = v.charAt(0) === '-';
      const adjacent = PAID_ADJ.test(pre);
      // 不带 ¥ / 元 / 小数 / 负号 / 实付标签的整数，一律不是金额（尾号、积分、人数）
      if (!hasSym && !hasYuan && !hasDecimal && !negative && !adjacent) continue;
      if (BALANCE_WORD.test(pre)) continue;

      let weight = 0;
      if (ctx === 'discount' || (DISCOUNT_WORD.test(pre) && !adjacent)) {
        lineDiscounts.push(fen);
        continue;
      }
      if (ctx === 'order' || ORDER_WORD.test(pre)) weight = 2;
      else if (ctx === 'paid' || adjacent || PAID_WORD.test(pre)) weight = 30;
      else if (hasSym) weight = /(支付|付款|成功|收款|交易)/.test(line) ? 18 : 14;
      else if (negative && solo) weight = 24;
      else if (negative) weight = 20;
      else if (hasYuan) weight = 12;
      else weight = 10;
      const bucket = weight === 2 ? order : paid;
      bucket.push({ fen: fen, weight: weight, line: i });
    }
    // 一行里出现「满30减5」时只认最小的那个，别把门槛金额也算进优惠
    if (lineDiscounts.length) discounts.push(Math.min.apply(null, lineDiscounts));
  });

  const best = function (list) {
    if (!list.length) return null;
    return list.slice().sort(function (a, b) { return b.weight - a.weight || a.line - b.line; })[0];
  };
  const orderFen = best(order) ? best(order).fen : 0;
  const discountFen = discounts.reduce(function (s, n) { return s + n; }, 0);
  const derived = orderFen && discountFen && discountFen < orderFen ? orderFen - discountFen : 0;

  let chosen = best(paid);
  let derivedUsed = false;
  // 只有「金额 5.00」这类泛标签，且有明确优惠时，按实付推算，别记成优惠前价格
  if (derived && chosen && chosen.fen === orderFen && chosen.weight < 20) {
    chosen = { fen: derived, weight: 20, line: -1 };
    derivedUsed = true;
  }
  if (!chosen && derived) { chosen = { fen: derived, weight: 20, line: -1 }; derivedUsed = true; }
  if (!chosen) chosen = best(order);
  const amountFen = chosen ? chosen.fen : 0;

  let hint = '';
  if (amountFen && orderFen && amountFen !== orderFen) {
    hint = '优惠前 ' + F.money(orderFen)
      + (discountFen ? '，优惠 ' + F.money(discountFen) : '')
      + '，按实付 ' + F.money(amountFen) + ' 记账';
    if (derivedUsed) hint = '没读到实付金额，按「订单 − 优惠」推算 ' + F.money(amountFen) + '，请核对';
  }
  return { fen: amountFen, orderFen: orderFen, discountFen: discountFen, derived: derivedUsed, hint: hint };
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
  // 账单详情类截图：实付大字（带负号）上下一两行就是商户名，
  // 比「收款方全称」这种被 OCR 拆开的字段行更可信。
  if (amountLine >= 0 && /^-\d+\.\d{2}$/.test(lines[amountLine])) {
    const near = [amountLine - 1, amountLine + 1, amountLine - 2, amountLine + 2];
    for (let k = 0; k < near.length; k++) {
      const j = near[k];
      if (j < 0 || j >= lines.length) continue;
      const l = lines[j];
      if (!/[\u4e00-\u9fa5A-Za-z]/.test(l) || /[¥￥\d]/.test(l)) continue;
      if (l.length < 2 || l.length > 16) continue;
      if (HEADER_WORDS.test(l) || NOISE_LINE.test(l) || FIELD_LINE.test(l) || LABEL_ONLY.test(l)) continue;
      return l;
    }
  }
  const labelled = /(?:收款方全称|收款方名称|商户全称|收款方|商户名称|商户|收款人|付款给|转账给|交易对方|对方|收款商家|店名|付款对象)\s*[:：]?\s*(.{2,28})/;
  for (let i = 0; i < lines.length; i++) {
    if (NOISE_LINE.test(lines[i])) continue;
    const m = lines[i].match(labelled);
    if (!m) continue;
    const val = m[1].replace(/(付款方式|支付方式|支付时间|交易时间|商品说明).*$/, '').trim();
    if (/^(全称|名称|简称)/.test(val)) continue;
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

const INCOME_WORD = /(已收款|收款成功|入账|收入|退款|转入|红包已领取|到账|转入零钱|工资)/;
const EXPENSE_WORD = /(已付款|付款成功|支付成功|支出|转账支出|消费|扣款)/;
// 表头「收入/支出」「收/支」、说明行「本笔不计入收入」这类噪声词不是方向证据。
const TYPE_NOISE = /(不计入?收入|不计入?支出|不计收支|非收入|收支明细|账单明细|收入\s*[/／|、\s]\s*支出|收\s*[/／]\s*支)/;
const TYPE_LABEL = /^(?:收\s*[/／]?\s*支|收支类型|交易类型|资金方向|类型)\s*[:：]?\s*(.+)$/;
function pickType(text, lines) {
  const src = Array.isArray(lines) ? lines : String(text || '').split('\n');
  // 定向字段行最可信：「收/支：支出」这类行明确写了本笔方向。
  for (let i = 0; i < src.length; i++) {
    const m = TYPE_LABEL.exec(String(src[i]).trim());
    if (!m) continue;
    if (EXPENSE_WORD.test(m[1])) return 'expense';
    if (INCOME_WORD.test(m[1])) return 'income';
  }
  // 退回全文时先剔掉表头 / 否定语境，否则「收入/支出」「本笔不计入收入」
  // 会把一笔支出判成收入，草稿的收支方向整个反过来。
  const cleaned = src.filter(function (l) { return !TYPE_NOISE.test(String(l)); }).join('\n');
  if (INCOME_WORD.test(cleaned)) return 'income';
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
  const amountInfo = pickAmount(lines);
  const amountFen = amountInfo.fen;
  const merchant = pickMerchant(lines, amountLineIndex(lines));
  const tradeNo = pickTradeNo(lines);
  const note = buildNote(merchant, tradeNo);
  const hit = pickTime(lines);
  const now = new Date();
  const date = hit ? hit.date : F.formatDate(now);
  const time = hit && hit.time ? hit.time : F.formatTime(now);
  const type = pickType(joined, lines);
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
    // 可编辑输入框用不带千分位的纯数字，type="digit" 才不会吃掉逗号
    amountPlain: amountFen ? F.money(amountFen).replace(/,/g, '') : '',
    amountHint: amountInfo.hint,
    amountDetail: {
      orderFen: amountInfo.orderFen,
      discountFen: amountInfo.discountFen,
      derived: amountInfo.derived,
    },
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

module.exports = {
  parse, pickAmount, pickMerchant, pickTradeNo, buildNote,
  SAMPLE, SAMPLE_ORDER, SAMPLE_DISCOUNT, SAMPLE_WECHAT_COUPON, SAMPLE_BANK_SMS, SAMPLE_DERIVE,
};
