import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { startChatProvider } from '../fixtures/workspace-chat-provider.mjs';

const root = '/api/timeagent/assistant';
const operator = 'qa-synthetic-workbench-owner-secret-2027';
const reader = 'qa-synthetic-read-only-client-secret-2027';
const window = {start:'2027-03-16T16:00',end:'2027-03-16T16:40'};
const event = {title:'例行审稿讨论',...window,type:'meeting'};

async function workspace(t,env = {}) {
  const app = createApplication({mode:'personal',file:':memory:',startJobs:false,env:{
    AGENT_SEED_DEMO:'false',AGENT_WORKBENCH_TOKEN:operator,AGENT_TIME_ZONE:'Asia/Shanghai',
    AGENT_SKILL_CLIENTS:JSON.stringify([{id:'qa-reader',token:reader,tools:['timeagent_list_events']}]),...env,
  }});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(() => app.close());
  const base = 'http://127.0.0.1:'+app.server.address().port;
  async function request(path,body,headers = {}) {
    const response = await fetch(base+path,{method:body ? 'POST' : 'GET',
      headers:{'Content-Type':'application/json',...headers},body:body && JSON.stringify(body)});
    return {status:response.status,data:await response.json(),headers:response.headers};
  }
  const login = await request('/api/workbench/session',{token:operator});
  const admin = {Cookie:login.headers.get('set-cookie').split(';')[0]};
  const tool = (name,args) => request('/api/timeagent/tool',{tool:name,arguments:args},admin);
  const run = message => request(root+'/run',{message},admin);
  const confirm = proposalId => request(root+'/confirm',{proposalId},admin);
  const state = async () => (await request('/api/timeagent/state',undefined,admin)).data.state;
  return {request,admin,tool,run,confirm,state};
}

test('the personal assistant proposes, rechecks, writes and reads the same calendar with minimal model context',async t => {
  const provider = await startChatProvider(payload => {
    const text = payload.messages.at(-1).content;
    if (text.includes('空档')) return {action:'find_free_time',...window,minutes:30};
    if (text.includes('查询')) return {action:'list_events',...window};
    return {action:'create_event',...event};
  });
  t.after(() => provider.close());
  const w = await workspace(t,provider.env);
  const status = await w.request(root+'/status',undefined,w.admin);
  assert.equal(status.data.available,true);
  assert.equal(status.data.workspace,'personal');
  assert.equal(status.data.model,provider.env.AGENT_MODEL);
  const privateTitle = '不能传给模型的既有合成日程';
  await w.tool('create_event',{title:privateTitle,start:'2027-03-16T08:00',end:'2027-03-16T09:00'});
  for (const headers of [{},{Authorization:'Bearer '+reader}]) {
    assert.equal((await w.request(root+'/run',{message:'查询日程'},headers)).status,401);
    assert.equal((await w.request(root+'/confirm',{proposalId:'fixture-id'},headers)).status,401);
  }
  assert.equal(provider.requests.length,0);
  const result = await w.run('请在 2027 年 3 月 16 日 16:00–16:40 添加例行审稿讨论');
  assert.equal(result.status,200,JSON.stringify(result.data));
  assert.equal(result.data.status,'confirmation_required');
  assert.equal(result.data.proposal.event.title,event.title);
  assert.equal((await w.state()).events.some(item => item.title === event.title),false);
  assert.equal((await w.request(root+'/confirm',{proposalId:result.data.proposal.id},{Authorization:'Bearer '+reader})).status,401);
  const confirmed = await w.confirm(result.data.proposal.id);
  assert.equal(confirmed.status,200,JSON.stringify(confirmed.data));
  assert.equal(confirmed.data.status,'completed');
  assert(confirmed.data.trace.some(row => row.tool.endsWith('create_event')));
  assert(confirmed.data.trace.some(row => row.tool.endsWith('list_events')));
  await w.confirm(result.data.proposal.id);
  const stored = (await w.state()).events.filter(item => item.title === event.title);
  assert.equal(stored.length,1);
  const skillRead = await w.request('/api/skill/v1',{tool:'timeagent_list_events',arguments:window},{Authorization:'Bearer '+reader});
  assert.equal(skillRead.data.result.events[0].id,stored[0].id);
  const read = await w.run('查询 2027 年 3 月 16 日 16:00–16:40 的日程');
  assert.equal(read.data.status,'completed');
  assert(JSON.stringify(read.data.trace).includes(stored[0].id));
  const free = await w.run('2027 年 3 月 16 日 16:00–16:40 有没有 30 分钟空档？');
  assert.equal(free.data.status,'completed');
  const lookup = free.data.trace.find(row => row.tool.endsWith('find_free_time'));
  assert.deepEqual(lookup.result.slots,[]);
  assert.equal(provider.requests.length,3);
  for (const call of provider.requests) {
    assert.equal(call.path,'/v1/chat/completions');
    assert.deepEqual(call.payload.messages.map(m => m.role),['system','user']);
    const sent = JSON.stringify(call.payload);
    for (const secret of [privateTitle,operator,reader,stored[0].id]) assert(!sent.includes(secret));
  }
});

test('confirmation rechecks collisions against subsequent edits and never trusts stale availability',async t => {
  const provider = await startChatProvider(() => ({action:'create_event',...event}));
  t.after(() => provider.close());
  const w = await workspace(t,provider.env);
  const proposed = await w.run('请添加 2027-03-16 16:00–16:40 的例行审稿讨论');
  assert.equal(proposed.data.status,'confirmation_required');
  const intervening = await w.tool('create_event',{title:'刚刚确定的合成日程',...window});
  assert.equal(intervening.status,200);
  const confirmation = await w.confirm(proposed.data.proposal.id);
  assert.equal(confirmation.status,409,JSON.stringify(confirmation.data));
  assert.equal((await w.state()).events.some(item => item.title === event.title),false);
});

test('disabled model, provider failure and invalid model output cannot manufacture calendar writes',async t => {
  const provider = await startChatProvider((payload,index) => {
    if (index === 1) throw new Error('synthetic outage');
    return 'This is not a calendar action.';
  });
  t.after(() => provider.close());
  const off = await workspace(t,{...provider.env,TIMEAGENT_WEB_AI:'off'});
  assert.equal((await off.request(root+'/status',undefined,off.admin)).data.available,false);
  assert.equal((await off.run('帮我安排讨论')).status,503);
  assert.equal(provider.requests.length,0);
  const on = await workspace(t,provider.env);
  for (const instruction of ['安排范围明确的首次讨论','安排第二次讨论']) {
    const result = await on.run(instruction);
    assert(!result.data.proposal);
    assert.notEqual(result.data.status,'completed');
  }
  assert.equal(provider.requests.length,2);
  assert.deepEqual((await on.state()).events,[]);
});
