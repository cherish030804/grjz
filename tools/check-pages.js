// 一次性静态校验：WXML 标签配对 + 事件处理函数 + data 字段引用是否错位
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
// 页面清单直接读 app.json，新增页面自动纳入校验，避免两处硬编码不同步。
const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const names = appJson.pages.map(function (p) { return p.split('/').pop(); });
const KB = fs.readFileSync(path.join(root, 'utils/keyboard.js'), 'utf8');
let bad = 0;

// 粗略取出 Page({ data: { ... } }) 第一层（含嵌套）的键与布尔字段名。
// 只用于静态护栏，不需要完整解析 JS。
function dataFields(js) {
  const start = js.search(/data\s*:\s*\{/);
  const out = { keys: [], bools: [] };
  if (start < 0) return out;
  const open = js.indexOf('{', start);
  let depth = 0, end = -1;
  for (let p = open; p < js.length; p++) {
    if (js[p] === '{') depth++;
    else if (js[p] === '}') { depth--; if (!depth) { end = p; break; } }
  }
  const body = js.slice(open + 1, end < 0 ? js.length : end);
  let k;
  const kre = /^\s*([A-Za-z_$][\w$]*)\s*:/gm;
  while ((k = kre.exec(body))) out.keys.push(k[1]);
  const bre = /([A-Za-z_$][\w$]*)\s*:\s*(?:true|false)\s*(?=[,}])/g;
  while ((k = bre.exec(body))) out.bools.push(k[1]);
  return out;
}
// WXML 循环变量 / 字面量 / mixin 注入字段，不算 data 字段。
const REF_WHITELIST = ['item', 'index', 'true', 'false', 'null', 'undefined'];

names.forEach(function (n) {
  const wxmlPath = path.join(root, 'pages', n, n + '.wxml');
  let s = fs.readFileSync(wxmlPath, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const re = /<(\/?)([a-zA-Z0-9-]+)([^>]*?)(\/?)>/g;
  const stack = [];
  let m;
  while ((m = re.exec(s))) {
    const closing = m[1] === '/';
    const tag = m[2];
    const self = m[4] === '/';
    if (closing) {
      const top = stack.pop();
      if (top !== tag) { console.log(n, 'MISMATCH close', tag, 'expected', top); bad++; }
    } else if (!self) stack.push(tag);
  }
  if (stack.length) { console.log(n, 'UNCLOSED', stack.join(' > ')); bad++; }

  const js = fs.readFileSync(path.join(root, 'pages', n, n + '.js'), 'utf8');
  const handlers = [];
  const hre = /(?:bind|catch)[a-zA-Z]+="([^"{}]+)"/g;
  let h;
  while ((h = hre.exec(s))) if (handlers.indexOf(h[1]) < 0) handlers.push(h[1]);
  const missing = handlers.filter(function (name) {
    if (KB.indexOf(name + ' = function') >= 0) return false; // 键盘 mixin 注入的
    return js.indexOf(name + '(') < 0 && js.indexOf(name + ':') < 0 && js.indexOf(name + ' (') < 0;
  });
  if (missing.length) { console.log(n, 'MISSING HANDLERS', missing.join(',')); bad++; }

  // WXML 里 {{obj.field}} 的 obj 必须是对象，不能是布尔开关，也不能是没定义的名字。
  // 1.7.5 前 bills 页把开关 editConfirm 与展示对象 editConfirmData 拆开后忘了改 WXML，
  // 8 个 {{editConfirm.xxx}} 全渲染成空白，用户保存前完全看不到「改成什么了」。
  const fields = dataFields(js);
  // 宽松的「已知名字」白名单：data / setData / 任意对象字面量的键，加上 wx:for 的循环变量。
  // 目的不是做完整 JS 解析，而是只抓「完全没出现过的拼错字段名」与「布尔开关被当对象」。
  const known = [];
  const anyKeyRe = /\b([A-Za-z_$][\w$]*)\s*:/g;
  let ak;
  while ((ak = anyKeyRe.exec(js))) known.push(ak[1]);
  const loopRe = /wx:for-(?:item|index)="([^"]+)"/g;
  let lv;
  while ((lv = loopRe.exec(s))) known.push(lv[1]);
  const refRe = /\{\{\s*!?\s*([A-Za-z_$][\w$]*)\s*\./g;
  let r;
  const badRefs = [];
  while ((r = refRe.exec(s))) {
    const name = r[1];
    if (REF_WHITELIST.indexOf(name) >= 0) continue;
    if (fields.bools.indexOf(name) >= 0) { badRefs.push(name + '（布尔开关被当对象）'); continue; }
    if (known.indexOf(name) < 0) badRefs.push(name + '（data 里没有这个字段）');
  }
  if (badRefs.length) { console.log(n, 'BAD WXML REFS', badRefs.join(', ')); bad++; }
  console.log(n, 'wxml ok, handlers', handlers.length);
});

// 弹层输入框的真机护栏（2026-11-20 修「输入文字 / 密码圆点错位」）：
// 聚焦中的 input 是原生组件，不会被 sheet-body 的滚动带起来，也不会被裁切。
// 只要输入过程中弹层在滚或在逐帧位移，文字就会被画到框外面。三条绑定缺一条就会复现：
//   1) 弹层正文 scroll-y 绑 !kbTyping（键盘弹出期间禁止滚动）；
//   2) 带键盘高度的弹层根节点绑 kb-on（压缩态，让字段一次排完）；
//   3) 有输入框的页面必须用 KB.withKeyboard 注入状态。
names.forEach(function (n) {
  const w = fs.readFileSync(path.join(root, 'pages', n, n + '.wxml'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  const bodies = w.match(/<scroll-view class="sheet-body"[^>]*>/g) || [];
  bodies.forEach(function (b) {
    if (b.indexOf('scroll-y="{{!kbTyping}}"') < 0) {
      console.log(n, 'sheet-body 未绑定 scroll-y="{{!kbTyping}}"', b.slice(0, 60)); bad++;
    }
  });
  const sheets = w.match(/<view class="sheet[^"]*"[^>]*style="bottom:\{\{keyboardHeight\}\}px[^>]*>/g) || [];
  sheets.forEach(function (s) {
    if (s.indexOf('kbCompact') < 0) { console.log(n, '弹层缺少 kbCompact 压缩态', s.slice(0, 60)); bad++; }
  });
  if (/<input|<textarea/.test(w)) {
    const pjs = fs.readFileSync(path.join(root, 'pages', n, n + '.js'), 'utf8');
    if (pjs.indexOf('withKeyboard(') < 0) { console.log(n, '有输入框但没用 withKeyboard 注入键盘状态'); bad++; }
  }
});

// 版本号必须来自 utils/version.js。1.2.0 曾出现 about 页写 v1.2.0、
// 「我的 → 关于分厘」写 v1.0，两处硬编码不同步；此后一律用 data.versionText 绑定。
const VER_SRC = fs.readFileSync(path.join(root, 'utils/version.js'), 'utf8');
if (!/VERSION\s*=\s*'[^']+'/.test(VER_SRC)) {
  console.log('utils/version.js 缺少 VERSION 常量'); bad++;
}
names.forEach(function (n) {
  const w = fs.readFileSync(path.join(root, 'pages', n, n + '.wxml'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  const hard = w.match(/\bv\d+\.\d+(?:\.\d+)?\b/g);
  if (hard) { console.log(n, 'HARDCODED VERSION', hard.join(', ')); bad++; }
  if (w.indexOf('{{versionText}}') >= 0) {
    const pjs = fs.readFileSync(path.join(root, 'pages', n, n + '.js'), 'utf8');
    if (pjs.indexOf("require('../../utils/version')") < 0) {
      console.log(n, 'versionText 未从 utils/version.js 读取'); bad++;
    }
  }
});

// 弹层里不要再出现回退的 transform 动画
const css = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
if (/sheet-in/.test(css)) { console.log('app.wxss 又出现了 sheet-in 动画'); bad++; }

console.log(bad ? 'VALIDATION FAIL' : 'VALIDATION OK');
process.exit(bad ? 1 : 0);
