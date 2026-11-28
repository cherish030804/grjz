/**
 * 存储适配层
 *
 * 真机与微信开发者工具提供完整的文件系统 API（wx.getFileSystemManager）。
 * 但部分 Web 预览容器只实现了 wx 的部分能力，没有 getFileSystemManager，
 * 直接调用会导致小程序一启动就报错退出（reLaunch:fail）。
 *
 * 这里做一次能力探测，提供两套同步接口完全一致的后端：
 *   - file   ：真实文件系统（正式运行环境，数据落在 USER_DATA_PATH）
 *   - storage：用 wx.setStorageSync 模拟的虚拟文件系统（预览容器降级）
 *   - memory ：连 Storage 都没有时退化为内存，仅保证界面可用，刷新后清空
 *
 * 上层 storage/db.js 与 fsutil.js 不感知差异。
 */

const { toUint8, utf8Encode, toBase64, fromBase64 } = require('../utils/bytes')

const PREFIX = 'wl::'
const INDEX_KEY = 'wl::__index__'
/** Storage 后端里二进制文件以该前缀 + Base64 存放 */
const B64_MARK = '\u0000b64:'

/* ------------------------------------------------------------------ */
/* 能力探测                                                            */
/* ------------------------------------------------------------------ */

const hasWx = typeof wx !== 'undefined'

function probeRealFS() {
  if (!hasWx) return null
  if (typeof wx.getFileSystemManager !== 'function') return null
  if (!wx.env || !wx.env.USER_DATA_PATH) return null
  let m = null
  try {
    m = wx.getFileSystemManager()
  } catch (e) {
    return null
  }
  if (!m) return null
  // 关键同步方法缺失时视为未实现，避免运行中途才崩
  const need = ['readFileSync', 'writeFileSync', 'accessSync', 'mkdirSync', 'readdirSync', 'statSync']
  for (let i = 0; i < need.length; i++) {
    if (typeof m[need[i]] !== 'function') return null
  }
  return m
}

const realFS = probeRealFS()

/* ------------------------------------------------------------------ */
/* 底层 Storage 读写（缺失时退化为内存）                                */
/* ------------------------------------------------------------------ */

const memStore = Object.create(null)

function storageGet(key) {
  if (hasWx && typeof wx.getStorageSync === 'function') {
    try {
      return wx.getStorageSync(key)
    } catch (e) {
      // 读失败时退回内存
    }
  }
  return key in memStore ? memStore[key] : ''
}

function storageSet(key, value) {
  if (hasWx && typeof wx.setStorageSync === 'function') {
    wx.setStorageSync(key, value)
    return
  }
  memStore[key] = value
}

/* ------------------------------------------------------------------ */
/* 后端一：真实文件系统                                                */
/* ------------------------------------------------------------------ */

const fileBackend = {
  mode: 'file',

  exists(p) {
    try {
      realFS.accessSync(p)
      return true
    } catch (e) {
      return false
    }
  },

  mkdir(p) {
    try {
      realFS.accessSync(p)
      return true
    } catch (e) {
      // 继续创建
    }
    try {
      realFS.mkdirSync(p, true)
    } catch (err) {
      if (!this.exists(p)) throw new Error('无法创建目录：' + p)
    }
    return true
  },

  read(p) {
    return realFS.readFileSync(p, 'utf8')
  },

  write(p, text) {
    realFS.writeFileSync(p, text, 'utf8')
  },

  readBinary(p) {
    return toUint8(realFS.readFileSync(p))
  },

  writeBinary(p, data) {
    const u8 = toUint8(data)
    const ab = new ArrayBuffer(u8.length)
    new Uint8Array(ab).set(u8)
    realFS.writeFileSync(p, ab)
  },

  unlink(p) {
    try {
      realFS.unlinkSync(p)
    } catch (e) {
      // 忽略删除失败
    }
  },

  rename(src, dest) {
    try {
      realFS.renameSync(src, dest)
      return true
    } catch (e) {
      return false
    }
  },

  copy(src, dest) {
    realFS.copyFileSync(src, dest)
  },

  removeDir(p) {
    try {
      realFS.rmdirSync(p, true)
    } catch (e) {
      throw new Error('目录删除失败：' + p)
    }
  },

  listDir(p) {
    try {
      return realFS.readdirSync(p) || []
    } catch (e) {
      return []
    }
  },

  stat(p) {
    const st = realFS.statSync(p)
    return {
      size: st.size || 0,
      isDir: !!(st.isDirectory && st.isDirectory())
    }
  }
}

/* ------------------------------------------------------------------ */
/* 后端二：Storage 虚拟文件系统                                        */
/* ------------------------------------------------------------------ */

const vindex = { files: [], dirs: [] }
let indexLoaded = false

function loadIndex() {
  if (indexLoaded) return vindex
  indexLoaded = true
  let obj = null
  try {
    obj = storageGet(INDEX_KEY)
  } catch (e) {
    obj = null
  }
  if (obj && typeof obj === 'object' && Array.isArray(obj.files)) {
    vindex.files = obj.files.slice()
    vindex.dirs = Array.isArray(obj.dirs) ? obj.dirs.slice() : []
  }
  return vindex
}

function flushIndex() {
  try {
    storageSet(INDEX_KEY, { files: vindex.files.slice(), dirs: vindex.dirs.slice() })
  } catch (e) {
    throw new Error('本地存储空间不足，无法保存数据索引')
  }
}

/** 近似 UTF-8 字节数，仅用于容量展示 */
function byteLength(text) {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4
      i++
    } else n += 3
  }
  return n
}

function isUnder(file, dir) {
  return file.indexOf(dir + '/') === 0
}

/** 二进制内容在 Storage 里以 Base64 + 标记存放，长度按原始字节估算 */
function rawSize(v) {
  if (typeof v !== 'string') return 0
  if (v.indexOf(B64_MARK) === 0) return Math.floor((v.length - B64_MARK.length) * 3 / 4)
  return byteLength(v)
}

/** 写入并维护索引（文本、二进制共用） */
function storePut(p, value) {
  const idx = loadIndex()
  const isNew = idx.files.indexOf(p) < 0
  if (isNew) {
    idx.files.push(p)
    try {
      flushIndex()
    } catch (e) {
      idx.files.pop()
      throw e
    }
  }
  try {
    storageSet(PREFIX + p, value)
  } catch (e) {
    if (isNew) {
      idx.files.pop()
      try {
        flushIndex()
      } catch (e2) {
        // 索引回滚失败时忽略，文件内容本身未写入
      }
    }
    throw new Error('本地存储空间不足，数据未保存')
  }
}

const storageBackend = {
  mode: 'storage',

  exists(p) {
    const idx = loadIndex()
    if (idx.files.indexOf(p) >= 0) return true
    if (idx.dirs.indexOf(p) >= 0) return true
    const pre = p + '/'
    for (let i = 0; i < idx.files.length; i++) {
      if (idx.files[i].indexOf(pre) === 0) return true
    }
    return false
  },

  mkdir(p) {
    const idx = loadIndex()
    if (!p) return true
    if (idx.dirs.indexOf(p) < 0) {
      idx.dirs.push(p)
      flushIndex()
    }
    return true
  },

  read(p) {
    let v
    try {
      v = storageGet(PREFIX + p)
    } catch (e) {
      throw new Error('数据读取失败：' + p)
    }
    if (typeof v !== 'string' || v === '') throw new Error('数据文件不存在：' + p)
    if (v.indexOf(B64_MARK) === 0) {
      return fromBase64(v.slice(B64_MARK.length))
    }
    return v
  },

  write(p, text) {
    storePut(p, text)
  },

  readBinary(p) {
    const v = this.read(p)
    return typeof v === 'string' ? utf8Encode(v) : v
  },

  writeBinary(p, data) {
    storePut(p, B64_MARK + toBase64(data))
  },

  unlink(p) {
    const idx = loadIndex()
    const i = idx.files.indexOf(p)
    if (i >= 0) {
      idx.files.splice(i, 1)
      try {
        flushIndex()
      } catch (e) {
        // 忽略
      }
    }
    try {
      storageSet(PREFIX + p, '')
      if (hasWx && typeof wx.removeStorageSync === 'function') wx.removeStorageSync(PREFIX + p)
    } catch (e) {
      // 忽略
    }
  },

  rename(src, dest) {
    if (!this.exists(src)) return false
    let v
    try {
      v = storageGet(PREFIX + src)
    } catch (e) {
      return false
    }
    if (typeof v !== 'string') return false
    storePut(dest, v)
    this.unlink(src)
    return true
  },

  copy(src, dest) {
    let v
    try {
      v = storageGet(PREFIX + src)
    } catch (e) {
      v = ''
    }
    if (typeof v !== 'string' || v === '') throw new Error('数据文件不存在：' + src)
    storePut(dest, v)
  },

  removeDir(p) {
    const idx = loadIndex()
    const keep = []
    for (let i = 0; i < idx.files.length; i++) {
      const f = idx.files[i]
      if (isUnder(f, p)) {
        try {
          if (hasWx && typeof wx.removeStorageSync === 'function') wx.removeStorageSync(PREFIX + f)
        } catch (e) {
          // 忽略
        }
      } else {
        keep.push(f)
      }
    }
    idx.files = keep
    idx.dirs = idx.dirs.filter(function (d) {
      return d !== p && !isUnder(d, p)
    })
    flushIndex()
  },

  listDir(p) {
    const idx = loadIndex()
    const pre = p + '/'
    const names = []
    function pick(path) {
      if (path.indexOf(pre) !== 0) return
      const seg = path.slice(pre.length).split('/')[0]
      if (seg && names.indexOf(seg) < 0) names.push(seg)
    }
    for (let i = 0; i < idx.files.length; i++) pick(idx.files[i])
    for (let i = 0; i < idx.dirs.length; i++) pick(idx.dirs[i])
    return names
  },

  stat(p) {
    const idx = loadIndex()
    if (idx.files.indexOf(p) >= 0) {
      let v = ''
      try {
        v = storageGet(PREFIX + p)
      } catch (e) {
        v = ''
      }
      return { size: rawSize(v), isDir: false }
    }
    if (idx.dirs.indexOf(p) >= 0) return { size: 0, isDir: true }
    throw new Error('文件不存在：' + p)
  }
}

const backend = realFS ? fileBackend : storageBackend

module.exports = {
  mode: backend.mode,
  /** 是否为真实文件系统：文件导出、文件选择等能力依赖它 */
  isRealFS: !!realFS,
  exists: function (p) {
    return backend.exists(p)
  },
  mkdir: function (p) {
    return backend.mkdir(p)
  },
  read: function (p) {
    return backend.read(p)
  },
  readBinary: function (p) {
    return backend.readBinary(p)
  },
  write: function (p, text) {
    return backend.write(p, text)
  },
  writeBinary: function (p, data) {
    return backend.writeBinary(p, data)
  },
  unlink: function (p) {
    return backend.unlink(p)
  },
  rename: function (src, dest) {
    return backend.rename(src, dest)
  },
  copy: function (src, dest) {
    return backend.copy(src, dest)
  },
  removeDir: function (p) {
    return backend.removeDir(p)
  },
  listDir: function (p) {
    return backend.listDir(p)
  },
  stat: function (p) {
    return backend.stat(p)
  },
  byteLength: byteLength
}
