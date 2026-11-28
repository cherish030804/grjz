# AGENTS.md

面向后续接手开发的 AI / 人类协作者的工程约定。修改代码前请先读完本文件与 `docs/ARCHITECTURE.md`。

## 项目性质

「工量本」是一个**真实可用**的本地工作量记录工具，不是界面演示。禁止假保存、假统计、假备份；禁止在写入失败时提示成功。

## 硬性约束

1. **纯本地**：不使用云开发、云数据库、云函数、自建服务器、付费 API、在线账号、多人同步。
2. **账本隔离**：所有业务实体必须带 `bookId`，任何跨账本引用都是缺陷。
3. **单位不可混加**：统计必须按单位分组，任何合并不同单位数量的代码都视为错误。
4. **历史快照不可回写**：员工/项目/单位/标签改名，不得修改已有记录的 `*Name` 快照。
5. **软删除**：记录删除只写 `deletedAt`，物理删除仅在回收站显式操作。
6. **写入必须可校验**：所有持久化走 `storage/fsutil.js` 的 `writeJSONSafe`，不得直接 `writeFileSync` 覆盖核心数据文件。
7. **不允许跳过账本校验**：`db.readColl/saveColl` 已内置 `assertBook`，不要绕过。

## 命名：界面叫「标签」，内部仍叫 workType

- 用户可见的一切（页面文案、设置项、Excel 表头、导入报告、提示语）统一用**标签**。
- 内部标识保持原样：集合 `workTypes`、字段 `workTypeId` / `workTypeName`、`repositories/workTypeRepo.js`、页面路径 `pages/work-types`。
- 这样改名的代价只有文案，已有数据、旧备份、旧导出文件都不需要迁移。新增字段时请沿用 `workType*` 前缀，不要混用 `tag*`。

## 分层

```
pages/        只做界面与交互，不直接读写文件
services/     业务编排：记录、统计、备份、导入导出
repositories/ 实体 CRUD：员工、项目、单位、标签、记录
storage/      文件系统与 db 缓存、schema、路径
utils/        纯函数：ID、日期、十进制、校验、UI 提示
constants/    字段别名等常量
```

新增功能时按下表放置代码，不要在页面里写业务规则。

## 数值处理

数量统一用 `utils/decimal.js`：
- 输入校验 `validateQuantity`
- 汇总先用 `toScaled` 转整数再相加
- 展示用 `formatScaled`

**禁止**直接用 `+` 累加 `quantity`。

## WXML 限制

- 不支持 `?.`、`??`、箭头函数、模板内方法调用。
- 复杂文案与计算放在页面 JS，预先生成字符串字段。
- `wx:for` 必须带 `wx:key`。
- 本地图片用 `<image>`，不要用 WXSS `background-image: url()`。

## 校验与测试

提交前必须全部通过：

```bash
node tests/validate.js   # 工程静态校验（页面完整性 / JSON / 事件绑定 / 样式引用）
node tests/xlsx.js       # Excel 读写（DEFLATE / ZIP / 日期序列号 / 生成往返）
node tests/smoke.js      # 数据层烟测（存储 / 统计 / 备份恢复 / Excel 导入导出）
node tests/preview-sim.js # 无文件系统环境的降级路径
node tests/ui-flows.js   # 页面级交互流程
```

新增业务规则时，先在 `tests/smoke.js` 补用例，再改实现。

## Excel 导入导出的约定

- 导出文件是 `.xlsx`，不引第三方库：`utils/bytes.js` → `utils/zip.js` → `utils/inflate.js` → `services/xlsx/*`。
- 写 ZIP 用 STORE（不压缩），读要支持 DEFLATE；改 ZIP 写入方式时，读取分支必须同时覆盖 0 与 8。
- 工作记录数据表第 1 行是表头，首列必须是「记录ID」；导入靠它判断覆盖还是新增，不要改成第二列。
- 文本单元格一律用 `inlineStr`，不要把用户输入拼进公式或 `<f>`。
- 修改导出列时，同步更新 `exportService.RECORD_HELP`（填写说明表）和 `docs/DATA_SCHEMA.md`。

## 数据结构变更

1. 修改 `storage/schema.js` 的 `SCHEMA_VERSION`。
2. 在 `storage/db.js` 的 `migrate()` 中追加迁移分支，迁移前必须备份 manifest。
3. 同步更新 `docs/DATA_SCHEMA.md`。
4. 备份格式变化时同步提升 `BACKUP_VERSION` 并在 `backupService.validateBackup` 中处理兼容。

## 文档维护

每完成一个阶段，更新 `docs/CHANGELOG.md` 与受影响的文档。文档与实现不一致时，以"修正文档或修正代码"两者之一收口，不允许放任不一致。
