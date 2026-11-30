# 简易分厘记账

一个本地优先的微信小程序：一个小程序，两本账。

- **简账本**：日常收支记账，金额、分类、账户、标签、预算、统计、备份与操作日志。
- **工量本**：按项目、员工、单位记录工作量，支持统计、导入导出、账本管理与数据维护。

两本账相互独立，通过启动选择页或「我的」页切换。应用显示名为「简易分厘记账」，页面内账本入口名为「简账本 / 工量本」。

当前版本：**v1.4.0**

---

## 1. 项目定位

- 原生微信小程序工程，无第三方 UI 框架，`miniprogramRoot` 为项目根目录。
- 数据默认保存在本机 `wx.StorageSync` 与小程序沙箱文件目录，不依赖云开发、不需要微信登录态或 openid。
- 「截图识别」默认走本地文字解析；只有在管理页主动填写 OCR 接口地址后，才会向该地址发起网络请求。
- 金额在简账本中以「分」为单位存整数；工量本数量使用十进制精确计算，避免浮点误差。
- 代码展示版本统一来源于 `utils/version.js`，当前为 `v1.4.0`。打 Git 标签、上传界面填写的版本号与本文档的版本说明必须与之保持一致。

---

## 2. 页面结构

### 2.1 启动与切换

| 页面 | 作用 |
|---|---|
| `pages/launcher/launcher` | 冷启动入口，选择进入简账本或工量本 |
| `pages/profile/profile` | 「我的」tab，展示当前使用的账本并提供切换入口 |

`app.js` 在 `onLaunch` 中完成 `store.init()`、`identity.init()` 与键盘广播，保证冷启动直达任意 tab 时默认分类、账户与身份状态都已就绪。

### 2.2 简账本（主包）

TabBar 依次为：**记账 / 账单 / 统计 / 管理 / 我的**。

| 目录 | 功能 |
|---|---|
| `pages/index` | 记一笔：收支切换、金额键盘、账户、备注、标签、日期时间、保存前核对 |
| `pages/bills` | 账单列表、筛选、编辑、删除、转账配对、导出 |
| `pages/stats` | 统计、趋势、分类/标签榜、热力图、现金流 |
| `pages/mine` | 简账本管理入口：身份切换、数据管理、操作日志、使用说明、关于 |
| `pages/data-management` | 数据管理（独立二级页）：备份恢复、账单导出、本地文件占用 |
| `pages/op-log` | 操作日志：最近 14 天的写操作记录，可一键清空 |
| `pages/accounts` | 账户管理 |
| `pages/categories` | 收支独立分类与排序 |
| `pages/tags` | 支出/收入两套标签 |
| `pages/budget` | 月度预算与分类预算 |
| `pages/rules` | 自动分类规则 |
| `pages/recurring` | 周期账单模板与看板 |
| `pages/transfer` | 账户间转账 |
| `pages/ocr` | 截图识别/文字解析录入 |
| `pages/ledger` | 纯文本账本查看 |
| `pages/health` | 数据完整性检查与修复 |
| `pages/guide` | 使用说明 |
| `pages/about` | 关于与版本信息 |

### 2.3 工量本（分包）

分包根目录为 `packages/worklog`，内部跳转必须使用 `/packages/worklog/pages/...` 路径。

页面包括：首页、工作记录、统计、管理、欢迎页、记录表单、记录详情、员工管理、员工详情、项目管理、项目详情、单位管理、标签管理、账本管理、账本表单、数据管理、导入预览、应用设置、回收站、操作日志、使用说明。

工量本内置 `module-tabs` 组件，使用 `wx.reLaunch` 在模块间切换；主包 tab 使用 `wx.switchTab`。

### 2.4 使用说明总览

小程序内有三处面向用户的说明，全部是静态内容、不读写数据：

| 说明 | 位置 | 覆盖范围 |
|---|---|---|
| 简账本使用说明 | 简账本「管理 → 使用说明」（`pages/guide`） | 管理页、周期账单、订阅看板、账户间转账、撤销、数据健康、备份恢复、历史名字规则、规则与模板 |
| 工量本使用说明 | 工量本「管理 → 使用说明」（`packages/worklog/pages/guide`） | 快速开始、账本管理、员工/项目/单位/标签、工作记录、统计、Excel 导入导出、备份恢复、操作日志 |
| 关于本小程序 | 任一账本「我的 → 关于本小程序」（`pages/about`） | 小程序做什么/不做什么、数据存在哪、截图识别边界 |

**两本账怎么切换**：冷启动时在应用选择页选一本；进入后点底部「我的」tab，在两张账本卡中点另一本即可跳转。两本账的数据完全隔离，互不共享。

**记一笔的入口**：简账本在底部「记账」tab；工量本在底部「记录」tab 点「+」。两者都支持先建基础资料（账户/分类/标签，或员工/项目/单位/标签）再录数据。

**统计口径**：简账本在「统计」tab 看收支与预算；工量本在「统计」模块默认按员工汇总，可切到项目/单位/日期/标签/备注共六个维度，占比按记录条数算，不同单位分别汇总、不合并相加。

**数据安全**：两本账数据都只在这台手机上，不联网、不跨设备同步。卸载微信、清理小程序数据或换手机都会丢失，务必定期到各自「管理 → 数据管理 → 备份为 Excel」生成备份并发送到自己留存。

---

## 3. 数据与隐私

### 3.1 简账本存储

`utils/store.js` 定义活跃账本 key：

| Key | 内容 |
|---|---|
| `fenli.v1.bills` | 账单 |
| `fenli.v1.categories` | 分类（支出/收入） |
| `fenli.v1.tags` | 标签（支出/收入两套） |
| `fenli.v1.accounts` | 账户 |
| `fenli.v1.budgets` | 预算 |
| `fenli.v1.meta` | 初始化标记、默认账户、排序模式等 |
| `fenli.v1.rules` | 自动分类规则 |
| `fenli.v1.templates` | 常用账单模板 |
| `fenli.v1.recurring` | 周期账单模板 |
| `fenli.v1.undo` | 当前会话撤销日志，不进入账号存档 |
| `fenli.v1.opLog` | 操作日志，只保留最近 14 天 |

`utils/identity.js` 使用 `fenli.v1.identity`、`fenli.v1.identity.switch` 与 `fenli.v1.profile.<id>.data` 实现本机身份与整本账本换入换出。昵称、头像路径与账号短码只写本机 Storage；短码与微信 openid / unionid 无关。

### 3.2 工量本存储

`packages/worklog/storage/` 负责工量本数据、文件适配、路径、schema 与账本集合。schema 内置 16 个单位、5 个标签、6 档石板蓝灰账本标识色；旧账本颜色只在展示时归一化，不改写已存数据。工量本操作日志独立存放于 `worklog.opLog`，同样只保留 14 天。

### 3.3 操作日志

`utils/op-log.js` 是两本账本共用的轻量日志实现，通过不同 Storage key 隔离：

- 只按时间保留，**只留最近 14 天**，不限制条数（限制条数会让高频操作把当天的记录挤掉）。
- 过期条目在读取、写入与打开日志页时都会真正落盘清除，不占空间。
- 覆盖范围：账单与基础资料的新增/修改/删除/查询，转账、周期补记、批量修复、撤销，预算、规则、模板、订阅，身份登录/切换/退出/新建账本，备份、恢复、导出、导入、示例数据、清空数据。
- 记录失败只吞掉日志本身（`try/catch`），不会因为日志写不进去而拖垮记账。

### 3.4 导出与恢复

- 账单 Excel：`分厘账单_*.xlsx`，由 `utils/excel-bills.js` 与 `utils/xlsx.js` 生成/解析。
- 账单 CSV：`分厘账单_*.csv`，同一套筛选条件的纯文本版本。
- 完整备份（Excel）：`分厘备份_*.xlsx`，一册多表（账户 / 分类 / 标签 / 预算 / 账单 / 规则 / 模板 / 周期账单），由 `utils/ledger-backup.js` 生成与还原；恢复走「整本覆盖」语义，写前先打撤销检查点。
- 完整备份（JSON）：由 `utils/store.js` 的 `exportAll` / `importAll` 处理，保留 schema 版本以便旧数据兼容，字段一个不丢，适合换机搬运。
- 纯文本账本：`分厘账本_*.txt`，由 `utils/beancount.js` 生成 Beancount / ledger 格式。
- `utils/export-files.js` 只按「前缀 + 后缀」白名单扫描和删除本机导出文件，不会递归删目录，也不会碰检查点、头像或截图。

### 3.5 本地文件占用

两本账本的「数据管理」页都提供占用面板，把「数据存在哪、各占多大」一次讲清：

| 分组 | 内容 | 可删除 |
|---|---|---|
| 账本数据 | 账本、分类、账单、记录等核心数据 | 否（保护，只能走「清空数据」） |
| 备份文件 | 手动备份与危险操作前的自动快照 | 是 |
| 导出文件 | 导出的 Excel / CSV / TXT | 是 |
| 导入报告 | Excel 导入的核对结果（工量本） | 是 |
| 操作日志 | 最近 14 天的写操作记录 | 是（清空日志） |
| 临时文件 | 写入过程中的中转文件（工量本） | 是 |

删除一律先弹二次确认，确认后才逐文件 `unlink`，删完立即刷新占用与备份列表。账本数据不给删除入口：工量本的 `purge('data')` 直接返回 `PROTECTED`。

---

## 4. 设计系统（v2）

两本账本共用一套语义令牌，主色为低饱和深墨蓝；v2 起解除「禁渐变 / 禁大圆角 / 禁动画 / 字阶白名单 / 单一色板」等历史视觉限制：

- 令牌：`--ink #1d2420` / `--muted #626b66` / `--faint #7d8680`，`--accent #e7eef2` / `--accent-deep #2f4858`，`--deep #101a1f`
- 表面：`--bg #ffffff`，卡片为白→浅灰微渐变 + 三级极淡阴影
- 圆角：卡片 `--r-lg 24rpx`，按钮 `--r-btn 14rpx`，胶囊 `--r-pill`
- 字阶：八级 `--fs-*` 72 / 48 / 36 / 32 / 28 / 26 / 24 / 20rpx
- 版心：页面左右 `32rpx`，卡片内边距 `24–32rpx`，主按钮高 `96rpx`

`app.wxss` 定义主包设计令牌，`packages/worklog/styles/global.wxss` 定义工量本全局样式；两者令牌必须一致。完整规范见 `docs/worklog/UI_DESIGN.md`，可复用的美化提示词见 `docs/UI_BEAUTIFY_PROMPTS.md`。

### 4.1 弹层规范

| 类名 | 用途 |
|---|---|
| `.sheet` | 贴底弹层，`max-height: 78vh` |
| `.sheet-form` | 含输入框的弹层：全屏、`top/bottom: 0`、不绑键盘高度、无位移，避免原生输入层错位 |
| `.sheet-head` | 标题栏 |
| `.sheet-cancel` | 标题栏左侧「取消」，与右侧主操作并排 |
| `.sheet-action` | 标题栏右侧主操作（保存 / 确定 / 生成） |
| `.sheet-body` | 内容区，可滚动 |
| `.sheet-foot` | 底栏，放删除等次要动作 |
| `.sheet-foot-actions` | 底栏并排按钮容器（两个按钮等宽） |
| `.sheet-commit-foot` | 显式例外：允许把主操作放到 `sheet-foot` 的标记 |

约定：**主操作在标题栏时，「取消」必须并排在标题栏左侧**，不允许把取消单独留在屏幕最底部；底栏只放删除、次要动作，没有内容就整条不渲染。`tools/check-pages.js` 与 `tools/smoke.js` 都有对应护栏。

---

## 5. 开发校验

项目自带 Node 脚本，不依赖 npm 包：

| 命令 | 作用 |
|---|---|
| `node tools/check-pages.js` | 主包 WXML handler、字段、版本号、启动初始化与设计规范护栏 |
| `node tools/smoke.js` | 主包页面挂载与业务流程冒烟 |
| `node tools/worklog/validate.js` | 工量本分包路由、页面完整性与事件绑定校验 |
| `node tools/worklog/smoke.js` | 工量本数据层、备份、导入导出、占用面板冒烟 |
| `node tools/worklog/ui-flows.js` | 工量本筛选、表单、统计等 UI 流程 |
| `node tools/worklog/preview-sim.js` | Storage 能力降级模拟 |
| `node tools/worklog/perf.js` | 3000 条记录下的写入、查询与统计性能观察 |
| `node tools/gen-icons.js` | 重新生成 tabBar 图标 |

`tools/check-pages.js` 内置的护栏包括：页面 handler 与 data 字段必须对得上、版本号只能来自 `utils/version.js`、日志页结构不得回退、写入口必须记日志、占用面板必须二次确认后才删除、`purge` 不得删除账本数据、导出白名单必须覆盖 `.xlsx / .csv / .txt / .json`、主操作在标题栏时「取消」不能单独留在底栏。

发布前建议至少执行：

```bash
node tools/check-pages.js
node tools/smoke.js
node tools/worklog/validate.js
node tools/worklog/smoke.js
node tools/worklog/ui-flows.js
node tools/worklog/preview-sim.js
```

---

## 6. 工程配置

`project.config.json`：

- `appid`：`touristappid`
- `projectname`：简易分厘记账
- `compileType`：`miniprogram`
- `miniprogramRoot`：`./`
- `lazyCodeLoading`：`requiredComponents`（见 `app.json`）

上传包通过 `packOptions.ignore` 排除非运行内容：`.workbuddy`、`.workbuddy-ai`、`tools`、`docs`、`.git`、`.gitignore`、`README.md`、`project.private.config.json` 与应用卡元数据文件。

`sitemap.json` 当前允许所有页面被索引。

---

## 7. 目录总览

```text
app.js / app.json / app.wxss      小程序入口、页面注册、全局样式
pages/                           简账本主包页面
packages/worklog/                工量本分包页面、服务、存储、组件与样式
components/note/                 主包复用输入提示组件
utils/                           简账本数据、导出、解析、身份、日志、键盘等模块
assets/tab/                      tabBar 图标
tools/                           校验脚本与图标生成脚本
docs/worklog/                    工量本设计与架构资料、变更记录
project.config.json              微信开发者工具项目配置
sitemap.json                     站点地图
```

---

## 8. 边界说明

- Storage 数据只在本机；卸载微信或清理小程序数据会丢失本地账本，请先导出备份。
- 账号切换是整本账本换入换出，切换过程中写入了 `fenli.v1.identity.switch` 作为恢复日志，避免进程中断导致串号。
- 工量本内部页面路径必须与分包注册一致；新增入口后应运行 `node tools/worklog/validate.js`。
- OCR 接口为可选能力，填写后图片会以 base64 POST 到用户自配地址；未填写时不联网。
- 操作日志只保留 14 天，且随时可清空；它不是审计凭证，重要数据请用「完整备份」留档。
- 页面展示版本只改 `utils/version.js`，不要在 WXML 中写死版本号。

---

## 9. 版本记录

| 版本 | 要点 |
|---|---|
| v1.4.0 | 界面与排版全面升级到 v2 设计系统：两本账本统一语义令牌（表面/文字/线条/圆角/阴影/字阶），卡片浅渐变与三级极淡阴影、主按钮渐变实底、弹层拖拽条与空状态渐变图标、120–240ms 按压与入场动效并遵循 reduced-motion；简账本核心四页与 14 个功能页、工量本核心四页与 17 个二级页全部统一范式；启动页加入随时间问候与账本摘要，tabBar 配色对齐新令牌；数字对齐改用右对齐+容器约束，不使用 tabular-nums。 |
| v1.4.2 | 工量本统计在员工/项目/单位/日期/标签之外新增**按备注**维度（空备注归入「未填写备注」，口径与其它维度一致）；新增「统计方式」下拉，与顶部统计视角栏双向联动，切换后结果自动更新，默认仍按员工；统计页 UI 升级：统计视角标签、汇总卡高光、分组排名徽章与渐变进度条。同步重写两本账使用说明与本总览：补足底部五模块（含「我的」）、统计章节纳入六维度与下拉切换、修正文案口径，与当前功能一致。 |
| v1.3.1 | 数据管理拆为独立二级页（简账本 / 工量本同构）；本地文件占用支持就地删除日志、备份、导出、导入报告与临时文件（二次确认）；操作日志两本账本对齐、只留 14 天并覆盖全部写入口；修复账单编辑面板金额无法直接修改，保存/取消并排标题栏，导出「生成文件」移到底栏；全站弹层按钮位置统一。 |
| v1.3.0 | 双账本命名与视觉统一，初始化与路由修复。 |
| v1.2.6 及更早 | 见 `docs/worklog/CHANGELOG.md`。 |
