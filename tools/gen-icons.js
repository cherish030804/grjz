// 生成 tabBar 所需的 81x81 PNG 图标（无第三方依赖）
// 运行：node tools/gen-icons.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'assets', 'tab');
fs.mkdirSync(OUT, { recursive: true });

const SIZE = 81;
const SS = 4;
const H = SIZE * SS;
const SC = H / 24;

function canvas() { return new Uint8Array(H * H); }
function dot(buf, x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= H || iy >= H) return;
  buf[iy * H + ix] = 255;
}
function disc(buf, cx, cy, r) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r * r) dot(buf, x, y);
    }
  }
}
function clearDisc(buf, cx, cy, r) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r * r && x >= 0 && y >= 0 && x < H && y < H) buf[y * H + x] = 0;
    }
  }
}
function line(buf, x1, y1, x2, y2, w) {
  const X1 = x1 * SC, Y1 = y1 * SC, X2 = x2 * SC, Y2 = y2 * SC;
  const r = (w * SC) / 2;
  const steps = Math.max(1, Math.ceil(Math.hypot(X2 - X1, Y2 - Y1) * 1.4));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    disc(buf, X1 + (X2 - X1) * t, Y1 + (Y2 - Y1) * t, r);
  }
}
function rect(buf, x, y, w, h) {
  for (let py = Math.floor(y * SC); py < Math.ceil((y + h) * SC); py++) {
    for (let px = Math.floor(x * SC); px < Math.ceil((x + w) * SC); px++) dot(buf, px, py);
  }
}
function roundBox(buf, x, y, w, h, r, lw) {
  line(buf, x + r, y, x + w - r, y, lw);
  line(buf, x + r, y + h, x + w - r, y + h, lw);
  line(buf, x, y + r, x, y + h - r, lw);
  line(buf, x + w, y + r, x + w, y + h - r, lw);
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * (Math.PI / 2);
    disc(buf, (x + w - r + Math.cos(a) * r) * SC, (y + r + Math.sin(a) * r) * SC, (lw * SC) / 2);
    disc(buf, (x + r + Math.cos(a - Math.PI / 2) * r) * SC, (y + h - r + Math.sin(a - Math.PI / 2) * r) * SC, (lw * SC) / 2);
    disc(buf, (x + r + Math.cos(a - Math.PI) * r) * SC, (y + h - r + Math.sin(a - Math.PI) * r) * SC, (lw * SC) / 2);
    disc(buf, (x + w - r + Math.cos(a + Math.PI / 2) * r) * SC, (y + r + Math.sin(a + Math.PI / 2) * r) * SC, (lw * SC) / 2);
  }
}
function ring(buf, cx, cy, r, lw) {
  disc(buf, cx * SC, cy * SC, (r + lw / 2) * SC);
  clearDisc(buf, cx * SC, cy * SC, (r - lw / 2) * SC);
}
function dome(buf, cx, cy, rx, ry, fromY) {
  for (let y = Math.floor((cy - ry) * SC); y <= Math.ceil(cy * SC); y++) {
    for (let x = Math.floor((cx - rx) * SC); x <= Math.ceil((cx + rx) * SC); x++) {
      const dx = (x + 0.5) / SC - cx, dy = (y + 0.5) / SC - cy;
      if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1 && (y + 0.5) / SC >= fromY) dot(buf, x, y);
    }
  }
}

// 只用实心矩形和实心圆：81px 下最清楚，也不依赖弧线计算
const ICONS = {
  record(buf) {
    rect(buf, 4, 10.5, 16, 3);
    rect(buf, 10.5, 4, 3, 16);
  },
  bills(buf) {
    [6, 11, 16].forEach((y) => {
      disc(buf, 4.5 * SC, (y + 1.1) * SC, 1.45 * SC);
      rect(buf, 8.5, y, 11.5, 2.3);
    });
  },
  stats(buf) {
    rect(buf, 3, 19.6, 18, 2.2);
    rect(buf, 5, 12.4, 3.6, 7.2);
    rect(buf, 10.2, 8.4, 3.6, 11.2);
    rect(buf, 15.4, 4.6, 3.6, 15);
  },
  mine(buf) {
    disc(buf, 12 * SC, 7.4 * SC, 3.9 * SC);
    dome(buf, 12, 20.8, 7.2, 7.2, 14.2);
  },
  // 管理：三条滑杆（设置 / 整理账本数据的语义），与「我的」的人像图标明确区分
  manage(buf) {
    [[6.2, 15.4], [12, 8.6], [17.8, 13.2]].forEach(function (row) {
      const y = row[0];
      const kx = row[1];
      rect(buf, 3.4, y - 1.25, 17.2, 2.5);
      clearDisc(buf, kx * SC, y * SC, 3.75 * SC);
      disc(buf, kx * SC, y * SC, 2.35 * SC);
    });
  },
};

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encode(alpha, rgb) {
  const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
  for (let y = 0; y < SIZE; y++) {
    const rowStart = y * (SIZE * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < SIZE; x++) {
      let sum = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) sum += alpha[(y * SS + sy) * H + (x * SS + sx)];
      }
      const a = Math.round(sum / (SS * SS));
      const p = rowStart + 1 + x * 4;
      raw[p] = rgb[0]; raw[p + 1] = rgb[1]; raw[p + 2] = rgb[2]; raw[p + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const ON = [47, 72, 88];
const OFF = [155, 161, 156];
Object.keys(ICONS).forEach((name) => {
  const buf = canvas();
  ICONS[name](buf);
  fs.writeFileSync(path.join(OUT, `${name}.png`), encode(buf, OFF));
  fs.writeFileSync(path.join(OUT, `${name}-on.png`), encode(buf, ON));
  console.log('icon:', name);
});
