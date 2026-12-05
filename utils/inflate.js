// 纯 JS 的 raw DEFLATE 解压（RFC 1951）。
// 小程序运行时没有 zlib，而 xlsx 本质是 zip；自己导出的文件用 store（不压缩），
// 但用户用 Excel / WPS 打开再保存后一定会变成 deflate，所以导入必须能解压。
// 只做解压，不做压缩：导出用 store 就够，体积换稳定。

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (input && input.buffer instanceof ArrayBuffer) return new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength);
  throw new Error('inflate: unsupported input');
}

// 建 canonical Huffman 表：counts 用于逐位比较，symbols 是按码长排好的符号表
function buildHuff(lengths) {
  const counts = new Uint16Array(16);
  let i, n = lengths.length;
  for (i = 0; i < n; i++) counts[lengths[i]]++;
  const offs = new Uint16Array(16);
  let sum = 0;
  for (i = 1; i < 16; i++) { offs[i] = sum; sum += counts[i]; }
  const symbols = new Uint16Array(sum);
  for (i = 0; i < n; i++) {
    const len = lengths[i];
    if (len) symbols[offs[len]++] = i;
  }
  return { counts: counts, symbols: symbols };
}

// 解压输出的硬上限。MAX_ROWS（2 万行 × 40 列）实际只需要几 MB，
// 留 64MB 足够覆盖真实大表，同时挡住 zip bomb：几十 KB 的压缩包可以膨胀到几百 MB，
// 小程序在解压阶段就直接 OOM 闪退，用户只会看到「选完文件小程序就没了」。
const MAX_OUT = 64 * 1024 * 1024;

function inflateRaw(input) {
  const src = toBytes(input);
  let pos = 0;
  let bitbuf = 0;
  let bitcnt = 0;

  let out = new Uint8Array(Math.min(MAX_OUT, Math.max(4096, src.length * 3)));
  let outLen = 0;

  function ensure(n) {
    if (outLen + n <= out.length) return;
    if (outLen + n > MAX_OUT) throw new Error('表格体积超出可处理范围，请拆分后再导入');
    let cap = out.length;
    while (cap < outLen + n) cap *= 2;
    if (cap > MAX_OUT) cap = MAX_OUT;
    const next = new Uint8Array(cap);
    next.set(out.subarray(0, outLen));
    out = next;
  }

  function bits(n) {
    while (bitcnt < n) {
      if (pos >= src.length) throw new Error('inflate: unexpected end of stream');
      bitbuf |= src[pos++] << bitcnt;
      bitcnt += 8;
    }
    const v = bitbuf & ((1 << n) - 1);
    bitbuf >>>= n;
    bitcnt -= n;
    return v;
  }

  function decode(h) {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len <= 15; len++) {
      code |= bits(1);
      const count = h.counts[len];
      if (code - first < count) return h.symbols[index + (code - first)];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error('inflate: bad huffman code');
  }

  let fixedLit = null;
  let fixedDist = null;
  function fixedTables() {
    if (fixedLit) return;
    const l = new Uint16Array(288);
    let i = 0;
    for (; i < 144; i++) l[i] = 8;
    for (; i < 256; i++) l[i] = 9;
    for (; i < 280; i++) l[i] = 7;
    for (; i < 288; i++) l[i] = 8;
    fixedLit = buildHuff(l);
    const d = new Uint16Array(30);
    for (i = 0; i < 30; i++) d[i] = 5;
    fixedDist = buildHuff(d);
  }

  function copyBlock(lit, dist) {
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) {
        ensure(1);
        out[outLen++] = sym;
        continue;
      }
      if (sym === 256) return;
      const li = sym - 257;
      if (li >= 29) throw new Error('inflate: bad length symbol');
      const len = LBASE[li] + bits(LEXT[li]);
      const dsym = decode(dist);
      if (dsym >= 30) throw new Error('inflate: bad distance symbol');
      const back = DBASE[dsym] + bits(DEXT[dsym]);
      if (back > outLen) throw new Error('inflate: distance beyond output');
      ensure(len);
      for (let i = 0; i < len; i++) {
        out[outLen] = out[outLen - back];
        outLen++;
      }
    }
  }

  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      // 未压缩块：丢掉当前字节里剩余的位，回到字节对齐
      bitbuf = 0;
      bitcnt = 0;
      if (pos + 4 > src.length) throw new Error('inflate: truncated stored block');
      const len = src[pos] | (src[pos + 1] << 8);
      const nlen = src[pos + 2] | (src[pos + 3] << 8);
      pos += 4;
      if ((len ^ 0xffff) !== nlen) throw new Error('inflate: stored block length mismatch');
      if (pos + len > src.length) throw new Error('inflate: truncated stored data');
      ensure(len);
      out.set(src.subarray(pos, pos + len), outLen);
      outLen += len;
      pos += len;
    } else if (type === 1) {
      fixedTables();
      copyBlock(fixedLit, fixedDist);
    } else if (type === 2) {
      const hlit = bits(5) + 257;
      const hdist = bits(5) + 1;
      const hclen = bits(4) + 4;
      const cl = new Uint8Array(19);
      for (let i = 0; i < hclen; i++) cl[CLEN_ORDER[i]] = bits(3);
      const clh = buildHuff(cl);
      const lens = new Uint8Array(hlit + hdist);
      let n = 0;
      while (n < hlit + hdist) {
        const sym = decode(clh);
        if (sym < 16) {
          lens[n++] = sym;
        } else if (sym === 16) {
          if (n === 0) throw new Error('inflate: repeat with no previous length');
          const prev = lens[n - 1];
          let rep = 3 + bits(2);
          while (rep-- > 0) lens[n++] = prev;
        } else if (sym === 17) {
          let rep = 3 + bits(3);
          while (rep-- > 0) lens[n++] = 0;
        } else {
          let rep = 11 + bits(7);
          while (rep-- > 0) lens[n++] = 0;
        }
      }
      copyBlock(buildHuff(lens.subarray(0, hlit)), buildHuff(lens.subarray(hlit)));
    } else {
      throw new Error('inflate: invalid block type');
    }
  }

  return out.subarray(0, outLen);
}

module.exports = { inflateRaw };
