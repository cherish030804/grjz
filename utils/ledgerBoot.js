const store = require('./store');
const identity = require('./identity');
const M = require('./app-modes');

let ensured = false;
function ensure() {
  // 记账页只是「可能属于简账本」，不能拿它当切换证据：工量本用户经「我的」
  // 误触原生 tabBar 时若在这里写死 ledger，账本状态就被悄悄改掉了。
  M.markIfEmpty('ledger');
  if (ensured) return;
  ensured = true;
  store.init();
  identity.init();
}
module.exports = { ensure };
