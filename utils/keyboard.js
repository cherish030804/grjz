// 原生输入框 / 系统键盘的统一适配层。
//
// 真机现象：编辑分类、修改备注时，正在聚焦的那个输入框里的文字（emoji、数字、中文）
// 会被画到上一行 label 上，看起来像文字重叠、数字乱跳。
// 根因：本项目的页面和底部弹层都是 position: fixed。键盘弹起时微信默认的
// adjust-position 会把页面上推，但 fixed 容器不动，只有原生 input 的文字层跟着上移，
// 于是文字层和输入框背景框错开。
//
// 统一策略（社区验证过的做法）：
//   1. 所有 input / textarea 关闭 adjust-position，页面不再被上推；
//   2. 监听键盘高度，把底部弹层整体抬到键盘上方，并把可滚页留出等高的底部空间；
//   3. 弹层高度随键盘收缩，避免顶部被挤出屏幕。
// 这个文件不依赖 wx，可以直接在冒烟测试里跑。

const BASE_MAX = '78vh';

function initial() {
  return { keyboardHeight: 0, sheetMaxHeight: BASE_MAX };
}

// 键盘弹起时部分安卓会把 vh 按「可视视口」重新计算，用 calc(100vh - ...) 会把弹层压扁。
// 改用 getSystemInfoSync().windowHeight（不含键盘影响的屏幕可用高度）算出确定的 px 值。
function viewportHeight() {
  if (typeof wx === 'undefined' || typeof wx.getSystemInfoSync !== 'function') return 0;
  try { return Number(wx.getSystemInfoSync().windowHeight) || 0; } catch (e) { return 0; }
}

function setHeight(page, raw) {
  if (!page || !page.data) return;
  const n = Number(raw);
  const h = n > 0 ? Math.round(n) : 0;
  if (page.data.keyboardHeight === h) return;
  const vh = viewportHeight();
  // 键盘很高时至少留 240px，别把弹层压成一条；拿不到窗口高度就维持默认 78vh
  const max = h > 0 && vh > 0 ? Math.max(240, vh - h - 24) + 'px' : BASE_MAX;
  page.setData({ keyboardHeight: h, sheetMaxHeight: max });
}

// 绑定到 input / textarea 的 bindkeyboardheightchange
function onInputHeight(page, e) {
  setHeight(page, e && e.detail ? e.detail.height : 0);
}

function hideKeyboard(page) {
  if (typeof wx !== 'undefined' && typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
  setHeight(page, 0);
}

// Page(KB.withKeyboard({...}))：给页面注入键盘状态与两个事件方法。
// 关弹层的方法统一收起键盘，键盘高度回 0 后弹层自动落回底部。
function withKeyboard(cfg) {
  const out = Object.assign({}, cfg);
  out.data = Object.assign({}, cfg.data || {}, initial());
  out.onKeyboardHeight = function (h) { setHeight(this, h); };
  out.onKeyboardHeightChange = function (e) { onInputHeight(this, e); };
  out.hideKeyboard = function () { hideKeyboard(this); };
  Object.keys(cfg).forEach(function (k) {
    if (typeof cfg[k] !== 'function' || !/^close/.test(k)) return;
    out[k] = function () {
      const r = cfg[k].apply(this, arguments);
      hideKeyboard(this);
      return r;
    };
  });
  return out;
}

// app.js 的 onLaunch 调一次：把键盘高度广播给当前页面。
// 兼作 bindkeyboardheightchange 在个别基础库上不触发时的兜底。
function broadcast() {
  if (typeof wx === 'undefined' || typeof wx.onKeyboardHeightChange !== 'function') return;
  wx.onKeyboardHeightChange(function (res) {
    if (typeof getCurrentPages !== 'function') return;
    const list = getCurrentPages() || [];
    const page = list[list.length - 1];
    if (page && typeof page.onKeyboardHeight === 'function') {
      page.onKeyboardHeight(res && res.height ? res.height : 0);
    }
  });
}

module.exports = { initial, setHeight, onInputHeight, hideKeyboard, withKeyboard, broadcast };
