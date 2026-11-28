const SCHEMA_VERSION = 1
const BACKUP_VERSION = 1
const APP_VERSION = '1.4.0'
const APP_NAME = '工量本'

const PRESET_UNITS = [
  '件', '个', '箱', '包', '袋', '吨', '千克', '克',
  '米', '平方米', '立方米', '套', '台', '次', '小时', '天'
]

const PRESET_WORK_TYPES = ['白班', '夜班', '加班', '临时工作', '其他']

const BOOK_COLORS = ['#2f4858', '#3d5a6c', '#536e7d', '#6d7f8b', '#8496a1', '#4f6675']

// 旧版蓝灰标识色在展示时归一到新的石板蓝灰体系，不改用户已存的数据。
const LEGACY_BOOK_COLORS = ['#4F6B7A', '#5B7F6E', '#7A6A4F', '#6A5B7F', '#4F5F7A', '#7A4F5B']
function normalizeBookColor(color) {
  const value = String(color || '').toUpperCase()
  const i = LEGACY_BOOK_COLORS.indexOf(value)
  return i >= 0 ? BOOK_COLORS[i] : (value || BOOK_COLORS[0])
}

const DEFAULT_BOOK_SETTINGS = {
  defaultUnitId: null,
  defaultWorkTypeId: null,
  allowDecimalQuantity: true,
  decimalPlaces: 2,
  defaultWorkDate: 'today'
}

const DEFAULT_SETTINGS = {
  theme: 'light',
  language: 'zh-CN',
  dateFormat: 'YYYY-MM-DD',
  defaultWorkDate: 'today',
  defaultWorkTime: 'current',
  defaultWorkTypeId: null,
  showWorkType: true,
  autoBackupEnabled: true,
  backupReminderEnabled: true,
  lastBackupAt: null,
  decimalPlaces: 2,
  pageSize: 30
}

const COLLECTION_FILES = {
  employees: 'employees',
  projects: 'projects',
  units: 'units',
  workTypes: 'work-types',
  records: 'records'
}

module.exports = {
  SCHEMA_VERSION,
  BACKUP_VERSION,
  APP_VERSION,
  APP_NAME,
  PRESET_UNITS,
  PRESET_WORK_TYPES,
  BOOK_COLORS,
  normalizeBookColor,
  DEFAULT_BOOK_SETTINGS,
  DEFAULT_SETTINGS,
  COLLECTION_FILES
}
