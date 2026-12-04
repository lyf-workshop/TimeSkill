import { addMinutes, catalogNameKey, dateTime, identifier, invalid, shiftDay } from './timeagent-model.mjs';
import { sha256Hex } from '../server/sha256.mjs';

export const shortcutTemplates = [{
  id:'debate-prep',name:'准备模辩',steps:[
    {key:'debate',kind:'event',title:'模拟辩论赛',dayOffset:0,time:'19:00',minutes:90,type:'personal',anchor:true},
    {key:'research',kind:'task',title:'整理辩题与论据',dayOffset:-3,time:'20:00',minutes:60,priority:'high'},
    {key:'outline',kind:'task',title:'撰写立论与攻防提纲',dayOffset:-2,time:'20:00',minutes:90,priority:'high'},
    {key:'rehearsal',kind:'task',title:'队内演练与复盘',dayOffset:-1,time:'20:00',minutes:60,priority:'medium'},
    {key:'schedule',kind:'plan'}
  ]
}];

function displayName(value, label) {
  const name = value.trim();
  if (!name) invalid(label + '不能为空。');
  return name;
}

export function checkCategory(state, id, previousId) {
  if (!id) return;
  const category = (state.categories ?? []).find(item => item.id === id);
  if (!category) invalid('找不到该日程类别。',404);
  if (category.archived && previousId !== id) invalid('该类别已经归档，请先恢复或选择其他类别。',409);
  return category;
}

export function saveCategory(state, args, update) {
  const previous = update && state.categories.find(item => item.id === args.id);
  if (update && !previous) invalid('找不到该日程类别。',404);
  if (update && Object.keys(args).length === 1) invalid('请选择要更改的类别属性。');
  const name = displayName(args.name ?? previous.name,'类别名称');
  const same = state.categories.find(item => catalogNameKey(item.name) === catalogNameKey(name));
  if (same && !update) return {category:same,created:false};
  if (same && same.id !== previous.id) invalid('已有同名类别。',409);
  const category = {
    id:previous?.id || identifier('category'),name,color:args.color ?? previous?.color ?? 'purple',
    archived:args.archived ?? previous?.archived ?? false,
    defaultMinutes:Object.hasOwn(args,'defaultMinutes') ? args.defaultMinutes : previous?.defaultMinutes ?? null
  };
  if (previous) state.categories[state.categories.indexOf(previous)] = category;
  else state.categories.push(category);
  return {category,created:!previous};
}

const stepFields = {
  event:['key','kind','title','time','dayOffset','minutes','type','categoryId','anchor'],
  task:['key','kind','title','time','dayOffset','minutes','priority'],
  plan:['key','kind']
};

function normalizedSteps(state, input, previous) {
  if (!input?.length) invalid('请选择一个模板或提供快捷功能步骤。');
  if (new Set(input.map(step => step.key)).size !== input.length) invalid('每一步的 key 必须唯一。');
  if (input.every(step => step.kind === 'plan')) invalid('快捷功能至少需要一条日程或任务。');
  if (input.filter(step => step.anchor).length > 1) invalid('只能选一个主日程。');
  return input.map((step,index) => {
    const fields = stepFields[step.kind];
    if (!fields || Object.keys(step).some(key => !fields.includes(key))) invalid('步骤包含不适用于其类型的参数。');
    if (step.kind === 'plan') {
      if (index !== input.length - 1) invalid('排程步骤必须放在最后。');
      return {key:step.key,kind:step.kind};
    }
    const dayOffset = step.dayOffset ?? 0;
    if (step.anchor && dayOffset !== 0) invalid('主日程须设在场次当天。');
    const base = {key:step.key,kind:step.kind,title:displayName(step.title ?? '','步骤名称'),dayOffset,
      time:step.time ?? (step.kind === 'task' ? '18:00' : '19:00'),minutes:step.minutes ?? 60};
    if (step.kind === 'task') return {...base,priority:step.priority ?? 'medium'};
    checkCategory(state,step.categoryId,previous?.steps.find(old => old.key === step.key)?.categoryId);
    return {...base,type:step.type ?? 'personal',...(step.categoryId && {categoryId:step.categoryId}),...(step.anchor && {anchor:true})};
  });
}

export function saveShortcut(state, args) {
  if (args.templateId === 'debate-prep' && args.steps?.some(step => step.categoryId === '@create-debate')) {
    const {category} = saveCategory(state,{name:'辩论',color:'ochre'},false);
    if (category.archived) saveCategory(state,{id:category.id,archived:false},true);
    args = {...args,steps:args.steps.map(step => step.categoryId === '@create-debate' ? {...step,categoryId:category.id} : step)};
  }
  const name = displayName(args.name,'快捷功能名称');
  const previous = args.id && state.shortcuts.find(item => item.id === args.id);
  if (args.id && !previous) invalid('找不到要编辑的快捷功能。',404);
  const templateId = args.templateId ?? previous?.templateId;
  const template = shortcutTemplates.find(item => item.id === templateId);
  if (templateId && !template) invalid('找不到该快捷功能模板。',404);
  const same = state.shortcuts.find(item => catalogNameKey(item.name) === catalogNameKey(name));
  if (previous && same && previous.id !== same.id) invalid('已有同名快捷功能。',409);
  const steps = normalizedSteps(state,args.steps ?? (args.templateId ? template?.steps : previous?.steps),previous);
  if (!previous && same) {
    if (same.templateId !== templateId || JSON.stringify(same.steps) !== JSON.stringify(steps))
      invalid('已有同名快捷功能，请使用其 ID 更新或换一个名称。',409);
    return {shortcut:same,created:false};
  }
  const shortcut = {id:previous?.id || identifier('shortcut'),name,steps,archived:args.archived ?? previous?.archived ?? false,...(templateId && {templateId})};
  if (previous) state.shortcuts[state.shortcuts.indexOf(previous)] = shortcut;
  else state.shortcuts.push(shortcut);
  return {shortcut,created:!previous};
}

function resolveRun(state, args) {
  const shortcut = (state.shortcuts ?? []).find(item => item.id === args.id)
    || (args.preview && shortcutTemplates.find(item => item.id === args.id));
  if (!shortcut) invalid('请先保存快捷功能，再通过其 ID 运行。',404);
  if (shortcut.archived && !args.preview) invalid('该快捷功能已停用，请先恢复后运行。',409);
  dateTime(args.date,{allowDate:true});
  const occurrenceKey = args.occurrenceKey === undefined ? args.date : displayName(args.occurrenceKey,'场次标识');
  const previous = (state.shortcutRuns ?? []).find(run => run.shortcutId === shortcut.id && run.occurrenceKey === occurrenceKey);
  const steps = previous?.steps || shortcut.steps;
  const anchor = steps.find(step => step.anchor);
  if (args.time && !anchor) invalid('此快捷功能没有可覆盖开始时间的主日程。');
  const title = args.title !== undefined ? displayName(args.title,'场次名称') : previous?.title ?? anchor?.title ?? shortcut.name;
  const time = args.time ?? previous?.time ?? anchor?.time;
  return {shortcut,occurrenceKey,previous,steps,title,time};
}

function existingRecord(state, previous, step) {
  const ref = previous?.records.find(record => record.key === step.key && record.kind === step.kind);
  const rows = step.kind === 'event' ? state.events : state.tasks;
  return ref && rows.find(row => row.id === ref.id);
}

export function shortcutRequirements(state, args) {
  const {previous,steps} = resolveRun(state,args);
  return [...new Set(steps.map(step => step.kind === 'plan' ? 'plan_tasks' :
    (existingRecord(state,previous,step) ? 'update_' : 'create_') + step.kind))];
}

// All writes go through the same local event, task and scheduler handlers as individual calls.
// The caller owns the draft and commits the complete sequence or discards it.
export function runShortcut(state, args, invoke) {
  const {shortcut,occurrenceKey,previous,steps,title,time} = resolveRun(state,args);
  const runId = previous?.id ?? 'run-' + sha256Hex(JSON.stringify([shortcut.id,occurrenceKey])).slice(0,32);
  const run = {id:runId,shortcutId:shortcut.id,occurrenceKey,date:args.date,
    title,...(time && {time}),steps,records:[]};
  const result = {preview:!!args.preview,shortcutId:shortcut.id,occurrenceKey,run,events:[],tasks:[]};
  for (const step of steps) {
    if (step.kind === 'plan') {
      result.plan = invoke('plan_tasks',{});
      continue;
    }
    const record = existingRecord(state,previous,step);
    const when = dateTime(shiftDay(args.date,step.dayOffset) + 'T' + (step.anchor ? time : step.time));
    const fields = {id:record?.id ?? step.kind + '-' + runId + '-' + step.key,
      title:step.anchor ? title : record?.title ?? step.title,sourceKey:'shortcut:' + runId + ':' + step.key};
    if (step.kind === 'task') {
      // The task may have been split, reprioritized or partly completed since the previous run.
      Object.assign(fields,{dueAt:when,estimateMinutes:record?.estimateMinutes ?? step.minutes,
        priority:record?.priority ?? step.priority});
    } else {
      Object.assign(fields,{start:when,end:addMinutes(when,step.minutes)});
      if (!record) Object.assign(fields,{type:step.type,...(step.categoryId && {categoryId:step.categoryId})});
    }
    const saved = invoke((record ? 'update_' : 'create_') + step.kind,fields)[step.kind];
    run.records.push({key:step.key,kind:step.kind,id:saved.id});
    (step.kind === 'event' ? result.events : result.tasks).push(saved);
  }
  if (previous) state.shortcutRuns[state.shortcutRuns.indexOf(previous)] = run;
  else state.shortcutRuns.push(run);
  return result;
}
