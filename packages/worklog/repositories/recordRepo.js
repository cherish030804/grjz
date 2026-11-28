const h = require('./helpers')
const db = h.db

const COLL = 'records'

function timeWeight(t) {
  // 列表按时间倒序，空时间的记录排在当天最后
  return t && /^\d{2}:\d{2}$/.test(t) ? t : '00:00'
}

function sortRecords(list) {
  return list.sort(function (a, b) {
    if (a.workDate !== b.workDate) return a.workDate < b.workDate ? 1 : -1
    const ta = timeWeight(a.workTime)
    const tb = timeWeight(b.workTime)
    if (ta !== tb) return ta < tb ? 1 : -1
    return (b.createdAt || 0) - (a.createdAt || 0)
  })
}

const NONE_KEY = '__none__'

/** 多选条件：空数组视为不限 */
function idHit(list, id) {
  if (!list || !list.length) return true
  return list.indexOf(id) >= 0
}

const KEYWORD_FIELD_MAP = {
  employee: 'employeeName',
  project: 'projectName',
  workType: 'workTypeName',
  remark: 'remark'
}
const KEYWORD_FIELDS_ALL = ['employee', 'project', 'workType', 'remark']

/** 关键词匹配：fields 为空时搜索全部文本字段 */
function keywordHit(r, keyword, fields) {
  const list = fields && fields.length ? fields : KEYWORD_FIELDS_ALL
  for (let i = 0; i < list.length; i++) {
    const key = KEYWORD_FIELD_MAP[list[i]]
    if (key && h.keywordMatch(r[key], keyword)) return true
  }
  return false
}

function matchFilter(r, opts) {
  if (opts.onlyDeleted) {
    if (!r.deletedAt) return false
  } else if (!opts.includeDeleted && r.deletedAt) {
    return false
  }

  // 单选（兼容旧调用）
  if (opts.employeeId && r.employeeId !== opts.employeeId) return false
  if (opts.projectId && r.projectId !== opts.projectId) return false
  if (opts.unitId && r.unitId !== opts.unitId) return false

  // 多选：员工 / 项目 / 单位
  if (!idHit(opts.employeeIds, r.employeeId)) return false
  if (!idHit(opts.projectIds, r.projectId)) return false
  if (!idHit(opts.unitIds, r.unitId)) return false

  // 标签：单选、多选、未分类可组合
  if (opts.workTypeId && r.workTypeId !== opts.workTypeId) return false
  const typeIds = (opts.workTypeIds || []).filter(function (id) {
    return id && id !== NONE_KEY
  })
  const wantNone = !!opts.uncategorized || (opts.workTypeIds || []).indexOf(NONE_KEY) >= 0
  if (typeIds.length || wantNone) {
    const hit = r.workTypeId ? typeIds.indexOf(r.workTypeId) >= 0 : wantNone
    if (!hit) return false
  }

  if (opts.dateFrom && r.workDate < opts.dateFrom) return false
  if (opts.dateTo && r.workDate > opts.dateTo) return false
  if (opts.keyword) {
    if (!keywordHit(r, opts.keyword, opts.keywordFields)) return false
  }
  return true
}

function queryAll(bookId, options) {
  const opts = options || {}
  const all = db.readColl(bookId, COLL)
  const out = []
  for (let i = 0; i < all.length; i++) {
    if (matchFilter(all[i], opts)) out.push(all[i])
  }
  return sortRecords(out)
}

/** 全部记录，含回收站中的记录（按 ID 覆盖导入时需要） */
function listAll(bookId) {
  return db.readColl(bookId, COLL)
}

function list(bookId, options) {
  const opts = Object.assign({ page: 1, pageSize: 30 }, options || {})
  const matched = queryAll(bookId, opts)
  const page = Math.max(1, opts.page)
  const pageSize = Math.max(1, opts.pageSize)
  const start = (page - 1) * pageSize
  const items = matched.slice(start, start + pageSize)
  return {
    items: items,
    total: matched.length,
    page: page,
    pageSize: pageSize,
    hasMore: start + items.length < matched.length
  }
}

function getById(bookId, id) {
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === id) return all[i]
  }
  return null
}

function insert(bookId, record) {
  const all = db.readColl(bookId, COLL)
  all.push(record)
  db.saveColl(bookId, COLL, all)
  return record
}

function replace(bookId, record) {
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === record.id) {
      all[i] = record
      db.saveColl(bookId, COLL, all)
      return record
    }
  }
  throw new Error('工作记录不存在')
}

function softDelete(bookId, id) {
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === id) {
      if (!all[i].deletedAt) {
        all[i].deletedAt = h.now()
        all[i].updatedAt = h.now()
        db.saveColl(bookId, COLL, all)
      }
      return all[i]
    }
  }
  throw new Error('工作记录不存在')
}

function restore(bookId, id) {
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === id) {
      all[i].deletedAt = null
      all[i].updatedAt = h.now()
      db.saveColl(bookId, COLL, all)
      return all[i]
    }
  }
  throw new Error('工作记录不存在')
}

function purge(bookId, id) {
  const all = db.readColl(bookId, COLL)
  let removed = false
  const next = all.filter(function (r) {
    if (r.id === id && r.deletedAt) {
      removed = true
      return false
    }
    return true
  })
  if (!removed) throw new Error('记录不存在或未被删除')
  db.saveColl(bookId, COLL, next)
  return true
}

function purgeAllDeleted(bookId) {
  const all = db.readColl(bookId, COLL)
  const next = all.filter(function (r) {
    return !r.deletedAt
  })
  const count = all.length - next.length
  if (count > 0) db.saveColl(bookId, COLL, next)
  return count
}

function insertMany(bookId, records) {
  if (!records || !records.length) return 0
  const all = db.readColl(bookId, COLL)
  for (let i = 0; i < records.length; i++) all.push(records[i])
  db.saveColl(bookId, COLL, all)
  return records.length
}

/**
 * 批量写入 + 按 ID 覆盖
 * updates 中 ID 已存在的记录整条替换，不存在的并入新增。
 * 一次性读写，避免逐条 saveColl 带来的重复 IO。
 */
function upsertMany(bookId, inserts, updates) {
  const add = inserts || []
  const upd = updates || []
  if (!add.length && !upd.length) return { inserted: 0, updated: 0 }

  const all = db.readColl(bookId, COLL)
  const pos = {}
  for (let i = 0; i < all.length; i++) pos[all[i].id] = i

  let updated = 0
  const pending = []
  for (let i = 0; i < upd.length; i++) {
    const rec = upd[i]
    const idx = pos[rec.id]
    if (idx === undefined) {
      pending.push(rec)
    } else {
      all[idx] = rec
      updated++
    }
  }
  for (let i = 0; i < add.length; i++) pending.push(add[i])
  for (let i = 0; i < pending.length; i++) all.push(pending[i])

  db.saveColl(bookId, COLL, all)
  return { inserted: pending.length, updated: updated }
}

function countActive(bookId) {
  const all = db.readColl(bookId, COLL)
  let n = 0
  for (let i = 0; i < all.length; i++) {
    if (!all[i].deletedAt) n++
  }
  return n
}

module.exports = {
  list,
  queryAll,
  listAll,
  getById,
  insert,
  insertMany,
  upsertMany,
  replace,
  softDelete,
  restore,
  purge,
  purgeAllDeleted,
  countActive,
  sortRecords
}
