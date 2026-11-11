# 分厘 · 个人记账小程序

> 原生微信小程序 · 纯本地存储 · 无账号、无后端、无云同步 · **v1.0.0**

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

v1.0.0 是备案与提审基线版本，包含 11 个页面、完整的记账—查看—统计—管理闭环，以及一套可复用的 WXSS 设计系统。它**不包含**真实云端 OCR、账号体系、云同步、支付、社交或内容发布能力。

`dev` 分支为 1.1 开发线，已加入：账单页的**统一筛选弹层**（时间 / 账户来源 / 分类 / 标签 / 收支类型 / 备注，默认本月）、按筛选结果统计的标签收支面板，以及「清空全部数据」的自定义密码保护。三者都只在本地完成，不改变「数据仅存本机、无账号、无 UGC、无新增联网」的合规口径，也不改动账单数据结构。

---

## 2. 功能总览

### 页面清单

`app.json` 注册 11 个页面，其中 4 个为底部 Tab。

| 页面 | 路径 | 类型 | 定位 |
|---|---|---|---|
| 记账 | `pages/index/index` | Tab | 自绘键盘录入收支、保存前信息核对弹层，支持编辑与 OCR 草稿回填 |
| 账单 | `pages/bills/bills` | Tab | 统一筛选（时间／账户／分类／标签／备注／收支类型，默认本月）、标签收支、左滑编辑/删除 |
| 统计 | `pages/stats/stats` | Tab | 周/月/自定义区间分析、图表与三维下钻 |
| 我的 | `pages/mine/mine` | Tab | 数据总览、设置入口、JSON 备份与恢复 |
| 截图识别 | `pages/ocr/ocr` | 普通页 | 把截图文字/粘贴文字解析成记账草稿 |
| 明细下钻 | `pages/ledger/ledger` | 普通页 | 承接统计下钻的只读明细列表 |
| 账户管理 | `pages/accounts/accounts` | 普通页 | 账户 CRUD、初始余额、默认账户 |
| 分类管理 | `pages/categories/categories` | 普通页 | 分类 CRUD、图标、分类预算 |
| 标签管理 | `pages/tags/tags` | 普通页 | 标签 CRUD、使用次数统计 |
| 预算设置 | `pages/budget/budget` | 普通页 | 按月设置总预算与分类预算 |
| 关于 | `pages/about/about` | 普通页 | 静态说明：做什么、不做什么、数据存在哪 |

### 核心能力

- **录入**：12 键自绘键盘（0–9、小数点、退格），限 2 位小数 / 9 位长度；退格单击删一位、长按清空；支出/收入切换；标签多选、日期时间、账户、备注四个底部弹层；保存后保留分类与账户方便连续记账。
- **查看**：按日分组流水，今日/昨日标签、当日收支小计；关键词、月份、账户筛选；左滑露出编辑与删除。
- **分析**：收支结余汇总、预算执行进度、支出分类环形图（canvas 2d，失败降级为色块）、每日趋势柱状图（最多 62 天）、标签云、账户收支条；分类/标签/账户三个下钻入口。
- **管理**：账户、分类、标签的完整增删改；删除前校验是否被账单引用，被引用时拒绝并给出提示；标签从账单中摘除时保留账单本身。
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
3. 点击编译，模拟器应直接落在「记账」Tab。首次启动 `app.js` 的 `onLaunch` 会调用 `store.init()` 写入默认分类、标签、账户与空账本。
4. 想看有数据的效果：进入「账单 / 统计 / 我的」任一页，点「载入示例」。示例数据由 `utils/demo.js` 用固定种子生成近 62 天流水、近 3 个月工资与一组预算，**会覆盖现有账本**，已有数据时会先弹确认。
5. 真机预览重点验证：相册/拍照选图、剪贴板粘贴解析、保存后杀掉小程序重开数据是否还在。

`project.private.config.json` 是开发者工具的本机配置（含 `urlCheck: false` 等调试项），已被 `.gitignore` 排除，导入后由工具自行生成，不需要手动同步。

### 本地自检

```bash
# 冒烟测试：用 wx 桩件挂载全部 11 个页面并跑主要交互
node tools/smoke.js
# 预期输出：SMOKE: PASS (11 pages)

# 重新生成 8 张 Tab 图标（会覆盖 assets/tab/*.png）
node tools/gen-icons.js
```

冒烟测试覆盖：记账键盘与保存、账单筛选与左滑、统计模式切换与三维下钻、「我的」数据动作、账户/分类/标签 CRUD、预算保存、OCR 解析并预填（`38.50` 元 → `3850` 分）。

### 目录结构

```
grjz/
├── app.js                 启动入口，onLaunch 调 store.init()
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
│   ├── analytics.js       聚合、筛选、分组、预算进度
│   ├── format.js          日期与金额格式化
│   ├── ocr-parse.js       账单文字 → 记账草稿的正则解析
│   └── demo.js            示例账本生成器
├── tools/
│   ├── smoke.js           wx 桩件冒烟测试
│   └── gen-icons.js       生成 Tab 几何图标 PNG
├── assets/tab/            8 张 PNG（普通/选中各 4 张）
└── .workbuddy/            项目日志与元数据（不进小程序代码包）
```

`project.config.json` 的 `packOptions.ignore` 排除了 `.git`、`.gitignore`、`README.md`、`.workbuddy/`、`.taste-skill/`、`tools/`，这些内容不会被打进上传代码包。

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
| OCR 请求 | `wx.request` POST 用户自配的 HTTPS 端点 | **仅当配置了 `ocr_endpoint` 时才上传图片 base64** |

### 金额约定

- 存储、计算、预算、统计一律用整数「分」；`format.yuanToFen()` 负责输入转换，`format.money()` / `signedMoney()` 负责展示。
- `addBill()` 对金额做 `Math.round()`，避免浮点累加误差。
- 示例：`38.50` 元 → `3850` 分 → 展示 `38.50`，收入显示为 `+38.50`、支出为 `-38.50`。

### 页面渲染约定

`analytics.decorate()` 把账单补齐 `icon`、`categoryName`、`tagNames`、`tagsText`、`accountName`、`amountText`、`timeText`、`isIncome` 等展示字段；`groupByDay()`、`byCategory()` 等把金额与百分比预先格式化成文本。WXML 只做数据绑定，不放逻辑函数。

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
- **标签**：`id`、`name`、`use_count`（由 `syncTagCounts()` 从账单实时回算）、`created_at`。
- **账户**：`id`、`name`、`type`（`wechat` / `alipay` / `bank` / `cash` / `other`）、`initial_balance`（分）、`sort`、`created_at`。余额 = 初始余额 + 收入 − 支出。
- **预算**：`{ month, total_budget, category_budgets: { [categoryId]: 分 } }`，每月一条，`0` 表示不设。

### 首次启动默认值

`store.init()` 写入 10 个支出分类（餐饮、交通、购物、居住、娱乐、医疗、教育、通讯、人情、其他）、5 个收入分类（工资、兼职、理财、红包、其他）、8 个标签（聚餐、打车、买菜、通勤、订阅、旅行、必要、可省）、4 个账户（微信、支付宝、银行卡、现金），以及空账本与空预算。**不会写入任何示例流水。**

---

## 6. 核心模块 API

### `utils/store.js` — 数据层

| 分组 | 导出函数 |
|---|---|
| 初始化 | `init`、`K`、`uid` |
| 读取 | `getBills`、`getCategories`、`getTags`、`getAccounts`、`getBudgets`、`getMeta`、`setMeta` |
| 账单 | `addBill`、`updateBill`、`removeBill` |
| 分类 | `addCategory`、`updateCategory`、`removeCategory` |
| 标签 | `addTag`、`updateTag`、`removeTag` |
| 账户 | `addAccount`、`updateAccount`、`removeAccount` |
| 预算 | `getBudget(month)`、`setBudget(month, total, categoryBudgets)` |
| 清空密码 | `hasClearPassword`、`setClearPassword(pwd)`、`verifyClearPassword(pwd)`、`clearClearPassword` |
| 整体 | `exportAll`、`importAll`、`resetAll`、`applySeed`、`syncTagCounts` |

删除约束：分类或账户下仍有账单时返回 `{ ok:false, error:'IN_USE' }`；删除标签会从所有账单的 `tags` 中摘除该 id 但保留账单。`importAll()` 校验 JSON 合法性与 `bills` 数组形状，缺字段时回落到默认列表；**导入是覆盖式操作**。

**清空保护密码**：以加盐哈希写入 `meta.clear_password_hash`，不存明文、不进入 `exportAll()` 的 JSON、不上传。这是防误触的本地校验，不是密码学加密。`resetAll()`、`importAll()`、`applySeed()` 都会保留已设置的密码哈希，避免一次数据重建就把保护顺带解除；只有 `clearClearPassword()` 能关闭，且需先在页面里校验原密码。

### `utils/analytics.js` — 聚合

`decorate`、`filterBills`、`summary`、`groupByDay`、`byCategory`、`byTag`、`tagBreakdown`、`byAccount`、`accountBalances`、`accountGlyph`、`dailySeries`、`budgetProgress`、`stateOf`、`mapById`。

`filterBills` 支持 `start`/`end`/`accountId`/`categoryId`/`categoryIds`/`type`/`tagIds`/`tagMatch`/`keyword`/`noteKeyword`。`categoryIds` 与 `tagIds` 都是多选「命中任一」语义（留空即不限）；`categoryId` 单选、`tagIds` 默认「全部命中」的旧语义保持不变，供明细下钻使用。`keyword` 在备注、分类名、标签、账户名、金额纯文本中模糊匹配；`noteKeyword` **只匹配备注**，用于账单页把备注与分类、标签拆成彼此独立的筛选条件。`tagBreakdown(bills, tags, selectedIds)` 按标签分别给出 `count` / `income` / `expense` / `net` 及其格式化文本与 `selected` 标志；账单页传入「除标签自身外的筛选结果」，这样面板会随其它条件变化，又不会因为选中某个标签而塌成一行。`byTag` 保持不变以免影响统计页。`budgetProgress` 的状态阈值：`>=100` 为 `over`、`>=80` 为 `amber`，其余 `ok`。

### `utils/format.js` — 格式化

日期：`formatDate`、`formatTime`、`formatStamp`、`monthKey`、`today`、`thisMonth`、`addDays`、`addMonths`、`startOfWeek`、`startOfMonth`、`endOfMonth`、`dateRange`、`relativeLabel`、`shortLabel`。
金额：`money`（分 → `1,286.40`）、`signedMoney`、`yuanToFen`（非法输入返回 `null`）、`percent`、`clamp`。

### `utils/ocr-parse.js` — 文字解析

`parse(text, { accounts, categories })` 返回 `{ ok, amountFen, amountText, note, date, time, type, accountType, accountId, categoryId, missing, sourceText }`。

- **金额**：按权重取候选值 —— 带标签的金额（实付/付款金额/合计…）12 > `¥` 符号 10 > `N元` 8 > 独立两位小数 7 > 负数 6；过滤订单号等噪声行，金额需在 0–100 万元之间。
- **商户**：优先匹配「收款方/商户/付款给」等标签，其次按店名关键词，最后退化为短中文行。
- **时间**：支持 `YYYY-MM-DD HH:mm`、`M月D日 HH:mm`、纯日期、「今天/昨天 HH:mm」；解析不到则用当前时间。
- **收支/账户/分类**：收入关键词（已收款、入账、退款、工资…）判定 `income`；按「支付宝/微信/银行/现金」匹配账户类型；按商户名关键词映射到餐饮、交通、购物等分类。
- `missing` 列出未识别出的字段（金额缺失时 `ok:false`），供结果核对页提示用户。

### `utils/demo.js` — 示例账本

`buildDemo()` 用固定种子（`20261110`）生成可复现的近 62 天支出流水、近 3 个月工资、额外收入、4 个带初始余额的账户与当月预算。

---

## 7. 页面详解

### `index` 记账（Tab）

自绘 12 键键盘输入金额，长按退格清空；支出/收入切换时重新取对应分类（按最近使用排序、默认显示 9 个、可展开全部、带「管理」跳分类页）。顶部 hero 显示本月预算进度，点整块跳预算页。标签 / 日期时间 / 账户 / 备注四行各自打开底部 sheet：标签可多选并当场新建，账户单选并显示实时余额，备注用 textarea。`onShow` 会消费 `globalData.pendingEdit`（编辑草稿）与 `pendingDraft`（识别草稿）。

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
| 标签 | 多选 chip，「不限」表示留空；命中任一即可 |
| 备注 | 关键词输入，只匹配备注文本，留空即不限 |

分类、标签、备注三类彼此独立，可以都不选（不限）、只指定其中一个，或任意组合；账户与收支类型同理。汇总卡片的收入/支出/结余、笔数、按日分组列表全部随条件联动。

**标签收支**：保留在列表顶部，展开后列出**当前筛选条件下**出现过的每个标签的笔数、支出与收入，点行即按该标签进一步筛选，已选标签高亮并可一键清除。统计口径基于「除标签自身外的筛选结果」，因此改时间、账户、分类、备注或收支类型时面板会同步变化，同时选中标签后面板仍可继续切换其它标签。

其余：按日分组与当日小计、左滑编辑/删除（删除需 `showModal` 确认）、OCR 来源账单带「识别」角标。空状态区分「无账单」（可载入示例 / 去记一笔）与「筛选无结果」（重置全部筛选）。

### `stats` 统计（Tab）

时间维度：周（周一至周日，箭头 ±7 天）、月（月初至月末，箭头 ±1 月）、自定义（起止 date picker，起止颠倒自动交换，趋势最多取末 62 天）；可叠加账户筛选。展示收支结余汇总、预算执行卡（总额 + 分类进度）、支出分类占比环形图（canvas 2d，绘制失败降级为色块图例）、每日趋势柱（支出/收入切换、点柱显示金额）、标签云（前 16）、账户收支条。分类、标签、账户三处均可下钻到 `ledger`，带上 `start/end/accountId/title` 与对应维度 id。

### `mine` 我的（Tab）

合计余额卡（账户数 / 账单数）；5 个设置入口（账户、分类、标签、预算、截图识别）；OCR 接口配置 sheet（校验 `^https://`，写入 `meta.ocr_endpoint`，留空即回到本地解析）；载入示例（已有数据时确认覆盖）；导出 JSON（`exportAll` → 剪贴板 → 提示字符数）；从 JSON 恢复（`getClipboardData` → 确认覆盖 → `importAll`）；关于页入口（v1.0）。

**清空保护密码**：数据区新增「清空保护密码」行（显示已设置 / 未设置）。未设置时点「清空全部数据」只会提示先设置密码；设置需 4–32 位并两次确认。已设置时，清空会先弹出密码校验 sheet，密码错误给出提示且不改动数据；校验通过后仍有红色二次确认，确认才执行 `resetAll()`。修改密码或关闭保护都需要先输入原密码。密码哈希在本机 `meta` 里，`resetAll` / `importAll` / `applySeed` 都会保留它；忘记密码没有找回入口，需先导出 JSON 备份，再通过微信「设置 → 通用 → 存储空间」清理本小程序后重新进入。

> 注意：`载入示例账本` 与 `从 JSON 恢复` 同样是覆盖式操作，当前版本仍只靠原有的 `showModal` 确认，**未纳入密码校验**；密码保护的范围是「清空全部数据」这一项。

### `ocr` 截图识别

相册/拍照选图（`chooseMedia`，降级 `chooseImage`），复制到 `USER_DATA_PATH` 持久化；已配端点时显示「识别这张截图」。粘贴文字区可一键填入示例文本。解析结果进入核对卡：金额、收支切换、备注、分类/账户 picker、时间、缺失字段提示。确认后写 `globalData.pendingDraft` 并 `switchTab` 回记账页自动回填；也可「手动记」或「再试一次」。底部保留最近 5 条识别记录，可点开编辑。

### `ledger` 明细下钻

承接统计页的只读明细：按 URL 参数 `start/end/accountId/categoryId/tagId` 过滤，`setNavigationBarTitle` 显示下钻标题，展示收支结余汇总与按日分组；点条目通过 `pendingEdit` 回记账页编辑。

### `accounts` / `categories` / `tags` / `budget`

- **账户**：列表显示名称、类型、初始余额、实时余额、默认标记；新增/编辑 sheet 支持类型 picker 与初始余额；可设为默认（写 `meta.default_account`）；有关联流水时拒绝删除。
- **分类**：支出/收入分段；按最近使用排序并显示本月预算与账单数；编辑支持名称、emoji 图标、类型、本月预算（仅支出）；同名校验；删除时若有关联账单则拒绝。保存分类预算会同步 `setBudget` 当月记录。
- **标签**：按 `use_count` 排序并显示笔数与合计金额；新增/改名带重名校验；删除时从所有账单摘除标签但保留账单。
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

一旦启用路径 B，图片就离开设备，需要同步更新：隐私指引（增加「图片上传至识别服务」，用第三方还须列第三方信息共享）、备案备注与提审功能说明（把「不上传服务器」改成区分表述）、服务器域名登记。新增网络请求也可能拉长审核。**v1.0.0 默认不启用，保持纯本地口径。**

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
node tools/smoke.js                       # 11 页生命周期与主要交互
node --check <file>.js                    # 单文件语法
node -e "JSON.parse(require('fs').readFileSync('app.json','utf8'))"   # JSON 校验
node tools/gen-icons.js                   # 重新生成 Tab 图标
```

v1.0.0 基线实测：冒烟测试 PASS（11 页）、全部 JSON 解析正常、全部 JS 通过 `node --check`、11 个页面四件套齐全、8 张 PNG 文件头有效。

1.1（`dev`）冒烟测试在原有交互之外新增用例：`bills custom range + tag breakdown`、`bills unified sheet defaults + category/note/account`（默认本月且无生效条件、弹层内逐月翻与回到本月、分类多选命中任一、备注关键词、账户来源、条件摘要与角标、组合筛选、重置回本月）、`tag breakdown follows active filters`（标签收支随其它筛选条件收窄、选中标签后面板仍可切换），`mine clear-password guard` / `clear-all`（未设密码不放行、错误密码被拒且数据不变、正确密码才清空、清空后密码保留、`applySeed`/`importAll` 后密码保留），以及 `index keypad + save`（保存不写库、确认层明细正确、取消不写库且表单保留、确认后才新增）、`index edit requires confirmation`（编辑也弹确认、取消不改数据、确认不新增账单）。全部 PASS。

### 发布通道（重要）

本小程序的**开发权限已托管给 WorkBuddy 第三方平台**（mp 后台「设置 → 第三方平台授权管理」可见，授权时间 2026-11-10 11:14，权限集含「小程序代码管理」「开发平台账号管理」等）。因此「管理 → 版本管理」显示「开发管理已禁用：开发权限已托管给第三方，不能在此进行开发管理」，**后台无法直接提交审核或发布**；按平台规则，托管期间所有发布操作必须由第三方平台完成。

- **默认路径**：应用卡「分享 → 绑定已有小程序」→ 发体验版 → 发布正式版。应用卡 `localDir` 必须指向本工程目录，已修正为 `D:\workbuddy_workspace\grjz`（原指向已不存在的 C 盘副本）。
- **若要回到原生路径**：在 mp 后台「设置 → 第三方设置 → 解除授权」解除 WorkBuddy 授权，之后才能用微信开发者工具上传并在后台版本管理里提审、发布。这会失去托管发布能力，需自行决定。

无论走哪条通道，备案号下发都是提审与发布的前置条件。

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

版本号在上传／发布界面填写，不属于代码，Git 管不到。v1.0.0 备注建议写「首个版本：本地记账、统计、预算、截图文字录入」；托管通道由应用卡发布界面填写，原生路径在微信开发者工具「上传」时填写。

---

## 12. 版本管理与协作

### 分支模型

| 引用 | 状态 | 用途 |
|---|---|---|
| `main` | 已推送到 GitHub 私有仓库 | 提审基线分支，不直接开发 |
| `v1.0.0` | 附注标签 | 含 README 的 1.0 基线快照，用于回滚与审核期热修 |
| `dev` | 已创建，当前开发分支 | 1.1 功能开发（时间段/标签筛选、清空密码） |

> 工作目录已切到 `dev`：应用卡 `localDir` 指向的目录现在包含 1.1 代码，预览面板与后续发布体验版都会看到新功能。若需要发布冻结的 1.0，请临时切回 `main`，或用 `git worktree add ../grjz-release v1.0.0` 建独立目录并把应用卡路径指过去。

> `v1.0.0` 标签指向包含 `README.md` 的文档提交，下载该标签的源码包即可获得完整文档；其小程序功能代码与首版基线完全一致。

发布 1.0 时被打包的目录内容必须是完整基线：托管通道读应用卡 `localDir` 指向的目录，微信开发者工具按导入目录上传，两者都不认识 Git，所以 tag 的作用是「随时能还原出 1.0 那份文件」，而不是「发布时自动切换」。审核中的版本在后台是独立快照，之后本地开发不影响。

### 审核期热修

```bash
git worktree add ../grjz-release v1.0.0   # 检出 1.0 到独立目录，只用于上传与热修
# 在 ../grjz-release 修复、提交、打 v1.0.1、重新上传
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
| 1.1 已实现 | 账单页统一筛选弹层（时间 / 账户 / 分类 / 标签 / 备注 / 收支类型，默认本月、即时生效、顶部单一入口）、按筛选结果统计的标签收支面板；清空全部数据的自定义密码保护 |
| P0（1.1 剩余，不碰合规与数据结构） | 删除撤销、复制上一笔 / 常用账单、保存成功反馈 + 今日合计、分类与 Tab 图标去 emoji 换统一线性图标、导出 CSV / 备份提醒、本地快照防误清空 |
| P1 | 组合筛选中的金额区间与时间范围细化、搜索高亮、预算日均可用额与超支预警、账户间转账、统计环比/日历热力、无障碍角色标签与点击区 |
| P2（需重新评估合规） | 云同步 / 账号体系、分享账本与多人协作、纯本地分账（AA）、真实云端 OCR |

**合规红线**：云同步会推翻备案备注与隐私指引中「数据仅保存在用户设备本地」的口径；分享 / 协作 / 评论与已提交的「不包含 UGC」声明直接冲突，个人主体还容易被判社交类目。1.1 若修改 `store.js` 的 key 或账单字段，必须兼容 1.0 用户手机上已有的 Storage 数据并写迁移逻辑。

---

## 14. 已知限制与常见问题

| 问题 | 说明 |
|---|---|
| 换手机数据没了 | 设计如此，无云同步；用「我的 → 导出 JSON」备份 |
| 删错了能不能撤销 | 目前不能，删除与清空均不可撤销 |
| 点了「保存这一笔」怎么没记上 | 保存后会先弹信息核对层，需再点「确认记下」才真正写入；点「返回修改」或遮罩不会记录 |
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
