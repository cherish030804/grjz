// 最小可用的 xlsx 生成 / 解析。只覆盖分厘用到的能力：
// 单行表头、文本与数字单元格、列宽、冻结首行、筛选按钮、多 sheet。
// 导出用 inlineStr 写字符串（不建 sharedStrings），Excel / WPS / Numbers / Google Sheets 都能打开；
// 导入同时兼容 sharedStrings、inlineStr 与公式返回值，列顺序可以随意调整。

const { writeZip, readZip, readText, utf8Encode } = require('./zip');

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
  '<cellXfs count="3">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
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

function cellXml(value, ref, styleIndex) {
  if (value === null || value === undefined || value === '') return '';
  let v = value;
  let style = styleIndex || 0;
  if (typeof v === 'object') {
    if (v.v === null || v.v === undefined) return '';
    if (v.style !== undefined) style = v.style;
    v = v.v;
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
    (row || []).forEach(function (value, c) {
      const style = sheet.boldRows && sheet.boldRows.indexOf(r) >= 0 ? 1 : (sheet.numCols && sheet.numCols.indexOf(c) >= 0 ? 2 : 0);
      const xml = cellXml(value, colName(c) + (r + 1), style);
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
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m;
  while ((m = rowRe.exec(xml))) {
    const inner = m[1];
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
    rows.push(cells);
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
  return { name: target.name, sheets: list, rows: parseSheet(xml, shared) };
}

module.exports = {
  buildXlsx, readXlsx, colName, colIndex, escapeXml, unescapeXml,
};
