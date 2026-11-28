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
