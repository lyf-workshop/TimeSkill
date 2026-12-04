import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { isWorkbenchDataRoute } from '../../src/server/workbench-browser-routes.mjs';
import { approvalsPage } from '../../src/timeagent-web/pages/approvals.mjs';
import { auditPage } from '../../src/timeagent-web/pages/audit.mjs';
import { ordinaryEventFixture } from '../fixtures/icloud-caldav.mjs';

test('local review joins decisions to the exact execution and undo, without adding private routes to shared workbench access', async t => {
  const token = randomBytes(32).toString('hex');
  const client = {id: 'reviewer', token: randomBytes(32).toString('hex'), tools: ['github_issue_create']};
  const calls = [], undos = [];
  const app = createApplication({
    file: ':memory:', mode: 'personal', startJobs: false, publicOrigin: 'https://review.example.test',
    env: {AGENT_SEED_DEMO:'false', AGENT_WORKBENCH_TOKEN: token, AGENT_SKILL_CLIENTS: JSON.stringify([client]),
      GITHUB_TOKEN:'fixture', GITHUB_OWNER:'team', GITHUB_REPO:'planning'},
    call: async (tool, args) => {
      calls.push(tool);
      return {data: {url:'https://example.test/issues/12'}, undo: {name:'github_issue_close', args:{owner:args.owner, repo:args.repo,number:'12'}}};
    },
    callUndo: async instruction => { undos.push(instruction.name); },
  });
  t.after(() => app.close());
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  let cookie;
  function request(path, body, auth = {}) {
    return fetch(origin + path, {method: body ? 'POST' : 'GET',
      headers: {'Content-Type':'application/json', ...(cookie && {Cookie:cookie}), ...auth}, body:body && JSON.stringify(body)});
  }
  for (const path of ['overview','integrations','approvals']) {
    assert.equal(isWorkbenchDataRoute('GET', '/api/timeagent/'+path),false);
    assert.equal((await request('/api/timeagent/'+path)).status,401);
  }
  assert.equal(isWorkbenchDataRoute('POST','/api/approvals/id'),false);
  assert.equal(isWorkbenchDataRoute('POST','/api/timeagent/calendar-default'),false);
  const login = await request('/api/workbench/session',{token});
  cookie = login.headers.get('set-cookie').split(';')[0];
  async function hosted(path, decision) {
    const body = decision && JSON.stringify({decision});
    return new Promise((resolve,reject) => {
      const req = httpRequest(origin + path, {method:body ? 'POST' : 'GET', headers:{
        Host:'review.example.test', Origin:'https://review.example.test', 'X-Forwarded-Proto':'https', Cookie:cookie,
        ...(body && {'Content-Type':'application/json', 'Content-Length':Buffer.byteLength(body)}),
      }}, res => {
        let response = '';
        res.setEncoding('utf8');
        res.on('data', part => {response += part;});
        res.on('end', () => resolve({status:res.statusCode, data:JSON.parse(response)}));
      });
      req.on('error',reject);
      req.end(body);
    });
  }
  const handles = [];
  for (const number of [1,2]) {
    const proposal = await request('/api/skill/v1',{tool:'github_issue_create',arguments:{title:'同一标题 <script>'},requestId:'issue-'+number},
      {Authorization:'Bearer '+client.token});
    assert.equal(proposal.status,200);
    handles.push((await proposal.json()).result.approvalId);
  }
  const overview = await (await request('/api/timeagent/overview')).json();
  assert.deepEqual(overview,{pendingCount:2,connectedCount:1,calendarConnected:false});
  assert.deepEqual((await (await request('/api/timeagent/state?overview=1')).json()).overview,overview);
  assert.equal((await (await request('/api/timeagent/state')).json()).overview,undefined);
  const remoteState = await hosted('/api/timeagent/state?overview=1');
  assert.equal(remoteState.status,200);
  assert.equal(remoteState.data.overview,undefined);
  for (const page of ['overview','approvals','integrations']) assert.equal((await hosted('/api/timeagent/'+page)).status,404);
  assert.equal((await hosted('/api/timeagent/calendar-default','local')).status,404);
  assert.equal((await hosted('/api/approvals/'+handles[0],'approve')).status,404);
  const {integrations} = await (await request('/api/timeagent/integrations')).json();
  assert(integrations.find(item => item.id === 'github').configured);
  assert(!JSON.stringify(integrations).includes('fixture'));
  const review = async () => (await request('/api/timeagent/approvals')).json();
  const before = await review();
  const html = approvalsPage({local:true, data:before, selectedId:handles[0]});
  assert(html.includes('data-act="approval-approve"') && html.includes('同一标题 &lt;script&gt;'));
  assert(!approvalsPage({local:false,data:before}).includes('同一标题'));
  assert.deepEqual(calls,[]);
  assert.equal((await request('/api/approvals/'+handles[0],{decision:'approve'})).status,200);
  assert.equal((await request('/api/approvals/'+handles[1],{decision:'reject'})).status,200);
  assert.equal((await request('/api/approvals/'+handles[0],{decision:'approve'})).status,409);
  const after = await review();
  assert.equal(after.items.find(item=>item.id===handles[0]).receipt.url,'https://example.test/issues/12');
  assert.equal(after.items.find(item=>item.id===handles[1]).status,'rejected');
  const receipt = after.activities.find(item=>item.approvalId===handles[0]);
  assert(receipt.undoable && receipt.detail.includes('/issues/12'));
  assert.deepEqual(calls,['github_issue_create']);
  assert.equal((await request('/api/activity/'+receipt.id+'/undo',{})).status,200);
  const undone = await review();
  assert(undone.activities.some(item=>item.id===receipt.id && item.undone && !item.undoable));
  assert.deepEqual(undos,['github_issue_close']);
});

test('local Apple review links to the exact proposal, rejects pending writes and withdraws each approved operation', async t => {
  const dav = ordinaryEventFixture();
  const token = randomBytes(32).toString('hex');
  const client = {id:'review-agent', token:randomBytes(32).toString('hex'),
    tools:['icloud_calendar_create','icloud_calendar_update','icloud_calendar_delete_event']};
  const app = createApplication({file:':memory:', mode:'personal', startJobs:false, syncOnStart:false,
    env:{...dav.env, AGENT_SEED_DEMO:'false', AGENT_WORKBENCH_TOKEN:token, AGENT_SKILL_CLIENTS:JSON.stringify([client])},
    call:dav.call, callUndo:instruction => dav.call(instruction.name, instruction.args)});
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const post = (path, body, headers = {}) => fetch(origin+path, {method:'POST',
    headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(body)});
  const login = await post('/api/workbench/session',{token});
  const session = {Cookie:login.headers.get('set-cookie').split(';')[0]};
  const read = async path => (await fetch(origin+path,{headers:session})).json();
  const decide = (id,decision) => post('/api/approvals/'+id,{decision},session);
  let serial = 0;
  async function propose(tool, args) {
    const response = await post('/api/skill/v1',{tool,arguments:args,requestId:'review-'+ ++serial},
      {Authorization:'Bearer '+client.token});
    assert.equal(response.status,200);
    return (await response.json()).result.approvalId;
  }

  const {accountId} = (await dav.call('icloud_calendar_discover')).data;
  const calendarId = dav.calendars.lab;
  const event = {accountId,calendarId,title:'评审 <A>',start:'2030-04-01T14:00:00+08:00',end:'2030-04-01T15:00:00+08:00'};
  const rejected = await propose('icloud_calendar_create',event);
  const pending = approvalsPage({local:true, data:await read('/api/timeagent/approvals'), selectedId:rejected});
  assert(pending.includes('data-act="approval-reject" data-id="'+rejected+'"'));
  assert(!pending.includes('data-act="approval-undo"'));
  assert.equal((await decide(rejected,'reject')).status,200);
  assert.equal(dav.resources.size,0);

  for (const [tool,label] of [['icloud_calendar_create','新增'],['icloud_calendar_update','改期'],['icloud_calendar_delete_event','删除']]) {
    let args = event;
    if (tool !== 'icloud_calendar_create') {
      const {data:original} = await dav.call('icloud_calendar_create',{...event,eventId:randomBytes(32).toString('hex')});
      args = {accountId, calendarId, resourceId:original.resourceId, uid:original.uid, etag:original.etag};
      if (tool === 'icloud_calendar_update') Object.assign(args,{start:'2030-04-01T16:00:00+08:00',end:'2030-04-01T17:00:00+08:00'});
    }
    const id = await propose(tool,args);
    const state = (await read('/api/timeagent/state')).state;
    const entry = state.history.find(row => row.result.approvalId === id);
    assert(entry);
    assert(auditPage(state,{auditSelected:entry.id},true,true).includes('href="#approvals/'+id+'"'));
    assert.equal((await decide(id,'approve')).status,200);
    const data = await read('/api/timeagent/approvals');
    const receipt = data.activities.find(row => row.approvalId === id);
    const html = approvalsPage({local:true,data,selectedId:id});
    assert(html.includes('data-act="approval-undo" data-id="'+receipt.id+'"') && html.includes('确认撤回'+label));
    assert(html.includes('实验室 · 「评审 &lt;A&gt;」'));
    assert(!html.includes('data-act="approval-reject"'));
    const unavailable = approvalsPage({local:true,selectedId:id,
      data:{...data,activities:[{...receipt,undoable:false}]}});
    assert(unavailable.includes('当前没有可用的撤回操作') && !unavailable.includes('data-act="approval-undo"'));
    assert.equal((await post('/api/activity/'+receipt.id+'/undo',{},session)).status,200);
    const after = approvalsPage({local:true,data:await read('/api/timeagent/approvals'),selectedId:id});
    assert(after.includes('本次日历操作已撤回。') && !after.includes('data-act="approval-undo"'));
  }
});
