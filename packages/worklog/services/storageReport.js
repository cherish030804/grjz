/**
 * 本地存储占用报表
 *
 * 目标是把「数据存在哪、各占多大」一次讲清楚：
 *   - 存放位置：本机小程序沙箱下的 worklog 目录（真机为 wx.env.USER_DATA_PATH/worklog）；
 *   - 分类占用：账本数据 / 备份 / 导出 / 导入报告 / 临时文件；
 *   - 合计与占比：用来判断该先清哪一类。
 *
 * 只读不写：report() / totals() 只统计，不删除任何文件；
 * 清理动作由调用方确认后走 purge(key)，逐文件 unlink，不递归删目录。
 */

const paths = require('../storage/paths')
const fsu = require('../storage/fsutil')
const db = require('../storage/db')
const LOG = require('../../../utils/op-log')

const GROUPS = [
  { key: 'data', label: '账本数据', desc: '账本、员工、项目、单位、标签与工作记录' },
  { key: 'backups', label: '备份文件', desc: '手动备份与危险操作前的自动快照' },
  { key: 'exports', label: '导出文件', desc: '导出的 Excel / CSV 文件' },
  { key: 'imports', label: '导入报告', desc: 'Excel 导入的核对结果' },
  { key: 'temp', label: '临时文件', desc: '写入过程中的中转文件，可安全清理' }
]

function dirOf(key) {
  if (key === 'data') return paths.dataDir
  if (key === 'backups') return paths.backupsDir
  if (key === 'exports') return paths.exportsDir
  if (key === 'imports') return paths.importsDir
  return paths.tempDir
}

/** 递归统计目录下的文件数与字节数；目录不存在时返回 0 */
function walk(dir) {
  let files = 0
  let size = 0
  let list = []
  try {
    list = fsu.listFilesWithStat(dir)
  } catch (e) {
    return { files: 0, size: 0 }
  }
  for (let i = 0; i < list.length; i++) {
    const f = list[i]
    if (f.isFile) {
      files++
      size += f.size || 0
    } else {
      const sub = walk(f.path)
      files += sub.files
      size += sub.size
    }
  }
  return { files: files, size: size }
}

/** 根目录下的散文件（manifest.json 等），归到账本数据里 */
function rootFiles() {
  let files = 0
  let size = 0
  try {
    const list = fsu.listFilesWithStat(paths.ROOT)
    for (let i = 0; i < list.length; i++) {
      if (list[i].isFile) {
        files++
        size += list[i].size || 0
      }
    }
  } catch (e) {}
  return { files: files, size: size }
}

function shareOf(part, total) {
  if (!total || total <= 0) return 0
  return Math.round((part / total) * 100)
}

/** 把绝对路径收成「…/worklog/data」这种能看懂的样子 */
function shortPath(full) {
  const root = paths.ROOT
  if (full === root) return root
  if (full.indexOf(root + '/') === 0) return root + full.slice(root.length)
  return full
}

function report() {
  const root = rootFiles()
  const rows = []
  let totalSize = 0
  let totalFiles = 0

  for (let i = 0; i < GROUPS.length; i++) {
    const g = GROUPS[i]
    const dir = dirOf(g.key)
    const stat = walk(dir)
    // manifest.json 这类根目录文件算在「账本数据」里，避免总数对不上
    const extra = g.key === 'data' ? root : { files: 0, size: 0 }
    const files = stat.files + extra.files
    const size = stat.size + extra.size
    totalSize += size
    totalFiles += files
    rows.push({
      key: g.key,
      label: g.label,
      desc: g.desc,
      path: dir,
      pathText: shortPath(dir),
      files: files,
      size: size,
      sizeText: fsu.sizeText(size)
    })
  }

  for (let i = 0; i < rows.length; i++) {
    rows[i].share = shareOf(rows[i].size, totalSize)
    rows[i].shareText = rows[i].share + '%'
  }

  let bookCount = 0
  let recordCount = 0
  try {
    bookCount = db.listBooks({ includeArchived: true }).length
    const bookId = db.getCurrentBookId()
    if (bookId) recordCount = db.countAll(bookId).records
  } catch (e) {}

  return {
    rootPath: paths.ROOT,
    groups: rows,
    totalSize: totalSize,
    totalText: fsu.sizeText(totalSize),
    totalFiles: totalFiles,
    bookCount: bookCount,
    recordCount: recordCount,
    isRealFS: fsu.isRealFS()
  }
}

/** 给「清除所有数据」用：只要合计 */
function totals() {
  const r = report()
  return { files: r.totalFiles, size: r.totalSize, sizeText: r.totalText }
}

/** 操作日志存在 wx Storage 里，不是文件；单独一行，才能就地清空 */
function logStat() {
  let size = 0
  try {
    if (typeof wx !== 'undefined' && wx && typeof wx.getStorageSync === 'function') {
      const raw = wx.getStorageSync(LOG.KEY_WORKLOG)
      const text = typeof raw === 'string' ? raw : JSON.stringify(raw || '')
      size = text ? text.length : 0
    }
  } catch (e) {}
  let count = 0
  try {
    count = LOG.count(LOG.KEY_WORKLOG)
  } catch (e) {}
  return { count: count, size: size }
}

/**
 * 占用面板专用：在 report() 的 5 类目录之外补一行「操作日志」，
 * 并给每行标出能不能删（账本数据不能，其余按文件数判断）。
 * report() 本身保持不变，清除数据那套 totals 口径不受影响。
 */
function reportWithLog() {
  const base = report()
  const log = logStat()
  const groups = base.groups.slice()
  groups.splice(1, 0, {
    key: 'log',
    label: '操作日志',
    desc: '最近 ' + LOG.RETAIN_DAYS + ' 天的操作记录，超期自动清除',
    path: '',
    pathText: 'wx Storage · ' + LOG.KEY_WORKLOG,
    files: log.count,
    filesText: log.count + ' 条',
    size: log.size,
    sizeText: fsu.sizeText(log.size),
    deletable: log.count > 0,
    delText: '清空日志'
  })

  const total = base.totalSize + log.size
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]
    if (g.key === 'data') {
      g.deletable = false
      if (!g.filesText) g.filesText = '本机存储'
    } else {
      g.deletable = g.files > 0
      if (!g.filesText) g.filesText = g.files + ' 个'
      if (!g.delText) g.delText = '全部删除'
    }
    g.share = shareOf(g.size, total)
    g.shareText = g.share + '%'
  }

  return Object.assign({}, base, {
    groups: groups,
    totalSize: total,
    totalText: fsu.sizeText(total)
  })
}

/**
 * 删掉某一类目录下的所有文件（不递归删目录、不碰 data）。
 * 只删 isFile 的条目，子目录与目录本身都保留，下一次写入不用重新 mkdir。
 */
function purge(key) {
  const empty = { ok: false, removed: 0, failed: 0, size: 0, sizeText: fsu.sizeText(0) }
  if (!key || key === 'data') return Object.assign({}, empty, { error: 'PROTECTED' })

  let files = []
  try {
    files = fsu.listFilesWithStat(dirOf(key)).filter(function (f) { return f.isFile })
  } catch (e) {
    return Object.assign({}, empty, { error: 'READ_FAILED' })
  }

  let removed = 0
  let failed = 0
  let size = 0
  for (let i = 0; i < files.length; i++) {
    try {
      fsu.unlink(files[i].path)
      removed++
      size += files[i].size || 0
    } catch (e) {
      failed++
    }
  }
  return {
    ok: failed === 0,
    removed: removed,
    failed: failed,
    size: size,
    sizeText: fsu.sizeText(size)
  }
}

module.exports = { GROUPS, report, reportWithLog, logStat, purge, totals, walk }
