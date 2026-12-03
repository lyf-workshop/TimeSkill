import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';

const calendarId = 'focus@example.test';
const workbenchToken = 'mock-calendar-workbench-access-token-100000';
const client = {
  id: 'time-planner',
  token: 'mock-calendar-skill-access-token-1000000',
  tools: ['sync_google_calendar', 'get_plan', 'get_agenda', 'publish_calendar_plan', 'timeagent_get_timetable', 'timeagent_find_free_time'],
};
const taskTitle = 'Prepare the research presentation';

async function fixture(t, { failAt } = {}) {
  const remote = new Map();
  const writes = [];
  const undos = [];
  let reads = 0;
  const app = createApplication({
    env: {
      AGENT_SEED_DEMO: 'false',
      AGENT_TIME_ZONE: 'UTC',
      AGENT_SKILL_CLIENTS: JSON.stringify([client]),
      AGENT_WORKBENCH_TOKEN: workbenchToken,
      GOOGLE_CALENDAR_ACCESS_TOKEN: 'mock-google-calendar-token',
      GOOGLE_CALENDAR_ID: calendarId,
    },
    file: ':memory:',
    startJobs: false,
    async call(name, args) {
      if (name === 'google_calendar_list') {
        reads += 1;
        const items = [...remote.values()].filter(event => event.start < args.end && event.end > args.start);
        return { data: { calendarId, timeZone: 'UTC', items } };
      }
      assert.equal(name, 'banxing_google_focus_publish');
      writes.push(args);
      if (writes.length === failAt) {
        throw Object.assign(new Error('Calendar denied the selected event.'), { httpStatus: 403, uncertain: false });
      }
      const { eventId: id, title, start, end, workspaceId, taskId, blockId } = args;
      if (remote.has(id)) throw Object.assign(new Error('Duplicate dispatch in fixture.'), { httpStatus: 409 });
      const etag = `"event-${writes.length}"`;
      const data = { id, title, start, end, allDay: false, busy: true, status: 'confirmed', etag,
        banxingWorkspaceId: workspaceId, banxingTaskId: taskId, banxingBlockId: blockId };
      remote.set(id, data);
      return { data, undo: { name: 'google_calendar_delete', args: { calendarId, eventId: id, etag } }, created: true };
    },
    async callUndo({ name, args }) {
      assert.equal(name, 'google_calendar_delete');
      assert.equal(args.calendarId, calendarId);
      assert.equal(remote.get(args.eventId)?.etag, args.etag);
      undos.push(args);
      remote.delete(args.eventId);
      return { data: { undone: true } };
    },
  });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = `http://127.0.0.1:${app.server.address().port}`;

  async function http(path, { body, headers } = {}) {
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('Set-Cookie') };
  }

  const skillHeaders = { Authorization: `Bearer ${client.token}` };
  async function skill(tool, args = {}, requestId) {
    const response = await http('/api/skill/v1', {
      headers: skillHeaders,
      body: { tool, arguments: args, ...(requestId && { requestId }) },
    });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.equal(response.data.clientId, client.id);
    return response.data.result;
  }

  const session = await http('/api/workbench/session', { body: { token: workbenchToken } });
  assert.equal(session.status, 200);
  assert.match(session.cookie, /HttpOnly/i);
  const operator = { Cookie: session.cookie.split(';')[0] };
  const task = await http('/api/tasks', { headers: operator, body: { title: taskTitle, estimateMinutes: 120 } });
  assert.equal(task.status, 200);
  return { http, skill, operator, skillHeaders, remote, writes, undos,
    workspaceId: app.store.get().workspaceId, readCount: () => reads };
}

test('empty days retain their slots while a successful in-range calendar read establishes snapshot coverage', async t => {
  const { skill } = await fixture(t);
  const date = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const window = { start: date(4), end: date(5) };
  const unknown = await skill('timeagent_find_free_time', { ...window, minutes: 120 });
  assert.equal(unknown.coverage.scope, 'unknown');
  assert(unknown.slots.length > 0);
  const before = await skill('timeagent_get_timetable', window);
  assert.equal(before.coverage.scope, 'unknown');
  assert.deepEqual(before.events, []);
  assert.equal((await skill('sync_google_calendar')).eventsSynced, 0);
  const verified = await skill('timeagent_find_free_time', { ...window, minutes: 120 });
  assert.equal(verified.coverage.scope, 'calendar-snapshot');
  assert(Number.isFinite(Date.parse(verified.coverage.syncedAt)));
  assert.deepEqual(verified.slots, unknown.slots);
  assert.equal((await skill('timeagent_get_timetable', window)).coverage.scope, 'calendar-snapshot');
  assert.equal((await skill('timeagent_get_timetable', { start: date(40), end: date(41) })).coverage.scope, 'unknown');
});

async function selectAroundExternalConflict({ remote, skill }) {
  const before = (await skill('get_plan')).blocks.items;
  assert(before.length >= 2);
  const first = before[0];
  const nextMorning = new Date(first.start);
  nextMorning.setUTCDate(nextMorning.getUTCDate() + 1);
  nextMorning.setUTCHours(9, 0, 0, 0);
  const existing = {
    id: 'outside-event',
    title: 'Existing external review',
    start: first.start,
    end: nextMorning.toISOString(),
    busy: true, allDay: false, status: 'confirmed',
    banxingWorkspaceId: 'another-workspace',
    banxingTaskId: first.taskId,
    banxingBlockId: 'another-workspace-block',
  };
  remote.set(existing.id, existing);
  const synced = await skill('sync_google_calendar');
  assert.equal(synced.calendarId, calendarId);
  assert.equal(synced.eventsSynced, 1);
  const selected = (await skill('get_plan')).blocks.items;
  assert.equal(selected.length, 2);
  assert(selected.every(block => block.start >= existing.end || block.end <= existing.start));
  assert(selected.every(block => !block.committed));
  return { selected, existing };
}

test('a Skill uses synced availability, stages a reviewed publication, and represents each committed block once', async (t) => {
  const f = await fixture(t);
  const { selected, existing } = await selectAroundExternalConflict(f);
  const args = { blockIds: selected.map(block => block.id) };
  const requestId = 'publish-reviewed-focus-plan';
  const proposed = await f.skill('publish_calendar_plan', args, requestId);
  assert.equal(proposed.status, 'pending');
  assert.equal(f.writes.length, 0);
  assert.equal((await f.http('/api/skill/v1', {
    headers: f.skillHeaders,
    body: { tool: 'banxing_google_focus_publish', arguments: {} },
  })).status, 403);
  const approvalPath = `/api/approvals/${proposed.approvalId}`;
  const forbidden = await f.http(approvalPath, { headers: f.skillHeaders, body: { decision: 'approve' } });
  assert.equal(forbidden.status, 401);
  assert.equal(f.writes.length, 0);

  const previousReads = f.readCount();
  const approved = await f.http(approvalPath, { headers: f.operator, body: { decision: 'approve' } });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert(f.readCount() > previousReads);
  assert.equal(f.writes.length, 2);
  for (const block of selected) {
    const published = f.writes.find(write => write.blockId === block.id);
    assert(published);
    assert.equal(published.calendarId, calendarId);
    assert.equal(published.workspaceId, f.workspaceId);
    assert.equal(published.taskId, block.taskId);
    assert.equal(published.start, block.start);
    assert.equal(published.end, block.end);
    assert.match(published.eventId, /^[0-9a-v]{5,1024}$/);
  }
  const replay = await f.skill('publish_calendar_plan', args, requestId);
  assert.equal(replay.approvalId, proposed.approvalId);
  assert.equal(replay.status, 'approved');
  assert.equal(f.writes.length, 2);
  const status = await f.skill('get_proposal_status', { approvalId: proposed.approvalId });
  assert.equal(status.status, 'approved');
  assert.equal(status.publication.calendarId, calendarId);
  assert.equal(status.publication.requested, 2);
  assert.equal(status.publication.published, 2);

  await f.skill('sync_google_calendar');
  const plan = (await f.skill('get_plan')).blocks.items;
  assert.equal(plan.length, 2);
  assert(plan.every(block => block.committed));
  const agenda = await f.skill('get_agenda', { startDate: existing.start.slice(0, 10), days: 14 });
  const agendaItems = [...agenda.events.items, ...agenda.focusBlocks.items];
  assert.equal(agendaItems.filter(item => item.title === existing.title).length, 1);
  for (const block of selected) {
    assert.equal(agendaItems.filter(item => item.start === block.start && item.end === block.end).length, 1);
    assert(plan.some(item => item.taskId === block.taskId && item.start === block.start && item.end === block.end));
  }
  assert.equal((await f.http(approvalPath, { headers: f.operator, body: { decision: 'approve' } })).status, 409);
  assert.equal(f.writes.length, 2);
});

test('approval rechecks the calendar and refuses a block that became busy after review', async (t) => {
  const f = await fixture(t);
  const { selected } = await selectAroundExternalConflict(f);
  const [block] = selected;
  const proposed = await f.skill('publish_calendar_plan', { blockIds: [block.id] }, 'now-busy-focus-slot');
  f.remote.set('new-meeting', {
    id: 'new-meeting', title: 'New meeting', start: block.start, end: block.end, allDay: false, busy: true,
  });
  const rejected = await f.http(`/api/approvals/${proposed.approvalId}`, { headers: f.operator, body: { decision: 'approve' } });
  assert.equal(rejected.status, 409);
  assert.equal(f.writes.length, 0);
  const revised = (await f.skill('get_plan')).blocks.items;
  assert.equal(revised.length, 2);
  assert(revised.every(item => item.start >= block.end || item.end <= block.start));
  const agenda = await f.skill('get_agenda', { startDate: block.start.slice(0, 10) });
  assert(agenda.events.items.some(item => item.title === 'New meeting' && item.start === block.start));
});

test('a partial calendar publication preserves the confirmed event and only that event can be undone', async (t) => {
  const f = await fixture(t, { failAt: 2 });
  const { selected } = await selectAroundExternalConflict(f);
  const args = { blockIds: selected.map(block => block.id) };
  const requestId = 'partial-research-calendar-publish';
  const proposed = await f.skill('publish_calendar_plan', args, requestId);
  const approved = await f.http(`/api/approvals/${proposed.approvalId}`, { headers: f.operator, body: { decision: 'approve' } });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(f.writes.length, 2);
  assert(f.remote.has(f.writes[0].eventId));
  assert(!f.remote.has(f.writes[1].eventId));
  const status = await f.skill('get_proposal_status', { approvalId: proposed.approvalId });
  assert.equal(status.status, 'partial');
  assert.deepEqual(status.publication, { calendarId, requested: 2, published: 1 });
  assert.equal((await f.skill('publish_calendar_plan', args, requestId)).status, 'partial');
  assert.equal(f.writes.length, 2);

  const undo = approved.data.state.activity.find(item => item.undoable && item.kind === 'tool');
  assert(undo);
  const undone = await f.http(`/api/activity/${undo.id}/undo`, { headers: f.operator, body: {} });
  assert.equal(undone.status, 200, JSON.stringify(undone.data));
  assert.deepEqual(f.undos.map(entry => entry.eventId), [f.writes[0].eventId]);
  assert(!f.remote.has(f.writes[0].eventId));
  await f.skill('sync_google_calendar');
  assert((await f.skill('get_plan')).blocks.items.every(block => !block.committed));
});
