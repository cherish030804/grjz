/**
 * 纯 JS 的 DEFLATE 解压（RFC 1951，raw deflate）
 *
 * Excel / WPS / Numbers 保存的 .xlsx 里，XML 部分基本都是 deflate 压缩的，
 * 小程序没有 zlib，这里手写一份解压器，避免引入第三方依赖。
 * 只做解压，不做压缩——导出时使用 ZIP 的 STORE 模式（不压缩），
 * Excel 与 WPS 均能正常打开。
 */

const { toUint8 } = require('./bytes')

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

function buildHuff(lengths, offset, count) {
  const counts = new Uint16Array(16)
  const symbols = new Uint16Array(count)
  for (let i = 0; i < count; i++) {
    const l = lengths[offset + i] || 0
    if (l) counts[l]++
  }
  const offs = new Uint16Array(16)
  let sum = 0
  for (let i = 1; i < 16; i++) {
    offs[i] = sum
    sum += counts[i]
  }
  for (let i = 0; i < count; i++) {
    const l = lengths[offset + i] || 0
    if (l) symbols[offs[l]++] = i
  }
  return { counts: counts, symbols: symbols }
}

let fixedLit = null
let fixedDist = null

function buildFixed() {
  const lit = new Uint8Array(288)
  let i = 0
  for (; i < 144; i++) lit[i] = 8
  for (; i < 256; i++) lit[i] = 9
  for (; i < 280; i++) lit[i] = 7
  for (; i < 288; i++) lit[i] = 8
  fixedLit = buildHuff(lit, 0, 288)
  const dist = new Uint8Array(30)
  for (let j = 0; j < 30; j++) dist[j] = 5
  fixedDist = buildHuff(dist, 0, 30)
}

function inflateRaw(input) {
  const src = toUint8(input)
  if (!fixedLit) buildFixed()

  let pos = 0
  let bitBuf = 0
  let bitCnt = 0

  let out = new Uint8Array(Math.max(1024, src.length * 4))
  let outLen = 0

  function need(n) {
    if (outLen + n <= out.length) return
    let size = out.length * 2
    while (size < outLen + n) size *= 2
    const next = new Uint8Array(size)
    next.set(out.subarray(0, outLen))
    out = next
  }

  function bits(n) {
    while (bitCnt < n) {
      if (pos >= src.length) throw new Error('Excel 文件内容不完整')
      bitBuf |= src[pos++] << bitCnt
      bitCnt += 8
    }
    const v = bitBuf & ((1 << n) - 1)
    bitBuf >>>= n
    bitCnt -= n
    return v
  }

  function decodeSym(huff) {
    let code = 0
    let first = 0
    let index = 0
    for (let len = 1; len <= 15; len++) {
      code |= bits(1)
      const count = huff.counts[len]
      if (code - first < count) return huff.symbols[index + (code - first)]
      index += count
      first = (first + count) << 1
      code <<= 1
    }
    throw new Error('Excel 文件压缩格式无法解析')
  }

  let final = 0
  do {
    final = bits(1)
    const type = bits(2)

    if (type === 0) {
      // 未压缩块
      bitBuf = 0
      bitCnt = 0
      if (pos + 4 > src.length) throw new Error('Excel 文件内容不完整')
      const len = src[pos] | (src[pos + 1] << 8)
      const nlen = src[pos + 2] | (src[pos + 3] << 8)
      pos += 4
      if ((len ^ 0xffff) !== nlen) throw new Error('Excel 文件数据块校验失败')
      if (pos + len > src.length) throw new Error('Excel 文件内容不完整')
      need(len)
      out.set(src.subarray(pos, pos + len), outLen)
      outLen += len
      pos += len
      continue
    }

    let litHuff
    let distHuff

    if (type === 1) {
      litHuff = fixedLit
      distHuff = fixedDist
    } else if (type === 2) {
      const hlit = bits(5) + 257
      const hdist = bits(5) + 1
      const hclen = bits(4) + 4
      const clLens = new Uint8Array(19)
      for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]] = bits(3)
      const clHuff = buildHuff(clLens, 0, 19)

      const total = hlit + hdist
      const lens = new Uint8Array(total)
      let n = 0
      while (n < total) {
        const sym = decodeSym(clHuff)
        if (sym < 16) {
          lens[n++] = sym
        } else if (sym === 16) {
          if (n === 0) throw new Error('Excel 文件压缩表损坏')
          const prev = lens[n - 1]
          let rep = 3 + bits(2)
          while (rep-- > 0 && n < total) lens[n++] = prev
        } else if (sym === 17) {
          let rep = 3 + bits(3)
          while (rep-- > 0 && n < total) lens[n++] = 0
        } else {
          let rep = 11 + bits(7)
          while (rep-- > 0 && n < total) lens[n++] = 0
        }
      }
      litHuff = buildHuff(lens, 0, hlit)
      distHuff = buildHuff(lens, hlit, hdist)
    } else {
      throw new Error('Excel 文件压缩格式无法解析')
    }

    for (;;) {
      const sym = decodeSym(litHuff)
      if (sym === 256) break
      if (sym < 256) {
        need(1)
        out[outLen++] = sym
        continue
      }
      const li = sym - 257
      if (li >= 29) throw new Error('Excel 文件压缩数据异常')
      const length = LEN_BASE[li] + (LEN_EXTRA[li] ? bits(LEN_EXTRA[li]) : 0)
      const dsym = decodeSym(distHuff)
      if (dsym >= 30) throw new Error('Excel 文件压缩数据异常')
      const dist = DIST_BASE[dsym] + (DIST_EXTRA[dsym] ? bits(DIST_EXTRA[dsym]) : 0)
      if (dist > outLen) throw new Error('Excel 文件压缩数据异常')
      need(length)
      let from = outLen - dist
      for (let i = 0; i < length; i++) out[outLen++] = out[from++]
    }
  } while (!final)

  return out.subarray(0, outLen)
}

module.exports = { inflateRaw }
