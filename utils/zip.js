// 极简 ZIP 读写（只做 xlsx 需要的那部分）。
// 写：store（不压缩），保证 CRC / 结构在自己手里，Excel、WPS、Numbers 都能打开。
// 读：支持 store 与 deflate，Excel 保存过的文件也能解析。

const { inflateRaw } = require('./inflate');

const CRC_TABLE = (function () {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function utf8Encode(str) {
  const s = String(str == null ? '' : str);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes) {
  let out = '';
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    const b = bytes[i++];
    let code;
    if (b < 0x80) code = b;
    else if (b < 0xe0) code = ((b & 31) << 6) | (bytes[i++] & 63);
    else if (b < 0xf0) code = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
    else code = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
    if (code > 0xffff) {
      code -= 0x10000;
      out += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 1023));
    } else {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (input && input.buffer instanceof ArrayBuffer) {
    return new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength);
  }
  if (typeof input === 'string') return utf8Encode(input);
  throw new Error('zip: unsupported input');
}

function dosDateTime(date) {
  const d = date || new Date();
  const year = Math.max(1980, d.getFullYear());
  return {
    time: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31),
    date: (((year - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31),
  };
}

function writeZip(entries, date) {
  const files = (entries || []).map(function (e) {
    const data = toBytes(e.data);
    return { name: utf8Encode(e.name), data: data, crc: crc32(data) };
  });
  const stamp = dosDateTime(date);

  let localSize = 0;
  let centralSize = 0;
  files.forEach(function (f) {
    localSize += 30 + f.name.length + f.data.length;
    centralSize += 46 + f.name.length;
  });

  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let p = 0;
  const offsets = [];

  files.forEach(function (f) {
    offsets.push(p);
    view.setUint32(p, 0x04034b50, true);
    view.setUint16(p + 4, 20, true);          // version needed
    view.setUint16(p + 6, 0x0800, true);      // flags: UTF-8 文件名
    view.setUint16(p + 8, 0, true);           // method: store
    view.setUint16(p + 10, stamp.time, true);
    view.setUint16(p + 12, stamp.date, true);
    view.setUint32(p + 14, f.crc, true);
    view.setUint32(p + 18, f.data.length, true);
    view.setUint32(p + 22, f.data.length, true);
    view.setUint16(p + 26, f.name.length, true);
    view.setUint16(p + 28, 0, true);
    p += 30;
    out.set(f.name, p); p += f.name.length;
    out.set(f.data, p); p += f.data.length;
  });

  const centralStart = p;
  files.forEach(function (f, i) {
    view.setUint32(p, 0x02014b50, true);
    view.setUint16(p + 4, 20, true);          // version made by
    view.setUint16(p + 6, 20, true);          // version needed
    view.setUint16(p + 8, 0x0800, true);
    view.setUint16(p + 10, 0, true);
    view.setUint16(p + 12, stamp.time, true);
    view.setUint16(p + 14, stamp.date, true);
    view.setUint32(p + 16, f.crc, true);
    view.setUint32(p + 20, f.data.length, true);
    view.setUint32(p + 24, f.data.length, true);
    view.setUint16(p + 28, f.name.length, true);
    view.setUint16(p + 30, 0, true);
    view.setUint16(p + 32, 0, true);
    view.setUint16(p + 34, 0, true);          // disk number
    view.setUint16(p + 36, 0, true);          // internal attrs
    view.setUint32(p + 38, 0, true);          // external attrs
    view.setUint32(p + 42, offsets[i], true);
    p += 46;
    out.set(f.name, p); p += f.name.length;
  });

  view.setUint32(p, 0x06054b50, true);
  view.setUint16(p + 4, 0, true);
  view.setUint16(p + 6, 0, true);
  view.setUint16(p + 8, files.length, true);
  view.setUint16(p + 10, files.length, true);
  view.setUint32(p + 12, p - centralStart, true);
  view.setUint32(p + 16, centralStart, true);
  view.setUint16(p + 20, 0, true);

  return out;
}

function readZip(input) {
  const bytes = toBytes(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const stop = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 Excel 文件（缺少 zip 结尾）');
  const count = view.getUint16(eocd + 10, true);
  let off = view.getUint32(eocd + 16, true);

  const files = {};
  for (let i = 0; i < count; i++) {
    if (off + 46 > bytes.length || view.getUint32(off, true) !== 0x02014b50) {
      throw new Error('Excel 文件结构损坏');
    }
    const method = view.getUint16(off + 10, true);
    const crcWant = view.getUint32(off + 16, true);
    const csize = view.getUint32(off + 20, true);
    const nameLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const commentLen = view.getUint16(off + 32, true);
    const localOff = view.getUint32(off + 42, true);
    const name = utf8Decode(bytes.subarray(off + 46, off + 46 + nameLen));

    const lNameLen = view.getUint16(localOff + 26, true);
    const lExtraLen = view.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(start, start + csize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRaw(raw);
    else throw new Error('不支持的压缩方式：' + method);

    // 校验 CRC：损坏的文件解压出来是乱码，若不拦下，用户看到的是
    // 「导入成功 0 条」或满屏格式错误，而不是「文件已损坏」。
    // 空文件的 CRC 合法值就是 0，所以只对非空内容做强制比对。
    if (data.length > 0 && crc32(data) !== crcWant) {
      throw new Error('Excel 文件已损坏（' + name + ' 校验失败），请用 Excel 打开后另存再导入');
    }

    files[name] = { data: data, method: method };
    off += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function readText(files, name) {
  const f = files[name];
  return f ? utf8Decode(f.data) : '';
}

module.exports = { crc32, utf8Encode, utf8Decode, writeZip, readZip, readText };
