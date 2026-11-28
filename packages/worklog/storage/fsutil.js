/**
 * 本地存储封装
 * 所有写入都走「写临时文件 -> 校验 -> 备份旧文件 -> 替换 -> 再次校验」流程。
 * 不假设平台一定支持原子重命名，重命名失败时退化为直接写入并校验。
 *
 * 底层读写统一交给 storage/fsAdapter.js：
 * 真机走文件系统，缺少文件系统能力的预览容器自动退化为 Storage 虚拟文件。
 */

const adapter = require('./fsAdapter')

function parentDir(p) {
  const i = p.lastIndexOf('/')
  return i > 0 ? p.slice(0, i) : p
}

function exists(p) {
  return adapter.exists(p)
}

function ensureDir(p) {
  if (!p) return
  adapter.mkdir(p)
}

function readText(p) {
  return adapter.read(p)
}

function writeText(p, text) {
  ensureDir(parentDir(p))
  adapter.write(p, text)
}

/** 读取二进制文件（ArrayBuffer / Uint8Array 统一为 Uint8Array） */
function readBinary(p) {
  return adapter.readBinary(p)
}

/** 写入二进制文件（如 .xlsx），返回字节数 */
function writeBinary(p, data) {
  ensureDir(parentDir(p))
  adapter.writeBinary(p, data)
  return fileSize(p)
}

function readJSONOr(p, fallback) {
  if (!exists(p)) return fallback
  let text
  try {
    text = readText(p)
  } catch (e) {
    return fallback
  }
  if (!text || !text.trim()) return fallback
  try {
    return JSON.parse(text)
  } catch (e) {
    return fallback
  }
}

/** 读取 JSON，损坏时抛出明确错误（用于核心数据文件，避免静默丢数据） */
function readJSONStrict(p) {
  if (!exists(p)) return null
  const text = readText(p)
  if (!text || !text.trim()) throw new Error('文件内容为空：' + p)
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new Error('数据文件解析失败，已停止写入以保护原始数据')
  }
}

function unlink(p) {
  if (!exists(p)) return
  adapter.unlink(p)
}

/**
 * 安全写入 JSON
 * 大文件（>= 512KB）跳过 .bak 复制，避免每次写入产生数倍 IO；
 * 临时文件与目标文件仍会逐一校验，保证不会写入半截内容。
 */
const BAK_SIZE_LIMIT = 512 * 1024

function writeJSONSafe(p, obj) {
  const text = JSON.stringify(obj)
  if (typeof text !== 'string') throw new Error('数据序列化失败')

  ensureDir(parentDir(p))

  const tmp = p + '.tmp'
  writeText(tmp, text)

  const check = readText(tmp)
  if (check !== text) {
    unlink(tmp)
    throw new Error('临时文件写入校验失败')
  }

  if (exists(p)) {
    const size = fileSize(p)
    if (size < BAK_SIZE_LIMIT) {
      try {
        adapter.copy(p, p + '.bak')
      } catch (e) {
        // 备份失败不阻断主流程
      }
    }
  }

  let replaced = false
  try {
    replaced = adapter.rename(tmp, p)
  } catch (e) {
    replaced = false
  }

  if (!replaced) {
    try {
      writeText(p, text)
    } catch (err) {
      throw new Error('数据写入失败，请检查可用存储空间')
    }
    unlink(tmp)
  }

  const finalText = readText(p)
  if (finalText !== text) {
    throw new Error('数据写入后校验失败')
  }
  return true
}

function copy(src, dest) {
  ensureDir(parentDir(dest))
  adapter.copy(src, dest)
}

function removeDir(p) {
  if (!exists(p)) return
  adapter.removeDir(p)
}

function listDir(p) {
  if (!exists(p)) return []
  return adapter.listDir(p)
}

function listFilesWithStat(p) {
  const names = listDir(p)
  const out = []
  for (let i = 0; i < names.length; i++) {
    const full = p + '/' + names[i]
    let size = 0
    let isFile = true
    try {
      const st = adapter.stat(full)
      size = st.size || 0
      isFile = !st.isDir
    } catch (e) {
      isFile = false
    }
    out.push({ name: names[i], path: full, size: size, isFile: isFile })
  }
  return out
}

function fileSize(p) {
  try {
    return adapter.stat(p).size || 0
  } catch (e) {
    return 0
  }
}

function sizeText(bytes) {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(2) + ' MB'
}

module.exports = {
  exists,
  ensureDir,
  parentDir,
  readText,
  writeText,
  readBinary,
  writeBinary,
  readJSONOr,
  readJSONStrict,
  writeJSONSafe,
  unlink,
  copy,
  removeDir,
  listDir,
  listFilesWithStat,
  fileSize,
  sizeText,
  /** 是否为真实文件系统（导出、文件选择等能力依赖它） */
  isRealFS: function () {
    return adapter.isRealFS
  }
}
