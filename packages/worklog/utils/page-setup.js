// 工量本页面统一包装：键盘补偿 + 定时器生命周期守卫。
// 顺序很重要：先让 keyboard 注入 keyboardHeight / onKeyboardHeight* 方法并包装
// open*/close*，再由 page-life 包一层 onUnload 清理；page-life 会保留原有 onUnload。
const KB = require('../../../utils/keyboard')
const LIFE = require('./page-life')

function setup(cfg) {
  return LIFE.withTimers(KB.withKeyboard(cfg))
}

module.exports = { setup: setup }
