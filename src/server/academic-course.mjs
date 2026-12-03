import { normalizeCourse, ScheduleError } from './schedule.mjs';

export const defaultSlots = [
  ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
  ['13:30', '14:15'], ['14:25', '15:10'], ['15:30', '16:15'], ['16:25', '17:10'], ['19:00', '19:45'], ['19:55', '20:40'],
].map(([start, end], index) => ({ id: `slot-${index + 1}`, label: `第 ${index + 1} 节`, start, end }));

export function normalizeImportedCourse(raw, term) {
  const slotAt = (id, index) => id || term.slots[Number(index) - 1]?.id;
  const courseTypes = { 专业课: 'major', 公共课: 'public', 选修课: 'elective', 实验课: 'lab', 考试: 'exam' };
  const weekday = Number(raw.weekday);
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new ScheduleError(`请确认「${raw.title || '课程'}」的星期。`);
  return normalizeCourse({
    termId: term.id, title: raw.title, weekday: weekday % 7,
    startSlotId: slotAt(raw.startSlotId, raw.startSlot), endSlotId: slotAt(raw.endSlotId, raw.endSlot ?? raw.startSlot),
    startTime: raw.startTime, endTime: raw.endTime, parity: raw.parity ?? 'all', weeks: raw.weeks?.length ? raw.weeks : undefined,
    type: courseTypes[raw.category] || raw.type || 'other', instructor: raw.instructor ?? raw.teacher,
    location: raw.location, campus: raw.campus, notes: raw.notes, reminderMinutes: raw.reminderMinutes ?? 30,
  }, term);
}
