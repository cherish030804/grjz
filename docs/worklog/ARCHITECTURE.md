# 架构说明

**文档路径：** `docs/ARCHITECTURE.md`
**适用版本：** V1.0

---

## 一、总体分层

```
pages（界面）
   ↓ 只调用
services（业务编排）
   ↓
repositories（实体 CRUD）
   ↓
storage/db（集合缓存 + 文件读写）
   ↓
storage/fsutil（安全写入与校验）
   ↓
storage/fsAdapter（能力探测：真实文件系统 / Storage 虚拟文件）
```

页面不直接操作文件系统，也不直接调用 `fsutil`。

## 二、模块职责

| 模块 | 职责 |
|---|---|
| `storage/paths.js` | 全部路径常量，统一基于 `wx.env.USER_DATA_PATH` |
| `storage/fsutil.js` | 目录创建、读写、安全写入（临时文件 → 校验 → 替换 → 再校验）、目录列举、容量统计 |
| `storage/fsAdapter.js` | 存储能力探测与双后端适配：真机走 `wx.getFileSystemManager`，缺少该 API 的运行环境退化为 `wx.setStorageSync` 虚拟文件 |
| `storage/schema.js` | 版本号、预设单位/标签、默认设置、集合文件名 |
| `storage/db.js` | manifest、应用设置、账本、按账本隔离的集合读写与内存缓存 |
| `repositories/*Repo.js` | 员工/项目/单位/标签/工作记录的 CRUD 与查询 |
| `services/session.js` | 当前账本上下文、小数位、应用设置的统一入口 |
| `services/recordService.js` | 记录校验、快照构建、今日概况、详情视图 |
| `services/statsService.js` | 多维统计计算、分组明细、累计工作量 |
| `services/aggregate.js` | 按单位分组、按维度分组（统计基础） |
| `services/backupService.js` | 备份生成、校验、恢复（新账本 / 合并） |
| `services/xlsx/writer.js` | .xlsx 生成（多工作表、文本/数字、表头样式、列宽、冻结首行） |
| `services/xlsx/reader.js` | .xlsx 解析（共享字符串、日期序列号、样式判断、行号对齐） |
| `services/importService.js` | 表头映射、逐行校验、预览分析、按记录ID覆盖、报告 |
| `services/exportService.js` | 记录 / 员工 / 项目 / 统计的 Excel 导出 |
| `utils/zip.js` | ZIP 容器读写（写用 STORE，读支持 STORE 与 DEFLATE） |
| `utils/inflate.js` | 纯 JS 的 raw DEFLATE 解压（读取 Excel 保存的文件必须） |
| `utils/bytes.js` | UTF-8 / Base64 / CRC32 / 字节拼接 |
| `services/autoBackup.js` | 每日自动快照、危险操作前快照 |

## 三、目录结构（实际运行目录）

```text
<USER_DATA_PATH>/worklog/
├── manifest.json
├── data/
│   ├── books.json
│   ├── settings.json
│   └── books/<bookId>/
│       ├── employees.json
│       ├── projects.json
│       ├── units.json
│       ├── work-types.json
│       └── records.json
├── backups/     备份文件（自动 + 手动）
├── exports/     Excel 导出（.xlsx）
├── imports/     导入报告
└── temp/        预留
```

每个集合文件的格式统一为：

```json
{ "schemaVersion": 1, "dataVersion": 12, "updatedAt": 1795239000000, "items": [] }
```

`dataVersion` 每次写入自增，用于判断数据新鲜度；`updatedAt` 为 Unix 毫秒。

## 四、安全写入流程

`fsutil.writeJSONSafe(path, obj)`：

1. 序列化为字符串。
2. 写入 `path.tmp`。
3. 回读 `path.tmp` 并与内存字符串严格比对。
4. 若目标文件已存在，复制为 `path.bak`。
5. `renameSync(tmp → path)`；失败则直接写入目标文件并校验。
6. 回读目标文件再次比对，不一致即抛错。

任何一步失败都会抛出明确错误，页面层捕获后提示真实原因，**不会显示保存成功**。

> 说明：微信文件系统的 `rename` 原子性在不同平台存在差异，因此保留「直接写入 + 二次校验」的降级路径，并以真机行为为准。

## 五、运行环境适配（能力降级）

不同运行环境提供的 `wx` API 并不一致。为避免「能力缺失 → 启动即崩」，`storage/fsAdapter.js` 在模块加载时做一次能力探测，并选择后端：

| 探测结果 | 后端 | 数据落地 | 适用场景 |
|---|---|---|---|
| 有 `wx.getFileSystemManager` 且关键同步方法齐全 | `file` | `wx.env.USER_DATA_PATH/worklog` 下的真实文件 | 真机、微信开发者工具 |
| 无文件系统，但有 `wx.setStorageSync` | `storage` | Storage 键 `wl::<路径>` + 索引键 | Web 预览容器 |
| 两者都没有 | `memory` | 进程内存 | 极端兜底，刷新即失 |

上层 `fsutil` / `db` 只面对统一同步接口（`exists / mkdir / read / write / readBinary / writeBinary / unlink / rename / copy / removeDir / listDir / stat`），不感知差异。

- `file` 后端：`readBinary` 返回 `ArrayBuffer`，`writeBinary` 写入 `ArrayBuffer`（微信 `writeFileSync` 支持）。
- `storage` 后端：二进制以 `\0b64:` + Base64 存入 Storage 键，`stat` 按原始字节数换算大小，`rename / copy` 直接搬运原始字符串，不做编解码。

能力不足时的降级策略：

- **文件导出**：.xlsx 是二进制文件，无法走剪贴板，因此没有真实文件系统时直接提示「Excel 文件需要在微信开发者工具或真机中导出」，不生成半成品、不伪造成功；JSON 备份仍可退化为剪贴板文本（超过 120KB 时提示改用开发者工具或真机）。
- **文件导入**：`chooseMessageFile` 不可用时，回调明确错误「当前预览环境不支持选择本地文件」，不静默失败、不伪造成功。
- **选择菜单**：`showActionSheet` 缺失时返回取消，避免点击即抛错。
- **剪贴板**：`setClipboardData` 缺失时不调用，只展示文件位置。

红线：降级只影响「与外部交换文件」的能力，本地记录、统计、备份与恢复必须仍然完整可用，且任何失败都必须如实提示。

## 六、账本隔离

- 所有实体都带 `bookId`。
- `db.readColl/saveColl` 强制 `assertBook(bookId)`，账本不存在直接抛错。
- 写入记录时，员工、项目、单位、标签均从当前账本集合中按 ID 查找，查找失败即拒绝保存，从源头杜绝跨账本引用。
- 内存缓存 key 为 `bookId|collection`，切换账本不会串数据。

## 七、名称快照策略

记录保存时写入 `employeeName / projectName / unitName / workTypeName` 快照。

- 新建记录：取当前实体名称。
- 编辑记录：**仅当关联实体变更时**才刷新对应快照；关联未变则保留原快照。
- 实体改名 / 停用：不触碰任何历史记录。

## 八、统计实现

1. `recordRepo.queryAll` 按筛选条件过滤（排除软删除）。筛选条件统一在 `matchFilter` 处理：日期区间、关键词及其搜索范围（员工名 / 项目名 / 标签 / 备注）、员工 / 项目 / 单位 / 标签的多选 ID 数组（空数组 = 不限，标签额外支持「未分类」）。
2. `aggregate.groupRecords` 按维度分组。
3. 每组内 `aggregate.groupByUnit` 按单位累加，使用 `toScaled` 转整数求和。
4. 页面只展示分组结果，不参与计算。

因此不同单位永远不会进入同一个合计。标签为空的记录归入 `未分类`（key 为 `none`）。

## 九、备份与恢复

- 备份包含全部账本、实体、记录（含软删除记录）与设置。
- 校验项：`appName`、`backupVersion`、`schemaVersion`、账本存在性、ID 重复、关联引用完整性、数量合法性、日期格式。
- 恢复策略：**默认恢复到新账本**（ID 全部重新生成，避免与现有数据冲突），因此不可能覆盖现有数据。
- 合并恢复：仅支持单账本备份，按名称匹配员工/项目/单位/标签，记录按内容指纹去重。
- 恢复前自动生成本地快照（`autoBackup.snapshotBefore`）。

## 十、导入事务性

导入分两个阶段：

- **分析阶段** `importService.analyze`：纯计算，不写任何数据，输出逐行状态（新增 / 覆盖 / 重复 / 错误）与错误说明。
- **写入阶段** `importService.commit`：先创建缺失的基础资料，再一次性 `recordRepo.upsertMany`（新增与覆盖一次读写完成）。

匹配规则：

| 行内记录ID | 账本中是否已有该 ID | 结果 |
|---|---|---|
| 有 | 有 | 覆盖（保留 createdAt 与回收站状态，version+1） |
| 有 | 无 | 新增，沿用文件里的 ID |
| 无 | 内容完全一致 | 标为疑似重复，默认不导入 |
| 无 | 内容不重复 | 新增，生成新 ID |
| 同一文件内 ID 重复 | — | 判为错误，不写入 |

写入前生成快照。任一记录构建失败只跳过该行并在报告中记录，不会留下半条记录；整体抛错时页面提示失败原因，不显示成功。

## 十一、Excel 导入导出实现

输出格式是标准 .xlsx（Office Open XML），不依赖任何第三方库，全部自己实现：

| 层 | 文件 | 职责 |
|---|---|---|
| 字节 | `utils/bytes.js` | UTF-8 编解码、Base64、CRC32、拼接 |
| 容器 | `utils/zip.js` | ZIP 打包（STORE 无压缩）与解包（STORE / DEFLATE） |
| 压缩 | `utils/inflate.js` | raw DEFLATE 解压（puff 风格的 canonical Huffman 解码） |
| 文档 | `services/xlsx/writer.js` | 拼 `[Content_Types].xml` / `workbook.xml` / `worksheets` / `styles.xml` |
| 文档 | `services/xlsx/reader.js` | 解包后解析 sharedStrings、样式表、工作表 XML |

几个刻意的取舍：

- **写入用 STORE，不压缩**。小程序没有 zlib，自写 deflate 压缩器收益不足以抵消复杂度与风险；STORE 生成的 xlsx Excel / WPS / Numbers 均可正常打开。3000 行约 1.6MB，生成耗时约 60ms。
- **文本用 inlineStr**。跳过 sharedStrings，生成逻辑最简单；读取时两种都支持，因为 Excel 另存后必然会转成 sharedStrings。
- **读取必须支持 DEFLATE**。用户把导出的表格用 Excel 改完保存后，XML 一定被压缩过，所以 inflate 是硬需求。
- **日期按样式还原**。我们自己写出的日期是文本，但用户在 Excel 里手动输入的日期会被存成序列号（如 46347）。reader 解析 `styles.xml` 的 `cellXfs.numFmtId`，区分日期 / 时间 / 日期时间，按 1900 日期系统换算；`importService` 还对 5 位纯数字日期做了兜底。

导出结构：

- 工作记录工作簿：`工作记录`（数据表，第 1 行表头，含记录ID）+ `填写说明`（每列含义与导入规则的大白话说明）。
- 员工 / 项目工作簿：单表，首列是实体 ID。
- 统计工作簿：`统计明细`（明细 + 按单位分行的合计）+ `筛选说明`（维度、筛选条件、覆盖天数、单位数等）。

## 十二、性能与容量

- 集合文件整体加载进内存，查询与统计在内存中完成，页面分页 30 条。
- 每次写入会整体重写对应集合文件。单账本记录量在数千条时写入耗时仍可接受；达到数万条时应考虑按月分片（`records-YYYYMM.json`）或引入本地索引。
- 备份与恢复随数据量线性增长，建议单账本记录控制在数万条以内。
- 内存缓存避免重复解析，但会占用与数据量相当的堆内存。
- Excel 读写实测（Node 环境）：3000 行生成约 60ms / 1.6MB，解析约 200ms；导入单次上限 10000 行。

## 十三、扩展点

- 深色模式：`app.wxss` 的设计变量集中在顶部注释区，可抽出 CSS 变量。
- 分片记录文件：修改 `db.readColl/saveColl` 与 `recordRepo` 即可，页面无感知。
- Excel 压缩输出：在 `utils` 增加 deflate 压缩器后，把 `zip.js` 的写入方式从 STORE 改为 8 即可，其余不动。
