import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { planSchedule, simulateSchedule } from './planner.mjs';
import { academicEvents, applyIntake, previewAcademic, previewIntake, saveAcademic, seedAcademic } from './academic.mjs';

export const planningHorizonDays = 14;
const priorities = ['high', 'medium', 'low'];
const categories = ['preference', 'habit', 'context', 'goal'];
const priorityLabels = { high: '高', medium: '中', low: '低' };
const memoryLabels = { preference: '偏好', habit: '习惯', context: '个人背景', goal: '目标' };

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function cleanText(value, label, max = 240, optional = false) {
  if (value == null && optional) return '';
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) {
    throw new RequestError(`${label}需为${optional ? '' : ' 1 至'} ${max} 字以内的文字。`);
  }
  return value.trim();
}

function number(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RequestError(`${label}需为 ${min} 至 ${max} 之间的整数。`);
  }
  return value;
}

function choice(value, options, label) {
  if (!options.includes(value)) throw new RequestError(`${label}无效。`);
  return value;
}

const formatters = new Map();
export function localParts(date, timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
      minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }));
  }
  return Object.fromEntries(formatters.get(timeZone).formatToParts(date)
    .filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
}

export function localDay(date, timeZone) {
  const p = localParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function asInstant(value, timeZone, label, endOfDay = false) {
  const input = cleanText(value, label, 40);
  const local = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}(?::\d{2})?))?$/.exec(input);
  if (local) {
    const clock = local[2] || (endOfDay ? '23:59:59' : '00:00:00');
    const requested = `${local[1]}T${clock.length === 5 ? `${clock}:00` : clock}`;
    const wall = Date.parse(`${requested}Z`);
    if (Number.isFinite(wall)) {
      let guess = wall;
      for (let attempt = 0; attempt < 4; attempt++) {
        const p = localParts(new Date(guess), timeZone);
        const represented = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
        if (represented === requested) return new Date(guess).toISOString();
        const offset = wall - Date.parse(`${represented}Z`);
        if (!offset) break;
        guess += offset;
      }
    }
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(input)) {
    const ms = Date.parse(input);
    if (Number.isFinite(ms) && validDateKey(input.slice(0, 10))) return new Date(ms).toISOString();
  }
  throw new RequestError(`${label}需为有效日期或日期时间。`);
}

function validDateKey(key) {
  const ms = Date.parse(`${key}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === key;
}

export function shiftDay(day, days) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function recordActivity(state, title, detail, { kind = 'local', undo = null, status = 'done', approvalId } = {}) {
  const item = { id: randomUUID(), title, detail, kind, undo, status, undone: false, createdAt: new Date().toISOString(),
    ...(approvalId && {approvalId}) };
  state.activity.unshift(item);
  return item;
}

export function addNotice(state, type, title, detail, key) {
  if (key && state.notices.some(notice => notice.key === key)) return false;
  state.notices.unshift({ id: randomUUID(), type, title, detail, key, read: false, createdAt: new Date().toISOString() });
  const olderRead = state.notices.slice(250).filter(notice => notice.read);
  if (olderRead.length) {
    const retired = new Set(olderRead.map(notice => notice.id));
    state.notices = state.notices.filter(notice => !retired.has(notice.id));
  }
  return true;
}

const focusCalendarSources = new Set(['google-calendar', 'icloud-calendar']);

function calendarFocusEvents(state, onMerge) {
  const publications = new Set();
  const canonical = new Map();
  const merged = onMerge && new Map();
  if (state.workspaceId) {
    for (const event of state.events) {
      if (!focusCalendarSources.has(event.source) || event.banxingWorkspaceId !== state.workspaceId ||
        !event.banxingTaskId || event.banxingTaskId.startsWith('course:') || !event.banxingBlockId || event.allDay || event.busy === false ||
        event.transparency === 'transparent' || event.showAs === 'free' ||
        event.status === 'cancelled' || event.status === 'canceled') continue;
      const start = Date.parse(event.start);
      const end = Date.parse(event.end);
      if (!(start < end)) continue;
      const key = JSON.stringify([event.banxingTaskId, event.banxingBlockId, start, end]);
      const existing = canonical.get(key);
      if (!existing || event.id < existing.id) canonical.set(key, event);
      if (merged && existing) {
        const group = merged.get(key) ?? [existing];
        group.push(event);
        merged.set(key, group);
      }
      publications.add(event);
    }
  }
  if (merged) {
    for (const [key, group] of merged) {
      const chosen = canonical.get(key);
      for (const item of group) if (item !== chosen) onMerge(chosen, item);
    }
  }
  return { publications, representatives: new Set(canonical.values()) };
}

function mergeAcademicCalendar(state, events, academic, onMerge) {
  const indexed = new Map(academic.map(event => [event.id, event]));
  const sources = new Map();
  const visible = events.filter(event => {
    if (event.banxingWorkspaceId !== state.workspaceId || !focusCalendarSources.has(event.source) || event.busy === false || event.allDay) return true;
    const original = indexed.get(event.banxingBlockId);
    if (!original || event.banxingTaskId !== `course:${original.courseId}` || event.start !== original.start || event.end !== original.end) return true;
    onMerge?.(original, event);
    const publishedTo = sources.get(original.id) ?? [];
    if (!publishedTo.includes(event.source)) publishedTo.push(event.source);
    sources.set(original.id, publishedTo);
    return false;
  });
  return [...visible, ...academic.map(event => sources.has(event.id) ? { ...event, publishedTo: sources.get(event.id) } : event)];
}

export function calendarEventsForDisplay(state, { startDate, endDate, now = new Date(), onMerge } = {}) {
  const { publications, representatives } = calendarFocusEvents(state, onMerge);
  const today = localDay(now, state.profile.timeZone);
  return mergeAcademicCalendar(state, state.events.filter(event => !publications.has(event) || representatives.has(event)),
    academicEvents(state, startDate ?? shiftDay(today, -7), endDate ?? shiftDay(today, planningHorizonDays)), onMerge);
}

export function calendarRange(state, startDate, endDate) {
  const zone = state.profile.timeZone;
  if (![startDate, endDate].every(day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && validDateKey(day))) {
    throw new RequestError('请输入有效的起止日期。');
  }
  const start = asInstant(startDate, zone, '起始日期');
  const end = asInstant(shiftDay(endDate, 1), zone, '结束日期');
  if (end <= start || (Date.parse(end) - Date.parse(start)) / 86400000 > 94) throw new RequestError('日历查询范围需在 93 天内。');
  return calendarEventsForDisplay(state, { startDate: shiftDay(startDate, -1), endDate: shiftDay(endDate, 1) })
    .filter(event => event.start < end && event.end > start).sort((a, b) => a.start.localeCompare(b.start))
    .map(({ banxingWorkspaceId, banxingTaskId, banxingBlockId, ...event }) => event);
}

function planInputs(state, now, horizonDays = planningHorizonDays) {
  const deadlines = new Map(state.goals.map(goal => [goal.id, goal.targetAt]));
  const learnedTasks = state.tasks.map(task => {
    const statistics = state.feedback[task.category ?? 'general'];
    const factor = statistics?.factor ?? 1;
    const targetAt = deadlines.get(task.goalId);
    const dueAt = targetAt && (!task.dueAt || targetAt < task.dueAt) ? targetAt : task.dueAt;
    return { ...task, dueAt, estimateMinutes: Math.min(10080, Math.round(task.estimateMinutes * factor)) };
  });
  const { publications, representatives } = calendarFocusEvents(state);
  const committedBlocks = [...representatives].map(event => ({
    id: event.id, taskId: event.banxingTaskId, title: event.title, start: event.start, end: event.end,
  }));
  const today = localDay(now, state.profile.timeZone);
  return {
    tasks: learnedTasks, events: mergeAcademicCalendar(state, state.events.filter(event => !publications.has(event)),
      academicEvents(state, shiftDay(today, -1), shiftDay(today, horizonDays))), committedBlocks, preferences: state.profile, now,
    horizonDays, previousBlocks: state.plan?.blocks ?? [],
  };
}

export function workspaceLoad(state, days = 7, now = new Date()) {
  const horizon = number(days, '分析天数', 1, 31);
  const plan = planSchedule(planInputs(state, now, horizon));
  const open = state.tasks.filter(task => task.status !== 'done');
  const completed = state.tasks.length - open.length;
  return { days: horizon, summary: plan.summary, completed, overdue: open.filter(task => task.dueAt && Date.parse(task.dueAt) < now).length,
    unscheduled: plan.unscheduled.slice(0, 40), conflicts: plan.conflicts.slice(0, 40), blocks: plan.blocks.slice(0, 100) };
}

export function rebuildPlan(state, { now = new Date(), cause = '', record = false } = {}) {
  state.plan = planSchedule(planInputs(state, now));
  state.plannedAt = now.toISOString();
  if (record) {
    const { blocks, unscheduled } = state.plan;
    recordActivity(state, cause || '更新专注计划', `生成 ${blocks.length} 个时间块，${unscheduled.length} 项任务仍需留出时间。`, { kind: 'plan' });
  }
  return state.plan;
}

export function simWorkspace(state, input, now = new Date()) {
  const params = planInputs(state, now);
  const extraEvents = [];
  const extraTasks = [];
  const taskOverrides = {};
  if (input.start || input.end || input.title) extraEvents.push({ ...normalizeEvent(state, input), id: 'simulation-event' });
  if (input.taskId) {
    const task = findItem(state.tasks, input.taskId, '任务');
    const updated = normalizeTask(state, input, task);
    const targetAt = state.goals.find(goal => goal.id === updated.goalId)?.targetAt;
    const dueAt = targetAt && (!updated.dueAt || targetAt < updated.dueAt) ? targetAt : updated.dueAt;
    taskOverrides[task.id] = {
      dueAt, estimateMinutes: Math.min(10080, Math.round(updated.estimateMinutes * (state.feedback[task.category ?? 'general']?.factor ?? 1))),
      priority: updated.priority,
    };
  }
  if (input.newTask) {
    if (typeof input.newTask !== 'object' || Array.isArray(input.newTask)) throw new RequestError('推演任务格式无效。');
    const task = normalizeTask(state, input.newTask);
    const targetAt = state.goals.find(goal => goal.id === task.goalId)?.targetAt;
    if (targetAt && (!task.dueAt || targetAt < task.dueAt)) task.dueAt = targetAt;
    extraTasks.push({ ...task, id: 'simulation-task', status: 'todo' });
  }
  if (!extraEvents.length && !extraTasks.length && !Object.keys(taskOverrides).length) throw new RequestError('请提供模拟日程或任务变更。');
  return simulateSchedule(params, { extraEvents, extraTasks, taskOverrides });
}

export function findItem(items, id, label) {
  const item = items.find(entry => entry.id === id);
  if (!item) throw new RequestError(`找不到${label}。`, 404);
  return item;
}

function normalizeTask(state, input, existing) {
  const value = { ...existing, ...input };
  const goalId = value.goalId || null;
  if (goalId) findItem(state.goals, goalId, '目标');
  const dependsOn = value.dependsOn ?? [];
  if (!Array.isArray(dependsOn) || dependsOn.length > 20 || new Set(dependsOn).size !== dependsOn.length) throw new RequestError('任务前置条件格式无效。');
  const visited = new Set();
  const parents = [...dependsOn];
  while (parents.length) {
    const parent = parents.pop();
    if (parent === existing?.id) throw new RequestError('任务依赖不能形成环。');
    if (visited.has(parent)) continue;
    visited.add(parent);
    parents.push(...(findItem(state.tasks, parent, '前置任务').dependsOn ?? []));
  }
  const checked = (input, label) => {
    if (input == null) return [];
    if (!Array.isArray(input) || input.length > 30) throw new RequestError(`${label}需为清单，最多 30 项。`);
    return [...new Set(input.map(item => cleanText(item, label, 350)))];
  };
  return {
    title: cleanText(value.title, '任务名称'),
    priority: choice(value.priority ?? 'medium', priorities, '优先级'),
    estimateMinutes: number(value.estimateMinutes ?? 60, '预计用时', 5, 10080),
    dueAt: value.dueAt ? asInstant(value.dueAt, state.profile.timeZone, '截止时间', true) : null,
    goalId,
    category: cleanText(value.category, '任务分类', 40, true) || 'general',
    status: choice(value.status ?? 'todo', ['todo', 'done'], '任务状态'),
    actualMinutes: value.actualMinutes == null ? null : number(value.actualMinutes, '实际用时', 1, 10080),
    dependsOn,
    requirements: checked(value.requirements, '准备要求'),
    materials: checked(value.materials, '准备材料'),
    location: cleanText(value.location, '地点', 200, true),
    ...(value.importKey && { importKey: cleanText(value.importKey, '导入标识', 100) }),
  };
}

export function normalizeEvent(state, input) {
  const start = asInstant(input.start, state.profile.timeZone, '开始时间');
  const end = asInstant(input.end, state.profile.timeZone, '结束时间');
  if (end <= start) throw new RequestError('结束时间必须晚于开始时间。');
  if (input.allDay != null && typeof input.allDay !== 'boolean') throw new RequestError('全天日程参数无效。');
  if (input.fixed != null && typeof input.fixed !== 'boolean') throw new RequestError('固定日程参数无效。');
  return { id: randomUUID(), title: cleanText(input.title, '日程名称'), start, end, source: 'local',
    ...(input.allDay && { allDay: true }), fixed: input.fixed ?? true,
    location: cleanText(input.location, '地点', 200, true), notes: cleanText(input.notes, '备注', 1500, true),
    category: cleanText(input.category, '分类', 50, true) || 'general',
    ...(input.reminderMinutes != null && { reminderMinutes: number(input.reminderMinutes, '提前提醒分钟数', 0, 10080) }),
  };
}

function normalizeGoal(state, input) {
  return {
    title: cleanText(input.title, '目标名称'), description: cleanText(input.description, '目标说明', 1500, true),
    targetAt: input.targetAt ? asInstant(input.targetAt, state.profile.timeZone, '目标日期', true) : null,
  };
}

function normalizeGoalPlan(state, input) {
  if (!Array.isArray(input.tasks) || !input.tasks.length || input.tasks.length > 12) {
    throw new RequestError('目标计划需包含 1 至 12 个里程碑任务。');
  }
  const goal = normalizeGoal(state, input);
  const tasks = input.tasks.map(task => normalizeTask(state, task));
  const after = input.tasks.map((task, index) => {
    if (task.after == null) return [];
    if (!Array.isArray(task.after) || !task.after.every(step => Number.isInteger(step) && step >= 1 && step <= index)) {
      throw new RequestError('里程碑只可引用之前的步骤编号。');
    }
    return [...new Set(task.after)];
  });
  if (goal.targetAt && tasks.some(task => task.dueAt && task.dueAt > goal.targetAt)) {
    throw new RequestError('任务截止时间需早于或等于目标日期。');
  }
  return { goal, tasks, after };
}

function normalizeMemory(input) {
  return { category: choice(input.category ?? 'preference', categories, '记忆分类'), text: cleanText(input.text, '记忆内容', 1200),
    source: choice(input.source ?? 'user', ['user', 'inferred'], '记忆来源') };
}

export function previewLocal(state, name, args) {
  switch (name) {
    case 'create_task': {
      const task = normalizeTask(state, args);
      const goal = task.goalId ? findItem(state.goals, task.goalId, '目标').title : '';
      return { title: `创建任务「${task.title}」`, detail: [`${task.estimateMinutes} 分钟`, `${priorityLabels[task.priority]}优先级`,
        task.dueAt || '无截止时间', goal ? `目标「${goal}」` : ''].filter(Boolean).join(' · ') };
    }
    case 'update_task': {
      const current = findItem(state.tasks, args.taskId, '任务');
      const task = normalizeTask(state, args, current);
      const changes = [];
      if (task.title !== current.title) changes.push(`名称改为 ${task.title}`);
      if (task.status !== current.status) changes.push(task.status === 'done' ? '标为已完成' : '恢复为待办');
      if (task.dueAt !== current.dueAt) changes.push(`截止时间改为 ${task.dueAt || '无'}`);
      if (task.priority !== current.priority) changes.push(`优先级改为 ${priorityLabels[task.priority]}`);
      if (task.estimateMinutes !== current.estimateMinutes) changes.push(`预计用时改为 ${task.estimateMinutes} 分钟`);
      if (task.actualMinutes !== current.actualMinutes) changes.push(`实际用时改为 ${task.actualMinutes ?? '未填'} 分钟`);
      if (task.goalId !== current.goalId) changes.push(`关联目标改为 ${task.goalId ? findItem(state.goals, task.goalId, '目标').title : '无'}`);
      if (task.category !== (current.category ?? 'general')) changes.push(`任务分类改为 ${task.category}`);
      if (!changes.length) throw new RequestError('任务数据无需更改。');
      return { title: `更新任务「${current.title}」`, detail: changes.join(' · '), expectedVersion: current.updatedAt ?? current.createdAt };
    }
    case 'create_event': {
      const event = normalizeEvent(state, args);
      return { title: `创建日程「${event.title}」`, detail: `${event.start} → ${event.end}` };
    }
    case 'create_recurring_event': {
      const event = previewAcademic(state, 'recurringEvents', args);
      if (state.recurringEvents.some(item => item.id === event.id)) throw new RequestError('此重复安排已存在。', 409);
      const labels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      return { title: `添加重复日程「${event.title}」`, detail: [event.weekdays.map(day => labels[day]).join('、'),
        event.allDay ? '全天' : `${event.startTime}–${event.endTime}`, `从 ${event.startDate} 起`, event.endDate, event.location].filter(Boolean).join(' · ') };
    }
    case 'create_goal': {
      const goal = normalizeGoal(state, args);
      return { title: `创建目标「${goal.title}」`, detail: [goal.description, goal.targetAt].filter(Boolean).join(' · ') || '无附加说明' };
    }
    case 'create_goal_plan': {
      const { goal, tasks, after } = normalizeGoalPlan(state, args);
      const detail = [goal.description, goal.targetAt, ...tasks.map((task, index) => `${index + 1}. ${task.title}（${task.estimateMinutes} 分钟，${priorityLabels[task.priority]}优先级${task.dueAt ? `，截至 ${task.dueAt}` : ''}${after[index].length ? `，依赖第 ${after[index].join('、')} 项` : ''}）`)];
      return { title: `创建目标「${goal.title}」及 ${tasks.length} 个任务`, detail: detail.filter(Boolean).join('\n') };
    }
    case 'apply_intake': {
      const { kind, items, skipped } = previewIntake(state, args);
      if (!items.length) throw new RequestError('这些记录已经导入。', 409);
      const days = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      const detail = kind === 'schedule'
        ? items.map(item => [item.title, item.date || days[item.weekday], item.startSlotId ? `${item.startSlotId}–${item.endSlotId}` : `${item.startTime}–${item.endTime}`,
          item.weeks?.length ? `周次 ${item.weeks.join('、')}` : item.parity === 'odd' ? '单周' : item.parity === 'even' ? '双周' : '每周', item.location, item.instructor].filter(Boolean).join(' · '))
        : items.map(item => [item.title, item.dueAt || '无截止日期', item.location, item.requirements?.join('、'), item.materials?.join('、')].filter(Boolean).join(' · '));
      return { title: kind === 'schedule' ? `导入 ${items.length} 门课程` : `导入 ${items.length} 条通知待办`,
        detail: [...detail, ...(skipped ? [`合并 ${skipped} 条重复记录。`] : [])].join('\n') };
    }
    case 'save_memory': {
      const memory = normalizeMemory(args);
      return { title: `保存长期记忆 · ${memoryLabels[memory.category]}`, detail: memory.text };
    }
    case 'update_plan_preferences': {
      const profile = normalizeProfile(state.profile, args);
      const labels = { workStart: '工作开始', workEnd: '工作结束', lunchStart: '午休开始', lunchEnd: '午休结束',
        preferredFocusStart: '偏好专注开始', preferredFocusEnd: '偏好专注结束', focusBlockMinutes: '单次专注时长（分钟）',
        weekdays: '工作日（0 是周日）', briefingTime: '简报时间' };
      const changes = Object.entries(labels).filter(([key]) => JSON.stringify(state.profile[key]) !== JSON.stringify(profile[key]));
      if (!changes.length) throw new RequestError('规划偏好无需更改。');
      return { title: '更新规划偏好', detail: changes.map(([key, label]) => `${label}：${profile[key] || '未设置'}`).join('\n'),
        expectedVersion: JSON.stringify(state.profile) };
    }
    default: throw new RequestError('未知本地操作。');
  }
}

export function recomputeLearning(state) {
  const samples = new Map();
  const chronological = [...state.tasks].sort((a, b) => String(a.completedAt || a.createdAt).localeCompare(String(b.completedAt || b.createdAt)));
  for (const task of chronological) {
    if (task.status !== 'done' || !task.actualMinutes) continue;
    const category = task.category ?? 'general';
    const group = samples.get(category) ?? [];
    group.push(task);
    samples.set(category, group);
  }
  state.feedback = Object.fromEntries([...samples].map(([category, group]) => {
    const validationCount = group.length >= 3 ? Math.ceil(group.length / 5) : 0;
    const training = validationCount ? group.slice(0, -validationCount) : group;
    const validation = validationCount ? group.slice(-validationCount) : [];
    const mean = training.reduce((sum, task) => sum + Math.max(0.5, Math.min(2, task.actualMinutes / task.estimateMinutes)), 0) / training.length;
    const candidate = Math.round((1 + (mean - 1) * training.length / (training.length + 2)) * 100) / 100;
    const errorFor = factor => validation.length ? Math.round(validation.reduce((sum, task) => sum + Math.abs(task.actualMinutes - task.estimateMinutes * factor), 0) / validation.length) : null;
    const baselineError = errorFor(1);
    const candidateError = errorFor(candidate);
    const validated = validation.length > 0 && candidateError < baselineError;
    const paused = (state.suspendedStrategies ?? []).includes(category);
    return [category, { factor: validated && !paused ? candidate : 1, candidate, samples: group.length,
      trainingCount: training.length, validationCount, baselineError, candidateError, status: paused ? 'rolled-back' : validated ? 'accepted' : 'candidate' }];
  }));
}

export function setLearningStrategy(state, category, enabled) {
  if (!Object.hasOwn(state.feedback, category) || typeof enabled !== 'boolean') throw new RequestError('找不到此估时策略。', 404);
  const disabled = new Set(state.suspendedStrategies ?? []);
  if (enabled) disabled.delete(category);
  else disabled.add(category);
  state.suspendedStrategies = [...disabled];
  recomputeLearning(state);
  rebuildPlan(state);
  recordActivity(state, enabled ? '重新评估估时策略' : '回滚估时策略', `分类 ${category} 当前估时倍率为 ${state.feedback[category].factor.toFixed(2)}。`, { kind: 'plan' });
}

export function executeLocal(state, name, args, { expectedVersion, batch = false } = {}) {
  const timestamp = new Date().toISOString();
  switch (name) {
    case 'create_task': {
      const task = { ...normalizeTask(state, args), id: randomUUID(), createdAt: timestamp, updatedAt: timestamp };
      if (task.status === 'done') task.completedAt = timestamp;
      state.tasks.push(task);
      if (!batch) { recomputeLearning(state); rebuildPlan(state); }
      return { data: task, undo: { kind: 'local', action: 'remove', collection: 'tasks', expected: task }, title: `创建任务「${task.title}」` };
    }
    case 'update_task': {
      const task = findItem(state.tasks, args.taskId, '任务');
      if (expectedVersion && (task.updatedAt ?? task.createdAt) !== expectedVersion) {
        throw new RequestError('任务在确认前已修改，请重新发起操作。', 409);
      }
      const previous = structuredClone(task);
      const next = normalizeTask(state, args, task);
      Object.assign(task, next, { updatedAt: timestamp });
      if (task.status === 'done') task.completedAt ??= timestamp;
      else delete task.completedAt;
      recomputeLearning(state);
      const learned = state.feedback[task.category];
      if (task.status === 'done' && task.actualMinutes && (previous.status !== 'done' || previous.actualMinutes !== task.actualMinutes || previous.estimateMinutes !== task.estimateMinutes)) {
        const validation = learned.validationCount ? `后留 ${learned.validationCount} 条验证，基准误差 ${learned.baselineError} 分钟，候选误差 ${learned.candidateError} 分钟。` : '已有样本用于建立候选策略，需等待独立验证。';
        state.learning.unshift({ id: randomUUID(), taskId: task.id, updatedAt: timestamp, createdAt: timestamp,
          title: `校准「${task.title}」的用时估算`,
          detail: `预计 ${task.estimateMinutes} 分钟，实际 ${task.actualMinutes} 分钟。${validation}当前排程倍率 ${learned.factor.toFixed(2)}。` });
      }
      rebuildPlan(state);
      return { data: task, undo: { kind: 'local', action: 'restore', collection: 'tasks', expected: task, previous }, title: `更新任务「${task.title}」` };
    }
    case 'create_event': {
      const event = normalizeEvent(state, args);
      state.events.push(event);
      rebuildPlan(state);
      if (state.plan.changes.length || state.plan.conflicts.length) {
        addNotice(state, 'plan', '计划已随日程调整', `「${event.title}」已加入日历，调整 ${state.plan.changes.length} 项安排，现有 ${state.plan.conflicts.length} 处日程冲突。`);
      }
      return { data: event, undo: { kind: 'local', action: 'remove', collection: 'events', expected: event }, title: `创建日程「${event.title}」` };
    }
    case 'create_recurring_event': {
      const result = saveAcademic(state, 'recurringEvents', args);
      if (result.skipped) throw new RequestError('此重复安排已存在。', 409);
      rebuildPlan(state);
      return result;
    }
    case 'create_goal': {
      const goal = { ...normalizeGoal(state, args), id: randomUUID(), createdAt: timestamp };
      state.goals.push(goal);
      rebuildPlan(state);
      return { data: goal, undo: { kind: 'local', action: 'remove', collection: 'goals', expected: goal }, title: `创建目标「${goal.title}」` };
    }
    case 'create_goal_plan': {
      const { goal: draft, tasks: draftTasks, after } = normalizeGoalPlan(state, args);
      const goal = { ...draft, id: randomUUID(), createdAt: timestamp };
      const ids = draftTasks.map(() => randomUUID());
      const tasks = draftTasks.map((task, index) => ({ ...task, id: ids[index], dependsOn: [...task.dependsOn, ...after[index].map(step => ids[step - 1])],
        goalId: goal.id, createdAt: timestamp, updatedAt: timestamp }));
      state.goals.push(goal);
      state.tasks.push(...tasks);
      rebuildPlan(state);
      const undo = { kind: 'local', action: 'group', items: [
        ...[...tasks].reverse().map(task => ({ action: 'remove', collection: 'tasks', expected: task })),
        { action: 'remove', collection: 'goals', expected: goal },
      ] };
      return { data: { goal, tasks }, undo, title: `创建目标「${goal.title}」及 ${tasks.length} 个任务` };
    }
    case 'apply_intake': {
      const { imported, skipped, title, undo } = applyIntake(state, args, { record: false });
      return { data: { imported, skipped }, undo, title };
    }
    case 'save_memory': {
      const memory = { ...normalizeMemory(args), id: randomUUID(), createdAt: timestamp };
      state.memories.unshift(memory);
      return { data: memory, undo: { kind: 'local', action: 'remove', collection: 'memories', expected: memory }, title: '保存长期记忆' };
    }
    case 'update_plan_preferences': {
      if (expectedVersion && JSON.stringify(state.profile) !== expectedVersion) {
        throw new RequestError('规划偏好在确认前已修改，请重新发起操作。', 409);
      }
      const previous = state.profile;
      const expected = normalizeProfile(previous, args);
      state.profile = expected;
      rebuildPlan(state);
      return { data: expected, undo: { kind: 'local', action: 'profile', expected, previous }, title: '更新规划偏好' };
    }
    default: throw new RequestError('未知本地操作。');
  }
}

export function removeMemory(state, id) {
  const previous = findItem(state.memories, id, '记忆');
  state.memories = state.memories.filter(item => item.id !== id);
  recordActivity(state, '删除长期记忆', '已移出长期记忆。', { undo: { kind: 'local', action: 'insert', collection: 'memories', previous } });
}

export function editMemory(state, id, input) {
  const previous = findItem(state.memories, id, '记忆');
  const updated = { ...previous, ...normalizeMemory({ ...previous, ...input }), updatedAt: new Date().toISOString() };
  state.memories = state.memories.map(item => item.id === id ? updated : item);
  recordActivity(state, '编辑长期记忆', '已保存至工作区。', { undo: { kind: 'local', action: 'restore', collection: 'memories', expected: updated, previous } });
}

export function removeWorkspaceItem(state, collection, id) {
  const previous = findItem(state[collection], id, collection === 'events' ? '日程' : '任务');
  if (collection === 'events' && !['local', 'demo'].includes(previous.source)) throw new RequestError('请由日程的来源应用处理。', 409);
  if (collection === 'tasks' && state.tasks.some(task => task.dependsOn?.includes(id))) throw new RequestError('此任务还有关联的后续任务。', 409);
  state[collection] = state[collection].filter(item => item.id !== id);
  if (collection === 'tasks') recomputeLearning(state);
  rebuildPlan(state);
  recordActivity(state, `删除${collection === 'events' ? '日程' : '任务'}「${previous.title}」`, '已更新专注计划。', {
    undo: { kind: 'local', action: 'insert', collection, previous },
  });
}

export function undoLocal(state, undo) {
  if (undo.action === 'group') {
    for (const item of undo.items) undoLocal(state, item);
    return;
  }
  if (undo.action === 'profile') {
    if (JSON.stringify(state.profile) !== JSON.stringify(undo.expected)) throw new RequestError('规划偏好已发生后续修改，无法直接撤销。', 409);
    state.profile = undo.previous;
    rebuildPlan(state);
    return;
  }
  const { action, collection, previous, expected } = undo;
  const items = state[collection];
  const id = expected?.id ?? previous.id;
  const index = items.findIndex(item => item.id === id);
  if (action === 'insert') {
    if (index !== -1) throw new RequestError('记录已存在。', 409);
    items.unshift(previous);
  } else {
    if (index < 0 || JSON.stringify(items[index]) !== JSON.stringify(expected)) {
      throw new RequestError('这条记录已发生后续修改，无法直接撤销。', 409);
    }
    if (collection === 'goals' && state.tasks.some(task => task.goalId === id)) {
      throw new RequestError('仍有任务关联此目标，无法直接撤销。', 409);
    }
    if (action === 'remove' && collection === 'terms' && state.courses.some(course => course.termId === id)) throw new RequestError('还有课程关联到这个学期。', 409);
    if (action === 'remove' && collection === 'courses' && state.courseExceptions.some(item => item.courseId === id)) throw new RequestError('还有调课记录关联到这门课程。', 409);
    if (action === 'remove' && collection === 'tasks' && state.tasks.some(task => task.dependsOn?.includes(id))) throw new RequestError('还有任务依赖此项。', 409);
    if (action === 'remove') items.splice(index, 1);
    else items[index] = previous;
  }
  if (collection === 'tasks') {
    state.learning = state.learning.filter(item => item.taskId !== id || item.updatedAt !== expected?.updatedAt);
    recomputeLearning(state);
  }
  if (collection !== 'memories') rebuildPlan(state);
}

function normalizeProfile(previous, input) {
  const keys = ['name', 'timeZone', 'workStart', 'workEnd', 'weekdays', 'focusBlockMinutes', 'briefingTime', 'lunchStart', 'lunchEnd', 'preferredFocusStart', 'preferredFocusEnd',
    'eveningTime', 'weeklyTime', 'quietStart', 'quietEnd', 'silenceSchoolHolidays'];
  const profile = { ...previous, ...Object.fromEntries(keys.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]])) };
  profile.name = cleanText(profile.name, '姓名', 40);
  profile.timeZone = cleanText(profile.timeZone, '时区', 90);
  try { localParts(new Date(), profile.timeZone); } catch { throw new RequestError('请输入有效的 IANA 时区。'); }
  const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  for (const key of ['workStart', 'workEnd', 'briefingTime']) {
    if (!clockPattern.test(profile[key])) throw new RequestError('时间需使用 HH:mm 格式。');
  }
  if (profile.workStart >= profile.workEnd) throw new RequestError('工作结束时间需晚于开始时间。');
  for (const key of ['eveningTime', 'weeklyTime', 'quietStart', 'quietEnd']) {
    if (profile[key] && !clockPattern.test(profile[key])) throw new RequestError('提醒时间需使用 HH:mm 格式。');
  }
  if (Boolean(profile.quietStart) !== Boolean(profile.quietEnd)) throw new RequestError('勿扰时段需要开始和结束时间。');
  if (profile.silenceSchoolHolidays != null && typeof profile.silenceSchoolHolidays !== 'boolean') throw new RequestError('假期静默设置无效。');
  for (const [start, end] of [['lunchStart', 'lunchEnd'], ['preferredFocusStart', 'preferredFocusEnd']]) {
    if (!profile[start] && !profile[end]) continue;
    if (!clockPattern.test(profile[start]) || !clockPattern.test(profile[end]) || profile[start] >= profile[end]) {
      throw new RequestError('时间段需填写有效的开始和结束时间。');
    }
  }
  if (!Array.isArray(profile.weekdays) || !profile.weekdays.length) throw new RequestError('请选择至少一个工作日。');
  profile.weekdays = [...new Set(profile.weekdays.map(day => number(day, '工作日', 0, 6)))].sort();
  number(profile.focusBlockMinutes, '专注时段', 15, 180);
  return profile;
}

export function updateProfile(state, input) {
  const previous = state.profile;
  const expected = normalizeProfile(previous, input);
  state.profile = expected;
  if (JSON.stringify(previous) === JSON.stringify(expected)) return;
  recordActivity(state, '更新规划偏好', '工作时段、专注偏好及简报配置已应用。', {
    kind: 'plan', undo: { kind: 'local', action: 'profile', expected, previous },
  });
  rebuildPlan(state);
}

function seedSample(state, now) {
  const { timeZone } = state.profile;
  const today = localDay(now, timeZone);
  const at = (offset, clock) => asInstant(`${shiftDay(today, offset)}T${clock}`, timeZone, '示例日期');
  state.demo = true;
  state.goals = [
    { id: 'sample-goal-portfolio', title: '完成个人作品集', description: '整理项目案例并完成可分享的作品集。', targetAt: at(14, '18:00') },
    { id: 'sample-goal-learning', title: '建立稳定的学习节奏', description: '每周安排两次深度学习，记录关键知识点。', targetAt: at(24, '18:00') },
  ];
  state.tasks = [
    { id: 'sample-task-outline', title: '撰写作品集项目叙述', priority: 'high', estimateMinutes: 90, dueAt: at(2, '18:00'), goalId: state.goals[0].id, category: 'general' },
    { id: 'sample-task-review', title: '整理下周会议资料', priority: 'medium', estimateMinutes: 45, dueAt: at(4, '17:00'), goalId: null, category: 'general' },
    { id: 'sample-task-read', title: '复习机器学习课程笔记', priority: 'medium', estimateMinutes: 60, dueAt: at(6, '18:00'), goalId: state.goals[1].id, category: 'general' },
    { id: 'sample-task-admin', title: '检查每周预算和订阅', priority: 'low', estimateMinutes: 30, dueAt: at(7, '18:00'), goalId: null, category: 'general' },
    { id: 'sample-task-finish', title: '盘点可展示的项目案例', priority: 'medium', estimateMinutes: 45, dueAt: at(0, '18:00'), goalId: state.goals[0].id, status: 'done', category: 'general' },
  ].map(task => ({ status: 'todo', createdAt: now.toISOString(), updatedAt: now.toISOString(), ...task }));
  state.events = [
    { id: 'sample-event-checkin', title: '项目例会', start: at(0, '10:00'), end: at(0, '10:45'), source: 'demo' },
    { id: 'sample-event-study', title: '学习小组交流', start: at(0, '14:00'), end: at(0, '15:00'), source: 'demo' },
    { id: 'sample-event-week', title: '本周进展回顾', start: at(1, '13:30'), end: at(1, '14:15'), source: 'demo' },
  ];
  state.memories = [
    { id: 'sample-memory-focus', category: 'preference', text: '希望把需要深度专注的工作安排在上午。', createdAt: now.toISOString() },
    { id: 'sample-memory-habit', category: 'habit', text: '习惯每周回顾一次目标进展。', createdAt: now.toISOString() },
  ];
  state.profile.preferredFocusStart = '09:00';
  state.profile.preferredFocusEnd = '12:00';
  state.messages.push({ id: randomUUID(), role: 'assistant', createdAt: now.toISOString(), content: '你好，我可以帮你梳理任务、安排专注时间，以及推演临时变动对计划的影响。工作台已放入一组示例数据，方便你体验。' });
}

function initialState(env, now) {
  const state = {
    workspaceId: randomUUID(),
    profile: { name: '我', timeZone: env.AGENT_TIME_ZONE || 'America/Chicago', workStart: '09:00', workEnd: '18:00',
      weekdays: [1, 2, 3, 4, 5], focusBlockMinutes: 60, briefingTime: '08:30', eveningTime: '20:30', weeklyTime: '17:30', lunchStart: '12:00', lunchEnd: '13:00' },
    tasks: [], events: [], goals: [], memories: [], learning: [], activity: [], notices: [], approvals: [], messages: [], feedback: {},
    terms: [], courses: [], courseExceptions: [], recurringEvents: [], plan: null, jobs: {}, demo: false,
  };
  if (env.AGENT_SEED_DEMO !== 'false') seedSample(state, now);
  if (env.AGENT_MODE === 'demo') {
    seedAcademic(state, now);
    const earlier = new Date(now.valueOf() - 86400000).toISOString();
    const history = [
      ['sample-feedback-1', '回顾线性代数练习', 30, 45],
      ['sample-feedback-2', '整理实验报告资料', 40, 60],
    ];
    state.tasks.push(...history.map(([id, title, estimateMinutes, actualMinutes]) => ({ id, title, estimateMinutes, actualMinutes,
      status: 'done', priority: 'medium', category: 'general', createdAt: earlier, updatedAt: earlier, completedAt: earlier })));
    recomputeLearning(state);
  }
  rebuildPlan(state, { now });
  return state;
}

export function createStore(path, env = process.env, now = new Date()) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)');
  const read = db.prepare('SELECT payload FROM workspace WHERE id = 1');
  const write = db.prepare('UPDATE workspace SET payload = ? WHERE id = 1');
  if (!read.get()) db.prepare('INSERT OR IGNORE INTO workspace (id, payload) VALUES (1, ?)').run(JSON.stringify(initialState(env, now)));
  const get = () => JSON.parse(read.get().payload);
  const store = {
    get,
    reset() { const state = initialState(env, new Date()); write.run(JSON.stringify(state)); return state; },
    mutate(action) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous = read.get().payload;
        const state = JSON.parse(previous);
        const result = action(state);
        if (result?.then) throw new Error('Workspace mutations must be synchronous.');
        const next = JSON.stringify(state);
        if (next !== previous) write.run(next);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
  const schema = get();
  const academicCollections = ['terms', 'courses', 'courseExceptions', 'recurringEvents'];
  const upgradeLearning = Object.values(schema.feedback).some(strategy => !strategy.status);
  if (!schema.workspaceId || academicCollections.some(name => !schema[name]) || upgradeLearning) store.mutate(state => {
    state.workspaceId ??= randomUUID();
    for (const name of academicCollections) state[name] ??= [];
    if (upgradeLearning) { recomputeLearning(state); rebuildPlan(state, { now }); }
  });
  return store;
}

export function publicState(state, integrations, model) {
  const { workspaceId, jobs, feedback, activity, approvals, timeAgent, timeAgentReceipts,
    icloudCalendarPreferences, icloudPreferenceReceipts, ...view } = state;
  const events = calendarEventsForDisplay(state).map(({ banxingWorkspaceId, banxingTaskId, banxingBlockId, ...event }) => event);
  return {
    ...view, events, integrations, model, planningHorizonDays,
    learningStrategies: Object.entries(feedback).map(([category, strategy]) => ({ category, ...strategy })),
    profile: { ...view.profile, learnedFocusScale: feedback.general?.factor ?? 1,
      learnedSamples: Object.values(feedback).reduce((total, item) => total + item.samples, 0) },
    activity: activity.map(({ undo, ...item }) => ({ ...item, undoable: Boolean(undo) && !item.undone && item.status === 'done' })),
    approvals: approvals.map(({ action, ...item }) => item),
  };
}
