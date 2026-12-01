const h = require('./helpers')
const db = h.db
const LOG = require('../../../utils/op-log')

const COLL = 'employees'

function list(bookId, options) {
  const opts = options || {}
  const all = db.readColl(bookId, COLL)
  const out = []
  for (let i = 0; i < all.length; i++) {
    const item = all[i]
    if (opts.status && opts.status !== 'all' && item.status !== opts.status) continue
    if (!opts.status && item.status !== 'active') continue
    if (opts.keyword) {
      const hit = h.keywordMatch(item.name, opts.keyword) ||
        h.keywordMatch(item.employeeCode, opts.keyword) ||
        h.keywordMatch(item.phone, opts.keyword)
      if (!hit) continue
    }
    out.push(item)
  }
  return out.sort(function (a, b) {
    return (a.createdAt || 0) - (b.createdAt || 0)
  })
}

function listAll(bookId) {
  return db.readColl(bookId, COLL).slice()
}

function getById(bookId, id) {
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === id) return all[i]
  }
  return null
}

function create(bookId, data) {
  const name = h.normalizeName(data.name)
  if (!name) throw new Error('请填写员工姓名')

  const all = db.readColl(bookId, COLL)
  if (h.nameTaken(all, name)) throw new Error('已存在同名员工')

  const ts = h.now()
  const item = {
    id: h.uid('emp'),
    bookId: bookId,
    name: name,
    employeeCode: h.normalizeName(data.employeeCode),
    phone: h.normalizeName(data.phone),
    remark: (data.remark || '').toString(),
    status: 'active',
    createdAt: ts,
    updatedAt: ts,
    archivedAt: null
  }
  all.push(item)
  db.saveColl(bookId, COLL, all)
  LOG.add(LOG.KEY_WORKLOG, '新增员工', name)
  return item
}

function update(bookId, id, patch) {
  const all = db.readColl(bookId, COLL)
  let target = null
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === id) target = all[i]
  }
  if (!target) throw new Error('员工不存在')

  if (patch.name !== undefined) {
    const name = h.normalizeName(patch.name)
    if (!name) throw new Error('请填写员工姓名')
    if (h.nameTaken(all, name, id)) throw new Error('已存在同名员工')
    target.name = name
  }
  if (patch.employeeCode !== undefined) target.employeeCode = h.normalizeName(patch.employeeCode)
  if (patch.phone !== undefined) target.phone = h.normalizeName(patch.phone)
  if (patch.remark !== undefined) target.remark = (patch.remark || '').toString()

  target.updatedAt = h.now()
  db.saveColl(bookId, COLL, all)
  LOG.add(LOG.KEY_WORKLOG, '修改员工', target.name)
  return target
}

function setStatus(bookId, id, status) {
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (all[i].id !== id) continue
    all[i].status = status
    all[i].archivedAt = status === 'archived' ? h.now() : null
    all[i].updatedAt = h.now()
    db.saveColl(bookId, COLL, all)
    LOG.add(LOG.KEY_WORKLOG, status === 'archived' ? '停用员工' : '启用员工', all[i].name)
    return all[i]
  }
  throw new Error('员工不存在')
}

function usedByRecords(bookId, id) {
  const records = db.readColl(bookId, 'records')
  for (let i = 0; i < records.length; i++) {
    // 回收站里的记录不阻断删除：与 countRecords 口径一致（都排除软删除），
    // 否则列表显示 0 条记录、删除却提示「已有工作记录」，用户无法理解。
    if (!records[i].deletedAt && records[i].employeeId === id) return true
  }
  return false
}

function remove(bookId, id) {
  if (usedByRecords(bookId, id)) {
    throw new Error('该员工已有工作记录，只能停用，不能删除')
  }
  const all = db.readColl(bookId, COLL)
  const target = all.filter(function (e) {
    return e.id === id
  })[0]
  const next = all.filter(function (e) {
    return e.id !== id
  })
  if (next.length === all.length) throw new Error('员工不存在')
  db.saveColl(bookId, COLL, next)
  LOG.add(LOG.KEY_WORKLOG, '删除员工', target ? target.name : '')
  return true
}

function countRecords(bookId, id) {
  const records = db.readColl(bookId, 'records')
  let n = 0
  for (let i = 0; i < records.length; i++) {
    if (!records[i].deletedAt && records[i].employeeId === id) n++
  }
  return n
}

module.exports = {
  list,
  listAll,
  getById,
  create,
  update,
  setStatus,
  remove,
  usedByRecords,
  countRecords
}
