// 本机导出文件看板（1.7）。只认本小程序自己生成的导出文件，按白名单逐个 unlink。
// 纯函数：文件系统对象由页面传进来，方便在 Node 桩件里跑，也避免模块自己碰 wx。
// 绝不递归删目录、绝不按通配符批量删：USER_DATA_PATH 下还有撤销检查点、头像、
// OCR 截图等文件，误删会让「撤销上一步」失效。
const H = require('./health');

// 与 pages/data-management（分厘账单_*.xlsx / 分厘备份_*）、pages/health（分厘账本_*.txt）
// 保持一致。分厘备份_ 是完整备份（Excel / JSON），同样由本小程序生成，可一起清理。
const PATTERNS = [
  { prefix: '分厘账单_', suffix: '.xlsx', kind: 'Excel 账单' },
  // 「导出为 CSV」生成的是 分厘账单_全部_yyyyMMdd.csv：漏了这一条，它既不会出现在
  // 占用面板里，也永远清不掉（只能靠清除全部数据，而那边也按同一份白名单删）。
  { prefix: '分厘账单_', suffix: '.csv', kind: 'CSV 账单' },
  { prefix: '分厘账本_', suffix: '.txt', kind: '纯文本账本' },
  { prefix: '分厘备份_', suffix: '.xlsx', kind: 'Excel 完整备份' },
  { prefix: '分厘备份_', suffix: '.json', kind: 'JSON 完整备份' },
  // OCR 截图只写不删，选图一次就留一个文件；纳入占用面板让用户能看见并清掉。
  // 账单只存识别结果文字，不引用图片路径，清掉截图不会影响历史账单。
  { prefix: 'ocr_', suffix: '', kind: 'OCR 截图' },
];

function kindOf(name) {
  for (let i = 0; i < PATTERNS.length; i++) {
    const p = PATTERNS[i];
    if (name.indexOf(p.prefix) === 0 && (!p.suffix || name.slice(-p.suffix.length) === p.suffix)) return p.kind;
  }
  return '';
}

// 白名单判定：必须是「前缀 + 后缀」都命中的文件名。检查点 fenli_checkpoint_*.json
// 与任何第三方文件都匹配不上，因此清理动作天然不会碰到它们。
function isExportFile(name) {
  const s = String(name || '');
  return !!s && s.indexOf('/') < 0 && s.indexOf('\\') < 0 && !!kindOf(s);
}

function joinPath(dir, name) {
  return String(dir).replace(/[\\/]+$/, '') + '/' + name;
}

function fileSize(fs, path) {
  // 小程序 FileSystemManager.statSync 返回 Stats（含 size）；旧基础库或桩件可能没有，
  // 退到 readFileSync 按字节数估。再失败就记 0，不因此中断整个扫描。
  try {
    if (fs && typeof fs.statSync === 'function') {
      const st = fs.statSync(path);
      if (st && Number(st.size) > 0) return Number(st.size);
    }
  } catch (e) {}
  try {
    if (fs && typeof fs.readFileSync === 'function') {
      const b = fs.readFileSync(path);
      if (b && b.byteLength !== undefined) return b.byteLength;
      if (b && b.length !== undefined) return b.length;
    }
  } catch (e) {}
  return 0;
}

function scan(fs, dir) {
  const empty = { files: [], count: 0, total: 0, totalText: '0 B', available: false, error: '' };
  if (!fs || !dir || typeof fs.readdirSync !== 'function') {
    return Object.assign({}, empty, { error: '此环境不支持读取本机文件，看板不可用' });
  }
  let names;
  try { names = fs.readdirSync(String(dir)) || []; }
  catch (e) { return Object.assign({}, empty, { error: '读取本机目录失败：' + String((e && e.message) || e) }); }
  const files = names
    .filter(isExportFile)
    .map(function (name) {
      const path = joinPath(dir, name);
      const size = fileSize(fs, path);
      return { name: name, path: path, size: size, sizeText: H.formatBytes(size), kind: kindOf(name) };
    })
    // 文件名里带 yyyyMMdd_HHmmss，倒序即最近生成的排前面
    .sort(function (a, b) { return b.name.localeCompare(a.name); });
  const total = files.reduce(function (s, f) { return s + f.size; }, 0);
  return {
    files: files, count: files.length, total: total, totalText: H.formatBytes(total),
    available: true, error: '',
  };
}

// 只接收「目录 + 文件名」，路径由本模块自己拼：调用方给不出任意路径，
// 也就无法借清理入口删掉 USER_DATA_PATH 下的其它文件。
function remove(fs, dir, files) {
  const out = { removed: 0, failed: 0, kept: 0 };
  if (!fs || !dir || typeof fs.unlinkSync !== 'function') {
    return { removed: 0, failed: 0, kept: (files || []).length, unsupported: true };
  }
  (files || []).forEach(function (f) {
    const name = f && f.name;
    // 二次白名单：名字不符合导出文件规则的一律跳过，一个都不删。
    if (!isExportFile(name)) { out.kept += 1; return; }
    try { fs.unlinkSync(joinPath(dir, name)); out.removed += 1; }
    catch (e) { out.failed += 1; }
  });
  return out;
}

module.exports = { PATTERNS, isExportFile, kindOf, joinPath, scan, remove };
