import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { callIntegrationUndo } from '../../src/server/integrations.mjs';
import { icloudAccountId } from '../../src/server/icloud-preferences.mjs';
import { ordinaryEventFixture, ics, vevent } from '../fixtures/icloud-caldav.mjs';

test('chat decides its own iCloud proposals and the local workbench can undo all three ordinary operations', async t => {
  const dav = ordinaryEventFixture();
  const calendarId = dav.calendars.lab;
  const accountId = icloudAccountId(dav.env);
  const operator = 'operator-for-local-confirmation-test';
  const owner = 'first-client-for-local-confirmation-test';
  const other = 'other-client-for-local-confirmation-test';
  const limited = 'no-confirm-permission-in-this-client';
  const confirmation = 'confirm_icloud_event_proposal';
  const create = 'icloud_calendar_create', update = 'icloud_calendar_update', remove = 'icloud_calendar_delete_event';
  const tools = [create, update, remove, confirmation, 'create_task'];
  const bindings = { 'icloud-calendar': 'test-connection-version-1' };
  const app = createApplication({ file: ':memory:', mode: 'personal', startJobs: false,
    env: { ...dav.env, AGENT_SEED_DEMO: 'false', AGENT_WORKBENCH_TOKEN: operator, AGENT_MANAGED_CALENDAR_BINDINGS: bindings,
      AGENT_SKILL_CLIENTS: JSON.stringify([{ id: 'owner', token: owner, tools }, { id: 'other', token: other, tools },
        { id: 'limited', token: limited, tools: [create] }]) },
    call: dav.call, callUndo: instruction => callIntegrationUndo(instruction, dav),
  });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const session = await fetch(origin + '/api/workbench/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: operator }) });
  const cookie = { Cookie: session.headers.get('set-cookie').split(';')[0] };
  const secret = 'PRIVATE-ICS-MARKER';
  async function request(path, headers, body) {
    const response = await fetch(origin + path, { headers: { ...headers, 'Content-Type': 'application/json' },
      ...(body && { method: 'POST', body: JSON.stringify(body) }) });
    const text = await response.text();
    assert(!text.includes('originalIcs') && !text.includes(secret), 'Private undo data must stay on the server');
    return { status: response.status, data: JSON.parse(text) };
  }
  const skill = (tool, args, requestId, token = owner) => request('/api/skill/v1', { Authorization: 'Bearer ' + token },
    { tool, arguments: args, requestId });
  async function stage(tool, args, key) {
    const response = await skill(tool, args, key);
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.equal(response.data.result.status, 'pending');
    return response.data.result;
  }
  const confirm = (proposal, decision, key, token) => skill(confirmation, { approvalId: proposal.approvalId, decision }, key, token);
  const status = async proposal => (await skill('get_proposal_status', { approvalId: proposal.approvalId })).data.result;
  const workbench = (proposal, decision) => request('/api/approvals/' + proposal.approvalId, cookie, { decision });
  const mutations = () => dav.requests.filter(req => ['PUT','DELETE'].includes(req.method)).length;
  async function undo(proposal, expectedStatus = 200) {
    const approvals = (await request('/api/timeagent/approvals', cookie)).data;
    const activity = approvals.activities.find(entry => entry.approvalId === proposal.approvalId && entry.undoable);
    assert(activity);
    const response = await request('/api/activity/' + activity.id + '/undo', cookie, {});
    assert.equal(response.status, expectedStatus, JSON.stringify(response.data.error));
    return activity.id;
  }

  const dates = { start: '2031-02-11T10:00:00+08:00', end: '2031-02-11T11:00:00+08:00' };
  const fields = { accountId, calendarId, title: '研究讨论', ...dates };
  const first = await stage(create, fields, 'creation');
  assert.deepEqual(first.preview, { calendarId, calendarName: '实验室', title: fields.title, ...dates });
  assert.equal((await confirm(first, 'approve', 'foreign-proposal', other)).status, 404);
  assert.equal((await confirm(first, 'approve', 'missing-permission', limited)).status, 403);
  const local = await stage('create_task', { title: 'Local task' }, 'local-task');
  assert.equal((await confirm(local, 'approve', 'wrong-type')).status, 404);
  bindings['icloud-calendar'] = 'different-connection';
  assert.equal((await confirm(first, 'approve', 'wrong-binding')).status, 409);
  bindings['icloud-calendar'] = 'test-connection-version-1';
  assert.equal(mutations(), 0);

  // This proposal has the persisted shape from before structured previews and calendar bindings.
  app.store.mutate(state => { const action = state.approvals.find(a => a.id === first.approvalId).action;
    delete action.preview; delete action.calendarBinding; });
  assert.deepEqual((await status(first)).preview, first.preview);
  const createResults = await Promise.all([confirm(first, 'approve', 'confirm-create'), workbench(first, 'approve')]);
  assert.equal(createResults[0].status, 200);
  assert([200,409].includes(createResults[1].status));
  const created = (await status(first)).readback;
  assert.equal(created.title, fields.title);
  assert.equal(mutations(), 1);
  assert.equal((await confirm(first, 'approve', 'confirm-create')).data.result.readback.uid, created.uid);
  assert.equal((await confirm(first, 'reject', 'confirm-create')).status, 409);
  bindings['icloud-calendar'] = 'wrong-during-undo';
  await undo(first, 409);
  bindings['icloud-calendar'] = 'test-connection-version-1';
  await undo(first);
  assert.equal(dav.resources.size, 0);

  const rejected = await stage(create, fields, 'rejected-proposal');
  assert.equal((await confirm(rejected, 'approve', 'confirm-create')).status, 409);
  assert.equal((await confirm(rejected, 'reject', 'chat-reject')).data.result.status, 'rejected');
  assert.equal((await confirm(rejected, 'reject', 'chat-reject')).data.result.status, 'rejected');
  assert.equal((await workbench(rejected, 'approve')).status, 409);
  assert.equal(dav.resources.size, 0);

  const resourceId = 'old-note.ics', uid = 'original-ordinary-uid';
  const address = calendarId + resourceId;
  const original = ics(...vevent('UID:' + uid, 'SUMMARY:外部讨论', 'DTSTART:20310211T020000Z', 'DTEND:20310211T030000Z',
    'X-PRIVATE-DETAIL:' + secret));
  dav.resources.set(address, { body: original, etag: '"before-edit"' });
  const identity = () => ({ accountId, calendarId, resourceId, uid, etag: dav.resources.get(address).etag });
  const edit = await stage(update, { ...identity(), start: '2031-02-11T13:00:00+08:00', end: '2031-02-11T14:00:00+08:00' }, 'edit');
  assert.equal(edit.preview.title, '外部讨论');
  assert.equal((await confirm(edit, 'approve', 'confirmed-edit')).data.result.status, 'approved');
  assert.notEqual(dav.resources.get(address).body, original);
  await request('/api/state', cookie);
  await request('/api/timeagent/state', cookie);
  await undo(edit);
  assert.equal(dav.resources.get(address).body, original);
  const deletion = await stage(remove, identity(), 'delete');
  assert.equal((await confirm(deletion, 'approve', 'confirmed-delete')).data.result.readback.deleted, true);
  assert(!dav.resources.has(address));
  const last = await undo(deletion);
  assert.equal(dav.resources.get(address).body, original);
  assert.equal((await request('/api/activity/' + last + '/undo', cookie, {})).status, 409);
});
