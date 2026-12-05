const db = require('../storage/db')
const paths = require('../storage/paths')
const fsu = require('../storage/fsutil')
const schema = require('../storage/schema')
const dateUtil = require('../utils/date')
const { uid } = require('../utils/id')
const backupExcel = require('./backupExcel')

function deepCopy(o) {
  return JSON.parse(JSON.stringify(o))
}

function summaryOf(backup) {
  const records = backup.workRecords || []
  let deleted = 0
  for (let i = 0; i < records.length; i++) {
    if (records[i].deletedAt) deleted++
  }
  return {
    books: (backup.books || []).length,
    employees: (backup.employees || []).length,
    projects: (backup.projects || []).length,
    units: (backup.units || []).length,
    workTypes: (backup.workTypes || []).length,
    records: records.length,
    deletedRecords: deleted
  }
}

/* ------------------------------------------------------------------ */
/* 生成备份                                                            */
/* ------------------------------------------------------------------ */

function buildBackup(scope, bookId) {
  const isAll = scope === 'all'
  let books
  if (isAll) {
    books = db.listBooks({ includeArchived: true })
  } else {
    const b = db.getBook(bookId)
    if (!b) throw new Error('账本不存在')
    books = [b]
  }

  const out = {
    appName: schema.APP_NAME,
    backupVersion: schema.BACKUP_VERSION,
    schemaVersion: schema.SCHEMA_VERSION,
    appVersion: schema.APP_VERSION,
    exportedAt: Date.now(),
    exportedAtText: dateUtil.formatTimestamp(Date.now()),
    scope: isAll ? 'all' : 'current',
    books: [],
    employees: [],
    projects: [],
    units: [],
    workTypes: [],
    workRecords: [],
    settings: deepCopy(db.getSettings())
  }

  for (let i = 0; i < books.length; i++) {
    const b = books[i]
    out.books.push(deepCopy(b))
    out.employees = out.employees.concat(deepCopy(db.readColl(b.id, 'employees')))
    out.projects = out.projects.concat(deepCopy(db.readColl(b.id, 'projects')))
    out.units = out.units.concat(deepCopy(db.readColl(b.id, 'units')))
    out.workTypes = out.workTypes.concat(deepCopy(db.readColl(b.id, 'workTypes')))
    out.workRecords = out.workRecords.concat(deepCopy(db.readColl(b.id, 'records')))
  }

  return out
}

/**
 * 默认备份格式：Excel 工作簿。
 * 用户手里能直接打开核对，恢复时也走同一套校验，比 JSON 更不容易「备份了却打不开」。
 */
function exportBackupExcel(scope, bookId) {
  const backup = buildBackup(scope, bookId)
  const bytes = backupExcel.toBytes(backup)
  const fileName = 'gongliangben-backup-' + dateUtil.fileStamp() + '.xlsx'
  const filePath = paths.backupFile(fileName)

  fsu.writeBinary(filePath, bytes)

  // 写回校验：能重新解析出账本才算备份成功
  const check = backupExcel.fromWorkbook(fsu.readBinary(filePath))
  if (!check.books || !check.books.length) {
    throw new Error('备份文件写入校验失败')
  }

  db.updateSettings({ lastBackupAt: Date.now() })

  return {
    fileName: fileName,
    filePath: filePath,
    size: fsu.fileSize(filePath),
    counts: summaryOf(backup),
    format: 'xlsx'
  }
}

/** JSON 完整备份：字段一个不丢，作为备用格式保留 */
function exportBackup(scope, bookId) {
  const backup = buildBackup(scope, bookId)
  const fileName = 'gongliangben-backup-' + dateUtil.fileStamp() + '.json'
  const filePath = paths.backupFile(fileName)

  fsu.writeJSONSafe(filePath, backup)

  const check = fsu.readJSONOr(filePath, null)
  if (!check || !Array.isArray(check.books)) {
    throw new Error('备份文件写入校验失败')
  }

  db.updateSettings({ lastBackupAt: Date.now() })

  return {
    fileName: fileName,
    filePath: filePath,
    size: fsu.fileSize(filePath),
    counts: summaryOf(backup),
    format: 'json'
  }
}

/** 静默快照，用于危险操作前 */
function createSnapshot(tag) {
  const backup = buildBackup('all', null)
  const name = 'auto-' + tag + '-' + dateUtil.fileStamp() + '.json'
  const filePath = paths.backupFile(name)
  fsu.writeJSONSafe(filePath, backup)
  prune('auto-' + tag + '-', 3)
  return { fileName: name, filePath: filePath }
}

function prune(prefix, keep) {
  const files = fsu.listFilesWithStat(paths.backupsDir).filter(function (f) {
    return f.isFile && f.name.indexOf(prefix) === 0
  })
  files.sort(function (a, b) {
    return a.name < b.name ? 1 : -1
  })
  for (let i = keep; i < files.length; i++) {
    fsu.unlink(files[i].path)
  }
}

function listBackups() {
  const files = fsu.listFilesWithStat(paths.backupsDir).filter(function (f) {
    return f.isFile && /\.(json|xlsx)$/i.test(f.name)
  })
  files.sort(function (a, b) {
    return a.name < b.name ? 1 : -1
  })
  return files.map(function (f) {
    return {
      name: f.name,
      path: f.path,
      size: f.size,
      sizeText: fsu.sizeText(f.size),
      format: /\.xlsx$/i.test(f.name) ? 'xlsx' : 'json'
    }
  })
}

/**
 * 读一个备份文件（本地备份列表 / 手动选择文件都走这里）
 * @param {string} filePath 本地路径
 * @param {string} name 文件名，用于判断格式
 */
function readBackupAt(filePath, name) {
  const fileName = name || filePath || ''
  if (/\.xlsx$/i.test(fileName)) {
    return backupExcel.fromWorkbook(fsu.readBinary(filePath))
  }
  return fsu.readJSONOr(filePath, null)
}

/**
 * 把用户选中的文件解析成备份对象
 * @param {object} file { name, text, bytes }
 * @returns {{ backup: object, format: string }}
 */
function parseBackupFile(file) {
  const name = String((file && file.name) || '')
  if (/\.xlsx$/i.test(name)) {
    if (!file.bytes) throw new Error('文件内容为空，请重新选择')
    return { backup: backupExcel.fromWorkbook(file.bytes), format: 'xlsx' }
  }
  if (/\.json$/i.test(name) || /\.txt$/i.test(name)) {
    let obj
    try {
      obj = JSON.parse(file.text)
    } catch (e) {
      throw new Error('文件不是有效的 JSON 备份')
    }
    return { backup: obj, format: 'json' }
  }
  throw new Error('只支持 .xlsx 或 .json 备份文件')
}

/* ------------------------------------------------------------------ */
/* 校验                                                                */
/* ------------------------------------------------------------------ */

function isPositiveNumber(v) {
  return typeof v === 'number' && isFinite(v) && v > 0
}

function validateBackup(obj) {
  const errors = []
  const warnings = []

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, errors: ['文件内容不是有效的 JSON 备份数据'], warnings: warnings, summary: null }
  }

  if (!obj.appName) {
    warnings.push('备份文件缺少应用标识')
  } else if (obj.appName !== schema.APP_NAME) {
    warnings.push('该备份来自其他应用：' + obj.appName)
  }

  if (typeof obj.backupVersion !== 'number') {
    errors.push('备份缺少 backupVersion 字段')
  } else if (obj.backupVersion > schema.BACKUP_VERSION) {
    errors.push('备份格式版本（' + obj.backupVersion + '）高于当前应用支持的版本，请升级后再恢复')
  }

  if (typeof obj.schemaVersion === 'number' && obj.schemaVersion > schema.SCHEMA_VERSION) {
    errors.push('数据结构版本（' + obj.schemaVersion + '）高于当前应用，请升级后再恢复')
  }

  if (!Array.isArray(obj.books) || obj.books.length === 0) {
    errors.push('备份中没有任何账本数据')
  }

  const arrays = ['employees', 'projects', 'units', 'workTypes', 'workRecords']
  for (let i = 0; i < arrays.length; i++) {
    const k = arrays[i]
    if (obj[k] !== undefined && !Array.isArray(obj[k])) {
      errors.push('字段 ' + k + ' 不是数组')
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors: errors, warnings: warnings, summary: null }
  }

  const books = obj.books
  const bookIds = {}
  for (let i = 0; i < books.length; i++) {
    const b = books[i]
    if (!b || !b.id) {
      errors.push('第 ' + (i + 1) + ' 个账本缺少 id')
      continue
    }
    if (bookIds[b.id]) errors.push('账本 ID 重复：' + b.id)
    bookIds[b.id] = true
    if (!b.name) errors.push('账本 ' + b.id + ' 缺少名称')
  }

  const employees = obj.employees || []
  const projects = obj.projects || []
  const units = obj.units || []
  const workTypes = obj.workTypes || []
  const records = obj.workRecords || []

  function checkBookRef(list, label) {
    const seen = {}
    for (let i = 0; i < list.length; i++) {
      const it = list[i]
      if (!it || !it.id) {
        errors.push(label + '第 ' + (i + 1) + ' 条缺少 id')
        continue
      }
      if (seen[it.id]) errors.push(label + ' ID 重复：' + it.id)
      seen[it.id] = true
      if (!it.bookId || !bookIds[it.bookId]) {
        errors.push(label + '「' + (it.name || it.id) + '」属于不存在的账本')
      }
      if (!it.name) errors.push(label + ' ' + it.id + ' 缺少名称')
    }
    return seen
  }

  const empIds = checkBookRef(employees, '员工')
  const projIds = checkBookRef(projects, '项目')
  const unitIds = checkBookRef(units, '单位')
  const typeIds = checkBookRef(workTypes, '标签')

  const recSeen = {}
  let dangling = 0
  let badQty = 0
  let badDate = 0
  let badBook = 0

  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    if (!r || !r.id) {
      errors.push('工作记录第 ' + (i + 1) + ' 条缺少 id')
      continue
    }
    if (recSeen[r.id]) errors.push('工作记录 ID 重复：' + r.id)
    recSeen[r.id] = true

    if (!r.bookId || !bookIds[r.bookId]) badBook++
    if (!r.employeeId || !empIds[r.employeeId]) dangling++
    if (!r.projectId || !projIds[r.projectId]) dangling++
    if (!r.unitId || !unitIds[r.unitId]) dangling++
    if (r.workTypeId && !typeIds[r.workTypeId]) dangling++
    if (!isPositiveNumber(r.quantity)) badQty++
    if (!dateUtil.isDateStr(r.workDate)) badDate++
  }

  if (dangling > 0) errors.push('存在 ' + dangling + ' 处无效的关联引用（员工/项目/单位/标签不存在）')
  if (badQty > 0) errors.push('存在 ' + badQty + ' 条数量不合法的记录')
  if (badDate > 0) errors.push('存在 ' + badDate + ' 条日期格式错误的记录')
  if (badBook > 0) errors.push('存在 ' + badBook + ' 条记录关联到不存在的账本')

  const summary = summaryOf(obj)

  if (errors.length === 0 && summary.deletedRecords > 0) {
    warnings.push('备份包含 ' + summary.deletedRecords + ' 条回收站记录，恢复后仍会保留在回收站')
  }

  return {
    ok: errors.length === 0,
    errors: errors,
    warnings: warnings,
    summary: summary
  }
}

/* ------------------------------------------------------------------ */
/* 恢复                                                                */
/* ------------------------------------------------------------------ */

function findByName(list, name) {
  const target = String(name || '').trim()
  for (let i = 0; i < list.length; i++) {
    if (String(list[i].name || '').trim() === target) return list[i]
  }
  return null
}

function nextOrder(list) {
  let max = 0
  for (let i = 0; i < list.length; i++) {
    const o = list[i].sortOrder || 0
    if (o > max) max = o
  }
  return max + 1
}

function uniqueBookName(name) {
  const base = String(name || '恢复的账本').trim() || '恢复的账本'
  const exists = db.listBooks({ includeArchived: true })
  let candidate = base
  let n = 1
  while (findByName(exists, candidate)) {
    n++
    candidate = base + '（恢复' + (n > 2 ? n : '') + '）'
  }
  return candidate
}

function dupKey(r) {
  return [
    r.workDate, r.workTime || '', r.employeeName || '',
    r.projectName || '', String(r.quantity), r.unitName || '',
    r.workTypeName || '', r.remark || ''
  ].join('|')
}

/**
 * 备份里的对象一律来自外部 JSON，拷贝时不能直接用 Object.assign：
 * JSON.parse 会把 "__proto__" 保留成自有属性，而 Object.assign 走 [[Set]]，
 * 赋给 "__proto__" 会触发 setter 改写目标对象的原型（可构造的异常输入）。
 * 这里按自有键逐个拷贝，并跳过三个原型相关的键。
 */
function safeCopy(src) {
  const out = {}
  if (!src || typeof src !== 'object') return out
  const keys = Object.keys(src)
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
    out[k] = src[k]
  }
  return out
}

/**
 * 恢复失败时的回滚（尽力而为）。
 * - newBook：整本删除，不留「有单位没记录」的空壳账本；
 * - merge：该模式下不修改既有实体，只需按写前快照把新增的部分撤掉。
 * 回滚自身也可能失败（比如失败原因就是存储空间不足），此时只记日志，
 * 由调用方把原始错误抛给页面，避免把真实原因覆盖成「回滚失败」。
 */
function rollbackImport(targetId, createdBook, before) {
  if (createdBook) {
    try {
      db.deleteBook(targetId)
      return true
    } catch (e) {
      console.error('[工量本] 恢复失败后删除残留账本失败', e)
      return false
    }
  }
  let ok = true
  const names = ['units', 'workTypes', 'employees', 'projects', 'records']
  for (let i = 0; i < names.length; i++) {
    try {
      db.saveColl(targetId, names[i], before[names[i]] || [])
    } catch (e) {
      ok = false
      console.error('[工量本] 回滚集合失败：' + names[i], e)
    }
  }
  return ok
}

function importOneBook(backup, backupBook, opts) {
  const now = Date.now()
  let targetId
  let createdBook = null

  if (opts.mode === 'merge') {
    targetId = opts.targetBookId
    if (!db.getBook(targetId)) throw new Error('目标账本不存在')
  } else {
    createdBook = db.createBook({
      name: uniqueBookName(backupBook.name),
      description: backupBook.description || '',
      color: backupBook.color || schema.BOOK_COLORS[0],
      icon: backupBook.icon || 'book'
    })
    targetId = createdBook.id
  }

  const bid = backupBook.id
  const stat = {
    bookId: targetId,
    bookName: createdBook ? createdBook.name : db.getBook(targetId).name,
    employees: 0,
    projects: 0,
    units: 0,
    workTypes: 0,
    records: 0,
    duplicates: 0,
    skipped: 0
  }

  /* --- 单位 --- */
  const units = db.readColl(targetId, 'units')
  const unitsBefore = units.slice()
  const unitMap = {}
  for (let i = 0; i < backup.units.length; i++) {
    const u = backup.units[i]
    if (u.bookId !== bid) continue
    const found = findByName(units, u.name)
    if (found) {
      unitMap[u.id] = found.id
      if (opts.mode !== 'merge') {
        found.status = u.status === 'archived' ? 'archived' : 'active'
        if (typeof u.sortOrder === 'number') found.sortOrder = u.sortOrder
        found.updatedAt = now
      }
    } else {
      const nu = {
        id: uid('unit'),
        bookId: targetId,
        name: u.name,
        symbol: u.symbol || u.name,
        type: u.type === 'preset' ? 'preset' : 'custom',
        status: u.status === 'archived' ? 'archived' : 'active',
        sortOrder: typeof u.sortOrder === 'number' ? u.sortOrder : nextOrder(units),
        createdAt: u.createdAt || now,
        updatedAt: now
      }
      units.push(nu)
      unitMap[u.id] = nu.id
      stat.units++
    }
  }

  /* --- 标签 --- */
  const types = db.readColl(targetId, 'workTypes')
  const typesBefore = types.slice()
  const typeMap = {}
  for (let i = 0; i < backup.workTypes.length; i++) {
    const t = backup.workTypes[i]
    if (t.bookId !== bid) continue
    const found = findByName(types, t.name)
    if (found) {
      typeMap[t.id] = found.id
      if (opts.mode !== 'merge') {
        found.status = t.status === 'archived' ? 'archived' : 'active'
        if (typeof t.sortOrder === 'number') found.sortOrder = t.sortOrder
        found.updatedAt = now
      }
    } else {
      const nt = {
        id: uid('type'),
        bookId: targetId,
        name: t.name,
        type: t.type === 'preset' ? 'preset' : 'custom',
        status: t.status === 'archived' ? 'archived' : 'active',
        sortOrder: typeof t.sortOrder === 'number' ? t.sortOrder : nextOrder(types),
        createdAt: t.createdAt || now,
        updatedAt: now
      }
      types.push(nt)
      typeMap[t.id] = nt.id
      stat.workTypes++
    }
  }

  /* --- 员工 --- */
  const emps = db.readColl(targetId, 'employees')
  const empsBefore = emps.slice()
  const empMap = {}
  for (let i = 0; i < backup.employees.length; i++) {
    const e = backup.employees[i]
    if (e.bookId !== bid) continue
    const found = opts.mode === 'merge' ? findByName(emps, e.name) : null
    if (found) {
      empMap[e.id] = found.id
    } else {
      const ne = {
        id: uid('emp'),
        bookId: targetId,
        name: e.name,
        employeeCode: e.employeeCode || '',
        phone: e.phone || '',
        remark: e.remark || '',
        status: e.status === 'archived' ? 'archived' : 'active',
        createdAt: e.createdAt || now,
        updatedAt: now,
        archivedAt: e.archivedAt || null
      }
      emps.push(ne)
      empMap[e.id] = ne.id
      stat.employees++
    }
  }

  /* --- 项目 --- */
  const projs = db.readColl(targetId, 'projects')
  const projsBefore = projs.slice()
  const projMap = {}
  for (let i = 0; i < backup.projects.length; i++) {
    const p = backup.projects[i]
    if (p.bookId !== bid) continue
    const found = opts.mode === 'merge' ? findByName(projs, p.name) : null
    if (found) {
      projMap[p.id] = found.id
    } else {
      const np = {
        id: uid('project'),
        bookId: targetId,
        name: p.name,
        description: p.description || '',
        defaultUnitId: p.defaultUnitId ? (unitMap[p.defaultUnitId] || null) : null,
        remark: p.remark || '',
        status: p.status === 'archived' ? 'archived' : 'active',
        createdAt: p.createdAt || now,
        updatedAt: now,
        archivedAt: p.archivedAt || null
      }
      projs.push(np)
      projMap[p.id] = np.id
      stat.projects++
    }
  }

  /* --- 工作记录 --- */
  const recs = db.readColl(targetId, 'records')
  const recsBefore = recs.slice()
  const seen = {}
  if (opts.skipDuplicates) {
    for (let i = 0; i < recs.length; i++) {
      seen[dupKey(recs[i])] = true
    }
  }

  for (let i = 0; i < backup.workRecords.length; i++) {
    const r = backup.workRecords[i]
    if (r.bookId !== bid) continue

    const empId = empMap[r.employeeId]
    const projId = projMap[r.projectId]
    const unitId = unitMap[r.unitId]
    if (!empId || !projId || !unitId) {
      stat.skipped++
      continue
    }

    const key = dupKey(r)
    if (opts.skipDuplicates && seen[key]) {
      stat.duplicates++
      continue
    }

    const rec = {
      id: uid('record'),
      bookId: targetId,
      employeeId: empId,
      employeeName: r.employeeName || '',
      projectId: projId,
      projectName: r.projectName || '',
      workDate: r.workDate,
      workTime: r.workTime || '',
      workTypeId: r.workTypeId ? (typeMap[r.workTypeId] || null) : null,
      workTypeName: r.workTypeName || '',
      quantity: r.quantity,
      unitId: unitId,
      unitName: r.unitName || '',
      remark: r.remark || '',
      createdAt: r.createdAt || now,
      updatedAt: now,
      deletedAt: r.deletedAt || null,
      version: 1
    }
    recs.push(rec)
    seen[key] = true
    stat.records++
  }

  // 五个集合是五次独立写盘，没有真正的多文件事务：
  // 第 3 个集合失败时前两个已经落盘，newBook 模式会留下空壳账本，
  // merge 模式更糟——半套数据已经并进用户现有账本。
  // 因此统一在这里兜住：任一写入失败即回滚到写前状态。
  try {
    db.saveColl(targetId, 'units', units)
    db.saveColl(targetId, 'workTypes', types)
    db.saveColl(targetId, 'employees', emps)
    db.saveColl(targetId, 'projects', projs)
    db.saveColl(targetId, 'records', recs)
  } catch (e) {
    const rolled = rollbackImport(targetId, createdBook, {
      units: unitsBefore,
      workTypes: typesBefore,
      employees: empsBefore,
      projects: projsBefore,
      records: recsBefore
    })
    if (rolled) {
      const hint = createdBook ? '本次恢复已撤销，没有留下空账本' : '本次恢复已撤销，原有数据未改动'
      throw new Error((e && e.message ? e.message + '；' : '恢复失败；') + hint)
    }
    throw e
  }

  if (opts.mode !== 'merge' && backupBook.settings) {
    const s = safeCopy(backupBook.settings)
    if (s.defaultUnitId) s.defaultUnitId = unitMap[s.defaultUnitId] || null
    if (s.defaultWorkTypeId) s.defaultWorkTypeId = typeMap[s.defaultWorkTypeId] || null
    db.updateBookSettings(targetId, s)
  }

  return stat
}

/**
 * @param {object} backup 已解析的备份对象
 * @param {object} options { mode: 'newBook' | 'merge', targetBookId, skipDuplicates }
 */
function restoreBackup(backup, options) {
  const v = validateBackup(backup)
  if (!v.ok) {
    const err = new Error(v.errors[0] || '备份文件校验失败')
    err.details = v.errors
    throw err
  }

  const opts = Object.assign({ mode: 'newBook', skipDuplicates: true }, options || {})

  if (opts.mode === 'merge') {
    if (backup.books.length !== 1) {
      throw new Error('合并恢复仅支持单账本备份，请选择「恢复为新账本」')
    }
    if (!opts.targetBookId) throw new Error('请选择目标账本')
  }

  const stats = []
  for (let i = 0; i < backup.books.length; i++) {
    stats.push(importOneBook(backup, backup.books[i], opts))
  }

  if (opts.mode !== 'merge' && stats.length > 0) {
    db.setCurrentBook(stats[0].bookId)
  }

  const total = { books: stats.length, employees: 0, projects: 0, units: 0, workTypes: 0, records: 0, duplicates: 0, skipped: 0 }
  for (let i = 0; i < stats.length; i++) {
    total.employees += stats[i].employees
    total.projects += stats[i].projects
    total.units += stats[i].units
    total.workTypes += stats[i].workTypes
    total.records += stats[i].records
    total.duplicates += stats[i].duplicates
    total.skipped += stats[i].skipped
  }
  total.details = stats
  return total
}

module.exports = {
  buildBackup,
  exportBackup,
  exportBackupExcel,
  createSnapshot,
  listBackups,
  readBackupAt,
  parseBackupFile,
  validateBackup,
  restoreBackup,
  summaryOf
}
