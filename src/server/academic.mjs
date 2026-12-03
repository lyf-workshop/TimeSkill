import { createHash } from 'node:crypto';
import { materializeSchedule, normalizeCourse, normalizeCourseException, normalizeTerm, normalizeWeeklyEvent, ScheduleError } from './schedule.mjs';
import { defaultSlots, normalizeImportedCourse } from './academic-course.mjs';
import { asInstant, cleanText, executeLocal, findItem, localDay, rebuildPlan, recomputeLearning, recordActivity, RequestError, shiftDay } from './workspace.mjs';

export { defaultSlots };

const entries = {
  terms: { label: '学期', normalize: (state, input) => normalizeTerm({ slots: defaultSlots, ...input }, { defaultTimeZone: state.profile.timeZone }) },
  courses: { label: '课程', normalize: (state, input) => normalizeCourse(input, findItem(state.terms, input.termId, '学期')) },
  courseExceptions: { label: '课程调整', normalize: (state, input) => {
    const course = findItem(state.courses, input.courseId, '课程');
    return normalizeCourseException(input, course, findItem(state.terms, course.termId, '学期'));
  } },
  recurringEvents: { label: '重复日程', normalize: (state, input) => normalizeWeeklyEvent(input, { defaultTimeZone: state.profile.timeZone }) },
};

function normalize(entry, state, input) {
  try { return entry.normalize(state, input); }
  catch (error) { if (error instanceof ScheduleError) throw new RequestError(error.message); throw error; }
}

export function academicEvents(state, startDate, endDate) {
  const { terms = [], courses = [], courseExceptions: exceptions = [], recurringEvents = [] } = state;
  return materializeSchedule({ terms, courses, exceptions, recurringEvents }, { startDate, endDate });
}

function entryTitle(entry, value) {
  return value.name || value.title || `${entry.label} ${value.date}`;
}

export function previewAcademic(state, collection, input) {
  return normalize(entries[collection], state, input);
}

export function saveAcademic(state, collection, input, id = null) {
  const entry = entries[collection];
  const previous = id ? findItem(state[collection], id, entry.label) : null;
  const { id: suppliedId, ...fields } = input;
  const value = normalize(entry, state, previous ? { ...previous, ...fields, id } : fields);
  if (!previous && state[collection].some(item => item.id === value.id)) return { data: value, skipped: true };
  if (collection === 'terms' && previous) {
    for (const course of state.courses.filter(item => item.termId === id)) {
      try { normalizeCourse(course, value); }
      catch (error) { if (error instanceof ScheduleError) throw new RequestError(`「${course.title}」与修改后的学期不兼容。${error.message}`, 409); throw error; }
    }
  }
  if (previous) state[collection] = state[collection].map(item => item.id === id ? value : item);
  else state[collection].push(value);
  const undo = previous
    ? { kind: 'local', action: 'restore', collection, expected: value, previous }
    : { kind: 'local', action: 'remove', collection, expected: value };
  return { data: value, title: `${previous ? '调整' : '添加'}${entry.label}「${entryTitle(entry, value)}」`, undo };
}

export function deleteAcademic(state, collection, id) {
  const entry = entries[collection];
  const previous = findItem(state[collection], id, entry.label);
  if (collection === 'terms' && state.courses.some(course => course.termId === id)) throw new RequestError('此学期还有关联课程。', 409);
  const exceptions = collection === 'courses' ? state.courseExceptions.filter(item => item.courseId === id) : [];
  state[collection] = state[collection].filter(item => item.id !== id);
  if (exceptions.length) state.courseExceptions = state.courseExceptions.filter(item => item.courseId !== id);
  let undo = { kind: 'local', action: 'insert', collection, previous };
  if (exceptions.length) undo = { kind: 'local', action: 'group', items: [undo,
    ...exceptions.map(exception => ({ kind: 'local', action: 'insert', collection: 'courseExceptions', previous: exception }))] };
  return { title: `删除${entry.label}「${entryTitle(entry, previous)}」`, undo };
}

export function recordAcademic(state, result) {
  if (result.skipped) return;
  rebuildPlan(state);
  recordActivity(state, result.title, '日历和专注计划已更新。', { undo: result.undo });
}

export function previewIntake(state, input) {
  const kind = input.kind;
  if (!['schedule', 'notice'].includes(kind)) throw new RequestError('请选择课表或待办导入。');
  const raw = kind === 'schedule' ? input.courses : input.tasks;
  if (!Array.isArray(raw) || !raw.length || raw.length > 80 || raw.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw new RequestError('每次确认导入 1 至 80 条有效记录。');
  }
  const term = kind === 'schedule' ? findItem(state.terms, input.termId, '学期') : null;
  const seen = new Set((kind === 'schedule' ? state.courses.map(item => item.id) : state.tasks.map(item => item.importKey)).filter(Boolean));
  const items = [];
  let skipped = 0;
  for (const rawItem of raw) {
    let item;
    if (kind === 'schedule') {
      try { item = normalizeImportedCourse(rawItem, term); }
      catch (error) { if (error instanceof ScheduleError) throw new RequestError(error.message); throw error; }
    } else {
      const title = cleanText(rawItem.title, '待办名称');
      const dueAt = rawItem.dueAt ? asInstant(rawItem.dueAt, state.profile.timeZone, '截止时间', true) : null;
      const importKey = createHash('sha256').update(JSON.stringify([title.toLowerCase(), dueAt])).digest('hex');
      item = { title, dueAt, importKey, estimateMinutes: rawItem.estimateMinutes, priority: rawItem.priority,
        requirements: rawItem.requirements, materials: rawItem.materials, location: rawItem.location, category: 'notice' };
    }
    const key = item.id ?? item.importKey;
    if (seen.has(key)) skipped++;
    else { seen.add(key); items.push(item); }
  }
  return { kind, items, skipped };
}

export function applyIntake(state, input, { record = true } = {}) {
  const { kind, items, skipped } = previewIntake(state, input);
  const undoItems = [];
  if (kind === 'schedule') {
    state.courses.push(...items);
    undoItems.push(...items.map(expected => ({ action: 'remove', collection: 'courses', expected })));
  } else {
    for (const item of items) {
      const result = executeLocal(state, 'create_task', item, { batch: true });
      undoItems.push(result.undo);
    }
    recomputeLearning(state);
  }
  const title = kind === 'schedule' ? '导入课表' : '导入通知待办';
  const undo = items.length ? { kind: 'local', action: 'group', items: undoItems } : null;
  if (items.length) {
    rebuildPlan(state);
    if (record) recordActivity(state, title, `已导入 ${items.length} 条，合并重复记录 ${skipped} 条。`, { undo });
  }
  return { imported: items.length, skipped, title, undo };
}

export function seedAcademic(state, now) {
  const day = localDay(now, state.profile.timeZone);
  const monday = shiftDay(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
  const term = normalize(entries.terms, state, { name: '示例学期', startDate: monday, endDate: shiftDay(monday, 111) });
  state.terms.push(term);
  const courses = [
    { title: '数据结构', weekday: 1, startSlotId: 'slot-3', endSlotId: 'slot-4', type: 'major', instructor: '林老师', location: '教学楼 302' },
    { title: '计算机系统实验', weekday: 3, startSlotId: 'slot-5', endSlotId: 'slot-6', type: 'lab', parity: 'odd', location: '实验楼 204' },
  ];
  state.courses.push(...courses.map(course => normalize(entries.courses, state, { ...course, termId: term.id })));
  state.recurringEvents.push(normalize(entries.recurringEvents, state, { title: '每周值班', startDate: monday,
    weekdays: [5], startTime: '15:30', endTime: '17:00', location: '学生事务中心', reminderMinutes: 30 }));
}
