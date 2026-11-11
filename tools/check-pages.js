// 一次性静态校验：WXML 标签配对 + 事件处理函数是否都存在
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const names = ['index', 'bills', 'stats', 'mine', 'ocr', 'ledger', 'accounts', 'categories', 'tags', 'budget', 'about'];
const KB = fs.readFileSync(path.join(root, 'utils/keyboard.js'), 'utf8');
let bad = 0;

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
  console.log(n, 'wxml ok, handlers', handlers.length);
});

// 弹层里不要再出现回退的 transform 动画
const css = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
if (/sheet-in/.test(css)) { console.log('app.wxss 又出现了 sheet-in 动画'); bad++; }

console.log(bad ? 'VALIDATION FAIL' : 'VALIDATION OK');
process.exit(bad ? 1 : 0);
