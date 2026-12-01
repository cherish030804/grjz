const h = require('./helpers')
const db = h.db
const LOG = require('../../../utils/op-log')

const COLL = 'workTypes'

function list(bookId, options) {
  const opts = options || {}
  const all = db.readColl(bookId, COLL)
  const out = []
  for (let i = 0; i < all.length; i++) {
    const item = all[i]
    if (opts.status && opts.status !== 'all' && item.status !== opts.status) continue
    if (!opts.status && item.status !== 'active') continue
    out.push(item)
  }
  return h.sortByOrder(out)
}

function listAll(bookId) {
  return h.sortByOrder(db.readColl(bookId, COLL))
}

function getById(bookId, id) {
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === id) return all[i]
  }
  return null
}

function findByName(bookId, name) {
  const target = h.normalizeName(name)
  if (!target) return null
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (h.normalizeName(all[i].name) === target) return all[i]
  }
  return null
}

function create(bookId, data) {
  const name = h.normalizeName(data.name)
  if (!name) throw new Error('请填写标签名称')

  const all = db.readColl(bookId, COLL)
  if (h.nameTaken(all, name)) throw new Error('已存在同名标签')

  const ts = h.now()
  const item = {
    id: h.uid('type'),
    bookId: bookId,
    name: name,
    type: 'custom',
    status: 'active',
    sortOrder: h.nextSortOrder(all),
    createdAt: ts,
    updatedAt: ts
  }
  all.push(item)
  db.saveColl(bookId, COLL, all)
  LOG.add(LOG.KEY_WORKLOG, '新增标签', name)
  return item
}

function update(bookId, id, patch) {
  const all = db.readColl(bookId, COLL)
  let target = null
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === id) target = all[i]
  }
  if (!target) throw new Error('标签不存在')

  if (patch.name !== undefined) {
    const name = h.normalizeName(patch.name)
    if (!name) throw new Error('请填写标签名称')
    if (h.nameTaken(all, name, id)) throw new Error('已存在同名标签')
    target.name = name
  }
  target.updatedAt = h.now()
  db.saveColl(bookId, COLL, all)
  LOG.add(LOG.KEY_WORKLOG, '修改标签', target.name)
  return target
}

function setStatus(bookId, id, status) {
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (all[i].id !== id) continue
    all[i].status = status
    all[i].updatedAt = h.now()
    db.saveColl(bookId, COLL, all)
    LOG.add(LOG.KEY_WORKLOG, status === 'archived' ? '停用标签' : '启用标签', all[i].name)
    return all[i]
  }
  throw new Error('标签不存在')
}

function move(bookId, id, direction) {
  const list = h.sortByOrder(db.readColl(bookId, COLL))
  let index = -1
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === id) index = i
  }
  if (index < 0) throw new Error('标签不存在')

  const target = direction === 'up' ? index - 1 : index + 1
  if (target < 0 || target >= list.length) return list

  const tmp = list[index]
  list[index] = list[target]
  list[target] = tmp

  for (let i = 0; i < list.length; i++) {
    list[i].sortOrder = i + 1
    list[i].updatedAt = h.now()
  }
  db.saveColl(bookId, COLL, list)
  return list
}

function usedByRecords(bookId, id) {
  const records = db.readColl(bookId, 'records')
  for (let i = 0; i < records.length; i++) {
    // 回收站记录不阻断删除，避免标签被已删除记录永久占用。
    if (!records[i].deletedAt && records[i].workTypeId === id) return true
  }
  return false
}

function remove(bookId, id) {
  if (usedByRecords(bookId, id)) {
    throw new Error('该标签已被工作记录使用，只能停用，不能删除')
  }
  const all = db.readColl(bookId, COLL)
  const target = all.filter(function (t) {
    return t.id === id
  })[0]
  const next = all.filter(function (t) {
    return t.id !== id
  })
  if (next.length === all.length) throw new Error('标签不存在')
  db.saveColl(bookId, COLL, next)
  LOG.add(LOG.KEY_WORKLOG, '删除标签', target ? target.name : '')
  return true
}

module.exports = {
  list,
  listAll,
  getById,
  findByName,
  create,
  update,
  setStatus,
  move,
  remove,
  usedByRecords
}
