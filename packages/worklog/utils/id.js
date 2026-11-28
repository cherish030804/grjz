let seq = 0

function pad(n, len) {
  let s = String(n)
  while (s.length < len) s = '0' + s
  return s
}

function randomPart() {
  return Math.random().toString(36).slice(2, 7)
}

/**
 * 生成带前缀的唯一 ID，格式：prefix_base36时间_序号_随机
 * 不依赖固定 ID，避免多账本/多设备合并时冲突。
 */
function uid(prefix) {
  seq = (seq + 1) % 46656
  return (prefix || 'id') + '_' + Date.now().toString(36) + pad(seq.toString(36), 3) + randomPart()
}

const PREFIX = {
  book: 'book',
  employee: 'emp',
  project: 'project',
  unit: 'unit',
  workType: 'type',
  record: 'record'
}

module.exports = { uid, PREFIX }
