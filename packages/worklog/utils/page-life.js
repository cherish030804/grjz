// 工量本页面生命周期统一守卫（只读包装，不改变原有业务流程）。
//
// 真机上有这样一类问题：保存/toast 之后用 setTimeout 延时返回或跳页，
// 如果用户在几百毫秒内自己返回、切账本或切到简账本，回调仍会执行 ——
// 于是出现「没点却跳页」「多退一层」「对已销毁页面 setData」。
//
// 用法：Page(LIFE.withTimers({ ... }))，页内把 setTimeout 换成 this.later(fn, ms)。
// later 会记录句柄，页面 onUnload 时统一清理，并在回调执行前检查页面是否还活着。
// 如果页面本来就有 onUnload，包装后仍会被调用。

function withTimers(cfg) {
  const out = Object.assign({}, cfg || {});
  const origUnload = cfg && cfg.onUnload;

  out.onUnload = function () {
    this._lifeDestroyed = true;
    const list = this._lifeTimers || [];
    for (let i = 0; i < list.length; i++) {
      try { clearTimeout(list[i]); } catch (e) {}
    }
    this._lifeTimers = [];
    if (typeof origUnload === 'function') origUnload.call(this);
  };

  out.later = function (fn, ms) {
    const page = this;
    if (!page._lifeTimers) page._lifeTimers = [];
    const id = setTimeout(function () {
      if (page._lifeDestroyed) return;
      if (typeof fn === 'function') fn.call(page);
    }, ms);
    page._lifeTimers.push(id);
    return id;
  };

  return out;
}

module.exports = { withTimers: withTimers };
