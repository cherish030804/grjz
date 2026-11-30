// 最小可用的 xlsx 生成 / 解析。只覆盖简易分厘记账用到的能力：
// 单行表头、文本与数字单元格、列宽、冻结首行、筛选按钮、多 sheet。
// 导出用 inlineStr 写字符串（不建 sharedStrings），Excel / WPS / Numbers / Google Sheets 都能打开；
// 导入同时兼容 sharedStrings、inlineStr 与公式返回值，列顺序可以随意调整。
//
// 样式表有 4 个 xf：0 常规 / 1 粗体表头 / 2 金额 0.00 / 3 文本（numFmtId=49 即「@」+ quotePrefix）。
// textCols 指定的列会显式写成文本格式：inlineStr 只能保证「打开时」是字符串，单元格格式仍是
// 常规，用户按 F2 回车或重新输入时 Excel 会把 2026-11-14 解析成日期序列号、把 11:47 解析成
// 时间小数，同一列于是横杠 / 斜杠 / 数字混排。文本格式 + quotePrefix 才会让编辑后仍保持文本。

const { writeZip, readZip, readText, utf8Encode } = require('./zip');

// 单次导入的实际上限是 10000 行（importService.MAX_ROWS），这里给解析阶段留出余量即可。
const MAX_ROW_INDEX = 20000;

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const STYLES = HEAD +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2">' +
  '<font><sz val="11"/><color theme="1"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/></font>' +
  '</fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  // 49 是内置的「@」文本格式（无需 numFmts 声明）；quotePrefix 对应 Excel 的
  // 「以文本形式存储」，编辑、复制、重新输入都不会再按日期 / 时间 / 数字解析。
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" quotePrefix="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

function escapeXml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

function unescapeXml(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function colName(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function colIndex(letters) {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

// ---------- 写 ----------

// 样式索引，和 STYLES 里 cellXfs 的顺序一一对应。
const STYLE_BOLD = 1;
const STYLE_NUMBER = 2;
const STYLE_TEXT = 3;

function isNumeric(value) {
  if (typeof value === 'number') return isFinite(value);
  if (value && typeof value === 'object') return typeof value.v === 'number' && isFinite(value.v);
  return false;
}

// 表头 > 金额（仅数值）> 文本列（仅字符串）> 常规。
// 文本列里万一混进数字，也不套文本样式，免得把真正的数值显示成文本、破坏求和。
function styleFor(sheet, rowIndex, colIndex, value) {
  if (sheet.boldRows && sheet.boldRows.indexOf(rowIndex) >= 0) return STYLE_BOLD;
  const numeric = isNumeric(value);
  if (sheet.numCols && sheet.numCols.indexOf(colIndex) >= 0 && numeric) return STYLE_NUMBER;
  if (sheet.textCols && sheet.textCols.indexOf(colIndex) >= 0 && !numeric) return STYLE_TEXT;
  return 0;
}

function cellXml(value, ref, styleIndex, keepEmpty) {
  let style = styleIndex || 0;
  let v = value;
  if (typeof v === 'object' && v !== null) {
    if (v.v === null || v.v === undefined) v = '';
    else {
      if (v.style !== undefined) style = v.style;
      v = v.v;
    }
  }
  if (v === null || v === undefined || v === '') {
    // 文本列连空格子也写样式：用户往导出的表里补一行时，新填的日期仍按文本保存。
    return keepEmpty && style ? '<c r="' + ref + '" s="' + style + '"/>' : '';
  }
  const sAttr = style ? ' s="' + style + '"' : '';
  if (typeof v === 'number' && isFinite(v)) {
    return '<c r="' + ref + '"' + sAttr + '><v>' + v + '</v></c>';
  }
  return '<c r="' + ref + '"' + sAttr + ' t="inlineStr"><is><t xml:space="preserve">' +
    escapeXml(v) + '</t></is></c>';
}

function sheetXml(sheet) {
  const rows = sheet.rows || [];
  let maxCols = 1;
  rows.forEach(function (r) { if (r && r.length > maxCols) maxCols = r.length; });

  let cols = '';
  if (sheet.widths && sheet.widths.length) {
    cols = '<cols>';
    sheet.widths.forEach(function (w, i) {
      cols += '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
    });
    cols += '</cols>';
  }

  let body = '<sheetData>';
  rows.forEach(function (row, r) {
    const cells = [];
    const hasContent = (row || []).some(function (v) { return v !== null && v !== undefined && v !== ''; });
    (row || []).forEach(function (value, c) {
      const style = styleFor(sheet, r, c, value);
      const xml = cellXml(value, colName(c) + (r + 1), style, hasContent && style === STYLE_TEXT);
      if (xml) cells.push(xml);
    });
    if (!cells.length) return;
    body += '<row r="' + (r + 1) + '">' + cells.join('') + '</row>';
  });
  body += '</sheetData>';

  const last = colName(Math.max(0, maxCols - 1)) + Math.max(1, rows.length);
  const filter = sheet.filter !== false && rows.length > 1
    ? '<autoFilter ref="A1:' + last + '"/>'
    : '';

  return HEAD +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<dimension ref="A1:' + last + '"/>' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    cols + body + filter +
    '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' +
    '</worksheet>';
}

function buildXlsx(sheets) {
  const list = sheets && sheets.length ? sheets : [{ name: 'Sheet1', rows: [[]] }];
  const n = list.length;

  let overrides = '';
  for (let i = 1; i <= n; i++) {
    overrides += '<Override PartName="/xl/worksheets/sheet' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
  }

  const contentTypes = HEAD +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    overrides +
    '</Types>';

  const rootRels = HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  let sheetTags = '';
  let relTags = '';
  list.forEach(function (s, i) {
    sheetTags += '<sheet name="' + escapeXml(s.name || ('Sheet' + (i + 1))) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
    relTags += '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
  });
  relTags += '<Relationship Id="rId' + (n + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>';

  const workbook = HEAD +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' + sheetTags + '</sheets></workbook>';

  const workbookRels = HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    relTags + '</Relationships>';

  const files = [
    { name: '[Content_Types].xml', data: utf8Encode(contentTypes) },
    { name: '_rels/.rels', data: utf8Encode(rootRels) },
    { name: 'xl/workbook.xml', data: utf8Encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: utf8Encode(workbookRels) },
    { name: 'xl/styles.xml', data: utf8Encode(STYLES) },
  ];
  list.forEach(function (s, i) {
    files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: utf8Encode(sheetXml(s)) });
  });

  return writeZip(files);
}

// ---------- 读 ----------

function parseSharedStrings(xml) {
  const out = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml))) {
    const parts = [];
    m[1].replace(/<t\b[^>]*>([\s\S]*?)<\/t>/g, function (x, v) { parts.push(unescapeXml(v)); return ''; });
    out.push(parts.join(''));
  }
  return out;
}

function cellValue(attrs, body, shared) {
  const t = (/\bt="([^"]+)"/.exec(attrs) || [])[1] || '';
  if (t === 'inlineStr') {
    const parts = [];
    body.replace(/<t\b[^>]*>([\s\S]*?)<\/t>/g, function (x, v) { parts.push(unescapeXml(v)); return ''; });
    return parts.join('');
  }
  const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
  const raw = vm ? unescapeXml(vm[1]) : '';
  if (t === 's') return shared[Number(raw)] || '';
  if (t === 'str') return raw;
  if (t === 'b') return raw === '1';
  if (t === 'e') return '';
  if (raw === '') return '';
  const num = Number(raw);
  return isNaN(num) ? raw : num;
}

function parseSheet(xml, shared) {
  const rows = [];
  // Excel / WPS 另存时只写有内容的行，且空行常写成自闭合 <row r="3" .../>。
  // 旧版要求成对的 </row> 且完全不看 r：自闭合行会吞掉下一行、跳行号会让
  // 预览里报的「第 N 行」整体偏移。这里按真实行号落位，中间缺的补空行。
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m;
  while ((m = rowRe.exec(xml))) {
    const inner = m[2] || '';
    const rAttr = /\br="(\d+)"/.exec(m[1] || '');
    // 损坏或恶意构造的文件可能写出 r="100000000"，下面的补空行会分配上亿数组直接卡死。
    // 超出行号上限的行不按其编号落位，改接到当前末尾；行数仍受文件本身大小约束。
    let at = rAttr ? Number(rAttr[1]) - 1 : rows.length;
    if (!isFinite(at) || at < 0 || at > MAX_ROW_INDEX) at = rows.length;
    const cells = [];
    let auto = 0;
    let c;
    cellRe.lastIndex = 0;
    while ((c = cellRe.exec(inner))) {
      const attrs = c[1] || '';
      const ref = (/\br="([A-Z]+)\d+"/.exec(attrs) || [])[1];
      const idx = ref ? colIndex(ref) : auto;
      auto = idx + 1;
      cells[idx] = cellValue(attrs, c[2] || '', shared);
    }
    const pos = at >= 0 ? at : rows.length;
    while (rows.length < pos) rows.push([]);
    rows[pos] = cells;
  }
  return rows;
}

function sheetList(files) {
  const wb = readText(files, 'xl/workbook.xml');
  const rels = readText(files, 'xl/_rels/workbook.xml.rels');
  const relMap = {};
  rels.replace(/<Relationship\b([^>]*?)\/?>/g, function (x, a) {
    const id = (/\bId="([^"]+)"/.exec(a) || [])[1];
    let target = (/\bTarget="([^"]+)"/.exec(a) || [])[1];
    if (id && target) {
      target = target.replace(/^\//, '').replace(/^xl\//, '');
      relMap[id] = 'xl/' + target;
    }
    return '';
  });

  const list = [];
  wb.replace(/<sheet\b([^>]*?)\/?>/g, function (x, a) {
    const name = unescapeXml((/\bname="([^"]*)"/.exec(a) || [])[1] || '');
    const rid = (/\br:id="([^"]+)"/.exec(a) || [])[1];
    list.push({ name: name, path: relMap[rid] || ('xl/worksheets/sheet' + (list.length + 1) + '.xml') });
    return '';
  });

  if (!list.length) {
    Object.keys(files).forEach(function (k) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/.test(k)) list.push({ name: k.split('/').pop(), path: k });
    });
    list.sort(function (a, b) { return a.path < b.path ? -1 : 1; });
  }
  return list;
}

function readXlsx(input, opts) {
  const options = opts || {};
  const files = readZip(input);
  const shared = parseSharedStrings(readText(files, 'xl/sharedStrings.xml'));
  const list = sheetList(files);
  if (!list.length) throw new Error('Excel 里没有工作表');
  const index = options.index || 0;
  const target = list[Math.min(index, list.length - 1)];
  const xml = readText(files, target.path);
  if (!xml) throw new Error('读不到工作表内容');
  // Mac 版 Excel 默认用 1904 日期系统，序列号比 1900 体系少 1462 天。
  // 不把标志透给导入层，日期列若被存成序列号就会整列静默偏移约 4 年。
  const wb = readText(files, 'xl/workbook.xml');
  const date1904 = /<workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']/i.test(wb);
  return { name: target.name, sheets: list, rows: parseSheet(xml, shared), date1904: date1904 };
}

// 一次读完所有工作表。完整备份有 8 页，逐页调 readXlsx 会把 zip 解开 8 次，
// 几百条账单的文件会明显卡顿；这里复用同一份 files / shared 只解一次。
function readAllSheets(input) {
  const files = readZip(input);
  const shared = parseSharedStrings(readText(files, 'xl/sharedStrings.xml'));
  const list = sheetList(files);
  if (!list.length) throw new Error('Excel 里没有工作表');
  const wb = readText(files, 'xl/workbook.xml');
  const date1904 = /<workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']/i.test(wb);
  return list.map(function (s) {
    const xml = readText(files, s.path);
    return { name: s.name, rows: xml ? parseSheet(xml, shared) : [] };
  });
}

module.exports = {
  buildXlsx, readXlsx, readAllSheets, colName, colIndex, escapeXml, unescapeXml,
};
