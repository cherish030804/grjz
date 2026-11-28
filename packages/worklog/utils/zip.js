/**
 * 极简 ZIP 读写（.xlsx 的容器格式）
 *
 * 写入：只用 STORE（不压缩），Excel / WPS / Numbers / 在线表格都能正常打开。
 * 读取：支持 STORE 与 DEFLATE（Excel 保存的文件基本都是 DEFLATE）。
 */

const { toUint8, utf8Encode, utf8Decode, crc32 } = require('./bytes')
const { inflateRaw } = require('./inflate')

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50

// 固定 DOS 时间戳：2024-01-01 00:00，避免每次导出文件字节不同
const DOS_TIME = 0
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1

/* ------------------------------------------------------------------ */
/* 写入                                                                */
/* ------------------------------------------------------------------ */

function Writer(size) {
  this.u8 = new Uint8Array(size || 4096)
  this.len = 0
}

Writer.prototype.ensure = function (n) {
  if (this.len + n <= this.u8.length) return
  let size = this.u8.length * 2
  while (size < this.len + n) size *= 2
  const next = new Uint8Array(size)
  next.set(this.u8.subarray(0, this.len))
  this.u8 = next
}

Writer.prototype.byte = function (v) {
  this.ensure(1)
  this.u8[this.len++] = v & 0xff
}

Writer.prototype.u16 = function (v) {
  this.ensure(2)
  this.u8[this.len++] = v & 0xff
  this.u8[this.len++] = (v >>> 8) & 0xff
}

Writer.prototype.u32 = function (v) {
  this.ensure(4)
  this.u8[this.len++] = v & 0xff
  this.u8[this.len++] = (v >>> 8) & 0xff
  this.u8[this.len++] = (v >>> 16) & 0xff
  this.u8[this.len++] = (v >>> 24) & 0xff
}

Writer.prototype.bytes = function (b) {
  const arr = toUint8(b)
  this.ensure(arr.length)
  this.u8.set(arr, this.len)
  this.len += arr.length
}

Writer.prototype.result = function () {
  return this.u8.subarray(0, this.len)
}

/**
 * @param {Array<{name: string, data: string|Uint8Array}>} entries
 * @returns {Uint8Array}
 */
function zip(entries) {
  const list = []
  for (let i = 0; i < entries.length; i++) {
    const name = utf8Encode(entries[i].name)
    const data = toUint8(entries[i].data)
    list.push({
      name: name,
      data: data,
      crc: crc32(data),
      size: data.length
    })
  }

  const w = new Writer(8192)
  const offsets = []

  for (let i = 0; i < list.length; i++) {
    const e = list[i]
    offsets.push(w.len)
    w.u32(SIG_LOCAL)
    w.u16(20)
    w.u16(0)
    w.u16(0) // STORE
    w.u16(DOS_TIME)
    w.u16(DOS_DATE)
    w.u32(e.crc)
    w.u32(e.size)
    w.u32(e.size)
    w.u16(e.name.length)
    w.u16(0)
    w.bytes(e.name)
    w.bytes(e.data)
  }

  const cdStart = w.len
  for (let i = 0; i < list.length; i++) {
    const e = list[i]
    w.u32(SIG_CENTRAL)
    w.u16(20)
    w.u16(20)
    w.u16(0)
    w.u16(0)
    w.u16(DOS_TIME)
    w.u16(DOS_DATE)
    w.u32(e.crc)
    w.u32(e.size)
    w.u32(e.size)
    w.u16(e.name.length)
    w.u16(0)
    w.u16(0)
    w.u16(0)
    w.u16(0)
    w.u32(0)
    w.u32(offsets[i])
    w.bytes(e.name)
  }
  const cdSize = w.len - cdStart

  w.u32(SIG_EOCD)
  w.u16(0)
  w.u16(0)
  w.u16(list.length)
  w.u16(list.length)
  w.u32(cdSize)
  w.u32(cdStart)
  w.u16(0)

  return w.result()
}

/* ------------------------------------------------------------------ */
/* 读取                                                                */
/* ------------------------------------------------------------------ */

function findEOCD(u8) {
  const min = Math.max(0, u8.length - 65557 - 22)
  for (let i = u8.length - 22; i >= min; i--) {
    if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
      return i
    }
  }
  return -1
}

/**
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {{ names: string[], has: function, text: function, bytes: function }}
 */
function unzip(input) {
  const u8 = toUint8(input)
  if (u8.length < 22) throw new Error('这不是有效的 .xlsx 文件（内容为空或已损坏）')

  const eocd = findEOCD(u8)
  if (eocd < 0) {
    throw new Error('这不是有效的 .xlsx 文件')
  }

  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const count = dv.getUint16(eocd + 10, true)
  const cdOffset = dv.getUint32(eocd + 16, true)
  if (cdOffset === 0 || cdOffset >= u8.length) {
    throw new Error('这不是有效的 .xlsx 文件')
  }

  const files = {}
  const names = []
  let p = cdOffset

  for (let i = 0; i < count; i++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== SIG_CENTRAL) break
    const method = dv.getUint16(p + 10, true)
    const compSize = dv.getUint32(p + 20, true)
    const nameLen = dv.getUint16(p + 28, true)
    const extraLen = dv.getUint16(p + 30, true)
    const commentLen = dv.getUint16(p + 32, true)
    const localOffset = dv.getUint32(p + 42, true)
    const name = utf8Decode(u8.subarray(p + 46, p + 46 + nameLen))

    const lhNameLen = dv.getUint16(localOffset + 26, true)
    const lhExtraLen = dv.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen
    let data = u8.subarray(dataStart, dataStart + compSize)

    if (method === 8) {
      data = inflateRaw(data)
    } else if (method !== 0) {
      throw new Error('Excel 文件使用了不支持的压缩方式')
    }

    files[name] = data
    names.push(name)
    p += 46 + nameLen + extraLen + commentLen
  }

  return {
    names: names,
    has: function (n) {
      return Object.prototype.hasOwnProperty.call(files, n)
    },
    bytes: function (n) {
      return files[n] || null
    },
    text: function (n) {
      const b = files[n]
      return b ? utf8Decode(b) : ''
    }
  }
}

module.exports = { zip, unzip }
