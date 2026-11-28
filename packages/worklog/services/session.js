const db = require('../storage/db')
const schema = require('../storage/schema')

let state = {
  bookId: null,
  book: null
}

function loadCurrent() {
  let id = db.getCurrentBookId()
  if (!id) {
    const actives = db.listBooks({ includeArchived: false })
    if (actives.length > 0) id = actives[0].id
  }
  state.bookId = id
  state.book = id ? db.getBook(id) : null
  return state.book
}

function refresh() {
  return loadCurrent()
}

function getBookId() {
  if (!state.bookId) loadCurrent()
  if (state.bookId && !db.getBook(state.bookId)) loadCurrent()
  return state.bookId
}

function getBook() {
  const id = getBookId()
  if (!id) return null
  if (!state.book || state.book.id !== id) state.book = db.getBook(id)
  return state.book
}

function hasBook() {
  return !!getBookId()
}

function switchBook(bookId) {
  db.setCurrentBook(bookId)
  return loadCurrent()
}

function getBookSettings() {
  const book = getBook()
  const base = Object.assign({}, schema.DEFAULT_BOOK_SETTINGS)
  if (!book) return base
  return Object.assign(base, book.settings || {})
}

function getDecimalPlaces() {
  const s = getBookSettings()
  const dp = typeof s.decimalPlaces === 'number' ? s.decimalPlaces : 2
  return Math.min(Math.max(dp, 0), 4)
}

function getAppSettings() {
  return db.getSettings()
}

module.exports = {
  loadCurrent,
  refresh,
  getBookId,
  getBook,
  hasBook,
  switchBook,
  getBookSettings,
  getDecimalPlaces,
  getAppSettings
}
