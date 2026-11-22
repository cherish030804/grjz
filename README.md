# 分厘 · 个人记账小程序

> 原生微信小程序 · 纯本地存储 · 无服务端账号、无后端、无云同步 · **v1.2.0（已发布上线）**
>
> **v1.2.0** 已于 2026-11-15 打附注标签并设为提审基准，2026-11-16 重指到包含 1.7.6-dev 修复与文档清理的最新提交；汇总 1.2.0-dev ~ 1.7.6-dev 全部开发改动（本机账号隔离、UI 精修、数据韧性、规则 / 周期 / 转账 / 健康页、Excel 判重与时间格式治理、全项目审视修复、写失败原子性与账号切换崩溃恢复等）。上传／发布界面版本号填 `1.2.0`；`v1.1.0` 降为历史基线，仅用于回滚。**2026-11-20 正式上线**：备案号 `赣ICP备2026031537号` 下发、正式版审核通过，用户在托管面板点「发布」后上线。《用户隐私保护指引》填写稿与逐字段填法见 `.workbuddy/reports/2026-11-15-用户隐私保护指引填写稿.md`，四类信息经全量审查无漏报无多报，详见 §10、§11。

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
| 本地优先 | 全部业务数据写入 `wx.setStorageSync`，无服务端登录、无 openid、无数据库；本机账号只是本地分桶标识 |
| 不制造黑箱 | 展示字段由 `utils/analytics.js` 预先算好，WXML 里不写函数调用与复杂表达式 |
| 金额零误差 | 所有金额以**「分」为单位的整数**存储与计算，展示时才格式化为元 |
| 演示数据可控 | 首次启动只写默认分类/标签/账户，示例流水必须由用户主动点「载入示例」才会写入 |
| 无隐式联网 | 全工程唯一网络请求在 `pages/ocr/ocr.js`，且仅当用户自行配置了识别端点才触发 |

### 版本定位

v1.2.0 是**当前已上线版本**（2026-11-20 正式发布；v1.1.0 / v1.0.0 为历史基线），包含 16 个页面、完整的记账—查看—统计—管理闭环、本机账号下多套账本隔离、一套可复用的 WXSS 设计系统，以及规则 / 周期账单 / 转账 / 数据健康 / Excel 导入导出备份等能力。它**不包含**真实云端 OCR、服务端账号体系、云同步、支付、社交或内容发布能力——数据仍只存本机 Storage，唯一网络请求仅在有自定义识别端点时才触发。

历史基线 `v1.1.0` 相对 `v1.0.0` 的差异（按落地顺序，存档记录）：账单页的**统一筛选弹层**（时间 / 账户来源 / 分类 / 标签 / 收支类型 / 备注，默认本月）、按筛选结果统计的标签收支面板、「清空全部数据」的自定义密码保护、保存与编辑前的**信息核对弹层**、首页的**账户／备注常驻首屏 + 数字键盘缩小**，以及**分类 5 列多行网格 + 拖动排序**（首页长按图标或点「排序」、分类管理页点「拖动排序」均可调整，松手即保存；管理页可「恢复智能排序」）。

后续又补上三块：**标签全链路管理**（记账页标签弹层可直接新增/删除并跳转标签管理页，标签管理页行内 × 可删；三处标签统一按「最近使用」排序）、**截图识别备注改为「付款对象 + 交易单号」**（如 `拼多多 450000054620261111413599748`），以及**安卓原生输入框文字/数字错位的彻底修复**——根因是 fixed 弹层/页面遇上微信默认的 `adjust-position` 上推，只有原生 input 的文字层跟着移动，被画到上一行 label 上；现在全站输入框统一关闭 `adjust-position`；含输入框的弹层改成位置全静态的 `.sheet-form`（键盘弹起时不移动任何节点，原生层与 WebView 就不会错开），并去掉会干扰原生渲染的 transform 动画、大 line-height 与 tnum 字形开关。

再往下把**标签拆成支出 / 收入两套独立内容**：标签新增 `type` 字段，两套各有默认标签、各自的增删改名与使用情况，互不共用；记账页按当前收支类型只显示对应一套，切换时自动清空另一套的已选标签，账单筛选按「仅支出 / 仅收入」收窄候选，标签管理页用顶部切换管理两套。两套**共用完全相同的规则**（最近使用优先、本套内重名校验、删除时从账单摘除但保留账单）。旧版本没有 `type` 的标签会在启动时按账单引用自动迁移，两边都用过的会拆成两个并改挂收入账单；用户主动删空某一套不会被自动补回。这些改动都只在本地完成，不改变「数据仅存本机、无账号、无 UGC、无新增联网」的合规口径，也不改动账单数据结构。

最新一轮做了两件事：**标签弹层重做**（两段小字说明收进标题旁的 `?`，常驻的新增输入行收进右上角 `＋` 点开才出现，删除改成**长按标签**确认，chip 加大到 64rpx，弹层只剩标题、标签、可选输入行和底部「完成」），以及**「我的」页的 Excel 备份与恢复**——按近 3 / 6 / 12 个月或全部导出 `.xlsx`（两页：账单 + 字段说明），可通过微信发送到「文件传输助手」保存；换手机后用「导入 Excel」从聊天里选回该文件，按表头映射、自动补建缺失的分类 / 标签 / 账户，并在预览里给出「可导入 / 重复跳过 / 无效行」后追加写入。xlsx 的读写是自己实现的（`utils/zip.js` + `utils/inflate.js` + `utils/xlsx.js`），因为小程序运行时没有 zlib；导出用 store 不压缩，导入同时支持 Excel / WPS 保存后的 deflate 压缩。整个过程仍然**不联网**。

### 1.2 开发改动（v1.2.0-dev：本机账号 + 全站 UI 精修）

本轮在「我的」页加入**本机账号**，并统一精修当时全部 11 个页面的视觉。核心边界：**登录不是服务端登录，数据一步都没有离开设备。**

**登录方式与三态**

| 状态 | 界面 | 行为 |
|---|---|---|
| 未登录（游客） | 顶部深色卡片显示「点击登录」，状态条说明当前是本机账本 | 可正常记账、统计、备份；账本记在「本机账本」这一独立身份下 |
| 已登录 | 显示微信头像、昵称、账号短码（`FL-XXXXXX`）与当前账本笔数 | 使用本账号自己的一整套账本 |
| 切换中 | 卡片描边高亮、状态条变琥珀色，底部弹层列出所有身份 | 点一行即整体换入对应账本；也可添加账号、编辑资料、退出登录 |

「微信授权登录」用的是微信前端提供的 `button open-type="chooseAvatar"`（头像选择）与 `input type="nickname"`（昵称填写）。**不调用 `wx.login`、不换取 openid / unionid、不发起任何网络请求**；头像临时文件复制到 `USER_DATA_PATH` 持久化，昵称、头像路径与随机生成的账号短码只写 `wx.setStorageSync`。账号短码与微信身份没有任何关系，仅用于本机界面区分。

**数据隔离（整套账本按账号区分）**

活跃账本永远是原来那 6 个 key（`bills/categories/tags/accounts/budgets/meta`）——**页面代码、账单字段、导出格式与页面流程一概不改**（1.3 起 `rules/templates/recurring` 也随存档一起换入换出，1.5 起转账只作为账单里的可选字段，不新增 key）。每个身份另有一份完整存档 `fenli.v1.profile.<id>.data`：

```
切换 = 把当前活跃账本（9 个 DATA_KEYS）完整写入「当前身份」的存档
     → 再把「目标身份」的存档写回这些活跃 key
     → 清空撤销日志，更新 fenli.v1.identity.activeId
```

- 同一时刻只有一份活跃数据，账单引用的 `category_id` / `account_id` / `tag_id` 始终和当前账本自洽，**不会串号**。
- 先存后载，任一步失败即回滚活跃数据且不改 `activeId`；切换还会清掉编辑/OCR 草稿、未提交的保存核对层与指向旧账本 id 的筛选条件，**不会把上一个账号的数据带进新账号**。
- 每个新账号以一套空白账本起步（默认分类/标签/账户），**不会重复写入**已有账单；每个身份的账本在切换时完整存回，**不会丢失**。
- **兼容旧数据**：老用户没有 `fenli.v1.identity` key，`identity.init()` 会落为「未登录 / 本机账本」，已有账本原样不动。首次登录把这份老账本**过户**给第一个账号（移动而非复制），游客身份重置为空白起点；老数据只有一份、不重复。
- 存档 key 故意不放在 `store.K` 里，`resetAll()` 只清活跃账本，不会误删其它身份的备份。

**约束与注意**

- 备份是**按账号分别导出**的：JSON / Excel 只含当前活跃账号的账本。换手机时请逐个账号切换后分别导出，再分别导入。
- 清空保护密码存在各自的 `meta` 里，因此**每个账号独立**；`exportAll()` 仍不含密码哈希。
- 每个身份会多占一份完整账本的 Storage。微信单 key 上限 1 MB、总上限约 10 MB，账号多或账单量大时请先导出备份再精简。
- 不提供账号删除入口，避免误删整套账本；卸载微信或清理小程序数据会连同所有存档一起丢失。

**UI 精修**：沿用白底 + 近黑墨色 + 薄荷绿配色，在 `app.wxss` 补齐层级变量、统一字阶／卡片描边／按钮按压反馈／分段控件／空状态与表单边界，新增 `max-width: 340px` 与 `min-width: 480px` 两档版心适配和 `prefers-reduced-motion` 降级；全部页面统一安全区底部留白与点击反馈。首页「整页一屏」的高度、真机输入框适配链路（`adjust-position=false` + 键盘抬升、`.sheet` 无 transform）均未改动。

### 1.3–1.7 开发版本（已合入 `main` / `dev`，未打标签，非提审基准）

> **重要**：以下内容已全部并入 `v1.2.0`，即**当前已上线版本**（2026-11-20 发布）。若日后要从干净基线重建上传包，用 `git worktree add ../grjz-release v1.2.0` 检出一标签一致目录并把应用卡 `localDir` 指过去，避免把后续开发中的改动打进包。完整分析见 `.workbuddy/reports/2026-11-13-竞品对标与功能建议报告.md`。

按「纯本地可信、可恢复、可带走」的路线分三批落地，三批均**不新增后端、云函数、云同步或任何隐式联网逻辑**：

| 批次 | 版本 | 做了什么 |
|---|---|---|
| 第一批 | `1.3.0-dev` | 数据韧性：导出带 `schema: 1` 与 `fields` 清单；新增 `rules/templates/recurring/undo` 四个 key 且老数据读不到即当空数组；**最近 20 条增量撤销日志**（整体操作走 `USER_DATA_PATH` 检查点文件，不撑大单 key）；数据健康页（容量看板、账号存档占用、引用完整性自检、Beancount / ledger 纯文本导出）；按账号备份提醒；`rules/templates/recurring` 一并进账号存档，`undo` 不进、切换账号时清空 |
| 第二批 | `1.4.0-dev` | 录入效率与分析：本机规则引擎「备注包含 X → 分类 / 账户 / 标签」（只填空值，不覆盖用户已确认的选择）、常用模板与「复制上一笔」、中文账单导入向导（来源识别 / 表头行探测 / 列映射 / 交易单号判重 / 不计收支与退款跳过）、预算滚存与日均可用、环比、支出日历热力、现金流去向 |
| 第三批 | `1.5.0-dev` | 周期账单与订阅看板（本地模板、打开时比对到期、**由用户确认后**补记，补记与模板推进用一条检查点撤销同进同退）、账户间转账（**成对账单 + `pair_id` + `transfer_side`**，统计口径统一排除、账户余额保留、整对删除）、无障碍点击区与对比度、默认分类图标去 emoji 并写 `icon_version: 2` 幂等迁移 |
| 后续修订 | `1.6.0-dev` | 历史引用治理：账单写入时冻结 `category_name` / `account_name` / `tag_names[]`；删除分类 / 标签改为「归档名字后删实体」；Excel 导出写显式占位并附「引用异常」页、回导不猜「其他」；自检区分「已归档」与「真孤儿」；账单详情弹层、弹窗内就地编辑、首页表单重置、使用说明页 |
| 后续修订 | `1.7.0-dev` | 真孤儿闭环：数据健康页「批量修复失效引用」（用户显式选目标分类 / 账户 + 二次确认 + 检查点可撤销，已归档快照不动）；本机导出文件看板与白名单清理；删除确认文案显性化；说明页补「删除与改名后的历史账单」；导出弹层关闭后清空筛选条件 |
| 后续修订 | `1.7.1-dev` | Excel 导出的日期 / 时间等文本列改为**显式文本格式**（`numFmtId=49` + `quotePrefix`），修复在 Excel / WPS 里编辑后被重新解析成日期序列号、时间小数，导致同一列横杠 / 斜杠 / 数字混排；金额列保持数值；说明页写明口径与边界。只改导出样式，不动数据结构与页面结构 |
| 后续修订 | `1.7.2-dev` | 导入判重分级（参考 bea / Firefly III / Actual）：布尔内容键改**按条数抵扣**、稳定 ID / 交易单号 / 内容匹配 / ID 冲突分开统计，新增 `duplicateMode` 三策略；预览页加策略切换、重复原因分布与明细，0 笔可导入时按钮不再禁用并给明确结论与「全部导入」出路 |
| 后续修订 | `1.7.3-dev` | 修复 **Excel 导入后账单时间显示 `NaN:NaN`**：确立「库里 `bill.time` 恒为完整时间戳、Excel 时间列恒为 `HH:MM`」的唯一契约，新增 `utils/bill-time.js` 统一时钟解析与归一；导入支持斜杠 / 中文 / 8 位连写 / 日期序列号 / 时间小数 / 12 小时制 / 全角 / 引号等写法；全站写入口与展示层收口；启动时、恢复备份、载入示例与进入账单页时幂等迁移历史脏 `time`；判重内容键统一按 `YYYY-MM-DD + HH:MM` 比对 |
| 后续修订 | `1.7.4-dev` | 修复 **Excel 里把「10 点」写成 `10.00` 时导入后变成 `12:00`**：`clockOf` 补齐点号 / 纯整点写法（原先落在 `1..1000` 解析空洞被当成「看不懂」），并让时间兜底显性化——`planImport` 返回 `timeUnknownRows` / `timeBlank` / `timeSuspects`，预览页列出具体行号与原值、提示改写法与「疑似之前按 12:00 写坏的旧记录」；导出说明页与导入说明同步 |
| 后续修订 | `1.7.5-dev` | 全项目审视后的批处理：修账单编辑二次确认层字段名错位（8 处全空白）、金额上限空格/`¥` 被当成 0 元、完整性检查把转账分类占位误报为真孤儿并会被批量修复改写、编辑保存抹掉已删除标签的冻结名字；补齐写失败原子性（不记假 undo / 不推进周期模板）、账号切换写 state 失败回滚、撤销假成功、英文收支值、带字母前缀的交易单号判重、xlsx 行号与自闭合空行、1904 日期系统、转账配对四项校验、OCR 收支方向噪声词；`check-pages` 新增 WXML 字段引用静态护栏 |

**几个必须记住的口径**

- **撤销**：单笔增删改记受影响的实体；清空 / JSON 恢复 / Excel 导入 / 删档案 / 删转账 / 周期补记走完整账本检查点，一次撤销整体退回（Excel 导入含新建分类 / 标签 / 账户与规则命中次数）。切换账号、登录、退出一律 `clearUndo()`，日志不跨账号。
- **中文账单导入**：微信 / 支付宝导出的加密 zip 与 GBK CSV 不支持，引导用户解压后用 Excel / WPS 另存为 `.xlsx`（UTF-8）再选进来。不内置解密与 GBK 码表。
- **转账**：一笔转账写「转出 + 转入」两条等额账单，`analytics.js` 的收支 / 分类 / 标签 / 账户收支 / 趋势 / 预算进度与 `insight.js` 的 `inMonth()` 统一排除 `pair_id`；**只有 `accountBalances()` 用全量账单**，一个账户减、一个账户加，合计不变。`groupByDay()` 仍把转账行显示出来，但不进当日合计。转账行禁止单条编辑，删除整对走 `removeTransferPair()`。
- **周期账单**：没有后台定时、没有推送。新建模板从今天起算到期，下一个周期才提醒，不倒补历史账单；补记一次最多 12 期。订阅看板按「订阅 / 会员 / 自动续费 / 包月 / 包年」标签聚合近 12 个月实际支出，估算年化与下次扣费日，只读、不联网、不改账单。
- **默认图标**：新装默认分类用单字（食 / 行 / 购 / 居 / 娱 / 医 / 学 / 讯 / 礼 / 他，薪 / 兼 / 财 / 包 / 他）；老账本启动或导入旧备份时按 `is_default` + 默认 id 幂等迁移，用户自定义图标原样保留。
- **历史名字与孤儿修复**：删除分类 / 标签是「归档」——实体没了，账单靠冻结的名字显示与导出；改名则实体还在，历史账单按 id 跟着显示新名。只有「连名字快照都没有」的真孤儿才提供批量修复，目标必须由用户显式选择、类型要匹配、确认后走检查点可撤销；绝不自动填「其他」，也绝不改写已归档快照。
- **本机导出文件**：`utils/export-files.js` 只认 `分厘账单_*.xlsx` 与 `分厘账本_*.txt`，按文件名白名单逐个 `unlinkSync`；撤销检查点、头像、截图与账本数据一律不碰。清理需二次确认。

---

## 2. 功能总览

### 页面清单

`app.json` 注册 **16 个页面**，其中 4 个为底部 Tab（1.0–1.1 共 11 页，1.3 增 1 页、1.4 增 1 页、1.5 增 3 页）。

| 页面 | 路径 | 类型 | 定位 |
|---|---|---|---|
| 记账 | `pages/index/index` | Tab | 账户与备注常驻首屏、缩小版自绘键盘、分类多行网格与拖动排序、保存前信息核对弹层、右上角表单重置（二次确认），支持编辑与 OCR 草稿回填 |
| 账单 | `pages/bills/bills` | Tab | 统一筛选（时间／账户／分类／标签／备注／收支类型，默认本月）、标签收支、左滑详情/编辑/删除，详情弹层完整展示长备注与交易单号 |
| 统计 | `pages/stats/stats` | Tab | 周/月/自定义区间分析、图表与三维下钻 |
| 我的 | `pages/mine/mine` | Tab | 本机账号登录 / 切换 / 退出、数据总览、设置入口、使用说明入口、Excel 与 JSON 备份 / 恢复 |
| 截图识别 | `pages/ocr/ocr` | 普通页 | 把截图文字/粘贴文字解析成记账草稿 |
| 明细下钻 | `pages/ledger/ledger` | 普通页 | 承接统计下钻的只读明细列表 |
| 账户管理 | `pages/accounts/accounts` | 普通页 | 账户 CRUD、初始余额、默认账户 |
| 分类管理 | `pages/categories/categories` | 普通页 | 分类 CRUD、图标、分类预算、拖动排序与恢复智能排序 |
| 标签管理 | `pages/tags/tags` | 普通页 | 支出 / 收入两套标签的切换与增删改、各自的最近使用排序与使用情况统计 |
| 预算设置 | `pages/budget/budget` | 普通页 | 按月设置总预算与分类预算 |
| 关于 | `pages/about/about` | 普通页 | 静态说明：做什么、不做什么、数据存在哪 |
| 数据健康 | `pages/health/health` | 普通页 | Storage 容量看板、各账号存档占用、引用完整性自检、真孤儿批量修复、本机导出文件看板与清理、撤销上一步、Beancount / ledger 纯文本导出 |
| 规则与模板 | `pages/rules/rules` | 普通页 | 本机自动分类规则、常用模板、复制上一笔 |
| 周期账单与订阅 | `pages/recurring/recurring` | 普通页 | 周期模板 CRUD、到期待补记确认、订阅年化看板 |
| 账户间转账 | `pages/transfer/transfer` | 普通页 | 成对转账录入、账户余额、转账记录与整对删除 |
| 使用说明 | `pages/guide/guide` | 普通页 | 七节手风琴：周期 / 订阅 / 转账 / 撤销 / 数据健康 / 删除与改名后的历史账单 / 规则模板，统一写「是什么 / 怎么用 / 怎么改 / 怎么清理」（纯静态，不读写数据） |

### 核心能力

- **录入**：缩小版 12 键自绘键盘（0–9、小数点、退格；键高 54rpx、字号 34rpx），限 2 位小数 / 9 位长度；退格单击删一位、长按清空；支出/收入切换；**账户以横向 chip 常驻、点一下即切换，备注以输入框常驻、打开页面就能打字**（聚焦时数字键盘让位给微信输入法，点「完成」或输入框外任意处自动切回）；标签多选与日期时间保留底部弹层；分类改为 **5 列自适应多行网格**（默认两行 10 个，超过可点「展开其余」），常规机型整页一屏无需上下滚动；保存后保留分类与账户方便连续记账。
- **查看**：按日分组流水，今日/昨日标签、当日收支小计；关键词、月份、账户筛选；左滑露出「详情 / 编辑 / 删除」三个操作。**详情**弹层把这一笔的全部字段摊开（收支、分类、账户、日期、时间、标签、备注、来源、转账方向、周期模板、创建与修改时间、记录 ID），长备注与交易单号在这里完整换行、不做省略号截断，并提供「编辑」直达入口；转账的详情会标出「不计收支」并阻止单条编辑。
- **分析**：收支结余汇总、预算执行进度、**支出分类环形图 + 收入分类榜（两套分开）**、每日趋势柱状图（最多 62 天）、**支出标签榜 / 收入标签榜（两套分开）**、账户收支条；分类/标签/账户三个下钻入口。
- **管理**：账户、分类、标签的完整增删改，记账页标签弹层里点 `＋` 可直接新增、长按标签可直接删除；**删除分类 / 标签时先把当时的名字冻结到历史账单上再删实体**（账单保留原 id，展示、统计与导出都用快照名，历史语义不丢），账户因带余额仍是「有流水即拒绝删除」。**支出与收入各有独立的一套分类与标签**，两套都按**最近使用**排序，且共用同一套增删、改名、重名校验规则。全站统一「按收支分开管理」：记账页按当前收支只给一套、分类/标签管理页用分段切换、账单页筛选与标签收支面板分两组、统计页两套各自成榜、Excel 导出筛选分两个独立区块；归属判定统一走 `store.scopeOf()`，同名跨套按 `id` 区分、绝不按名字合并。
- **预算**：按月独立设置总额与逐分类额度，实时预览进度与超支变色；80% 转琥珀色、100% 以上标为超支；可开启「滚存上月结余」，并查看本月剩余日均可用与按当前速度的预计超支日。
- **数据**：一键导出整本账本为 JSON（经系统剪贴板）、从 JSON 恢复、清空全部、载入示例账本；导出带 `schema` / `fields`，可另存 Beancount / ledger 纯文本；最近 20 步可撤销；数据健康页看容量、账号存档、引用完整性，并对真孤儿做「用户选目标 → 二次确认 → 检查点可撤销」的批量修复。**Excel 导出对「分类/标签已删除」的账单写显式占位（`（已删除分类：餐饮）`）并附「引用异常」页，回导时这类行列为「需人工处理」，不猜默认值。** 每次导出的 Excel / 纯文本文件会留在本机，「数据健康 → 本机导出文件」可按白名单查看数量与占用并一次清理。
- **效率**：本机规则按备注预填分类 / 账户 / 标签（不覆盖手动选择）、常用模板一键带回记账页、复制上一笔；中文账单 `.xlsx` 导入带列映射向导与交易单号判重。
- **周期与转账**：固定收支用本地周期模板，打开时提示到期期数、确认后一次补记；账户间转账按成对账单记录，不虚增收支、只改变账户余额，并支持整对删除与撤销。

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
# 冒烟测试：用 wx 桩件挂载 app.json 里全部 16 个页面并跑主要交互（含 Excel 往返、账号隔离、转账与周期补记）
node tools/smoke.js
# 预期输出：SMOKE: PASS (16 pages)

# 静态校验：16 个页面的 WXML 标签配对、事件处理函数是否存在（页面清单从 app.json 动态读取）
node tools/check-pages.js

# 重新生成 8 张 Tab 图标（会覆盖 assets/tab/*.png）
node tools/gen-icons.js
```

冒烟测试覆盖：记账键盘与保存、首页账户 chip 与备注输入／键盘自动切换、账单筛选与左滑、**账单详情弹层（长备注原样返回、转账标记与「不可单条编辑」）**、统计模式切换与三维下钻、「我的」数据动作、账户/分类/标签 CRUD、预算保存、OCR 解析并预填（`38.50` 元 → `3850` 分）、付款对象＋交易单号组合备注、清空密码保护、保存前核对、分类多行网格与两处拖动排序及持久化、标签最近使用排序与两处增删、**支出/收入两套标签的隔离、同名跨套、切换清理、筛选收窄与旧数据迁移拆分**、键盘抬升与弹层/输入框样式的静态回归校验（会逐个检查每个 `<input>` 都关掉了 `adjust-position`）。Excel 部分单独覆盖：`inflateRaw` 与 Node `zlib` 在 3 档压缩等级 × 5 组样本上逐字节一致、xlsx 中文/emoji/引号往返、按时间段筛选的行数、**组合筛选纯函数 14 条断言（分类/标签/备注/收支/账户/金额/转账/精确日期）**、8 项条件叠加后预览笔数 = xlsx 行数 = 结果弹层 = 说明页导出条件、**分类/标签四个收支分组隔离、切收支自动清理另一套、按组「不限」不误清、禁用组点击有反馈**、0 笔不静默与分享手势回归、导出文件的表头与说明页、**剪贴板 TSV/CSV/引号单元格解析（备注大量逗号也不误判分隔符）**、**导入失败路径 7 种全部有反馈 + 粘贴导入兜底完整写入**、导入的行数/重复/无效行统计、新分类/标签/账户的补建与挂接、再次导入全部判重，以及标签弹层新结构的静态守卫（有 `＋`、有长按删除、输入行默认隐藏、不许再出现小字说明）。全站口径统一后另补 `scope split everywhere: bills filters / tag panel / stats boards`：账单筛选两组不串套、两套各选一个时摘要分开写且角标各算一项、按组「不限」只清本组、切收支只 prune 另一套而保留本套、禁用组点不动且有反馈、标签收支面板分区、统计页两套标签榜与收入分类独立成榜、旧「支 / 收」小标记彻底移除。

1.3 / 1.4 / 1.5 又分层补了用例：**1.3** 旧 Storage 无新 key、undo 增删改 / 批量导入 / 清空检查点、账号切换清 undo、schema 导出与旧备份导入、一致性自检与容量、Beancount / ledger 分录；**1.4** 规则预填且手动选择优先、规则与模板 CRUD / 用模板 / 复制上一笔、中文账单导入向导（来源、列映射、不计收支、退款、交易单号判重）、预算滚存 / 日均可用 / 环比 / 热力 / 现金流与统计页接线、`rules` / `templates` 按账号隔离；**1.5** 默认图标迁移幂等且自定义图标不受影响、转账成对写入 / 统计口径排除 / 账户余额守恒 / 整对删除 / 撤销 / 配对自检、周期日月边界（周日 `day=0`、隔周、小月落到月末）与补记撤销同进同退、订阅看板、两个新页面的表单校验与入口、模板与转账按账号隔离、新模块无网络调用且无默认 emoji、**账单就地编辑弹层（不跳首页、不写 `pendingEdit`、二次确认前不落库、`id` / `created_at` 保留）**、**首页表单重置（未勾选确认不生效、只清表单不动账单）**、**使用说明页六节齐全且入口带 `key` 参数**、**已删除分类/标签的账单（写入冻结快照、删除不抹引用、展示与统计用快照名、导出写显式占位、回导列「需人工处理」且不猜默认值、真孤儿才报异常、`backfillRefNames` 幂等）**。`smoke.js` 与 `check-pages.js` 都从 `app.json` 动态读页面清单，新增页面不会漏测。全部 PASS（16 页）。

### 目录结构

```
grjz/
├── app.js                 启动入口，onLaunch 调 store.init() 与键盘高度广播
├── app.json               16 页注册、window、4 个 Tab、lazyCodeLoading
├── app.wxss               全局设计系统（CSS 变量 + 可复用类 + 无障碍点击区）
├── sitemap.json           允许全站索引
├── project.config.json    项目配置、AppID、packOptions.ignore
├── components/
│   └── note/              信息图标 + 说明层（全站唯一的「点开再看」说明入口）
├── pages/                 16 个页面，每个 js/json/wxml/wxss 四件套
│   ├── index/  bills/  stats/  mine/     4 个 Tab
│   ├── ocr/  ledger/                     识别与明细下钻
│   ├── accounts/  categories/  tags/  budget/   管理页
│   ├── about/  health/  rules/          关于、数据健康、规则与模板
│   └── recurring/  transfer/            周期账单与订阅、账户间转账
├── utils/
│   ├── store.js           本地 Storage 数据层（CRUD、导入导出、重置）
│   ├── reorder.js         分类/标签排序策略与拖动命中/换位的纯函数
│   ├── keyboard.js        键盘高度广播、页面级留白、Page 适配注入
│   ├── excel-bills.js     账单 ⇄ Excel 的字段映射、导出范围、导入校验与判重
│   ├── bill-time.js       账单时间唯一口径（HH:MM ⇄ YYYY-MM-DD HH:MM:SS）与历史脏数据迁移
│   ├── bill-edit.js       账单就地编辑的表单归一与金额键盘复用（1.6）
│   ├── version.js         版本号单一来源（about / mine 展示）
│   ├── xlsx.js            xlsx 生成与解析（inlineStr / sharedStrings / 日期序列号 / 文本格式列）
│   ├── zip.js             zip 读写（写 store、读 store + deflate）与 CRC32
│   ├── inflate.js         纯 JS 的 raw DEFLATE 解压
│   ├── analytics.js       聚合、筛选、分组、预算进度（1.5 起统一排除转账）
│   ├── format.js          日期与金额格式化
│   ├── ocr-parse.js       账单文字 → 记账草稿的正则解析（实付优先）
│   ├── identity.js        本机身份与账号存档切换（1.2）
│   ├── health.js          容量看板、账号存档统计、引用完整性自检与真孤儿修复（1.3 / 1.7）
│   ├── export-files.js    本机导出文件白名单扫描与清理（1.7）
│   ├── beancount.js       Beancount / ledger 纯文本导出，转账合并为资产划转（1.3）
│   ├── rules.js           自动分类规则、模板与命中计数的纯函数（1.4）
│   ├── insight.js         滚存、日均可用、环比、日历热力、现金流（1.4）
│   ├── recurring.js       周期模板、到期计算、补记载荷与订阅看板（1.5）
│   ├── transfer.js        成对转账构造、统计排除与配对聚合（1.5）
│   └── demo.js            示例账本生成器
├── tools/
│   ├── smoke.js           wx 桩件冒烟测试
│   ├── check-pages.js     WXML 标签配对与事件绑定静态校验
│   └── gen-icons.js       生成 Tab 几何图标 PNG
├── assets/tab/            8 张 PNG（普通/选中各 4 张）
└── .workbuddy/            项目日志与元数据（不进小程序代码包）
```

`project.config.json` 的 `packOptions.ignore` 排除了 `.git`、`.gitignore`、`README.md`、`.workbuddy/`、`tools/`，这些内容不会被打进上传代码包。`utils/` 里的四个 Excel 相关模块会进包，合计约 74 KB 源码。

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

`utils/` 全部为 CommonJS 模块，对 `wx` 做了存在性判断（`store.js` 的 `hasWx()`），因此可以在 Node 里用桩件直接跑，这也是 `tools/smoke.js` 能覆盖全部 16 个页面的原因。

### 数据边界

| 数据 | 落点 | 是否离开设备 |
|---|---|---|
| 账单、分类、标签、账户、预算、meta | `wx.setStorageSync` | 否 |
| 支付截图 | `wx.env.USER_DATA_PATH/ocr_<时间戳>.jpg`，账单里只存本地路径 | 否 |
| JSON 备份 | `wx.setClipboardData` → 系统剪贴板 | 经剪贴板由用户自行带走，不走网络 |
| Excel 导出 | `wx.env.USER_DATA_PATH/分厘账单_<范围>[_筛选]_<yyyymmdd>_<HHmmss>.xlsx` | 生成在本机；只有用户主动「发送到聊天」时才会经微信文件消息带出 |
| Excel 导入 | 读 `wx.chooseMessageFile` 选中的聊天文件，或读剪贴板里的表格文本（「粘贴表格导入」） | 否，解析全在本机完成 |
| OCR 请求 | `wx.request` POST 用户自配的 HTTPS 端点 | **仅当配置了 `ocr_endpoint` 时才上传图片 base64** |

### 金额约定

- 存储、计算、预算、统计一律用整数「分」；`format.yuanToFen()` 负责输入转换，`format.money()` / `signedMoney()` 负责展示。
- `addBill()` 对金额做 `Math.round()`，避免浮点累加误差。
- 示例：`38.50` 元 → `3850` 分 → 展示 `38.50`，收入显示为 `+38.50`、支出为 `-38.50`。

### 页面渲染约定

`analytics.decorate()` 把账单补齐 `icon`、`categoryName`、`tagNames`、`tagsText`、`accountName`、`amountText`、`timeText`、`isIncome` 等展示字段；`groupByDay()`、`byCategory()` 等把金额与百分比预先格式化成文本。WXML 只做数据绑定，不放逻辑函数。

### 说明收纳与字阶（1.2.5，勿回退）

手机屏幕上直接铺满解释小字，会让真正要操作的字段和数字被淹掉。这一版把「说明」分成两类，各自有固定去路：

| 类型 | 判断标准 | 去哪 |
|---|---|---|
| 必须直接看见 | 影响操作理解（如「改了只影响这一笔」）、填写规则（如「0 = 不设」）、风险提示（如「清空会重置…」）、错误原因 | 留在页面上，`.sheet-note` 浅底说明块 / `field-tip` 行内短提示 / `form-error` |
| 其余解释 | 背景原理、隐私承诺、口径补充、字段格式细节、多账号与备份说明 | 收进 `components/note` 信息图标，点开看完整说明 |

`note` 组件只有两个属性：`title`（弹层标题，必须写清「关于什么」，不能只写「说明」）与 `tone`（`warn` 时图标转警示色）。用法是在标题旁或 label 行尾放一个 `<note>`，里面每一段用 `<view class="note-para">`。它有三个硬约束：

1. **挂在页面根节点**：内部用 `root-portal`，避免在 `scroll-view` / 弹层里 `position: fixed` 被滚动带偏；遮罩 `catchtouchmove` 吃掉滑动，关闭后页面滚动位置不变。
2. **不做位移动画**：只用 opacity 淡入，与全站「弹层不做 transform」的口径一致。
3. **标题必须写**：`check-pages` 会拦空标题；单条行内 `.sheet-note` 超过 60 字也会失败 —— 那是该收进图标的信号。

**字阶**：全站只有这几档 —— 20（角标 / badge）、24（辅助文字、说明、字段 label）、26（次要正文）、28（正文）、30（小标题 / 按钮）、32（弹层标题）、以及 36–48（大标题）与 52–76（金额、统计数字）。各页不再出现 21/22/23/25/27rpx 这类碎值；改字号时先在 `app.wxss` 里找对应档位，不要就地写新数字。

**间距**：页面标题区统一 `padding: var(--s4) 0 var(--s3)`；区块标题行（`.page-head-row`）与卡片之间补 `--s3`；字段间距 `--s3`；卡片内边距 `--s3`。这些只在 `app.wxss` 定义一次，页面不要各自覆盖。

**真机输入约定（勿回退）**：这是真机上「输入文字跑到框外、密码圆点看不见、备注变乱码、数字乱跳」的根因，整条链路都不能拆。

1. **键盘上推**：全站 `<input>` / `<textarea>` 一律 `adjust-position="{{false}}"`（默认的 `true` 会上推页面，fixed 弹层与原生文字层各走各的），并 `bindkeyboardheightchange="onKeyboardHeightChange"`；`app.js` 用 `wx.onKeyboardHeightChange` 兜底广播，页面由 `Page(KB.withKeyboard({...}))` 注入 `keyboardHeight`。这个高度**只用于页面级可滚容器的 `padding-bottom`**（只是底部多出空白，不移动任何已有节点），不再参与弹层定位。
2. **聚焦那一瞬间是唯一一次定位**（1.2.2 修，最关键的结论）：`input` 在 focus 时会切成独立的「原生层」，微信只按那一刻的布局给它定位一次。此后弹层只要发生位移或重排（抬升、压缩态、改 `max-height`、`vh` 重算），**原生文字层就留在旧位置，而 WebView 里的背景框与占位符已经移到新位置** —— 于是同一处出现两份文字（1.2.1 的截图里「类」和「比如：宠物」同时出现在两个不同位置），密码圆点则掉到框外或弹层边界之外，看起来就是「不显示」。所以含输入框的弹层一律加 `.sheet-form`：`top: 0; bottom: 0; max-height: none`，**不绑 `keyboardHeight`、不绑 `max-height`、没有压缩态**，内容从面板顶部往下排。键盘弹起时面板里没有任何节点需要移动，两层永远对得上；键盘只盖住下半屏，正在输入的框本来就在上半屏。1.2.1 的「延后抬一次 + 压缩态 + 锁滚动」已全部删除：只要还移动，就还会错位。
3. **祖先变换**：`.sheet` 不加任何 `transform` / 位移动画（带 `fill-mode: both` 的动画会长期保留 transform，安卓原生文字层不跟随）。
4. **字体与字形**：全局 `input/textarea` 显式给系统字体栈（不能用 `font-family: inherit`，部分安卓回退到衬线字体）；单行 input **不设 `line-height`**，只给固定 `height` + 左右 padding；`.num` 不启用 `tnum` / `tabular-nums` / 负字距，避免长串数字（交易单号）变形挤连。
5. **密码框一律自绘圆点**（1.2.3 修，不要再改回 `password` 属性）：原生输入层的密码掩码**在聚焦期间根本不绘制** —— 一加 Ace 2 Pro 实测，打字时框内一片空白，退出输入框、切回 WebView 渲染后才出现圆点。这不是布局问题，位置改对了也没用（1.2.1 / 1.2.2 两版都没能修掉），所以直接把掩码从原生层拿走：`password="{{false}}"`，输入框整层隐形（`.pwd-native`：`position: absolute` + `color: transparent` + `font-size: 0`，两条一起才是双保险，少一条就有把明文露出来的风险），只当键盘入口；圆点（`{{pwd.mask(pwdLen)}}`，WXS 拼 `●`）、占位提示、闪烁光标全部由 WebView 的 `.pwd-view` 画 —— 原生层画不画都不影响用户看到的内容。圆点个数只依赖 value 长度，与聚焦 / 失焦无关。`我的 → 设置密码 / 修改密码 / 验证清空密码` 的 label 行右侧仍常显「已输入 N 位」（`.field-label-row` + `.field-hint`），作为第二重确认。

6. **主操作（保存 / 完成）放在标题栏**（1.2.4）：1.2.2 的全屏面板让底栏落在屏幕最底部，键盘一弹就被盖住，用户得先用键盘工具条收起键盘才点得到「保存」。所以 `.sheet-form` 的主按钮一律放标题栏右侧：`.sheet-action`（主色文字按钮）、危险操作加 `.is-danger`、进行中加 `.is-off`；底栏只留次级操作（删除 / 设为默认 / 重置筛选 / 关闭密码保护）与「取消」。标题栏一直在屏幕顶部，键盘弹不弹都点得到。

`tools/check-pages.js` 与 `tools/smoke.js` 有静态回归校验：任何输入框漏配 `adjust-position=false`、任何含输入框的弹层缺少 `sheet-form` 或偷偷绑了 `style`、任何地方重新出现 `kbCompact` / `kbTyping` / `sheetMaxHeight`、页面级输入框所在容器漏了键盘留白、任何密码框重新用回 `password="{{true}}"`、自绘密码框缺少 `data-field` / `bindfocus` / `bindblur` 或 `.pwd-native` 少了 `color: transparent` / `font-size: 0`，任何 `.sheet-form` 把主按钮留在底栏（会被键盘盖住），或上述 CSS 被改回去，测试会直接失败。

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
| `fenli.v1.meta` | `initialized`、`version`、`tags_version`、`icon_version`、`schema`、`created_at`，以及 `default_account`、`ocr_endpoint`、`clear_password_hash`、`category_sort_mode` |
| `fenli.v1.rules` | 自动分类规则数组（1.3 起随账号存档） |
| `fenli.v1.templates` | 常用账单模板数组（1.3 起随账号存档） |
| `fenli.v1.recurring` | 周期账单模板数组（1.3 起随账号存档） |
| `fenli.v1.undo` | 最近 20 条撤销日志；**不进账号存档**，切换 / 登录 / 退出时清空 |
| `fenli.v1.identity` | `version`、`profiles[]`（本机账号的 id / 短码 / 昵称 / 头像本地路径 / 时间戳）、`activeId`；`__guest__` 表示未登录 |
| `fenli.v1.identity.switch` | 切换 / 新建账号的「进行中」日志（`from` / `to` / 可选的 `profile` / `at`）。**不在 `K` 里**，切换成功后立即删除；进程在「账本已换入、state 未写」之间被杀时，下次启动由 `identity.init()` 补完 |
| `fenli.v1.profile.<id>.data` | 每个身份一整套账本存档：`bills / categories / tags / accounts / budgets / meta / rules / templates / recurring / updated_at`。**不在 `K` 里**，`resetAll()` 不会误删 |

新增 key 一律走「读不到就当空数组」的兼容路径，**老用户 Storage 无需迁移即可运行**。`undo` 里的整体操作检查点写在 `USER_DATA_PATH/fenli_checkpoint_*.json`，不占 Storage 单 key 额度。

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
| `source` | string | `manual` / `ocr` / `import` / `template` / `recurring` / `transfer` 等 |
| `screenshot_path` | string | 本地图片路径，无截图时为空串 |
| `created_at` / `updated_at` | string | 创建与更新时间 |
| `pair_id` | string? | **1.5 可选**：账户间转账的配对标识，一进一出两条共用；有此字段即被所有收支统计排除 |
| `transfer_side` | string? | **1.5 可选**：`'out'` / `'in'`，仅在成对转账上出现 |
| `recurring_id` | string? | **1.5 可选**：由哪个周期模板补记而来 |
| `category_name` | string | **1.6**：写入时冻结的分类名快照。分类被删除或改名后，这笔账仍能说清当时归在哪一类 |
| `account_name` | string | **1.6**：写入时冻结的账户名快照 |
| `tag_names` | string[] | **1.6**：写入时冻结的标签名快照，与 `tags` **严格等长、按 index 对应**，解析不到的位置留空串 |

可选字段「有才写」：老账单没有这些字段完全不受影响，导出 JSON / Excel 也不需要改造。

**引用名快照（1.6）**：分类 / 标签 / 账户以后被删除或改名，都不该改写已经记下的账。账单写入时把当时的名字一起存下来（`store.refNames()`），实体查不到时展示、统计、导出都靠它兜底。老账本与外部备份在 `init()` / `importAll()` / `applySeed()` / `restore()` 后各跑一次幂等的 `backfillRefNames()` 补齐快照，只在真的有变化时写一次 Storage。

**删除语义（1.6）**：分类与标签是「描述」，删除时先把名字冻结到所有引用它的账单上（`store.freezeRefsFor()`）再删实体，**账单保留原 id、不抹掉引用**——摘掉 id 等于抹掉历史归属。账户是「带余额的实体」，删掉会让余额对不上账，因此仍是 `RESTRICT`（有流水即拒绝）。这与 SQLite 外键语义一致：记账场景绝不用 `CASCADE`，也不做「自动塞进其他 / 第一个账户」这种替用户改历史的兜底。

**导出与回导（1.6）**：引用已删除时，Excel 里写**显式占位**而不是空字符串——`（已删除分类：餐饮）` / `（已删除标签：聚餐）` / `（已删除账户：微信）`；连当时的名字都没有则写 `（已删除分类）` 表示真孤儿。这类占位在回导时会被识别（`EB.parseGone()`）并列为「需人工处理」，整行不写库、不猜默认值；确实没填分类 / 账户的行仍会导入，但预览里会如实报数「N 笔没有分类，记入其他」。导出文件在存在失效引用时额外带一页「引用异常」（日期 / 备注 / 记录ID / 引用类型 / 原ID / 当时的名字 / 状态），说明页也会写一行「引用状态」。数据健康页把「有快照」记为**已归档**（不算异常），只有「连名字都没有」才是异常。

### 其他实体

- **分类**：`id`、`name`、`type`、`icon`（1.5 起默认分类用单个汉字，用户自定义仍可自由填写）、`sort`、`budget`、`is_default`、`created_at`。
- **标签**：`id`、`name`、`type`（`expense` / `income`）、`use_count` 与 `last_used_at`（均由 `syncTagCounts()` 从账单实时回算，`last_used_at` 取带该标签的最新账单时间戳）、`created_at`。支出标签沿用旧 id `tag_0…tag_7`，收入标签用 `tag_i0…tag_i7`，id 全局唯一、两套不会串。`getTags(type)` / `getTagsOrdered(type)` 传类型只取对应一套，不传则取两套全部；`getTagsOrdered()` 按 `last_used_at` 倒序返回，两套共用这一条规则。
- **账户**：`id`、`name`、`type`（`wechat` / `alipay` / `bank` / `cash` / `other`）、`initial_balance`（分）、`sort`、`created_at`。余额 = 初始余额 + 收入 − 支出；转账两条都参与余额计算。
- **预算**：`{ month, total_budget, category_budgets: { [categoryId]: 分 }, carry_over?: boolean }`，每月一条，`0` 表示不设。旧预算没有 `carry_over` 一律按关闭处理。
- **规则**：`{ id, keyword, match, type, category_id, account_id, tag_ids, priority, enabled, hit_count, created_at }`，按优先级匹配第一条，只填空值。
- **模板**：`{ id, name, type, amount, category_id, account_id, tags, note, use_count, created_at }`。
- **周期模板**：`{ id, name, type, amount, category_id, account_id, tags, note, cadence, day, interval, enabled, last_generated, created_at }`。`cadence` 为 `monthly` / `weekly`，`day` 每月 1–31（小月自动落月末）或每周 0–6。

### 首次启动默认值

`store.init()` 写入 10 个支出分类（餐饮、交通、购物、居住、娱乐、医疗、教育、通讯、人情、其他）、5 个收入分类（工资、兼职、理财、红包、其他）、**两套各 8 个标签**（支出：聚餐、打车、买菜、通勤、订阅、旅行、必要、可省；收入：工资、奖金、兼职、红包、报销、理财收益、退款、其他）、4 个账户（微信、支付宝、银行卡、现金），以及空账本、空预算、空的规则 / 模板 / 周期 / 撤销表。`meta.tags_version = 2` 标记标签已拆分，`meta.icon_version = 2` 标记默认分类图标已换成单字，`meta.schema = 1` 标记导出结构。**不会写入任何示例流水**，也不会预置任何规则、模板或周期账单。

---

## 6. 核心模块 API

### `utils/store.js` — 数据层

| 分组 | 导出函数 |
|---|---|
| 初始化 | `init`、`K`、`uid` |
| 读取 | `getBills`、`getCategories`、`getTags(type?)`、`getTagsOrdered(type?)`、`scopeOf(entity)`、`tagType(tag)`、`getAccounts`、`getBudgets`、`getMeta`、`setMeta` |
| 账单 | `addBill`、`addBills(list)`、`updateBill`、`removeBill` |
| 分类 | `addCategory`、`updateCategory`、`removeCategory`、`getCategorySortMode`、`reorderCategories(ids)`、`resetCategoryOrder` |
| 标签 | `addTag({ name, type })`、`updateTag`、`removeTag`、`migrateTagTypes`（旧数据迁移） |
| 账户 | `addAccount`、`updateAccount`、`removeAccount` |
| 预算 | `getBudget(month)`、`setBudget(month, total, categoryBudgets)` |
| 清空密码 | `hasClearPassword`、`setClearPassword(pwd)`、`verifyClearPassword(pwd)`、`clearClearPassword` |
| 整体 | `exportAll`、`importAll`、`resetAll`、`applySeed`、`syncTagCounts` |
| 账号存档（1.2） | `snapshot`、`restore(snap, before)`、`readArchive`、`writeArchive`、`removeArchive`、`hasArchive`、`archiveBillCount`、`blankArchive`、`archiveKey` |

`scopeOf(entity)` 是全站唯一的收支归属判定：只有显式 `type === 'income'` 才算收入，缺省 / 脏数据一律归支出；分类和标签都适用，`tagType(tag)` 是它的别名。凡是同时展示两套实体的地方，都要按这个规则分组再渲染，不能把两套塞进同一列表靠小标记区分。纯函数模块 `utils/excel-bills.js` 不依赖数据层，用等价的内联判定实现同一规则（否则会引入 `store ↔ transfer` 的循环依赖）。

删除约束：分类或账户下仍有账单时返回 `{ ok:false, error:'IN_USE' }`；删除标签会从所有账单的 `tags` 中摘除该 id 但保留账单，且只影响它所属的那一套。`importAll()` 校验 JSON 合法性与 `bills` 数组形状，缺字段时回落到默认列表；**导入是覆盖式操作**，导入旧备份时会顺带跑一次标签迁移。

**两套标签与旧数据迁移**：`addTag()` 必须带 `type`（缺省按 `expense`），重名只在**本套内**校验，支出和收入可以各自叫「其他」；`updateTag()` 只改名、不改归属；`removeTag()` 只删这一套。`migrateTagTypes()` 幂等：遇到没有 `type` 的旧标签时按账单引用推断——只被收入账单用过归收入，未用过或只被支出用过归支出，两边都用过则保留为支出并复制一份同名收入标签、把收入账单改挂到副本。`init()` 在 `meta.tags_version < 2` 时执行一次迁移，并**只在这一次**为原本没有收入标签的老账本补一组默认收入标签；用户之后主动删空某一套不会被自动补回。`importAll()` / `applySeed()` 写回 meta 时都带上 `tags_version: 2`，避免重复迁移。

**清空保护密码**：以加盐哈希写入 `meta.clear_password_hash`，不存明文、不进入 `exportAll()` 的 JSON、不上传。这是防误触的本地校验，不是密码学加密。`resetAll()`、`importAll()`、`applySeed()` 都会保留已设置的密码哈希，避免一次数据重建就把保护顺带解除；只有 `clearClearPassword()` 能关闭，且需先在页面里校验原密码。

**分类顺序**：`meta.category_sort_mode` 缺省为 `auto`（最近用过的分类排前面）。任一页面拖动排序后调用 `reorderCategories(ids)`，按传入顺序只改写分类的 `sort` 字段并把模式切到 `manual`，此后首页与分类管理页都用 `utils/reorder.js` 的 `orderCategories` 按 `sort` 固定顺序展示；管理页「恢复智能排序」调用 `resetCategoryOrder()` 回到 `auto`。不动账单、不新增 Storage key，导出的 JSON 自然带上自定义顺序。

### `utils/reorder.js` — 排序工具

`orderCategories(cats, type, bills, mode)`：按 `auto` / `manual` 两种策略返回同类分类的有序数组。`hitIndex(rects, x, y)`：按格子中心点最近命中拖动目标。`moveItem(list, from, to)`：数组换位，越界或同位返回原数组副本。`tagLastUsed(bills)`：算出每个标签最后一次出现在账单里的时间戳。`orderTags(tags, bills)`：按最近使用倒序，未用过的按 `use_count`、创建顺序垫底；支出 / 收入两套各自过滤后分别调用，**规则完全相同**。全部是不依赖 `wx` 的纯函数，`store.getTagsOrdered()` 直接复用 `orderTags`。

### `utils/keyboard.js` — 键盘高度（只服务页面级滚动容器）

`initial()` 返回 `{ keyboardHeight: 0 }`；`setHeight(page, raw)` 把键盘高度写进页面数据（同一值不重复 `setData`，键盘动画期间的多次回调自然合并）；`onInputHeight(page, e)` 接 `bindkeyboardheightchange`；`hideKeyboard(page)` 收起键盘并把高度归零；`withKeyboard(cfg)` 给页面注入以上数据与事件，并让 `close*` 自动归零、`open*` 打开前清掉上一次残留的高度；`broadcast()` 在 `app.js` 的 `onLaunch` 注册 `wx.onKeyboardHeightChange` 兜底并转发给当前页的 `onKeyboardHeight`。页面用 `Page(KB.withKeyboard({...}))` 包一层即可。

它**不再参与弹层定位**（1.2.2 起）：含输入框的弹层是位置全静态的 `.sheet-form`，键盘弹起时不需要移动任何节点，见上文「真机输入约定」。`keyboardHeight` 只用来给「输入框直接铺在整页」的页面（预算 / 识别 / 规则 / 周期 / 转账）留底部空白 —— 那只是加高 `padding-bottom`，不会移动任何已有节点，因此不会诱发原生输入层错位。

### `utils/analytics.js` — 聚合

`decorate`、`filterBills`、`summary`、`groupByDay`、`byCategory`、`byTag`、`tagBreakdown`、`byAccount`、`accountBalances`、`accountGlyph`、`dailySeries`、`budgetProgress`、`stateOf`、`mapById`。

`filterBills` 支持 `start`/`end`/`accountId`/`categoryId`/`categoryIds`/`type`/`tagIds`/`tagMatch`/`keyword`/`noteKeyword`。`categoryIds` 与 `tagIds` 都是多选「命中任一」语义（留空即不限）；`categoryId` 单选、`tagIds` 默认「全部命中」的旧语义保持不变，供明细下钻使用。`keyword` 在备注、分类名、标签、账户名、金额纯文本中模糊匹配；`noteKeyword` **只匹配备注**，用于账单页把备注与分类、标签拆成彼此独立的筛选条件。`tagBreakdown(bills, tags, selectedIds)` 按标签分别给出 `count` / `income` / `expense` / `net` 及其格式化文本与 `selected` 标志；账单页传入「除标签自身外的筛选结果」，这样面板会随其它条件变化，又不会因为选中某个标签而塌成一行。`byTag` / `tagBreakdown` 都只按 id 聚合，不负责分套；账单页与统计页拿到结果后统一按 `store.scopeOf()` 拆成支出 / 收入两组展示。`budgetProgress` 的状态阈值：`>=100` 为 `over`、`>=80` 为 `amber`，其余 `ok`。

### `utils/format.js` — 格式化

日期：`formatDate`、`formatTime`、`formatStamp`、`monthKey`、`today`、`thisMonth`、`addDays`、`addMonths`、`startOfWeek`、`startOfMonth`、`endOfMonth`、`dateRange`、`relativeLabel`、`shortLabel`。
金额：`money`（分 → `1,286.40`）、`signedMoney`、`yuanToFen`（非法输入返回 `null`）、`percent`、`clamp`。

### `utils/ocr-parse.js` — 文字解析

`parse(text, { accounts, categories })` 返回 `{ ok, amountFen, amountText, amountPlain, amountHint, amountDetail, merchant, tradeNo, note, date, time, type, accountType, accountId, categoryId, missing, sourceText }`。`SAMPLE_ORDER` 是微信「交易详情」页那种截图的示例文本；另有 `SAMPLE_DISCOUNT`（支付宝优惠券订单）、`SAMPLE_WECHAT_COUPON`、`SAMPLE_BANK_SMS`、`SAMPLE_DERIVE` 四种版式样本。

- **金额（只记实付）**：优惠券订单截图里常同时出现 `订单金额 5.00`、`立减 -0.12`、实付 `-4.88`，**必须记 4.88 而不是 5.00**。判定按「实付优先」分级：实付/付款金额/支付金额/交易金额/支出…标签 30 > 带负号的实付大字 24 > 负数 20 / `¥` 金额 14~18 > `N元` 12 > 独立两位小数 10 > 订单金额/原价/应付 2。优惠、立减、抵扣、券、补贴等行只作提示不参与取数；余额、尾号、积分、单号、日期时间一律排除；标签与数字被 OCR 拆成两行时用上一两行补上下文。若只抄到「订单金额 5.00 + 优惠 0.12」而没有实付，按 `订单金额 − 优惠` 推算 4.88 并在提示里标明「请核对」。金额需在 0–100 万元之间，`amountHint` 给出「优惠前 5.00，优惠 0.12，按实付 4.88 记账」这类可核对说明。
- **付款对象**：优先匹配「收款方/商户名称/付款给」等标签，其次在金额附近按品牌名打分（拼多多、美团、京东…）；明确排除「服务 / 交易详情 / 小程序 / 当前状态 / 收单机构」等字段行和含数字的行，所以不会再出现把「单号」当成商户名的情况。
- **交易单号**：按 `交易单号 > 订单号 > 流水号 > 商户单号` 的优先级取长串编号；支持标签与号码被 OCR 拆成两行，也支持整段里独立出现的 16 位以上数字。
- **备注**：`note = 付款对象 + 空格 + 交易单号`，例如 `拼多多 450000054620261111413599748`；缺任一项就只写有的那一项，不会留下多余空格。核对页的备注输入框放到 60 字，可手动改。
- **时间**：支持 `YYYY-MM-DD HH:mm`、`M月D日 HH:mm`、纯日期、「今天/昨天 HH:mm」；解析不到则用当前时间。
- **收支/账户/分类**：收入关键词（已收款、入账、退款、工资…）判定 `income`；按「支付宝/微信/银行/现金」匹配账户类型；按商户名关键词映射到餐饮、交通、购物等分类。
- `missing` 列出未识别出的字段（金额缺失时 `ok:false`），供结果核对页提示用户。

### `utils/excel-bills.js` — 账单 ⇄ Excel

`COLUMNS` 是导出与导入共用的字段契约（`日期 / 时间 / 收支 / 金额 / 分类 / 账户 / 标签 / 备注 / 记录ID`，每列带 `aliases` 供导入认列）。`RANGES` 是导出范围：`3m / 6m / 1y / all`。

- `rangeStart(key)` 返回 `YYYY-MM-DD` 起点（`all` 返回空串），`inRange(bill, start)` 做日期比较。
- `buildRows(bills, ctx, { start })` 生成二维表：表头 + 按日期时间倒序的账单；分类 / 账户 / 标签 id 全部翻译成名字，金额换算成「元」的数字；**时间列从库里的完整时间戳只取 `HH:MM`**，不在 Excel 里重复写一遍日期。
- **`filterExportBills(bills, filters)`**：导出筛选的纯函数。条件之间取交集、同一条件里的多选命中任一即可；支持 `start / dateFrom / dateTo / type / categoryIds / tagIds / accountIds / noteKeyword（不区分大小写的包含匹配）/ minAmount / maxAmount（按元输入，填反自动对调）/ excludeTransfer`。**预览计数与真正写进 xlsx 的数据都调它**，保证两处一致。`boundFen` 先清掉 `,，¥￥ 元 空格` 再判空：只填空格或货币符号一律视为「不限」，不再被 `Number('') === 0` 变成「上限 0 元」把全部账单筛掉。
- **`describeExportFilters(filters, ctx)`**：把生效条件写成 `{ count, summary }`，用于面板摘要、结果弹层与说明页；分类与标签按 `type` 拆成「支出…/收入…」两条分别计数，不混成一条。`isTransferBill(b)` 判断 `pair_id` / `source === 'transfer'`。
- `buildWorkbook(bills, ctx, opts)` 输出 `.xlsx`（`账单` + `说明` 两页，说明页写清每个字段的含义、示例与导入规则，并把 `opts.filterText` 写成「本次导出条件」一行），首行粗体、冻结、带筛选按钮，金额列用 `0.00` 格式。**日期 / 时间 / 分类 / 账户 / 标签 / 备注 / 记录ID 全部按文本格式写出（`numFmtId=49` + `quotePrefix`），金额列保持数值；「引用异常」页与「说明」页的日期 / 示例列同样锁定文本。** 说明页另有「导入时可识别的写法」一行，列出日期时间会被接受的全部格式。详见 §「`utils/xlsx.js`」。
- `planImport(rows, ctx, opts)` 先找表头（前 20 行里命中 ≥3 个列名），再按 `aliases` 认列，**列顺序随便调、多余列忽略**。逐行校验：日期支持 `YYYY-MM-DD` / `YYYY/M/D` / `YYYY年M月D日` / `M/D/YYYY` / `D/M/YYYY`（首位大于 12 时）/ 8 位连写 `20261114`（文本或数字格式都认）/ ISO 时间戳 / Excel 日期序列号（含带小数的「日期+时间」，**只取整数天**，避免 WPS 编辑后偏一天）/ 全角数字与引号，且会挡掉 `2026-13-99`、`2026-02-30` 这类不存在的日期；金额去掉 `¥ , 空格` 后按元读；`收支` 值先转小写再匹配，中文「收入/入账/收+」与英文 `INCOME` / `credit` 都认，其余按支出；时间统一交给 `bill-time.clockOf()` 还原成 `HH:MM`，支持 `HH:MM(:SS)` / 点号写法 `10.00` / 纯整点 `10` / 完整时间戳 / Excel 时间小数与日期序列号 / `09时51分` / `0951` / 上午下午与 AM/PM / 全角冒号 / 单元格引号；无法识别或留空时补 `12:00`，但**不再静默**：返回 `timeUnknownRows`（行号 + 原值）、`timeBlank`（空时间笔数）由预览页显式警告，并给出「改成 `HH:MM` 后重导」的建议；`timeSuspects` 标出「与本机一笔 12:00 账单只差时间」的疑似同一笔，提醒先删旧记录，避免修正写法后重导多出一笔。分类 / 标签 / 账户名对不上时记进 `newCategories` / `newTags` / `newAccounts` 由页面补建，不会把账单硬塞进「其他」。判重改为**分级策略**（`opts.duplicateMode`）：`smart`（默认）按 `记录ID` / 交易单号精确跳过，只靠内容键命中的按 `existingKeyCounts` **逐笔抵扣**——本机有 2 笔同内容账、文件里有 3 笔时只跳 2 笔，不误吞合法的同日多笔消费；`id` 只认稳定 ID；`off` 关闭去重（兼容旧参数 `skipDuplicates: false`）。返回 `duplicateReasons` / `duplicateRows` / `conflicts` / `possibleKept` 供预览解释「为什么没导入」。记录ID 命中但日期 / 金额 / 收支不同记为 `conflict`，**不覆盖**已有账单。内容键里的时间统一按 `YYYY-MM-DD + HH:MM` 比对（见下节），因此库里的完整时间戳与表格里的 `HH:MM` 能互相命中，秒的差异也不影响判重。`opts.date1904` 由 `readXlsx()` 的 workbookPr 标志透传，序列号换算时补 1462 天；交易单号判重两侧都过 `tradeNoKeys()`（完整串 + 其中的长数字片段），因此本机备注里带字母前缀 `XP2526…` 的单号与表格「交易单号」列能互相命中。
> **判重分级的开源参考**：Beancount `bea` 把预览分成 `new / duplicate / possible_duplicate / conflict` 四态，明确写「两笔真实消费也可能共享日期、收款人和金额，所以 possible match 是 evidence 而不是 proof」，默认拒绝应用未解决的匹配，由用户选 `--duplicates skip`（跳过）或 `--duplicates include`（保留合法重复）；Firefly III 同时提供 content-based hash 与 identifier-based（external ID）两条通道，并允许 `import anyway` / 关闭去重覆盖误判；Actual Budget 先比交易 ID、再退到「相近日期 + 相同金额 + 类似收款人」；hledger 更直接声明「从银行 CSV 无法可靠判重」，因此只用 overlap detection 记住上次导入到的日期。本项目纯本地无服务端，**不引入已删除交易的 tombstones**（Firefly III 那种「删了也仍判重复」会让用户永远无法重新导入），冲突行只报告、不覆盖。
- `parseClipboardRows(text)` 把从 Excel / WPS 复制的表格文本（TSV，也兼容逗号分隔）解析成二维数组，支持引号包裹含制表符 / 换行 / 双引号的单元格与 `""` 转义，去掉尾部空行。分隔符按「每行（引号外）制表符 / 逗号数量是否稳定」判断，避免 TSV 备注里逗号较多时被误判成 CSV；供「粘贴表格导入」使用，输出格式与 `readXlsx().rows` 一致，直接喂给 `planImport`。
- `toBills(records, ctx)` 把名字解析回 id 并给出 `source: 'import'`，找不到分类时回落到该类型的「其他」；**`time` 由 `bill-time.stampOf()` 与 `date` 合并成 `YYYY-MM-DD HH:MM:SS`**，不把裸 `HH:MM` 写进库。
- 纯函数、不依赖 `wx`，因此能在 Node 里直接测。

### `utils/bill-time.js` — 账单时间唯一口径

历史上 Excel 导入、OCR、模板都只写了 `HH:MM`，而 `analytics.decorate()` 用 `F.formatTime()`（内部 `F.toDate()` → `new Date('09:51')`）按完整时间戳解析，结果是 **Invalid Date → `NaN:NaN`**；同一屏里老账单显示 `09:51`、新导入的显示 `NaN:NaN`。1.7.3 起把口径钉死：

| 位置 | 格式 | 例子 |
|---|---|---|
| 库里 `bill.time` | `YYYY-MM-DD HH:MM:SS` | `2026-11-14 09:51:00` |
| Excel「日期」列 | `YYYY-MM-DD`（文本） | `2026-11-14` |
| Excel「时间」列 | `HH:MM`（文本） | `09:51` |
| 界面 `timeText` / 编辑表单 | `HH:MM` | `09:51` |

- `clockOf(v)`：任意来源 → `HH:MM`，认不出返回空串。**绝不把裸 `HH:MM` 喂给 `F.toDate()`**。1.7.4 起补上 Excel / WPS 里常见的「点号当冒号」写法：`10.00` / `10.0` / `10` → `10:00`、`9.05` → `09:05`、`21.35` → `21:35`（整数部分为时、小数部分按字面值当分，只接受 1–2 位且 ≤59）；`10.75` 这类分位不合法的返回空串，由导入层显性提示而不是猜。三位以上小数仍按 Excel 时间小数还原，不影响 `0.4166…` → `10:00` 与 `46340.4909…` → `11:47`。
- `stampOf(date, v, fallback)` / `normalize(v, date, fallback)`：合并日期与时分 → 完整时间戳；已是合法完整戳且日期一致时保留原来的秒。
- `migrateBills(bills, fallback)`：修历史脏 `time`（`HH:MM` / `NaN:NaN` / 空值），幂等、无变化不产生新对象。
- **收口点**：`store.buildBill()`（手动记账 / 导入 / OCR / 模板 / 周期 / 转账）、`store.updateBill()`（编辑，顺带修「只改日期，time 还留旧日期」）、`store.init()` / `importAll()` / `applySeed()`、`pages/bills` 的 `onShow()` 都调迁移；`analytics.decorate()`、`bill-edit.formOf()`、账单详情与首页「复制上一笔」一律走 `clockOf()`。**迁移刻意不放进 `restore()`**，否则检查点撤销无法严格整体恢复账本。
- 迁移不进撤销日志、不用版本号跳过：账号切换恢复存档、导入旧备份都可能重新带回脏数据；展示层本身也已兜底，任何情况下都不会再出现 `NaN:NaN`。

### `utils/xlsx.js` / `utils/zip.js` / `utils/inflate.js` — 表格文件读写

小程序运行时既没有 `zlib` 也没有现成的 xlsx 库，这三层是自带的实现：

- `zip.js`：`crc32`、`writeZip(entries)`（**store 不压缩**，文件名 UTF-8，自己写本地头 / 中央目录 / EOCD）、`readZip(bytes)`（按中央目录取数据，支持 `store` 与 `deflate`，所以 Excel / WPS 另存过的文件也能读）。
- `inflate.js`：`inflateRaw(bytes)` 是 RFC 1951 的 raw DEFLATE 解压，覆盖 stored / 固定霍夫曼 / 动态霍夫曼三种块；`tools/smoke.js` 用 Node 的 `zlib.deflateRawSync` 交叉校验三档压缩等级。
- `xlsx.js`：`buildXlsx(sheets)` 写 `[Content_Types].xml`、rels、`workbook.xml`、`styles.xml` 与各 `sheetN.xml`，字符串用 `inlineStr`（不建 sharedStrings），支持列宽、粗体表头、冻结首行、`autoFilter`；`readXlsx(bytes, { index })` 解析 `sharedStrings` / `inlineStr` / 公式值 / 数字，按 `r="A1"` 还原列位置，缺列的空洞补 `undefined`。1.7.5 起 `parseSheet` **尊重 `<row r="N">` 的真实行号并兼容 `<row r="N"/>` 自闭合空行**：Excel / WPS 另存时只写有内容的行，旧版按出现顺序 push 会让预览报的「第 N 行」整体偏移；现在中间缺的行补空数组。`readXlsx` 还会读 `xl/workbook.xml` 的 `<workbookPr date1904="1"/>` 并透出 `date1904`，供导入层把 1904 序列号补 1462 天，避免 Mac Excel 文件整列日期静默偏约 4 年。
  - 样式表共 4 个 `xf`：`0` 常规 / `1` 粗体表头 / `2` 金额 `0.00` / `3` **文本**（内置 `numFmtId="49"` 即 `@`，加 `quotePrefix="1"`）。sheet 配置新增 `textCols: number[]`，指定列的字符串单元格套 `s="3"`，空格子也写 `<c s="3"/>`，用户补填时仍是文本；`numCols` 只对数值生效，避免把字符串显示成数字格式。
  - **为什么需要**：`inlineStr` 只保证「打开时」是字符串，单元格格式仍是常规。用户在 Excel / WPS 里按 F2 回车、重新输入或粘贴，`2026-11-14` 会被解析成日期序列号并显示成本地格式 `2026/11/13`，`11:47` 会变成时间小数，同一列于是混排、筛选与排序错乱。文本格式 + `quotePrefix` 让编辑后仍保持文本，**且不给单元格值加任何可见前缀**（前导单引号 / 空格会污染判重键与回导契约）。
  - **边界**：文本格式的日期不能直接参与 Excel 日期函数；需要计算时用户自行把列格式改成「日期」。导入侧仍同时认 `YYYY-MM-DD`、斜杠 / 中文日期、Excel 日期序列号与时间小数，因此**历史被编辑过的文件照样能回导**。

打开方式：导出后在**结果弹层的按钮 tap 里**调 `wx.shareFileMessage` 发到聊天，或 `wx.openDocument({ fileType:'xlsx', showMenu:true })` 本机打开（`shareFileMessage` 有「仅在点击行为时调用」的硬限制，不能放进 `showModal` 等异步回调）；导入用 `wx.chooseMessageFile({ extension:['xlsx'] })` 选聊天里的文件。

### `utils/demo.js` — 示例账本

`buildDemo()` 用固定种子（`20261110`）生成可复现的近 62 天支出流水、近 3 个月工资、额外收入、4 个带初始余额的账户与当月预算。

### `utils/identity.js` — 本机身份层（1.2）

不依赖网络、不依赖微信登录接口；`store` 不反向依赖它，无循环引用。

| 分组 | 导出函数 |
|---|---|
| 状态 | `init`、`state`、`activeId`、`current`、`isLoggedIn`、`list`、`guestId` / `GUEST` |
| 流转 | `login({ nickName, avatarUrl })`、`switchTo(id)`、`logout()`、`updateProfile(patch)` |
| 展示 | `describe()`（返回 `guest / logged` 态、当前资料、各身份账本笔数） |
| 内部 | `persistAvatar`（临时头像转存 `USER_DATA_PATH`）、`shortCode`（本机短码）、`notifySwitch`（跨页清瞬时状态）、`SWITCH_KEY`（切换日志 key） |

`login()` 首次调用走「过户」：老账本登记为第一个账号的存档，活跃数据不动；之后每次调用新建一套空白账本。`switchTo()` / `logout()` 统一走 `activate()`：先存当前存档，再载入目标存档，失败回滚且不改 `activeId`；成功后广播 `onAccountSwitch()` 给已挂载页面（`index` 清表单与确认层、`bills` / `stats` 清筛选、`mine` 刷新统计，`recurring` / `transfer` 关弹层并重建表单）。`notifySwitch()` 还会 `clearUndo()`，撤销日志不跨账号。

**切换日志（崩溃恢复）**：换入目标账本与写 `fenli.v1.identity` 不是原子操作，进程若卡在中间，下次启动会看到「state 说 A、活跃数据是 B」。因此 `activate()` / `login()` 的新建账号分支会先把 `{ from, to, profile? }` 写进 `fenli.v1.identity.switch`，成功后才删除；`init()` 启动时若发现日志，就按存档把切换补完（新建账号还会把日志里的 `profile` 补进 `profiles[]`），中途写失败则保留日志下次再试。补完同样会 `clearUndo()`。

### 1.3–1.7 新增的纯函数模块

这些模块都不碰 `wx` / Storage，页面负责把值取出来传进去，便于在 Node 桩件里直接测。

| 模块 | 主要导出 | 说明 |
|---|---|---|
| `utils/health.js` | `usage`、`archiveUsage`、`checkIntegrity`、`orphanPlan`、`applyRepair`、`report`、`byteSize`、`formatBytes` | 容量看板与引用完整性自检（缺分类 / 账户 / 标签、金额非整数分、非法日期、重复 ID、预算异常、**转账配对不完整或两边金额不一致**）。自检只报告；`orphanPlan` 只挑「连名字快照都没有」的真孤儿，`applyRepair` 返回新账单数组、不写 Storage，目标不存在或收支类型不匹配就跳过 |
| `utils/export-files.js` | `scan`、`remove`、`isExportFile`、`kindOf`、`joinPath` | 本机导出文件白名单。文件系统对象由页面传入，路径由模块自己拼；只认 `分厘账单_*.xlsx` / `分厘账本_*.txt`，逐个 `unlinkSync`，绝不递归删目录 |
| `utils/beancount.js` | `build`、`buildEntries`、`toBeancount`、`toLedger` | 账本导出为纯文本；`pair_id` 转账合并为一条资产间划转，不重复计入收支 |
| `utils/rules.js` | `makeRule`、`makeTemplate`、`pickRule`、`applyRules`、`bumpHit(s)`、`bumpTemplateUse`、`templateToDraft` | 规则只预填空的分类 / 账户、补标签与备注改名，不覆盖用户已确认值；按优先级取第一条命中 |
| `utils/insight.js` | `rollover`、`dailyAvailable`、`momCompare`、`calendarHeat`、`cashFlow`、`inMonth` | `inMonth()` 内部排除转账，滚存 / 环比 / 热力 / 现金流一次生效 |
| `utils/recurring.js` | `makeRecurring`、`dueDates`、`dueTemplates`、`generatePayloads`、`markGenerated`、`cadenceText`、`subscriptionBoard` | 周期补记与订阅年化估算；最多一次补 12 期、小月落月末、隔周按整周推进 |
| `utils/transfer.js` | `makePair`、`isTransfer`、`excludeTransfers`、`groupPairs`、`pairId` | 成对转账构造、统计排除与配对聚合 |

`store.js` 对应新增：`exportAll()` 带 `schema` / `fields`、`importAll(text)` 兼容无 schema 的旧备份、`getUndo/clearUndo/undoInfo/undoLast/recordUndo`、`setRules/setTemplates/setRecurring`、`addTransferPair/removeTransferPair`、`generateRecurring`（账单与模板状态用一条检查点撤销同进同退）、`migrateDefaultIcons`（`icon_version: 2` 幂等迁移）、`refNames/freezeRefsFor/backfillRefNames`（1.6 名字快照）、`repairOrphans(options)`（1.7：先 `checkpointUndo` 再整本写回，撤销一次全部恢复）。

---

## 7. 页面详解

### `index` 记账（Tab）

**布局（1.1 重排：整页一屏）**：页面是 `position: fixed` 的纵向 flex，自上而下为压缩版 hero → 常驻快捷栏 → 分类区 → 数字键盘，只有分类区 `flex:1` 可伸缩（本身是 `scroll-view`，为极小屏兜底）。按样式估算总高约 976rpx，常规机型可用高约 1106rpx（已扣导航栏与 TabBar），因此账户、备注、键盘、保存按钮全部固定可见，不用上下滚动。

- **hero**：预算进度条、支出/收入切换、大字金额与光标，压缩后约 288rpx；点预算条跳预算页，右上角是「截图识别」与「重置」两个入口。**重置**只清「正在填的这一笔」——金额、备注、标签、已选分类与账户、收支类型、日期时间全部回到初始值，**不动任何已有账单、分类、账户、标签、预算与周期模板**，也不写 Storage。为防止误触，弹层内必须先勾选「我知道这只清空当前表单」再点「确认重置」，只点按钮会提示「请先勾选确认」。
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
| 分类 | **支出分类 / 收入分类**两个独立区块，各自多选、各自「不限」；组内命中任一即可 |
| 标签 | **支出标签 / 收入标签**两个独立区块，各自多选、各自「不限」；组内命中任一即可，组内按最近使用排序 |
| 备注 | 关键词输入，只匹配备注文本，留空即不限 |

**分类 / 标签按收支分开管理**：两个区块各有标题、已选计数与状态文字（「可多选，留空不限」/「已选 N」/「当前收支下不可用」），同名跨套按 `id` 区分、不按名字合并，也不再用「支 / 收」小标记混排。分组「不限」只清本组、不影响另一套。收支类型切「仅支出 / 仅收入」时，另一套区块置灰禁用并自动清掉其已选分类与标签（否则两套条件取交集必然是 0 笔）；禁用区块被点到会给 toast 提示，切回「全部」后两套可同时选。条件摘要按套分开写成「支出分类 …」「收入分类 …」「支出标签 …」「收入标签 …」，角标每套各算一项。口径与 Excel 导出筛选完全一致，归属判定共用 `store.scopeOf()`。

分类、标签、备注三类彼此独立，可以都不选（不限）、只指定其中一个，或任意组合；账户与收支类型同理。汇总卡片的收入/支出/结余、笔数、按日分组列表全部随条件联动。

**标签收支**：保留在列表顶部，展开后按**支出标签 / 收入标签**两个分区列出**当前筛选条件下**出现过的每个标签的笔数、支出与收入，点行即按该标签进一步筛选，已选标签高亮并可一键清除。统计口径基于「除标签自身外的筛选结果」，因此改时间、账户、分类、备注或收支类型时面板会同步变化，同时选中标签后面板仍可继续切换其它标签。

其余：按日分组与当日小计、左滑「详情 / 编辑 / 删除」（删除需 `showModal` 确认；详情弹层不截断长文本）、OCR 来源账单带「识别」角标。空状态区分「无账单」（可载入示例 / 去记一笔）与「筛选无结果」（重置全部筛选）。

**就地编辑弹层（不跳首页）**：点列表或详情里的「编辑」，**不再跳到记账页**，而是在本页弹出编辑层。金额用与首页同款的缩小键盘（`utils/bill-edit.js` 复用按键规则，含两位小数与长度限制），分类 / 账户 / 收支类型 / 日期 / 标签 / 备注都在这层里改，选项取自当前账本。这样首页正在填的金额、备注、已选分类完全不受影响，也不会写 `globalData.pendingEdit`。改完点保存仍要过一次确认，确认前不落库；`updateBill()` 只覆盖用户改过的字段，`id` / `created_at` / `pair_id` 原样保留。转账账单照旧拦截，只能到「我的 → 账户间转账」整对处理。

### `stats` 统计（Tab）

时间维度：周（周一至周日，箭头 ±7 天）、月（月初至月末，箭头 ±1 月）、自定义（起止 date picker，起止颠倒自动交换，趋势最多取末 62 天）；可叠加账户筛选。展示收支结余汇总、预算执行卡（总额 + 分类进度）、**支出分类占比环形图**（canvas 2d，绘制失败降级为色块图例）与**独立的收入分类榜**（条形）、每日趋势柱（支出/收入切换、点柱显示金额）、**支出标签榜 / 收入标签榜**（两套各自成榜、每套最多 12 个，按使用次数排）、账户收支条。分类与标签都不再混排：收入分类不进支出环形图，同名跨套标签按 `id` 分到各自的榜里，不再靠「支 / 收」小标记区分。分类、标签、账户三处均可下钻到 `ledger`，带上 `start/end/accountId/title` 与对应维度 id。

### `mine` 我的（Tab）

**顶部身份卡（1.2）**：未登录 / 已登录 / 切换中三态。未登录点卡片弹「微信授权登录」sheet（`chooseAvatar` 选头像 + `type="nickname"` 填昵称）；已登录点卡片弹「切换账号」sheet，列出本机账本与所有本机账号、各自账本笔数与当前标记，可添加账号、编辑资料、退出登录。卡片下方状态条用文字与圆点颜色明确当前状态。所有身份与账本只在本机，sheet 内写清数据边界。

合计余额卡（账户数 / 账单数）；5 个设置入口（账户、分类、标签、预算、截图识别，标签入口显示「支出 N / 收入 M」两套数量）；OCR 接口配置 sheet（校验 `^https://`，写入 `meta.ocr_endpoint`，留空即回到本地解析）；载入示例（已有数据时确认覆盖）；导出 JSON（`exportAll` → 剪贴板 → 提示字符数）；从 JSON 恢复（`getClipboardData` → 确认覆盖 → `importAll`）；关于页入口（v1.0）。

**Excel 备份与恢复**（新，位于「备份与恢复」分区最上方，是换手机的主要通道）：

- **导出**：点「导出 Excel」弹出 sheet，四个 chip 选 `近 3 个月 / 近 6 个月 / 近 1 年 / 全部`，并可在「筛选条件」里按条件收窄。底部常驻显示**筛选后的笔数**与条件摘要；确认后 `excel-bills.buildWorkbook` 生成两页 xlsx（`账单` + `说明`），条件写进说明页「本次导出条件」一行，文件存到 `USER_DATA_PATH/分厘账单_<范围>[_筛选]_<yyyymmdd>_<HHmmss>.xlsx`（带时分秒，同日多次导出不互相覆盖）。随后弹出**结果 sheet**，两个按钮各自直接在 tap 手势里调用 `wx.shareFileMessage`（发到「文件传输助手」即可长期保存）与 `wx.openDocument({ showMenu:true })`。
  - **组合筛选**：`收支情况`（全部 / 仅支出 / 仅收入）、`分类`（**支出分类 / 收入分类**两个独立区块，各自多选）、`标签`（**支出标签 / 收入标签**两个独立区块，各自多选）、`账户`（多选）、`备注包含`（不区分大小写的子串匹配）、`金额区间`（按元输入，上下限填反自动对调）、`精确起止`（在时间段内再收窄，起止倒置自动纠正）、`不含账户间转账`。条件之间取交集；留空即不限；改动即时刷新笔数；可一键「清空全部筛选」。切换账号会清掉指向旧账本的 id 条件。筛选口径与账单页一致，由 `filterExportBills` 纯函数统一负责，预览与导出共用。
  - **分类 / 标签按收支分开管理**（这是全站口径，不是导出面板独有）：每个区块有自己的标题、多选状态和「不限」（只清本组、不影响另一套），同名跨套按 id 区分、不按名字合并。收支选「仅支出 / 仅收入」时，另一套区块自动置灰禁用并清掉其已选（否则两套条件取交集必然筛出 0 笔）；切回「全部」后两套可同时选。条件摘要与 xlsx 说明页也分开写成「支出分类 …」「收入分类 …」「支出标签 …」「收入标签 …」，每项单独计数。账单页筛选、账单页标签收支面板、统计页分类/标签榜同样按这个逻辑分套，归属判定统一是 `store.scopeOf()`。
  - **真机坑（已修）**：`wx.shareFileMessage` 官方限制「仅在点击行为时调用」，原来把它放在 `wx.showModal` 的 `success` 异步回调里，手势已失效，真机上点「发送到聊天」会静默失败；现在改为结果弹层的按钮直接触发。
  - **0 笔不再静默**：默认「近 3 个月」筛出 0 笔时，打开面板会自动回退到「全部」；筛成 0 笔时生成按钮仍可点，并给出「清空筛选 / 选全部」的提示与快捷入口，点下去也有明确弹窗说明，不再出现「点了没反应」。写文件失败、`USER_DATA_PATH` 缺失、分享/打开失败也都有明确反馈与状态复位。
- **导入**：点「导入 Excel」→ `wx.chooseMessageFile` 从聊天里选 `.xlsx` → `readFileSync` 读成 ArrayBuffer → 自研 zip/inflate 解包 → 按表头认列 → 弹出**预览** sheet：文件名、可导入 / 重复跳过 / 无效行三个数字、日期范围、将新建的分类/标签/账户数量、第一条无效行的原因。确认后才 `addCategory` / `addTag` / `addAccount` 补建，然后 `addBills` **一次性批量追加**（不是逐条写，几百笔也不会把 Storage 重写几百次）。
  - **同类静默失败已修**：原来 `wx.chooseMessageFile` 不存在会直接抛异常、`success` 拿到空 `tempFiles` 时 `return` 无提示、`fail` 只弹一句「没选到文件」、`doImport` 无计划时静默 `return`。现在 API 缺失 / 调用抛错 / 拿不到路径 / 非 cancel 失败 / 非 `.xlsx` 后缀 / 空剪贴板 / 写入中断，**每一步都有明确弹窗或 toast**，主动取消仍不打扰。
  - **粘贴表格导入（兜底通道）**：部分电脑端小程序里 `wx.chooseMessageFile` 调用后既不 `success` 也不 `fail`（表现为「点了没反应」），且不依赖任何宿主文件选择器。在 Excel / WPS 里选中含表头的数据区域复制，回本页点「粘贴表格导入」→ `wx.getClipboardData` → `parseClipboardRows` 解析 TSV（也兼容逗号分隔、引号包裹含制表符/换行/双引号的单元格）→ 走**同一个** `makeImportPlan` / `showImportPlan` / `doImport`，预览与写库口径完全一致。
  - 写入过程整体 `try/catch`；新建分类 / 标签 / 账户与批量写账单包在同一条检查点里，任一步失败都会整体回滚，成功后「撤销上一步」一次即可撤回整次导入（含新建实体与规则命中次数），不谎称事务回滚。
- 判重：先比 `记录ID`（同机重复导入同一份文件时全中），没有 ID 或换机后 ID 不同时，退回「日期+时间+收支+金额+分类名+账户名+备注」的组合键；预览里的「重复跳过」就是这个数。
- 不支持 `.xls` 与 `.csv`（会提示先在 Excel 里另存为 `.xlsx`，或直接改用「粘贴表格导入」）；解析失败会说明原因而不是静默失败。

**清空保护密码**：数据区新增「清空保护密码」行（显示已设置 / 未设置）。未设置时点「清空全部数据」只会提示先设置密码；设置需 4–32 位并两次确认。已设置时，清空会先弹出密码校验 sheet，密码错误给出提示且不改动数据；校验通过后仍有红色二次确认，确认才执行 `resetAll()`。修改密码或关闭保护都需要先输入原密码。密码哈希在本机 `meta` 里，`resetAll` / `importAll` / `applySeed` 都会保留它；忘记密码没有找回入口，需先导出 JSON 备份，再通过微信「设置 → 通用 → 存储空间」清理本小程序后重新进入。

> 注意：`载入示例账本` 与 `从 JSON 恢复` 同样是覆盖式操作，当前版本仍只靠原有的 `showModal` 确认，**未纳入密码校验**；密码保护的范围是「清空全部数据」这一项。

### `ocr` 截图识别

相册/拍照选图（`chooseMedia`，降级 `chooseImage`），复制到 `USER_DATA_PATH` 持久化；已配端点时显示「识别这张截图」。粘贴文字区可一键填入示例文本。解析结果进入核对卡：**大字金额是可改输入框**（`type="digit"`，失焦归一化；填表时为空会拦住）、优惠订单下方显示「优惠前 / 优惠 / 按实付」提示、收支切换、备注、分类/账户 picker、时间、缺失字段提示；**备注默认填「付款对象 + 交易单号」**（白底带边框的输入框，可直接改，最多 60 字）。确认后写 `globalData.pendingDraft` 并 `switchTab` 回记账页自动回填；也可「手动记」或「再试一次」。底部保留最近 5 条识别记录，可点开编辑。

### `ledger` 明细下钻

承接统计页的只读明细：按 URL 参数 `start/end/accountId/categoryId/tagId` 过滤，`setNavigationBarTitle` 显示下钻标题，展示收支结余汇总与按日分组；点条目通过 `pendingEdit` 回记账页编辑。

### `accounts` / `categories` / `tags` / `budget`

- **账户**：列表显示名称、类型、初始余额、实时余额、默认标记；新增/编辑 sheet 支持类型 picker 与初始余额；可设为默认（写 `meta.default_account`）；有关联流水时拒绝删除。
- **分类**：支出/收入分段；按最近使用排序并显示本月预算与账单数；编辑支持名称、单字图标（用户自定义仍可自由填写）、类型、本月预算（仅支出）；同名校验；删除时若有关联账单则拒绝。保存分类预算会同步 `setBudget` 当月记录。
- **标签**：顶部「支出标签 / 收入标签」分段切换两套独立内容，从记账页跳入时按 `?type=` 直接打开对应一套，标题同时显示「支出 N 个 · 收入 M 个」。每套都按最近使用倒序（`last_used_at`）并显示「最近 MM-DD · N 笔 · 合计」或「还没用过」；底部「＋ 新增支出/收入标签」新增到当前套、点行改名（重名只在本套内校验）、行内 × 或编辑弹层的「删除」都只影响当前套，从所有账单摘除该标签但保留账单。
- **预算**：月份 picker、总预算、逐支出分类额度（0 = 不设）、实时执行预览进度条与超支变色；「滚存上月结余」开关写 `carry_over`；`_dirty` 标记防止 `onShow` 覆盖未保存的输入。

### 1.3–1.7 新增页面

- **`health` 数据健康**：每个 key 的体积与条目数、总容量百分比与分级建议、各账号存档体积与笔数、异常清单（最多显示 8 条）、撤销状态、Beancount / ledger 格式切换与复制 / 存文件。自检只报告不自动修数据；真孤儿单独给「批量修复失效引用」弹层（分别选支出 / 收入分类与账户，预览将执行的动作，二次确认后写库并生成检查点）；「本机导出文件」列出数量、占用与最近 5 个文件，二次确认后按白名单清理，撤销检查点不参与。
- **`rules` 规则与模板**：两段分段控件。规则可增删改、启停、一键载入常用规则（按分类名匹配本机 id）；模板可增删改、点「用」把内容写进 `pendingDraft` 后跳回记账页；「复制上一笔」取全库最新一笔（按日期时间倒序）生成草稿。草稿仍需用户核对保存。
- **`recurring` 周期账单与订阅**：模板段列出待补记期数与合计、逐条或全部补记（弹窗确认后才落库）、模板 CRUD / 启停；订阅段展示年化估算与按商户聚合的扣费间隔、预计下次扣费日。补记写入的账单带 `source: 'recurring'` 与 `recurring_id`。
- **`transfer` 账户间转账**：账户余额一览、成对转账录入（金额 / 转出 / 转入 / 日期 / 备注，可一键交换方向）、转账记录与整对删除。表单校验同账户、金额 ≤ 0、账户已删除。
- **`guide` 使用说明**：纯静态页，**七节**手风琴（周期账单、订阅看板、账户间转账、撤销上一步、数据健康、删除与改名后的历史账单、规则与模板），每节统一写「这是什么 / 怎么用 / 怎么改 / 怎么清理」四段。支持 `?key=` 直达某一节（`recurring` / `board` / `transfer` / `undo` / `health` / `refs` / `rules`）与「全部展开 / 收起」。`refs` 一节如实写明：**删除 → 历史保留当时的名字；改名 → 历史按 id 跟着显示新名**；若以后要让改名不影响历史，应加别名解析层而不是回写账单。不读写任何数据，也不发起网络请求；入口在「我的」账本设置底部、周期页顶部与数据健康页。
- **首页 / 统计页 / 我的页接线**：首页在有到期期数时显示一条提示横幅（只提示、不自动写库）；「我的」账本设置增加两个入口并显示待补记期数与转账笔数；统计页汇总下注明「已排除 N 笔账户间转账」，本期洞察卡可跳订阅看板。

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

### 金额口径：按实付记账

用了优惠券 / 立减 / 抵扣的订单，账本只记**实际付出的钱**，与微信、支付宝、银行卡截图一视同仁：

| 截图里的字段 | 用途 |
|---|---|
| `-4.88`、`¥4.88`、`实付 4.88`、`支付金额 4.88`、`支出人民币4.88元` | **写入账本** |
| `订单金额 5.00`、`商品金额 5.00`、`原价`、`应付金额` | 只作核对参考，不写账本 |
| `到店支付立减券 -0.12`、`优惠 0.12`、`抵扣`、`券` | 只作核对参考，不写账本 |
| `余额 1234.56`、尾号、积分、订单号、支付时间 | 完全忽略 |

若截图里压根没有实付金额、只有订单金额与优惠，则按 `订单金额 − 优惠` 推算并提示「请核对」。核对页的大字金额可直接改，改完再填入表单；填入时金额为 0 或不合法会拦住。示例见 `utils/ocr-parse.js` 的 `SAMPLE_DISCOUNT` / `SAMPLE_WECHAT_COUPON` / `SAMPLE_BANK_SMS` / `SAMPLE_DERIVE`。

### 接入清单

1. 准备一个已备案域名下的 HTTPS 服务，接收 base64 图片并调用任意厂商 OCR，返回 `{ "text": "识别出的文字" }`。鉴权密钥放在服务端，**不要写进小程序前端**。
2. 微信公众平台后台「开发管理 → 开发设置 → 服务器域名」登记该域名的 **request 合法域名**。`project.config.json` 的 `urlCheck: false` 只对本地调试有效，真机与正式版不生效。
3. 小程序内「我的 → OCR 接口」填入 URL 并保存。
4. 真机选图识别；若返回格式不匹配，按实际响应调整 `ocr.js` 的字段兼容逻辑，并按样本截图调 `ocr-parse.js` 的规则。

### 启用后的连带变更

一旦启用路径 B，图片就离开设备，需要同步更新：隐私指引（增加「图片上传至识别服务」，用第三方还须列第三方信息共享）、备案备注与提审功能说明（把「不上传服务器」改成区分表述）、服务器域名登记。新增网络请求也可能拉长审核。**v1.2.0 默认不启用，保持纯本地口径。**

---

## 9. 设计系统

`app.wxss` 在 `page` 上定义 CSS 变量并提供一整套可复用类，页面样式在此基础上做增量。

- **配色变量**：`--bg`、`--surface`、`--surface-2`、`--ink`、`--muted`、`--faint`、`--line`、`--deep`、`--mint`、`--mint-deep`、`--income`、`--warn`、`--amber`。整体为白底 + 墨色文字 + 薄荷绿点缀，深色金额面板是唯一高光面。
- **圆角与间距**：`--r-lg/md/sm/btn`，`--s1` ~ `--s6`、`--edge`。
- **可复用类**：布局 `.wrap/.page/.stack/.row/.between/.grow`；文字 `.h1`~`.h3/.body/.small/.label/.tiny/.muted/.income/.warn/.num/.ellipsis`；容器 `.card/.card-white/.hairline/.section-head`；按钮 `.btn-primary/.btn-secondary/.btn-sm`；`.chip`、`.segment`、`.bar/.bar-fill`（含 `.is-warn/.over/.amber`）；空状态 `.empty` 系列；底部弹层 `.mask/.sheet/.sheet-head/.sheet-body/.sheet-foot`；列表 `.line-item/.line-icon`；表单 `.field/.field-input/.field-area`；选择行 `.picker-row/.pick-line/.add-line/.tag-chip`。
- **动效**：`.enter` 入场动画，并通过 `prefers-reduced-motion` 降级。按钮有统一按压反馈。
- `assets/tab/` 的 8 张图标为极简实心几何 PNG（普通/选中各 4 张），由 `tools/gen-icons.js` 生成。

**1.2 精修**：新增 `--surface-3`、`--line-soft`、`--tap`、`--r-xl`、`--shadow-sm/md` 等层级变量；卡片加极淡描边与阴影、主按钮加轻投影；字阶补齐 `.display` / `.caption`；`.chip` / `.segment` / `.picker-row` / `.line-item` 与所有可点行统一按压反馈；空状态图标、标题、描述、行动按钮重排为一套层级；`.sheet` 加顶部阴影（仍不含 transform / animation）；新增 `max-width: 340px`（收紧版心与卡片内边距）与 `min-width: 480px`（放大版心）两档适配，以及 `prefers-reduced-motion` 降级。11 个页面（当时全部页面）的 `.page-tail` 统一为 `calc(N rpx + env(safe-area-inset-bottom))`，`.manage-head` / `.fab` / `.list-card` 也统一。所有改动只加反馈与层次，不动首页一屏布局与真机输入适配链路。

---

## 10. 数据备份与隐私

### 备份与恢复

- **导出**：`我的 → 导出 JSON` → `exportAll()` 生成含 `app/version/schema/exported_at/fields` 与 `bills/categories/tags/accounts/budgets/rules/templates/recurring` 的格式化 JSON → `wx.setClipboardData` 写入系统剪贴板，用户自行粘贴到备忘录/文件。导出前会跑一次引用完整性自检并提示按账号分别备份。
- **恢复**：`我的 → 从 JSON 恢复` → `wx.getClipboardData` → 确认覆盖 → `importAll()`。校验 `BAD_JSON` / `BAD_SHAPE`，缺失的列表回落到默认值；无 `schema` 的老备份里新 key 一律回到空数组，避免把别的账号的规则 / 订阅误带进来。恢复后同样跑自检。
- **纯文本**：`数据健康 → 纯文本账本` 可复制或另存 Beancount / ledger `.txt`；成对转账合并为资产间划转。
- **清空**：`我的 → 清空全部数据` 需先设置并通过清空密码校验，再二次确认；`resetAll()` 删除 `K` 里全部活跃 key（共 10 个）后重新初始化，但保留 `meta.clear_password_hash`，也**不动其它账号的存档**。密码不写入导出 JSON，因此备份文件不含密码。
- **撤销**：最近 20 条日志，`我的 → 撤销上一步` 或数据健康页均可触发；切换 / 登录 / 退出账号会清空日志，避免跨账号撤销。

### 隐私口径（可直接用于隐私指引 / 提审说明）

> 用户记录的收支账本及分类、标签、账户、预算等数据均保存在用户设备本地，不上传服务器、不进行跨设备同步；用户主动导出时经系统剪贴板以 JSON 文本带出。截图图片保存在小程序本地文件目录，仅在用户自行配置识别服务时临时上传。小程序提供的「微信授权登录」仅使用微信前端的头像选择与昵称填写能力，头像与昵称同样只保存在设备本地，**不调用微信登录接口、不获取 openid / unionid、不建立服务端账号、不上传任何用户信息**；本机账号只是本机账本的分桶标识，不登录也可使用全部功能。自动分类规则、常用模板、周期账单模板、订阅看板、撤销日志与账户间转账配对同样只在设备本地读写；周期账单没有后台定时或推送，补记必须经用户确认。

**1.2 新增的合规动作（重要）**：调用 `chooseAvatar` / `type="nickname"` 属于「收集用户信息」的前端能力，尽管数据不离开设备，仍需在《用户隐私保护指引》中**补声明「用户信息（微信昵称、头像）」**。加上原本声明的 **剪贴板**（`mine.js` 导出复制 / 导入粘贴）、**选中的照片或视频**（`ocr.js` 选图／拍照）、**选中的文件**（`mine.js` `wx.chooseMessageFile` 从聊天记录导入 Excel 备份）三类，合计 **四类**。服务内容声明仍为「不包含 UGC」，无需内容安全接口；登录入口不是账号体系，不提供测试账号。

> **接口映射校正（2026-11-15 / 11-20）**：微信官方把 `wx.chooseImage` / `wx.chooseMedia` / `wx.chooseVideo` 归入「收集你选中的照片或视频信息」；「访问你的摄像头」只对应 `wx.authorize({scope:'scope.camera'})` / `wx.createVKSession` / `<camera>` 等。`chooseCamera()` 走 `wx.chooseMedia({sourceType:['camera']})`，全工程无 `<camera>` 与 `scope.camera`，因此**拍照不单独声明摄像头**。`wx.chooseMessageFile` 对应「**选中的文件**」，工程确实用它从聊天导入 .xlsx，**这一类是必需的，不能删**。托管面板带出的正是这四项必填，不要点「+ 新增」多勾未使用项。

> **填写稿**：`.workbuddy/reports/2026-11-15-用户隐私保护指引填写稿.md`，含**托管面板逐字段填法**（手机号／邮箱／通知方式／四行用途说明）、四类信息逐项用途文案、代码对应表、不应勾选项、第三方共享例外（用户自定义 OCR 端点）、提交路径与核对清单。用途文案**不要写「微信登录 / 账号注册」**。**2026-11-20 审核未通过的直接原因**：面板「选中的文件」一行用途说明留空——该项已补齐文案，重新提交即可。状态口径：指引及另两项服务内容声明 2026-11-11 已提交、后台显示「已更新」；托管拦住的只是「去完善」（再次修改）按钮。
>
> **全量合规审查**：`.workbuddy/reports/2026-11-20-隐私申报合规审查报告.md` 按官方 2026-07-28 映射表逐接口核对全工程，结论：实际调用只涉及上述四类，**无漏报、无多报**；`getSystemInfoSync` / `wx.request` / `getFileSystemManager` / `shareFileMessage` 等均不属需申报的隐私接口，位置、麦克风、摄像头、相册写入等 14 类未调用项坚决不勾。

代码涉及的信息类型由此从两类变为四类（用户信息 / 选中的照片或视频 / 选中的文件 / 剪切板）；全工程无内容发布、分享、评论或多用户访问，用户生成内容场景声明应为「不包含 UGC」，且工程未调用任何内容安全接口，不应勾选「使用平台建议的内容安全 API」。

### 已知的数据风险

- 微信 Storage 不跨设备，卸载微信、清理小程序数据、更换手机都会丢失，**请定期导出 JSON 备份**。
- 删除账单、清空全部可在「我的 → 撤销上一步」找回（最近 20 步内）；超过范围或本地快照文件丢失后无法恢复，重要数据仍请定期导出 JSON 备份。
- 导出内容经过系统剪贴板，注意不要在公共设备上留下敏感账本文本。

---

## 11. 构建、测试与发布

### 校验命令

```bash
node tools/smoke.js                       # 16 页生命周期与主要交互（含 Excel 往返与组合筛选、账号隔离、转账、周期补记）
node tools/check-pages.js                 # WXML 配对 + 事件处理函数存在性（页面清单读 app.json）
node --check <file>.js                    # 单文件语法
node -e "JSON.parse(require('fs').readFileSync('app.json','utf8'))"   # JSON 校验
node tools/gen-icons.js                   # 重新生成 Tab 图标
```

v1.1.0 基准实测（历史记录）：冒烟测试 PASS（11 页）、`tools/check-pages.js` VALIDATION OK（11 页 WXML 配对与事件处理函数）、全部 JSON 解析正常、全部 JS 通过 `node --check`、11 个页面四件套齐全、8 张 PNG 文件头有效。

1.3–1.7.6 工作副本实测：`SMOKE: PASS (16 pages)`、`VALIDATION OK`（16 页）、全部 JS 通过 `node --check`、全部 JSON 解析正常、16 个页面四件套齐全、WXSS 括号配对通过。三批专项用例清单见 §3「本地自检」。1.6 追加「已删除分类/标签的账单——冻结名字、导出占位、回导不猜」；1.7 追加 5 组：真孤儿批量修复（不猜 / 不碰归档 / 类型匹配 / 检查点撤销）、修复弹层交互、导出文件白名单扫描与清理、数据健康页看板与二次确认清理、删除文案 / 说明页 / 筛选不残留静态护栏；1.7.1 追加 2 组：文本格式样式与往返读值（表头粗体 / 金额数值 / 空单元格继承 / 无可见前缀）、三页日期列文本化 + 已被改成日期序列号的历史文件仍可回导；1.7.2 追加 2 组：判重分级（本机 0/1/2 笔 × 文件 2/2/3 笔的按条数抵扣、同批次合法重复、ID 冲突、三策略与旧参数兼容）、0 笔可导入时的原因分布 / 明细 / 一键切换全部导入并写库；1.7.3 追加 3 组：18 种时间写法与 12 种日期写法归一（含带小数的日期序列号不偏天）、「混合格式导入 → 写完整时间戳 → 展示 09:51 → 导出 HH:MM → 去 ID 回导仍能判重」全链路、历史脏 `time` 迁移 3 笔且幂等 / 所有写入口与编辑表单收口 / 账单页接线；1.7.4 追加 2 组：点号 / 纯整点写法解析（含既有小数与序列号不回归）、「`10.00` → 计划 `10:00` → 写库 `10:00:00` → 界面 `10:00` → 导出 `10:00` → 去 ID 回导判重」全链路，以及时间兜底显性化（看不懂的时间报行号与原值、空时间计数、12:00 旧记录疑似提示、页面与说明页接线）；1.7.5 追加 6 组：确认层字段 / 金额边界 / 英文收支值 / 交易单号归一、转账分类占位排除与 4 种坏配对、编辑保留已删标签 + 写失败原子性 + 撤销不假成功、账号切换写 state 失败回滚、xlsx 行号 / 自闭合空行 / 1904 标志与导入接线、OCR 方向噪声词；1.7.6 追加 3 组：删除 / 转账 / 归档 / 预算 / JSON 恢复 / 示例载入写失败全部原子、被中断的账号切换与新建账号在 `init()` 补完且不串号、现金流 Top6 展示但总额按全量。`check-pages.js` 另新增 WXML 字段引用静态护栏（反向验证能抓到 8 处 `editConfirm.xxx`）。

1.1 版冒烟测试在原有交互之外新增用例：`bills custom range + tag breakdown`、`bills unified sheet defaults + category/note/account`（默认本月且无生效条件、弹层内逐月翻与回到本月、分类多选命中任一、备注关键词、账户来源、条件摘要与角标、组合筛选、重置回本月）、`tag breakdown follows active filters`（标签收支随其它筛选条件收窄、选中标签后面板仍可切换），`mine clear-password guard` / `clear-all`（未设密码不放行、错误密码被拒且数据不变、正确密码才清空、清空后密码保留、`applySeed`/`importAll` 后密码保留），以及 `index keypad + save`（保存不写库、确认层明细正确、取消不写库且表单保留、确认后才新增）、`index edit requires confirmation`（编辑也弹确认、取消不改数据、确认不新增账单）、`index quick bar: account chips + note keyboard switch`（账户 chip 直接切换、备注输入即写入、`blur` 先于 `tap` 时点「完成」不会重新唤起输入法、保存时自动收起输入法、只失焦时延迟恢复数字键盘）。此后又新增：`tags: recent-first order + add/delete`（两套各自排序、记账页与管理页的增删）、`tags: 支出/收入两套独立，管理与排序规则一致`（同名跨两套允许 / 本套内拒绝、切换收支清空另一套已选标签、弹层新增只落当前套、管理页按 `?type=` 打开对应套、删除一套不影响另一套、账单筛选切换收支时收窄候选并清理失效选中）、`tags: 旧版无 type 数据迁移`（按账单引用归套、两栖标签拆成两份并改挂收入账单、迁移幂等、`resetAll` 恢复两套默认值）。全部 PASS（11 页）。

1.2 新增 6 组用例：`identity: first login carries over existing local bills`（老账本过户、不复制不丢失、游客身份重置为空白）、`switching isolates whole ledger`（A/B 两套账本切换后互不串号、账单不重复不丢失、分类与账户引用自洽）、`logout -> guest ledger`（退出后未登录仍可记账、重新登录不新建账号、游客与账号账本各自保留）、`mine page three states`（未登录/切换中/已登录三态与切换弹层流转）、`switch clears stale drafts and filters`（清掉跨账号编辑草稿、未提交核对层与旧筛选 id）、`local-only profile`（静态校验新增模块无 `wx.login` / `wx.request` / 云开发调用，且资料里没有 openid 类字段）。另补 `ocr-parse: 优惠券订单按实付金额记账`：支付宝 / 微信 / 银行短信 / 仅订单+优惠推算四种版式都应为 4.88 而非 5.00，覆盖拆行、同行多金额、余额与积分排除、千分位，以及核对页的实付提示、金额就地修改与空金额拦截。全部 PASS（11 页）。

**全站「分类 / 标签按收支分开管理」一轮**：归属判定收敛到 `store.scopeOf()`（`tagType` 成为别名），导出面板、账单页统一筛选、账单页标签收支面板、统计页分类榜与标签榜全部改为两套分区展示；实测 `SMOKE: PASS (16 pages)`、`VALIDATION OK`（16 页 WXML）、全部 JS `node --check` 通过。

### 发布通道（重要）

本小程序的**开发权限已托管给 WorkBuddy 第三方平台**（mp 后台「设置 → 第三方平台授权管理」可见，授权时间 2026-11-10 11:14，权限集含「小程序代码管理」「开发平台账号管理」等）。因此「管理 → 版本管理」显示「开发管理已禁用：开发权限已托管给第三方，不能在此进行开发管理」，**后台无法直接提交审核或发布**；按平台规则，托管期间所有发布操作必须由第三方平台完成。

- **默认路径**：应用卡「分享 → 绑定已有小程序」→ 发体验版 → 发布正式版。应用卡 `localDir` 必须指向本工程目录，已修正为 `D:\workbuddy_workspace\grjz`（原指向已不存在的 C 盘副本）。
- **若要回到原生路径**：在 mp 后台「设置 → 第三方设置 → 解除授权」解除 WorkBuddy 授权，之后才能用微信开发者工具上传并在后台版本管理里提审、发布。这会失去托管发布能力，需自行决定。

无论走哪条通道，备案号下发都是提审与发布的前置条件——**备案号已于 2026-11-20 下发（`赣ICP备2026031537号`），此项已满足**。

> **版本基准**：线上已发布版本为 `v1.2.0`（2026-11-20 发布），对应当前 `main` 与 `v1.2.0` 标签，工作目录 `D:\workbuddy_workspace\grjz` 与该标签内容一致，应用卡 `localDir` 可直接指向它。备案号 `赣ICP备2026031537号` 已下发，隐私指引四类信息已通过全量审查并在托管面板提交通过，上线链路全部完成。后续功能迭代按 §12 清单走新版本标签，不要直接覆盖线上基准。
>
> 逐步操作与当前进度见 §12「提审与上线清单」。

### 上传与提审前置条件

> 以下是发布准备事项与当时的状态记录，**不是实时后台状态**；实际操作前请在微信公众平台复核。

1. **小程序备案**必须完成，是**提审与发布的共同硬阻断**：备案期间开发版、体验版可用，代码也随时能上传，但「提交审核」对新注册小程序同样会校验备案状态，备案号下发后才能提审与发布。**本小程序备案已于 2026-11-20 通过，备案号 `赣ICP备2026031537号`，此硬阻断已解除**；备案号将由平台自动展示在小程序「更多资料」页，无需在页面代码里挂载。
2. **《用户隐私保护指引》**：剪贴板、选中的照片或视频、摄像头三类已声明；**1.2 新增的 `chooseAvatar` / `nickname` 还需补勾「收集你的微信昵称、头像」**，四类逐项用途文案见 `.workbuddy/reports/2026-11-15-用户隐私保护指引填写稿.md`。mp 后台「去完善」当前被「开发权限已托管给第三方，不能完善用户隐私保护指引！」拦住，需走应用卡「分享」面板的托管通道，或解除第三方授权后自行填写（会失去托管发布能力）。指引审核通过前不要上传带登录入口的版本，否则真机可能报 `api scope is not declared in the privacy agreement`。
3. **服务内容声明**：用户生成内容场景选「不包含 UGC」；本小程序无支付与订单流程，订单中心 path 无需设置（均已提交）。
4. **四处一致**：后台名称（简易分账记账）、简介、服务类目（选工具类，勿选金融/财务）、备案备注；备注写具体服务内容与「不涉及支付、理财、借贷、金融资讯」等边界，不用营销语。
5. **真机预览**：重点测相册/摄像头选图、剪贴板粘贴解析、保存后重开数据是否还在，**1.2 还要测微信头像选择 / 昵称填写、登录→切换→退出后各自账本是否正确**。自 2023-10-17 起微信提供**官方统一隐私授权弹窗**：后台配置好《用户隐私保护指引》并声明对应信息类型后，无需在 `app.json` 写 `__usePrivacyCheck__`，也无需自行实现 `wx.requirePrivacyAuthorize` / `wx.onNeedPrivacyAuthorization`。工程保持零适配代码是有意为之（1.2 的头像／昵称能力同样由官方统一弹窗覆盖，不需要在前端加隐私弹窗）；真机上若报 `api scope is not declared in the privacy agreement` 或接口被禁用，说明后台指引的信息类型没声明全，去「设置 → 服务内容声明 → 用户隐私保护指引」补齐即可，**不要为此在前端加弹窗**。
6. **提审**：功能页面 `pages/index/index`；重要业务页面组数 ≤ 5；功能说明里主动写明「纯本地记账工具，数据仅存设备本地，不上传服务器，不提供内容发布、分享、评论或多用户访问」，降低被机械判定为社交类的概率。**1.2 起「我的」页有「微信授权登录」入口，但它是本机账号分桶、不联网、不换取 openid，不登录也能使用全部功能**；测试账号入口首次提交时不显示，若平台判别需要，说明「无需账号即可使用全部功能，登录仅用于本机区分多套账本」，不要提供服务端测试账号。审核通过后**需手动点「发布」**才会上线（托管通道由第三方平台代执行）；备案号由平台自动展示在「更多资料」页，无需在页面代码里挂。
7. **OCR 端点**：若启用，需登记 request 合法域名；`urlCheck: false` 仅用于本地调试。

### 版本号

版本号在上传／发布界面填写，不属于代码，Git 管不到。**本次上线填 `1.2.0`**（必须与 `v1.2.0` 标签一致），备注建议写「本地记账、本机多账本、周期账单与转账、统计预算、截图文字录入、Excel 备份恢复」；托管通道由应用卡发布界面填写，原生路径在微信开发者工具「上传」时填写。

**两套版本号不要混（2026-11-22 实测）**：应用卡**体验版托管面板没有「版本号」输入框**，体验版详情页显示的 `1.0.x`（如 `1.0.15`）是托管平台自动生成的提交流水号，每传一次 +1，无法手填、也不与代码版本联动（所以从 1.0.7 涨到 1.0.15 属正常）。判断上传的是不是最新代码，唯一可靠方式是进体验版看「我的 → 关于分厘」显示的代码版本（当前 `v1.2.6`），不要看详情页那个 `1.0.x`。

**页面内展示的版本号**唯一来源是 `utils/version.js` 的 `VERSION`；`pages/about` 与 `pages/mine` 都通过 `data.versionText` 绑定 `{{versionText}}`（当前 `v1.2.6`）。改版本时只改这一个常量，并同步标签、上传界面与版本台账；`tools/check-pages.js` 会拦住任何在 WXML 里重新写死 `v1.x` 的改动。1.2.0 曾因两处硬编码不同步，「我的 → 关于分厘」显示 `v1.0`、about 页显示 `v1.2.0`，现已修复并加了冒烟用例。页面展示只是给用户看的标识，不参与发布。

---

## 12. 版本管理与协作

### 分支模型

| 引用 | 状态 | 用途 |
|---|---|---|
| `main` | 已推送到 GitHub 私有仓库 | 主分支；已合入 1.2.0-dev ~ 1.7.6-dev 全部开发内容，**代码包与 `v1.2.0` 提审基准标签一致**（2026-11-16 另清理了 `.taste-skill/` 与日更日志等文档，均在 `packOptions.ignore` 中；`v1.1.0` 为历史基线） |
| `v1.2.0` | 附注标签（**当前已上线版本**） | 2026-11-15 打标、后续多次重指；汇总 1.2.0-dev ~ 1.7.6-dev 全部内容（16 页、本机账号隔离、规则 / 周期 / 转账 / 健康页、Excel 判重与时间口径治理、全项目审视修复、写失败原子与切换崩溃恢复）并清理失效工具元数据与日更日志；备案 2026-11-20 通过（`赣ICP备2026031537号`），正式版审核通过并于 **2026-11-20 发布上线**，线上版本号 `1.2.0` |
| `v1.1.0` | 附注标签（历史基线） | 上一版提审基准，已被 `v1.2.0` 取代，仅用于回滚 |
| `v1.0.0` | 附注标签（历史首版基线） | 首版快照，仅用于回滚 |
| `dev` | 已推送，长期开发分支，已快进追平 `main` | 不每轮新建；新功能在此开发，合并回 `main` 后按下方规则快进同步 |

> 2026-11-15 已把 1.2.0-dev ~ 1.7.5-dev 的工作副本改动一次性提交到 `dev`，再 `--no-ff` 合并回 `main`；随后把版本口径切到 1.2.0 并打附注标签 `v1.2.0`，`dev` 已快进追平；**尚未上传、尚未提审**。工作目录停在 `main`，内容与 `v1.2.0` 标签一致。同日修复「我的 → 关于分厘」版本号显示 `v1.0` 的 bug 后，因该标签从未上传／提审、无外部依赖，已把 `v1.2.0` 附注标签**重指到修复后的提交**（旧标签对象作废），因此标签内含正确的版本展示。2026-11-16 又因 1.7.6-dev 的写失败原子性、账号切换崩溃恢复与统计 / 导入边界修复，再次把该标签**重指到合并后的新提交**并推送。此后若只追加 README 与 `.workbuddy/` 下的文档／合规材料，它们均被 `packOptions.ignore` 排除，**小程序代码包与 `v1.2.0` 标签仍一致**；要绝对干净的上传目录，用标签 worktree 检出即可。上述「尚未上传／提审」为 2026-11-15 当时的历史状态，**2026-11-20 已完成上传、审核并正式发布上线**。2026-11-16 重指标签时一并清理了 `.taste-skill/` 与 `.workbuddy/memory/` 下 2026-11-10 ~ 11-15 的日更日志（仅文档与工具元数据，代码包不变；历史仍可从 Git 找回）。
>
> ⚠️ 应用卡读的是 `localDir` 目录里的**当前文件内容**、不认识 Git 分支。当前 `main` = `v1.2.0`，直接上传本目录即可；若日后 `main` 又加入了未冻结的新功能，改用 `git worktree add ../grjz-release v1.2.0` 检出干净基线并把应用卡 `localDir` 指过去，避免把开发中的代码打进提审包。

> `v1.2.0` 标签指向包含 `README.md` 的文档提交，下载该标签的源码包即可获得完整文档与发布基准代码；线上提审、体验版分享、日后回滚都以它为准。

发布时被打包的目录内容必须是完整基线：托管通道读应用卡 `localDir` 指向的目录，微信开发者工具按导入目录上传，两者都不认识 Git，所以 tag 的作用是「随时能还原出 1.2.0 那份文件」，而不是「发布时自动切换」。审核中的版本在后台是独立快照，之后本地继续开发不影响已提交的审核件。

### 分支同步规则（每次合并后必做）

`dev` 是**长期开发分支，不需要每轮新建**。标准循环只有三步：在 `dev` 上开发 → 合并回 `main` 并打标签 → 把 `dev` 快进到 `main`。最后一步容易漏，漏了就会出现「`dev` 落后 `main` 一堆文档/日志提交、但功能代码其实一样」的假性落后。因为 `dev` 始终是 `main` 的祖先，同步永远可以快进、不会产生合并提交：

```bash
git -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 pull origin main
git merge --no-ff dev -m "merge: dev -> main 发布 1.x"
git tag -a v1.x.0 -m "…"
git checkout dev && git merge --ff-only main   # 追平，dev 与 main 指向同一提交
git -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 push origin main dev v1.x.0
git checkout main                              # 工作目录回到提审基准，别停在 dev
```

> 按用户约定，所有 `push` / `fetch` / `ls-remote` 一律走本机代理端口 `127.0.0.1:7897`；端口不通时先核对说明，不要改走直连、其它端口或第三方镜像。

两条注意：

1. **上传/提审前必须停回 `main`**（当前 `main` = `v1.2.0`；若日后 `main` 前进了未冻结内容，用 `git worktree add ../grjz-release v1.2.0` 单独检出提审基准）。应用卡读的是 `localDir` 这个目录的当前文件内容，不认识分支——停在 `dev` 并改了新功能，上传包就会带上未合并的代码。
2. **只有审核期热修才另起临时目录/分支**：从已发布的 tag 检出 worktree，在里头修、打 `v1.2.1`、重新上传，再 `cherry-pick` 回 `dev`。正常功能迭代不建新分支。

### 版本台账

| 版本 | 标签 | 提交 | 打标日期 | 内容 | 当前状态 |
|---|---|---|---|---|---|
| 1.2.1 | `v1.2.1` | 本轮提交 | 2026-11-20 | 修「新增分类 / 标签时输入文字错位」与「设置密码不显示圆点」：根因是聚焦中的 `input` 是原生组件，不跟随 `sheet-body` 滚动、也不被祖先裁切，键入期间弹层一滚或一移，文字就画到框外。改为键盘弹出期间禁用弹层正文滚动（`scroll-y="{{!kbTyping}}"`）+ 键盘动画结束后只抬一次（`utils/keyboard.js` 按 `duration` 延后、忽略 ±40px 抖动）+ 弹层 `kb-on` 压缩态（隐藏说明、收紧间距，字段一屏排完）；密码框 label 行右侧加「已输入 N 位」，圆点偶发不绘制也能确认输入；`check-pages` / `smoke` 增加对应静态护栏 | **已被 1.2.2 取代**（一加 Ace 2 Pro 真机实测未生效） |
| 1.2.2 | `v1.2.2` | 本轮提交 | 2026-11-21 | 换根治方案：「打字时文字错位 / 密码圆点不显示」的真正原因是 **input 聚焦瞬间会切成独立原生层，微信只按那一刻的布局定位一次**，此后弹层只要移动或重排（抬升、压缩态、改 max-height、vh 重算），原生文字层就留在旧位置。所以含输入框的弹层全部改成位置全静态的 `.sheet-form`（top/bottom 固定、不绑 keyboardHeight、不绑 max-height、无压缩态、内容从面板顶部排），键盘弹起时面板内没有任何节点移动；`utils/keyboard.js` 退化为只给页面级容器留底部空白，删掉延后抬升 / 抖动忽略 / 压缩态 / 滚动锁；`check-pages` / `smoke` 护栏改成「表单弹层必须 sheet-form 且不许绑 style」 | **已被 1.2.3 取代**（分类 / 标签错位已修好并上线验证，密码圆点仍未解决） |
| 1.2.3 | `v1.2.3` | 本轮提交 | 2026-11-21 | 密码框改自绘圆点：原生输入层的掩码**在聚焦期间不绘制**（一加 Ace 2 Pro 实测，打字时空白、退出输入框才出现），位置修对也没用。改为 `password="{{false}}"` + 输入层整层隐形（`.pwd-native` 绝对定位、`color: transparent`、`font-size: 0`）只当键盘入口，圆点由 WXS 拼 `●`、占位提示与闪烁光标全部由 `.pwd-view` 在 WebView 画；`check-pages` / `smoke` 增加「禁止 password=true、自绘框必须带 data-field/bindfocus/bindblur、原生层必须双保险隐藏」护栏 | **已被 1.2.4 取代**（未提审：用户决定先不推线上） |
| 1.2.4 | `v1.2.4` | 本轮提交 | 2026-11-21 | 全屏表单弹层的主操作挪到标题栏：1.2.2 把含输入框的弹层改成全屏面板后，底栏贴着屏幕底部，键盘一弹就被盖住，「保存」必须先收起键盘才点得到。现在 `.sheet-form` 的主按钮统一为标题栏右侧的 `.sheet-action`（危险操作 `.is-danger`、进行中 `.is-off`），底栏只留次级操作与「取消」；覆盖账户 / 分类 / 标签 / 账单编辑 / OCR 接口 / 导出 / 密码两处 / 登录 / 周期 / 规则 / 转账，记账页标签选择把「完成」挪进标题栏。护栏：`.sheet-form` 的 `sheet-foot` 出现 `btn-primary` 或标题栏既无 `sheet-action` 也无 `sheet-close` 即失败 | **已被 1.2.5 取代**（未提审） |
| 1.2.5 | `v1.2.5` | 本轮提交 | 2026-11-21 | 移动端排版与 UI 优化：把 60+ 处散落的解释小字收进统一的信息图标（`components/note`，点开看完整说明，`root-portal` 挂根节点、遮罩吃滑动、关闭后滚动位置不变），页面上只留影响操作 / 填写规则 / 风险 / 错误的短提示；字阶从 20/21/22/23/25/27rpx 的碎值收敛为 20（角标）/24（辅助）/26（次要）/28（正文）/30（小标题）/32（弹层标题）与展示数字档；各页标题区留白统一为 `--s4 / --s3`，行内提示统一成浅底说明块，首页 hero 顶部行与溢出处理修正。护栏：`note` 必须注册且有标题、单条行内说明超 60 字即失败 | 已被 1.2.6 取代（未提审） |
| **1.2.6** | `v1.2.6` | 本轮提交 | 2026-11-22 | 编辑器写失败不再假成功：首页 / 账单就地编辑写失败时只关确认层、原样保留草稿，提示真实原因（账单不存在 / 存储空间不足）可重试；Excel 导入改为整体检查点（`runCheckpoint` / `rollbackCheckpoint`），新建分类 / 标签 / 账户 + 规则命中 + 批量写账同一事务，任一步失败整体回滚且不留假撤销日志，成功只留一条检查点、撤销一次整批退回；数据健康页异常数用真实 `issueCount` 而非页面只渲染的前 8 条；删账 / 清空文案同步为「可在撤销上一步找回」。护栏：`smoke` 新增 1.2.6 用例（写失败保草稿、导入原子回滚 + 单撤销、健康页报真实异常数、删账文案） | **待上传 / 待提审**（版本号填 `1.2.6`；线上仍为 `1.2.0`） |
| **1.2.0** | `v1.2.0` | 本轮合并 | 2026-11-15（后续重指） | 汇总 1.2.0-dev ~ 1.7.6-dev 全部内容：本机账号隔离与整套账本隔离、全站 UI 精修、guide/health/rules/recurring/transfer 五页（共 16 页）、数据韧性与一致性自检、规则 / 周期 / 转账、引用名快照与孤儿修复、Excel 文本格式 / 分级判重 / 时间契约、写失败原子性与账号切换崩溃恢复、全项目审视修复、失效工具元数据与日更日志清理；`about` 页版本号切到 v1.2.0 | **已上线 ✅（2026-11-20 发布，线上版本号 `1.2.0`）** |
| 1.7.6-dev | *未打标签* | — | 2026-11-16 | 写失败收口补全（`removeBill` / `removeTransferPair` / `repairOrphans` / `upsert` / `removeFrom` / `importAll` / `applySeed` / `resetAll` 均检查真实写结果，失败不记假 undo、不落半套账本）；账号切换新增 `fenli.v1.identity.switch` 日志，启动时补完被中断的切换 / 新建账号；统计现金流改为「全量算总额、只展示 Top6」；Excel 数字型 `20261114` 与剪贴板 TSV 备注逗号误判修复；README 账本 key 数量、Excel 模块体积与 utils 清单同步 | 已并入 `v1.2.0` |
| 1.7.5-dev | *未打标签* | — | 2026-11-15 | 全项目审视批处理：编辑确认层 8 处字段错位、导出金额上限空格被当成 0 元、转账分类占位误报 + 修复误改、编辑丢已删除标签快照、写失败原子性与账号切换回滚、撤销假成功、英文收支值与交易单号归一、xlsx 行号 / 自闭合空行 / 1904 日期系统、转账配对四项校验、OCR 方向噪声词；`check-pages` 增加 WXML 字段引用护栏；新增 6 组回归用例 | 已并入 `v1.2.0` |
| 1.7.4-dev | *未打标签* | — | 2026-11-15 | 修复 Excel 里 `10.00` 被当成「时间看不懂」而静默补 `12:00`：`clockOf` 补齐点号 / 纯整点写法；`planImport` 返回 `timeUnknownRows` / `timeBlank` / `timeSuspects`，导入预览显式列出问题行、改写法建议与「疑似 12:00 旧记录」提示；导出说明页与导入说明同步；新增 2 组回归用例 | 已并入 `v1.2.0` |
| 1.7.3-dev | *未打标签* | — | 2026-11-14 | 修复导入后账单时间 `NaN:NaN`：新增 `utils/bill-time.js` 统一时钟口径、Excel 日期时间全写法归一、导入写完整时间戳 / 导出写 `HH:MM`、判重键跨格式归一、全站写入与展示收口、历史脏 `time` 幂等迁移（启动 / 恢复备份 / 示例 / 账单页 onShow）；新增 3 组回归用例 | 已并入 `v1.2.0` |
| 1.7.2-dev | *未打标签* | — | 2026-11-14 | 导入分级判重（按内容键条数抵扣、稳定 ID / 单号 / 冲突分类统计、`duplicateMode` = smart / id / off）、预览页重复处理方式与原因明细、0 笔可导入时明确反馈与一键切换；说明页与常见问题同步；新增 2 组回归用例 | 已并入 `v1.2.0` |
| 1.7.1-dev | *未打标签* | — | 2026-11-14 | Excel 导出日期 / 时间等文本列改为显式文本格式（`numFmtId=49` + `quotePrefix`，`textCols` 配置、空单元格继承），修复编辑后被 Excel / WPS 重新解析成日期序列号 / 时间小数导致格式混排；金额列保持数值；说明页补充口径与边界；新增 2 组回归用例 | 已并入 `v1.2.0` |
| 1.7.0-dev | *未打标签* | — | 2026-11-14 | 真孤儿批量修复（`orphanPlan` / `applyRepair` / `repairOrphans`，显式选目标 + 二次确认 + 检查点撤销）、`utils/export-files.js` 本机导出文件看板与白名单清理、删除确认文案显性化、说明页新增「删除与改名后的历史账单」、导出弹层关闭后清空筛选、导入自动建分类去 emoji | 已并入 `v1.2.0` |
| 1.6.0-dev | *未打标签* | — | 2026-11-13 | 账单引用名快照（写入冻结 / 删除归档 / 老数据幂等回填）、Excel 导出显式占位与「引用异常」页、回导不猜默认值、自检区分 ARCHIVED / MISSING、账单详情弹层与就地编辑、首页表单重置、使用说明页 | 已并入 `v1.2.0` |
| 1.5.0-dev | *未打标签* | — | 2026-11-13 | 周期账单与订阅看板、账户间转账（成对账单 + `pair_id`）、统计口径统一排除转账、无障碍点击区与对比度、默认分类图标去 emoji 与 `icon_version: 2` 迁移；新增 `pages/recurring`、`pages/transfer` | 已并入 `v1.2.0` |
| 1.4.0-dev | *未打标签* | — | 2026-11-13 | 规则引擎与常用模板、中文账单导入向导、预算滚存与日均可用、环比 / 日历热力 / 现金流；新增 `pages/rules` | 已并入 `v1.2.0` |
| 1.3.0-dev | *未打标签* | — | 2026-11-13 | 数据韧性：schema 化导出、增量撤销与检查点、数据健康页、一致性自检、Beancount / ledger 导出、按账号备份提醒；新增 `pages/health` | 已并入 `v1.2.0` |
| 1.1.0 | `v1.1.0` | `6fdd23d` | 2026-11-11 | 安卓输入框渲染修复、分类 5 列网格与拖动排序、支出/收入标签双轨、标签弹层重做、OCR 备注「付款对象 + 交易单号」、Excel 导出导入、自研 zip/xlsx | 历史基线，已被 `v1.2.0` 取代，仅用于回滚 |
| 1.0.0 | `v1.0.0` | `c229c00` | 2026-11-10 | 首版：11 页本地记账闭环（记账 / 账单 / 统计 / 预算 / 截图识别 / 账户分类标签 / 关于） | 已被 1.1.0 取代，仅留作回滚 |

**版本号规则**：只修 bug、不动数据结构与页面结构 → 第三位 +1（下一版 `1.2.7`）；加功能或改数据结构（含 Storage key、账单字段）→ 第二位 +1（下一版 `1.3.0`），并按 §13「合规红线」的要求写 Storage 迁移；**每次上传时在发布界面填的版本号必须与打的标签一致**，否则日后无法从版本号反查代码。工程内的展示版本统一改 `utils/version.js` 的 `VERSION`，不要在 WXML 里另写一份。

> `1.2.0-dev` ~ `1.7.6-dev` 于 2026-11-15 / 2026-11-16 提交到 `dev` 并合并回 `main`，共用同一次功能提交（提交列记为「—」），现已整体并入 **`v1.2.0`** 标签。`about` 页显示的版本号已切到 `v1.2.0`。上传/提审按 `v1.2.0`；若 `main` 后续又加入未冻结的新功能，请用 `git worktree add ../grjz-release v1.2.0` 检出干净目录，避免应用卡 `localDir` 把开发中的代码打进提审包。

### 提审与上线清单

| 步骤 | 状态 | 说明 |
|---|---|---|
| 1. 代码冻结在提审基准 | 已完成 | `v1.2.0` 已打标签并推送、内容冻结；当前 `main` = `v1.2.0`，应用卡 `localDir` 可直接用；若 `main` 后续前进则用标签 worktree |
| 2. 本地校验 | 已完成 | `v1.2.0` 基准：`SMOKE: PASS (16 pages)`、`check-pages VALIDATION OK`（16 页）；历史 `v1.1.0` 基准曾测 PASS（11 页） |
| 3. 应用卡指向提审目录 | 已完成 | `.wbapp_S4BuoHwarePYtgWkPB1U5o.genie` → `localDir: D:\workbuddy_workspace\grjz` |
| 4. 小程序备案 | **已完成 ✅** | 2026-11-20 收到工信部短信：备案审核通过，备案号 `赣ICP备2026031537号`，审核通过日期 2026-11-20。服务类目（工具）已通过、小程序绑定已授权。备案号由平台自动展示在「更多资料」页，无需在代码里挂。此为提审/发布的共同前置，现已满足 |
| 5. 隐私指引 / 服务内容声明 | **审核未通过一次，待重新提交（2026-11-20）** | 《用户隐私保护指引》与 UGC 声明、订单中心 path 三项早在 2026-11-11 即已提交，mp 后台显示「已更新」；托管拦住的只是「去完善」（再次修改）按钮，**不是未提交**。**2026-11-20 审核失败直接原因：面板「选中的文件」一行用途说明留空**。四类信息（微信昵称头像 / 选中的照片或视频 / **选中的文件** / 剪切板）逐项用途文案与逐字段填法见 `.workbuddy/reports/2026-11-15-用户隐私保护指引填写稿.md` §0。**「选中的文件」是必需项不能删**（`mine.js` 用 `wx.chooseMessageFile` 从聊天导入 .xlsx），必须填用途；**不要新增「访问你的摄像头」**；手机号／邮箱填本人真实可用且与备案一致，通知方式选「弹窗」；UGC 选「不包含」。审核状态以 mp 后台／托管面板显示为准 |
| 6. 上传代码 | **已完成 ✅（2026-11-20）** | 已在应用卡「分享」通道上传，版本号填 `1.2.0` |
| 7. 生成体验版真机自测 | 已完成 ✅ | 重点验证了本机账号登录→切换→退出账本隔离、周期账单、转账、Excel 导出后重新导入（含日期时间格式） |
| 8. 提交审核 | **已完成 ✅（2026-11-20）** | 用户确认正式版审核已通过；功能页面 `pages/index/index`，功能说明按 §11 第 6 条口径 |
| 9. 审核通过后点「发布」 | **已完成 ✅（2026-11-20）** | 用户已在托管面板对正式版点「发布」，状态变为「已发布」，小程序正式上线 |
| 10. 发布后回填线上版本号 | **已完成 ✅** | 版本台账已补「1.2.0 / 已上线 + 2026-11-20」，线上版本号 `1.2.0`，与 `v1.2.0` 标签一致 |

> 现状一句话：**v1.2.0 已于 2026-11-20 正式发布上线**——备案号下发、隐私指引通过、正式版审核通过、面板点「发布」全部完成，线上版本号 `1.2.0`。后续功能仍一律在 `dev` 开发、按分支同步规则合并并打新标签，不要覆盖线上基准。

### 审核期热修

```bash
git worktree add ../grjz-release v1.2.0   # 检出提审基准到独立目录，只用于上传与热修
# 在 ../grjz-release 修复、提交、打 v1.2.1、重新上传
git cherry-pick <hotfix-commit>           # 回到主目录同步到 dev
```

### 忽略规则

- `.gitignore`：排除 `project.private.config.json`、`node_modules/`、`.DS_Store`、`*.log`、`*.tmp`、`.miniprogram/`、`.workbuddy-ai/`（另一套 AI 工具的本地记忆，与 `.workbuddy/memory` 重复，只保留在本机）。
- `project.config.json` → `packOptions.ignore`：排除 `.git`、`.gitignore`、`README.md`、`.workbuddy/`、`.workbuddy-ai/`、`tools/`，避免仓库对象与文档被打进小程序代码包。
- 仓库局部设置 `core.autocrlf false`，避免 Windows 下切换分支时行尾变化导致上传包字节不一致。

---

## 13. 后续规划

| 优先级 | 候选 |
|---|---|
| 1.1 已实现 | 账单页统一筛选弹层（时间 / 账户 / 分类 / 标签 / 备注 / 收支类型，默认本月、即时生效、顶部单一入口）、按筛选结果统计的标签收支面板；清空全部数据的自定义密码保护；保存与编辑前的信息核对弹层；首页账户／备注常驻首屏、数字键盘缩小与整页一屏布局；分类多行网格与拖动排序；支出 / 收入两套独立标签与旧数据迁移；OCR 备注 = 付款对象 + 交易单号；安卓原生输入框文字错位修复 |
| 1.2 已实现（不碰合规与数据结构） | 本机账号登录 / 切换 / 退出三态、整套账本按账号隔离与旧数据兼容、全站 UI 系统精修 |
| 1.3 已实现（数据韧性） | schema 化导出与旧备份兼容、最近 20 步撤销（增量 + 检查点）、容量看板、账号存档占用、引用完整性自检、Beancount / ledger 纯文本导出、按账号备份提醒、新增 key 随账号隔离 |
| 1.4 已实现（录入效率与分析） | 本机自动分类规则、常用模板、复制上一笔、中文账单导入向导、预算滚存与日均可用、环比、支出日历热力、现金流去向 |
| 1.5 已实现（周期与转账） | 本地周期模板与到期待补记确认、订阅年化看板、账户间转账（成对账单 + `pair_id`）与统计口径统一排除、整对删除与撤销、无障碍点击区 / 对比度 / 辅助文字、默认分类图标去 emoji 并幂等迁移 |
| 1.6 已实现（历史引用治理） | 账单写入冻结分类 / 账户 / 标签名快照、删除分类 / 标签改为归档后删实体、Excel 显式占位与「引用异常」页、回导不猜、自检区分已归档与真孤儿、账单详情弹层与就地编辑、首页表单重置、使用说明页 |
| 1.7 已实现（孤儿闭环与清理） | 数据健康页批量修复真孤儿（显式目标 + 二次确认 + 检查点撤销）、本机导出文件看板与白名单清理、删除确认文案显性化、说明页「删除与改名后的历史账单」、导出弹层关闭后清空筛选 |
| 1.7.1 已实现（导出格式修复） | Excel 导出日期 / 时间等文本列显式文本格式（`numFmtId=49` + `quotePrefix`），编辑不再被重新解析成日期序列号 / 时间小数；金额列保持数值、空格子继承文本样式；说明页写明边界；历史已被编辑成序列号的文件仍可回导 |
| 1.7.2 已实现（导入去重治理） | 内容键布尔判重改按条数抵扣（不再误吞同日多笔相同消费）、稳定 ID / 交易单号 / 内容匹配 / ID 冲突分级统计、`duplicateMode` 三策略、重复原因分布与明细、0 笔可导入时按钮可点且给结论与「全部导入」出路 |
| 1.7.3 已实现（导入时间格式修复） | 账单 `time` 唯一契约（库内完整时间戳 / Excel `HH:MM`）、`utils/bill-time.js` 统一时钟解析、Excel 日期时间全写法归一（斜杠 / 中文 / 8 位连写 / 序列号 / 时间小数 / 12 小时制 / 全角 / 引号）、所有写入口与展示层收口、历史 `NaN:NaN` 账单进入账单页即幂等修复、判重内容键跨格式归一、说明页写明可识别写法 |
| 1.7.4 已实现（点号时间与兜底透明化） | `10.00` / `10` / `9.05` 等点号与纯整点写法正确还原成 `HH:MM`；时间留空或看不懂时在预览里列出行号与原值、给改写法建议；识别「与本机 12:00 账单只差时间」的疑似旧记录并提示先删除再重导；导出说明页补上点号写法与 WPS 文本格式三角提示 |
| 1.7.5 已实现（全项目审视批处理） | 账单编辑二次确认层恢复完整字段；导出金额上限的空格 / 货币符号不再变成「0 元」；完整性检查排除转账账单的分类占位（账户 / 金额 / 日期仍查），配对校验补齐方向 / 日期 / 账户 / 标记；编辑保存保留已删除标签的冻结名字与占位；所有主要写入口在 Storage 写满时原子失败（不记假 undo、不推进周期模板、不落半套账本），账号切换写 state 失败会回滚活跃账本；撤销不再「假成功」；收支值支持英文，带字母前缀的交易单号能判重；xlsx 尊重 `row r` 行号与自闭合空行、支持 1904 日期系统；OCR 收支方向不被表头和否定语境带偏；`check-pages` 增加 WXML 布尔开关 / 未定义字段引用护栏 |
| 剩余候选（P1，需评估） | 组合筛选中的金额区间、搜索高亮、超支主动提醒、更多纯文本 / CSV 导出格式、分类图标换成统一线性图标（当前已是单字）、读屏语义的进一步细化 |
| P2（需重新评估合规） | 云同步 / 服务端账号体系、分享账本与多人协作、纯本地分账（AA）、真实云端 OCR |

**合规红线**：云同步会推翻备案备注与隐私指引中「数据仅保存在用户设备本地」的口径；分享 / 协作 / 评论与已提交的「不包含 UGC」声明直接冲突，个人主体还容易被判社交类目。新版本若修改 `store.js` 的 key 或账单字段，必须兼容 1.0 用户手机上已有的 Storage 数据并写迁移逻辑。

**1.2 追加红线**：本机账号**不得**演化成服务端账号——禁止 `wx.login` / `code2session` / openid / 云开发数据库 / 任何把昵称、头像或账本发出设备的逻辑。一旦引入，备案备注、隐私指引与「不包含 UGC」声明都要重做，属于 P2 的合规评估范围。「用户信息（微信昵称、头像）」隐私声明填写稿见 `.workbuddy/reports/2026-11-15-用户隐私保护指引填写稿.md`，必须在提审前于后台提交并通过审核。

**1.3–1.7.5 追加红线**：撤销检查点、规则 / 模板 / 周期模板、转账配对与订阅看板一律只在本机读写；不得引入后台定时、推送、订阅服务查询或「自动补记」写库（补记必须经用户确认）。新增 Storage key 必须兼容老用户「读不到即为空」；新增账单字段必须「有才写」，不能让旧账单或旧备份失效。转账分类只用于记录自洽，统计层是唯一排除入口，页面不要各自再写一遍过滤。**修复失效引用不得替用户猜分类 / 账户，不得改写已有名字快照；清理本机文件必须走文件名白名单，不能按通配符或递归删目录，更不能删撤销检查点。** **账单 `time` 只能是 `YYYY-MM-DD HH:MM:SS`：任何写入口都要过 `bill-time.normalize()`，任何展示口都要过 `bill-time.clockOf()`，禁止把裸 `HH:MM` 交给 `F.toDate()`；迁移必须幂等、不进撤销日志、不放在 `restore()` 里（会破坏检查点整体恢复）。** 时间解析不了时不得静默写 `12:00`：必须把行号与原值带进导入预览，并提示改写法；新增时间写法要同时保证 Excel 时间小数与日期序列号分支不被挤掉。** 任何写账单的路径都必须先 `getBills().slice()` 再改、检查 `write()` 返回值，失败时不记 undo / 不推进周期模板 / 不给页面报 `ok`；账号切换的最后一步写 state 失败必须回滚活跃账本，否则会用错账号的数据覆盖存档。**转账账单的分类只是占位**：引用完整性检查与真孤儿修复都要跳过它（账户 / 金额 / 日期仍照常查），与统计层排除转账的口径保持一致。

---

## 14. 已知限制与常见问题

| 问题 | 说明 |
|---|---|
| 换手机数据没了 | 设计如此，无云同步；用「我的 → 导出 Excel」选「全部」时间段（必要时加筛选条件），发到「文件传输助手」保存，新手机上「导入 Excel」选回该文件 |
| 删错了能不能撤销 | 能。最近 20 步可撤销：单笔增删改记受影响的实体，清空 / 导入 / 恢复 / 删分类标签账户 / 删转账 / 周期补记 / 批量修复失效引用走完整账本检查点。入口在「我的 → 撤销上一步」或「数据健康」页。切换账号后日志会清空，不跨账号撤销 |
| 删了分类 / 标签，以前的账会变成「未分类」吗 | 不会。删除是「归档」：这些账单保留记账那一刻的分类 / 标签名字，明细、统计、Excel 导出都按原名显示，导出写成「已删除分类：原名字」并单列到「引用异常」页。改名则相反——实体还在，历史账单按 id 跟着显示新名字。详见「使用说明 → 删除与改名后的历史账单」 |
| 数据健康说有「失效引用」怎么办 | 点「批量修复失效引用」，选好要改到的支出 / 收入分类和账户，确认后一次改好；只处理连名字快照都没有的真孤儿，已归档的历史名字不动。整步会存检查点，可在「撤销上一步」回退。修复前建议先导出一份备份。1.7.5 起转账两条的分类占位不再算失效引用（转账分类本就是让记录自洽用的，统计里也排除），批量修复不会改写转账账单；账户 / 金额 / 日期、配对的收支方向 / 日期 / 账户 / 方向标记仍会检查 |
| 账单页点「确认修改」时，弹层里金额和分类全是空白 | 已在 1.7.5 修复。开关 `editConfirm` 与展示对象 `editConfirmData` 拆开后，WXML 仍写了 8 处 `{{editConfirm.xxx}}`，对布尔值取属性全是空。现在改成 `editConfirmData.xxx`，`check-pages.js` 也加了「布尔开关被当对象访问」的静态护栏，同类错位不会再溜过去 |
| 导出时「最大金额」只填了个 `¥` 或空格，预览变成 0 笔 | 已在 1.7.5 修复。旧版 `Number('') === 0` 把清掉符号后的空串当成「上限 0 元」，于是所有正金额都被排除，摘要里却不显示金额条件。现在清符号后先判空，视为「不限」；明确填 0 仍然生效 |
| 导入 Excel 后日期整体差了 4 年 | 多半是 Mac 版 Excel 的 1904 日期系统文件：序列号比 1900 体系少 1462 天。1.7.5 起读取时会识别 `workbookPr date1904` 并在换算时补齐，无需手动改文件 |
| 导入 Excel 后账单时间显示 `NaN:NaN`，或者日期时间乱了 | 已在 1.7.3 修复。原因是旧版导入只写了 `09:51` 这样的裸 `HH:MM`，而账单页按完整时间戳解析，`new Date('09:51')` 是无效日期。现在 Excel 的「日期」「时间」列会统一转成账单格式：库里存 `YYYY-MM-DD HH:MM:SS`、界面显示 `HH:MM`、导出写 `HH:MM`；斜杠 / 中文日期、8 位连写 `20261114`、Excel 日期序列号与时间小数、`09时51分`、`0951`、上午下午 / AM/PM、全角与引号都能识别。**已经写坏的老账单不用重新导入**：进入「账单」页或冷启动小程序时会自动幂等修复，金额、分类、备注、标签都不动，也不占撤销步数 |
| 表格里填的是 10 点，导入后却显示 12:00 | 多半把时间写成了 `10.00`（输入法把冒号敲成点，或单元格是数值格式）。1.7.4 起 `10.00` / `10` / `9.05` 这类点号与纯整点写法都能正确还原成 `10:00`；**建议仍统一写成 `10:00` 这种 `HH:MM`**。如果时间确实看不懂或留空，导入预览会明确列出第几行、原值是什么、已暂按 12:00 补，不再静默改掉。**已经按 12:00 导入过的那笔不会自动改**：先在账单页删掉它，再重新导入同一份表格；重导时预览还会提示「与本机一笔 12:00 账单只差时间」，避免变成两笔 |
| 导出的 Excel 会不会一直占手机空间 | 会存到本机 `USER_DATA_PATH`，多次导出会累积。「数据健康 → 本机导出文件」列出数量与占用，二次确认后按白名单清理；只删本小程序生成的 `.xlsx` / `.txt`，撤销检查点、头像、截图与账本数据都不动。刚生成还没发送的文件也会被删，先发送再清理 |
| 撤销会不会占用很多空间 | 单笔日志只存一条记录；整体操作的检查点写在本地文件 `USER_DATA_PATH`，不占 Storage 单 key 额度；超过 20 条时旧检查点文件会自动删掉 |
| 点了「保存这一笔」怎么没记上 | 保存后会先弹信息核对层，需再点「确认记下」才真正写入；点「返回修改」或遮罩不会记录 |
| 写备注时数字键盘不见了 | 设计如此：备注输入框常驻首屏，点它会收起自绘数字键盘、唤起微信输入法；点右侧「完成」或输入框外任意处即自动恢复数字键盘 |
| 小屏手机上分类区还是会滚 | 常规机型整页一屏不滚动；极小屏（如 iPhone SE）高度不足时，中间分类区保留 `scroll-view` 兜底，账户、备注、键盘与保存按钮仍固定可见 |
| 支出和收入的标签能分开管吗 | 本来就是两套：记账页随「支出 / 收入」切换，标签管理页顶部也能分别切换，两套各自新增、改名、删除与按最近使用排序，同名互不冲突；老账本升级时按账单引用自动拆分 |
| 切到「收入」后刚选的标签怎么没了 | 设计如此：两套标签不共用，切换收支会清掉另一套已选的标签，避免把支出标签记到收入账单上；账单筛选切「仅支出 / 仅收入」时同理 |
| 想按一段时间/某个标签/分类查账 | 账单页点顶部「筛选 ⌄」，在同一个弹层里选时间、账户、分类、标签、备注或收支类型，可任意组合；展开「标签收支」可看当前筛选结果下每个标签的笔数与收支 |
| 清空密码忘了怎么办 | 本机没有找回入口。先导出 JSON 备份，再到微信「设置 → 通用 → 存储空间」清理本小程序后重新进入；数据会丢失，请务必先备份 |
| 清空密码是加密吗 | 不是。只在本地保存加盐哈希、不存明文，用于防止误触与他人误删，不具备密码学安全强度 |
| 不登录能用吗 | 能。未登录就是「本机账本」这一独立身份，全部功能照常使用 |
| 登录后原来的账单去哪了 | 首次登录会把原本机账本整体归入第一个账号（移动、不复制）。退出后本机账本是空白起点，重新登录该账号即可看到 |
| 切换账号会不会把账单搞混 | 不会。每个身份的账单、分类、标签、账户、预算都是独立一套，切换时先存当前再载目标，同一时刻只有一份活跃数据；切换还会清掉未提交的草稿与旧筛选条件 |
| 换手机时多个账号怎么办 | 逐个账号切换后分别导出 JSON / Excel，新手机上分别导入。备份文件不含其它账号的数据 |
| 登录会不会上传我的头像昵称 | 不会。头像与昵称由微信前端提供，只复制到小程序本机文件目录、路径只写本机 Storage；不调用微信登录接口、不获取 openid、不发起任何网络请求 |
| 能不能识别截图里的字 | 默认只能解析你粘贴/输入的文字；真实图像识别需自配 HTTPS 服务并登记合法域名 |
| 分类图标显示不一致 | 1.5 起默认分类统一用单个汉字（食 / 行 / 购 …），老账本启动时会自动迁移一次，用户自己设的图标原样保留；Tab 图标一直是统一几何 PNG |
| 账户之间转账怎么记 | 用「我的 → 账户间转账」。一笔转账写成转出 + 转入两条等额账单，共用一个配对标识；收支、预算、分类占比、趋势与现金流都会排除它，只有两个账户的余额一减一加。转账行不能单条改，删除时整对删 |
| 为什么统计里看不到转账金额 | 设计如此：转账不是收入也不是支出，计进去会虚增收支总额。账单列表里仍能看到并标注「转账 · 不计收支」，统计页会写明已排除几笔 |
| 记账规则会不会改掉我已经记的账单 | 不会。规则只在新建时预填空的分类 / 账户、补标签，用户手动选过的值优先；已保存的账单、编辑态、Excel 导入已映射好的分类账户都不会被改写 |
| 导出的 Excel 里，日期编辑一下就变成 `2026/11/13`、时间变成小数，格式混排 | 1.7.1 起「日期」「时间」等文本列已显式设为文本格式（`numFmtId=49` + `quotePrefix`）：重新打开、按 F2 回车、重新输入或补填都不会被 Excel / WPS 重新解析，同一列不会再横杠 / 斜杠 / 数字混排；金额列仍是数值，可正常求和排序。**代价**：这两列不能直接参与 Excel 的日期函数，需要计算时手动把列格式改成「日期」。已经编辑过的旧文件照样能回导——导入侧同时认 `YYYY-MM-DD`、斜杠 / 中文日期、Excel 日期序列号与时间小数 |
| 微信 / 支付宝导出的账单压缩包导不进来 | 官方导出常是加密 zip，部分 CSV 还是 GBK 编码。请先在电脑或手机上解压，用 Excel / WPS 另存为 `.xlsx`（UTF-8）再导入；也可以直接在 Excel 里复制含表头的数据区域，用「粘贴表格导入」。本小程序不联网、不内置解密与 GBK 码表 |
| 导入 Excel 点了没反应，预览全是「重复跳过」 | 多数情况是导入了自己刚导出的同一份文件：每行「记录ID」都能在本机账本里找到，去重后 0 笔新增，本来就不该写数据。1.7.2 起 **0 笔时按钮不再禁用**，点击会弹「没有新增记录」说明原因，可展开重复明细看每行的判定依据，还能一键切到「全部导入」。若确实在 Excel 里加了新行却仍被判重复，先看明细里的原因：内容相同的行现在**按本机已有条数逐笔抵扣**，同日多笔相同消费不会被误吞；记录ID 相同但金额 / 日期被改过的行会标为「冲突」并跳过，不会覆盖已有账单 |
| 点「导入 Excel」没弹出文件选择器 | 部分电脑端小程序里 `wx.chooseMessageFile` 调用后无任何回调。改用「我的 → 粘贴表格导入」：复制 Excel 里的数据区域即可，同样先看预览再写入。其它失败（API 缺失、文件过期、后缀不对）现在都会有明确弹窗 |
| 周期账单会自己帮我记上吗 | 不会。没有后台定时与推送，只在打开小程序时比对日期，首页或「我的」提示有几期到期，点进「周期账单」确认后才写账本；补记可用「撤销上一步」整体撤回 |
| 新建周期模板会不会倒补一堆历史账单 | 不会。新模板从今天起算到期，下一个周期才提醒；停用模板不参与补记，一次最多补 12 期 |
| 订阅看板会读取我的订阅服务吗 | 不会。它只按「订阅 / 会员 / 自动续费 / 包月 / 包年」标签聚合本机近 12 个月的账单，估算年化与下次扣费日，只读、不联网、不改账单、不会自动扣款 |
| 会不会自动同步微信/银行流水 | 不会，也没有这个能力 |
| 推送失败 `Failed to connect ... over proxy` | 全局 Git 配置可能写死了本机代理地址；确认代理软件已启动，或在仓库内临时覆盖 `git -c http.proxy= push origin main` |

工程目前无云端、无服务端账号、无支付、无内容发布、无内容安全接口，属于非经营性个人工具。1.2 的「本机账号」只是本机 Storage 的分桶标识，登录入口不联网、不换取微信身份标识。

---

本仓库为个人项目，代码仅供个人使用与学习；不含第三方依赖，未附开源许可证。
