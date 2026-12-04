import {categoryColors, eventTypes, priorities, invalid} from './timeagent-model.mjs';

const string = (maxLength = 240) => ({type:'string',minLength:1,maxLength});
const int = (minimum,maximum) => ({type:'integer',minimum,maximum});
const bool = {type:'boolean'};
const enumeration = values => ({type:'string',enum:values});
const object = (properties,required=[]) => ({type:'object',properties,required,additionalProperties:false});
const dateTime = {type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$',maxLength:16,
  description:'Asia/Shanghai campus time, exactly YYYY-MM-DDTHH:mm, e.g. 2026-12-03T15:00. Use the literal T; omit seconds and timezone suffix.'};
const dayOrTime = {type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2})?$',maxLength:16,
  description:'上海校园当地日期 YYYY-MM-DD，或带 T 且精确到分钟的时间，如 2026-12-03T15:00。'};
const event = {title:string(), start:dateTime, end:dateTime, type:enumeration(eventTypes),
  calendarId:{...string(120),description:'目标工作台日历本 ID，从 list_calendars 获取。省略时新建到默认工作台日历，修改时保留原日历。'},
  categoryId:{type:['string','null'],minLength:1,maxLength:120},
  location:{type:'string',maxLength:240}, fixed:bool, repeat:enumeration(['none','daily','weekly']),
  until:{type:['string','null'],maxLength:10}, allDay:bool,sourceKey:string(240)};
const task = {title:string(), dueAt:dateTime, estimateMinutes:int(1,10080), priority:enumeration(priorities),
  progress:int(0,100),sourceKey:string(240)};
const bounds = {start:dayOrTime,end:{...dayOrTime,description:dayOrTime.description+' 结束值不含在范围内，必须晚于 start；只查 12 月 1 日时，start 用 2026-12-01，end 用 2026-12-02。'}};
const calendarBounds = {...bounds,calendarScope:{...enumeration(['workspace','personal']),
  description:'workspace 查询浏览器日历已记录的安排，空日历也可返回可排时段。personal（默认）用于核对本人真实行程，须考虑返回的数据覆盖范围。'}};
const paging = {limit:int(1,1000),cursor:object({start:dateTime,id:string(300)},['start','id'])};
const step = object({id:string(120),title:string(),minutes:int(1,10080),done:bool},['title','minutes']);
const clock = {type:'string',pattern:'^([01][0-9]|2[0-3]):[0-5][0-9]$'};
const shortcutStep = object({
  key:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,40}$'},kind:enumeration(['event','task','plan']),
  title:string(),dayOffset:int(-365,365),time:clock,minutes:int(1,10080),priority:enumeration(priorities),
  type:enumeration(eventTypes.filter(type => type !== 'focus')),categoryId:string(120),anchor:bool
},['key','kind']);
const defaultMinutes = {type:['integer','null'],minimum:1,maximum:1440};
const tool = (name,description,properties={},required=[],write=false) => ({name,description,inputSchema:object(properties,required),write});

export const toolDefinitions = [
  tool('list_calendars','列出工作台的日历本和已同步的外部日历。provider 为 local 的日历本支持写入工作台日程。'),
  tool('create_calendar','创建可存放日程的本地工作台日历本。同名本地日历返回已有记录；仅保存在工作台。',{name:string(80)},['name'],true),
  tool('list_events','查询半开时间范围内的日程和专注时段，可按日历本、类型、类别、通知标识或名称过滤。有 nextCursor 时用 cursor 继续翻页。',{...calendarBounds,...paging,type:enumeration(eventTypes),categoryId:string(120),calendarId:string(120),sourceKey:string(240),query:string(),includeBlocks:bool}),
  tool('get_timetable','查询日期范围内的课程实例。有 nextCursor 时用 cursor 继续翻页。个人服务返回 coverage；scope 为 unknown 时，空列表不足以确定用户没课。',{...calendarBounds,...paging}),
  tool('check_conflicts','列出范围内的日程占用 events、两两冲突和生效的每周留空区间 ruleWindows。修改日程时传入 ignoreId。',{...bounds,ignoreId:string(240)}),
  tool('find_free_time','在每天 08:00–22:00 查询可容纳指定分钟数的连续时段，避开日程、专注块和每周留空规则。日历内排程用 calendarScope=workspace；核对本人真实空闲用 personal 并参照 coverage。',{...calendarBounds,minutes:int(1,1440)}),
  tool('create_event','新建校园安排。start/end 格式如 2026-12-03T15:00。仅当已选自定义类别有默认时长时可省略 end。重复通知可用稳定的 sourceKey 去重。',{...event},['title','start'],true),
  tool('update_event','按原日程或系列 ID 更新，重复安排作用于整组。expected 可提供改动字段之前的值。',{id:string(240),...event,expected:object(event)},['id'],true),
  tool('delete_event','按 ID 删除日程或整个重复系列。',{id:string(240)},['id'],true),
  tool('list_tasks','查询长期任务及其拆解、优先级和完成百分比。',{sourceKey:string(240),status:enumeration(['all','open','done'])}),
  tool('list_deadlines','按截止时间排序查询未完成任务。',bounds),
  tool('create_task','创建长期任务、设置截止日期和估时。',task,['title','dueAt','estimateMinutes'],true),
  tool('update_task','更新目标、估时、截止时间或实际完成百分比。expected 可核对字段旧值。completedSteps 按子任务 ID 修改勾选并自动汇总估时和进度。',{
    id:string(240),...task,expected:object(task),completedSteps:{type:'array',minItems:1,maxItems:40,items:object({id:string(120),done:bool},['id','done'])}
  },['id'],true),
  tool('save_subtasks','保存有序子任务、分钟数和完成标记，自动汇总估时和已完成比例。',{id:string(240),subtasks:{type:'array',items:step,minItems:1,maxItems:40}},['id','subtasks'],true),
  tool('list_planning_rules','列出工作区的每周留空规则与连续专注偏好，包含启用状态。'),
  tool('save_planning_rule','保存个人排程规则。创建需 name、kind。weekly_block 需 weekdays（周一=1，周日=7）及同日起止 startTime/endTime；focus_preference 需 keywords 及连续分钟数 minutes。通过 id 修改，enabled 可以停用或恢复。',{
    id:string(120),name:string(80),kind:enumeration(['weekly_block','focus_preference']),enabled:bool,
    weekdays:{type:'array',items:int(1,7),minItems:1,maxItems:7},startTime:clock,endTime:clock,
    keywords:{type:'array',items:string(40),minItems:1,maxItems:12},minutes:int(1,840)
  },[],true),
  tool('plan_tasks','从截止时间反向安排剩余工作，避开固定日程和每周留空，尽可能满足匹配的连续专注偏好。ruleNotes 解释规则实际效果。',{from:dayOrTime},[],true),
  tool('import_ics','解析并按 UID 导入或更新 ICS 日程。',{text:string(500_000),replacePdfCourses:{type:'boolean',description:'课表核对页确认时，用完整教学周替换此次勾选的 PDF 课程系列。'}},['text'],true),
  tool('export_ics','导出本工作区日程及已安排的专注时段为 ICS。'),
  tool('list_categories','查看本工作区的自定义日程类别及归档状态。'),
  tool('create_category','创建自定义日程类别，同名返回已有类别。',{name:string(40),color:enumeration(categoryColors),defaultMinutes},['name'],true),
  tool('update_category','按 ID 修改类别名称、颜色和默认分钟数，或设置 archived 归档和恢复。defaultMinutes 传 null 清除默认时长。',{id:string(120),name:string(40),color:enumeration(categoryColors),defaultMinutes,archived:bool},['id'],true),
  tool('list_shortcuts','列出本工作区的快捷功能、可选模板和已经执行的场次。'),
  tool('save_shortcut','保存一个命名快捷功能。步骤使用稳定 key。event/task 指定标题、相对日期 dayOffset、时刻 time 及分钟数 minutes。一个 event 可标 anchor 并在运行时覆盖其标题和时刻。可选 plan 步骤置于最后。更新已有定义须传 id。',{
    id:string(120),name:string(80),steps:{type:'array',items:shortcutStep,minItems:1,maxItems:20},templateId:string(120),archived:bool
  },['name'],true),
  tool('run_shortcut','按校园日期执行已保存的快捷功能。preview=true 试算，无业务写入。用同一 occurrenceKey 改期，默认以 date 区分场次。可覆盖主日程 title/time。',{
    id:string(120),date:{type:'string',pattern:'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'},
    occurrenceKey:string(100),title:string(),time:clock,preview:bool
  },['id','date'],true),
  tool('list_audit','查询本工作区中的工具调用记录，按最近优先。',{limit:int(1,100)}),
  tool('undo_action','在受影响记录未被后续编辑时，撤销指定成功写入。',{id:string(240)},['id'],true)
];

export function validate(value,schema,key='参数') {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  let actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (actual === 'number' && Number.isInteger(value)) actual = 'integer';
  if (!types.includes(actual)) invalid(key + ' 的类型不正确。');
  if (schema.enum && !schema.enum.includes(value)) invalid(key + ' 不在允许值内。');
  if (actual === 'integer' && (value < schema.minimum || value > schema.maximum)) invalid(key + ' 超出允许范围。');
  if (actual === 'string' && (value.length < (schema.minLength ?? 0) || value.length > schema.maxLength)) invalid(key + ' 的长度不符合要求。');
  if (actual === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) invalid(key + ' 的日期格式无效。' + (schema.description ?? ''));
  if (actual === 'array') {
    if (value.length < schema.minItems || value.length > schema.maxItems) invalid(key + ' 的数量不符合要求。');
    value.forEach(item => validate(item,schema.items,key));
  }
  if (actual === 'object') {
    for (const required of schema.required) if (!Object.hasOwn(value,required)) invalid('缺少参数 ' + required + '。');
    for (const [name,item] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties,name)) invalid('包含未支持的参数。');
      validate(item,schema.properties[name],name);
    }
  }
}
