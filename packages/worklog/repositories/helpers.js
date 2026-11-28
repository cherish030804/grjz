const db = require('../storage/db')
const { uid } = require('../utils/id')

function now() {
  return Date.now()
}

function normalizeName(name) {
  return (name === null || name === undefined) ? '' : String(name).trim()
}

function nameTaken(items, name, excludeId) {
  const target = normalizeName(name)
  if (!target) return false
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (excludeId && it.id === excludeId) continue
    if (normalizeName(it.name) === target) return true
  }
  return false
}

function sortByOrder(items) {
  return items.slice().sort(function (a, b) {
    const oa = typeof a.sortOrder === 'number' ? a.sortOrder : 9999
    const ob = typeof b.sortOrder === 'number' ? b.sortOrder : 9999
    if (oa !== ob) return oa - ob
    return (a.createdAt || 0) - (b.createdAt || 0)
  })
}

function nextSortOrder(items) {
  let max = 0
  for (let i = 0; i < items.length; i++) {
    const o = items[i].sortOrder || 0
    if (o > max) max = o
  }
  return max + 1
}

function keywordMatch(text, keyword) {
  if (!keyword) return true
  return String(text || '').toLowerCase().indexOf(String(keyword).toLowerCase()) >= 0
}

module.exports = { now, normalizeName, nameTaken, sortByOrder, nextSortOrder, keywordMatch, uid, db }
