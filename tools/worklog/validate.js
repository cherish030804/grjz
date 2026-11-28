/**
 * 工程静态校验：页面完整性、JSON 合法性、WXML 限制、事件绑定、样式引用
 * 运行：node tests/validate.js
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const MP = path.join(ROOT, 'miniprogram')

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
const appJson = readJSON(path.join(MP, 'app.json'))
if (appJson) {
  if (!appJson.pages || !appJson.pages.length) err('app.json pages 为空')
  if (!appJson.lazyCodeLoading) err('app.json 缺少 lazyCodeLoading')
  if (appJson.sitemapLocation && !fs.existsSync(path.join(MP, appJson.sitemapLocation))) {
    err('sitemap 文件不存在：' + appJson.sitemapLocation)
  }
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
if (appJson && appJson.tabBar && appJson.tabBar.list) {
  const seen = {}
  for (const item of appJson.tabBar.list) {
    if (pages.indexOf(item.pagePath) < 0) err('tabBar 页面未在 pages 中声明：' + item.pagePath)
    if (seen[item.pagePath]) err('tabBar 页面重复：' + item.pagePath)
    seen[item.pagePath] = true
    for (const key of ['iconPath', 'selectedIconPath']) {
      if (item[key] && !fs.existsSync(path.join(MP, item[key]))) {
        err('tabBar 图标不存在：' + item[key])
      }
    }
  }
}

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
