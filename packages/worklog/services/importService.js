/**
 * Excel 导入服务
 *
 * 规则（与导出表「填写说明」一致）：
 *   1. 表里带「记录ID」且该 ID 在当前账本已存在 → 覆盖那一条记录；
 *   2. 表里带「记录ID」但账本中不存在 → 作为新记录写入，并沿用该 ID；
 *   3. 记录ID 为空 → 按内容判重，内容相同视为重复，避免重复导入；
 *   4. 日期/员工/项目/数量/单位缺失或非法 → 该行标为错误，不写入。
 *
 * 两种落点（mode）：
 *   merge   添加到当前账本：按上面 1—4 的规则合并，已有 ID 覆盖、没有的新增；
 *   newBook 新建账本：按表格数据另建一个账本，当前账本一条都不动。
 *           此时不与当前账本比对（全部按新增处理），基础资料在新账本里重建。
 */

const employeeRepo = require('../repositories/employeeRepo')
const projectRepo = require('../repositories/projectRepo')
const unitRepo = require('../repositories/unitRepo')
const workTypeRepo = require('../repositories/workTypeRepo')
const recordRepo = require('../repositories/recordRepo')
const db = require('../storage/db')
const paths = require('../storage/paths')
const fsu = require('../storage/fsutil')
const dateUtil = require('../utils/date')
const { validateQuantity, toScaled, fromScaled } = require('../utils/decimal')
const { IMPORT_FIELDS } = require('../constants/importFields')
const { uid } = require('../utils/id')
const xlsxReader = require('./xlsx/reader')

const MAX_ROWS = 10000
const MAX_FIELD_LEN = 200
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

/* ------------------------------------------------------------------ */
/* 单元格解析                                                          */
/* ------------------------------------------------------------------ */

function normHeader(s) {
  return String(s || '')
    .replace(/\s+/g, '')
    .replace(/[（）()：:*＊]/g, '')
    .toLowerCase()
}

function autoMap(headers) {
  const map = {}
  const normed = headers.map(normHeader)

  for (let i = 0; i < IMPORT_FIELDS.length; i++) {
    const field = IMPORT_FIELDS[i]
    let idx = -1

    // 先精确匹配字段 key / 中文标签
    const exact = [field.key, field.label].map(normHeader)
    for (let c = 0; c < normed.length; c++) {
      if (exact.indexOf(normed[c]) >= 0) {
        idx = c
        break
      }
    }

    if (idx < 0) {
      for (let a = 0; a < field.aliases.length && idx < 0; a++) {
        const alias = normHeader(field.aliases[a])
        for (let c = 0; c < normed.length; c++) {
          if (normed[c] === alias) {
            idx = c
            break
          }
        }
      }
    }

    if (idx >= 0) map[field.key] = idx
  }
  return map
}

/** Excel 日期序列号（1900 日期系统）转 YYYY-MM-DD */
function fromSerial(n) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000)
  return d.getUTCFullYear() + '-' + dateUtil.pad2(d.getUTCMonth() + 1) + '-' + dateUtil.pad2(d.getUTCDate())
}

/**
 * @returns {{value: string, error: string, timeHint: string}}
 */
function parseDateCell(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw).trim()
  if (!s) return { value: '', error: '', timeHint: '' }

  // 2026-11-21 08:30 / 2026-11-21T08:30（Excel 日期时间单元格）
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[ T]+(\d{1,2})[:：](\d{1,2})/)
  if (m) {
    const date = m[1] + '-' + dateUtil.pad2(parseInt(m[2], 10)) + '-' + dateUtil.pad2(parseInt(m[3], 10))
    if (!dateUtil.isDateStr(date)) return { value: '', error: '日期不存在：' + s, timeHint: '' }
    const h = parseInt(m[4], 10)
    const mi = parseInt(m[5], 10)
    const timeHint = (h <= 23 && mi <= 59) ? dateUtil.pad2(h) + ':' + dateUtil.pad2(mi) : ''
    return { value: date, error: '', timeHint: timeHint }
  }

  m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (m) {
    const out = m[1] + '-' + dateUtil.pad2(parseInt(m[2], 10)) + '-' + dateUtil.pad2(parseInt(m[3], 10))
    return dateUtil.isDateStr(out)
      ? { value: out, error: '', timeHint: '' }
      : { value: '', error: '日期不存在：' + s, timeHint: '' }
  }

  m = s.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (m) {
    const out = m[1] + '-' + m[2] + '-' + m[3]
    return dateUtil.isDateStr(out)
      ? { value: out, error: '', timeHint: '' }
      : { value: '', error: '日期不存在：' + s, timeHint: '' }
  }

  // 被 Excel 转成序列号的日期（约 1954—2074 年）
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const n = parseFloat(s)
    if (n > 20000 && n < 80000) {
      return { value: fromSerial(n), error: '', timeHint: '' }
    }
  }

  if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/.test(s)) {
    return { value: '', error: '日期 "' + s + '" 存在歧义，请改为 YYYY-MM-DD 格式', timeHint: '' }
  }

  return { value: '', error: '日期格式无法识别：' + s, timeHint: '' }
}

function parseTimeCell(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw).trim()
  if (!s) return { value: '', error: '' }
  const m = s.match(/^(\d{1,2})[:：](\d{1,2})(?::(\d{1,2}))?$/)
  if (!m) return { value: '', error: '时间格式无法识别：' + s }
  const h = parseInt(m[1], 10)
  const mi = parseInt(m[2], 10)
  if (h > 23 || mi > 59) return { value: '', error: '时间超出范围：' + s }
  return { value: dateUtil.pad2(h) + ':' + dateUtil.pad2(mi), error: '' }
}

function cleanQuantity(raw) {
  let s = String(raw === null || raw === undefined ? '' : raw).trim()
  if (!s) return ''
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '')
  if (/^[¥$￥]\s*/.test(s)) s = s.replace(/^[¥$￥]\s*/, '')
  return s
}

function cleanId(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw).trim()
  if (!s) return { value: '', ok: true }
  if (!ID_RE.test(s)) return { value: '', ok: false }
  return { value: s, ok: true }
}

function dupKey(r) {
  return [
    r.workDate, r.workTime || '', r.employeeName || '',
    r.projectName || '', String(r.quantity), r.unitName || '',
    r.workTypeName || '', r.remark || ''
  ].join('|')
}

function settingsOf(bookId) {
  const book = db.getBook(bookId)
  const s = (book && book.settings) || {}
  return {
    dp: typeof s.decimalPlaces === 'number' ? s.decimalPlaces : 2,
    allowDecimal: s.allowDecimalQuantity !== false
  }
}

function rowIsBlank(cells, mapping) {
  const keys = Object.keys(mapping)
  for (let i = 0; i < keys.length; i++) {
    const v = cells[mapping[keys[i]]]
    if (v !== undefined && String(v).trim() !== '') return false
  }
  return true
}

/* ------------------------------------------------------------------ */
/* 分析                                                                */
/* ------------------------------------------------------------------ */

/**
 * @param {string} bookId
 * @param {Array<Array>} table 整张表（第 0 行为表头）
 * @param {object} mapping { fieldKey: columnIndex }
 * @param {object} [opts] { mode: 'merge' | 'newBook' }
 */
function analyze(bookId, table, mapping, opts) {
  const mode = (opts && opts.mode) === 'newBook' ? 'newBook' : 'merge'
  const isNewBook = mode === 'newBook'
  const settings = settingsOf(bookId)
  const header = table[0] || []
  const body = table.slice(1)

  const employees = employeeRepo.listAll(bookId)
  const projects = projectRepo.listAll(bookId)
  const units = unitRepo.listAll(bookId)
  const types = workTypeRepo.listAll(bookId)

  // 这些字典的 key 全部来自用户表格（姓名 / 项目名 / 记录ID），必须用无原型对象：
  // 普通对象上 empByName['__proto__'] 取到的是 Object.prototype，是个「真值但不是员工对象」
  // 的结果，会让这一行被误判成「员工已停用」，或者让新增提示凭空消失。
  const empByName = Object.create(null)
  for (let i = 0; i < employees.length; i++) empByName[normHeader(employees[i].name)] = employees[i]
  const projByName = Object.create(null)
  for (let i = 0; i < projects.length; i++) projByName[normHeader(projects[i].name)] = projects[i]
  const unitByName = Object.create(null)
  for (let i = 0; i < units.length; i++) unitByName[normHeader(units[i].name)] = units[i]
  const typeByName = Object.create(null)
  for (let i = 0; i < types.length; i++) typeByName[normHeader(types[i].name)] = types[i]

  // 按 ID 索引全部记录（含回收站），用于覆盖判断。
  // 新建账本时不与当前账本比对：账本是空的，所有行都是新增。
  const allRecords = isNewBook ? [] : recordRepo.listAll(bookId)
  const byId = Object.create(null)
  const existingKeys = Object.create(null)
  for (let i = 0; i < allRecords.length; i++) {
    const rec = allRecords[i]
    byId[rec.id] = rec
    if (!rec.deletedAt) existingKeys[dupKey(rec)] = true
  }

  const fileKeys = Object.create(null)
  const fileIds = Object.create(null)

  const rows = []
  const newEmployees = Object.create(null)
  const newProjects = Object.create(null)
  const newUnits = Object.create(null)
  const newTypes = Object.create(null)

  let errorCount = 0
  let duplicateCount = 0
  let overwriteCount = 0
  let blankCount = 0

  for (let i = 0; i < body.length; i++) {
    const cells = body[i]
    const line = i + 2

    if (rowIsBlank(cells, mapping)) {
      blankCount++
      continue
    }

    if (rows.length >= MAX_ROWS) {
      throw new Error('单次最多导入 ' + MAX_ROWS + ' 行数据，请拆分文件后重试')
    }

    const errors = []
    const warnings = []

    function cell(key) {
      const idx = mapping[key]
      if (idx === undefined || idx === null || idx < 0) return ''
      return cells[idx] === undefined ? '' : cells[idx]
    }

    /* 记录ID */
    const idRes = cleanId(cell('record_id'))
    let recordId = idRes.value
    if (!idRes.ok) {
      warnings.push('记录ID 格式不正确，本行将作为新记录导入')
      recordId = ''
    }

    /* 日期 */
    const dateRes = parseDateCell(cell('work_date'))
    if (dateRes.error) errors.push(dateRes.error)
    else if (!dateRes.value) errors.push('工作日期不能为空')

    /* 时间 */
    const timeRes = parseTimeCell(cell('work_time'))
    if (timeRes.error) errors.push(timeRes.error)
    const workTime = timeRes.value || dateRes.timeHint || ''

    /* 员工 */
    const empName = String(cell('employee_name') || '').trim()
    if (!empName) errors.push('员工姓名不能为空')
    else if (empName.length > 40) errors.push('员工姓名过长')

    /* 项目 */
    const projName = String(cell('project_name') || '').trim()
    if (!projName) errors.push('项目名称不能为空')
    else if (projName.length > 60) errors.push('项目名称过长')

    /* 单位 */
    const unitName = String(cell('unit_name') || '').trim()
    if (!unitName) errors.push('单位不能为空')
    else if (unitName.length > 20) errors.push('单位名称过长')

    /* 数量 */
    const qtyRaw = cleanQuantity(cell('quantity'))
    const qtyError = validateQuantity(qtyRaw, settings.dp, settings.allowDecimal)
    if (qtyError) errors.push(qtyError)

    /* 备注 */
    let remark = String(cell('remark') || '').trim()
    if (remark.length > MAX_FIELD_LEN) {
      remark = remark.slice(0, MAX_FIELD_LEN)
      warnings.push('备注超出 ' + MAX_FIELD_LEN + ' 字，已截断')
    }

    const typeName = String(cell('work_type') || '').trim()

    /* 实体匹配（新建账本时一律视为新资料，由 commit 在新账本里重建） */
    const employee = (!isNewBook && empName) ? empByName[normHeader(empName)] : null
    const project = (!isNewBook && projName) ? projByName[normHeader(projName)] : null
    const unit = (!isNewBook && unitName) ? unitByName[normHeader(unitName)] : null
    const workType = (!isNewBook && typeName) ? typeByName[normHeader(typeName)] : null

    if (empName && !employee) {
      newEmployees[empName] = true
      warnings.push('将新建员工「' + empName + '」')
    } else if (employee && employee.status !== 'active') {
      warnings.push('员工「' + empName + '」已停用')
    }

    if (projName && !project) {
      newProjects[projName] = true
      warnings.push('将新建项目「' + projName + '」')
    } else if (project && project.status !== 'active') {
      warnings.push('项目「' + projName + '」已停用')
    }

    if (unitName && !unit) {
      newUnits[unitName] = true
      warnings.push('将新建单位「' + unitName + '」')
    }

    if (typeName && !workType) {
      newTypes[typeName] = true
      warnings.push('将新建标签「' + typeName + '」')
    }

    const normalized = {
      recordId: recordId,
      workDate: dateRes.value,
      workTime: workTime,
      employeeName: empName,
      employeeCode: String(cell('employee_code') || '').trim(),
      projectName: projName,
      quantityText: qtyRaw,
      quantity: qtyError ? null : fromScaled(toScaled(qtyRaw, settings.dp), settings.dp),
      unitName: unitName,
      workTypeName: typeName,
      remark: remark,
      employeeId: employee ? employee.id : null,
      projectId: project ? project.id : null,
      unitId: unit ? unit.id : null,
      workTypeId: workType ? workType.id : null
    }

    let status = 'ok'
    let targetId = ''

    if (errors.length > 0) {
      status = 'error'
      errorCount++
    } else if (recordId) {
      if (fileIds[recordId]) {
        status = 'error'
        errors.push('记录ID 与本文件第 ' + fileIds[recordId] + ' 行重复')
        errorCount++
      } else {
        fileIds[recordId] = line
        const hit = byId[recordId]
        if (hit) {
          status = 'overwrite'
          targetId = recordId
          overwriteCount++
          if (hit.deletedAt) warnings.push('该记录在回收站中，覆盖后仍保留在回收站')
        } else {
          status = 'ok'
          targetId = recordId
        }
      }
    } else {
      const key = dupKey(normalized)
      if (existingKeys[key] || fileKeys[key]) {
        status = 'duplicate'
        duplicateCount++
      } else {
        fileKeys[key] = true
      }
    }

    rows.push({
      line: line,
      cells: cells,
      normalized: normalized,
      targetId: targetId,
      errors: errors,
      warnings: warnings,
      status: status,
      include: status === 'ok' || status === 'overwrite'
    })
  }

  const total = rows.length

  return {
    header: header,
    mapping: mapping,
    mode: mode,
    total: total,
    blankRows: blankCount,
    rows: rows,
    errorCount: errorCount,
    duplicateCount: duplicateCount,
    overwriteCount: overwriteCount,
    okCount: total - errorCount - duplicateCount - overwriteCount,
    newEmployees: Object.keys(newEmployees),
    newProjects: Object.keys(newProjects),
    newUnits: Object.keys(newUnits),
    newTypes: Object.keys(newTypes),
    dp: settings.dp
  }
}

/* ------------------------------------------------------------------ */
/* 执行导入                                                            */
/* ------------------------------------------------------------------ */

function ensureEmployee(bookId, name, created) {
  const list = employeeRepo.listAll(bookId)
  for (let i = 0; i < list.length; i++) {
    if (String(list[i].name).trim() === name) return list[i].id
  }
  const item = employeeRepo.create(bookId, { name: name })
  created.push(name)
  return item.id
}

function ensureProject(bookId, name, unitId, created) {
  const list = projectRepo.listAll(bookId)
  for (let i = 0; i < list.length; i++) {
    if (String(list[i].name).trim() === name) return list[i].id
  }
  const item = projectRepo.create(bookId, { name: name, defaultUnitId: unitId || null })
  created.push(name)
  return item.id
}

function ensureUnit(bookId, name, created) {
  const found = unitRepo.findByName(bookId, name)
  if (found) return found.id
  const item = unitRepo.create(bookId, { name: name })
  created.push(name)
  return item.id
}

function ensureWorkType(bookId, name, created) {
  const found = workTypeRepo.findByName(bookId, name)
  if (found) return found.id
  const item = workTypeRepo.create(bookId, { name: name })
  created.push(name)
  return item.id
}

/**
 * @param {string} bookId
 * @param {object} analysis analyze() 的结果（rows 中的 include 由页面控制）
 */
function commit(bookId, analysis) {
  const included = analysis.rows.filter(function (r) {
    return r.include && r.status !== 'error'
  })
  if (included.length === 0) throw new Error('没有需要导入的数据')

  const createdEmployees = []
  const createdProjects = []
  const createdUnits = []
  const createdTypes = []

  // 先创建缺失的基础资料
  for (let i = 0; i < included.length; i++) {
    const n = included[i].normalized
    if (!n.unitId) n.unitId = ensureUnit(bookId, n.unitName, createdUnits)
    if (!n.employeeId) n.employeeId = ensureEmployee(bookId, n.employeeName, createdEmployees)
    if (!n.projectId) n.projectId = ensureProject(bookId, n.projectName, n.unitId, createdProjects)
    if (n.workTypeName && !n.workTypeId) {
      n.workTypeId = ensureWorkType(bookId, n.workTypeName, createdTypes)
    }
  }

  // 重新读取实体，保证名称快照与当前数据一致
  // 记录ID 允许 [A-Za-z0-9_-]，"__proto__" 能通过校验，所以这些按 ID 索引的字典同样要用无原型对象
  const empMap = Object.create(null)
  const emps = employeeRepo.listAll(bookId)
  for (let i = 0; i < emps.length; i++) empMap[emps[i].id] = emps[i].name
  const projMap = Object.create(null)
  const projs = projectRepo.listAll(bookId)
  for (let i = 0; i < projs.length; i++) projMap[projs[i].id] = projs[i].name
  const unitMap = Object.create(null)
  const units = unitRepo.listAll(bookId)
  for (let i = 0; i < units.length; i++) unitMap[units[i].id] = units[i].name
  const typeMap = Object.create(null)
  const types = workTypeRepo.listAll(bookId)
  for (let i = 0; i < types.length; i++) typeMap[types[i].id] = types[i].name

  // 已有记录（覆盖时保留创建时间与回收站状态）
  const oldById = Object.create(null)
  const allRecords = recordRepo.listAll(bookId)
  for (let i = 0; i < allRecords.length; i++) oldById[allRecords[i].id] = allRecords[i]

  const now = Date.now()
  const inserts = []
  const updates = []
  const skipped = []
  const usedIds = Object.create(null)

  for (let i = 0; i < included.length; i++) {
    const row = included[i]
    const n = row.normalized
    if (!n.employeeId || !n.projectId || !n.unitId) {
      skipped.push({ line: row.line, message: '关联的基础资料创建失败' })
      continue
    }
    if (typeof n.quantity !== 'number' || !isFinite(n.quantity) || n.quantity <= 0) {
      skipped.push({ line: row.line, message: '数量不合法' })
      continue
    }

    const old = row.targetId ? oldById[row.targetId] : null
    let id = row.targetId || uid('record')
    if (usedIds[id]) {
      skipped.push({ line: row.line, message: '记录ID 重复，已跳过' })
      continue
    }
    usedIds[id] = true

    const record = {
      id: id,
      bookId: bookId,
      employeeId: n.employeeId,
      employeeName: empMap[n.employeeId] || n.employeeName,
      projectId: n.projectId,
      projectName: projMap[n.projectId] || n.projectName,
      workDate: n.workDate,
      workTime: n.workTime || '',
      workTypeId: n.workTypeId || null,
      workTypeName: n.workTypeId ? (typeMap[n.workTypeId] || n.workTypeName) : '',
      quantity: n.quantity,
      unitId: n.unitId,
      unitName: unitMap[n.unitId] || n.unitName,
      remark: n.remark || '',
      createdAt: old ? old.createdAt : now,
      updatedAt: now,
      deletedAt: old ? (old.deletedAt || null) : null,
      version: old ? (old.version || 1) + 1 : 1
    }

    if (old) updates.push(record)
    else inserts.push(record)
  }

  if (!inserts.length && !updates.length) throw new Error('没有可写入的有效记录')

  const saved = recordRepo.upsertMany(bookId, inserts, updates)

  return {
    imported: saved.inserted + saved.updated,
    inserted: saved.inserted,
    updated: saved.updated,
    skipped: skipped,
    createdEmployees: createdEmployees,
    createdProjects: createdProjects,
    createdUnits: createdUnits,
    createdTypes: createdTypes,
    total: analysis.total
  }
}

/* ------------------------------------------------------------------ */
/* 新建账本导入                                                        */
/* ------------------------------------------------------------------ */

/** 同名账本自动加序号，避免出现两个一模一样的名字 */
function uniqueBookName(name) {
  const base = String(name || '').trim() || '导入的账本'
  const exists = db.listBooks({ includeArchived: true })
  const taken = {}
  for (let i = 0; i < exists.length; i++) taken[exists[i].name] = true
  if (!taken[base]) return base
  let n = 2
  while (taken[base + '（' + n + '）']) n++
  return base + '（' + n + '）'
}

/**
 * 新账本不能继承旧账本的实体引用：defaultUnitId / defaultWorkTypeId 指向的是
 * 原账本的 unit / workType id，新账本里并不存在这些实体，直接带过去会让
 * 「默认单位 / 默认标签」静默失效（record-form 里 indexOf 恒为 -1）。
 * 这里只保留与实体无关的标量设置（小数位、是否允许小数、默认日期）。
 */
function newBookSettings(settings) {
  const s = Object.assign({}, settings || {})
  delete s.defaultUnitId
  delete s.defaultWorkTypeId
  return s
}

/**
 * 按表格数据新建一个账本并写入，当前账本一条都不动。
 * analysis 必须是 mode='newBook' 的分析结果：基础资料 id 为空，由 commit 在新账本里重建。
 *
 * @param {object} analysis
 * @param {object} opts { name, fileName, settings }
 * @returns {{book: object, result: object}}
 */
function commitToNewBook(analysis, opts) {
  const o = opts || {}
  if (!analysis || analysis.mode !== 'newBook') {
    throw new Error('导入方式已变更，请重新校验后再试')
  }
  const included = analysis.rows.filter(function (r) {
    return r.include && r.status !== 'error'
  })
  if (included.length === 0) throw new Error('没有需要导入的数据')

  const book = db.createBook({
    name: uniqueBookName(o.name),
    description: '从 Excel「' + (o.fileName || '未命名文件') + '」导入',
    settings: newBookSettings(o.settings)
  })

  try {
    const result = commit(book.id, analysis)
    return { book: book, result: result }
  } catch (e) {
    // 写入失败就把刚建的账本删掉，不留下空壳账本
    try {
      db.deleteBook(book.id)
    } catch (e2) {
      // 删除失败不影响向上抛原始错误
    }
    throw e
  }
}

/* ------------------------------------------------------------------ */
/* 报告                                                                */
/* ------------------------------------------------------------------ */

function buildReport(analysis, result, fileName, bookName) {
  const lines = []
  lines.push('工量本数据导入报告')
  lines.push('')
  lines.push('导入时间：' + dateUtil.nowStamp())
  lines.push('源文件：' + (fileName || '未命名文件'))
  lines.push('目标账本：' + (bookName || ''))
  lines.push('')
  lines.push('总数据行数：' + analysis.total)
  lines.push('新增记录：' + result.inserted)
  lines.push('覆盖记录：' + result.updated)
  lines.push('导入失败：' + (analysis.errorCount + result.skipped.length))
  lines.push('跳过的重复数据：' + analysis.duplicateCount)
  lines.push('')
  lines.push('新增员工：' + result.createdEmployees.length + (result.createdEmployees.length ? '（' + result.createdEmployees.join('、') + '）' : ''))
  lines.push('新增项目：' + result.createdProjects.length + (result.createdProjects.length ? '（' + result.createdProjects.join('、') + '）' : ''))
  lines.push('新增单位：' + result.createdUnits.length + (result.createdUnits.length ? '（' + result.createdUnits.join('、') + '）' : ''))
  lines.push('新增标签：' + result.createdTypes.length + (result.createdTypes.length ? '（' + result.createdTypes.join('、') + '）' : ''))
  lines.push('')

  const errs = analysis.rows.filter(function (r) {
    return r.status === 'error'
  })
  if (errs.length > 0 || result.skipped.length > 0) {
    lines.push('失败明细：')
    for (let i = 0; i < errs.length && i < 100; i++) {
      lines.push('第 ' + errs[i].line + ' 行：' + errs[i].errors.join('；'))
    }
    for (let i = 0; i < result.skipped.length && i < 100; i++) {
      lines.push('第 ' + result.skipped[i].line + ' 行：' + result.skipped[i].message)
    }
    if (errs.length > 100) lines.push('…… 其余 ' + (errs.length - 100) + ' 条见导入预览')
    lines.push('')
  }

  const text = lines.join('\r\n')
  const name = 'import-report-' + dateUtil.fileStamp() + '.txt'
  const filePath = paths.importsDir + '/' + name
  try {
    fsu.writeText(filePath, text)
  } catch (e) {
    // 报告写入失败不影响导入结果
  }
  return { text: text, fileName: name, filePath: filePath }
}

module.exports = {
  MAX_ROWS,
  autoMap,
  analyze,
  commit,
  commitToNewBook,
  uniqueBookName,
  buildReport,
  readTable: xlsxReader.readTable
}
