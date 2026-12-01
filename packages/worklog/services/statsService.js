const recordRepo = require('../repositories/recordRepo')
const aggregate = require('./aggregate')
const db = require('../storage/db')
const dateUtil = require('../utils/date')
const { toScaled, formatScaled } = require('../utils/decimal')

function dpOf(bookId) {
  const book = db.getBook(bookId)
  const s = (book && book.settings) || {}
  const dp = typeof s.decimalPlaces === 'number' ? s.decimalPlaces : 2
  return Math.min(Math.max(dp, 0), 4)
}

function idArray(v) {
  if (!Array.isArray(v)) return []
  const out = []
  for (let i = 0; i < v.length; i++) {
    if (v[i]) out.push(String(v[i]))
  }
  return out
}

function normalizeFilters(filters) {
  const f = filters || {}
  return {
    dateFrom: f.dateFrom || '',
    dateTo: f.dateTo || '',
    keyword: String(f.keyword || '').trim(),
    keywordFields: Array.isArray(f.keywordFields) ? f.keywordFields.slice() : [],
    employeeId: f.employeeId || '',
    projectId: f.projectId || '',
    unitId: f.unitId || '',
    workTypeId: f.workTypeId || '',
    employeeIds: idArray(f.employeeIds),
    projectIds: idArray(f.projectIds),
    unitIds: idArray(f.unitIds),
    workTypeIds: idArray(f.workTypeIds),
    uncategorized: !!f.uncategorized
  }
}

function query(bookId, filters) {
  return recordRepo.queryAll(bookId, normalizeFilters(filters))
}

function rangeText(from, to) {
  if (!from && !to) return '全部日期'
  if (from && to && from === to) return dateUtil.cnDate(from)
  if (from && to) return from + ' 至 ' + to
  if (from) return from + ' 起'
  return '截至 ' + to
}

// 工量本是「谁干了多少活」的账本，统计第一眼就该看到人。
// 员工放在第一位并作为默认维度；项目 / 单位 / 日期 / 标签 / 备注为可选维度，
// 覆盖「按什么统计」的常见复盘视角。所有维度共用同一套统计口径与展示样式。
const DIMENSIONS = [
  { key: 'employee', name: '员工' },
  { key: 'project', name: '项目' },
  { key: 'unit', name: '单位' },
  { key: 'date', name: '日期' },
  { key: 'workType', name: '标签' },
  { key: 'remark', name: '备注' }
]

const DEFAULT_DIMENSION = 'employee'

// 分组区的标题：明确写出「按什么统计」，跟随当前维度自动更新
const DIM_TITLES = {
  employee: '按员工统计',
  project: '按项目统计',
  unit: '按单位统计',
  date: '按日期统计',
  workType: '按标签统计',
  remark: '按备注统计'
}

function dimensionOf(key) {
  // 'overview' 是旧版「综合 = 标签分布」的维度名，老参数一律归到员工视图
  if (!key || key === 'overview') return DEFAULT_DIMENSION
  for (let i = 0; i < DIMENSIONS.length; i++) {
    if (DIMENSIONS[i].key === key) return key
  }
  return DEFAULT_DIMENSION
}

function keyFnFor(dimension) {
  if (dimension === 'employee') {
    return function (r) {
      return { key: r.employeeId || ('name:' + r.employeeName), name: r.employeeName || '未知员工' }
    }
  }
  if (dimension === 'project') {
    return function (r) {
      return { key: r.projectId || ('name:' + r.projectName), name: r.projectName || '未知项目' }
    }
  }
  if (dimension === 'date') {
    return function (r) {
      return { key: r.workDate, name: r.workDate }
    }
  }
  if (dimension === 'unit') {
    return function (r) {
      return { key: r.unitId || ('name:' + r.unitName), name: r.unitName || '未填单位' }
    }
  }
  if (dimension === 'workType') {
    return function (r) {
      if (!r.workTypeId) return { key: 'none', name: '未分类' }
      return { key: r.workTypeId, name: r.workTypeName || '未分类' }
    }
  }
  if (dimension === 'remark') {
    // 备注按原文分组；空备注归到「未填写备注」，避免所有空值散成多组
    return function (r) {
      const text = (r.remark || '').trim()
      return { key: 'remark:' + text, name: text || '未填写备注' }
    }
  }
  return function (r) {
    return { key: r.employeeId, name: r.employeeName }
  }
}

function buildGroupView(g, dimension, dp, totalCount) {
  const units = g.units.map(function (u) {
    return {
      unitName: u.unitName,
      qtyText: u.qtyText,
      count: u.count
    }
  })

  let displayName = g.name
  if (dimension === 'date') {
    displayName = dateUtil.cnDate(g.name) + ' ' + dateUtil.weekdayCn(g.name)
  }

  const range = g.dateFrom === g.dateTo
    ? dateUtil.cnDate(g.dateFrom)
    : dateUtil.cnDate(g.dateFrom) + ' - ' + dateUtil.cnDate(g.dateTo)

  // 主数量文案：仅用于单一单位的场景展示，多单位时分别展示
  let mainQty = ''
  if (units.length === 1) mainQty = units[0].qtyText + ' ' + units[0].unitName

  // 占比按「记录数」算：条数天然不跨单位，是唯一能安全横比的指标。
  // 日期维度按天分布，占比没有意义，不展示。
  const pct = totalCount > 0 ? Math.round((g.count / totalCount) * 100) : 0
  const showPct = dimension !== 'date'
  // 极小占比也要留一条能看见的短线，否则条数 > 0 却显示为空
  const barPct = showPct && g.count > 0 && pct < 2 ? 2 : pct

  return {
    key: g.key,
    name: displayName,
    rawName: g.name,
    count: g.count,
    units: units,
    multiUnit: units.length > 1,
    mainQty: mainQty,
    rangeText: range,
    pct: pct,
    pctText: pct + '%',
    barPct: barPct,
    showPct: showPct
  }
}

/** 取某组在指定单位下的数量（scaled），没有则 0 */
function unitQtyOf(g, unitName) {
  for (let i = 0; i < g.units.length; i++) {
    if (g.units[i].unitName === unitName) return g.units[i].scaled || 0
  }
  return 0
}

/**
 * 统计计算
 * @returns { groups, totalCount, totalUnits, summary }
 */
function compute(bookId, options) {
  const opts = options || {}
  const dimension = dimensionOf(opts.dimension)
  const dp = dpOf(bookId)
  const records = query(bookId, opts.filters)

  const totalUnits = aggregate.groupByUnit(records, dp).map(function (u) {
    return { unitName: u.unitName, qtyText: u.qtyText, count: u.count }
  })

  const result = {
    dimension: dimension,
    title: DIM_TITLES[dimension] || '分组统计',
    totalCount: records.length,
    totalUnits: totalUnits,
    distinctEmployees: aggregate.distinctCount(records, 'employeeId'),
    distinctProjects: aggregate.distinctCount(records, 'projectId'),
    distinctUnits: totalUnits.length,
    activeDays: 0,
    dataFrom: '',
    dataTo: '',
    groups: [],
    truncated: false
  }

  // 实际命中数据的日期覆盖情况（与筛选范围区分，供结果说明使用）
  let minDate = ''
  let maxDate = ''
  const daySet = {}
  for (let i = 0; i < records.length; i++) {
    const d = records[i].workDate
    if (!d) continue
    daySet[d] = true
    if (!minDate || d < minDate) minDate = d
    if (!maxDate || d > maxDate) maxDate = d
  }
  result.activeDays = Object.keys(daySet).length
  result.dataFrom = minDate
  result.dataTo = maxDate

  const grouped = aggregate.groupRecords(records, dp, keyFnFor(dimension))

  if (dimension === 'date') {
    grouped.sort(function (a, b) {
      return a.key < b.key ? 1 : -1
    })
  }

  // 「谁干得最多」是工量本最想看的排序：整本账只用一个单位时，
  // 按该单位数量从大到小排；一旦出现多种单位，数量之间不可比，
  // 退回按记录条数排（条数天然不跨单位）。
  const singleUnit = totalUnits.length === 1 ? totalUnits[0].unitName : ''
  if (singleUnit && (dimension === 'employee' || dimension === 'project' || dimension === 'workType' || dimension === 'remark')) {
    grouped.sort(function (a, b) {
      const qa = unitQtyOf(a, singleUnit)
      const qb = unitQtyOf(b, singleUnit)
      if (qb !== qa) return qb - qa
      if (b.count !== a.count) return b.count - a.count
      return a.name < b.name ? -1 : 1
    })
  }

  const MAX = 300
  result.truncated = grouped.length > MAX
  result.groups = grouped.slice(0, MAX).map(function (g) {
    return buildGroupView(g, dimension, dp, records.length)
  })
  return result
}

/** 供明细跳转使用：返回该分组下的记录。
 *  分组键必须与 keyFnFor 完全一致：有 ID 用 ID，无 ID 用 'name:'+名称。
 *  历史 / 导入数据常常只有名称没有 ID，若这里只按 ID 匹配，点开分组会得到空列表。 */
function groupRecords(bookId, filters, dimension, key) {
  const records = query(bookId, filters)
  const rawKey = key == null ? '' : String(key)
  if (dimension === 'workType') {
    if (rawKey === 'none') {
      return records.filter(function (r) {
        return !r.workTypeId
      })
    }
    return records.filter(function (r) {
      return r.workTypeId === rawKey
    })
  }
  if (dimension === 'employee') {
    return records.filter(function (r) {
      return (r.employeeId || ('name:' + r.employeeName)) === rawKey
    })
  }
  if (dimension === 'project') {
    return records.filter(function (r) {
      return (r.projectId || ('name:' + r.projectName)) === rawKey
    })
  }
  if (dimension === 'unit') {
    return records.filter(function (r) {
      return (r.unitId || ('name:' + r.unitName)) === rawKey
    })
  }
  if (dimension === 'date') {
    return records.filter(function (r) {
      return r.workDate === rawKey
    })
  }
  if (dimension === 'remark') {
    const text = rawKey.indexOf('remark:') === 0 ? rawKey.slice(7) : rawKey
    return records.filter(function (r) {
      return (r.remark || '').trim() === text
    })
  }
  return records
}

/** 员工/项目累计工作量（详情页用） */
function workloadOf(bookId, field, id) {
  const dp = dpOf(bookId)
  const filters = {}
  filters[field] = id
  const records = recordRepo.queryAll(bookId, filters)
  return {
    count: records.length,
    units: aggregate.groupByUnit(records, dp).map(function (u) {
      return { unitName: u.unitName, qtyText: u.qtyText }
    }),
    map: groupByDate(records, dp)
  }
}

function groupByDate(records, dp) {
  const map = {}
  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    if (!map[r.workDate]) map[r.workDate] = []
    map[r.workDate].push(r)
  }
  const keys = Object.keys(map).sort().reverse()
  return keys.map(function (k) {
    return {
      date: k,
      dateText: dateUtil.cnDate(k) + ' ' + dateUtil.weekdayCn(k),
      items: map[k].map(function (r) {
        return Object.assign({}, r, {
          qtyText: formatScaled(toScaled(r.quantity, dp), dp)
        })
      })
    }
  })
}

module.exports = {
  DIMENSIONS,
  DEFAULT_DIMENSION,
  DIM_TITLES,
  dimensionOf,
  compute,
  query,
  groupRecords,
  workloadOf,
  rangeText,
  dpOf
}
