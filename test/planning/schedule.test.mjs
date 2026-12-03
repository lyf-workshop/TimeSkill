import assert from 'node:assert/strict';
import test from 'node:test';
import { materializeSchedule, normalizeCourse, normalizeCourseException, normalizeTerm, normalizeWeeklyEvent, ScheduleError, termWeek } from '../../src/server/schedule.mjs';

const slots = [{ id: 1, start: '9:00', end: '9:45' }, { id: 2, start: '09:55', end: '10:40' }];
const chinaTerm = overrides => normalizeTerm({ name: '秋季学期', startDate: '2026-09-02', endDate: '2026-10-12',
  timeZone: 'Asia/Shanghai', slots, ...overrides });
const range = { startDate: '2026-09-01', endDate: '2026-10-12' };

test('teaching weeks anchor to Monday and combine odd/even filters, selected weeks, and holidays', () => {
  const term = chinaTerm({ holidays: [{ startDate: '2026-09-15', endDate: '2026-09-17' }] });
  assert.equal(term.weekAnchor, '2026-08-31');
  assert.equal(termWeek(term, '2026-09-02'), 1);
  assert.equal(termWeek(term, '2026-09-07'), 2);
  assert.equal(termWeek(term, '2026-09-01'), null);
  const odd = normalizeCourse({ title: '专业课', weekday: 3, startSlotId: 1, endSlotId: 2, type: 'major',
    parity: 'odd', weeks: [5, 1, 3, 1], instructor: '陈老师', location: 'A302' }, term);
  const even = normalizeCourse({ title: '实验课', weekday: 3, startTime: '13:00', endTime: '14:00', type: 'lab', parity: 'even' }, term);
  const calendar = materializeSchedule({ terms: [term], courses: [odd, even] }, range);
  assert.deepEqual(calendar.map(event => [event.courseId, event.teachingWeek]), [[odd.id, 1], [even.id, 2], [even.id, 4], [odd.id, 5], [even.id, 6]]);
  assert.equal(calendar[0].start, '2026-09-02T01:00:00.000Z');
  assert.equal(calendar[0].end, '2026-09-02T02:40:00.000Z');
  assert.equal(calendar[0].instructor, '陈老师');
  assert.equal(calendar[0].location, 'A302');
  assert.equal(calendar[0].reminderMinutes, 30);
  assert(calendar.every(event => event.fixed && event.busy));
});

test('course identities reconcile direct clocks and slots across repeated imports', () => {
  const term = chinaTerm();
  const first = normalizeCourse({ title: '　ＣＳ   Lab ', weekday: 3, startSlotId: 1, endSlotId: 2, weeks: [3, 1] }, term);
  const repeated = normalizeCourse({ title: 'cs lab', weekday: 3, startTime: '09:00', endTime: '10:40', weeks: [1, 3], location: 'A302' }, term);
  assert.equal(first.id, repeated.id);
  const rows = materializeSchedule({ terms: [term], courses: [first, repeated] }, range);
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map(row => row.id)).size, 2);
});

test('reschedules preserve occurrence IDs and exceptions can override holidays', () => {
  const term = chinaTerm({ holidays: ['2026-09-16'] });
  const course = normalizeCourse({ title: '数据结构', weekday: 3, startSlotId: 1, location: 'A302' }, term);
  const moved = normalizeCourseException({ type: 'move', date: '2026-09-02', toDate: '2026-10-13', startTime: '15:00', endTime: '16:00',
    location: 'B304', reminderMinutes: 10 }, course, term);
  const cancelled = normalizeCourseException({ type: 'cancel', date: '2026-09-09' }, course, term);
  const added = normalizeCourseException({ type: 'add', date: '2026-09-16', startTime: '16:00', endTime: '17:00', reminderMinutes: null }, course, term);
  const academic = { terms: [term], courses: [course], exceptions: [moved, cancelled, added, added] };
  const september = materializeSchedule(academic, { startDate: '2026-09-01', endDate: '2026-09-17' });
  assert.equal(september.length, 1);
  assert.equal(september[0].start, '2026-09-16T08:00:00.000Z');
  assert.equal(september[0].reminderMinutes, null);
  const [october] = materializeSchedule(academic, { startDate: '2026-10-13' });
  assert.equal(october.id, `course:${course.id}:2026-09-02`);
  assert.equal(october.teachingWeek, 1);
  assert.equal(october.start, '2026-10-13T07:00:00.000Z');
  assert.equal(october.location, 'B304');
  assert.equal(october.reminderMinutes, 10);
});

test('weekly overnight and all-day events respect DST and include an ongoing previous-day event', () => {
  const options = { defaultTimeZone: 'America/Chicago' };
  const overnight = normalizeWeeklyEvent({ title: '值班', startDate: '2026-03-01', weekdays: [6], startTime: '23:00', endTime: '03:00' }, options);
  const allDay = normalizeWeeklyEvent({ title: '个人活动', startDate: '2026-03-01', weekdays: [0], allDay: true, busy: false }, options);
  const missing = normalizeWeeklyEvent({ title: '时钟转换中的时段', startDate: '2026-03-01', weekdays: [0], startTime: '02:15', endTime: '02:45' }, options);
  const events = materializeSchedule({ recurringEvents: [overnight, allDay, missing] }, { startDate: '2026-03-08' });
  assert.deepEqual(events.map(event => [event.id, event.start, event.end, event.allDay, event.busy]), [
    [`recurring:${overnight.id}:2026-03-07`, '2026-03-08T05:00:00.000Z', '2026-03-08T08:00:00.000Z', false, true],
    [`recurring:${allDay.id}:2026-03-08`, '2026-03-08T06:00:00.000Z', '2026-03-09T05:00:00.000Z', true, false],
  ]);
});

test('validation rejects invalid school configuration and supports a one-time exam', () => {
  assert.throws(() => chinaTerm({ timeZone: 'Not/A_Timezone' }), ScheduleError);
  assert.throws(() => chinaTerm({ slots: [...slots, { id: 3, start: '10:00', end: '11:00' }] }), /不能重叠/);
  const term = chinaTerm();
  assert.throws(() => normalizeCourse({ title: '未知节次', weekday: 2, startSlotId: 5 }, term), /开始和结束节次/);
  const exam = normalizeCourse({ title: '课程考试', type: 'exam', date: '2026-10-08', startTime: '09:00', endTime: '11:00' }, term);
  const examDays = materializeSchedule({ terms: [term], courses: [exam] }, range);
  assert.equal(examDays.length, 1);
  assert.equal(examDays[0].courseType, 'exam');
  assert.equal(examDays[0].start, '2026-10-08T01:00:00.000Z');
});
