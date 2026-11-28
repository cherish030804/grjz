const { toScaled, formatScaled } = require('../utils/decimal')

/** 按单位分组汇总（绝不跨单位相加） */
function groupByUnit(records, dp) {
  const map = {}
  const order = []

  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    const key = r.unitId || ('name:' + (r.unitName || ''))
    if (!map[key]) {
      map[key] = {
        unitId: r.unitId || null,
        unitName: r.unitName || '未填单位',
        scaled: 0,
        count: 0
      }
      order.push(key)
    }
    const s = toScaled(r.quantity, dp)
    if (!isNaN(s)) map[key].scaled += s
    map[key].count += 1
  }

  const out = []
  for (let i = 0; i < order.length; i++) {
    const g = map[order[i]]
    out.push({
      unitId: g.unitId,
      unitName: g.unitName,
      scaled: g.scaled,
      count: g.count,
      qtyText: formatScaled(g.scaled, dp)
    })
  }

  out.sort(function (a, b) {
    if (b.scaled !== a.scaled) return b.scaled - a.scaled
    return a.unitName < b.unitName ? -1 : 1
  })
  return out
}

/**
 * 按任意维度分组，每组内部再按单位拆分
 * keyFn 返回 { key, name }
 */
function groupRecords(records, dp, keyFn) {
  const map = {}
  const order = []

  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    const info = keyFn(r)
    const key = info.key
    if (!map[key]) {
      map[key] = {
        key: key,
        name: info.name,
        records: [],
        dateFrom: r.workDate,
        dateTo: r.workDate
      }
      order.push(key)
    }
    const g = map[key]
    g.records.push(r)
    if (r.workDate < g.dateFrom) g.dateFrom = r.workDate
    if (r.workDate > g.dateTo) g.dateTo = r.workDate
  }

  const out = []
  for (let i = 0; i < order.length; i++) {
    const g = map[order[i]]
    out.push({
      key: g.key,
      name: g.name,
      count: g.records.length,
      units: groupByUnit(g.records, dp),
      dateFrom: g.dateFrom,
      dateTo: g.dateTo
    })
  }

  out.sort(function (a, b) {
    if (b.count !== a.count) return b.count - a.count
    return a.name < b.name ? -1 : 1
  })
  return out
}

function distinctCount(records, field) {
  const set = {}
  let n = 0
  for (let i = 0; i < records.length; i++) {
    const v = records[i][field]
    if (!v) continue
    if (!set[v]) {
      set[v] = true
      n++
    }
  }
  return n
}

module.exports = { groupByUnit, groupRecords, distinctCount }
