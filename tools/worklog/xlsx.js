/**
 * Excel 读写模块测试：DEFLATE 解压、ZIP 容器、xlsx 生成与解析
 * 运行：node tests/xlsx.js
 *
 * 重点是「别人用 Excel 保存过的文件能不能读」——真实 Excel 会用 DEFLATE 压缩、
 * 会把文本放进 sharedStrings、会把日期存成序列号，这里逐一模拟。
 */

const zlib = require('zlib')
const path = require('path')

const MP = path.join(__dirname, '..', '..', 'packages', 'worklog')
const bytes = require(path.join(MP, 'utils/bytes'))
const { inflateRaw } = require(path.join(MP, 'utils/inflate'))
const { zip, unzip } = require(path.join(MP, 'utils/zip'))
const { buildXlsx } = require(path.join(MP, 'services/xlsx/writer'))
const { readTable } = require(path.join(MP, 'services/xlsx/reader'))

let pass = 0
let fail = 0

function ok(cond, label, extra) {
  if (cond) {
    pass++
    console.log('  ✓ ' + label)
  } else {
    fail++
    console.log('  ✗ ' + label + (extra !== undefined ? '  => ' + JSON.stringify(extra) : ''))
  }
}

function eq(actual, expected, label) {
  ok(actual === expected, label, { actual, expected })
}

function section(name) {
  console.log('\n## ' + name)
}

/* ------------------------------------------------------------------ */
section('DEFLATE 解压')

const samples = [
  'hello world',
  '中文工作记录表 日期 员工 项目 数量 单位',
  'a'.repeat(10000),
  JSON.stringify({ a: 1, b: 'x'.repeat(5000) }),
  Array.from({ length: 2000 }, function (_, i) {
    return '第' + i + '行数据,' + (i * 3.3).toFixed(2)
  }).join('\n')
]

let inflateOk = true
for (let i = 0; i < samples.length; i++) {
  const raw = bytes.utf8Encode(samples[i])
  for (let l = 0; l < 4; l++) {
    const level = [0, 1, 6, 9][l]
    const deflated = zlib.deflateRawSync(Buffer.from(raw), { level: level })
    let out = null
    try {
      out = inflateRaw(new Uint8Array(deflated))
    } catch (e) {
      out = null
    }
    if (!out || bytes.utf8Decode(out) !== samples[i]) inflateOk = false
  }
}
ok(inflateOk, '五种样本 × 四种压缩级别全部还原一致')

const big = []
for (let i = 0; i < 3000; i++) big.push('记录' + i + ',' + (i % 7) + ',' + 'x'.repeat(i % 20))
const bigText = big.join('\n')
const bigOut = inflateRaw(new Uint8Array(zlib.deflateRawSync(Buffer.from(bytes.utf8Encode(bigText)), { level: 9 })))
eq(bytes.utf8Decode(bigOut), bigText, '大文本（' + bigText.length + ' 字符）还原一致')

let badOk = false
try {
  inflateRaw(new Uint8Array([1, 2, 3]))
} catch (e) {
  badOk = true
}
ok(badOk, '损坏数据抛出可读错误而不是崩溃')

/* ------------------------------------------------------------------ */
section('ZIP 容器')

const zipped = zip([
  { name: '[Content_Types].xml', data: bytes.utf8Encode('<Types/>') },
  { name: 'xl/worksheets/sheet1.xml', data: bytes.utf8Encode('<worksheet>中文</worksheet>') }
])
const unzipped = unzip(zipped)
eq(unzipped.names.length, 2, '两个条目')
eq(unzipped.text('xl/worksheets/sheet1.xml'), '<worksheet>中文</worksheet>', '中文内容读回正确')
ok(unzipped.has('[Content_Types].xml'), 'has() 判断条目存在')

let notZipOk = false
try {
  unzip(new Uint8Array([80, 75, 3]))
} catch (e) {
  notZipOk = /xlsx/.test(e.message)
}
ok(notZipOk, '非 ZIP 内容给出明确提示')

/* 构造一个真正经历 DEFLATE 压缩的 zip，模拟 Excel 保存后的文件 */
function deflateZip(files) {
  const locals = []
  const centrals = []
  let offset = 0

  for (let i = 0; i < files.length; i++) {
    const raw = Buffer.from(files[i].data, 'utf8')
    const comp = zlib.deflateRawSync(raw, { level: 9 })
    const name = Buffer.from(files[i].name, 'utf8')
    const crc = bytes.crc32(new Uint8Array(raw))

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0, 6)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt16LE(0, 10)
    lh.writeUInt16LE(0x5021, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(comp.length, 18)
    lh.writeUInt32LE(raw.length, 22)
    lh.writeUInt16LE(name.length, 26)
    lh.writeUInt16LE(0, 28)

    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0, 8)
    ch.writeUInt16LE(8, 10)
    ch.writeUInt16LE(0, 12)
    ch.writeUInt16LE(0x5021, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(comp.length, 20)
    ch.writeUInt32LE(raw.length, 24)
    ch.writeUInt16LE(name.length, 28)
    ch.writeUInt32LE(offset, 42)

    locals.push(lh, name, comp)
    centrals.push(ch, name)
    offset += 30 + name.length + comp.length
  }

  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)

  return new Uint8Array(Buffer.concat(locals.concat([cd, eocd])))
}

const excelZip = deflateZip([
  {
    name: '[Content_Types].xml',
    data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'
  },
  {
    name: '_rels/.rels',
    data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
  },
  {
    name: 'xl/workbook.xml',
    data: '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      '<sheet name="工作记录" sheetId="1" r:id="rId1"/></sheets></workbook>'
  },
  {
    name: 'xl/_rels/workbook.xml.rels',
    data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
  },
  {
    name: 'xl/styles.xml',
    data: '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="1"><numFmt numFmtId="176" formatCode="yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/></numFmts>' +
      '<cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/>' +
      '<xf numFmtId="20" applyNumberFormat="1"/><xf numFmtId="176" applyNumberFormat="1"/></cellXfs></styleSheet>'
  },
  {
    name: 'xl/sharedStrings.xml',
    data: '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t>记录ID</t></si><si><t>工作日期</t></si><si><t>工作时间</t></si>' +
      '<si><r><t>张三</t></r><rPh><t>zhangsan</t></rPh></si>' +
      '<si><t>单元格里 &amp; 有转义</t></si></sst>'
  },
  {
    name: 'xl/worksheets/sheet1.xml',
    data: '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" s="1"><v>46347</v></c><c r="C2" s="2"><v>0.7708333333</v></c></row>' +
      '<row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" s="3"><v>46348</v></c></row>' +
      '<row r="5"><c r="C5"><v>12.5</v></c></row>' +
      '</sheetData></worksheet>'
  }
])

const excelRes = readTable(excelZip, { sheetName: '工作记录' })
eq(excelRes.sheetName, '工作记录', '从 DEFLATE 压缩包里读到指定工作表')
eq(excelRes.rows[0][0], '记录ID', '共享字符串表头读回')
eq(excelRes.rows[1][0], '张三', '富文本 run + 拼音注音被正确剥离')
eq(excelRes.rows[1][1], '2026-11-21', '日期样式序列号 → 2026-11-21')
eq(excelRes.rows[1][2], '18:30', '时间样式序列号 → 18:30')
eq(excelRes.rows[2][1], '2026-11-22', '中文自定义日期格式 → 2026-11-22')
eq(excelRes.rows[2][0], '单元格里 & 有转义', 'XML 实体还原')
eq(excelRes.rows[3].length, 0, '跳过缺失的行保持行号对齐')
eq(excelRes.rows[4][2], '12.5', '无样式数字保持原样')

/* ------------------------------------------------------------------ */
section('xlsx 生成 → 解析 往返')

const rows = [
  ['记录ID', '工作日期', '工作时间', '员工姓名', '项目名称', '工作数量', '单位', '工作类型', '备注'],
  ['record_abc123', '2026-11-21', '08:30', '张三', '3号楼外墙', 12.5, 'm²', '白班', '含 & < > " 转义'],
  ['record_def456', '2026-11-22', '', '李四', '地下室', 100, 'm³', '', ''],
  ['record_ghi789', '2026-11-23', '13:00', '王五', '屋面', 0.5, '件', '加班', '备注里有,逗号']
]

const built = buildXlsx([
  { name: '工作记录', rows: rows, headerRows: 1 },
  { name: '填写说明', rows: [['项目', '说明'], ['用途', '测试']], headerRows: 1 }
])

ok(built.length > 0, '生成字节数 ' + built.length)
const roundTrip = readTable(built, { sheetName: '工作记录' })
eq(roundTrip.sheetNames.length, 2, '两个工作表')
eq(roundTrip.rows.length, 4, '数据行数一致')
eq(roundTrip.rows[0][0], '记录ID', '表头一致')
eq(roundTrip.rows[1][0], 'record_abc123', '记录ID 一致')
eq(roundTrip.rows[1][5], '12.5', '数量一致')
eq(roundTrip.rows[1][8], '含 & < > " 转义', '特殊字符一致')
eq(roundTrip.rows[2][2], '', '空单元格为空字符串')
eq(roundTrip.rows[3][8], '备注里有,逗号', '逗号文本一致')

const instruction = readTable(built, { sheetName: '填写说明' })
eq(instruction.rows[1][1], '测试', '第二张工作表可单独读取')

/* 表名超长与非法字符 */
const weird = buildXlsx([{ name: 'a/b:c*d?e[f]g' + 'x'.repeat(40), rows: [['x']] }])
const weirdRes = readTable(weird, {})
ok(weirdRes.sheetName.length <= 31, '工作表名被裁剪到 31 字符内', weirdRes.sheetName)
ok(weirdRes.sheetName.indexOf('/') < 0, '工作表名去掉了非法字符', weirdRes.sheetName)

console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail === 0 ? 0 : 1)
