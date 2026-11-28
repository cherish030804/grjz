const store = require('./store');
const identity = require('./identity');
const M = require('./app-modes');

let ensured = false;
function ensure() {
  M.mark('ledger');
  if (ensured) return;
  ensured = true;
  store.init();
  identity.init();
}
module.exports = { ensure };
