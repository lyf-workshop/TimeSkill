import { sha256Hex } from './sha256.mjs';

const DAY = 86_400_000;
const DEFAULT_ZONE = 'America/Chicago';
const courseTypes = ['major', 'public', 'elective', 'lab', 'exam', 'other'];
const repeatParities = ['all', 'odd', 'even'];
const formatters = new Map();

export class ScheduleError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ScheduleError';
    this.status = 400;
  }
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ScheduleError(`${label}需为对象。`);
  return value;
}

function text(value, label, maximum = 240, optional = false) {
  if (optional && value == null) return '';
  if (typeof value !== 'string' || value.length > maximum || (!optional && !value.trim())) {
    throw new ScheduleError(`${label}需为 ${maximum} 字以内的${optional ? '' : '非空'}文字。`);
  }
  return value.trim();
}

function enumValue(value, values, label) {
  if (!values.includes(value)) throw new ScheduleError(`${label}无效。`);
  return value;
}

function integer(value, minimum, maximum, label) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new ScheduleError(`${label}需为 ${minimum} 至 ${maximum} 之间的整数。`);
  }
  return value;
}

function array(value, label) {
  if (!Array.isArray(value)) throw new ScheduleError(`${label}需为数组。`);
  return value;
}

function dayNumber(value) {
  return Date.parse(`${value}T00:00:00.000Z`) / DAY;
}

function dayKey(number) {
  return new Date(number * DAY).toISOString().slice(0, 10);
}

function dateKey(value, label) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const number = dayNumber(value);
    if (Number.isFinite(number) && dayKey(number) === value) return value;
  }
  throw new ScheduleError(`${label}需为有效的 YYYY-MM-DD 日期。`);
}

function weekday(number) {
  return ((number + 4) % 7 + 7) % 7;
}

function clock(value, label, allowMidnight = false) {
  const parsed = typeof value === 'string' && /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
  if (parsed) {
    const hour = Number(parsed[1]);
    if (hour < 24 || (allowMidnight && hour === 24 && parsed[2] === '00')) return `${String(hour).padStart(2, '0')}:${parsed[2]}`;
  }
  throw new ScheduleError(`${label}需为有效的 HH:mm 时间。`);
}

function clocks(start, end, { overnight = false } = {}) {
  const startTime = clock(start, '开始时间');
  const endTime = clock(end, '结束时间', true);
  if (startTime === endTime || (!overnight && endTime < startTime)) {
    throw new ScheduleError(overnight ? '周期日程的开始和结束时间不能相同。' : '结束时间需晚于开始时间。');
  }
  return { startTime, endTime };
}

function formatter(zone) {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatters.get(zone);
}

function timeZone(value) {
  const zone = text(value, '时区', 90);
  try {
    if (/^[+-]/.test(zone)) throw new RangeError();
    return formatter(zone).resolvedOptions().timeZone;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ScheduleError('请输入有效的 IANA 时区。');
  }
}

function wallStamp(epoch, zone) {
  const parts = Object.fromEntries(formatter(zone).formatToParts(epoch).map(part => [part.type, part.value]));
  return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.000Z`);
}

function wallInstant(date, time, zone, advanceGap = false) {
  const wall = Date.parse(`${date}T${time}:00.000Z`);
  const offsets = new Set([-DAY, 0, DAY].map(delta => wallStamp(wall + delta, zone) - (wall + delta)));
  const matches = [...offsets].map(offset => {
    const epoch = wall - offset;
    return { epoch, shift: wallStamp(epoch, zone) - wall };
  }).filter(candidate => advanceGap ? candidate.shift >= 0 : candidate.shift === 0);
  matches.sort((a, b) => a.shift - b.shift || a.epoch - b.epoch);
  return matches[0]?.epoch ?? null;
}

function eventTime(date, startTime, endTime, zone, allDay = false) {
  const start = wallInstant(date, allDay ? '00:00' : startTime, zone, allDay);
  const overnight = allDay || endTime === '24:00' || endTime < startTime;
  const dateAtEnd = overnight ? dayKey(dayNumber(date) + 1) : date;
  const endClock = allDay || endTime === '24:00' ? '00:00' : endTime;
  const end = wallInstant(dateAtEnd, endClock, zone, allDay || endTime === '24:00');
  if (start == null || end == null || end <= start) return null;
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

function naturalKey(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

function stableId(prefix, existing, key) {
  if (existing != null) return text(existing, '记录 ID', 120);
  const digest = sha256Hex(JSON.stringify(key));
  return `${prefix}-${digest.slice(0, 32)}`;
}

function slotId(value) {
  return text(typeof value === 'number' && Number.isInteger(value) ? String(value) : value, '节次编号', 80);
}

function reminders(value, fallback) {
  if (value === undefined) return fallback;
  if (value === null) return null;
  return integer(value, 0, 10080, '提前提醒分钟数');
}

function normalizeHoliday(value) {
  const input = typeof value === 'string' ? { startDate: value } : object(value, '假期');
  const startDate = dateKey(input.startDate, '假期开始日期');
  const endDate = dateKey(input.endDate ?? startDate, '假期结束日期');
  if (endDate < startDate) throw new ScheduleError('假期结束日期不能早于开始日期。');
  return { startDate, endDate, label: text(input.label, '假期名称', 100, true) };
}

export function normalizeTerm(raw, { defaultTimeZone = DEFAULT_ZONE } = {}) {
  const input = object(raw, '学期');
  const name = text(input.name, '学期名称', 100);
  const startDate = dateKey(input.startDate, '学期起始日期');
  const endDate = dateKey(input.endDate, '学期结束日期');
  if (endDate < startDate) throw new ScheduleError('学期结束日期不能早于开始日期。');
  const start = dayNumber(startDate);
  const weekAnchor = input.weekAnchor ? dateKey(input.weekAnchor, '第一教学周起始日期') : dayKey(start - (weekday(start) + 6) % 7);
  if (weekAnchor > endDate) throw new ScheduleError('第一教学周不能晚于学期结束日期。');
  const zone = timeZone(input.timeZone || defaultTimeZone);
  const slots = array(input.slots ?? [], '节次').map((rawSlot, index) => {
    const slot = object(rawSlot, '节次');
    const id = slotId(slot.id ?? index + 1);
    const { startTime, endTime } = clocks(slot.start, slot.end);
    return { id, label: text(slot.label, '节次名称', 80, true) || `第${id}节`, start: startTime, end: endTime };
  }).sort((a, b) => a.start.localeCompare(b.start));
  if (new Set(slots.map(slot => slot.id)).size !== slots.length) throw new ScheduleError('同一学期的节次编号不能重复。');
  if (slots.some((slot, index) => index > 0 && slot.start < slots[index - 1].end)) throw new ScheduleError('同一学期的节次时间不能重叠。');
  const holidays = array(input.holidays ?? [], '假期').map(normalizeHoliday);
  return { id: stableId('term', input.id, [naturalKey(name), startDate, endDate, zone, weekAnchor]),
    name, startDate, endDate, timeZone: zone, weekAnchor, slots, holidays };
}

export function termWeek(term, date) {
  const key = dateKey(date, '教学日期');
  if (key < term.startDate || key > term.endDate || key < term.weekAnchor) return null;
  return Math.floor((dayNumber(key) - dayNumber(term.weekAnchor)) / 7) + 1;
}

function courseClocks(course, term) {
  if (!course.startSlotId) return { startTime: course.startTime, endTime: course.endTime };
  const first = term.slots.findIndex(slot => slot.id === course.startSlotId);
  const last = term.slots.findIndex(slot => slot.id === course.endSlotId);
  if (first < 0 || last < first) return null;
  return { startTime: term.slots[first].start, endTime: term.slots[last].end };
}

export function normalizeCourse(raw, term) {
  const input = object(raw, '课程');
  if (!term?.id || (input.termId != null && input.termId !== term.id)) throw new ScheduleError('课程需关联有效学期。');
  const title = text(input.title, '课程名称');
  const date = input.date ? dateKey(input.date, '单次课程日期') : null;
  if (date && !termWeek(term, date)) throw new ScheduleError('单次课程日期需在学期教学日期内。');
  const day = integer(input.weekday ?? (date ? weekday(dayNumber(date)) : undefined), 0, 6, '上课星期');
  if (date && weekday(dayNumber(date)) !== day) throw new ScheduleError('单次课程日期与上课星期不一致。');
  const type = enumValue(input.type ?? 'other', courseTypes, '课程类型');
  const parity = enumValue(input.parity ?? 'all', repeatParities, '单双周设置');
  const finalWeek = termWeek(term, term.endDate);
  const startWeek = integer(input.startWeek ?? 1, 1, finalWeek, '开始周次');
  const endWeek = integer(input.endWeek ?? finalWeek, startWeek, finalWeek, '结束周次');
  const weeks = [...new Set(array(input.weeks ?? [], '指定周次').map(value => integer(value, startWeek, endWeek, '指定周次')))].sort((a, b) => a - b);
  let timing;
  let resolved;
  if (input.startSlotId || input.endSlotId) {
    const startSlotId = slotId(input.startSlotId);
    timing = { startSlotId, endSlotId: slotId(input.endSlotId ?? startSlotId) };
    resolved = courseClocks(timing, term);
    if (!resolved) throw new ScheduleError('课程的开始和结束节次需在学期中按顺序设置。');
  } else {
    timing = clocks(input.startTime, input.endTime);
    resolved = timing;
  }
  const course = { termId: term.id, title, weekday: day, date, ...timing, type, parity, weeks, startWeek, endWeek,
    campus: text(input.campus, '校区', 160, true), location: text(input.location, '教室', 240, true),
    instructor: text(input.instructor, '教师', 160, true), notes: text(input.notes, '课程备注', 2000, true),
    reminderMinutes: reminders(input.reminderMinutes, 30) };
  const recurrence = date ? [date] : [day, parity, weeks, startWeek, endWeek];
  return { id: stableId('course', input.id, [term.id, naturalKey(title), resolved, recurrence]), ...course };
}

function matchesCourse(course, term, date, week = termWeek(term, date)) {
  if (!week || weekday(dayNumber(date)) !== course.weekday) return false;
  if (course.date) return course.date === date;
  if (week < course.startWeek || week > course.endWeek || (course.weeks.length && !course.weeks.includes(week))) return false;
  return course.parity === 'all' || week % 2 === Number(course.parity === 'odd');
}

export function normalizeCourseException(raw, course, term) {
  const input = object(raw, '课程例外');
  if (!course?.id || course.termId !== term?.id || (input.courseId != null && input.courseId !== course.id)) {
    throw new ScheduleError('调课、补课或停课需关联有效课程。');
  }
  const type = enumValue(input.type, ['move', 'cancel', 'add'], '课程例外类型');
  const date = dateKey(input.date, type === 'add' ? '补课日期' : '原课程日期');
  if (type !== 'add' && !matchesCourse(course, term, date)) throw new ScheduleError('该日没有匹配的原课程。');
  const exception = { courseId: course.id, date, type };
  if (type === 'move') exception.toDate = input.toDate ? dateKey(input.toDate, '调整后日期') : date;
  if (type !== 'cancel') {
    if (input.startTime || input.endTime) Object.assign(exception, clocks(input.startTime, input.endTime));
    for (const [field, label, size] of [['title', '课程名称', 240], ['campus', '校区', 160], ['location', '教室', 240],
      ['instructor', '教师', 160], ['notes', '课程备注', 2000]]) {
      if (Object.hasOwn(input, field)) exception[field] = text(input[field], label, size, field !== 'title');
    }
    if (Object.hasOwn(input, 'reminderMinutes')) exception.reminderMinutes = reminders(input.reminderMinutes, course.reminderMinutes);
  }
  const key = type === 'add' ? [course.id, date, type, exception.startTime, exception.endTime] : [course.id, date];
  return { id: stableId('exception', input.id, key), ...exception };
}

export function normalizeWeeklyEvent(raw, { defaultTimeZone = DEFAULT_ZONE } = {}) {
  const input = object(raw, '周期日程');
  const title = text(input.title, '日程名称');
  const startDate = dateKey(input.startDate, '重复起始日期');
  const endDate = input.endDate ? dateKey(input.endDate, '重复结束日期') : null;
  if (endDate && endDate < startDate) throw new ScheduleError('重复结束日期不能早于开始日期。');
  const weekdays = [...new Set(array(input.weekdays, '重复星期').map(value => integer(value, 0, 6, '重复星期')))].sort((a, b) => a - b);
  if (!weekdays.length) throw new ScheduleError('请选择至少一个重复星期。');
  const zone = timeZone(input.timeZone || defaultTimeZone);
  const allDay = input.allDay === true;
  const timing = allDay ? {} : clocks(input.startTime, input.endTime, { overnight: true });
  return { id: stableId('series', input.id, [naturalKey(title), startDate, endDate, weekdays, zone, allDay, timing]), title, startDate, endDate,
    weekdays, timeZone: zone, allDay, ...timing, fixed: input.fixed !== false, busy: input.busy !== false,
    location: text(input.location, '地点', 240, true), notes: text(input.notes, '日程备注', 2000, true),
    reminderMinutes: reminders(input.reminderMinutes, 30) };
}

function courseOccurrence(course, term, timing, original, date, exception) {
  const times = eventTime(date, exception?.startTime ?? timing.startTime, exception?.endTime ?? timing.endTime, term.timeZone);
  if (!times) return null;
  const occurrence = exception?.type === 'add' ? `add:${exception.id}` : original;
  return { id: `course:${course.id}:${occurrence}`, title: exception?.title ?? course.title, ...times,
    source: 'course', termId: term.id, courseId: course.id, courseType: course.type, teachingWeek: termWeek(term, original),
    allDay: false, fixed: true, busy: true, location: exception?.location ?? course.location, campus: exception?.campus ?? course.campus,
    instructor: exception?.instructor ?? course.instructor, notes: exception?.notes ?? course.notes,
    reminderMinutes: Object.hasOwn(exception ?? {}, 'reminderMinutes') ? exception.reminderMinutes : course.reminderMinutes,
    ...(exception && { exceptionId: exception.id, occurrenceDate: original }) };
}

function firstWeekday(start, day) {
  return start + (day - weekday(start) + 7) % 7;
}

function courseEvents(course, term, exceptions, from, to) {
  const timing = courseClocks(course, term);
  if (!timing) return [];
  const events = [];
  const overrides = new Map(exceptions.filter(entry => entry.type !== 'add').map(entry => [entry.date, entry]));
  const first = Math.max(from, dayNumber(term.startDate));
  const last = Math.min(to, dayNumber(term.endDate));
  for (let day = firstWeekday(first, course.weekday); day <= last; day += 7) {
    const date = dayKey(day);
    if (overrides.has(date) || !matchesCourse(course, term, date) ||
      term.holidays.some(holiday => holiday.startDate <= date && date <= holiday.endDate)) continue;
    const event = courseOccurrence(course, term, timing, date, date);
    if (event) events.push(event);
  }
  for (const entry of exceptions) {
    if (entry.type === 'cancel' || (entry.type === 'move' && (overrides.get(entry.date) !== entry || !matchesCourse(course, term, entry.date)))) continue;
    const date = entry.toDate ?? entry.date;
    const day = dayNumber(date);
    if (day < from || day > to) continue;
    const event = courseOccurrence(course, term, timing, entry.date, date, entry);
    if (event) events.push(event);
  }
  return events;
}

function weeklyEvents(series, from, to) {
  const { id, title, weekdays, allDay, timeZone: zone, startTime, endTime, fixed, busy, location, notes, reminderMinutes } = series;
  const crossesMidnight = !allDay && endTime < startTime;
  const first = Math.max(from - Number(crossesMidnight), dayNumber(series.startDate));
  const last = Math.min(to, series.endDate ? dayNumber(series.endDate) : Infinity);
  const events = [];
  for (const weekday of weekdays) {
    for (let day = firstWeekday(first, weekday); day <= last; day += 7) {
      const date = dayKey(day);
      const times = eventTime(date, startTime, endTime, zone, allDay);
      if (times) events.push({ id: `recurring:${id}:${date}`, title, ...times, source: 'recurring', seriesId: id,
        allDay, fixed, busy, location, notes, reminderMinutes });
    }
  }
  return events;
}

export function materializeSchedule({ terms = [], courses = [], exceptions = [], recurringEvents = [] } = {}, { startDate, endDate } = {}) {
  const from = dayNumber(dateKey(startDate, '查询起始日期'));
  const to = dayNumber(dateKey(endDate ?? startDate, '查询结束日期'));
  if (to < from) throw new ScheduleError('查询结束日期不能早于起始日期。');
  const termsById = new Map(terms.map(term => [term.id, term]));
  const exceptionsByCourse = new Map();
  for (const entry of exceptions) {
    const list = exceptionsByCourse.get(entry.courseId) ?? [];
    list.push(entry);
    exceptionsByCourse.set(entry.courseId, list);
  }
  const fixed = courses.flatMap(course => {
    const term = termsById.get(course.termId);
    return term ? courseEvents(course, term, exceptionsByCourse.get(course.id) ?? [], from, to) : [];
  });
  const recurring = recurringEvents.flatMap(series => weeklyEvents(series, from, to));
  const unique = new Map([...fixed, ...recurring].map(event => [event.id, event]));
  return [...unique.values()].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
