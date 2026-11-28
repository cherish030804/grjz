/**
 * 字节工具：Uint8Array 与字符串/Base64 互转、CRC32、拼接
 *
 * 小程序 JSCore 不保证提供 TextEncoder / TextDecoder / atob，
 * 这里全部手写，保证在开发者工具、真机和预览容器里行为一致。
 */

function isBytes(v) {
  if (typeof Uint8Array === 'undefined') return false
  return v instanceof Uint8Array
}

/** 任意二进制表现（ArrayBuffer / Uint8Array / Buffer）统一成 Uint8Array */
function toUint8(data) {
  if (!data) return new Uint8Array(0)
  if (isBytes(data)) return data
  if (typeof data === 'string') return utf8Encode(data)
  if (typeof ArrayBuffer !== 'undefined') {
    if (data instanceof ArrayBuffer) return new Uint8Array(data)
    if (data.buffer instanceof ArrayBuffer) {
      return new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength)
    }
  }
  throw new Error('无法识别的二进制数据')
}

/* ------------------------------------------------------------------ */
/* UTF-8                                                               */
/* ------------------------------------------------------------------ */

function utf8Encode(str) {
  const s = String(str)
  const out = []
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i)
    if (c < 0x80) {
      out.push(c)
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f))
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) {
        const cp = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00)
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        )
        i++
      } else {
        out.push(0xef, 0xbf, 0xbd)
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      out.push(0xef, 0xbf, 0xbd)
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
    }
  }
  return new Uint8Array(out)
}

function utf8Decode(bytes) {
  const b = toUint8(bytes)
  let out = ''
  let i = 0
  while (i < b.length) {
    const c = b[i++]
    if (c < 0x80) {
      out += String.fromCharCode(c)
    } else if (c < 0xe0) {
      const c2 = b[i++] & 0x3f
      out += String.fromCharCode(((c & 0x1f) << 6) | c2)
    } else if (c < 0xf0) {
      const c2 = b[i++] & 0x3f
      const c3 = b[i++] & 0x3f
      out += String.fromCharCode(((c & 0x0f) << 12) | (c2 << 6) | c3)
    } else {
      const c2 = b[i++] & 0x3f
      const c3 = b[i++] & 0x3f
      const c4 = b[i++] & 0x3f
      let cp = ((c & 0x07) << 18) | (c2 << 12) | (c3 << 6) | c4
      cp -= 0x10000
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Base64（Storage 虚拟文件系统存二进制时使用）                        */
/* ------------------------------------------------------------------ */

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_LOOKUP = (function () {
  const map = {}
  for (let i = 0; i < B64_CHARS.length; i++) map[B64_CHARS.charAt(i)] = i
  return map
})()

function toBase64(data) {
  const b = toUint8(data)
  let out = ''
  let i = 0
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2]
    out += B64_CHARS.charAt((n >> 18) & 63) + B64_CHARS.charAt((n >> 12) & 63) +
      B64_CHARS.charAt((n >> 6) & 63) + B64_CHARS.charAt(n & 63)
  }
  const rest = b.length - i
  if (rest === 1) {
    const n = b[i] << 16
    out += B64_CHARS.charAt((n >> 18) & 63) + B64_CHARS.charAt((n >> 12) & 63) + '=='
  } else if (rest === 2) {
    const n = (b[i] << 16) | (b[i + 1] << 8)
    out += B64_CHARS.charAt((n >> 18) & 63) + B64_CHARS.charAt((n >> 12) & 63) +
      B64_CHARS.charAt((n >> 6) & 63) + '='
  }
  return out
}

function fromBase64(str) {
  const s = String(str || '').replace(/[^A-Za-z0-9+/=]/g, '')
  const out = []
  for (let i = 0; i < s.length; i += 4) {
    const a = B64_LOOKUP[s.charAt(i)]
    const b = B64_LOOKUP[s.charAt(i + 1)]
    const c = s.charAt(i + 2) === '=' ? -1 : B64_LOOKUP[s.charAt(i + 2)]
    const d = s.charAt(i + 3) === '=' ? -1 : B64_LOOKUP[s.charAt(i + 3)]
    if (a === undefined || b === undefined) break
    out.push(((a << 2) | (b >> 4)) & 0xff)
    if (c >= 0) out.push(((b << 4) | (c >> 2)) & 0xff)
    if (c >= 0 && d >= 0) out.push(((c << 6) | d) & 0xff)
  }
  return new Uint8Array(out)
}

/* ------------------------------------------------------------------ */
/* CRC32                                                               */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (function () {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data) {
  const b = toUint8(data)
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) {
    c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

/* ------------------------------------------------------------------ */
/* 拼接                                                                */
/* ------------------------------------------------------------------ */

function concat(list) {
  let total = 0
  for (let i = 0; i < list.length; i++) total += toUint8(list[i]).length
  const out = new Uint8Array(total)
  let off = 0
  for (let i = 0; i < list.length; i++) {
    const part = toUint8(list[i])
    out.set(part, off)
    off += part.length
  }
  return out
}

module.exports = {
  toUint8,
  utf8Encode,
  utf8Decode,
  toBase64,
  fromBase64,
  crc32,
  concat
}
