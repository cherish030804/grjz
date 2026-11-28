/**
 * 数据路径定义
 * 真机使用 wx.env.USER_DATA_PATH；缺少该能力的预览容器使用固定的逻辑根路径，
 * 数据实际由 storage/fsAdapter 的 Storage 后端承载，路径仅作为键前缀。
 */

const env = (typeof wx !== 'undefined' && wx.env) ? wx.env : null
const BASE = (env && env.USER_DATA_PATH) ? env.USER_DATA_PATH : '/worklog-root'
const ROOT = BASE + '/worklog'

function join() {
  const parts = []
  for (let i = 0; i < arguments.length; i++) parts.push(arguments[i])
  return parts.join('/')
}

const paths = {
  ROOT: ROOT,
  manifest: join(ROOT, 'manifest.json'),
  dataDir: join(ROOT, 'data'),
  settings: join(ROOT, 'data', 'settings.json'),
  books: join(ROOT, 'data', 'books.json'),
  booksDir: join(ROOT, 'data', 'books'),
  backupsDir: join(ROOT, 'backups'),
  importsDir: join(ROOT, 'imports'),
  exportsDir: join(ROOT, 'exports'),
  tempDir: join(ROOT, 'temp'),

  bookDir(bookId) {
    return join(ROOT, 'data', 'books', bookId)
  },

  bookFile(bookId, fileName) {
    return join(ROOT, 'data', 'books', bookId, fileName + '.json')
  },

  backupFile(name) {
    return join(ROOT, 'backups', name)
  },

  exportFile(name) {
    return join(ROOT, 'exports', name)
  }
}

module.exports = paths
