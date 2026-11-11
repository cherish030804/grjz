# 分厘 · 个人记账小程序

> 原生微信小程序 · 纯本地存储 · 无账号、无后端、无云同步 · **v1.1.0（上线提审基准）**

一个打开就能记一笔的个人账本。支持分类、标签、账户、备注、月度预算与多维统计；账单、分类、标签、账户、预算全部保存在**用户设备本地的微信 Storage** 中，不上传服务器、不跨设备同步。截图识别默认走本地文字解析，可选接入自定义 HTTPS 识别服务。

- 仓库：`https://github.com/cherish030804/grjz`（私有）
- 工程品牌名：**分厘**；微信公众平台后台的小程序名称为**简易分账记账**。文档、备案材料、提审说明涉及名称时以后台名称为准。
- AppID：`touristappid`，基础库 `3.18.0`，编译类型 `miniprogram`，`miniprogramRoot: ./`

---

## 目录

1. [项目简介](#1-项目简介)
2. [功能总览](#2-功能总览)
3. [快速开始](#3-快速开始)
4. [架构设计](#4-架构设计)
5. [数据模型](#5-数据模型)
6. [核心模块 API](#6-核心模块-api)
7. [页面详解](#7-页面详解)
8. [截图识别（OCR）](#8-截图识别ocr)
9. [设计系统](#9-设计系统)
10. [数据备份与隐私](#10-数据备份与隐私)
11. [构建、测试与发布](#11-构建测试与发布)
12. [版本管理与协作](#12-版本管理与协作)
13. [后续规划](#13-后续规划)
14. [已知限制与常见问题](#14-已知限制与常见问题)

---

## 1. 项目简介

### 设计原则

| 原则 | 具体做法 |
|---|---|
| 本地优先 | 全部业务数据写入 `wx.setStorageSync`，无登录、无 openid、无数据库 |
| 不制造黑箱 | 展示字段由 `utils/analytics.js` 预先算好，WXML 里不写函数调用与复杂表达式 |
| 金额零误差 | 所有金额以**「分」为单位的整数**存储与计算，展示时才格式化为元 |
| 演示数据可控 | 首次启动只写默认分类/标签/账户，示例流水必须由用户主动点「载入示例」才会写入 |
| 无隐式联网 | 全工程唯一网络请求在 `pages/ocr/ocr.js`，且仅当用户自行配置了识别端点才触发 |

### 版本定位

v1.1.0 是**当前上线提审基准版本**（v1.0.0 为历史首版基线），包含 11 个页面、完整的记账—查看—统计—管理闭环、一套可复用的 WXSS 设计系统，以及 Excel 导入导出备份能力。它**不包含**真实云端 OCR、账号体系、云同步、支付、社交或内容发布能力——数据仍只存本机 Storage，唯一网络请求仅在有自定义识别端点时才触发。

`v1.1.0` 与 `v1.0.0` 的差异（按落地顺序）：账单页的**统一筛选弹层**（时间 / 账户来源 / 分类 / 标签 / 收支类型 / 备注，默认本月）、按筛选结果统计的标签收支面板、「清空全部数据」的自定义密码保护、保存与编辑前的**信息核对弹层**、首页的**账户／备注常驻首屏 + 数字键盘缩小**，以及**分类 5 列多行网格 + 拖动排序**（首页长按图标或点「排序」、分类管理页点「拖动排序」均可调整，松手即保存；管理页可「恢复智能排序」）。

后续又补上三块：**标签全链路管理**（记账页标签弹层可直接新增/删除并跳转标签管理页，标签管理页行内 × 可删；三处标签统一按「最近使用」排序）、**截图识别备注改为「付款对象 + 交易单号」**（如 `拼多多 450000054620261111413599748`），以及**安卓原生输入框文字/数字错位的彻底修复**——根因是 fixed 弹层/页面遇上微信默认的 `adjust-position` 上推，只有原生 input 的文字层跟着移动，被画到上一行 label 上；现在全站输入框统一关闭 `adjust-position`，由 `utils/keyboard.js` 按键盘高度抬起弹层，并去掉会干扰原生渲染的 transform 动画、大 line-height 与 tnum 字形开关。

再往下把**标签拆成支出 / 收入两套独立内容**：标签新增 `type` 字段，两套各有默认标签、各自的增删改名与使用情况，互不共用；记账页按当前收支类型只显示对应一套，切换时自动清空另一套的已选标签，账单筛选按「仅支出 / 仅收入」收窄候选，标签管理页用顶部切换管理两套。两套**共用完全相同的规则**（最近使用优先、本套内重名校验、删除时从账单摘除但保留账单）。旧版本没有 `type` 的标签会在启动时按账单引用自动迁移，两边都用过的会拆成两个并改挂收入账单；用户主动删空某一套不会被自动补回。这些改动都只在本地完成，不改变「数据仅存本机、无账号、无 UGC、无新增联网」的合规口径，也不改动账单数据结构。

最新一轮做了两件事：**标签弹层重做**（两段小字说明收进标题旁的 `?`，常驻的新增输入行收进右上角 `＋` 点开才出现，删除改成**长按标签**确认，chip 加大到 64rpx，弹层只剩标题、标签、可选输入行和底部「完成」），以及**「我的」页的 Excel 备份与恢复**——按近 3 / 6 / 12 个月或全部导出 `.xlsx`（两页：账单 + 字段说明），可通过微信发送到「文件传输助手」保存；换手机后用「导入 Excel」从聊天里选回该文件，按表头映射、自动补建缺失的分类 / 标签 / 账户，并在预览里给出「可导入 / 重复跳过 / 无效行」后追加写入。xlsx 的读写是自己实现的（`utils/zip.js` + `utils/inflate.js` + `utils/xlsx.js`），因为小程序运行时没有 zlib；导出用 store 不压缩，导入同时支持 Excel / WPS 保存后的 deflate 压缩。整个过程仍然**不联网**。

---

## 2. 功能总览

### 页面清单

`app.json` 注册 11 个页面，其中 4 个为底部 Tab。

| 页面 | 路径 | 类型 | 定位 |
|---|---|---|---|
| 记账 | `pages/index/index` | Tab | 账户与备注常驻首屏、缩小版自绘键盘、分类多行网格与拖动排序、保存前信息核对弹层，支持编辑与 OCR 草稿回填 |
| 账单 | `pages/bills/bills` | Tab | 统一筛选（时间／账户／分类／标签／备注／收支类型，默认本月）、标签收支、左滑编辑/删除 |
| 统计 | `pages/stats/stats` | Tab | 周/月/自定义区间分析、图表与三维下钻 |
| 我的 | `pages/mine/mine` | Tab | 数据总览、设置入口、Excel 与 JSON 备份 / 恢复 |
| 截图识别 | `pages/ocr/ocr` | 普通页 | 把截图文字/粘贴文字解析成记账草稿 |
| 明细下钻 | `pages/ledger/ledger` | 普通页 | 承接统计下钻的只读明细列表 |
| 账户管理 | `pages/accounts/accounts` | 普通页 | 账户 CRUD、初始余额、默认账户 |
| 分类管理 | `pages/categories/categories` | 普通页 | 分类 CRUD、图标、分类预算、拖动排序与恢复智能排序 |
| 标签管理 | `pages/tags/tags` | 普通页 | 支出 / 收入两套标签的切换与增删改、各自的最近使用排序与使用情况统计 |
| 预算设置 | `pages/budget/budget` | 普通页 | 按月设置总预算与分类预算 |
| 关于 | `pages/about/about` | 普通页 | 静态说明：做什么、不做什么、数据存在哪 |

### 核心能力

- **录入**：缩小版 12 键自绘键盘（0–9、小数点、退格；键高 54rpx、字号 34rpx），限 2 位小数 / 9 位长度；退格单击删一位、长按清空；支出/收入切换；**账户以横向 chip 常驻、点一下即切换，备注以输入框常驻、打开页面就能打字**（聚焦时数字键盘让位给微信输入法，点「完成」或输入框外任意处自动切回）；标签多选与日期时间保留底部弹层；分类改为 **5 列自适应多行网格**（默认两行 10 个，超过可点「展开其余」），常规机型整页一屏无需上下滚动；保存后保留分类与账户方便连续记账。
- **查看**：按日分组流水，今日/昨日标签、当日收支小计；关键词、月份、账户筛选；左滑露出编辑与删除。
- **分析**：收支结余汇总、预算执行进度、支出分类环形图（canvas 2d，失败降级为色块）、每日趋势柱状图（最多 62 天）、标签云、账户收支条；分类/标签/账户三个下钻入口。
- **管理**：账户、分类、标签的完整增删改，记账页标签弹层里点 `＋` 可直接新增、长按标签可直接删除；删除前校验是否被账单引用，被引用时拒绝并给出提示；标签从账单中摘除时保留账单本身。**支出与收入各有独立的一套标签**，两套都按**最近使用**排序，且共用同一套增删、改名、重名校验规则；记账页、账单筛选、标签管理页三处的归属与顺序完全一致。
- **预算**：按月独立设置总额与逐分类额度，实时预览进度与超支变色；80% 转琥珀色、100% 以上标为超支。
- **数据**：一键导出整本账本为 JSON（经系统剪贴板）、从 JSON 恢复、清空全部、载入示例账本。

---

## 3. 快速开始

### 环境要求

| 工具 | 用途 | 说明 |
|---|---|---|
| 微信开发者工具 | 导入、模拟器、真机预览、上传 | 基础库 3.18.0+，需使用正式 AppID（游客 AppID 无法导入项目） |
| Node.js 18+ | 跑冒烟测试、重新生成 Tab 图标 | 工程无 npm 依赖，无需 `npm install` |
| Git | 版本管理 | 可选 |

### 导入与运行

1. 打开微信开发者工具 →「导入项目」，目录选择本仓库根目录。
2. AppID 填 `touristappid`；编译类型选「小程序」，后端服务选「不使用云服务」。
3. 点击编译，模拟器应直接落在「记账」Tab。首次启动 `app.js` 的 `onLaunch` 会调用 `store.init()` 写入默认分类、标签、账户与空账本，并注册键盘高度广播。
4. 想看有数据的效果：进入「账单 / 统计 / 我的」任一页，点「载入示例」。示例数据由 `utils/demo.js` 用固定种子生成近 62 天流水、近 3 个月工资与一组预算，**会覆盖现有账本**，已有数据时会先弹确认。
5. 真机预览重点验证：相册/拍照选图、剪贴板粘贴解析、保存后杀掉小程序重开数据是否还在。

`project.private.config.json` 是开发者工具的本机配置（含 `urlCheck: false` 等调试项），已被 `.gitignore` 排除，导入后由工具自行生成，不需要手动同步。

### 本地自检

```bash
# 冒烟测试：用 wx 桩件挂载全部 11 个页面并跑主要交互（含 Excel 导入导出往返）
node tools/smoke.js
# 预期输出：SMOKE: PASS (11 pages)

# 静态校验：11 个页面的 WXML 标签配对、事件处理函数是否存在
node tools/check-pages.js

# 重新生成 8 张 Tab 图标（会覆盖 assets/tab/*.png）
node tools/gen-icons.js
```

冒烟测试覆盖：记账键盘与保存、首页账户 chip 与备注输入／键盘自动切换、账单筛选与左滑、统计模式切换与三维下钻、「我的」数据动作、账户/分类/标签 CRUD、预算保存、OCR 解析并预填（`38.50` 元 → `3850` 分）、付款对象＋交易单号组合备注、清空密码保护、保存前核对、分类多行网格与两处拖动排序及持久化、标签最近使用排序与两处增删、**支出/收入两套标签的隔离、同名跨套、切换清理、筛选收窄与旧数据迁移拆分**、键盘抬升与弹层/输入框样式的静态回归校验（会逐个检查每个 `<input>` 都关掉了 `adjust-position`）。Excel 部分单独覆盖：`inflateRaw` 与 Node `zlib` 在 3 档压缩等级 × 5 组样本上逐字节一致、xlsx 中文/emoji/引号往返、按时间段筛选的行数、导出文件的表头与说明页、导入的行数/重复/无效行统计、新分类/标签/账户的补建与挂接、再次导入全部判重，以及标签弹层新结构的静态守卫（有 `＋`、有长按删除、输入行默认隐藏、不许再出现小字说明）。

### 目录结构

```
grjz/
├── app.js                 启动入口，onLaunch 调 store.init() 与键盘高度广播
├── app.json               11 页注册、window、4 个 Tab、lazyCodeLoading
├── app.wxss               全局设计系统（CSS 变量 + 可复用类）
├── sitemap.json           允许全站索引
├── project.config.json    项目配置、AppID、packOptions.ignore
├── pages/                 11 个页面，每个 js/json/wxml/wxss 四件套
│   ├── index/  bills/  stats/  mine/     4 个 Tab
│   ├── ocr/  ledger/                     识别与明细下钻
│   ├── accounts/  categories/  tags/  budget/   管理页
│   └── about/                            静态说明
├── utils/
│   ├── store.js           本地 Storage 数据层（CRUD、导入导出、重置）
│   ├── reorder.js         分类/标签排序策略与拖动命中/换位的纯函数
│   ├── keyboard.js        键盘高度广播、弹层抬升、Page 适配注入
│   ├── excel-bills.js     账单 ⇄ Excel 的字段映射、导出范围、导入校验与判重
│   ├── xlsx.js            xlsx 生成与解析（inlineStr / sharedStrings / 日期序列号）
│   ├── zip.js             zip 读写（写 store、读 store + deflate）与 CRC32
│   ├── inflate.js         纯 JS 的 raw DEFLATE 解压
│   ├── analytics.js       聚合、筛选、分组、预算进度
│   ├── format.js          日期与金额格式化
│   ├── ocr-parse.js       账单文字 → 记账草稿的正则解析
│   └── demo.js            示例账本生成器
├── tools/
│   ├── smoke.js           wx 桩件冒烟测试
│   ├── check-pages.js     WXML 标签配对与事件绑定静态校验
│   └── gen-icons.js       生成 Tab 几何图标 PNG
├── assets/tab/            8 张 PNG（普通/选中各 4 张）
└── .workbuddy/            项目日志与元数据（不进小程序代码包）
```

`project.config.json` 的 `packOptions.ignore` 排除了 `.git`、`.gitignore`、`README.md`、`.workbuddy/`、`.taste-skill/`、`tools/`，这些内容不会被打进上传代码包。`utils/` 里的四个 Excel 相关模块会进包，合计约 30 KB 源码。

---

## 4. 架构设计

### 三层结构

```
pages/*.js  ──调用──▶  utils/*.js（纯函数）  ──读写──▶  wx API
    │                        │                        ├─ Storage
    ├─ setData 渲染          ├─ 不依赖 wx 环境也可测    ├─ USER_DATA_PATH
    └─ 事件 / 生命周期       └─ 返回可直接渲染的字段    ├─ Clipboard
                                                      └─ request（仅可选 OCR）
```

`utils/` 全部为 CommonJS 模块，对 `wx` 做了存在性判断（`store.js` 的 `hasWx()`），因此可以在 Node 里用桩件直接跑，这也是 `tools/smoke.js` 能覆盖 11 个页面的原因。

### 数据边界

| 数据 | 落点 | 是否离开设备 |
|---|---|---|
| 账单、分类、标签、账户、预算、meta | `wx.setStorageSync` | 否 |
| 支付截图 | `wx.env.USER_DATA_PATH/ocr_<时间戳>.jpg`，账单里只存本地路径 | 否 |
| JSON 备份 | `wx.setClipboardData` → 系统剪贴板 | 经剪贴板由用户自行带走，不走网络 |
| Excel 导出 | `wx.env.USER_DATA_PATH/分厘账单_*.xlsx` | 生成在本机；只有用户主动「发送到聊天」时才会经微信文件消息带出 |
| Excel 导入 | 读 `wx.chooseMessageFile` 选中的聊天文件 | 否，解析全在本机完成 |
| OCR 请求 | `wx.request` POST 用户自配的 HTTPS 端点 | **仅当配置了 `ocr_endpoint` 时才上传图片 base64** |

### 金额约定

- 存储、计算、预算、统计一律用整数「分」；`format.yuanToFen()` 负责输入转换，`format.money()` / `signedMoney()` 负责展示。
- `addBill()` 对金额做 `Math.round()`，避免浮点累加误差。
- 示例：`38.50` 元 → `3850` 分 → 展示 `38.50`，收入显示为 `+38.50`、支出为 `-38.50`。

### 页面渲染约定

`analytics.decorate()` 把账单补齐 `icon`、`categoryName`、`tagNames`、`tagsText`、`accountName`、`amountText`、`timeText`、`isIncome` 等展示字段；`groupByDay()`、`byCategory()` 等把金额与百分比预先格式化成文本。WXML 只做数据绑定，不放逻辑函数。

**真机输入约定（勿回退）**：这是真机上「编辑分类时名称旁冒出一个 emoji、备注变成乱码、数字乱跳」的根因，整条链路都不能拆。

1. **键盘上推**：页面与底部弹层都是 `position: fixed`，微信默认 `adjust-position=true` 会在键盘弹起时上推页面，但 fixed 层不动，只有原生 `input` 的文字层跟着上移，于是聚焦框里的字被画到上一行 label 上。全站 `<input>` / `<textarea>` 一律 `adjust-position="{{false}}"` + `bindkeyboardheightchange="onKeyboardHeightChange"`；`app.js` 用 `wx.onKeyboardHeightChange` 兜底广播，页面由 `Page(KB.withKeyboard({...}))` 注入 `keyboardHeight` / `sheetMaxHeight`。含输入框的 `.sheet` 用 `style="bottom:{{keyboardHeight}}px;max-height:{{sheetMaxHeight}}"` 抬到键盘上方，页面级可滚容器留等高的 `padding-bottom`。
2. **祖先变换**：`.sheet` 不加任何 `transform` / 位移动画（带 `fill-mode: both` 的动画会长期保留 transform，安卓原生文字层不跟随）。
3. **字体与字形**：全局 `input/textarea` 显式给系统字体栈（不能用 `font-family: inherit`，部分安卓回退到衬线字体）；单行 input **不设 `line-height`**，只给固定 `height` + 左右 padding；`.num` 不启用 `tnum` / `tabular-nums` / 负字距，避免长串数字（交易单号）变形挤连。

`tools/smoke.js` 有逐文件静态回归校验：任何输入框漏配 `adjust-position=false`、任何含输入框的弹层漏配抬升样式、或上述 CSS 被改回去，测试会直接失败。

---

## 5. 数据模型

### Storage key

全部以 `fenli.v1.` 为前缀，定义在 `utils/store.js` 的 `K` 常量中。微信 Storage 按「同一微信用户 + 同一小程序」隔离，单个 key 上限 1 MB、总上限约 10 MB。

| Key | 内容 |
|---|---|
| `fenli.v1.bills` | 账单数组 |
| `fenli.v1.categories` | 分类数组（支出 + 收入） |
| `fenli.v1.tags` | 标签数组 |
| `fenli.v1.accounts` | 账户数组 |
| `fenli.v1.budgets` | 按月预算数组 |
| `fenli.v1.meta` | `initialized`、`version`、`created_at`，以及 `default_account`、`ocr_endpoint` |

### 账单对象

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | `bill_` + 时间戳 36 进制 + 随机串 |
| `type` | string | `expense` / `income` |
| `amount` | number | **整数分** |
| `category_id` | string | 关联分类 id |
| `tags` | string[] | 标签 id 数组，可多选 |
| `date` | string | `YYYY-MM-DD` |
| `time` | string | 完整时间戳 `YYYY-MM-DD HH:mm:ss` |
| `note` | string | 备注 / 商户名 |
| `account_id` | string | 关联账户 id |
| `source` | string | `manual` / `ocr` 等 |
| `screenshot_path` | string | 本地图片路径，无截图时为空串 |
| `created_at` / `updated_at` | string | 创建与更新时间 |

### 其他实体

- **分类**：`id`、`name`、`type`、`icon`（emoji）、`sort`、`budget`、`is_default`、`created_at`。
- **标签**：`id`、`name`、`type`（`expense` / `income`）、`use_count` 与 `last_used_at`（均由 `syncTagCounts()` 从账单实时回算，`last_used_at` 取带该标签的最新账单时间戳）、`created_at`。支出标签沿用旧 id `tag_0…tag_7`，收入标签用 `tag_i0…tag_i7`，id 全局唯一、两套不会串。`getTags(type)` / `getTagsOrdered(type)` 传类型只取对应一套，不传则取两套全部；`getTagsOrdered()` 按 `last_used_at` 倒序返回，两套共用这一条规则。
- **账户**：`id`、`name`、`type`（`wechat` / `alipay` / `bank` / `cash` / `other`）、`initial_balance`（分）、`sort`、`created_at`。余额 = 初始余额 + 收入 − 支出。
- **预算**：`{ month, total_budget, category_budgets: { [categoryId]: 分 } }`，每月一条，`0` 表示不设。

### 首次启动默认值

`store.init()` 写入 10 个支出分类（餐饮、交通、购物、居住、娱乐、医疗、教育、通讯、人情、其他）、5 个收入分类（工资、兼职、理财、红包、其他）、**两套各 8 个标签**（支出：聚餐、打车、买菜、通勤、订阅、旅行、必要、可省；收入：工资、奖金、兼职、红包、报销、理财收益、退款、其他）、4 个账户（微信、支付宝、银行卡、现金），以及空账本与空预算。`meta.tags_version = 2` 标记已拆分。**不会写入任何示例流水。**

---

## 6. 核心模块 API

### `utils/store.js` — 数据层

| 分组 | 导出函数 |
|---|---|
| 初始化 | `init`、`K`、`uid` |
| 读取 | `getBills`、`getCategories`、`getTags(type?)`、`getTagsOrdered(type?)`、`tagType(tag)`、`getAccounts`、`getBudgets`、`getMeta`、`setMeta` |
| 账单 | `addBill`、`addBills(list)`、`updateBill`、`removeBill` |
| 分类 | `addCategory`、`updateCategory`、`removeCategory`、`getCategorySortMode`、`reorderCategories(ids)`、`resetCategoryOrder` |
| 标签 | `addTag({ name, type })`、`updateTag`、`removeTag`、`migrateTagTypes`（旧数据迁移） |
| 账户 | `addAccount`、`updateAccount`、`removeAccount` |
| 预算 | `getBudget(month)`、`setBudget(month, total, categoryBudgets)` |
| 清空密码 | `hasClearPassword`、`setClearPassword(pwd)`、`verifyClearPassword(pwd)`、`clearClearPassword` |
| 整体 | `exportAll`、`importAll`、`resetAll`、`applySeed`、`syncTagCounts` |

删除约束：分类或账户下仍有账单时返回 `{ ok:false, error:'IN_USE' }`；删除标签会从所有账单的 `tags` 中摘除该 id 但保留账单，且只影响它所属的那一套。`importAll()` 校验 JSON 合法性与 `bills` 数组形状，缺字段时回落到默认列表；**导入是覆盖式操作**，导入旧备份时会顺带跑一次标签迁移。

**两套标签与旧数据迁移**：`addTag()` 必须带 `type`（缺省按 `expense`），重名只在**本套内**校验，支出和收入可以各自叫「其他」；`updateTag()` 只改名、不改归属；`removeTag()` 只删这一套。`migrateTagTypes()` 幂等：遇到没有 `type` 的旧标签时按账单引用推断——只被收入账单用过归收入，未用过或只被支出用过归支出，两边都用过则保留为支出并复制一份同名收入标签、把收入账单改挂到副本。`init()` 在 `meta.tags_version < 2` 时执行一次迁移，并**只在这一次**为原本没有收入标签的老账本补一组默认收入标签；用户之后主动删空某一套不会被自动补回。`importAll()` / `applySeed()` 写回 meta 时都带上 `tags_version: 2`，避免重复迁移。

**清空保护密码**：以加盐哈希写入 `meta.clear_password_hash`，不存明文、不进入 `exportAll()` 的 JSON、不上传。这是防误触的本地校验，不是密码学加密。`resetAll()`、`importAll()`、`applySeed()` 都会保留已设置的密码哈希，避免一次数据重建就把保护顺带解除；只有 `clearClearPassword()` 能关闭，且需先在页面里校验原密码。

**分类顺序**：`meta.category_sort_mode` 缺省为 `auto`（最近用过的分类排前面）。任一页面拖动排序后调用 `reorderCategories(ids)`，按传入顺序只改写分类的 `sort` 字段并把模式切到 `manual`，此后首页与分类管理页都用 `utils/reorder.js` 的 `orderCategories` 按 `sort` 固定顺序展示；管理页「恢复智能排序」调用 `resetCategoryOrder()` 回到 `auto`。不动账单、不新增 Storage key，导出的 JSON 自然带上自定义顺序。

### `utils/reorder.js` — 排序工具

`orderCategories(cats, type, bills, mode)`：按 `auto` / `manual` 两种策略返回同类分类的有序数组。`hitIndex(rects, x, y)`：按格子中心点最近命中拖动目标。`moveItem(list, from, to)`：数组换位，越界或同位返回原数组副本。`tagLastUsed(bills)`：算出每个标签最后一次出现在账单里的时间戳。`orderTags(tags, bills)`：按最近使用倒序，未用过的按 `use_count`、创建顺序垫底；支出 / 收入两套各自过滤后分别调用，**规则完全相同**。全部是不依赖 `wx` 的纯函数，`store.getTagsOrdered()` 直接复用 `orderTags`。

### `utils/keyboard.js` — 键盘与原生输入适配

`initial()` 返回 `{ keyboardHeight, sheetMaxHeight }` 初值（默认 `78vh`）；`setHeight(page, h)` 把键盘高度写进页面数据，并用 `getSystemInfoSync().windowHeight - h - 24` 算出确定的 px 最大高度（最少 240px），避免顶部被挤到屏幕外——不用 `calc(100vh - …)` 是因为部分安卓在键盘弹起时会把 `vh` 按可视视口重新计算，反而把弹层压扁；`onInputHeight(page, e)` 接 `bindkeyboardheightchange`；`broadcast()` 在 `app.js` 的 `onLaunch` 注册 `wx.onKeyboardHeightChange` 兜底并转发给当前页的 `onKeyboardHeight`；`withKeyboard(cfg)` 给页面注入以上数据与事件，并自动让 `close*` 方法收起键盘、把高度归零。页面用 `Page(KB.withKeyboard({...}))` 包一层即可。

### `utils/analytics.js` — 聚合

`decorate`、`filterBills`、`summary`、`groupByDay`、`byCategory`、`byTag`、`tagBreakdown`、`byAccount`、`accountBalances`、`accountGlyph`、`dailySeries`、`budgetProgress`、`stateOf`、`mapById`。

`filterBills` 支持 `start`/`end`/`accountId`/`categoryId`/`categoryIds`/`type`/`tagIds`/`tagMatch`/`keyword`/`noteKeyword`。`categoryIds` 与 `tagIds` 都是多选「命中任一」语义（留空即不限）；`categoryId` 单选、`tagIds` 默认「全部命中」的旧语义保持不变，供明细下钻使用。`keyword` 在备注、分类名、标签、账户名、金额纯文本中模糊匹配；`noteKeyword` **只匹配备注**，用于账单页把备注与分类、标签拆成彼此独立的筛选条件。`tagBreakdown(bills, tags, selectedIds)` 按标签分别给出 `count` / `income` / `expense` / `net` 及其格式化文本与 `selected` 标志；账单页传入「除标签自身外的筛选结果」，这样面板会随其它条件变化，又不会因为选中某个标签而塌成一行。`byTag` 保持不变以免影响统计页。`budgetProgress` 的状态阈值：`>=100` 为 `over`、`>=80` 为 `amber`，其余 `ok`。

### `utils/format.js` — 格式化

日期：`formatDate`、`formatTime`、`formatStamp`、`monthKey`、`today`、`thisMonth`、`addDays`、`addMonths`、`startOfWeek`、`startOfMonth`、`endOfMonth`、`dateRange`、`relativeLabel`、`shortLabel`。
金额：`money`（分 → `1,286.40`）、`signedMoney`、`yuanToFen`（非法输入返回 `null`）、`percent`、`clamp`。

### `utils/ocr-parse.js` — 文字解析

`parse(text, { accounts, categories })` 返回 `{ ok, amountFen, amountText, merchant, tradeNo, note, date, time, type, accountType, accountId, categoryId, missing, sourceText }`。`SAMPLE_ORDER` 是微信「交易详情」页那种截图的示例文本。

- **金额**：按权重取候选值 —— 带标签的金额（实付/付款金额/合计…）12 > `¥` 符号 10 > `N元` 8 > 独立两位小数 7 > 负数 6；过滤订单号等噪声行，金额需在 0–100 万元之间。
- **付款对象**：优先匹配「收款方/商户名称/付款给」等标签，其次在金额附近按品牌名打分（拼多多、美团、京东…）；明确排除「服务 / 交易详情 / 小程序 / 当前状态 / 收单机构」等字段行和含数字的行，所以不会再出现把「单号」当成商户名的情况。
- **交易单号**：按 `交易单号 > 订单号 > 流水号 > 商户单号` 的优先级取长串编号；支持标签与号码被 OCR 拆成两行，也支持整段里独立出现的 16 位以上数字。
- **备注**：`note = 付款对象 + 空格 + 交易单号`，例如 `拼多多 450000054620261111413599748`；缺任一项就只写有的那一项，不会留下多余空格。核对页的备注输入框放到 60 字，可手动改。
- **时间**：支持 `YYYY-MM-DD HH:mm`、`M月D日 HH:mm`、纯日期、「今天/昨天 HH:mm」；解析不到则用当前时间。
- **收支/账户/分类**：收入关键词（已收款、入账、退款、工资…）判定 `income`；按「支付宝/微信/银行/现金」匹配账户类型；按商户名关键词映射到餐饮、交通、购物等分类。
- `missing` 列出未识别出的字段（金额缺失时 `ok:false`），供结果核对页提示用户。

### `utils/excel-bills.js` — 账单 ⇄ Excel

`COLUMNS` 是导出与导入共用的字段契约（`日期 / 时间 / 收支 / 金额 / 分类 / 账户 / 标签 / 备注 / 记录ID`，每列带 `aliases` 供导入认列）。`RANGES` 是导出范围：`3m / 6m / 1y / all`。

- `rangeStart(key)` 返回 `YYYY-MM-DD` 起点（`all` 返回空串），`inRange(bill, start)` 做日期比较。
- `buildRows(bills, ctx, { start })` 生成二维表：表头 + 按日期时间倒序的账单；分类 / 账户 / 标签 id 全部翻译成名字，金额换算成「元」的数字。
- `buildWorkbook(bills, ctx, opts)` 输出 `.xlsx`（`账单` + `说明` 两页，说明页写清每个字段的含义、示例与导入规则），首行粗体、冻结、带筛选按钮，金额列用 `0.00` 格式。
- `planImport(rows, ctx, opts)` 先找表头（前 8 行里命中 ≥3 个列名），再按 `aliases` 认列，**列顺序随便调、多余列忽略**。逐行校验：日期支持 `YYYY-MM-DD` / `YYYY/M/D` / `YYYY年M月D日` / `M/D/YYYY` / Excel 日期序列号，且会挡掉 `2026-13-99`、`2026-02-30` 这类不存在的日期；金额去掉 `¥ , 空格` 后按元读；`收支` 只认「收入/入账/收+」，其余按支出；时间支持 `HH:MM`、小数、序列号，缺失时补 `12:00`。分类 / 标签 / 账户名对不上时记进 `newCategories` / `newTags` / `newAccounts` 由页面补建，不会把账单硬塞进「其他」。判重先比 `记录ID`，没有 ID 时按「日期+时间+收支+金额+分类名+账户名+备注」组合键，既比库里已有账单、也比同一文件里的重复行。
- `toBills(records, ctx)` 把名字解析回 id 并给出 `source: 'import'`，找不到分类时回落到该类型的「其他」。
- 纯函数、不依赖 `wx`，因此能在 Node 里直接测。

### `utils/xlsx.js` / `utils/zip.js` / `utils/inflate.js` — 表格文件读写

小程序运行时既没有 `zlib` 也没有现成的 xlsx 库，这三层是自带的实现：

- `zip.js`：`crc32`、`writeZip(entries)`（**store 不压缩**，文件名 UTF-8，自己写本地头 / 中央目录 / EOCD）、`readZip(bytes)`（按中央目录取数据，支持 `store` 与 `deflate`，所以 Excel / WPS 另存过的文件也能读）。
- `inflate.js`：`inflateRaw(bytes)` 是 RFC 1951 的 raw DEFLATE 解压，覆盖 stored / 固定霍夫曼 / 动态霍夫曼三种块；`tools/smoke.js` 用 Node 的 `zlib.deflateRawSync` 交叉校验三档压缩等级。
- `xlsx.js`：`buildXlsx(sheets)` 写 `[Content_Types].xml`、rels、`workbook.xml`、`styles.xml` 与各 `sheetN.xml`，字符串用 `inlineStr`（不建 sharedStrings），支持列宽、粗体表头、冻结首行、`autoFilter`；`readXlsx(bytes, { index })` 解析 `sharedStrings` / `inlineStr` / 公式值 / 数字，按 `r="A1"` 还原列位置，缺列的空洞补 `undefined`。

打开方式：导出后 `wx.openDocument({ fileType:'xlsx', showMenu:true })`，或直接 `wx.shareFileMessage` 发到聊天；导入用 `wx.chooseMessageFile({ extension:['xlsx'] })` 选聊天里的文件。

### `utils/demo.js` — 示例账本

`buildDemo()` 用固定种子（`20261110`）生成可复现的近 62 天支出流水、近 3 个月工资、额外收入、4 个带初始余额的账户与当月预算。

---

## 7. 页面详解

### `index` 记账（Tab）

**布局（1.1 重排：整页一屏）**：页面是 `position: fixed` 的纵向 flex，自上而下为压缩版 hero → 常驻快捷栏 → 分类区 → 数字键盘，只有分类区 `flex:1` 可伸缩（本身是 `scroll-view`，为极小屏兜底）。按样式估算总高约 976rpx，常规机型可用高约 1106rpx（已扣导航栏与 TabBar），因此账户、备注、键盘、保存按钮全部固定可见，不用上下滚动。

- **hero**：预算进度条、支出/收入切换、大字金额与光标，压缩后约 288rpx；点预算条跳预算页，点「截图识别」跳 OCR 页。
- **常驻快捷栏**：账户是横向滚动的 chip 列表（当前项薄荷绿高亮，点一下即切换；无账户时给出去账户管理的入口）；备注是常驻 `input`，输入即写入 `note`（最多 60 字）。两者打开小程序就在首屏，不需要滑动、也不需要点弹层。
- **分类区**：5 列自动换行的网格，默认显示两行 10 个，超出时给「展开其余 N 个 / 收起」；标题右侧是「排序」与「管理 ›」。默认按最近使用排序，拖动过一次后按自定义固定顺序。下方一行两个小 chip 是标签与日期时间，仍用底部弹层（日期时间用 picker）。
- **标签弹层**（1.1 重做）：**只显示当前收支类型对应的那一套**，标题写「支出标签 / 收入标签」，按最近使用倒序排列，可多选。结构只保留四层——标题行（标题 + `?` + `＋`）、标签 chip 网格、按需出现的输入行、底部「完成」：
  - `?` 展开一句说明（点选多选、长按删除、`＋` 新建、收支各一套）和「完整标签管理 ›」入口，关闭弹层后不保留；
  - `＋` 才展开输入行并自动聚焦，添加成功后自动收起并勾选新标签，所以平时不会有一个大输入框和「添加」按钮摆在标签下面被误触；
  - **长按**任意标签弹出确认框删除（提示会从所有账单摘除、账单保留），长按后系统补发的 `tap` 会被吞掉，不会顺手改掉勾选；
  - 切换 hero 上的支出 / 收入会换一套，并自动清空另一套已选的标签（原来有选中时给一次 toast 提示），保证不会把支出标签记到收入账单上；「完整标签管理 ›」带 `?type=` 跳到对应那套的管理页。
- **拖动排序**：点「排序」或长按任意分类图标进入排序态，网格上方盖一层透明触摸层（`catchtouchmove` 阻止外层滚动），按 `createSelectorQuery` 缓存的格子坐标命中目标，实时换位；松手即调用 `S.reorderCategories()` 落库，点「完成」退出并刷新。只点一下不换位不会写库、也不会切成自定义顺序。分类管理页同样支持按住列表行拖动，并提供「恢复智能排序」。
- **数字键盘**：键高 76 → 54rpx、字号 40 → 34rpx，四行共省约 88rpx；退格单击删一位、长按清空。

**两套键盘如何切换**：备注要输入中文，必须唤起微信输入法，而金额用自绘键盘。`input` 设 `adjust-position="{{false}}"`，且位置在 hero 下方的中上部，系统键盘弹起也遮不住。点输入框或右侧「写备注」→ `noteEditing=true`，数字键盘区替换为一行提示条、金额光标隐藏；输入完点「完成」（或输入法右下角完成键、点输入框外任意处）→ `noteEditing=false`，数字键盘恢复。失焦恢复特意延迟 120ms：真机上「点完成」会先触发 `blur` 再触发 `tap`，若立即把状态改掉，按钮会被误判成「开始输入」而重新唤起输入法。`save()` 若发现仍在输入态，会先收起输入法再弹核对层。

`onShow` 会消费 `globalData.pendingEdit`（编辑草稿）与 `pendingDraft`（识别草稿）；编辑/OCR 回填、保存成功与清空表单都会重置备注输入态。

**保存前核对（防误触）**：点「保存这一笔 / 保存修改」并**不会**立刻写库。先校验金额、分类、账户，通过后冻结一份数据快照，弹出自绘底部确认层，逐项列出：

| 区域 | 内容 |
|---|---|
| 主区 | 收支类型 + 大字金额 `¥38.50` |
| 明细 | 分类、账户、日期时间、标签、备注（无内容显示「无标签 / 无备注」） |
| 底部 | 「返回修改」与「确认记下」；编辑时为「确认修改这笔账 / 确认修改」 |

只有点「确认记下 / 确认修改」才调用 `S.addBill()` / `S.updateBill()`；点「返回修改」、点遮罩都会丢弃待写数据，表单原样保留。新增与编辑都走确认，**始终生效、没有跳过开关**。保存成功后清空金额、备注、标签，保留分类与账户便于连记；编辑保存后跳账单页。确认层打开时 `onShow` 不消费编辑/识别草稿，避免覆盖正在核对的表单；`_confirmOpen` 同步标志防止快速连点重复弹层。全工程只有 `pages/index/index.js` 的 `confirmSave()` 会写账单。

### `bills` 账单（Tab）

**顶部只有一个筛选入口**：一行显示当前时间范围（默认「YYYY年M月」，自定义区间则显示 `M/D – M/D`），右侧是「筛选 ⌄」按钮；有生效条件时按钮变薄荷绿并带条件数角标，下方一行小字列出条件摘要（如「自定义 11/01 – 11/11 · 微信 · 餐饮/交通 · #旅行 · 仅支出 · 备注"咖啡"」）。点范围标题或筛选按钮都打开**同一个**底部弹层。

**统一筛选弹层**（条件即时生效，底部「重置全部筛选」回到默认本月）：

| 分组 | 内容 |
|---|---|
| 时间 | 「按月 / 自定义区间」分段。按月：‹ › 逐月翻 + month picker + 「回到本月 / 上个月」；自定义：起止日期（都包含、选反自动纠正）+ 近 7 天 / 本月 / 近 30 天 / 近 90 天 / 今年 |
| 账户来源 | 全部账户 + 各账户 chip，单选 |
| 收支类型 | 全部 / 仅支出 / 仅收入 |
| 分类 | 多选 chip，「不限」表示留空；命中任一即可 |
| 标签 | 多选 chip（最近用过的排前面），「不限」表示留空；命中任一即可。收支类型选「仅支出 / 仅收入」时只列对应一套标签，并清掉失效的已选标签；「全部」时两套并列、同名标签带「支 / 收」小标记 |
| 备注 | 关键词输入，只匹配备注文本，留空即不限 |

分类、标签、备注三类彼此独立，可以都不选（不限）、只指定其中一个，或任意组合；账户与收支类型同理。汇总卡片的收入/支出/结余、笔数、按日分组列表全部随条件联动。

**标签收支**：保留在列表顶部，展开后列出**当前筛选条件下**出现过的每个标签的笔数、支出与收入，两套同名标签带「支 / 收」标记，点行即按该标签进一步筛选，已选标签高亮并可一键清除。统计口径基于「除标签自身外的筛选结果」，因此改时间、账户、分类、备注或收支类型时面板会同步变化，同时选中标签后面板仍可继续切换其它标签。

其余：按日分组与当日小计、左滑编辑/删除（删除需 `showModal` 确认）、OCR 来源账单带「识别」角标。空状态区分「无账单」（可载入示例 / 去记一笔）与「筛选无结果」（重置全部筛选）。

### `stats` 统计（Tab）

时间维度：周（周一至周日，箭头 ±7 天）、月（月初至月末，箭头 ±1 月）、自定义（起止 date picker，起止颠倒自动交换，趋势最多取末 62 天）；可叠加账户筛选。展示收支结余汇总、预算执行卡（总额 + 分类进度）、支出分类占比环形图（canvas 2d，绘制失败降级为色块图例）、每日趋势柱（支出/收入切换、点柱显示金额）、标签云（前 16，支出/收入两套同名标签带「支 / 收」小标记）、账户收支条。分类、标签、账户三处均可下钻到 `ledger`，带上 `start/end/accountId/title` 与对应维度 id。

### `mine` 我的（Tab）

合计余额卡（账户数 / 账单数）；5 个设置入口（账户、分类、标签、预算、截图识别，标签入口显示「支出 N / 收入 M」两套数量）；OCR 接口配置 sheet（校验 `^https://`，写入 `meta.ocr_endpoint`，留空即回到本地解析）；载入示例（已有数据时确认覆盖）；导出 JSON（`exportAll` → 剪贴板 → 提示字符数）；从 JSON 恢复（`getClipboardData` → 确认覆盖 → `importAll`）；关于页入口（v1.0）。

**Excel 备份与恢复**（新，位于「备份与恢复」分区最上方，是换手机的主要通道）：

- **导出**：点「导出 Excel」弹出 sheet，四个 chip 选 `近 3 个月 / 近 6 个月 / 近 1 年 / 全部`，下方实时显示这批有多少笔与起始日期。确认后 `excel-bills.buildWorkbook` 生成两页 xlsx（`账单` + `说明`），写到 `USER_DATA_PATH/分厘账单_<范围>_<yyyymmdd>.xlsx`，随后弹「发送到聊天 / 本机打开」：发送走 `wx.shareFileMessage`（发到「文件传输助手」即可长期保存），打开走 `wx.openDocument({ showMenu:true })`。
- **导入**：点「导入 Excel」→ `wx.chooseMessageFile` 从聊天里选 `.xlsx` → `readFileSync` 读成 ArrayBuffer → 自研 zip/inflate 解包 → 按表头认列 → 弹出**预览** sheet：文件名、可导入 / 重复跳过 / 无效行三个数字、日期范围、将新建的分类/标签/账户数量、第一条无效行的原因。确认后才 `addCategory` / `addTag` / `addAccount` 补建，然后 `addBills` **一次性批量追加**（不是逐条写，几百笔也不会把 Storage 重写几百次）。
- 判重：先比 `记录ID`（同机重复导入同一份文件时全中），没有 ID 或换机后 ID 不同时，退回「日期+时间+收支+金额+分类名+账户名+备注」的组合键；预览里的「重复跳过」就是这个数。
- 不支持 `.xls` 与 `.csv`（会提示先在 Excel 里另存为 `.xlsx`）；解析失败会说明原因而不是静默失败。

**清空保护密码**：数据区新增「清空保护密码」行（显示已设置 / 未设置）。未设置时点「清空全部数据」只会提示先设置密码；设置需 4–32 位并两次确认。已设置时，清空会先弹出密码校验 sheet，密码错误给出提示且不改动数据；校验通过后仍有红色二次确认，确认才执行 `resetAll()`。修改密码或关闭保护都需要先输入原密码。密码哈希在本机 `meta` 里，`resetAll` / `importAll` / `applySeed` 都会保留它；忘记密码没有找回入口，需先导出 JSON 备份，再通过微信「设置 → 通用 → 存储空间」清理本小程序后重新进入。

> 注意：`载入示例账本` 与 `从 JSON 恢复` 同样是覆盖式操作，当前版本仍只靠原有的 `showModal` 确认，**未纳入密码校验**；密码保护的范围是「清空全部数据」这一项。

### `ocr` 截图识别

相册/拍照选图（`chooseMedia`，降级 `chooseImage`），复制到 `USER_DATA_PATH` 持久化；已配端点时显示「识别这张截图」。粘贴文字区可一键填入示例文本。解析结果进入核对卡：金额、收支切换、备注、分类/账户 picker、时间、缺失字段提示；**备注默认填「付款对象 + 交易单号」**（白底带边框的输入框，可直接改，最多 60 字）。确认后写 `globalData.pendingDraft` 并 `switchTab` 回记账页自动回填；也可「手动记」或「再试一次」。底部保留最近 5 条识别记录，可点开编辑。

### `ledger` 明细下钻

承接统计页的只读明细：按 URL 参数 `start/end/accountId/categoryId/tagId` 过滤，`setNavigationBarTitle` 显示下钻标题，展示收支结余汇总与按日分组；点条目通过 `pendingEdit` 回记账页编辑。

### `accounts` / `categories` / `tags` / `budget`

- **账户**：列表显示名称、类型、初始余额、实时余额、默认标记；新增/编辑 sheet 支持类型 picker 与初始余额；可设为默认（写 `meta.default_account`）；有关联流水时拒绝删除。
- **分类**：支出/收入分段；按最近使用排序并显示本月预算与账单数；编辑支持名称、emoji 图标、类型、本月预算（仅支出）；同名校验；删除时若有关联账单则拒绝。保存分类预算会同步 `setBudget` 当月记录。
- **标签**：顶部「支出标签 / 收入标签」分段切换两套独立内容，从记账页跳入时按 `?type=` 直接打开对应一套，标题同时显示「支出 N 个 · 收入 M 个」。每套都按最近使用倒序（`last_used_at`）并显示「最近 MM-DD · N 笔 · 合计」或「还没用过」；底部「＋ 新增支出/收入标签」新增到当前套、点行改名（重名只在本套内校验）、行内 × 或编辑弹层的「删除」都只影响当前套，从所有账单摘除该标签但保留账单。
- **预算**：月份 picker、总预算、逐支出分类额度（0 = 不设）、实时执行预览进度条与超支变色；`_dirty` 标记防止 `onShow` 覆盖未保存的输入。

### `about` 关于

静态说明四块：做什么、不做什么、数据存在哪、截图识别的边界。明确写出「小程序本身不提供通用 OCR」「卸载或清数据会丢失，请导出备份」「金额以分存整数」。

---

## 8. 截图识别（OCR）

### 先说清楚边界

微信小程序**没有内置通用 OCR**。本工程做的是：把「截图里的文字」解析成记账草稿。文字从哪来有两条路径，两条路径最终都交给同一个 `utils/ocr-parse.js`：

| 路径 | 触发条件 | 流程 | 图片是否离开设备 |
|---|---|---|---|
| **A. 粘贴文字**（默认） | `meta.ocr_endpoint` 为空 | 用户粘贴/输入账单文字 → 本地正则解析 → 结果核对 → 预填表单 | 否 |
| **B. 自定义识别服务** | 用户配置了 HTTPS 端点 | 选图 → 读文件转 base64 → POST 到端点 → 取回文字 → 同一个本地解析器 | **是，图片 base64 会上传** |

### 接口协议（路径 B）

```
POST  <用户配置的 https:// 端点>
Content-Type: application/json
超时：20000 ms

请求体：{ "image": "<图片 base64，不含 data: 前缀>" }
```

返回文字的读取兼容四种形式：纯字符串、`{ text }`、`{ data: { text } }`、`{ words: [{ words }] }`。取不到文字或请求失败时提示改用路径 A。

### 接入清单

1. 准备一个已备案域名下的 HTTPS 服务，接收 base64 图片并调用任意厂商 OCR，返回 `{ "text": "识别出的文字" }`。鉴权密钥放在服务端，**不要写进小程序前端**。
2. 微信公众平台后台「开发管理 → 开发设置 → 服务器域名」登记该域名的 **request 合法域名**。`project.config.json` 的 `urlCheck: false` 只对本地调试有效，真机与正式版不生效。
3. 小程序内「我的 → OCR 接口」填入 URL 并保存。
4. 真机选图识别；若返回格式不匹配，按实际响应调整 `ocr.js` 的字段兼容逻辑，并按样本截图调 `ocr-parse.js` 的规则。

### 启用后的连带变更

一旦启用路径 B，图片就离开设备，需要同步更新：隐私指引（增加「图片上传至识别服务」，用第三方还须列第三方信息共享）、备案备注与提审功能说明（把「不上传服务器」改成区分表述）、服务器域名登记。新增网络请求也可能拉长审核。**v1.1.0 默认不启用，保持纯本地口径。**

---

## 9. 设计系统

`app.wxss` 在 `page` 上定义 CSS 变量并提供一整套可复用类，页面样式在此基础上做增量。

- **配色变量**：`--bg`、`--surface`、`--surface-2`、`--ink`、`--muted`、`--faint`、`--line`、`--deep`、`--mint`、`--mint-deep`、`--income`、`--warn`、`--amber`。整体为白底 + 墨色文字 + 薄荷绿点缀，深色金额面板是唯一高光面。
- **圆角与间距**：`--r-lg/md/sm/btn`，`--s1` ~ `--s6`、`--edge`。
- **可复用类**：布局 `.wrap/.page/.stack/.row/.between/.grow`；文字 `.h1`~`.h3/.body/.small/.label/.tiny/.muted/.income/.warn/.num/.ellipsis`；容器 `.card/.card-white/.hairline/.section-head`；按钮 `.btn-primary/.btn-secondary/.btn-sm`；`.chip`、`.segment`、`.bar/.bar-fill`（含 `.is-warn/.over/.amber`）；空状态 `.empty` 系列；底部弹层 `.mask/.sheet/.sheet-head/.sheet-body/.sheet-foot`；列表 `.line-item/.line-icon`；表单 `.field/.field-input/.field-area`；选择行 `.picker-row/.pick-line/.add-line/.tag-chip`。
- **动效**：`.enter` 入场动画，并通过 `prefers-reduced-motion` 降级。按钮有统一按压反馈。
- `assets/tab/` 的 8 张图标为极简实心几何 PNG（普通/选中各 4 张），由 `tools/gen-icons.js` 生成。

---

## 10. 数据备份与隐私

### 备份与恢复

- **导出**：`我的 → 导出 JSON` → `exportAll()` 生成含 `app/version/exported_at/bills/categories/tags/accounts/budgets` 的格式化 JSON → `wx.setClipboardData` 写入系统剪贴板，用户自行粘贴到备忘录/文件。
- **恢复**：`我的 → 从 JSON 恢复` → `wx.getClipboardData` → 确认覆盖 → `importAll()`。校验 `BAD_JSON` / `BAD_SHAPE`，缺失的列表回落到默认值。
- **清空**：`我的 → 清空全部数据` 需先设置并通过清空密码校验，再二次确认；`resetAll()` 删除全部 6 个 key 后重新初始化，但保留 `meta.clear_password_hash`。密码不写入导出 JSON，因此备份文件不含密码。

### 隐私口径（可直接用于隐私指引 / 提审说明）

> 用户记录的收支账本及分类、标签、账户、预算等数据均保存在用户设备本地，不上传服务器、不进行跨设备同步；用户主动导出时经系统剪贴板以 JSON 文本带出。截图图片保存在小程序本地文件目录，仅在用户自行配置识别服务时临时上传。

代码涉及三类需在《用户隐私保护指引》中声明的信息类型：**剪贴板**（`mine.js` 导出复制 / 导入粘贴）、**选中的照片或视频**（`ocr.js` 选支付截图）、**摄像头**（拍照）。全工程无内容发布、分享、评论或多用户访问，用户生成内容场景声明应为「不包含 UGC」，且工程未调用任何内容安全接口，不应勾选「使用平台建议的内容安全 API」。

### 已知的数据风险

- 微信 Storage 不跨设备，卸载微信、清理小程序数据、更换手机都会丢失，**请定期导出 JSON 备份**。
- 删除账单、清空全部**不可撤销**，操作前请确认。
- 导出内容经过系统剪贴板，注意不要在公共设备上留下敏感账本文本。

---

## 11. 构建、测试与发布

### 校验命令

```bash
node tools/smoke.js                       # 11 页生命周期与主要交互（含 Excel 往返）
node tools/check-pages.js                 # WXML 配对 + 事件处理函数存在性
node --check <file>.js                    # 单文件语法
node -e "JSON.parse(require('fs').readFileSync('app.json','utf8'))"   # JSON 校验
node tools/gen-icons.js                   # 重新生成 Tab 图标
```

v1.1.0 基准实测：冒烟测试 PASS（11 页）、`tools/check-pages.js` VALIDATION OK（11 页 WXML 配对与事件处理函数）、全部 JSON 解析正常、全部 JS 通过 `node --check`、11 个页面四件套齐全、8 张 PNG 文件头有效。

1.1（`dev`）冒烟测试在原有交互之外新增用例：`bills custom range + tag breakdown`、`bills unified sheet defaults + category/note/account`（默认本月且无生效条件、弹层内逐月翻与回到本月、分类多选命中任一、备注关键词、账户来源、条件摘要与角标、组合筛选、重置回本月）、`tag breakdown follows active filters`（标签收支随其它筛选条件收窄、选中标签后面板仍可切换），`mine clear-password guard` / `clear-all`（未设密码不放行、错误密码被拒且数据不变、正确密码才清空、清空后密码保留、`applySeed`/`importAll` 后密码保留），以及 `index keypad + save`（保存不写库、确认层明细正确、取消不写库且表单保留、确认后才新增）、`index edit requires confirmation`（编辑也弹确认、取消不改数据、确认不新增账单）、`index quick bar: account chips + note keyboard switch`（账户 chip 直接切换、备注输入即写入、`blur` 先于 `tap` 时点「完成」不会重新唤起输入法、保存时自动收起输入法、只失焦时延迟恢复数字键盘）。此后又新增：`tags: recent-first order + add/delete`（两套各自排序、记账页与管理页的增删）、`tags: 支出/收入两套独立，管理与排序规则一致`（同名跨两套允许 / 本套内拒绝、切换收支清空另一套已选标签、弹层新增只落当前套、管理页按 `?type=` 打开对应套、删除一套不影响另一套、账单筛选切换收支时收窄候选并清理失效选中）、`tags: 旧版无 type 数据迁移`（按账单引用归套、两栖标签拆成两份并改挂收入账单、迁移幂等、`resetAll` 恢复两套默认值）。全部 PASS（11 页）。

### 发布通道（重要）

本小程序的**开发权限已托管给 WorkBuddy 第三方平台**（mp 后台「设置 → 第三方平台授权管理」可见，授权时间 2026-11-10 11:14，权限集含「小程序代码管理」「开发平台账号管理」等）。因此「管理 → 版本管理」显示「开发管理已禁用：开发权限已托管给第三方，不能在此进行开发管理」，**后台无法直接提交审核或发布**；按平台规则，托管期间所有发布操作必须由第三方平台完成。

- **默认路径**：应用卡「分享 → 绑定已有小程序」→ 发体验版 → 发布正式版。应用卡 `localDir` 必须指向本工程目录，已修正为 `D:\workbuddy_workspace\grjz`（原指向已不存在的 C 盘副本）。
- **若要回到原生路径**：在 mp 后台「设置 → 第三方设置 → 解除授权」解除 WorkBuddy 授权，之后才能用微信开发者工具上传并在后台版本管理里提审、发布。这会失去托管发布能力，需自行决定。

无论走哪条通道，备案号下发都是提审与发布的前置条件。

> **提审基准**：本次上传／提审以 `v1.1.0`（= 当前 `main`）为准，工作目录 `D:\workbuddy_workspace\grjz` 已停在该标签的内容上，无需再切分支。备案仍在审核中，此期间代码可上传、体验版可分享，但「提交审核」要等备案号下发；审核通过后还需手动点「发布」才真正上线。

### 上传与提审前置条件

> 以下是发布准备事项与当时的状态记录，**不是实时后台状态**；实际操作前请在微信公众平台复核。

1. **小程序备案**必须完成，是**提审与发布的共同硬阻断**：备案期间开发版、体验版可用，代码也随时能上传，但「提交审核」对新注册小程序同样会校验备案状态，备案号下发后才能提审与发布。
2. **《用户隐私保护指引》**：声明剪贴板、选中的照片或视频、摄像头三类信息类型及用途（mp 后台「服务内容声明」已提交）。
3. **服务内容声明**：用户生成内容场景选「不包含 UGC」；本小程序无支付与订单流程，订单中心 path 无需设置（均已提交）。
4. **四处一致**：后台名称（简易分账记账）、简介、服务类目（选工具类，勿选金融/财务）、备案备注；备注写具体服务内容与「不涉及支付、理财、借贷、金融资讯」等边界，不用营销语。
5. **真机预览**：重点测相册/摄像头选图、剪贴板粘贴解析、保存后重开数据是否还在。自 2023-10-17 起微信提供**官方统一隐私授权弹窗**：后台配置好《用户隐私保护指引》并声明对应信息类型后，无需在 `app.json` 写 `__usePrivacyCheck__`，也无需自行实现 `wx.requirePrivacyAuthorize` / `wx.onNeedPrivacyAuthorization`。工程保持零适配代码是有意为之；真机上若报 `api scope is not declared in the privacy agreement` 或接口被禁用，说明后台指引的信息类型没声明全，去「设置 → 服务内容声明 → 用户隐私保护指引」补齐即可，**不要为此在前端加弹窗**。
6. **提审**：功能页面 `pages/index/index`；重要业务页面组数 ≤ 5；功能说明里主动写明「纯本地记账工具，数据仅存设备本地，不上传服务器，不提供内容发布、分享、评论或多用户访问」，降低被机械判定为社交类的概率。测试账号入口首次提交时不显示，平台判别需要时才返回原界面让补；本小程序无登录、无账号体系，通常无需提供，若被打回按提示补即可。审核通过后**需手动点「发布」**才会上线（托管通道由第三方平台代执行）；备案号由平台自动展示在「更多资料」页，无需在页面代码里挂。
7. **OCR 端点**：若启用，需登记 request 合法域名；`urlCheck: false` 仅用于本地调试。

### 版本号

版本号在上传／发布界面填写，不属于代码，Git 管不到。**本次上线填 `1.1.0`**，备注建议写「本地记账、统计、预算、截图文字录入、Excel 备份恢复」；托管通道由应用卡发布界面填写，原生路径在微信开发者工具「上传」时填写。

---

## 12. 版本管理与协作

### 分支模型

| 引用 | 状态 | 用途 |
|---|---|---|
| `main` | 已推送到 GitHub 私有仓库 | 提审基线分支，不直接开发 |
| `v1.1.0` | 附注标签（**当前上线提审基准**） | 待审核/待发布版本：输入框修复、拖动排序、标签双轨、Excel 导入导出 |
| `v1.0.0` | 附注标签（历史首版基线） | 首版快照，仅用于回滚 |
| `dev` | 已推送，当前开发分支 | 后续迭代，功能完成后合回 `main` 并重打标签 |

> 工作目录当前在 `main`，即 `v1.1.0` 的内容：应用卡 `localDir` 指向的目录就是提审基准，预览面板与体验版看到的就是这版代码。要改功能请切回 `dev`，改完合并再打新标签。

> `v1.1.0` 标签指向包含 `README.md` 的文档提交，下载该标签的源码包即可获得完整文档与发布基准代码；线上提审、体验版分享、日后回滚都以它为准。

发布时被打包的目录内容必须是完整基线：托管通道读应用卡 `localDir` 指向的目录，微信开发者工具按导入目录上传，两者都不认识 Git，所以 tag 的作用是「随时能还原出 1.1.0 那份文件」，而不是「发布时自动切换」。审核中的版本在后台是独立快照，之后本地继续开发不影响已提交的审核件。

### 审核期热修

```bash
git worktree add ../grjz-release v1.1.0   # 检出提审基准到独立目录，只用于上传与热修
# 在 ../grjz-release 修复、提交、打 v1.1.1、重新上传
git cherry-pick <hotfix-commit>           # 回到主目录同步到 dev
```

### 忽略规则

- `.gitignore`：排除 `project.private.config.json`、`node_modules/`、`.DS_Store`、`*.log`、`*.tmp`、`.miniprogram/`。
- `project.config.json` → `packOptions.ignore`：排除 `.git`、`.gitignore`、`README.md`、`.workbuddy/`、`.taste-skill/`、`tools/`，避免仓库对象与文档被打进小程序代码包。
- 仓库局部设置 `core.autocrlf false`，避免 Windows 下切换分支时行尾变化导致上传包字节不一致。

---

## 13. 后续规划

| 优先级 | 候选 |
|---|---|
| 1.1 已实现 | 账单页统一筛选弹层（时间 / 账户 / 分类 / 标签 / 备注 / 收支类型，默认本月、即时生效、顶部单一入口）、按筛选结果统计的标签收支面板；清空全部数据的自定义密码保护；保存与编辑前的信息核对弹层；首页账户／备注常驻首屏、数字键盘缩小与整页一屏布局；分类多行网格与拖动排序；支出 / 收入两套独立标签与旧数据迁移；OCR 备注 = 付款对象 + 交易单号；安卓原生输入框文字错位修复 |
| P0（1.1 剩余，不碰合规与数据结构） | 删除撤销、复制上一笔 / 常用账单、保存成功反馈 + 今日合计、分类与 Tab 图标去 emoji 换统一线性图标、导出 CSV / 备份提醒、本地快照防误清空 |
| P1 | 组合筛选中的金额区间与时间范围细化、搜索高亮、预算日均可用额与超支预警、账户间转账、统计环比/日历热力、无障碍角色标签与点击区 |
| P2（需重新评估合规） | 云同步 / 账号体系、分享账本与多人协作、纯本地分账（AA）、真实云端 OCR |

**合规红线**：云同步会推翻备案备注与隐私指引中「数据仅保存在用户设备本地」的口径；分享 / 协作 / 评论与已提交的「不包含 UGC」声明直接冲突，个人主体还容易被判社交类目。新版本若修改 `store.js` 的 key 或账单字段，必须兼容 1.0 用户手机上已有的 Storage 数据并写迁移逻辑。

---

## 14. 已知限制与常见问题

| 问题 | 说明 |
|---|---|
| 换手机数据没了 | 设计如此，无云同步；用「我的 → 导出 Excel」按时间段导出，发到「文件传输助手」保存，新手机上「导入 Excel」选回该文件 |
| 删错了能不能撤销 | 目前不能，删除与清空均不可撤销 |
| 点了「保存这一笔」怎么没记上 | 保存后会先弹信息核对层，需再点「确认记下」才真正写入；点「返回修改」或遮罩不会记录 |
| 写备注时数字键盘不见了 | 设计如此：备注输入框常驻首屏，点它会收起自绘数字键盘、唤起微信输入法；点右侧「完成」或输入框外任意处即自动恢复数字键盘 |
| 小屏手机上分类区还是会滚 | 常规机型整页一屏不滚动；极小屏（如 iPhone SE）高度不足时，中间分类区保留 `scroll-view` 兜底，账户、备注、键盘与保存按钮仍固定可见 |
| 支出和收入的标签能分开管吗 | 本来就是两套：记账页随「支出 / 收入」切换，标签管理页顶部也能分别切换，两套各自新增、改名、删除与按最近使用排序，同名互不冲突；老账本升级时按账单引用自动拆分 |
| 切到「收入」后刚选的标签怎么没了 | 设计如此：两套标签不共用，切换收支会清掉另一套已选的标签，避免把支出标签记到收入账单上；账单筛选切「仅支出 / 仅收入」时同理 |
| 想按一段时间/某个标签/分类查账 | 账单页点顶部「筛选 ⌄」，在同一个弹层里选时间、账户、分类、标签、备注或收支类型，可任意组合；展开「标签收支」可看当前筛选结果下每个标签的笔数与收支 |
| 清空密码忘了怎么办 | 本机没有找回入口。先导出 JSON 备份，再到微信「设置 → 通用 → 存储空间」清理本小程序后重新进入；数据会丢失，请务必先备份 |
| 清空密码是加密吗 | 不是。只在本地保存加盐哈希、不存明文，用于防止误触与他人误删，不具备密码学安全强度 |
| 能不能识别截图里的字 | 默认只能解析你粘贴/输入的文字；真实图像识别需自配 HTTPS 服务并登记合法域名 |
| 分类图标显示不一致 | 分类用的是 emoji，不同机型渲染有差异；Tab 图标是统一几何 PNG |
| 账户之间转账怎么记 | v1 不支持转账，只能分别记收入/支出，会虚增收支总额 |
| 会不会自动同步微信/银行流水 | 不会，也没有这个能力 |
| 推送失败 `Failed to connect ... over proxy` | 全局 Git 配置可能写死了本机代理地址；确认代理软件已启动，或在仓库内临时覆盖 `git -c http.proxy= push origin main` |

工程目前无云端、无账号、无支付、无内容发布、无内容安全接口，属于非经营性个人工具。

---

本仓库为个人项目，代码仅供个人使用与学习；不含第三方依赖，未附开源许可证。
