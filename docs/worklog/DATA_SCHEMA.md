# 数据结构

**文档路径：** `docs/DATA_SCHEMA.md`
**适用版本：** V1.0（`schemaVersion = 1`，`backupVersion = 1`）

---

## 一、通用规则

- ID：`前缀_base36时间_序号_随机`，由 `utils/id.js` 生成，不使用固定 ID。
- 工作记录的 `id` 是全局唯一标识，会随 Excel 导出；导入时 ID 相同即覆盖同一条记录（见第十一节）。
- 时间戳：Unix 毫秒。
- 日期：`YYYY-MM-DD`；时间：`HH:mm`，允许空字符串。
- 布尔：`true / false`；可选 ID 未选为 `null`；文本为空为 `""`。
- 不在同一字段混用 `null` / `undefined` / `""`。
- JSON 不含注释、尾逗号、`NaN`、`Infinity`。

## 二、Book 账本

```json
{
  "id": "book_xxx",
  "name": "日常工作账本",
  "description": "",
  "color": "#4F6B7A",
  "icon": "book",
  "status": "active",
  "createdAt": 0,
  "updatedAt": 0,
  "archivedAt": null,
  "settings": {
    "defaultUnitId": null,
    "defaultWorkTypeId": null,
    "allowDecimalQuantity": true,
    "decimalPlaces": 2,
    "defaultWorkDate": "today"
  }
}
```

`status`：`active` | `archived`。至少保留一个 `active` 账本。

## 三、Employee 员工

```json
{
  "id": "emp_xxx",
  "bookId": "book_xxx",
  "name": "张三",
  "employeeCode": "",
  "phone": "",
  "remark": "",
  "status": "active",
  "createdAt": 0,
  "updatedAt": 0,
  "archivedAt": null
}
```

同一账本内 `name` 不可重复。已产生记录时不允许物理删除。

## 四、Project 项目

```json
{
  "id": "project_xxx",
  "bookId": "book_xxx",
  "name": "产品加工",
  "description": "",
  "defaultUnitId": null,
  "remark": "",
  "status": "active",
  "createdAt": 0,
  "updatedAt": 0,
  "archivedAt": null
}
```

`defaultUnitId` 用于新增记录时自动带出单位，仍允许手动修改。

## 五、Unit 单位

```json
{
  "id": "unit_xxx",
  "bookId": "book_xxx",
  "name": "件",
  "symbol": "件",
  "type": "preset",
  "status": "active",
  "sortOrder": 1,
  "createdAt": 0,
  "updatedAt": 0
}
```

预设 16 个：件、个、箱、包、袋、吨、千克、克、米、平方米、立方米、套、台、次、小时、天。

## 六、WorkType 标签

界面、导入导出、报告中统一称「标签」。内部集合名仍是 `workTypes`、记录字段仍是 `workTypeId` / `workTypeName`，这样已有数据与旧备份升级后无需迁移。

```json
{
  "id": "type_xxx",
  "bookId": "book_xxx",
  "name": "白班",
  "type": "preset",
  "status": "active",
  "sortOrder": 1,
  "createdAt": 0,
  "updatedAt": 0
}
```

预设 5 个：白班、夜班、加班、临时工作、其他。一条记录最多关联一个标签，未关联的归入「未分类」。

## 七、WorkRecord 工作记录

```json
{
  "id": "record_xxx",
  "bookId": "book_xxx",
  "employeeId": "emp_xxx",
  "employeeName": "张三",
  "projectId": "project_xxx",
  "projectName": "产品加工",
  "workDate": "2026-11-21",
  "workTime": "09:30",
  "workTypeId": null,
  "workTypeName": "",
  "quantity": 100.5,
  "unitId": "unit_xxx",
  "unitName": "件",
  "remark": "",
  "createdAt": 0,
  "updatedAt": 0,
  "deletedAt": null,
  "version": 1
}
```

约定：

- `quantity` 为数字，必须 `> 0`，小数位不超过账本 `decimalPlaces`。
- `workTime` 允许 `""`。
- `workTypeId` 为 `null` 时 `workTypeName` 为 `""`（即该记录没有标签）。
- `deletedAt` 非 `null` 表示在回收站。
- `version` 每次编辑 +1。
- 四个 `*Name` 为保存时的快照，改名不回写。

## 八、Settings 应用设置

```json
{
  "theme": "light",
  "language": "zh-CN",
  "dateFormat": "YYYY-MM-DD",
  "defaultWorkDate": "today",
  "defaultWorkTime": "current",
  "defaultWorkTypeId": null,
  "showWorkType": true,
  "autoBackupEnabled": true,
  "backupReminderEnabled": true,
  "lastBackupAt": null,
  "decimalPlaces": 2,
  "pageSize": 30
}
```

`defaultWorkDate`：`today` | `none`；`defaultWorkTime`：`current` | `none`。

## 九、manifest.json

```json
{
  "appName": "工量本",
  "appVersion": "1.0.0",
  "schemaVersion": 1,
  "dataVersion": 1,
  "currentBookId": "book_xxx",
  "createdAt": 0,
  "updatedAt": 0,
  "storageFormat": "json",
  "books": [
    { "bookId": "book_xxx", "directory": "data/books/book_xxx", "status": "active" }
  ]
}
```

启动时检查：manifest 存在性 → 版本兼容 → 当前账本有效性。版本过高直接拒绝加载，绝不清空数据。

## 十、备份文件

```json
{
  "appName": "工量本",
  "backupVersion": 1,
  "schemaVersion": 1,
  "appVersion": "1.0.0",
  "exportedAt": 0,
  "exportedAtText": "2026-11-21 14:30",
  "scope": "all",
  "books": [],
  "employees": [],
  "projects": [],
  "units": [],
  "workTypes": [],
  "workRecords": [],
  "settings": {}
}
```

`scope`：`all` | `current`。`workRecords` 包含软删除记录。

## 十一、Excel 导入导出字段

导出为 `.xlsx`，工作簿含 `工作记录`（数据表）与 `填写说明`（说明表）。数据表第 1 行为表头：

| 列 | 类型 | 必填 | 说明 |
|---|---|---|---|
| 记录ID | string | 否 | 记录的唯一标识 `record_...`；导入时以此判断覆盖 |
| 工作日期 | date | 是 | `YYYY-MM-DD`，也接受 Excel 日期序列号 |
| 工作时间 | time | 否 | `HH:MM` |
| 员工姓名 | string | 是 | 账本中不存在时自动新建 |
| 项目名称 | string | 是 | 账本中不存在时自动新建 |
| 工作数量 | decimal | 是 | 只填数字，按账本小数位校验 |
| 单位 | string | 是 | 账本中不存在时自动新建 |
| 标签 | string | 否 | 账本中不存在时自动新建 |
| 备注 | string | 否 | 超 200 字截断 |

导入时也接受旧表头写法（`日期`、`数量`、`员工`、旧版「工作类型」等），见 `constants/importFields.js` 的 `aliases`。`员工编号` 仍是可识别字段，但不再出现在默认导出里。

**按记录ID覆盖规则**：

| 行内记录ID | 账本中是否已有 | 结果 |
|---|---|---|
| 有 | 有 | 覆盖：内容整条替换，保留 `createdAt`，`updatedAt` 刷新，`version + 1`，回收站状态不变 |
| 有 | 无 | 新增，沿用该 ID |
| 无 | 内容完全一致 | 疑似重复，默认不导入 |
| 无 | 不重复 | 新增，生成新 ID |
| 同文件内重复 | — | 错误，不写入 |

字段写入方式：文本用 `inlineStr`（不会被 Excel 当公式执行），数量用数值单元格。日期以文本写入，避免 Excel 本地化格式导致的歧义。

## 十二、版本升级

`schemaVersion` 提升时：

1. 备份 manifest。
2. 在 `db.migrate()` 追加迁移分支。
3. 校验迁移结果后写入新版本号。
4. 同步更新本文档。

备份格式变化时提升 `backupVersion`，旧备份通过 `validateBackup` 的版本分支处理或明确拒绝。
