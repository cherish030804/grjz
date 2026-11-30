/**
 * 工程静态校验：页面完整性、JSON 合法性、WXML 限制、事件绑定、样式引用
 * 运行：node tests/validate.js
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')
const MP = path.join(ROOT, 'packages', 'worklog')
const MAIN_APP = path.join(ROOT, 'app.json')

let errors = []
let warnings = []
let checks = 0

function err(msg) {
  errors.push(msg)
}

function warn(msg) {
  warnings.push(msg)
}

function readJSON(p) {
  checks++
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch (e) {
    err('JSON 解析失败：' + rel(p) + ' -> ' + e.message)
    return null
  }
}

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/')
}

function walk(dir, ext, out) {
  const list = fs.readdirSync(dir, { withFileTypes: true })
  for (const item of list) {
    const full = path.join(dir, item.name)
    if (item.isDirectory()) walk(full, ext, out)
    else if (full.endsWith(ext)) out.push(full)
  }
  return out
}

/* ---------------- 1. 顶层配置 ---------------- */
const mainJson = readJSON(MAIN_APP)
const sub = mainJson && (mainJson.subPackages || []).find(function (s) { return s.root === 'packages/worklog' })
const appJson = sub ? { pages: sub.pages.slice() } : null
if (!appJson) {
  err('主 app.json 缺少 packages/worklog 分包声明')
} else {
  if (!appJson.pages || !appJson.pages.length) err('分包 pages 为空')
  if (!mainJson.lazyCodeLoading) err('app.json 缺少 lazyCodeLoading')
  if (mainJson.sitemapLocation && !fs.existsSync(path.join(ROOT, mainJson.sitemapLocation))) {
    err('sitemap 文件不存在：' + mainJson.sitemapLocation)
  }
  if (!fs.existsSync(path.join(MP, 'styles/global.wxss'))) err('分包缺少 styles/global.wxss')
}

const projectConfig = readJSON(path.join(ROOT, 'project.config.json'))
if (projectConfig) {
  const root = projectConfig.miniprogramRoot || ''
  if (root && !fs.existsSync(path.join(ROOT, root, 'app.json'))) {
    err('miniprogramRoot 未指向包含 app.json 的目录')
  }
  if (projectConfig.appid === '') warn('project.config.json appid 为空')
}

/* ---------------- 2. 页面文件完整性 ---------------- */
const pages = (appJson && appJson.pages) || []
for (const p of pages) {
  const base = path.join(MP, p)
  for (const ext of ['.js', '.wxml', '.json']) {
    if (!fs.existsSync(base + ext)) err('页面缺少文件：' + p + ext)
  }
  if (!fs.existsSync(base + '.wxss')) warn('页面没有样式文件：' + p + '.wxss')
  if (fs.existsSync(base + '.json')) readJSON(base + '.json')
}

/* ---------------- 3. tabBar ---------------- */
// 主包 tabBar 由主工程 tools/check-pages.js 与 smoke.js 校验；
// 工量本分包不再声明原生 tabBar，改用组件 module-tabs，故这里不再检查。

/* ---------------- 4. WXML 检查 ---------------- */
const wxmlFiles = walk(MP, '.wxml', [])
const BIND_RE = /\b(?:bind|catch|capture-bind|capture-catch)[:]?([a-zA-Z]+)\s*=\s*"([^"{}]+)"/g

for (const file of wxmlFiles) {
  checks++
  const src = fs.readFileSync(file, 'utf8')

  // 禁止的表达式
  const mustache = src.match(/\{\{[\s\S]*?\}\}/g) || []
  for (const expr of mustache) {
    if (expr.indexOf('?.') >= 0) err(rel(file) + ' 使用了可选链：' + expr.slice(0, 40))
    if (expr.indexOf('=>') >= 0) err(rel(file) + ' 使用了箭头函数：' + expr.slice(0, 40))
    if (expr.indexOf('??') >= 0) err(rel(file) + ' 使用了空值合并：' + expr.slice(0, 40))
    if (/\.(map|filter|forEach|reduce|slice|split|toFixed)\s*\(/.test(expr)) {
      err(rel(file) + ' 在模板中调用方法：' + expr.slice(0, 50))
    }
  }

  // HTML 标签
  const htmlTags = ['<div', '<span', '<p ', '<img', '<a ', '<ul', '<li']
  for (const tag of htmlTags) {
    if (src.indexOf(tag) >= 0) err(rel(file) + ' 使用了 HTML 标签：' + tag)
  }

  // 事件处理函数是否在 js 中存在
  const jsFile = file.replace(/\.wxml$/, '.js')
  if (fs.existsSync(jsFile)) {
    const js = fs.readFileSync(jsFile, 'utf8')
    let m
    BIND_RE.lastIndex = 0
    while ((m = BIND_RE.exec(src))) {
      const handler = m[2].trim()
      if (!handler) continue
      const re = new RegExp('(^|[^a-zA-Z0-9_])' + handler + '\\s*[:(]', 'm')
      if (!re.test(js)) {
        err(rel(file) + ' 绑定的事件处理函数不存在：' + handler)
      }
    }
  }

  // wx:for 是否带 wx:key
  const forMatches = src.match(/<[^>]*wx:for="[^"]*"[^>]*>/g) || []
  for (const tag of forMatches) {
    if (tag.indexOf('wx:key') < 0) warn(rel(file) + ' wx:for 缺少 wx:key：' + tag.slice(0, 60))
  }
}

/* ---------------- 5. WXSS 导入 ---------------- */
const wxssFiles = walk(MP, '.wxss', [])
for (const file of wxssFiles) {
  checks++
  const src = fs.readFileSync(file, 'utf8')
  const imports = src.match(/@import\s+"([^"]+)"/g) || []
  for (const line of imports) {
    const target = line.match(/"([^"]+)"/)[1]
    const resolved = path.resolve(path.dirname(file), target)
    if (!fs.existsSync(resolved)) err(rel(file) + ' 引用的样式不存在：' + target)
  }
  if (/background-image\s*:\s*url\(/.test(src)) {
    warn(rel(file) + ' 使用 background-image 引用图片，小程序中可能不生效')
  }
}

/* ---------------- 6. JS 引用检查 ---------------- */
const jsFiles = walk(MP, '.js', [])
for (const file of jsFiles) {
  checks++
  const src = fs.readFileSync(file, 'utf8')
  const requires = src.match(/require\((['"])(.*?)\1\)/g) || []
  for (const line of requires) {
    const target = line.match(/require\((['"])(.*?)\1\)/)[2]
    if (target.charAt(0) !== '.') continue
    let resolved = path.resolve(path.dirname(file), target)
    if (!resolved.endsWith('.js')) resolved += '.js'
    if (!fs.existsSync(resolved)) err(rel(file) + ' 引用模块不存在：' + target)
  }
}

/* ---------------- 7. 禁止的全局对象 ---------------- */
for (const file of jsFiles) {
  const src = fs.readFileSync(file, 'utf8')
  const banned = [
    [/(^|[^.\w])localStorage\s*[.\[]/, 'localStorage'],
    [/(^|[^.\w])document\s*\./, 'document'],
    [/(^|[^.\w])window\s*\./, 'window'],
    [/(^|[^.\w])fetch\s*\(/, 'fetch']
  ]
  for (const pair of banned) {
    if (pair[0].test(src)) err(rel(file) + ' 使用了浏览器 API：' + pair[1])
  }
}

/* ---------------- 6.5 分包路由检查 ---------------- */
// 工量本最初是独立小程序，页面路径都是 /pages/xxx；搬进 packages/worklog 分包后
// 必须带 /packages/worklog 前缀。manage.wxml 曾漏改 8 处，表现为管理页所有入口
// 点击无反应；这里静态拦住同类回归。
const MAIN_ROUTES = ['/pages/launcher/launcher', '/pages/profile/profile']
function checkRoute(file, url) {
  if (!url || url.charAt(0) !== '/') return
  if (url.indexOf('/packages/worklog/') === 0) return
  if (MAIN_ROUTES.indexOf(url.split('?')[0]) >= 0) return
  err(rel(file) + ' 分包内跳转路径不正确：' + url)
}
for (const file of wxmlFiles) {
  const src = fs.readFileSync(file, 'utf8')
  const re = /data-[a-z-]*url\s*=\s*"([^"]+)"/g
  let m
  while ((m = re.exec(src))) checkRoute(file, m[1])
}
for (const file of jsFiles) {
  const src = fs.readFileSync(file, 'utf8')
  const re = /url\s*:\s*['"]([^'"]+)['"]/g
  let m
  while ((m = re.exec(src))) checkRoute(file, m[1])
}

/* ---------------- 6.6 1.3 功能护栏 ---------------- */
// 示例数据 / 操作日志 / 使用说明 / Excel 入口；内部无版本展示。
// 示例数据已从「管理」搬到「数据管理 → 其他」，且必须是「其他」栏的第一个入口。
const manageWxml = fs.readFileSync(path.join(MP, 'pages/manage/manage.wxml'), 'utf8')
const dmDemoJs = fs.readFileSync(path.join(MP, 'pages/data-management/data-management.js'), 'utf8')
const dmDemoWxml = fs.readFileSync(path.join(MP, 'pages/data-management/data-management.wxml'), 'utf8')
if (!/onLoadDemo\s*\(/.test(dmDemoJs) || dmDemoWxml.indexOf('bindtap="onLoadDemo"') < 0) {
  err('数据管理页缺少载入示例数据入口')
}
if (!/demoData\.describe/.test(dmDemoJs) || !/demoData\.apply/.test(dmDemoJs)) {
  err('载入示例数据未走二次确认与写入服务')
}
const demoAt = dmDemoWxml.indexOf('bindtap="onLoadDemo"')
const recycleAt = dmDemoWxml.indexOf('bindtap="onRecycleBin"')
if (demoAt < 0 || recycleAt < 0 || demoAt > recycleAt) {
  err('载入示例数据没有排在「其他」栏第一个')
}
if (manageWxml.indexOf('bindtap="loadDemo"') >= 0) {
  err('管理页仍保留载入示例数据入口（入口应只在数据管理）')
}
if (manageWxml.indexOf('bindtap="goOpLog"') < 0 || manageWxml.indexOf('bindtap="goGuide"') < 0) {
  err('管理页缺少操作日志 / 使用说明入口')
}
// 「数据与账本」分组已取消：账本管理 / 数据管理 / 操作日志并入「应用」并排在最前
if (manageWxml.indexOf('数据与账本') >= 0) err('管理页仍有「数据与账本」分组')
const appAt = manageWxml.indexOf('section-title">应用')
if (appAt < 0) err('管理页缺少「应用」分组')
;['pages/books/books', 'pages/data-management/data-management', 'goOpLog',
  'pages/settings/settings', 'goGuide'].forEach(function (marker, i, arr) {
  const at = manageWxml.indexOf(marker)
  if (at < 0 || at < appAt) {
    err('管理页「应用」分组缺少入口：' + marker)
    return
  }
  if (i > 0 && at < manageWxml.indexOf(arr[i - 1])) {
    err('管理页「应用」分组顺序不对：' + marker + ' 应排在 ' + arr[i - 1] + ' 之后')
  }
})
if (/工量本\s*V\d|版本\s*\{\{version\}\}/.test(manageWxml)) {
  err('管理页底部仍有版本号文案')
}
const settingsWxml = fs.readFileSync(path.join(MP, 'pages/settings/settings.wxml'), 'utf8')
if (/版本\s*\{\{version\}\}|V\d+\.\d+/.test(settingsWxml)) {
  err('应用设置页仍有版本号展示')
}
// 分包 require 主包 op-log：路径必须是 ../../../../utils/op-log（4 级）
const opLogUsers = ['pages/manage/manage.js', 'pages/data-management/data-management.js',
  'pages/import-preview/import-preview.js', 'pages/op-log/op-log.js']
opLogUsers.forEach(function (f) {
  const src = fs.readFileSync(path.join(MP, f), 'utf8')
  // 只有真正用到日志的页面才要求路径正确，避免为了过校验而保留无用引用
  if (!/LOG\.(add|clear|list)\(/.test(src)) return
  if (src.indexOf("require('../../../../utils/op-log')") < 0) {
    err(rel(path.join(MP, f)) + ' 引用操作日志路径不对')
  }
})
if (!fs.existsSync(path.join(MP, 'services/demoData.js'))) err('缺少示例数据服务')
if (!fs.existsSync(path.join(MP, 'pages/guide/guide.js'))) err('缺少使用说明页')

/* ---------------- 6.7 账本状态护栏 ---------------- */
// 工量本页面只能「补空位」，不许写死 mark('worklog') 之外的账本，
// 也不许把用户从「我的」直接 switchTab 到简账本的业务 tab（那等于替用户切换）。
const homeJs = fs.readFileSync(path.join(MP, 'pages/home/home.js'), 'utf8')
if (homeJs.indexOf("markIfEmpty('worklog')") < 0) err('工量本首页缺少账本状态兜底 markIfEmpty')
const navJs = fs.readFileSync(path.join(MP, 'utils/moduleNav.js'), 'utf8')
if (/switchTab\(\{\s*url:\s*['"]\/pages\/(?!profile)/.test(navJs)) {
  err('moduleNav 仍在 switchTab 到简账本的业务 tab')
}
// 分包里任何页面都不许直接改写账本状态为 ledger
fs.readdirSync(path.join(MP, 'pages')).forEach(function (dir) {
  const f = path.join(MP, 'pages', dir, dir + '.js')
  if (!fs.existsSync(f)) return
  const src = fs.readFileSync(f, 'utf8')
  if (/app-modes'\)\.mark\('ledger'\)/.test(src)) err(rel(f) + ' 改写了账本状态为 ledger')
})

/* ---------------- 6.8 统计以人员为主 ---------------- */
// 工量本是「谁干了多少活」的账本：默认维度必须是员工，标签只作辅助维度。
const statsJs = fs.readFileSync(path.join(MP, 'pages/statistics/statistics.js'), 'utf8')
const statsWxml = fs.readFileSync(path.join(MP, 'pages/statistics/statistics.wxml'), 'utf8')
if (statsJs.indexOf('dimension: statsService.DEFAULT_DIMENSION') < 0) {
  err('统计页默认维度必须取 statsService.DEFAULT_DIMENSION（员工）')
}
if (/dimension:\s*'overview'/.test(statsJs + statsWxml)) {
  err('统计页仍把综合（标签分布）当默认维度')
}
if (statsWxml.indexOf('标签分布') >= 0) {
  err('统计页仍有「标签分布」标题')
}
if (statsWxml.indexOf('{{result.title}}') < 0) {
  err('统计页分组标题必须跟随当前维度')
}
if (statsWxml.indexOf('group-bar') < 0) {
  err('统计页缺少占比条')
}
const statsServiceJs = fs.readFileSync(path.join(MP, 'services/statsService.js'), 'utf8')
if (!/DIMENSIONS\s*=\s*\[\s*\{\s*key:\s*'employee'/.test(statsServiceJs)) {
  err('统计维度必须把员工排在第一位')
}
if (!/DEFAULT_DIMENSION\s*=\s*'employee'/.test(statsServiceJs)) {
  err('统计默认维度必须是 employee')
}
// 备注维度 + 统计方式下拉：新增的分组口径与切换入口不能被回退
if (!/\{\s*key:\s*'remark'/.test(statsServiceJs)) {
  err('统计维度缺少备注（remark）')
}
if (!/DIM_TITLES[\s\S]{0,300}remark:\s*'按备注统计'/.test(statsServiceJs)) {
  err('备注维度缺少「按备注统计」标题')
}
if (!/onDimPickerToggle|onDimPickerSelect/.test(statsJs)) {
  err('统计页缺少统计方式下拉切换入口')
}
if (statsWxml.indexOf('dim-dropdown') < 0) {
  err('统计页缺少统计方式下拉模板')
}

/* ---------------- 6.9 备份 / 占用 / 清除 护栏 ---------------- */
// 备份默认 Excel，JSON / CSV 只能作为备用入口
const dmJs = fs.readFileSync(path.join(MP, 'pages/data-management/data-management.js'), 'utf8')
const dmWxml = fs.readFileSync(path.join(MP, 'pages/data-management/data-management.wxml'), 'utf8')
;['onBackupAll', 'onBackupJson', 'onRestoreExcel', 'onRestoreJson',
  'onExportRecordsCsv', 'onStorageInfo', 'onWipeAll', 'wipeStep2', 'wipeStep3', 'doWipe'].forEach(function (fn) {
  if (dmJs.indexOf(fn) < 0) err('数据管理页缺少 ' + fn + '()')
})
if (dmWxml.indexOf('清除本地所有数据') < 0) err('数据管理页缺少「清除本地所有数据」入口')
if (dmWxml.indexOf('备份为 Excel') < 0) err('数据管理页备份入口应以 Excel 为主')
if (dmWxml.indexOf('从 Excel 备份恢复') < 0) err('数据管理页恢复入口应以 Excel 为主')
if (dmWxml.indexOf('本地文件占用') < 0) err('数据管理页缺少本地文件占用入口')
// 三次确认：三个不同的确认文案都在 JS 里
;['我已知晓|我已备份', '再确认一次', '最后确认'].forEach(function (word) {
  const parts = word.split('|')
  if (!parts.some(function (p) { return dmJs.indexOf(p) >= 0 })) {
    err('清除数据缺少确认关卡：' + word)
  }
})
// 清除必须真的删目录 + 清缓存，且不做快照
if (dmJs.indexOf('wipeAll') < 0) err('清除数据未调用 db.wipeAll')
if (/snapshotBefore[\s\S]{0,40}wipe/.test(dmJs)) err('清除数据不应先做快照')

const backupServiceJs = fs.readFileSync(path.join(MP, 'services/backupService.js'), 'utf8')
if (backupServiceJs.indexOf('function exportBackupExcel') < 0) err('备份服务缺少 Excel 备份')
if (!/listBackups[\s\S]{0,400}\.\(json\|xlsx\)/.test(backupServiceJs)) err('备份列表必须同时识别 .json 与 .xlsx')
if (!fs.existsSync(path.join(MP, 'services/backupExcel.js'))) err('缺少 Excel 备份服务')
if (!fs.existsSync(path.join(MP, 'services/storageReport.js'))) err('缺少本地占用报表服务')

// 统计导出必须带「记录明细」表
const exportJs = fs.readFileSync(path.join(MP, 'services/exportService.js'), 'utf8')
if (!/DETAIL_SHEET\s*=\s*'记录明细'/.test(exportJs)) err('统计导出缺少记录明细表')
if (!/name:\s*DETAIL_SHEET/.test(exportJs)) err('统计导出未把明细表写进工作簿')
const statsPageJs = fs.readFileSync(path.join(MP, 'pages/statistics/statistics.js'), 'utf8')
if (!/statsService\.query\(/.test(statsPageJs)) err('统计页导出未取筛选命中的原始记录')

// 悬浮按钮：带 tab 的页面必须抬到 tab 之上，否则会被遮挡
const globalWxss = fs.readFileSync(path.join(MP, 'styles/global.wxss'), 'utf8')
if (globalWxss.indexOf('.fab-above-tabs') < 0) err('全局样式缺少 .fab-above-tabs')
if (!/\.fab-above-tabs\s*\{[^}]*bottom:\s*calc\(1[0-9]{2}rpx/.test(globalWxss)) {
  err('.fab-above-tabs 的 bottom 必须让开 112rpx 的 tab 高度')
}
;['records', 'statistics'].forEach(function (p) {
  const wxml = fs.readFileSync(path.join(MP, 'pages', p, p + '.wxml'), 'utf8')
  if (!/class="fab fab-above-tabs"/.test(wxml)) err('pages/' + p + ' 的悬浮按钮未抬到 tab 之上')
})

/* ---------------- 6.10 Excel 导入两种落点 护栏 ---------------- */
// 导入必须能选「添加到当前账本」或「新建账本」，且两种落点的实现都要在
const importServiceJs = fs.readFileSync(path.join(MP, 'services/importService.js'), 'utf8')
if (importServiceJs.indexOf('function commitToNewBook') < 0) err('导入服务缺少「新建账本」导入')
if (!/mode\s*===\s*'newBook'/.test(importServiceJs)) err('导入分析未支持 newBook 模式')
if (importServiceJs.indexOf('function uniqueBookName') < 0) err('新建账本未处理重名')
const previewWxml2 = fs.readFileSync(path.join(MP, 'pages/import-preview/import-preview.wxml'), 'utf8')
const previewJs = fs.readFileSync(path.join(MP, 'pages/import-preview/import-preview.js'), 'utf8')
if (previewWxml2.indexOf('data-mode="merge"') < 0 || previewWxml2.indexOf('data-mode="newBook"') < 0) {
  err('导入预览页缺少「添加到当前账本 / 新建账本」选择')
}
if (previewWxml2.indexOf('commitLabel') < 0) err('导入预览页按钮未跟随导入方式')
if (previewJs.indexOf('commitToNewBook') < 0) err('导入预览页未接「新建账本」落点')

/* ---------------- 6.11 操作日志：14 天保留 + 增删改查全覆盖 ---------------- */
// 保留期改成「最近 14 天」，不再按条数截断；过期条目要从本机存储真正删掉
const opLogLib = fs.readFileSync(path.join(__dirname, '..', '..', 'utils', 'op-log.js'), 'utf8')
if (!/RETAIN_DAYS\s*=\s*14\b/.test(opLogLib)) err('操作日志保留期必须为 14 天')
if (/const MAX\s*=\s*50\b/.test(opLogLib)) err('操作日志不应再按条数截断')
if (opLogLib.indexOf('function purgeExpired') < 0) err('操作日志缺少 purgeExpired()')
if (opLogLib.indexOf('writeRaw(key, aliveList)') < 0) err('操作日志读取时未把过期条目写回本地')

// 增删改：数据层每个写操作都要落日志
const AUDIT_SPOTS = [
  ['services/recordService.js', ['新增记录', '修改记录', '删除记录', '恢复记录', '彻底删除记录']],
  ['repositories/employeeRepo.js', ['新增员工', '修改员工', '删除员工']],
  ['repositories/projectRepo.js', ['新增项目', '修改项目', '删除项目']],
  ['repositories/unitRepo.js', ['新增单位', '修改单位', '删除单位']],
  ['repositories/workTypeRepo.js', ['新增标签', '修改标签', '删除标签']]
]
AUDIT_SPOTS.forEach(function (pair) {
  const src = fs.readFileSync(path.join(MP, pair[0]), 'utf8')
  pair[1].forEach(function (word) {
    if (src.indexOf(word) < 0) err(pair[0] + ' 未把「' + word + '」写入操作日志')
  })
})

// 查：查看详情、关键词搜索
const detailPageJs = fs.readFileSync(path.join(MP, 'pages/record-detail/record-detail.js'), 'utf8')
if (detailPageJs.indexOf('查看记录') < 0) err('查看记录详情未写入操作日志')
const recordsPageJs = fs.readFileSync(path.join(MP, 'pages/records/records.js'), 'utf8')
if (recordsPageJs.indexOf('查询记录') < 0) err('关键词查询未写入操作日志')

/* ---------------- 输出 ---------------- */
console.log('检查文件/表达式：' + checks)
if (warnings.length) {
  console.log('\n警告（' + warnings.length + '）：')
  warnings.forEach(function (w) { console.log('  ! ' + w) })
}
if (errors.length) {
  console.log('\n错误（' + errors.length + '）：')
  errors.forEach(function (e) { console.log('  x ' + e) })
  process.exit(1)
}
console.log('\n静态校验全部通过')
