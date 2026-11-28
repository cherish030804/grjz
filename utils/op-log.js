// 轻量操作日志：按时间保留，只留最近 14 天，过期条目在读写时自动清掉。
// 不再限制条数——限制条数会让高频操作把当天的记录挤掉，反而查不到。
// 两本账本共用同一实现，通过不同 Storage key 隔离。
const RETAIN_DAYS = 14
const RETAIN_MS = RETAIN_DAYS * 24 * 60 * 60 * 1000
const KEY_LEDGER = 'fenli.v1.opLog'
const KEY_WORKLOG = 'worklog.opLog'
const memory = {}

function hasWx() {
  return typeof wx !== 'undefined' && wx && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function'
}

/** 单条是否还在保留期内（at 缺失或非法的老数据一并清掉） */
function alive(item, now) {
  const at = Number(item && item.at)
  if (!at || !isFinite(at)) return false
  return now - at < RETAIN_MS
}

function prune(list, now) {
  const t = now || Date.now()
  const out = []
  for (let i = 0; i < list.length; i++) {
    if (alive(list[i], t)) out.push(list[i])
  }
  return out
}

/** 原样读出（不做保留期过滤），只在内部用 */
function rawList(key) {
  let text = ''
  try {
    text = hasWx() ? wx.getStorageSync(key) : (memory[key] || '')
  } catch (e) {
    text = memory[key] || ''
  }
  if (!text) return []
  try {
    const arr = JSON.parse(text)
    return Array.isArray(arr) ? arr : []
  } catch (e) {
    return []
  }
}

function readRaw(key) {
  const arr = rawList(key)
  const aliveList = prune(arr)
  // 读到过期条目就顺手写回，把本地存储里的过期日志真正删掉，
  // 而不是只在列表里过滤（否则长期不用，旧数据会一直占着本机空间）。
  if (aliveList.length !== arr.length) writeRaw(key, aliveList)
  return aliveList
}

function writeRaw(key, list) {
  const text = JSON.stringify(list)
  memory[key] = text
  if (!hasWx()) return
  try {
    wx.setStorageSync(key, text)
  } catch (e) {
    // 14 天日志在极端使用下可能撑满 Storage：丢掉最旧的一半再写一次，至少保住新日志
    const half = list.slice(0, Math.max(1, Math.floor(list.length / 2)))
    try {
      wx.setStorageSync(key, JSON.stringify(half))
      memory[key] = JSON.stringify(half)
    } catch (e2) {}
  }
}

// 摘要超长时保留头尾：账单摘要（日期 · 分类 · 金额）在头，修改差异（金额 3→7）在尾。
// 只砍中间，才不会把用户最想看的「到底改了什么」切掉。
const SHORT_MAX = 60
function short(text) {
  const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim()
  if (s.length <= SHORT_MAX) return s
  return s.slice(0, 34) + '…' + s.slice(-22)
}

function pad(n) { return n < 10 ? '0' + n : '' + n }

function timeText(ts) {
  const d = new Date(Number(ts) || Date.now())
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
    + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

function dayText(ts) {
  const d = new Date(Number(ts) || Date.now())
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

function add(key, action, detail) {
  const now = Date.now()
  const item = {
    at: now,
    action: short(action || '操作'),
    detail: short(detail || '')
  }
  // 写入前先剪掉过期条目，本地存储不会无限增长（一次写入搞定，不重复落盘）
  writeRaw(key, prune([item].concat(rawList(key)), now))
  return item
}

function list(key) {
  return readRaw(key).map(function (item) {
    return {
      at: item.at,
      timeText: timeText(item.at),
      dayText: dayText(item.at),
      action: short(item.action),
      detail: short(item.detail)
    }
  })
}

function count(key) {
  return readRaw(key).length
}

/** 主动清理过期日志（读取时已写回本地），返回本次清掉的条数 */
function purgeExpired(key) {
  const before = rawList(key).length
  const aliveList = readRaw(key)
  return Math.max(0, before - aliveList.length)
}

function clear(key) {
  writeRaw(key, [])
}

module.exports = {
  RETAIN_DAYS,
  RETAIN_MS,
  KEY_LEDGER,
  KEY_WORKLOG,
  add,
  list,
  count,
  purgeExpired,
  clear,
  prune
}
