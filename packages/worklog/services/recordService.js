const recordRepo = require('../repositories/recordRepo')
const employeeRepo = require('../repositories/employeeRepo')
const projectRepo = require('../repositories/projectRepo')
const unitRepo = require('../repositories/unitRepo')
const workTypeRepo = require('../repositories/workTypeRepo')
const session = require('./session')
const aggregate = require('./aggregate')
const dateUtil = require('../utils/date')
const { validateQuantity, toScaled, formatScaled, fromScaled } = require('../utils/decimal')
const { uid } = require('../utils/id')
const LOG = require('../../../utils/op-log')

function bookSettings(bookId) {
  const book = require('../storage/db').getBook(bookId)
  const s = (book && book.settings) || {}
  return {
    decimalPlaces: typeof s.decimalPlaces === 'number' ? s.decimalPlaces : 2,
    allowDecimalQuantity: s.allowDecimalQuantity !== false
  }
}

function briefQty(bookId, v) {
  const dp = bookSettings(bookId).decimalPlaces
  return formatScaled(toScaled(v, dp), dp)
}

/** 日志里的一句话摘要：2026-11-28 09:00 · 张三 · 工地施工 · 8件 */
function brief(bookId, r) {
  if (!r) return ''
  const when = (r.workDate || '') + (r.workTime ? (' ' + r.workTime) : '')
  const head = [when, r.employeeName, r.projectName].filter(function (s) {
    return !!s
  }).join(' · ')
  return head + ' · ' + briefQty(bookId, r.quantity) + (r.unitName || '')
}

function normalizeTime(t) {
  if (!t) return ''
  const s = String(t).trim()
  if (!s) return ''
  if (!/^\d{1,2}:\d{2}$/.test(s)) throw new Error('工作时间格式应为 HH:mm')
  const parts = s.split(':')
  const h = parseInt(parts[0], 10)
  const m = parseInt(parts[1], 10)
  if (h < 0 || h > 23 || m < 0 || m > 59) throw new Error('工作时间不合法')
  return dateUtil.pad2(h) + ':' + dateUtil.pad2(m)
}

function buildPayload(bookId, input, existing) {
  const settings = bookSettings(bookId)

  const workDate = String(input.workDate || '').trim()
  if (!workDate) throw new Error('请选择工作日期')
  if (!dateUtil.isDateStr(workDate)) throw new Error('工作日期格式应为 YYYY-MM-DD')

  const employee = employeeRepo.getById(bookId, input.employeeId)
  if (!employee) throw new Error('请选择员工')
  if (employee.status !== 'active' && (!existing || existing.employeeId !== employee.id)) {
    throw new Error('该员工已停用，无法新增记录')
  }

  const project = projectRepo.getById(bookId, input.projectId)
  if (!project) throw new Error('请选择项目')
  if (project.status !== 'active' && (!existing || existing.projectId !== project.id)) {
    throw new Error('该项目已停用，无法新增记录')
  }

  const unit = unitRepo.getById(bookId, input.unitId)
  if (!unit) throw new Error('请选择单位')
  if (unit.status !== 'active' && (!existing || existing.unitId !== unit.id)) {
    throw new Error('该单位已停用，无法用于新记录')
  }

  let workType = null
  let workTypeId = null
  if (input.workTypeId) {
    workType = workTypeRepo.getById(bookId, input.workTypeId)
    if (!workType) throw new Error('标签不存在')
    if (workType.status !== 'active' && (!existing || existing.workTypeId !== workType.id)) {
      throw new Error('该标签已停用，无法用于新记录')
    }
    workTypeId = workType.id
  }

  const qtyError = validateQuantity(input.quantity, settings.decimalPlaces, settings.allowDecimalQuantity)
  if (qtyError) throw new Error(qtyError)

  const scaled = toScaled(input.quantity, settings.decimalPlaces)
  const quantity = fromScaled(scaled, settings.decimalPlaces)

  // 同一关联对象未变更时保留历史名称快照，避免改名回写历史
  const sameEmployee = existing && existing.employeeId === employee.id
  const sameProject = existing && existing.projectId === project.id
  const sameUnit = existing && existing.unitId === unit.id
  const sameType = existing && existing.workTypeId === workTypeId

  return {
    workDate: workDate,
    workTime: normalizeTime(input.workTime),
    employeeId: employee.id,
    employeeName: sameEmployee && existing.employeeName ? existing.employeeName : employee.name,
    projectId: project.id,
    projectName: sameProject && existing.projectName ? existing.projectName : project.name,
    workTypeId: workTypeId,
    workTypeName: workType ? (sameType && existing.workTypeName ? existing.workTypeName : workType.name) : '',
    quantity: quantity,
    unitId: unit.id,
    unitName: sameUnit && existing.unitName ? existing.unitName : unit.name,
    remark: (input.remark || '').toString()
  }
}

function create(bookId, input) {
  const data = buildPayload(bookId, input, null)
  const ts = Date.now()
  const record = Object.assign({
    id: uid('record'),
    bookId: bookId,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
    version: 1
  }, data)
  const saved = recordRepo.insert(bookId, record)
  LOG.add(LOG.KEY_WORKLOG, '新增记录', brief(bookId, saved))
  return saved
}

function update(bookId, id, input) {
  const existing = recordRepo.getById(bookId, id)
  if (!existing) throw new Error('工作记录不存在')
  const data = buildPayload(bookId, input, existing)
  const next = Object.assign({}, existing, data, {
    updatedAt: Date.now(),
    version: (existing.version || 1) + 1
  })
  const saved = recordRepo.replace(bookId, next)

  // 日志里带上最关键的改动，翻日志时不用再点进记录
  let detail = brief(bookId, saved)
  if (String(existing.quantity) !== String(saved.quantity)) {
    detail += '（数量 ' + briefQty(bookId, existing.quantity) + '→' + briefQty(bookId, saved.quantity) + '）'
  } else if (existing.workDate !== saved.workDate) {
    detail += '（日期 ' + existing.workDate + '→' + saved.workDate + '）'
  }
  LOG.add(LOG.KEY_WORKLOG, '修改记录', detail)
  return saved
}

function softDelete(bookId, id) {
  const before = recordRepo.getById(bookId, id)
  const out = recordRepo.softDelete(bookId, id)
  LOG.add(LOG.KEY_WORKLOG, '删除记录', brief(bookId, before || out))
  return out
}

function restore(bookId, id) {
  const out = recordRepo.restore(bookId, id)
  LOG.add(LOG.KEY_WORKLOG, '恢复记录', brief(bookId, out))
  return out
}

function purge(bookId, id) {
  const before = recordRepo.getById(bookId, id)
  const out = recordRepo.purge(bookId, id)
  LOG.add(LOG.KEY_WORKLOG, '彻底删除记录', brief(bookId, before))
  return out
}

/** 首页今日概况 */
function todayOverview(bookId) {
  const dp = bookSettings(bookId).decimalPlaces
  const today = dateUtil.today()
  const records = recordRepo.queryAll(bookId, { dateFrom: today, dateTo: today })
  return {
    date: today,
    dateText: dateUtil.cnDate(today),
    weekday: dateUtil.weekdayCn(today),
    recordCount: records.length,
    employeeCount: aggregate.distinctCount(records, 'employeeId'),
    projectCount: aggregate.distinctCount(records, 'projectId'),
    units: aggregate.groupByUnit(records, dp)
  }
}

function recent(bookId, limit) {
  const dp = bookSettings(bookId).decimalPlaces
  const res = recordRepo.list(bookId, { page: 1, pageSize: limit || 6 })
  if (!res.items.length) return []
  return res.items.map(function (r) {
    return Object.assign({}, r, {
      qtyText: formatScaled(toScaled(r.quantity, dp), dp),
      timeText: r.workTime || '未填时间'
    })
  })
}

function detailView(bookId, id) {
  const r = recordRepo.getById(bookId, id)
  if (!r) return null
  const dp = bookSettings(bookId).decimalPlaces
  return Object.assign({}, r, {
    qtyText: formatScaled(toScaled(r.quantity, dp), dp),
    createdAtText: dateUtil.formatTimestamp(r.createdAt),
    updatedAtText: dateUtil.formatTimestamp(r.updatedAt),
    deletedAtText: r.deletedAt ? dateUtil.formatTimestamp(r.deletedAt) : '',
    weekday: dateUtil.weekdayCn(r.workDate),
    dateLine: r.workDate + ' ' + dateUtil.weekdayCn(r.workDate) + (r.workTime ? (' · ' + r.workTime) : ''),
    typeText: r.workTypeName || '未分类'
  })
}

module.exports = {
  create,
  update,
  softDelete,
  restore,
  purge,
  todayOverview,
  recent,
  detailView,
  bookSettings,
  brief
}
