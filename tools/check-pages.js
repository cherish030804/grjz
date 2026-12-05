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
  // WXS 模块名也是合法的对象前缀（如 {{pwd.mask(pwdNewLen)}}），不是 data 字段
  const wxsRe = /<wxs\s+module="([A-Za-z_$][\w$]*)"/g;
  let wm;
  while ((wm = wxsRe.exec(s))) known.push(wm[1]);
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

// 弹层输入框的真机护栏（1.2.2 修「输入文字 / 密码圆点错位、消失」）：
// input 聚焦时会切成独立「原生层」，微信只在聚焦那一瞬间按当时的布局定位一次；
// 此后弹层只要移动或重排，原生文字层就留在旧位置，而 WebView 里的背景与占位符已经移走 ——
// 于是同一处出现两份文字、密码圆点跑到框外。所以含输入框的弹层必须位置全静态：
//   1) 根节点 class 必须带 sheet-form（全屏、top/bottom 固定）；
//   2) 根节点不许绑 style（bottom / max-height 一绑，键盘弹起后就会重新布局）；
//   3) 不许再出现 kbCompact / kb-on 压缩态、kbTyping 滚动锁、sheetMaxHeight（都是聚焦后的重排）；
//   4) 每个输入框必须 adjust-position=false（否则页面被上推，同样是一次位移）。
names.forEach(function (n) {
  const w = fs.readFileSync(path.join(root, 'pages', n, n + '.wxml'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  ['kbCompact', 'kbTyping', 'sheetMaxHeight', "' kb-on'"].forEach(function (token) {
    if (w.indexOf(token) >= 0) { console.log(n, '弹层仍在用键盘态样式', token); bad++; }
  });
  const roots = [];
  // 只认弹层根节点：class 以 sheet 开头且后面紧跟空格或结束（排除 sheet-head / sheet-note 等）
  const rootRe = /<view class="(sheet(?: [^"]*)?)"([^>]*)>/g;
  let rm;
  while ((rm = rootRe.exec(w))) roots.push({ cls: rm[1], attrs: rm[2], start: rm.index, end: rootRe.lastIndex });
  roots.forEach(function (s, k) {
    const until = k + 1 < roots.length ? roots[k + 1].start : w.length;
    const segment = w.slice(s.end, until);
    // 「取消」与主操作必须待在一起：主操作在标题栏时，取消也要在标题栏。
    // 曾经是「保存」在右上、「取消」孤零零留在屏幕最底部，中间隔着一整屏表单，
    // 手动改一笔要跨屏去点，而且底栏贴屏幕底部，键盘一弹就被盖住。
    const footIdx = segment.indexOf('class="sheet-foot');
    if (segment.indexOf('sheet-action') >= 0 && footIdx >= 0 &&
      segment.slice(footIdx).indexOf('>取消<') >= 0) {
      console.log(n, '主操作在标题栏时「取消」不能单独留在底栏', s.cls); bad++;
    }
    if (!/<(?:input|textarea)\b/.test(segment)) return;
    if (s.cls.split(/\s+/).indexOf('sheet-form') < 0) {
      console.log(n, '含输入框的弹层缺少 sheet-form（位置会随键盘变化）', s.cls); bad++;
    }
    if (/style="/.test(s.attrs)) {
      console.log(n, '含输入框的弹层根节点不许绑 style', s.attrs.slice(0, 60)); bad++;
    }
    // 1.2.4：主操作默认放标题栏。底栏在屏幕最底部，键盘一弹就被盖住。
    // 例外：显式标了 .sheet-commit-foot 的弹层把主按钮放底栏（用户要求拇指够得着），
    // 这类弹层必须同时保留标题栏的 × 作为出口，且输入框都在提交栏上方。
    const footAt = segment.indexOf('class="sheet-foot');
    if (footAt >= 0 && segment.slice(footAt).indexOf('btn-primary') >= 0) {
      if (s.cls.split(/\s+/).indexOf('sheet-commit-foot') < 0) {
        console.log(n, '表单弹层的主按钮不能留在底栏（键盘会盖住）', s.cls); bad++;
      }
    }
    if (segment.indexOf('sheet-action') < 0 && segment.indexOf('sheet-close') < 0) {
      console.log(n, '表单弹层标题栏缺少主操作 / 关闭入口', s.cls); bad++;
    }
    if (segment.indexOf('>取消<') < 0 && segment.indexOf('>完成<') < 0) {
      console.log(n, '表单弹层没有可退出的「取消」或「完成」', s.cls); bad++;
    }
  });
  const inputs = w.match(/<(?:input|textarea)\b[^>]*>/g) || [];
  inputs.forEach(function (tag) {
    if (tag.indexOf('adjust-position="{{false}}"') < 0) {
      console.log(n, '输入框缺少 adjust-position="{{false}}"', tag.slice(0, 60)); bad++;
    }
  });
  if (inputs.length) {
    const pjs = fs.readFileSync(path.join(root, 'pages', n, n + '.js'), 'utf8');
    if (pjs.indexOf('withKeyboard(') < 0) { console.log(n, '有输入框但没用 withKeyboard 注入键盘状态'); bad++; }
  }
});

// 密码框：原生掩码在聚焦期间不绘制（一加 Ace 2 Pro 实测：打字时框内空白，退出输入框后才出现），
// 所以密码一律不使用 password 属性，改由 WebView 自绘圆点（.pwd-box / .pwd-view / .pwd-dots），
// 原生输入层整层透明、只当键盘入口。四条缺一条就会退回「看不见输入」：
//   1) 全站不许出现 password="{{true}}"（原生层会画自己的圆点，与自绘圆点重影）；
//   2) 每个 .pwd-native 必须带 data-field + bindfocus + bindblur（自绘光标靠它）；
//   3) 每个 .pwd-native 所在文件必须有 .pwd-view 与 .pwd-dots（否则没有任何可见反馈）；
//   4) 原生层必须双保险隐藏：color: transparent + font-size: 0（少一条可能把明文露出来）。
names.forEach(function (n) {
  const w = fs.readFileSync(path.join(root, 'pages', n, n + '.wxml'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  if (/password="\{\{true\}\}"/.test(w)) {
    console.log(n, '密码框不许再用 password="{{true}}"（原生掩码聚焦时不绘制，改为自绘圆点）'); bad++;
  }
  const natives = w.match(/<input[^>]*class="[^"]*pwd-native[^"]*"[^>]*>/g) || [];
  if (!natives.length) return;
  if (w.indexOf('class="pwd-view') < 0 || w.indexOf('class="pwd-dots"') < 0) {
    console.log(n, '自绘密码框缺少 .pwd-view / .pwd-dots'); bad++;
  }
  natives.forEach(function (tag) {
    ['data-field="', 'bindfocus="onPwdFocus"', 'bindblur="onPwdBlur"', 'adjust-position="{{false}}"'].forEach(function (k) {
      if (tag.indexOf(k) < 0) { console.log(n, '自绘密码框缺少 ' + k, tag.slice(0, 60)); bad++; }
    });
  });
  const pjs = fs.readFileSync(path.join(root, 'pages', n, n + '.js'), 'utf8');
  ['onPwdFocus(', 'onPwdBlur('].forEach(function (fn) {
    if (pjs.indexOf(fn) < 0) { console.log(n, '自绘密码框缺少事件 ' + fn.replace('(', '')); bad++; }
  });
});
{
  const css = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
  const native = (css.match(/\.pwd-native\s*\{[^}]*\}/) || [''])[0];
  if (!native) { console.log('app.wxss 缺少 .pwd-native 规则'); bad++; }
  else {
    if (!/color:\s*transparent/.test(native)) { console.log('.pwd-native 必须 color: transparent（否则明文可见）'); bad++; }
    if (!/font-size:\s*0/.test(native)) { console.log('.pwd-native 必须 font-size: 0（原生文字与光标整层不可见）'); bad++; }
    if (!/position:\s*absolute/.test(native)) { console.log('.pwd-native 必须 absolute 覆盖在 .pwd-box 上'); bad++; }
  }
  const box = (css.match(/\.pwd-box\s*\{[^}]*\}/) || [''])[0];
  if (!/height:\s*88rpx/.test(box)) { console.log('.pwd-box 必须有固定高度（不然打字时框会随圆点行高变）'); bad++; }
  if (!/\.pwd-caret\s*\{[^}]*@keyframes|@keyframes pwd-blink/.test(css)) { console.log('缺少 .pwd-caret 闪烁光标'); bad++; }
}

// 版本号必须来自 utils/version.js。1.2.0 曾出现 about 页写 v1.2.0、
// 「我的 → 关于简易分厘记账」写 v1.0，两处硬编码不同步；此后一律用 data.versionText 绑定。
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

// 说明收纳护栏（1.2.5）：解释文字只保留「影响操作 / 填写规则 / 风险 / 错误」，
// 其余收进 note 信息图标。三条硬约束，防止说明重新堆回页面：
//   1) 页面用了 <note> 就必须在 json 里注册组件，且每个 note 都有 title（弹层不能没有标题）；
//   2) 页面里直接显示的 .sheet-note 单条不超过 60 个字（超了说明该收进图标）；
//   3) 组件本体必须在：wxml 用 root-portal 挂根节点，避免 scroll-view 内 fixed 定位偏移。
const NOTE_MAX = 60;
names.forEach(function (n) {
  const w = fs.readFileSync(path.join(root, 'pages', n, n + '.wxml'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  const notes = w.match(/<note\b[^>]*>/g) || [];
  if (!notes.length) return;
  const pj = JSON.parse(fs.readFileSync(path.join(root, 'pages', n, n + '.json'), 'utf8'));
  if (!pj.usingComponents || !pj.usingComponents.note) {
    console.log(n, '使用了 note 但 json 未注册组件'); bad++;
  }
  notes.forEach(function (tag) {
    const m = /title="([^"]*)"/.exec(tag);
    if (!m || !m[1].trim()) { console.log(n, 'note 缺少 title（弹层标题不能为空）', tag.slice(0, 50)); bad++; }
  });
  // 单条行内说明：取 > 与 < 之间的纯文本长度
  const inline = w.match(/<view[^>]*class="[^"]*sheet-note[^"]*"[^>]*>[\s\S]*?<\/view>/g) || [];
  inline.forEach(function (blk) {
    const text = blk.replace(/<[^>]+>/g, '').replace(/\{\{[^}]*\}\}/g, '').trim();
    if (text.length > NOTE_MAX) {
      console.log(n, '行内说明超过 ' + NOTE_MAX + ' 字（应收进 note 图标）:', text.slice(0, 24) + '…'); bad++;
    }
  });
});

const noteWxml = fs.readFileSync(path.join(root, 'components/note/note.wxml'), 'utf8');
if (noteWxml.indexOf('root-portal') < 0) { console.log('note 组件必须用 root-portal 挂载（否则 scroll-view 内定位会偏）'); bad++; }
if (!fs.existsSync(path.join(root, 'components/note/note.wxss'))) { console.log('缺少 note 组件样式'); bad++; }

// 弹层里不要再出现回退的 transform 动画
const css = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
if (/sheet-in/.test(css)) { console.log('app.wxss 又出现了 sheet-in 动画'); bad++; }

// 双入口合并后曾把 store / identity 初始化从 App.onLaunch 挪到记账页 onLoad，
// 导致冷启动直接进「账单 / 统计 / 管理」tab 时没有默认分类、账户与身份状态。
// 这里是防回归护栏：初始化必须留在 App 启动阶段。
const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
['store.init()', 'identity.init()'].forEach(function (call) {
  if (appJs.indexOf(call) < 0) { console.log('app.js 缺少启动初始化 ' + call); bad++; }
});

// 1.3 功能护栏：密码整体移除；示例数据需二次确认；操作日志页已注册；账本内部无版本。
const storeJs = fs.readFileSync(path.join(root, 'utils/store.js'), 'utf8');
if (/clear_password_hash|hasClearPassword|verifyClearPassword|setClearPassword/.test(storeJs)) {
  console.log('utils/store.js 仍有密码功能残留'); bad++;
}
const mineJs2 = fs.readFileSync(path.join(root, 'pages', 'mine', 'mine.js'), 'utf8');
const mineWxml2 = fs.readFileSync(path.join(root, 'pages', 'mine', 'mine.wxml'), 'utf8');
if (/pwdSheet|openPwdSet|submitPwd|密码/.test(mineJs2 + mineWxml2)) {
  console.log('简账本管理页仍有密码功能残留'); bad++;
}
// 数据管理已独立成二级页（pages/data-management）：管理页只留入口，
// 「载入示例数据」「导入导出」「清除本地所有数据」都在那一页里。
const dmJs = fs.readFileSync(path.join(root, 'pages', 'data-management', 'data-management.js'), 'utf8');
const dmWxml = fs.readFileSync(path.join(root, 'pages', 'data-management', 'data-management.wxml'), 'utf8');
if (mineWxml2.indexOf('goOpLog') < 0 || mineWxml2.indexOf('goDataManagement') < 0) {
  console.log('简账本管理页缺少操作日志 / 数据管理入口'); bad++;
}
if (dmWxml.indexOf('onLoadDemo') < 0) {
  console.log('数据管理页缺少载入示例数据入口'); bad++;
}
if (dmJs.indexOf('wipeStep2') < 0 || dmJs.indexOf('wipeStep3') < 0) {
  console.log('清除本地所有数据未走三道确认'); bad++;
}
// 本地文件占用：日志 / 备份 / 导出要能就地删，删前必须二次确认，删后要刷新占用
[['pages/data-management/data-management', 'log'], ['packages/worklog/pages/data-management/data-management', 'log']].forEach(function (pair) {
  const base = path.join(root, pair[0]);
  const js = fs.readFileSync(base + '.js', 'utf8');
  const wxml = fs.readFileSync(base + '.wxml', 'utf8');
  ['onDeleteUsage', 'deleteUsageGroup', 'refreshUsage'].forEach(function (fn) {
    if (js.indexOf(fn) < 0) { console.log(pair[0] + ' 占用面板缺少 ' + fn); bad++; }
  });
  if (wxml.indexOf('onDeleteUsage') < 0) { console.log(pair[0] + ' 占用面板没有删除入口'); bad++; }
  if (!/showModal\([\s\S]{0,600}?deleteUsageGroup\(/.test(js)) {
    console.log(pair[0] + ' 删除占用文件没有二次确认'); bad++;
  }
});
const srPath = path.join(root, 'packages/worklog/services/storageReport.js');
const sr = fs.readFileSync(srPath, 'utf8');
['reportWithLog', 'purge'].forEach(function (fn) {
  if (sr.indexOf('function ' + fn) < 0) { console.log('工量本占用报表缺少 ' + fn + '()'); bad++; }
});
if (!/key === 'data'\) return[\s\S]{0,80}PROTECTED/.test(sr)) {
  console.log('storageReport.purge 必须拒绝删除账本数据'); bad++;
}
// 导出白名单要覆盖页面真正会生成的文件名，漏一个那种文件就永远清不掉
const efSrc = fs.readFileSync(path.join(root, 'utils/export-files.js'), 'utf8');
['.xlsx', '.csv', '.txt', '.json'].forEach(function (suffix) {
  if (efSrc.indexOf("suffix: '" + suffix + "'") < 0) { console.log('导出文件白名单缺少 ' + suffix); bad++; }
});
// 数据管理页的分区必须与工量本对齐：备份（默认 Excel）→ 本地备份文件 → 恢复 → 导出 → 导入 → 其他
['onBackupExcel', 'onBackupJson', 'onRestoreExcel', 'onRestoreJson',
  'openExportExcel', 'onExportCsv', 'onImportExcel', 'importExcelText'].forEach(function (fn) {
  if (dmWxml.indexOf(fn) < 0) { console.log('数据管理页缺少入口：' + fn); bad++; }
});
// 导入必须能选「添加进当前账本 / 新建账本」，且落点提示随选择变化
if ((dmWxml.match(/data-mode="(?:merge|newBook)"/g) || []).length < 2) {
  console.log('导入预览缺少「添加 / 新建账本」选择'); bad++;
}
if (dmJs.indexOf('commitNewBook') < 0 || dmJs.indexOf('commitMerge') < 0) {
  console.log('导入缺少合并 / 新建账本两条落点'); bad++;
}
// 管理页不得再自己扛导出导入：那些弹层与处理器已迁到数据管理页
['openDataSheet', 'openExportExcel', 'importExcel', 'clearAll', 'loadDemo'].forEach(function (fn) {
  if (typeof mineJs2 === 'string' && mineJs2.indexOf(fn + '(') >= 0) {
    console.log('简账本管理页仍保留数据处理器：' + fn); bad++;
  }
});
if (mineWxml2.indexOf('exportSheet') >= 0 || mineWxml2.indexOf('importSheet') >= 0) {
  console.log('简账本管理页仍保留导出 / 导入弹层'); bad++;
}
// 完整备份模块：文件名前缀与 store 的 JSON 备份必须同源
const lbPath = path.join(root, 'utils/ledger-backup.js');
if (!fs.existsSync(lbPath)) {
  console.log('缺少 utils/ledger-backup.js（完整备份模块）'); bad++;
} else {
  const lb = fs.readFileSync(lbPath, 'utf8');
  if (!/const PREFIX = '分厘备份_'/.test(lb)) { console.log('备份文件前缀不是 分厘备份_'); bad++; }
  ['buildWorkbook', 'parseWorkbook', 'buildJson', 'parseJson', 'validate', 'apply'].forEach(function (fn) {
    if (lb.indexOf('function ' + fn) < 0) { console.log('备份模块缺少 ' + fn); bad++; }
  });
  if (lb.indexOf('S.importAll') < 0) { console.log('恢复没有复用 store.importAll（会写出第二套写入逻辑）'); bad++; }
}
if (mineWxml2.indexOf('{{versionText}}') >= 0 || /utils\/version/.test(mineJs2)) {
  console.log('简账本管理页不应展示版本'); bad++;
}
// 两个操作日志页都要存在并注册
['pages/op-log/op-log', 'packages/worklog/pages/op-log/op-log'].forEach(function (p) {
  if (!fs.existsSync(path.join(root, p + '.js'))) { console.log('缺少操作日志页：' + p); bad++; }
});
// 两本账本的日志页必须同构：hero 卡 + 「共 N 条 · 只保留最近 14 天」+ 行式日志卡。
// 只改一边就会长歪，所以这里按同一份清单逐项卡。
['pages/op-log/op-log', 'packages/worklog/pages/op-log/op-log'].forEach(function (p) {
  const wxml = fs.readFileSync(path.join(root, p + '.wxml'), 'utf8');
  ['card hero', 'hero-title', 'hero-sub', 'hero-note', 'log-row', 'log-dot', 'log-main',
    'log-action', 'log-detail', 'card-flat'].forEach(function (needle) {
    if (wxml.indexOf(needle) < 0) { console.log(p + ' 版式与工量本日志页不一致，缺少 ' + needle); bad++; }
  });
  if (wxml.indexOf('只保留最近 {{days}} 天') < 0) { console.log(p + ' 缺少「只保留最近 N 天」统计口径'); bad++; }
  if (wxml.indexOf('{{countText}}') < 0) { console.log(p + ' 缺少「共 N 条」计数'); bad++; }
  if (wxml.indexOf('清空日志') < 0) { console.log(p + ' 缺少清空日志入口'); bad++; }
  if (/op-head|op-toolbar|op-card/.test(wxml)) { console.log(p + ' 仍是旧版式（op-head / op-toolbar / op-card）'); bad++; }
  const wxss = fs.readFileSync(path.join(root, p + '.wxss'), 'utf8');
  ['hero-title', 'hero-sub', 'hero-note', 'log-row', 'log-dot', 'log-main', 'log-action', 'log-detail'].forEach(function (cls) {
    if (wxss.indexOf('.' + cls) < 0) { console.log(p + '.wxss 缺少 .' + cls); bad++; }
  });
  // 工量本页原先照抄了数据管理页的 wxml 却没带样式，hero 标题/说明退化成正文大小
  if (p.indexOf('packages/worklog') === 0 && wxss.indexOf('@import "../../styles/global.wxss"') < 0) {
    console.log(p + '.wxss 没有引入包内 global.wxss（.btn / .card-flat 会缺样式）'); bad++;
  }
});
// 简账本的写入口必须在数据层收口落日志（页面各写各的必然漏）
[['logOp', '日志写入'], ['billBrief', '账单摘要'], ['billDiff', '账单差异'],
  ['logListDiff', '列表型数据差异'], ['entityDetail', '基础资料摘要']].forEach(function (pair) {
  if (storeJs.indexOf('function ' + pair[0]) < 0) { console.log('store 缺少 ' + pair[0] + '()（' + pair[1] + '）'); bad++; }
});
['记一笔账单', '批量写入账单', '记一笔账户间转账', '删除一笔转账', '补记周期账单',
  '修改账单', '删除账单', '批量修复失效引用', '调整预算', '调整分类顺序', '撤销上一步'].forEach(function (action) {
  if (storeJs.indexOf("logOp('" + action + "'") < 0) { console.log('store 写入口漏记日志：' + action); bad++; }
});
// 日志失败绝不影响业务写入：logOp 必须自己吞掉异常
if (!/function logOp\(action, detail\) \{\s*try \{[\s\S]{0,160}catch \(e\) \{\}/.test(storeJs)) {
  console.log('logOp 没有 try/catch，日志写失败会拖垮记账'); bad++;
}
const opLogJs = fs.readFileSync(path.join(root, 'utils/op-log.js'), 'utf8');
if (!/const RETAIN_DAYS\s*=\s*14\b/.test(opLogJs)) { console.log('操作日志保留期不是 14 天'); bad++; }
if (/const MAX\s*=\s*50\b/.test(opLogJs)) { console.log('操作日志不应再按 50 条截断'); bad++; }
if (opLogJs.indexOf('purgeExpired') < 0) { console.log('操作日志缺少本地过期清理'); bad++; }
if (!/wx\.setStorageSync\(key, JSON\.stringify\(aliveList\)\)|writeRaw\(key, aliveList\)/.test(opLogJs)) {
  console.log('操作日志读取时未把过期条目写回本地'); bad++;
}

// 1.4 账本状态护栏：主包 tab 页只能「补空位」，不能覆盖用户的主动选择。
// 曾经 mine / bills / stats 的 onShow 无条件 mark('ledger')，工量本用户从「我的」
// 顺手点了底下的原生 tabBar 就被悄悄切成简账本——用户没切换，就不该被切换。
const modeJs = fs.readFileSync(path.join(root, 'utils/app-modes.js'), 'utf8');
['markIfEmpty', 'leaveForWorklog', 'guessByPath'].forEach(function (fn) {
  if (modeJs.indexOf('function ' + fn) < 0) { console.log('app-modes 缺少 ' + fn + '()'); bad++; }
});
if (!/if \(now\) return now;/.test(modeJs)) { console.log('markIfEmpty 必须只在空位时写入'); bad++; }
if (appJs.indexOf('guessByPath') < 0) { console.log('app.js 缺少冷启动账本判定'); bad++; }

const LEDGER_TABS = ['index', 'bills', 'stats', 'mine'];
LEDGER_TABS.forEach(function (name) {
  const src = fs.readFileSync(path.join(root, 'pages', name, name + '.js'), 'utf8');
  // 只允许 markIfEmpty，绝不允许无条件 mark('ledger')
  if (/app-modes'\)\.mark\('ledger'\)/.test(src)) {
    console.log('pages/' + name + ' 仍在无条件 mark(\'ledger\')'); bad++;
  }
  if (src.indexOf("leaveForWorklog('/pages/" + name + "/" + name + "'") < 0) {
    console.log('pages/' + name + ' 缺少工量本接管守卫 leaveForWorklog'); bad++;
  }
});
// 记账页的 boot 同样只能补空位
const bootJs = fs.readFileSync(path.join(root, 'utils/ledgerBoot.js'), 'utf8');
if (/M\.mark\('ledger'\)/.test(bootJs)) { console.log('ledgerBoot 仍在无条件 mark(\'ledger\')'); bad++; }

// 工量本分包的表单弹层护栏：上面的 names 只含 app.json.pages（主包），
// 曾导致 worklog 的 5 个含输入框弹层漏检——它们仍是普通 .sheet（贴底、会随键盘重排），
// 正是 1.2.1 真机错位 bug 的形态。这里按子包根补一段，只查核心硬约束：
//   1) 含 input/textarea 的弹层根节点必须带 sheet-form；
//   2) 根节点不许绑 style；
//   3) 主操作（btn-primary）不许留在 sheet-foot（键盘会盖住）；
//   4) 所有 input 必须 adjust-position="{{false}}"；
//   5) 遮罩必须 catchtouchmove，防止滚动穿透。
const WL_ROOT = path.join(root, 'packages', 'worklog', 'pages');
const wlDirs = fs.readdirSync(WL_ROOT).filter(function (d) {
  return fs.existsSync(path.join(WL_ROOT, d, d + '.wxml'));
});
wlDirs.forEach(function (n) {
  const f = path.join(WL_ROOT, n, n + '.wxml');
  const w = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const roots = [];
  const rootRe = /<view class="(sheet(?: [^"]*)?)"([^>]*)>/g;
  let rm;
  while ((rm = rootRe.exec(w))) roots.push({ cls: rm[1], attrs: rm[2], start: rm.index, end: rootRe.lastIndex });
  roots.forEach(function (s, k) {
    const until = k + 1 < roots.length ? roots[k + 1].start : w.length;
    const segment = w.slice(s.end, until);
    if (!/<(?:input|textarea)\b/.test(segment)) return;
    if (s.cls.split(/\s+/).indexOf('sheet-form') < 0) {
      console.log('worklog/' + n, '含输入框的弹层缺少 sheet-form', s.cls); bad++;
    }
    if (/style="/.test(s.attrs)) {
      console.log('worklog/' + n, '含输入框的弹层根节点不许绑 style'); bad++;
    }
    const footAt = segment.indexOf('class="sheet-foot');
    if (footAt >= 0 && segment.slice(footAt).indexOf('btn-primary') >= 0) {
      console.log('worklog/' + n, '表单弹层主按钮不能留在底栏（键盘会盖住）'); bad++;
    }
  });
  (w.match(/<input\b[^>]*>/g) || []).forEach(function (tag) {
    if (tag.indexOf('adjust-position="{{false}}"') < 0) {
      console.log('worklog/' + n, 'input 缺少 adjust-position="{{false}}"', tag.slice(0, 60)); bad++;
    }
  });
  (w.match(/<view class="mask"[^>]*>/g) || []).forEach(function (tag) {
    if (tag.indexOf('catchtouchmove') < 0) {
      console.log('worklog/' + n, '遮罩缺少 catchtouchmove（滚动穿透）'); bad++;
    }
  });
});

/* ---------------------------------------------------------------- */
/* 仓库卫生：入库文件里不许出现真实 AppID                             */
/* ---------------------------------------------------------------- */
// 真实 AppID 只应存在于 project.private.config.json（已被 .gitignore 忽略、不入库）。
// 开发者工具在「详情-基本信息」里改 AppID 时，某些版本会把它写回 project.config.json，
// 提交前若不拦，公开仓库就会多带一次真实值。这里按 git ls-files 逐个检查。
// 兜底：非 git 环境（直接拷目录运行）退化为只查 project.config.json。
(function checkTrackedAppId() {
  const APPID_RE = /wx[0-9a-f]{16}/;
  let files = ['project.config.json'];
  try {
    const out = require('child_process').execSync('git ls-files', { cwd: root, encoding: 'utf8' });
    files = out.split('\n').filter(Boolean);
  } catch (e) {
    // 不在 git 工作区，只查最关键的配置文件
  }
  files.forEach(function (rel) {
    if (rel === 'project.private.config.json') return;
    if (/\.(png|jpg|jpeg|gif|webp|zip|xlsx|ttf|woff2?)$/i.test(rel)) return;
    let text;
    try { text = fs.readFileSync(path.join(root, rel), 'utf8'); } catch (e) { return; }
    if (APPID_RE.test(text)) {
      console.log(rel, '含真实小程序 AppID，应改为 touristappid 并放入 project.private.config.json'); bad++;
    }
  });
})();

console.log(bad ? 'VALIDATION FAIL' : 'VALIDATION OK');
process.exit(bad ? 1 : 0);
