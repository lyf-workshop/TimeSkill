import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { readTimeAgent } from '../../src/server/timeagent-service.mjs';
import { shiftDay } from '../../src/server/workspace.mjs';

test('a reviewed class publication shows once, keeps its metadata, and leaves the local course after undo', async t => {
  const calendarId = 'https://p01-caldav.icloud.com/100/calendars/LifePilot/';
  const remote = new Map();
  const writes = [];
  const app = createApplication({ file: ':memory:', startJobs: false,
    env: { AGENT_SEED_DEMO: 'false', AGENT_TIME_ZONE: 'UTC', ICLOUD_CALENDAR_USERNAME: 'fixture@example.test',
      ICLOUD_CALENDAR_APP_PASSWORD: 'fixture-only-password', ICLOUD_CALENDAR_ID: 'LifePilot' },
    async call(name, args) {
      if (name === 'icloud_calendar_list') return { data: { calendarId, calendarName: 'LifePilot', items: [...remote.values()], timeZone: 'UTC' } };
      assert.equal(name, 'banxing_icloud_focus_publish');
      writes.push(args);
      const event = { id: args.eventId, title: args.title, start: args.start, end: args.end, busy: true,
        banxingWorkspaceId: args.workspaceId, banxingTaskId: args.taskId, banxingBlockId: args.blockId };
      remote.set(event.id, event);
      return { data: event, created: true, undo: { name: 'icloud_calendar_delete', args: { calendarId, eventId: event.id, etag: '"fixture"' } } };
    },
    async callUndo({ name, args }) { assert.equal(name, 'icloud_calendar_delete'); remote.delete(args.eventId); },
  });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const root = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, data = {}) => {
    const response = await fetch(root + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const today = new Date().toISOString().slice(0, 10);
  const date = shiftDay(today, 2);
  const { state: withTerm } = await post('/api/terms', { name: '考试周', startDate: today, endDate: shiftDay(today, 14) });
  const { state: withCourse } = await post('/api/courses', { termId: withTerm.terms[0].id, title: '课程考试', date,
    startTime: '13:00', endTime: '14:30', type: 'exam', location: '教学楼 A101', notes: '携带学生证', reminderMinutes: 30 });
  const classEvent = withCourse.events.find(event => event.source === 'course');
  assert(classEvent);
  await post('/api/integrations/icloud-calendar/sync');
  const { proposal } = await post('/api/calendar/publish-courses', { provider: 'icloud-calendar', eventIds: [classEvent.id] });
  assert.equal(proposal.status, 'pending');
  assert.equal(writes.length, 0);
  const { state } = await post(`/api/approvals/${proposal.approvalId}`, { decision: 'approve' });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].location, '教学楼 A101');
  assert.equal(writes[0].notes, '携带学生证');
  assert.equal(writes[0].reminderMinutes, 30);
  assert.equal(state.events.filter(event => event.title === classEvent.title).length, 1);
  assert.deepEqual(state.events.find(event => event.id === classEvent.id).publishedTo, ['icloud-calendar']);
  const projected = readTimeAgent(app.store.get());
  const [course] = projected.events.filter(event => event.title === classEvent.title);
  assert.equal(projected.events.filter(event => event.title === classEvent.title).length, 1);
  assert.deepEqual(new Set(course.calendarIds), new Set(['local', projected.calendars.find(book => book.provider === 'icloud-calendar').id]));
  assert.equal(state.plan.conflicts.length, 0);
  const undo = state.activity.find(item => item.title.includes('发布课程') && item.undoable);
  assert(undo);
  const { state: restored } = await post(`/api/activity/${undo.id}/undo`);
  assert.deepEqual(restored.events.filter(event => event.title === classEvent.title).map(event => event.source), ['course']);
  assert.equal(remote.size, 0);
});
