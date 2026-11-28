/**
 * 导入字段定义
 * key    ：内部字段名
 * label  ：界面与导出表头使用的中文名
 * aliases：导入时能识别的其它表头写法（归一化后比对）
 */
const IMPORT_FIELDS = [
  {
    key: 'record_id',
    label: '记录ID',
    required: false,
    aliases: ['记录id', '记录编号', '记录唯一标识', '记录标识', 'record_id', 'recordid', 'id']
  },
  {
    key: 'work_date',
    label: '工作日期',
    required: true,
    aliases: ['工作日期', '日期', '记录日期', 'work_date', 'date', 'workdate']
  },
  {
    key: 'work_time',
    label: '工作时间',
    required: false,
    aliases: ['工作时间', '时间', 'work_time', 'time', 'worktime']
  },
  {
    key: 'employee_name',
    label: '员工姓名',
    required: true,
    aliases: ['员工姓名', '姓名', '员工', 'employee_name', 'employee', 'name']
  },
  {
    key: 'employee_code',
    label: '员工编号',
    required: false,
    aliases: ['员工编号', '工号', '编号', 'employee_code', 'code']
  },
  {
    key: 'project_name',
    label: '项目名称',
    required: true,
    aliases: ['项目名称', '项目', 'project_name', 'project']
  },
  {
    key: 'quantity',
    label: '工作数量',
    required: true,
    aliases: ['工作数量', '数量', '工作量', 'quantity', 'amount', 'qty']
  },
  {
    key: 'unit_name',
    label: '单位',
    required: true,
    aliases: ['单位', '计量单位', 'unit', 'unit_name']
  },
  {
    key: 'work_type',
    label: '标签',
    required: false,
    // 兼容旧版导出的「工作类型」列名与常见别名
    aliases: ['标签', '工作类型', '类型', '班次', 'tag', 'tags', 'work_type', 'shift', 'worktype']
  },
  {
    key: 'remark',
    label: '备注',
    required: false,
    aliases: ['备注', '说明', 'remark', 'note']
  }
]

module.exports = { IMPORT_FIELDS }
