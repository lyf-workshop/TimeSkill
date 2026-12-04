import { addMinutes, campusDay, catalogNameKey, changedItems, conflictReport, dateTime, epoch, eventPage, freeWindows, identifier, invalid, listEvents,
  MINUTE, normalizeEvent, normalizeTask, planRemaining, range, shiftDay, wall, weeklyRuleWindows, weeklyRuleNotes } from './timeagent-model.mjs';
import { exportCalendar, importCalendar } from './timeagent-ics.mjs';
import { toolDefinitions, validate } from './timeagent-tools.mjs';
import { executeScenario, scenarioCatalog } from './timeagent-scenarios.mjs';
import { checkCategory, runShortcut, saveCategory, saveShortcut, shortcutTemplates } from './timeagent-shortcuts.mjs';
import { savePlanningRule } from './timeagent-rules.mjs';

export { listEvents, scenarioCatalog, toolDefinitions };
export { renderScenarioPrompt } from './timeagent-scenarios.mjs';
const definitions = new Map(toolDefinitions.map(d => [d.name,d]));
export const HISTORY_LIMIT = 100;

const localCalendar = Object.freeze({id:'local',name:'工作台日历',provider:'local'});

export function calendarBooks(state) {
  const books = state.calendars ?? [];
  return books.some(book => book.id === 'local') ? books : [localCalendar,...books];
}

export function isWritableCalendar(calendar, state) {
  return calendar.provider === 'local' || (calendar.provider === 'demo' && state.sample === true);
}

function createCalendar(state, {name}) {
  name = name.trim();
  if (!name) invalid('日历本名称不能为空。');
  const key = catalogNameKey(name);
  const existing = state.calendars.find(book => book.provider === 'local' && catalogNameKey(book.name) === key);
  if (existing) return {calendar:existing,created:false};
  const calendar = {id:identifier('book'),name,provider:'local'};
  state.calendars.push(calendar);
  return {calendar,created:true};
}

// Stable seed IDs also let older saved demos acquire sources without changing user-created events.
export function addSampleCalendars(state) {
  if (!state.sample || Array.isArray(state.calendars)) return state;
  state.calendars = [
    localCalendar,
    {id:'demo-personal', name:'个人', provider:'demo'},
    {id:'demo-work', name:'工作', provider:'demo'},
  ];
  const sources = new Map([
    ['afternoon-run','demo-personal'], ['lunch','demo-personal'], ['club','demo-personal'],
    ['campus-team','demo-work'], ['reading-seminar','demo-work'],
  ]);
  for (const event of state.events) {
    if (!event.calendarId && sources.has(event.id)) event.calendarId = sources.get(event.id);
  }
  return state;
}

export function createState({sample=true,today=campusDay()}={}) {
  dateTime(today,{allowDate:true});
  const state = {version:1,today,sample,events:[],tasks:[],blocks:[],categories:[],shortcuts:[],shortcutRuns:[],planningRules:[],history:[]};
  if (!sample) return {...state,calendars:[localCalendar]};
  const monday = shiftDay(today,-((new Date(epoch(today)).getUTCDay()+6)%7));
  function seed(id,title,day,start,end,type,location,repeat='none',sourceKey) {
    state.events.push(normalizeEvent({id,title,start:day+'T'+start,end:day+'T'+end,type,location,repeat,
      until:repeat === 'weekly' ? shiftDay(monday,110) : null,sourceKey}));
  }
  for (const [offset,title,begin,end,place] of [
    [0,'高等数学','08:30','10:05','教学楼 A301'],[0,'大学物理实验','14:00','15:40','物理实验中心'],
    [1,'数据结构','10:00','11:40','教学楼 B203'],[2,'线性代数','08:30','10:05','教学楼 A302'],
    [3,'程序设计实验','13:30','15:10','计算中心 402'],[4,'大学英语','10:00','11:40','外语楼 203']
  ]) seed('course-'+offset+'-'+begin.replace(':',''),title,shiftDay(monday,offset),begin,end,'course',place,'weekly');
  seed('campus-team','实验室例会',shiftDay(monday,2),'16:00','17:00','meeting','创新实验室','weekly');
  seed('afternoon-run','校园慢跑',today,'17:30','18:10','sport','东操场');
  seed('lunch','和室友吃午饭',today,'12:10','12:50','personal','二食堂');
  seed('reading-seminar','论文阅读会',shiftDay(today,1),'18:30','19:20','meeting','图书馆研讨室','none','teacher:reading-seminar');
  seed('exam-discrete','离散数学阶段测验',shiftDay(today,4),'09:00','10:30','exam','教学楼 A210');
  seed('club','校摄影社外拍',shiftDay(today,6),'15:00','16:30','personal','校园西门');
  const assignments = [
    ['problems','完成数据结构习题',1,'17:00','high', [
      ['复习树的遍历',30,true], ['完成课后习题',60,false], ['核对答案与错题',30,false]
    ]],
    ['lab-notes','整理本周实验记录',0,'21:00','medium', [
      ['核对实验数据',30,false], ['绘制结果图表',30,false]
    ]],
    ['exam-review','离散数学考前复习',3,'20:00','high', [
      ['梳理考点',60,false], ['完成模拟题',90,false], ['回顾错题',30,false]
    ]],
    ['english','提交英语阅读作业',0,'18:00','low', [['完成阅读并提交',45,true]]]
  ];
  for (const [id,title,offset,clock,priority,steps] of assignments) {
    const subtasks = steps.map(([title,minutes,done], i) => ({id:id+'-step-'+i,title,minutes,done}));
    const estimateMinutes = subtasks.reduce((total,step) => total+step.minutes,0);
    const completedMinutes = subtasks.reduce((total,step) => total+(step.done ? step.minutes : 0),0);
    state.tasks.push(normalizeTask({id,title,dueAt:shiftDay(today,offset)+'T'+clock,
      estimateMinutes,priority,progress:Math.floor(100*completedMinutes/estimateMinutes),subtasks}));
  }
  state.blocks = planRemaining(state,today+'T08:00').blocks;
  return addSampleCalendars(state);
}

function findById(list,id,label) {
  const item = list.find(x => x.id === id);
  if (!item) invalid('未找到' + label + '。',404);
  return item;
}
function removeFutureBlocks(state,id,now) {
  const boundary=wall(Date.parse(now)+480*MINUTE);
  state.blocks=state.blocks.filter(b => b.taskId !== id || b.end <= boundary);
}

const editDefaults = {location:'',type:'personal',fixed:true,repeat:'none',until:null,categoryId:null,calendarId:'local',allDay:false,priority:'medium',progress:0};

export function editFieldValue(record, field) {
  return record[field] ?? editDefaults[field] ?? null;
}

function stepTotals(steps) {
  const estimateMinutes = steps.reduce((sum,s) => sum + s.minutes,0);
  if (estimateMinutes > 10080) invalid('子任务总时长最多 10080 分钟。');
  const completed = steps.reduce((sum,s) => sum + (s.done ? s.minutes : 0),0);
  return {estimateMinutes,progress:Math.floor(100 * completed / estimateMinutes)};
}

function writeRecord(state,collection,input,update,now) {
  const {expected,completedSteps,...fields} = input;
  let args = fields;
  const events = collection === 'events';
  const entity = events ? 'event' : 'task';
  const list = state[collection];
  const original = update ? findById(list,args.id,events ? '原日程或重复系列' : '任务') : null;
  if (original?.readOnly) invalid('该记录由原始工作区管理。',409);
  if (expected && Object.keys(expected).some(key => editFieldValue(original,key) !== expected[key] &&
      editFieldValue(original,key) !== args[key])) invalid('编辑冲突：记录已有其他修改，请核对。',409);
  if (completedSteps) {
    const changes = new Map(completedSteps.map(step => [step.id,step.done]));
    const steps = original.subtasks || [];
    if (changes.size !== completedSteps.length) invalid('子任务标识不能重复。');
    if (completedSteps.some(step => !steps.some(current => current.id === step.id)))
      invalid('子任务拆解已有变更，请核对最新的子任务后重试。',409);
    const subtasks = steps.map(step => changes.has(step.id) ? {...step,done:changes.get(step.id)} : step);
    args = {...args,subtasks,...stepTotals(subtasks)};
  }
  if (events) {
    if (args.calendarId !== undefined) {
      const book = findById(state.calendars,args.calendarId,'日历本');
      if (!isWritableCalendar(book,state)) invalid('同步日历无法通过工作台日程工具写入，请选择工作台中的日历本。',409);
    }
    const category = checkCategory(state,args.categoryId,original?.categoryId);
    if (!update && !args.end) {
      if (!category?.defaultMinutes) invalid('请填写结束时间，或选择设有默认时长的类别。');
      args = {...args,end:addMinutes(dateTime(args.start),category.defaultMinutes)};
    }
  }
  if (update && Object.keys(args).length === 1) invalid('请选择要修改的字段。');
  const matching = args.sourceKey && list.find(i => i.sourceKey === args.sourceKey && i.id !== original?.id);
  // Only the internal shortcut executor supplies an ID at creation, keeping preview and commit identical.
  if (!update && args.id && (list.some(item => item.id === args.id) || (matching && matching.id !== args.id)))
    invalid('此场次的记录标识已被其他记录使用。',409);
  const normalized = (events ? normalizeEvent : normalizeTask)({...original,...args,
    ...(events && !update && args.calendarId === undefined && matching?.calendarId && {calendarId:matching.calendarId}),
    id:original?.id ?? matching?.id ?? args.id ?? identifier(entity)});
  if (matching) {
    if (!update && JSON.stringify(matching) === JSON.stringify(normalized)) return {[entity]:matching,created:false};
    invalid('原通知已经存在，请按其 ID 更新。',409);
  }
  if (update) list[list.indexOf(original)] = normalized;
  else list.push(normalized);
  if (!events && original && normalized.progress === 100 && original.progress !== 100) removeFutureBlocks(state,original.id,now);
  return {[entity]:normalized,created:!update};
}

function saveSubtasks(state,args,now) {
  const task = findById(state.tasks,args.id,'任务');
  if (task.readOnly) invalid('该任务由原始工作区管理。',409);
  const previous = new Map(task.subtasks.map(step => [step.title,step]));
  const steps = args.subtasks.map(s => {
    if (!s.title.trim()) invalid('子任务名称不能为空。');
    return {id:s.id || previous.get(s.title)?.id || identifier('step'),title:s.title.trim(),minutes:s.minutes,done:s.done ?? false};
  });
  if (new Set(steps.map(s => s.id)).size !== steps.length) invalid('子任务标识不能重复。');
  const saved = {...task,subtasks:steps,...stepTotals(steps)};
  state.tasks[state.tasks.indexOf(task)] = saved;
  if (saved.progress === 100) removeFutureBlocks(state,task.id,now);
  return {task:saved};
}

function undo(state,id,now) {
  const entry = findById(state.history,id,'操作记录');
  if (!entry.undoable || !entry.diff.length) invalid('该记录无法撤销。',409);
  for (const {collection,id,before,after} of entry.diff) {
    const current = state[collection].find(row => row.id === id) ?? null;
    if (JSON.stringify(current) !== JSON.stringify(after)) invalid('相关数据已被修改，请检查最新状态。',409);
    if (before && (before.sourceKey || before.uid) && state[collection].some(row => row.id !== id &&
      (before.sourceKey && before.sourceKey === row.sourceKey || before.uid && before.uid === row.uid)))
      invalid('对应的原始通知或 ICS 日程已再次导入，请保留最新记录。',409);
  }
  // Avoid orphaning subsequent work. A task's newly planned blocks count as a dependent modification.
  for (const change of entry.diff.filter(d => d.collection === 'tasks' && !d.before)) {
    if (state.blocks.some(b => b.taskId === change.id && !entry.diff.some(d => d.collection === 'blocks' && b.id === d.id)))
      invalid('任务已排入新的专注时段，请先撤销对应排程。',409);
  }
  for (const {collection,id,before} of entry.diff) {
    state[collection] = state[collection].filter(row => row.id !== id);
    if (before) state[collection].push(before);
  }
  const clock = wall(Date.parse(now) + 480 * MINUTE);
  for (const {collection,before:block} of entry.diff) {
    if (collection !== 'blocks' || !block || block.end <= clock) continue;
    const task = state.tasks.find(t => t.id === block.taskId);
    const step = block.subtaskId && task?.subtasks?.find(s => s.id === block.subtaskId);
    const start = block.start > clock ? block.start : clock;
    const bounds = {start,end:block.end};
    if (!task || task.progress === 100 || block.end > task.dueAt || block.subtaskId && (!step || step.done) ||
        weeklyRuleWindows(state,bounds).length || listEvents(state,bounds).some(item => item.id !== block.id && !item.transparent))
      invalid('原学习时段与当前任务、留空规则或日历安排冲突，无法撤销。',409);
  }
  for (const change of entry.diff) {
    if (change.collection === 'calendars' && !change.before && state.events.some(event => event.calendarId === change.id))
      invalid('日历本中仍有日程，移出这些日程后才可撤销创建。',409);
    if (change.collection === 'events' && change.before?.calendarId && !state.calendars.some(book => book.id === change.before.calendarId))
      invalid('原日历本已不存在，无法还原这条日程。',409);
    if (change.collection === 'shortcuts' && !change.before && state.shortcutRuns.some(run => run.shortcutId === change.id))
      invalid('该快捷功能已有场次，请先撤销对应的运行。',409);
    if (change.collection === 'categories' && !change.before &&
        (state.events.some(event => event.categoryId === change.id)
         || [...state.shortcuts,...state.shortcutRuns].some(item => item.steps.some(step => step.categoryId === change.id))))
      invalid('该类别已被日程或快捷功能使用，请先处理对应记录。',409);
    if (['categories','shortcuts','planningRules'].includes(change.collection) && change.before && state[change.collection].some(row =>
      row.id !== change.id && catalogNameKey(row.name) === catalogNameKey(change.before.name)))
      invalid('原名称已被另一条记录使用。',409);
  }
  state.history = state.history.map(item => item.id === id ? {...item,undoable:false,undone:true} : item);
  return {undone:id};
}

function perform(state,name,args,now) {
  switch (name) {
    case 'list_calendars': return {calendars:state.calendars};
    case 'create_calendar': return createCalendar(state,args);
    case 'list_events': return eventPage(state,args);
    case 'get_timetable': return eventPage(state,{...args,type:'course'});
    case 'check_conflicts': {
      const ruleWindows = weeklyRuleWindows(state,args);
      return {...conflictReport(state,args),ruleWindows,ruleNotes:weeklyRuleNotes(ruleWindows)};
    }
    case 'find_free_time': {
      const rules = weeklyRuleWindows(state,args);
      return {slots:freeWindows(state,args,true,rules).map(s => ({start:wall(s.start),end:wall(s.end),minutes:(s.end-s.start)/MINUTE}))
        .filter(s => s.minutes >= (args.minutes ?? 120)),ruleNotes:weeklyRuleNotes(rules)};
    }
    case 'create_event': case 'update_event': return writeRecord(state,'events',args,name === 'update_event',now);
    case 'delete_event': {
      const event = findById(state.events,args.id,'原日程或重复系列');
      if (event.readOnly) invalid('该日程由原始工作区管理。',409);
      state.events.splice(state.events.indexOf(event),1);
      return {event,deleted:true};
    }
    case 'create_task': case 'update_task': return writeRecord(state,'tasks',args,name === 'update_task',now);
    case 'list_tasks': return {tasks:state.tasks.filter(t => (!args.sourceKey || t.sourceKey === args.sourceKey) &&
      (args.status === 'done' ? t.progress === 100 : args.status === 'open' ? t.progress < 100 : true))};
    case 'list_deadlines': {
      const bounds = args.start || args.end ? range(state,args) : null;
      return {tasks:state.tasks.filter(t => t.progress < 100 && (!bounds || t.dueAt >= bounds.start && t.dueAt < bounds.end))
        .sort((a,b) => a.dueAt.localeCompare(b.dueAt))};
    }
    case 'save_subtasks': return saveSubtasks(state,args,now);
    case 'list_planning_rules': return {rules:state.planningRules};
    case 'save_planning_rule': return savePlanningRule(state,args);
    case 'plan_tasks': {
      const plan = planRemaining(state,args.from || wall(Date.parse(now) + 480*MINUTE));
      state.blocks = plan.blocks;
      return plan;
    }
    case 'import_ics': return importCalendar(state,args.text,args.replacePdfCourses);
    case 'export_ics': return exportCalendar(state,now);
    case 'list_categories': return {categories:state.categories};
    case 'create_category': return saveCategory(state,args,false);
    case 'update_category': return saveCategory(state,args,true);
    case 'list_shortcuts': return {shortcuts:state.shortcuts,templates:structuredClone(shortcutTemplates),runs:state.shortcutRuns};
    case 'save_shortcut': return saveShortcut(state,args);
    case 'run_shortcut': return runShortcut(state,args,(tool,input) => perform(state,tool,input,now));
    case 'undo_action': return undo(state,args.id,now);
    case 'list_audit': return {entries:state.history.slice(0,args.limit ?? 30)};
  }
}

function safeParams(name,args) {
  const known = definitions.get(name)?.inputSchema.properties ?? {};
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {};
  const result = {};
  for (const [key,value] of Object.entries(args)) if (Object.hasOwn(known,key)) {
    if (key === 'text') result[key] = '[ICS · ' + (typeof value === 'string' ? value.length : 0) + ' 字符]';
    else if (key === 'subtasks' && Array.isArray(value)) result[key] = value.slice(0,40).map(s => ({
      title:typeof s?.title === 'string' ? s.title.slice(0,240) : '',minutes:Number(s?.minutes) || 0,done:!!s?.done
    }));
    else if (key === 'steps' && Array.isArray(value)) result.steps = value.slice(0,20).map(step => {
      const fields = {};
      for (const name of Object.keys(known.steps.items.properties)) {
        const field = step?.[name];
        if (typeof field === 'string') fields[name] = field.slice(0,240);
        else if (typeof field === 'boolean' || Number.isFinite(field)) fields[name] = field;
      }
      return fields;
    });
    else if (key === 'cursor' && value && typeof value === 'object') result[key] = {
      start:typeof value.start === 'string' ? value.start.slice(0,16) : '',id:typeof value.id === 'string' ? value.id.slice(0,300) : ''
    };
    else if (key === 'weekdays' && Array.isArray(value)) result.weekdays = value.filter(Number.isInteger).slice(0,7);
    else if (key === 'keywords' && Array.isArray(value)) result.keywords = value.filter(term => typeof term === 'string').slice(0,12).map(term => term.slice(0,40));
    else if (typeof value === 'string') result[key] = value.slice(0,240);
    else if (value === null || ['number','boolean'].includes(typeof value)) result[key] = value;
  }
  return result;
}

function auditResult(name,result) {
  if (name === 'list_audit') return {count:result.entries.length,ids:result.entries.map(e => e.id)};
  if (name === 'export_ics') return {count:result.count,characters:result.text.length};
  if (name === 'list_shortcuts') return {shortcuts:result.shortcuts.map(s => ({id:s.id,name:s.name})),runs:result.runs.length};
  if (name === 'run_shortcut') return {preview:result.preview,shortcutId:result.shortcutId,occurrenceKey:result.occurrenceKey,
    events:result.events.map(e => e.id),tasks:result.tasks.map(t => t.id),changeCount:result.changes.length,
    ...(result.plan && {plannedBlocks:result.plan.blocks.length,unscheduledTasks:result.plan.unscheduled.length}),
    ...(result.plan?.ruleNotes?.length && {ruleNotes:result.plan.ruleNotes.slice(0,40),ruleNoteCount:result.plan.ruleNotes.length})};
  const snapshot = {};
  for (const [k,v] of Object.entries(result)) {
    if (k === 'changes') snapshot.changeCount = v.length;
    else if (Array.isArray(v) && v.length > 40) {snapshot[k]=v.slice(0,40);snapshot[k+'Total']=v.length;}
    else snapshot[k]=v;
  }
  return snapshot;
}

function log(state,name,args,options,result,status,diff=[]) {
  const entry = {id:identifier('call'),time:new Date(options.now ?? Date.now()).toISOString(),source:String(options.source ?? '工作台').slice(0,100),
    tool:String(name).slice(0,100),params:safeParams(name,args),result,status,diff,undoable:status === 'success' && !!diff.length && name !== 'undo_action'};
  state.history = [entry,...state.history].slice(0,HISTORY_LIMIT);
  return {state,result,entry};
}

export function recordFailure(state,name,args,options={},message='调用失败。',status=400) {
  return log({...state},name,args,options,{error:String(message).slice(0,300),code:status},'error');
}

export function runTool(state,name,args={},options={}) {
  try {
    const definition = definitions.get(name);
    if (!definition) invalid('未知的 TimeSkill 工具。',404);
    validate(args,definition.inputSchema);
    state = {...state,calendars:calendarBooks(state)};
    const next = {...state,calendars:[...state.calendars],events:[...state.events],tasks:[...state.tasks],blocks:[...state.blocks],
      categories:[...(state.categories ?? [])],shortcuts:[...(state.shortcuts ?? [])],shortcutRuns:[...(state.shortcutRuns ?? [])],
      planningRules:[...(state.planningRules ?? [])]};
    const now = new Date(options.now ?? Date.now()).toISOString();
    const result = perform(next,name,args,now);
    if (definition.write && (next.events.filter(e => !e.readOnly).length > 1000 ||
        next.tasks.filter(t => !t.readOnly).length > 300 || next.blocks.length > 3000 ||
        next.categories.length > 100 || next.shortcuts.length > 100 || next.shortcutRuns.length > 1000 ||
        next.planningRules.length > 100)) invalid('工作区达到容量上限。',409);
    const diff = definition.write ? changedItems(state,next) : [];
    const preview = name === 'run_shortcut' && args.preview;
    if (name === 'run_shortcut') result.changes = diff;
    const outcome = log(preview ? {...state} : next,name,args,{...options,now},auditResult(name,result),'success',preview ? [] : diff);
    return {...outcome,result};
  } catch (error) {
    const status = error.status ?? 400;
    const message = error.status ? error.message : '无法处理请求，请检查日期、时间或文件格式。';
    const failure = recordFailure(state,name,args,options,message,status);
    throw Object.assign(new Error(message),{status,...failure});
  }
}

export function runScenario(state,id,params={}) {
  try { return executeScenario(state,id,params,runTool); }
  catch(error) {
    // The scenario is one browser interaction. Preserve the original data when
    // a later tool in a staged sequence fails, and retain its actual failure.
    if (error.entry) {
      error.entry = {...error.entry,result:{...error.entry.result,scenario:id,rolledBack:true}};
      error.state = {...state,history:[error.entry,...state.history].slice(0,HISTORY_LIMIT)};
    }
    throw error;
  }
}
