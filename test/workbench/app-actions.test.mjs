import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { callIntegration } from '../../src/server/integrations.mjs';
import { isWorkbenchDataRoute } from '../../src/server/workbench-browser-routes.mjs';

const endpoint = '/api/timeagent/app-action';
const token = 'isolated-operator-app-actions-fixture-token';
async function fixture(t, extra = {}) {
  const env = { AGENT_SEED_DEMO:'false', AGENT_WORKBENCH_TOKEN:token, GMAIL_ACCESS_TOKEN:'gmail-fixture',
    GITHUB_TOKEN:'github-fixture', GITHUB_OWNER:'lab', GITHUB_REPO:'notes', AGENT_MANAGED_PROVIDER_BINDINGS:{github:'account1'},
    NOTION_TOKEN:'notion-fixture', FEISHU_USER_ACCESS_TOKEN:'feishu-fixture', GOOGLE_TASKS_ACCESS_TOKEN:'tasks-fixture', ...extra };
  const requests = [], draft = { id:'draft1', expectedTo:'reader@example.test', expectedSubject:'复核', expectedBody:'第二组实验的数据。' };
  const transport = async (raw, options) => {
    const url = new URL(raw), method = options.method;
    requests.push({host:url.hostname,path:url.pathname,method});
    if (url.hostname === 'api.github.com') {
      assert.equal(url.pathname,'/repos/lab/notes/issues');
      return Response.json(method === 'GET' ? [{id:3,number:1,title:'现有讨论',state:'open'}]
        : {id:4,number:2,title:JSON.parse(options.body).title,state:'open'});
    }
    if (url.hostname === 'gmail.googleapis.com' && url.pathname.endsWith('/' + draft.id) && method === 'GET') {
      return Response.json({id:draft.id,message:{payload:{mimeType:'text/plain',
        headers:[{name:'To',value:draft.expectedTo},{name:'Subject',value:draft.expectedSubject}],
        body:{data:Buffer.from(draft.expectedBody).toString('base64url')}}}});
    }
    if (url.hostname === 'gmail.googleapis.com' && url.pathname.endsWith('/drafts/send') && method === 'POST')
      return Response.json({id:'sent1',threadId:'thread1'});
    if (url.hostname === 'open.feishu.cn' && url.pathname.endsWith('/tasks')) {
      const task = {guid:'f17',summary:'飞书任务'};
      return Response.json({code:0,data:method === 'GET' ? {items:[task]} : {task}});
    }
    if (url.hostname === 'tasks.googleapis.com' && url.pathname.endsWith('/tasks')) {
      const task = {id:'g17',title:'Google 待办',status:'needsAction'};
      return Response.json(method === 'GET' ? {items:[task]} : task);
    }
    if (url.hostname === 'api.notion.com') {
      if (url.pathname === '/v1/search') return Response.json({results:[{id:'n16',object:'page',title:[{plain_text:'已有笔记'}]}]});
      assert.equal(JSON.parse(options.body).parent.page_id,env.NOTION_PARENT_PAGE_ID);
      return Response.json({id:'n17',object:'page',title:[{plain_text:'新笔记'}]});
    }
    throw new Error('Unexpected fixture request');
  };
  const app = createApplication({env,mode:'personal',file:':memory:',startJobs:false,
    call:(name,args) => callIntegration(name,args,{env,fetch:transport})});
  t.after(() => app.close());
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  const base = 'http://127.0.0.1:' + app.server.address().port;
  let cookie;
  const req = (path,body,authorized = true) => fetch(base + path,{method:body ? 'POST' : 'GET',
    headers:{'Content-Type':'application/json',...(authorized && cookie && {Cookie:cookie})},body:body && JSON.stringify(body)});
  const login = await req('/api/workbench/session',{token});
  cookie = login.headers.get('set-cookie').split(';')[0];
  const act = (tool,provider,args,requestId) => req(endpoint,{tool,provider,arguments:args,requestId});
  return {app,req,act,requests,draft};
}

test('the local operator discovers and invokes only the selected configured application’s tools', async t => {
  const h = await fixture(t,{FEISHU_USER_ACCESS_TOKEN:''});
  assert.equal(isWorkbenchDataRoute('POST',endpoint),false);
  assert.equal((await h.req(endpoint,{},false)).status,401);
  const list = (await (await h.req('/api/timeagent/integrations')).json()).integrations;
  assert.deepEqual(list.find(i=>i.id === 'feishu').tools,[]);
  assert.deepEqual(list.find(i=>i.id === 'notion').tools.map(t=>t.name),['notion_search']);
  assert.deepEqual(list.find(i=>i.id === 'icloud-calendar').tools,[]);
  const git = list.find(i=>i.id === 'github').tools;
  assert(git.find(t=>t.name === 'github_issue_create' && t.mode === 'write' && t.schema.required.includes('title')));
  assert(git.find(t=>t.name === 'github_issues_list' && t.mode === 'read'));
  assert.equal((await h.act('github_issues_list','notion',{})).status,403);
  assert.equal((await h.act('feishu_tasks_list','feishu',{})).status,403);
  assert.equal((await h.act('notion_create_page','notion',{title:'新页面',content:'内容'},'x')).status,403);
  assert.equal((await h.act('github_issues_list','github',{privateField:'x'})).status,400);
  assert.equal((await h.act('github_issue_create','github',{title:'new'})).status,400);
  assert.equal((await h.req(endpoint,{provider:'github',tool:'github_issue_create',arguments:{title:'new'},
    workspaceId:'previous-workspace',requestId:'same-browser'})).status,409);
  assert.equal((await h.act('github_issue_create','github',{repo:'unbound',title:'new'},'x')).status,403);
  assert.equal(h.requests.length,0);
  const read = await (await h.act('github_issues_list','github',{state:'open'})).json();
  assert.equal(read.kind,'read');
  assert.equal(read.data.items[0].title,'现有讨论');
  const args = {title:'新的实验记录'};
  const writes = await Promise.all([h.act('github_issue_create','github',args,'unique1'),h.act('github_issue_create','github',args,'unique1')]);
  const [a,b] = await Promise.all(writes.map(res=>res.json()));
  assert.equal(a.kind,'proposal'); assert.equal(a.approvalId,b.approvalId);
  assert.equal(h.requests.filter(r=>r.method === 'POST').length,0);
  assert.equal((await h.act('github_issue_create','github',{title:'不同内容'},'unique1')).status,409);
  await h.req('/api/approvals/'+a.approvalId,{decision:'approve'});
  assert.equal(h.requests.filter(r=>r.method === 'POST').length,1);
  assert.equal((await (await h.act('github_issue_create','github',args,'unique1')).json()).status,'approved');
});

test('Gmail send re-reads the actual draft before proposal and approval, and changed content never gets sent', async t => {
  const h = await fixture(t);
  const args = { draftId:h.draft.id, expectedTo:h.draft.expectedTo, expectedSubject:h.draft.expectedSubject, expectedBody:h.draft.expectedBody };
  const mismatch = await h.act('gmail_send_draft','gmail',{...args,expectedBody:'different'},'draft-mismatch');
  assert.equal(mismatch.status,409);
  assert.equal(h.app.store.get().approvals.length,0);
  const draft = await (await h.act('gmail_get_draft','gmail',{draftId:h.draft.id})).json();
  assert.equal(draft.data.body,args.expectedBody);
  const a = await (await h.act('gmail_send_draft','gmail',args,'draft-first')).json();
  assert.equal(a.status,'pending');
  h.draft.expectedSubject = '已修改标题';
  await h.req('/api/approvals/'+a.approvalId,{decision:'approve'});
  assert.equal(h.app.store.get().approvals[0].status,'failed');
  assert.equal(h.requests.filter(r=>r.method === 'POST').length,0);
  const revised = {...args, expectedSubject:h.draft.expectedSubject};
  const approved = await (await h.act('gmail_send_draft','gmail',revised,'draft-second')).json();
  await h.req('/api/approvals/'+approved.approvalId,{decision:'approve'});
  const total = h.requests.length;
  const retry = await (await h.act('gmail_send_draft','gmail',revised,'draft-second')).json();
  assert.equal(retry.status,'approved');
  assert.equal(h.requests.length,total);
  assert.equal(h.requests.filter(r=>r.path.endsWith('/drafts/send') && r.method === 'POST').length,1);
});

test('Feishu, Google Tasks and Notion return actual records and wait for approval before creating one', async t => {
  const h = await fixture(t,{NOTION_PARENT_PAGE_ID:'fixture-parent'});
  for (const [provider, list, create, args, readId, createdId] of [
    ['feishu','feishu_tasks_list','feishu_tasks_create',{title:'飞书任务'},'f17','f17'],
    ['google-tasks','google_tasks_list','google_tasks_create',{title:'Google 待办'},'g17','g17'],
    ['notion','notion_search','notion_create_page',{title:'新笔记',content:'记录'},'n16','n17'],
  ]) {
    const result = await (await h.act(list,provider,provider === 'notion' ? {query:'笔记'} : {})).json();
    assert.equal(result.kind,'read',provider + ': ' + JSON.stringify(result));
    assert.equal(result.data.items[0].id,readId);
    const count = h.requests.length;
    const approval = await (await h.act(create,provider,args,provider+'-write')).json();
    assert.equal(approval.status,'pending');
    assert.equal(h.requests.length,count);
    await h.req('/api/approvals/'+approval.approvalId,{decision:'approve'});
    const item = h.app.store.get().approvals.find(a=>a.id === approval.approvalId);
    assert.equal(item.status,'approved');
    assert.equal(item.remoteReceipt.id,createdId);
  }
});
