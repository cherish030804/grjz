// 系统键盘的统一适配层（只服务「页面级」可滚容器，不再参与弹层定位）。
//
// 真机现象（1.2.2 之前一直没修好）：底部弹层里输入时，正在聚焦的那个输入框，文字被画到
// 输入框上方甚至整屏乱飘，同一处同时出现两份文字（占位符 + 输入值），密码框的圆点直接
// 看不见。换一个字段输入，错位的又变成另一个框。
//
// 根因：input 在 focus 期间会切成独立的「原生层」，微信只在聚焦那一瞬间按当时的布局给它
// 定位一次。之后弹层只要发生位移或重排（键盘高度逐帧回调、抬升动画、压缩态、改 max-height、
// vh 重算），原生文字层就留在旧位置，而 WebView 里的背景框、占位符已经移到新位置 ——
// 于是「文字跑到框外」「圆点不见了」「一份输入两份字」。这也解释了为什么只有聚焦中的那个框
// 会出错，以及为什么失焦后立刻恢复正常（原生层销毁、回到同层渲染）。
//
// 对策：含输入框的弹层改成位置全静态的全屏面板（.sheet-form：top/bottom 固定、不绑键盘
// 高度、不绑 max-height、无压缩态），键盘弹起时面板里没有任何节点需要移动，原生层与
// WebView 永远对得上。代价只是键盘会盖住面板下半屏，正在输入的框本来就在上半屏。
//
// 本文件因此只剩一件事：把键盘高度算进「页面级」滚动容器的底部 padding，
// 让被键盘盖住的内容还能往下滚出来。padding 只增加底部空白，不移动任何已有节点，
// 所以不会诱发上面的原生层错位。这个文件不依赖 wx，可以直接在冒烟测试里跑。

function initial() {
  return { keyboardHeight: 0 };
}

// 键盘高度直接写入页面数据：只改页面容器的底部空白，不动弹层、不动输入框。
// 键盘动画期间的多次回调（官方文档说明会多次触发）合并成同一个值即可。
function setHeight(page, raw) {
  if (!page || !page.data) return;
  const n = Number(raw);
  const h = n > 0 ? Math.round(n) : 0;
  if (page.data.keyboardHeight === h) return;
  page.setData({ keyboardHeight: h });
}

// 绑定到 input / textarea 的 bindkeyboardheightchange
function onInputHeight(page, e) {
  const d = e && e.detail ? e.detail : {};
  setHeight(page, d.height);
}

function hideKeyboard(page) {
  if (typeof wx !== 'undefined' && typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
  setHeight(page, 0);
}

// Page(KB.withKeyboard({...}))：给页面注入 keyboardHeight 与事件方法。
// 关弹层的方法顺手把键盘高度归零；打开弹层前先把上一次残留的高度清掉，
// 避免新打开的弹层带着上一次的底部空白。
function withKeyboard(cfg) {
  const out = Object.assign({}, cfg);
  out.data = Object.assign({}, cfg.data || {}, initial());
  out.onKeyboardHeight = function (h) { setHeight(this, h); };
  out.onKeyboardHeightChange = function (e) { onInputHeight(this, e); };
  out.hideKeyboard = function () { hideKeyboard(this); };
  Object.keys(cfg).forEach(function (k) {
    if (typeof cfg[k] !== 'function') return;
    if (/^close/.test(k)) {
      out[k] = function () {
        const r = cfg[k].apply(this, arguments);
        hideKeyboard(this);
        return r;
      };
      return;
    }
    if (/^open/.test(k)) {
      out[k] = function () {
        if (this.data.keyboardHeight) this.setData({ keyboardHeight: 0 });
        return cfg[k].apply(this, arguments);
      };
    }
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
