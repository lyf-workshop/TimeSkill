import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { decideApproval, undoActivity } from '../../src/server/agent.mjs';
import { externalPlanning } from '../../src/server/external-planning.mjs';
import { createApplication } from '../../src/server/index.mjs';
import { callIntegration, callIntegrationUndo } from '../../src/server/integrations.mjs';
import { createStore } from '../../src/server/workspace.mjs';
import { ordinaryEventFixture } from '../fixtures/icloud-caldav.mjs';

function harness(t) {
  const apple = ordinaryEventFixture();
  const env = { ...apple.env, FEISHU_USER_ACCESS_TOKEN: 'test-feishu', GOOGLE_CALENDAR_ACCESS_TOKEN: 'test-calendar',
    GOOGLE_TASKS_ACCESS_TOKEN: 'test-tasks', AGENT_SEED_DEMO: 'false', GOOGLE_CALENDAR_ID: 'study' };
  const store = createStore(':memory:', env);
  t.after(() => store.close());
  const due = new Date(Date.now() + 5 * 86400000).toISOString();
  const task = { guid: 'source-17', summary: '核对实验记录', due: { timestamp: String(Date.parse(due)) }, completed_at: '0' };
  const meetings = [], requests = [];
  const network = async (raw, options) => {
    const url = new URL(raw);
    requests.push({ host: url.host, method: options.method });
    if (url.host === 'open.feishu.cn') {
      assert.equal(options.method, 'GET');
      return Response.json({ code: 0, data: { items: [task, { ...task, guid: 'done', completed_at: '1' }] } });
    }
    if (url.host === 'tasks.googleapis.com') {
      assert.equal(options.method, 'GET');
      return Response.json({ items: [{ id: 'g1', title: 'Google 任务', due, status: 'needsAction' },
        { id: 'g2', title: '已经完成', status: 'completed' }] });
    }
    if (url.host === 'www.googleapis.com') {
      if (options.method === 'DELETE') {
        const index = meetings.findIndex(event => url.pathname.endsWith('/events/' + event.id));
        assert.notEqual(index,-1);
        meetings.splice(index,1);
        return new Response(null,{status:204});
      }
      assert.equal(url.pathname,'/calendar/v3/calendars/study/events');
      if (options.method === 'GET') return Response.json({ items: meetings, timeZone: 'Asia/Shanghai' });
      assert.equal(options.method, 'POST');
      const event = { ...JSON.parse(options.body), id: 'evt' + meetings.length, etag: '"v1"' };
      meetings.push(event);
      return Response.json(event);
    }
    return apple.fetch(raw,options);
  };
  const call = (name,args) => callIntegration(name,args,{ env, fetch: network });
  const undo = instruction => callIntegrationUndo(instruction,{env, fetch:network});
  const run = (operation, input = {}) => externalPlanning(store,env,call,{ operation, ...input });
  const input = { provider: 'feishu', taskId: task.guid, target:'local', minutes:30 };
  async function choose(extra = {}) {
    const args = { ...input, ...extra };
    const result = await run('slots',args);
    assert(result.slots.length);
    return { ...args, start: result.slots[0].start };
  }
  return { env, store, task, meetings, requests, call, undo, run, input, choose, apple };
}

test('the private operator chooses a real source task, previews, confirms and retries without changing its status', async t => {
  const h = harness(t);
  const tasks = (await h.run('tasks',{ provider: 'feishu' })).tasks;
  assert.deepEqual(tasks.map(task => task.id), ['source-17']);
  assert.equal(tasks[0].due, new Date(Number(h.task.due.timestamp)).toISOString());
  const selected = await h.choose();
  const [a,b] = await Promise.all([h.run('prepare',selected),h.run('prepare',selected)]);
  assert.equal(a.approvalId,b.approvalId);
  assert.equal(a.status,'pending');
  assert.equal(h.store.get().events.length,0);
  assert.match(a.detail,/飞书任务/);
  const approve = { approvalId:a.approvalId, decision:'approve' };
  const result = await h.run('decide',approve);
  assert.equal(result.status,'approved');
  assert.equal(result.readback.eventId,h.store.get().events[0].id);
  assert.equal((await h.run('prepare',selected)).approvalId,a.approvalId);
  assert.equal((await h.run('decide',approve)).status,'approved');
  assert.equal(h.store.get().events.length,1);
  assert.equal(h.task.completed_at,'0');
  assert(h.requests.every(req => req.method === 'GET'));
});

test('approval from the ordinary review screen rechecks source, deadline and new personal calendar conflicts', async t => {
  const h = harness(t);
  const chosen = await h.choose();
  const proposal = await h.run('prepare',chosen);
  h.task.completed_at = '1';
  await assert.rejects(decideApproval(h.store,proposal.approvalId,'approve',h.env,h.call),/原任务/);
  h.task.completed_at = '0';
  h.task.due.timestamp = String(Number(h.task.due.timestamp) - 3600000);
  await assert.rejects(decideApproval(h.store,proposal.approvalId,'approve',h.env,h.call),/已变化/);
  h.task.due.timestamp = String(Number(h.task.due.timestamp) + 3600000);
  const google = await h.choose({target:'google-calendar'});
  const second = await h.run('prepare',google);
  const { start, end } = h.store.get().approvals.find(a => a.id === second.approvalId).action.args;
  h.meetings.push({ id:'surprise', summary:'刚加入的会议', start:{ dateTime:start }, end:{ dateTime:end } });
  await assert.rejects(decideApproval(h.store,second.approvalId,'approve',h.env,h.call),/占用/);
  assert.equal(h.meetings.length,1);
  h.store.mutate(state => state.events.push({ id:'busy',title:'临时安排',start,end,source:'local' }));
  await assert.rejects(decideApproval(h.store,proposal.approvalId,'approve',h.env,h.call),/占用/);
  await h.run('decide',{approvalId:proposal.approvalId,decision:'reject'});
  assert.equal(h.store.get().approvals.find(a => a.id === proposal.approvalId).status,'rejected');
});

for (const target of ['local','google-calendar','icloud-calendar']) {
  test('a confirmed undo frees the same slot for a new ' + target + ' proposal', async t => {
    const h = harness(t);
    const calendar = target === 'icloud-calendar' ? (await h.run('icloud')).calendars.at(-1) : null;
    const selected = await h.choose({target, calendarId:calendar?.calendarId});
    const original = await h.run('prepare',selected);
    const approve = approvalId => h.run('decide',{approvalId,decision:'approve'});
    await approve(original.approvalId);
    const record = h.store.get().activity.find(row => row.approvalId === original.approvalId && row.undo);
    await undoActivity(h.store,record.id,h.env,h.undo);
    assert.equal((await h.run('status',{approvalId:original.approvalId})).proposal.status,'undone');
    assert.equal(h.store.get().events.length,0);
    assert((await h.run('slots',selected)).slots.some(s => s.start === selected.start));
    const [first,retry] = await Promise.all([h.run('prepare',selected),h.run('prepare',selected)]);
    assert.notEqual(first.approvalId,original.approvalId);
    assert.equal(first.approvalId,retry.approvalId);
    assert.equal(first.status,'pending');
    assert.equal((await approve(first.approvalId)).status,'approved');
    assert.equal(h.store.get().events.length,1);
  });
}

test('an uncertain calendar undo keeps the original proposal and blocks a second write', async t => {
  const h = harness(t);
  const selected = await h.choose({target:'google-calendar'});
  const original = await h.run('prepare',selected);
  await h.run('decide',{approvalId:original.approvalId,decision:'approve'});
  const record = h.store.get().activity.find(row => row.approvalId === original.approvalId && row.undo);
  await undoActivity(h.store,record.id,h.env,async () => {throw Object.assign(new Error('撤销回执中断'),{uncertain:true});});
  const retry = await h.run('prepare',selected);
  assert.equal(retry.approvalId,original.approvalId);
  assert.equal(retry.status,'uncertain');
  assert.equal(h.meetings.length,1);
});

test('Google Tasks date-only deadlines and a verified Google Calendar write share a persistent proposal', async t => {
  const h = harness(t);
  const { tasks } = await h.run('tasks',{ provider:'google-tasks' });
  assert.deepEqual(tasks.map(t => t.id),['g1']);
  assert.match(tasks[0].due,/^\d{4}-\d\d-\d\d$/);
  const selected = await h.choose({provider:'google-tasks',taskId:'g1',target:'google-calendar'});
  const approval = await h.run('prepare',selected);
  assert.equal(h.meetings.length,0);
  const receipt = await h.run('decide',{approvalId:approval.approvalId,decision:'approve'});
  assert.equal(receipt.readback.eventId,h.meetings[0].id);
  assert.equal(receipt.readback.calendarId,'study');
  assert.equal((await h.run('prepare',selected)).approvalId,approval.approvalId);
  assert.equal(h.meetings.length,1);
  assert.equal(h.store.get().events[0].start,new Date(receipt.readback.start).toISOString());
  assert(h.requests.filter(r => r.host === 'tasks.googleapis.com').every(r => r.method === 'GET'));
});

test('selected iCloud calendar is rechecked and read back through CalDAV', async t => {
  const h = harness(t);
  const { calendars } = await h.run('icloud');
  const target = calendars.at(-1);
  const selected = await h.choose({ target:'icloud-calendar', calendarId:target.calendarId });
  const proposal = await h.run('prepare',selected);
  const result = await h.run('decide',{approvalId:proposal.approvalId,decision:'approve'});
  assert.equal(result.status,'approved');
  assert.equal(result.readback.calendarId,target.calendarId);
  assert(result.readback.resourceId && result.readback.etag);
});

test('uncertain external writes are visible and replaying the selection does not dispatch another write', async t => {
  const h = harness(t);
  const chosen = await h.choose({target:'google-calendar'});
  const proposal = await h.run('prepare',chosen);
  let writes = 0;
  await decideApproval(h.store,proposal.approvalId,'approve',h.env,async (name,args) => {
    if (name !== 'google_calendar_create') return h.call(name,args);
    writes++;
    throw Object.assign(new Error('回执中断'), {uncertain:true});
  });
  const retry = await h.run('prepare',chosen);
  assert.equal(retry.approvalId,proposal.approvalId);
  assert.equal(retry.status,'uncertain');
  assert.match(retry.failure,/回执中断/);
  const inactive = await h.run('decide',{approvalId:proposal.approvalId,decision:'approve'});
  assert.equal(inactive.status,'uncertain');
  assert.equal(writes,1);
});

test('external planning endpoint requires a local unlocked personal workbench', async t => {
  const token = 'fixture-workbench-token-with-enough-length';
  for (const mode of ['demo','personal']) {
    const app = createApplication({ mode, file:':memory:', startJobs:false,
      env:{ AGENT_SEED_DEMO:'false', ...(mode === 'personal' && { AGENT_WORKBENCH_TOKEN:token }) } });
    t.after(() => app.close());
    app.server.listen(0,'127.0.0.1');
    await once(app.server,'listening');
    const base = 'http://127.0.0.1:' + app.server.address().port;
    const post = (path,body,cookie) => fetch(base + path,{method:'POST',headers:{'Content-Type':'application/json',...(cookie && { Cookie:cookie })},body:JSON.stringify(body)});
    const path = '/api/timeagent/external-planning';
    assert.equal((await post(path,{operation:'status'})).status, mode === 'demo' ? 404 : 401);
    if (mode === 'personal') {
      const login = await post('/api/workbench/session',{token});
      const response = await post(path,{operation:'status'},login.headers.get('set-cookie').split(';')[0]);
      assert.equal(response.status,200);
      assert((await response.json()).sources.every(s => !s.configured));
    }
  }
});
