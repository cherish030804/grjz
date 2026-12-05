// 本机身份层：微信头像/昵称授权 + 本地账号切换编排。
//
// 隐私边界（不要打破）：
//   * 只调用微信提供的「头像选择 / 昵称填写」前端能力，不调用微信登录态接口、不换取 openid；
//   * 不发起任何网络请求，不写云开发、不写数据库；
//   * 昵称、头像路径、账号标识只写 wx.setStorageSync，永不上传；
//   * 账号标识是本机随机生成的短码，和微信 openid / unionid 没有任何关系。
//
// 账本隔离由 utils/store.js 的存档能力承载：活跃账本始终是那 6 个 key，
// 每个身份一份完整存档，切换时整体换入换出（详见 store.js 顶部说明）。
const S = require('./store')
const LOG = require('./op-log');
const F = require('./format');

const STATE_KEY = 'fenli.v1.identity';
// 切换 / 新建账号的「进行中」日志。激活账本与写 state 不是原子操作，进程若在这两步
// 之间被杀，会把目标账号的账本当成旧账号的活跃数据、下次切换时覆盖旧账号存档。
// 日志在 restore 之前写入，启动时若发现它就把切换补完；成功后才删除。
const SWITCH_KEY = 'fenli.v1.identity.switch';
const GUEST = '__guest__';
const VERSION = 1;

function hasWx() { return typeof wx !== 'undefined' && wx && typeof wx.getStorageSync === 'function'; }
function read(key, fallback) {
  if (!hasWx()) return fallback;
  try {
    const v = wx.getStorageSync(key);
    return v === '' || v === null || v === undefined ? fallback : v;
  } catch (e) { return fallback; }
}
function write(key, value) {
  if (!hasWx()) return false;
  try { wx.setStorageSync(key, value); return true; } catch (e) { return false; }
}
function now() { return F.formatStamp(new Date()); }

// 账号短码只用于本机界面区分，不含任何微信身份信息。
function shortCode(seed) {
  const s = String(seed || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return 'FL-' + ('000000' + h.toString(36).toUpperCase()).slice(-6);
}

function blankState() { return { version: VERSION, profiles: [], activeId: GUEST }; }

function state() {
  const v = read(STATE_KEY, null);
  if (!v || typeof v !== 'object' || !Array.isArray(v.profiles)) return blankState();
  return { version: VERSION, profiles: v.profiles.filter(Boolean), activeId: v.activeId || GUEST };
}
function writeState(st) { return write(STATE_KEY, st); }
function readJournal() {
  const j = read(SWITCH_KEY, null);
  return j && typeof j === 'object' && j.to ? j : null;
}
function writeJournal(from, to, profile) {
  return write(SWITCH_KEY, { from: from, to: to, profile: profile || null, at: now() });
}
function clearJournal() {
  if (!hasWx()) return;
  try { wx.removeStorageSync(SWITCH_KEY); } catch (e) {}
}

// 启动时补完上次未完成的切换。restore 以当前活跃账本为 before，写失败会回滚，
// 日志保留到下次启动再试，不会出现「状态说 A、数据是 B」继续被使用。
function finishSwitch(j) {
  const st = state();
  let p = j.to === GUEST ? null : st.profiles.find(function (x) { return x.id === j.to; });
  if (j.to !== GUEST && !p && j.profile) {
    st.profiles.push(j.profile);
    p = st.profiles[st.profiles.length - 1];
  }
  if (j.to !== GUEST && !p) { clearJournal(); return false; }
  const target = j.to === GUEST ? (S.readArchive(GUEST) || S.blankArchive()) : S.readArchive(j.to);
  if (!target) { clearJournal(); return false; }
  const before = S.snapshot();
  if (!S.restore(target, before)) return false;
  st.activeId = j.to;
  if (p) p.last_active_at = now();
  if (!writeState(st)) {
    // state 仍指向上一个账号：把活跃账本退回 from 的存档，避免本次启动以错的身份读写。
    // 日志保留，下次启动再补完。
    const back = j.from === GUEST ? (S.readArchive(GUEST) || before) : (S.readArchive(j.from) || before);
    S.restore(back, null);
    return false;
  }
  clearJournal();
  // 撤销日志属于上一个账号，补完切换后同样不能跨账号使用。
  S.clearUndo();
  return true;
}

// 老版本没有 identity key：初始化成「未登录 / 本机账本」，活跃账本原样不动，
// 这就是对已有本地数据的兼容——一条账单都不会被改写或搬走。
function init() {
  // 上次切换在「账本已换入、state 还没写」时被打断：先把切换补完再继续。
  const j = readJournal();
  if (j) finishSwitch(j);
  const st = state();
  const exists = st.profiles.some(function (p) { return p.id === st.activeId; });
  if (st.activeId !== GUEST && !exists) st.activeId = GUEST;
  return writeState(st);
}

function guestId() { return GUEST; }
function activeId() { return state().activeId; }
function current() {
  const st = state();
  if (st.activeId === GUEST) return null;
  return st.profiles.find(function (p) { return p.id === st.activeId; }) || null;
}
function isLoggedIn() { return !!current(); }
function list() { return state().profiles.slice(); }

// chooseAvatar 返回的是临时文件路径，重开小程序会失效，必须复制到本地用户目录。
function persistAvatar(tempPath, id) {
  const p = String(tempPath || '');
  if (!p) return '';
  if (!hasWx() || !wx.env || !wx.env.USER_DATA_PATH || typeof wx.getFileSystemManager !== 'function') return p;
  const base = String(wx.env.USER_DATA_PATH);
  if (p.indexOf(base) === 0) return p;
  const dest = base + '/fenli_avatar_' + String(id).replace(/[^a-zA-Z0-9_-]/g, '') + '.png';
  try {
    wx.getFileSystemManager().copyFileSync(p, dest);
    return dest;
  } catch (e) { return p; }
}

function makeProfile(input) {
  const id = 'u_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const nick = String((input && input.nickName) || '').trim().slice(0, 20) || '微信用户';
  return {
    id: id,
    code: shortCode(nick),
    nickName: nick,
    avatarUrl: persistAvatar(input && input.avatarUrl, id),
    source: 'wechat_local',
    created_at: now(),
    last_active_at: now(),
  };
}

// 切换账号后，清掉可能把上一个账号的账单带到新账号的瞬时状态：
// 编辑/识别草稿、未提交的保存核对层、以及指向旧账本 id 的筛选条件。
function notifySwitch() {
  // 撤销日志只属于当前账本：切换 / 登录 / 退出后一律清空，避免「撤销上一步」
  // 把上一个账号的账单写进新账号。日志本身不进账号存档。
  S.clearUndo();
  if (typeof getCurrentPages !== 'function') return;
  const app = (typeof getApp === 'function') ? getApp() : null;
  if (app && app.globalData) {
    app.globalData.pendingEdit = null;
    app.globalData.pendingDraft = null;
  }
  let pages = [];
  try { pages = getCurrentPages() || []; } catch (e) { pages = []; }
  pages.forEach(function (p) {
    if (p && typeof p.onAccountSwitch === 'function') {
      try { p.onAccountSwitch(); } catch (e) {}
    }
  });
}

// 通用切换：先存当前，再载目标；任何一步失败都不改变 activeId，活跃账本保持可用。
function activate(nextId) {
  const st = state();
  const curId = st.activeId || GUEST;
  if (String(nextId) === curId) return { ok: true, unchanged: true };
  if (nextId !== GUEST && !st.profiles.some(function (p) { return p.id === nextId; })) {
    return { ok: false, error: 'NO_SUCH_PROFILE' };
  }

  const before = S.snapshot();
  if (!S.writeArchive(curId, before)) return { ok: false, error: 'ARCHIVE_FAILED' };

  let target = S.readArchive(nextId);
  if (!target) {
    target = S.blankArchive();
    if (!S.writeArchive(nextId, target)) return { ok: false, error: 'ARCHIVE_FAILED' };
  }
  // 先落「切换中」日志，再换活跃账本；进程被杀后由 init() 补完。
  if (!writeJournal(curId, nextId, null)) return { ok: false, error: 'JOURNAL_FAILED' };
  if (!S.restore(target, before)) return { ok: false, error: 'RESTORE_FAILED' };

  st.activeId = nextId;
  const p = st.profiles.find(function (x) { return x.id === nextId; });
  if (p) p.last_active_at = now();
  if (!writeState(st)) {
    // 活跃账本已经换成目标账号，但 state 里仍写着旧账号：不回滚就会串号，
    // 下次切换还会把新账号的数据覆盖写进旧账号的存档。
    const rolled = S.restore(before, S.snapshot());
    if (rolled) clearJournal();   // 回滚成功才删日志；失败则留给下次启动补完
    return { ok: false, error: 'STATE_FAILED' };
  }
  clearJournal();
  notifySwitch();
  return { ok: true, profile: p || null };
}

// 首次登录：把 upgrading 前的本机账本「过户」给第一个账号，不复制、不重复写入。
// 活跃账本保持原样（一条不丢），游客身份重置为一套空白初始账本。
// 之后每个新账号都以空白账本开始，和已有账号完全隔离。
function login(input) {
  const st = state();
  const p = makeProfile(input);
  let before = null;   // 只有「新建账号」分支会替换活跃账本，才需要回滚

  if (!st.profiles.length) {
    // 过户：活跃账本本身保持原样，只是把它登记为第一个账号的存档。
    const old = S.snapshot();
    if (!S.writeArchive(p.id, old)) return { ok: false, error: 'ARCHIVE_FAILED' };
    if (!S.writeArchive(GUEST, S.blankArchive())) return { ok: false, error: 'ARCHIVE_FAILED' };
  } else {
    before = S.snapshot();
    const curId = st.activeId || GUEST;
    if (!S.writeArchive(curId, before)) return { ok: false, error: 'ARCHIVE_FAILED' };
    const blank = S.blankArchive();
    if (!S.writeArchive(p.id, blank)) return { ok: false, error: 'ARCHIVE_FAILED' };
    // 新建账号会清空活跃账本；日志里带上 profile，进程被杀后 init() 能把
    // 「账号已建、账本还没切」补完，避免旧账号数据被空白账本覆盖。
    if (!writeJournal(curId, p.id, p)) return { ok: false, error: 'JOURNAL_FAILED' };
    if (!S.restore(blank, before)) return { ok: false, error: 'RESTORE_FAILED' };
  }

  st.profiles.push(p);
  st.activeId = p.id;
  if (!writeState(st)) {
    // 第二分支已经把活跃账本清空成空白：state 没写进去时若不恢复，
    // 下次切换会用这份空白账本覆盖当前账号的存档，原账本永久丢失。
    if (before && S.restore(before, S.snapshot())) clearJournal();
    return { ok: false, error: 'STATE_FAILED' };
  }
  clearJournal();
  notifySwitch();
  LOG.add(LOG.KEY_LEDGER, '登录本机账号', p.nickName)
  return { ok: true, profile: p };
}

// 切换 / 登录 / 退出都是「管理操作」，和工量本的账本切换同口径要留痕。
// 日志写在包装函数而不是 activate() 里：activate 还会被启动时的断点补完调用，
// 那种情况不该在日志里凭空多出一条「切换账本」。
function profileName(id) {
  if (id === GUEST) return '本机账本'
  const p = state().profiles.find(function (x) { return x.id === id })
  return p ? p.nickName : '未知账本'
}
function logout() {
  const from = profileName(state().activeId)
  const res = activate(GUEST)
  if (res && res.ok && !res.unchanged) LOG.add(LOG.KEY_LEDGER, '切换账本', from + ' → 本机账本')
  return res
}
function switchTo(id) {
  const from = profileName(state().activeId)
  const res = activate(id)
  if (res && res.ok && !res.unchanged) LOG.add(LOG.KEY_LEDGER, '切换账本', from + ' → ' + profileName(id))
  return res
}

// 只改本机展示资料，不动账本。
function updateProfile(patch) {
  const st = state();
  const p = st.profiles.find(function (x) { return x.id === st.activeId; });
  if (!p) return { ok: false, error: 'NOT_LOGGED_IN' };
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'nickName')) {
    const n = String(patch.nickName || '').trim().slice(0, 20);
    if (n) p.nickName = n;
  }
  if (patch && patch.avatarUrl) p.avatarUrl = persistAvatar(patch.avatarUrl, p.id);
  p.last_active_at = now();
  if (!writeState(st)) return { ok: false, error: 'STATE_FAILED' };
  LOG.add(LOG.KEY_LEDGER, '修改账本资料', p.nickName)
  return { ok: true, profile: p };
}

// 「管理」页的展示数据。当前身份的笔数取活跃账本（最准确），
// 其它身份取各自存档，不会因为切换后还没重新存档而显示旧数字。
function describe() {
  const st = state();
  const cur = st.profiles.find(function (p) { return p.id === st.activeId; }) || null;
  const allBills = S.getBills().length;
  const rows = st.profiles.map(function (p) {
    return {
      id: p.id, code: p.code, nickName: p.nickName, avatarUrl: p.avatarUrl,
      billCount: p.id === st.activeId ? allBills : S.archiveBillCount(p.id),
      isCurrent: p.id === st.activeId, isGuest: false,
    };
  });
  return {
    logged: !!cur,
    state: cur ? 'logged' : 'guest',
    activeId: st.activeId,
    nickName: cur ? cur.nickName : '',
    code: cur ? cur.code : '',
    avatarUrl: cur ? cur.avatarUrl : '',
    billCount: allBills,
    guestBillCount: st.activeId === GUEST ? allBills : S.archiveBillCount(GUEST),
    list: rows,
    hasProfiles: rows.length > 0,
  };
}

// 新建一个「已经装好内容」的本机账本：Excel 导入时的「新建账本」走这条路。
// 和 login() 的区别是它不写空白存档，而是直接写入调用方准备好的存档，
// 因此新账本一创建就有数据，原账本一条不动（只是被存回它自己的存档）。
function createWithArchive(input, archive) {
  if (!archive || !Array.isArray(archive.bills)) return { ok: false, error: 'BAD_ARCHIVE' };
  const st = state();
  const p = makeProfile(input);
  const before = S.snapshot();
  const curId = st.activeId || GUEST;

  if (!S.writeArchive(curId, before)) return { ok: false, error: 'ARCHIVE_FAILED' };
  if (!S.writeArchive(p.id, archive)) return { ok: false, error: 'ARCHIVE_FAILED' };
  // 与 activate() 同一套「切换中」日志：进程被杀时 init() 能把切换补完，
  // 否则下次启动会把新账本的数据当成旧账本的活跃数据覆盖掉。
  if (!writeJournal(curId, p.id, p)) {
    S.removeArchive(p.id);
    return { ok: false, error: 'JOURNAL_FAILED' };
  }
  if (!S.restore(archive, before)) {
    // 存档已经写进去了但活跃账本没换成：留着这份存档就是一份没人认领的孤儿数据。
    S.removeArchive(p.id);
    clearJournal();
    return { ok: false, error: 'RESTORE_FAILED' };
  }

  st.profiles.push(p);
  st.activeId = p.id;
  if (!writeState(st)) {
    if (S.restore(before, S.snapshot())) clearJournal();
    S.removeArchive(p.id);
    return { ok: false, error: 'STATE_FAILED' };
  }
  clearJournal();
  notifySwitch();
  return { ok: true, profile: p };
}

module.exports = {
  GUEST, guestId, init, state, activeId, current, isLoggedIn, list,
  login, logout, switchTo, updateProfile, describe, persistAvatar, shortCode,
  createWithArchive, makeProfile,
  SWITCH_KEY,
};
