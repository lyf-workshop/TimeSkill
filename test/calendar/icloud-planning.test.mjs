import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';

const icloud = 'icloud-calendar';
const google = 'google-calendar';
const icloudId = 'https://p01-caldav.icloud.com/123/calendars/study/';
const googleId = 'focus@example.test';
const operatorToken = 'mock-dual-calendar-operator-token-4010100';
const planner = { id: 'calendar-planner', token: 'mock-dual-calendar-planner-token-4010100',
  tools: ['sync_calendar', 'get_plan', 'get_agenda', 'publish_calendar_plan'] };
const observer = { id: 'calendar-observer', token: 'mock-dual-calendar-observer-token-4010100', tools: ['get_agenda'] };

test('iCloud sync, reviewed publication, and undo preserve Google availability', async t => {
  const lists = [];
  const writes = [];
  const undos = [];
  const remote = { [icloud]: new Map(), [google]: new Map() };
  const app = createApplication({
    env: {
      AGENT_SEED_DEMO: 'false', AGENT_TIME_ZONE: 'UTC', AGENT_WORKBENCH_TOKEN: operatorToken,
      AGENT_SKILL_CLIENTS: JSON.stringify([planner, observer]),
      ICLOUD_CALENDAR_USERNAME: 'icloud-test@example.test', ICLOUD_CALENDAR_APP_PASSWORD: 'mock-icloud-app-password',
      ICLOUD_CALENDAR_ID: 'Study', GOOGLE_CALENDAR_ACCESS_TOKEN: 'mock-google-token', GOOGLE_CALENDAR_ID: googleId,
    },
    file: ':memory:', startJobs: false,
    async call(name, args) {
      if (name === 'icloud_calendar_list' || name === 'google_calendar_list') {
        const provider = name === 'icloud_calendar_list' ? icloud : google;
        lists.push(provider);
        const items = [...remote[provider].values()].filter(event => event.start < args.end && event.end > args.start);
        return { data: { calendarId: provider === icloud ? icloudId : googleId, calendarName: 'Study', timeZone: 'UTC', canWrite: true, items } };
      }
      assert.equal(name, 'banxing_icloud_focus_publish');
      writes.push(args);
      const { eventId: id, calendarId, title, start, end, workspaceId, taskId, blockId } = args;
      const etag = '"icloud-event-1"';
      const data = { id, title, start, end, busy: true, allDay: false, etag,
        banxingWorkspaceId: workspaceId, banxingTaskId: taskId, banxingBlockId: blockId };
      remote[icloud].set(id, data);
      return { data, undo: { name: 'icloud_calendar_delete', args: { calendarId, eventId: id, etag } }, created: true };
    },
    async callUndo({ name, args }) {
      assert.equal(name, 'icloud_calendar_delete');
      assert.equal(args.calendarId, icloudId);
      assert.equal(remote[icloud].get(args.eventId).etag, args.etag);
      undos.push(args.eventId);
      remote[icloud].delete(args.eventId);
      return { data: { undone: true } };
    },
  });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = `http://127.0.0.1:${app.server.address().port}`;

  async function post(path, body, headers = {}) {
    const response = await fetch(origin + path, { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...headers }, signal: AbortSignal.timeout(4000) });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('Set-Cookie') };
  }
  const agentHeaders = { Authorization: `Bearer ${planner.token}` };
  const tool = (name, args, requestId, headers = agentHeaders) => post('/api/skill/v1', {
    tool: name, arguments: args, ...(requestId && { requestId }),
  }, headers);
  async function use(name, args = {}, requestId) {
    const response = await tool(name, args, requestId);
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.equal(response.data.clientId, planner.id);
    return response.data.result;
  }

  const session = await post('/api/workbench/session', { token: operatorToken });
  assert.equal(session.status, 200);
  const operator = { Cookie: session.cookie.split(';')[0] };
  assert.equal((await post('/api/tasks', { title: 'Prepare weekly portfolio', estimateMinutes: 180 }, operator)).status, 200);

  const [first, second] = (await use('get_plan')).blocks.items;
  const googleEvent = { id: 'same-provider-id', title: 'Google review', start: first.start, end: first.end, busy: true };
  const icloudEvent = { id: 'same-provider-id', title: 'iCloud appointment', start: second.start, end: second.end, busy: true };
  remote[google].set(googleEvent.id, googleEvent);
  remote[icloud].set(icloudEvent.id, icloudEvent);
  assert.equal((await use('sync_calendar', { provider: google })).calendarId, googleId);
  const sync = await use('sync_calendar', { provider: icloud });
  assert.equal(sync.provider, icloud);
  assert.equal(sync.calendarId, icloudId);
  assert.deepEqual(lists, [google, icloud]);
  const upcoming = (await use('get_plan')).blocks.items;
  assert(upcoming.every(block => [googleEvent, icloudEvent].every(event => block.start >= event.end || block.end <= event.start)));
  const selected = upcoming.find(block => Date.parse(block.start) > Date.now() + 60_000);
  assert(selected);

  const args = { provider: icloud, blockIds: [selected.id] };
  const requestId = 'icloud-reviewed-focus-plan';
  const proposed = await use('publish_calendar_plan', args, requestId);
  assert.equal(proposed.status, 'pending');
  assert.match(proposed.title, /iCloud/);
  assert.equal(writes.length, 0);
  const other = await tool('get_proposal_status', { approvalId: proposed.approvalId }, null, { Authorization: `Bearer ${observer.token}` });
  assert.equal(other.status, 404);
  const approvalPath = `/api/approvals/${proposed.approvalId}`;
  assert.equal((await post(approvalPath, { decision: 'approve' }, agentHeaders)).status, 401);

  const previousReads = lists.length;
  const approved = await post(approvalPath, { decision: 'approve' }, operator);
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert(lists.slice(previousReads).includes(icloud));
  assert.equal(writes.length, 1);
  const [{ eventId, ...written }] = writes;
  assert.deepEqual(written, { calendarId: icloudId, workspaceId: app.store.get().workspaceId, blockId: selected.id,
    taskId: selected.taskId, title: selected.title, start: selected.start, end: selected.end });
  const status = await use('get_proposal_status', { approvalId: proposed.approvalId });
  assert.equal(status.status, 'approved');
  assert.equal(status.publication.calendarId, icloudId);
  assert.equal((await use('publish_calendar_plan', args, requestId)).approvalId, proposed.approvalId);
  assert.equal(writes.length, 1);

  const agenda = await use('get_agenda', { startDate: googleEvent.start.slice(0, 10), days: 14 });
  assert.deepEqual(new Set(agenda.events.items.map(event => event.source)), new Set([google, icloud]));
  assert.equal(agenda.focusBlocks.items.filter(block => block.committed && block.start === selected.start && block.end === selected.end).length, 1);
  assert.equal(agenda.events.items.filter(event => event.start === selected.start && event.end === selected.end).length, 0);

  const undo = approved.data.state.activity.find(item => item.undoable && item.title.includes(selected.title));
  assert(undo);
  assert.equal((await post(`/api/activity/${undo.id}/undo`, {}, operator)).status, 200);
  assert.deepEqual(undos, [eventId]);
  await use('sync_calendar', { provider: icloud });
  const restored = (await use('get_plan')).blocks.items;
  assert(restored.every(block => !block.committed));
  assert(app.store.get().events.some(event => event.source === google && event.title === googleEvent.title));

  const draft = restored.find(block => Date.parse(block.start) > Date.now() + 60_000);
  assert(draft);
  const changed = await use('publish_calendar_plan', { provider: icloud, blockIds: [draft.id] }, 'icloud-changed-google-event');
  assert.equal(changed.status, 'pending');
  const newMeeting = { id: 'new-google-meeting', title: 'Google meeting added after review', start: draft.start, end: draft.end, busy: true };
  remote[google].set(newMeeting.id, newMeeting);
  const readsBeforeRefusal = lists.length;
  const refused = await post(`/api/approvals/${changed.approvalId}`, { decision: 'approve' }, operator);
  assert.equal(refused.status, 409, JSON.stringify(refused.data));
  assert.deepEqual(new Set(lists.slice(readsBeforeRefusal)), new Set([google, icloud]));
  assert.equal(writes.length, 1);
  assert((await use('get_plan')).blocks.items.every(block => block.start >= newMeeting.end || block.end <= newMeeting.start));
});
