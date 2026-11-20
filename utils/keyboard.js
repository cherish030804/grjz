// 原生输入框 / 系统键盘的统一适配层。
//
// 真机现象：底部弹层里输入时，正在聚焦的那个输入框，文字（以及密码圆点）会被画到
// 输入框上方，甚至整段消失，看起来像「文字错位」「不显示圆点」。换一个字段输入，
// 错位的又是另一个框 —— 只有当前聚焦的那个会错。
//
// 根因（微信官方文档 + 同层渲染原理）：
//   input 在 focus 期间是「原生组件」，脱离了 WebView 渲染流程，所以
//   1) 它不会被祖先的 scroll-view 滚动带起来，也不会被祖先的 overflow 裁切；
//   2) 祖先节点频繁改 position / 尺寸（键盘高度逐帧回调、弹层逐帧上移）时，
//      原生文字层和输入框背景会各走各的。
//   只要输入过程中弹层在动、或弹层正文在滚，文字就会和框错开。
//
// 对策（三层，缺一层就会复现）：
//   1. 键盘高度不再逐帧应用：按事件自带的 duration 等动画结束，一次性把弹层抬到位
//      （keyboardHeight / sheetMaxHeight），输入过程中弹层不再移动；
//   2. 键盘弹出期间关掉 sheet-body 的滚动（kbTyping → scroll-y=false），
//      微信「把聚焦输入框滚进可视区」的自动滚动也就不会发生，原生文字层不会掉队；
//   3. 同时给弹层加 .kb-on 压缩态（隐藏说明文字、收紧间距），让表单在键盘上方
//      一次排完，不需要滚动就能看到所有字段。
//   输入框本身一律 adjust-position="false"，页面不被上推，抬升全部交给这一层。
//
// 这个文件不依赖 wx，可以直接在冒烟测试里跑。

const BASE_MAX = '78vh';
// 事件没带 duration 时的兜底等待：够键盘动画跑完，又不至于让弹层明显迟到。
const FALLBACK_WAIT = 120;
// 键盘已经打开后，小于这个高度的变化（输入法工具条、候选栏）不动弹层，避免抖动。
const JITTER = 40;

function initial() {
  return { keyboardHeight: 0, sheetMaxHeight: BASE_MAX, kbTyping: false, kbCompact: false };
}

// 键盘弹起时部分安卓会把 vh 按「可视视口」重新计算，用 calc(100vh - ...) 会把弹层压扁。
// 改用 getSystemInfoSync().windowHeight（不含键盘影响的屏幕可用高度）算出确定的 px 值。
function viewportHeight() {
  if (typeof wx === 'undefined' || typeof wx.getSystemInfoSync !== 'function') return 0;
  try { return Number(wx.getSystemInfoSync().windowHeight) || 0; } catch (e) { return 0; }
}

// 位移、压缩态一次 setData 写完：聚焦期间每多改一次布局，原生文字层就多一次错位的机会。
function applyHeight(page, h) {
  if (!page || !page.data) return;
  const vh = viewportHeight();
  // 键盘很高时至少留 240px，别把弹层压成一条；拿不到窗口高度就维持默认 78vh
  const max = h > 0 && vh > 0 ? Math.max(240, vh - h - 24) + 'px' : BASE_MAX;
  if (page.data.keyboardHeight === h && page.data.sheetMaxHeight === max
    && page.data.kbCompact === (h > 0)) return;
  page.setData({ keyboardHeight: h, sheetMaxHeight: max, kbCompact: h > 0 });
}

// duration：键盘动画时长（bindkeyboardheightchange 的 e.detail.duration）。
function setHeight(page, raw, duration) {
  if (!page || !page.data) return;
  const n = Number(raw);
  const h = n > 0 ? Math.round(n) : 0;

  // 1) 先同步 kbTyping：它只切换 scroll-y，不改布局、不触发重排，
  //    用来抢在微信把聚焦输入框滚进可视区之前把弹层正文的滚动关掉。
  //    压缩态 kbCompact 不在这里改：那会多一次布局变化，跟着位移一起延后。
  const typing = h > 0;
  if (page.data.kbTyping !== typing) page.setData({ kbTyping: typing });

  if (page._kbTimer) { clearTimeout(page._kbTimer); page._kbTimer = null; }

  // 收起键盘：输入框已经失焦，立刻落回底部，不用等动画。
  if (h === 0) { page._kbPending = null; applyHeight(page, 0); return; }

  // 已经在同一位置，或只是输入法工具条级别的小变化：不移动，保持文字层稳定。
  if (page.data.keyboardHeight > 0 && Math.abs(page.data.keyboardHeight - h) <= JITTER) {
    page._kbPending = null;
    applyHeight(page, page.data.keyboardHeight);
    return;
  }
  if (page.data.keyboardHeight === h) { page._kbPending = null; return; }

  const d = Number(duration) || 0;
  const wait = Math.min(400, Math.max(0, d) + 60) || FALLBACK_WAIT;
  page._kbPending = h;
  page._kbTimer = setTimeout(function () {
    page._kbTimer = null;
    page._kbPending = null;
    applyHeight(page, h);
  }, wait);
}

// 立刻应用还没落定的高度（冒烟测试用；页面上不需要手动调用）。
function flush(page) {
  if (!page) return;
  if (page._kbTimer) { clearTimeout(page._kbTimer); page._kbTimer = null; }
  const h = page._kbPending;
  page._kbPending = null;
  if (typeof h === 'number') applyHeight(page, h);
}

// 绑定到 input / textarea 的 bindkeyboardheightchange
function onInputHeight(page, e) {
  const d = e && e.detail ? e.detail : {};
  setHeight(page, d.height, d.duration);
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
  out.onKeyboardHeight = function (h, d) { setHeight(this, h, d); };
  out.onKeyboardHeightChange = function (e) { onInputHeight(this, e); };
  out.hideKeyboard = function () { hideKeyboard(this); };
  Object.keys(cfg).forEach(function (k) {
    if (typeof cfg[k] !== 'function') return;
    // 关闭弹层：顺手收起键盘，键盘高度回 0 后弹层自动落回底部。
    if (/^close/.test(k)) {
      out[k] = function () {
        const r = cfg[k].apply(this, arguments);
        hideKeyboard(this);
        return r;
      };
      return;
    }
    // 打开弹层：先把上一次可能残留的键盘状态清掉，避免新弹层一打开正文就是
    // 「不可滚动 + 压缩态」——那种状态只在键入期间成立。
    if (/^open/.test(k)) {
      out[k] = function () {
        if (this.data.kbTyping || this.data.kbCompact || this.data.keyboardHeight) {
          this.setData({
            keyboardHeight: 0, sheetMaxHeight: BASE_MAX, kbTyping: false, kbCompact: false,
          });
        }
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
      page.onKeyboardHeight(res && res.height ? res.height : 0, res && res.duration);
    }
  });
}

module.exports = { initial, setHeight, onInputHeight, hideKeyboard, withKeyboard, broadcast, flush };
