/**
 * 数据访问层核心
 * 负责：目录结构、manifest、应用设置、账本、按账本隔离的集合文件读写、内存缓存。
 * 页面不得直接调用本模块的文件方法，业务统一走 repositories / services。
 */

const paths = require('./paths')
const fsu = require('./fsutil')
const schema = require('./schema')
const { uid } = require('../utils/id')

const cache = {
  manifest: null,
  settings: null,
  books: null,
  colls: {},
  versions: {}
}

function emptyItemsFile() {
  return {
    schemaVersion: schema.SCHEMA_VERSION,
    dataVersion: 0,
    updatedAt: 0,
    items: []
  }
}

function readItemsFile(filePath) {
  const obj = fsu.readJSONStrict(filePath)
  if (!obj) return emptyItemsFile()
  if (typeof obj !== 'object' || !Array.isArray(obj.items)) {
    throw new Error('数据文件结构不正确：' + filePath)
  }
  return {
    schemaVersion: obj.schemaVersion || schema.SCHEMA_VERSION,
    dataVersion: obj.dataVersion || 0,
    updatedAt: obj.updatedAt || 0,
    items: obj.items
  }
}

/* ------------------------------------------------------------------ */
/* 初始化                                                              */
/* ------------------------------------------------------------------ */

function ensureStructure() {
  fsu.ensureDir(paths.ROOT)
  fsu.ensureDir(paths.dataDir)
  fsu.ensureDir(paths.booksDir)
  fsu.ensureDir(paths.backupsDir)
  fsu.ensureDir(paths.importsDir)
  fsu.ensureDir(paths.exportsDir)
  fsu.ensureDir(paths.tempDir)
}

/** 返回 true 表示已有数据清单（非首次使用） */
function bootstrap() {
  ensureStructure()

  if (!fsu.exists(paths.manifest)) {
    cache.manifest = null
    return false
  }

  let m
  try {
    m = fsu.readJSONStrict(paths.manifest)
  } catch (e) {
    throw new Error('数据清单损坏，已停止加载以保护原始数据')
  }
  if (!m || typeof m !== 'object') throw new Error('数据清单格式不正确')
  if (!m.schemaVersion) throw new Error('数据清单缺少版本信息')

  if (m.schemaVersion > schema.SCHEMA_VERSION) {
    throw new Error('数据版本高于当前版本，请升级小程序后再打开')
  }

  cache.manifest = m

  if (m.schemaVersion < schema.SCHEMA_VERSION) {
    migrate(m)
  }

  return true
}

function migrate(manifest) {
  // 升级前保留原始清单，失败可回滚
  try {
    fsu.copy(paths.manifest, paths.manifest + '.v' + manifest.schemaVersion)
  } catch (e) {
    // 备份失败则中止迁移
    throw new Error('数据升级前备份失败，已中止升级')
  }

  let version = manifest.schemaVersion
  // V1 为首个版本，后续版本在此追加迁移步骤
  while (version < schema.SCHEMA_VERSION) {
    if (version === 0) {
      version = 1
    } else {
      // 缺少 vN→vN+1 的迁移步骤时不能静默 break：
      // 那样版本号提升了、数据却没升级，而且每次启动都会重复做一遍
      // 「备份 manifest + 重写 manifest」的无效动作，问题要到线上才暴露。
      throw new Error('缺少 v' + version + '→v' + (version + 1) + ' 的数据迁移步骤，请在 migrate() 中补上')
    }
  }

  cache.manifest.schemaVersion = version
  cache.manifest.updatedAt = Date.now()
  saveManifest()
}

function getManifest() {
  return cache.manifest
}

function ensureManifest() {
  if (cache.manifest) return cache.manifest
  cache.manifest = {
    appName: schema.APP_NAME,
    appVersion: schema.APP_VERSION,
    schemaVersion: schema.SCHEMA_VERSION,
    dataVersion: 1,
    currentBookId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    storageFormat: 'json',
    books: []
  }
  fsu.writeJSONSafe(paths.manifest, cache.manifest)
  return cache.manifest
}

function saveManifest() {
  if (!cache.manifest) throw new Error('数据清单尚未初始化')
  cache.manifest.updatedAt = Date.now()
  try {
    fsu.writeJSONSafe(paths.manifest, cache.manifest)
  } catch (e) {
    // 写失败时 currentBookId 已经在内存里改成了新值：不回滚的话，
    // 切换账本本次会话生效、重启后又回到旧账本，界面和数据对不上。
    // 以磁盘上的值为准回滚；磁盘也读不出时保留内存值，错误照常抛给调用方。
    try {
      const disk = fsu.readJSONStrict(paths.manifest)
      if (disk && disk.currentBookId !== undefined) cache.manifest.currentBookId = disk.currentBookId
    } catch (e2) {
      // 磁盘不可读，无从回滚
    }
    throw e
  }
}

/* ------------------------------------------------------------------ */
/* 应用设置                                                            */
/* ------------------------------------------------------------------ */

function readSettingsFile() {
  if (!fsu.exists(paths.settings)) return null
  return fsu.readJSONStrict(paths.settings)
}

function getSettings() {
  if (cache.settings) return cache.settings
  let obj = null
  try {
    obj = readSettingsFile()
  } catch (e) {
    obj = null
  }
  const merged = Object.assign({}, schema.DEFAULT_SETTINGS, (obj && obj.settings) || {})
  cache.settings = merged
  return merged
}

function saveSettings(settings) {
  const dv = (cache.versions.settings || 0) + 1
  fsu.writeJSONSafe(paths.settings, {
    schemaVersion: schema.SCHEMA_VERSION,
    dataVersion: dv,
    updatedAt: Date.now(),
    settings: settings
  })
  cache.versions.settings = dv
  cache.settings = settings
}

function updateSettings(patch) {
  const next = Object.assign({}, getSettings(), patch)
  saveSettings(next)
  return next
}

/* ------------------------------------------------------------------ */
/* 账本                                                                */
/* ------------------------------------------------------------------ */

function loadBooks() {
  if (cache.books) return cache.books
  const obj = readItemsFile(paths.books)
  cache.books = obj.items
  cache.versions.books = obj.dataVersion
  return cache.books
}

function saveBooks() {
  const dv = (cache.versions.books || 0) + 1
  try {
    fsu.writeJSONSafe(paths.books, {
      schemaVersion: schema.SCHEMA_VERSION,
      dataVersion: dv,
      updatedAt: Date.now(),
      items: cache.books
    })
  } catch (e) {
    // 与 saveColl 同理：cache.books 就是被调用方改过的那份数组，
    // 写失败时必须丢弃缓存，避免页面读到没落盘的账本列表。
    cache.books = null
    delete cache.versions.books
    throw e
  }
  cache.versions.books = dv

  // 同步 manifest 中的账本目录清单
  if (cache.manifest) {
    cache.manifest.books = cache.books.map(function (b) {
      return {
        bookId: b.id,
        directory: 'data/books/' + b.id,
        status: b.status
      }
    })
    saveManifest()
  }
}

function listBooks(options) {
  const opts = options || {}
  const all = loadBooks()
  const out = []
  for (let i = 0; i < all.length; i++) {
    const b = all[i]
    if (!opts.includeArchived && b.status !== 'active') continue
    out.push(b)
  }
  return out
}

function getBook(bookId) {
  const all = loadBooks()
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === bookId) return all[i]
  }
  return null
}

function getCurrentBookId() {
  if (!cache.manifest) return null
  const id = cache.manifest.currentBookId
  if (!id) return null
  const book = getBook(id)
  if (!book || book.status !== 'active') return null
  return id
}

function setCurrentBook(bookId) {
  ensureManifest()
  if (bookId) {
    const book = getBook(bookId)
    if (!book) throw new Error('账本不存在')
    if (book.status !== 'active') throw new Error('账本已归档，无法设为当前账本')
  }
  cache.manifest.currentBookId = bookId
  saveManifest()
}

function ensureBookDir(bookId) {
  const dir = paths.bookDir(bookId)
  fsu.ensureDir(dir)
  return dir
}

function createBook(data) {
  const now = Date.now()
  const name = (data && data.name ? String(data.name) : '').trim()
  if (!name) throw new Error('请填写账本名称')

  ensureManifest()

  const book = {
    id: uid('book'),
    name: name,
    description: (data && data.description) || '',
    color: (data && data.color) || schema.BOOK_COLORS[0],
    icon: (data && data.icon) || 'book',
    status: 'active',
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settings: Object.assign({}, schema.DEFAULT_BOOK_SETTINGS, (data && data.settings) || {})
  }

  loadBooks().push(book)

  try {
    ensureBookDir(book.id)

    // 初始化集合文件
    const colls = ['employees', 'projects', 'units', 'workTypes', 'records']
    for (let i = 0; i < colls.length; i++) {
      const coll = readColl(book.id, colls[i])
      saveColl(book.id, colls[i], coll)
    }

    initPresets(book.id)
    saveBooks()
  } catch (e) {
    cache.books = loadBooks().filter(function (b) {
      return b.id !== book.id
    })
    throw e
  }

  if (!cache.manifest.currentBookId) {
    setCurrentBook(book.id)
  }
  return book
}

function initPresets(bookId) {
  const now = Date.now()

  const units = readColl(bookId, 'units')
  for (let i = 0; i < schema.PRESET_UNITS.length; i++) {
    const name = schema.PRESET_UNITS[i]
    units.push({
      id: uid('unit'),
      bookId: bookId,
      name: name,
      symbol: name,
      type: 'preset',
      status: 'active',
      sortOrder: i + 1,
      createdAt: now,
      updatedAt: now
    })
  }
  saveColl(bookId, 'units', units)

  const types = readColl(bookId, 'workTypes')
  for (let i = 0; i < schema.PRESET_WORK_TYPES.length; i++) {
    const name = schema.PRESET_WORK_TYPES[i]
    types.push({
      id: uid('type'),
      bookId: bookId,
      name: name,
      type: 'preset',
      status: 'active',
      sortOrder: i + 1,
      createdAt: now,
      updatedAt: now
    })
  }
  saveColl(bookId, 'workTypes', types)
}

function updateBook(bookId, patch) {
  const book = getBook(bookId)
  if (!book) throw new Error('账本不存在')
  const allow = ['name', 'description', 'color', 'icon']
  for (let i = 0; i < allow.length; i++) {
    const k = allow[i]
    if (patch[k] !== undefined) book[k] = patch[k]
  }
  if (patch.name !== undefined) {
    const n = String(patch.name).trim()
    if (!n) throw new Error('请填写账本名称')
    book.name = n
  }
  book.updatedAt = Date.now()
  saveBooks()
  return book
}

function updateBookSettings(bookId, patch) {
  const book = getBook(bookId)
  if (!book) throw new Error('账本不存在')
  book.settings = Object.assign({}, schema.DEFAULT_BOOK_SETTINGS, book.settings || {}, patch)
  book.updatedAt = Date.now()
  saveBooks()
  return book.settings
}

function archiveBook(bookId) {
  const book = getBook(bookId)
  if (!book) throw new Error('账本不存在')
  if (book.status === 'archived') return book

  const actives = listBooks({ includeArchived: false }).filter(function (b) {
    return b.id !== bookId
  })
  if (actives.length === 0) throw new Error('至少需要保留一个可用账本')

  book.status = 'archived'
  book.archivedAt = Date.now()
  book.updatedAt = Date.now()
  saveBooks()

  if (cache.manifest.currentBookId === bookId) {
    setCurrentBook(actives[0].id)
  }
  return book
}

function restoreBook(bookId) {
  const book = getBook(bookId)
  if (!book) throw new Error('账本不存在')
  book.status = 'active'
  book.archivedAt = null
  book.updatedAt = Date.now()
  saveBooks()
  if (!cache.manifest.currentBookId) setCurrentBook(bookId)
  return book
}

function deleteBook(bookId) {
  const book = getBook(bookId)
  if (!book) throw new Error('账本不存在')

  const remain = loadBooks().filter(function (b) {
    return b.id !== bookId && b.status === 'active'
  })

  cache.books = loadBooks().filter(function (b) {
    return b.id !== bookId
  })
  saveBooks()

  // 清理内存缓存
  const keys = Object.keys(cache.colls)
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].indexOf(bookId + '|') === 0) {
      delete cache.colls[keys[i]]
      delete cache.versions['c:' + keys[i]]
    }
  }

  try {
    fsu.removeDir(paths.bookDir(bookId))
  } catch (e) {
    // 目录删除失败不阻断，但数据文件残留不影响使用
  }

  if (cache.manifest.currentBookId === bookId) {
    setCurrentBook(remain.length > 0 ? remain[0].id : null)
  }
  return true
}

/** 清空内存缓存：删除目录后必须调用，否则页面还会读到旧数据 */
function resetCache() {
  cache.manifest = null
  cache.settings = null
  cache.books = null
  cache.colls = {}
  cache.versions = {}
}

/**
 * 清除本应用在本机的全部数据：账本数据、备份、导出、导入报告、临时文件。
 * 调用方必须已完成多重确认；这里刻意不做任何快照——留快照就等于没清干净。
 * 返回被清掉的文件数与字节数，用于给用户一个明确的结果。
 */
function wipeAll(measure) {
  const before = measure ? measure() : null
  fsu.removeDir(paths.ROOT)
  resetCache()
  // 重新建空目录结构，避免下一次写入时到处 mkdir
  ensureStructure()
  return before || { files: 0, size: 0 }
}

/* ------------------------------------------------------------------ */
/* 按账本隔离的集合                                                    */
/* ------------------------------------------------------------------ */

function assertBook(bookId) {
  if (!bookId) throw new Error('当前没有可用账本')
  if (!getBook(bookId)) throw new Error('账本不存在或已被删除')
}

function collKey(bookId, name) {
  return bookId + '|' + name
}

function readColl(bookId, name) {
  assertBook(bookId)
  const fileName = schema.COLLECTION_FILES[name]
  if (!fileName) throw new Error('未知数据类型：' + name)

  const key = collKey(bookId, name)
  if (cache.colls[key]) return cache.colls[key]

  const obj = readItemsFile(paths.bookFile(bookId, fileName))
  cache.colls[key] = obj.items
  cache.versions['c:' + key] = obj.dataVersion
  return obj.items
}

function saveColl(bookId, name, items) {
  assertBook(bookId)
  const fileName = schema.COLLECTION_FILES[name]
  if (!fileName) throw new Error('未知数据类型：' + name)
  if (!Array.isArray(items)) throw new Error('数据类型错误')

  const key = collKey(bookId, name)
  const vk = 'c:' + key
  const dv = (cache.versions[vk] || 0) + 1

  try {
    fsu.writeJSONSafe(paths.bookFile(bookId, fileName), {
      schemaVersion: schema.SCHEMA_VERSION,
      dataVersion: dv,
      updatedAt: Date.now(),
      items: items
    })
  } catch (e) {
    // 写失败时丢弃这份集合的内存缓存。
    // 调用方（repositories）都是先对 readColl 返回的数组 push / 就地改字段，
    // 再交给这里落盘；数组元素与缓存是同一批对象引用，写入失败后内存里已经是「改过」的状态。
    // 不丢弃的话，页面重新读到的就是一份磁盘上并不存在的假数据（本次看起来成功，
    // 下次启动却消失）。丢弃后下次读取会重新从磁盘加载，恢复成真实状态。
    delete cache.colls[key]
    delete cache.versions[vk]
    throw e
  }

  cache.versions[vk] = dv
  cache.colls[key] = items

  // 这里曾经会 book.updatedAt = Date.now()，但 books.json 只在账本元信息变更时才写，
  // 于是「最后修改时间」只在本会话内存里变、重启就回退，反而不一致。
  // 该字段目前没有任何读方（页面、排序、备份都不用它），故不再维护这个假值。
  return true
}

/* ------------------------------------------------------------------ */
/* 统计辅助                                                            */
/* ------------------------------------------------------------------ */

function countAll(bookId) {
  return {
    employees: readColl(bookId, 'employees').length,
    projects: readColl(bookId, 'projects').length,
    units: readColl(bookId, 'units').length,
    workTypes: readColl(bookId, 'workTypes').length,
    records: readColl(bookId, 'records').filter(function (r) {
      return !r.deletedAt
    }).length
  }
}

module.exports = {
  bootstrap,
  ensureStructure,
  ensureManifest,
  getManifest,
  saveManifest,
  getSettings,
  updateSettings,
  saveSettings,
  listBooks,
  getBook,
  getCurrentBookId,
  setCurrentBook,
  createBook,
  updateBook,
  updateBookSettings,
  archiveBook,
  restoreBook,
  deleteBook,
  resetCache,
  wipeAll,
  readColl,
  saveColl,
  ensureBookDir,
  assertBook,
  countAll
}
