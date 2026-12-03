import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { startTemporaryWorkbenchGateway } from '../../src/server/temporary-workbench-gateway.mjs';

const publicOrigin = 'https://gateway-fixture.trycloudflare.com';
const statePath = '/api/timeagent/state';
const redeemPath = '/api/workbench/calendar-launch/redeem';

async function fixture(t) {
  const operatorToken = randomUUID(), agentToken = randomUUID();
  const app = createApplication({mode:'personal',file:':memory:',startJobs:false,env:{
    AGENT_WORKBENCH_TOKEN:operatorToken, AGENT_SEED_DEMO:'false', TIMEAGENT_WEB_AI:'off',
    AGENT_SKILL_CLIENTS:JSON.stringify([{id:'codex',token:agentToken,tools:['timeagent_list_events']}]),
  }});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(() => app.close());
  const upstreamOrigin = 'http://127.0.0.1:' + app.server.address().port;
  async function agent(tool, args = {}) {
    const response = await fetch(upstreamOrigin + '/api/skill/v1',{method:'POST',
      headers:{Authorization:'Bearer ' + agentToken,'Content-Type':'application/json'},
      body:JSON.stringify({tool,arguments:args,requestId:randomUUID()})});
    assert.equal(response.status,200);
    return (await response.json()).result;
  }
  return {upstreamOrigin,operatorToken,agent,expectedWorkspaceId:(await agent('list_tools')).workspaceId};
}

function browser(gate, path, {body, method = body ? 'POST' : 'GET', headers = {}} = {}) {
  const target = new URL(gate.origin);
  return new Promise((resolve,reject) => {
    const req = request({hostname:target.hostname,port:target.port,path,method,headers:{
      Host:new URL(publicOrigin).host,
      ...(method === 'POST' && {Origin:publicOrigin,'Content-Type':'application/json'}),
      ...headers,
    }}, async res => {
      const chunks = [];
      try {
        for await (const chunk of res) chunks.push(chunk);
        resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()});
      } catch (error) { reject(error); }
    });
    req.on('error',reject);
    req.end(body && JSON.stringify(body));
  });
}

test('a private browser link opens the same workspace, and only a temporary session can use its web tools',async t => {
  const service = await fixture(t);
  await assert.rejects(startTemporaryWorkbenchGateway({...service,expectedWorkspaceId:randomUUID()}),/编号/);
  const gate = await startTemporaryWorkbenchGateway(service);
  t.after(() => gate.close());
  assert.equal(gate.workspaceId,service.expectedWorkspaceId);
  assert.throws(() => gate.issueLink(),/就绪/);
  assert.equal((await browser(gate,gate.probe.path)).status,403);
  assert.throws(() => gate.activate('http://insecure.invalid'));
  gate.activate(publicOrigin);
  assert.throws(() => gate.activate('https://rebound.invalid'));
  const probe = await browser(gate,gate.probe.path);
  assert.deepEqual([probe.status,probe.body],[200,gate.probe.expected]);
  assert.equal(probe.headers['cache-control'],'no-store');
  assert.equal((await browser(gate,gate.probe.path,{headers:{Host:'other.invalid'}})).status,403);
  const html = await browser(gate,'/',{headers:{'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'}});
  assert.match(html.body, /name="timeagent-access" content="temporary"/);
  assert.match(html.body, /name="timeagent-mode" content="personal"/);
  assert.equal((await browser(gate,statePath)).status,401);
  assert.equal((await browser(gate,statePath,{headers:{Authorization:'Bearer ' + service.operatorToken}})).status,401);
  const link = gate.issueLink('calendar');
  const {hash,origin} = new URL(link.url), ticket = hash.slice('#open-calendar='.length);
  assert.equal(origin,publicOrigin);
  assert.match(hash,/^#open-calendar=[A-Za-z0-9_-]{43}$/);
  assert.equal((await browser(gate,redeemPath,{body:{ticket},headers:{Origin:'https://unrelated.invalid'}})).status,403);
  const redeemed = await browser(gate,redeemPath,{body:{ticket}});
  assert.equal(redeemed.status,200);
  const [setCookie] = redeemed.headers['set-cookie'];
  assert.match(setCookie,/^__Host-TimeAgent=[a-zA-Z0-9_-]{43}; Secure; HttpOnly; SameSite=Strict; Path=\/; Max-Age=1800$/);
  const Cookie = setCookie.split(';')[0];
  assert.equal((await browser(gate,redeemPath,{body:{ticket}})).status,401);
  const current = await browser(gate,statePath,{headers:{Cookie}});
  assert.equal(JSON.parse(current.body).state.workspaceId,service.expectedWorkspaceId);
  assert.equal(current.headers['set-cookie'],undefined);
  assert.equal((await fetch(service.upstreamOrigin + statePath,{headers:{Cookie}})).status,401);
  for (const [path,method] of [['/api/workbench/session','POST'],['/api/workbench/calendar-launch','POST'],
    ['/api/skill/v1','POST'],['/api/onboarding/integrations','GET'],['/classic/','GET'],['/?connect=1','GET'],
    ['/source/tree.json','GET'],['/downloads/timeagent-source.zip','GET']]) {
    assert.equal((await browser(gate,path,{method,headers:{Cookie}})).status,404,path);
  }
  const args = {title:'测试课程',type:'course',start:'2027-01-06T10:00',end:'2027-01-06T12:00'};
  const create = await browser(gate,'/api/timeagent/tool',{headers:{Cookie},body:{tool:'create_event',arguments:args,requestId:randomUUID()}});
  assert.equal(create.status,200,create.body);
  const {events} = await service.agent('timeagent_list_events',{calendarScope:'workspace',start:'2027-01-06',end:'2027-01-07'});
  assert.equal(events[0].title,args.title);
});

test('tickets and sessions are scoped to this gateway and expire independently',async t => {
  const service = await fixture(t);
  let time = Date.now();
  const options = {...service,now:() => time,ticketTtlMs:1000,sessionTtlMs:5000};
  const gates = await Promise.all([startTemporaryWorkbenchGateway(options),startTemporaryWorkbenchGateway(options)]);
  t.after(() => Promise.all(gates.map(gate => gate.close())));
  for (const gate of gates) gate.activate(publicOrigin);
  const [gate,other] = gates;
  const issue = () => new URL(gate.issueLink().url).hash.slice('#open-workbench='.length);
  const ticket = issue();
  assert.equal((await browser(other,redeemPath,{body:{ticket}})).status,401);
  const ok = await browser(gate,redeemPath,{body:{ticket}});
  const Cookie = ok.headers['set-cookie'][0].split(';')[0];
  assert.equal((await browser(other,statePath,{headers:{Cookie}})).status,401);
  const expired = issue();
  time += 1000;
  assert.equal((await browser(gate,redeemPath,{body:{ticket:expired}})).status,401);
  assert.equal((await browser(gate,statePath,{headers:{Cookie}})).status,200);
  time += 4000;
  assert.equal((await browser(gate,statePath,{headers:{Cookie}})).status,401);
  await gate.close();
  await gate.close();
  assert.throws(issue);
});

test('an extended ticket can be used once after fourteen minutes and expires at its advertised deadline', async t => {
  const service = await fixture(t);
  let time = Date.now();
  const gate = await startTemporaryWorkbenchGateway({...service, now: () => time});
  t.after(() => gate.close());
  gate.activate(publicOrigin);
  const short = gate.issueLink();
  const extended = gate.issueLink('home', 15 * 60_000);
  const unused = gate.issueLink('home', 15 * 60_000);
  assert.equal(Date.parse(short.linkExpiresAt), time + 60_000);
  assert.equal(Date.parse(extended.linkExpiresAt), time + 15 * 60_000);
  const redeem = link => browser(gate, redeemPath, {
    body: {ticket: new URL(link.url).hash.slice('#open-workbench='.length)},
  });
  time += 14 * 60_000;
  assert.equal((await redeem(short)).status, 401);
  assert.equal((await redeem(extended)).status, 200);
  assert.equal((await redeem(extended)).status, 401);
  time = Date.parse(unused.linkExpiresAt);
  assert.equal((await redeem(unused)).status, 401);
});
