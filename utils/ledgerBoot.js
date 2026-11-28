const store = require('./store');
const identity = require('./identity');

let ensured = false;
function ensure() {
  if (ensured) return;
  ensured = true;
  store.init();
  identity.init();
}
module.exports = { ensure };
