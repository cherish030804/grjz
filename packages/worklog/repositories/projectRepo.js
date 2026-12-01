const h = require('./helpers')
const db = h.db
const LOG = require('../../../utils/op-log')

const COLL = 'projects'

function list(bookId, options) {
  const opts = options || {}
  const all = db.readColl(bookId, COLL)
  const out = []
  for (let i = 0; i < all.length; i++) {
    const item = all[i]
    if (opts.status && opts.status !== 'all' && item.status !== opts.status) continue
    if (!opts.status && item.status !== 'active') continue
    if (opts.keyword) {
      const hit = h.keywordMatch(item.name, opts.keyword) || h.keywordMatch(item.description, opts.keyword)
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
  if (!name) throw new Error('请填写项目名称')

  const all = db.readColl(bookId, COLL)
  if (h.nameTaken(all, name)) throw new Error('已存在同名项目')

  const ts = h.now()
  const item = {
    id: h.uid('project'),
    bookId: bookId,
    name: name,
    description: (data.description || '').toString(),
    defaultUnitId: data.defaultUnitId || null,
    remark: (data.remark || '').toString(),
    status: 'active',
    createdAt: ts,
    updatedAt: ts,
    archivedAt: null
  }
  all.push(item)
  db.saveColl(bookId, COLL, all)
  LOG.add(LOG.KEY_WORKLOG, '新增项目', name)
  return item
}

function update(bookId, id, patch) {
  const all = db.readColl(bookId, COLL)
  let target = null
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === id) target = all[i]
  }
  if (!target) throw new Error('项目不存在')

  if (patch.name !== undefined) {
    const name = h.normalizeName(patch.name)
    if (!name) throw new Error('请填写项目名称')
    if (h.nameTaken(all, name, id)) throw new Error('已存在同名项目')
    target.name = name
  }
  if (patch.description !== undefined) target.description = (patch.description || '').toString()
  if (patch.remark !== undefined) target.remark = (patch.remark || '').toString()
  if (patch.defaultUnitId !== undefined) target.defaultUnitId = patch.defaultUnitId || null

  target.updatedAt = h.now()
  db.saveColl(bookId, COLL, all)
  LOG.add(LOG.KEY_WORKLOG, '修改项目', target.name)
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
    LOG.add(LOG.KEY_WORKLOG, status === 'archived' ? '停用项目' : '启用项目', all[i].name)
    return all[i]
  }
  throw new Error('项目不存在')
}

function usedByRecords(bookId, id) {
  const records = db.readColl(bookId, 'records')
  for (let i = 0; i < records.length; i++) {
    // 与 countRecords 口径一致：回收站记录不算「已使用」，不阻断删除。
    if (!records[i].deletedAt && records[i].projectId === id) return true
  }
  return false
}

function remove(bookId, id) {
  if (usedByRecords(bookId, id)) {
    throw new Error('该项目已有工作记录，只能停用，不能删除')
  }
  const all = db.readColl(bookId, COLL)
  const target = all.filter(function (p) {
    return p.id === id
  })[0]
  const next = all.filter(function (p) {
    return p.id !== id
  })
  if (next.length === all.length) throw new Error('项目不存在')
  db.saveColl(bookId, COLL, next)
  LOG.add(LOG.KEY_WORKLOG, '删除项目', target ? target.name : '')
  return true
}

function countRecords(bookId, id) {
  const records = db.readColl(bookId, 'records')
  let n = 0
  for (let i = 0; i < records.length; i++) {
    if (!records[i].deletedAt && records[i].projectId === id) n++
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
