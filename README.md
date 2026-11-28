# 简易分厘记账

一个本地优先的微信小程序：一个小程序，两本账。

- **简账本**：日常收支记账，金额、分类、账户、标签、预算、统计与备份。
- **工量本**：按项目、员工、单位记录工作量，支持统计、导入导出与账本管理。

两本账相互独立，通过启动选择页或「我的」页切换。应用显示名为「简易分厘记账」，页面内账本入口名为「简账本 / 工量本」。

---

## 1. 项目定位

- 原生微信小程序工程，无第三方 UI 框架，`miniprogramRoot` 为项目根目录。
- 数据默认保存在本机 `wx.StorageSync`，不依赖云开发、不需要微信登录态或 openid。
- 「截图识别」默认走本地文字解析；只有在管理页主动填写 OCR 接口地址后，才会向该地址发起网络请求。
- 金额在简账本中以「分」为单位存整数；工量本数量使用十进制精确计算，避免浮点误差。
- 代码展示版本统一来源于 `utils/version.js`，当前为 `v1.2.6`。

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
| `pages/mine` | 简账本管理：备份恢复、Excel 导入导出、OCR 配置、身份管理、关于 |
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

页面包括：首页、工作记录、统计、管理、欢迎页、记录表单、记录详情、员工管理、员工详情、项目管理、项目详情、单位管理、工作类型、账本管理、账本表单、数据管理、导入预览、应用设置、回收站。

工量本内置 `module-tabs` 组件，使用 `wx.reLaunch` 在模块间切换；主包 tab 使用 `wx.switchTab`。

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

`utils/identity.js` 使用 `fenli.v1.identity`、`fenli.v1.identity.switch` 与 `fenli.v1.profile.<id>.data` 实现本机身份与整本账本换入换出。昵称、头像路径与账号短码只写本机 Storage；短码与微信 openid / unionid 无关。

### 3.2 工量本存储

`packages/worklog/storage/` 负责工量本数据、文件适配、路径、schema 与账本集合。schema 内置 16 个单位、5 个工作类型、6 档石板蓝灰账本标识色；旧账本颜色只在展示时归一化，不改写已存数据。

### 3.3 导出与恢复

- Excel：`分厘账单_*.xlsx`，由 `utils/excel-bills.js` 与 `utils/xlsx.js` 生成/解析。
- 纯文本账本：`分厘账本_*.txt`，由 `utils/beancount.js` 生成 Beancount / ledger 格式。
- JSON 备份：由 `utils/store.js` 的 `exportAll` / `importAll` 处理，保留 schema 版本以便旧数据兼容。
- `utils/export-files.js` 只按「前缀 + 后缀」白名单扫描和删除本机导出文件，不会递归删目录，也不会碰检查点、头像或截图。

---

## 4. 设计系统

两本账本共用一套视觉语言，主色来自低饱和石板蓝灰：

- 强调色：`#e8eef2` / `#2f4858`
- 文字：`#232623` / `#6d746f` / `#9ba19c`
- 背景：`#ffffff`，卡片留白为主
- 卡片圆角：`20rpx`
- 页面左右边距：`32rpx`
- 卡片内边距：`24rpx`
- 主按钮高度：`96rpx`，圆角 `8rpx`

`app.wxss` 定义主包设计令牌，`packages/worklog/styles/global.wxss` 定义工量本全局样式；两者配色与主文字保持一致。

---

## 5. 开发校验

项目自带 Node 脚本，不依赖 npm 包：

| 命令 | 作用 |
|---|---|
| `node tools/check-pages.js` | 主包 WXML handler、字段、版本号与启动初始化护栏 |
| `node tools/smoke.js` | 主包页面挂载与业务流程冒烟 |
| `node tools/worklog/validate.js` | 工量本分包路由、页面完整性与事件绑定校验 |
| `node tools/worklog/smoke.js` | 工量本数据层、备份、导入导出冒烟 |
| `node tools/worklog/ui-flows.js` | 工量本筛选、表单、统计等 UI 流程 |
| `node tools/worklog/preview-sim.js` | Storage 能力降级模拟 |
| `node tools/worklog/perf.js` | 3000 条记录下的写入、查询与统计性能观察 |
| `node tools/gen-icons.js` | 重新生成 tabBar 图标 |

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
utils/                           简账本数据、导出、解析、身份、键盘等模块
assets/tab/                      tabBar 图标
tools/                           校验脚本与图标生成脚本
docs/worklog/                    工量本设计与架构资料
project.config.json              微信开发者工具项目配置
sitemap.json                     站点地图
```

---

## 8. 边界说明

- Storage 数据只在本机；卸载微信或清理小程序数据会丢失本地账本，请先导出备份。
- 账号切换是整本账本换入换出，切换过程中写入了 `fenli.v1.identity.switch` 作为恢复日志，避免进程中断导致串号。
- 工量本内部页面路径必须与分包注册一致；新增入口后应运行 `node tools/worklog/validate.js`。
- OCR 接口为可选能力，填写后图片会以 base64 POST 到用户自配地址；未填写时不联网。
- 页面展示版本只改 `utils/version.js`，不要在 WXML 中写死版本号。
