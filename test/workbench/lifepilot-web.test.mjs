import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { createDemoApplication } from '../../src/server/demo.mjs';
import { createApplication } from '../../src/server/index.mjs';
import { isTrustedHttpsProxy, parsePublicOrigin, parseTrustedProxyIp } from '../../src/server/request-origin.mjs';
import { shiftDay } from '../../src/server/workspace.mjs';

const operatorToken = 'mock-personal-workbench-token-20261130001';
const jsonHeaders = { 'Content-Type': 'application/json' };
const cookieHeader = response => ({ Cookie: response.cookie.split(';')[0] });

async function listen(t, application) {
  t.after(() => application.close());
  application.server.listen(0, '127.0.0.1');
  await once(application.server, 'listening');
  const origin = `http://127.0.0.1:${application.server.address().port}`;
  return (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = request(origin + path, { method, headers: { ...(body !== undefined && jsonHeaders), ...headers } }, res => {
      let response = '';
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', chunk => { response += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: res.headers['content-type']?.includes('application/json') ? JSON.parse(response) : response, cookie: res.headers['set-cookie']?.[0] }); }
        catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.setTimeout(4000, () => req.destroy(new Error('Loopback HTTP request timed out.')));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

function post(http, path, body, headers) {
  return http(path, { method: 'POST', body, headers });
}

test('a hosted workbench redeems the longer login window requested through the Skill', async t => {
  const clientToken = 'mock-study-agent-for-hosted-login-window';
  const http = await listen(t, createApplication({
    file: ':memory:', mode: 'personal', startJobs: false, publicOrigin: 'https://study.example.test',
    env: { AGENT_WORKBENCH_TOKEN: operatorToken, AGENT_SEED_DEMO: 'false',
      AGENT_SKILL_CLIENTS: JSON.stringify([{id: 'study', token: clientToken, tools: ['open_workbench']}]) },
  }));
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const opened = await post(http, '/api/skill/v1', {tool: 'open_workbench', arguments: {loginMinutes: 15}},
    {Authorization: 'Bearer ' + clientToken});
  assert.equal(opened.status, 200);
  const link = opened.data.result;
  assert.equal(Date.parse(link.linkExpiresAt), time + 15 * 60_000);
  const ticket = new URL(link.url).hash.slice('#open-workbench='.length);
  const redeem = () => post(http, '/api/workbench/calendar-launch/redeem', {ticket},
    {Host: 'study.example.test', 'X-Forwarded-Proto': 'https'});
  time += 14 * 60_000;
  assert.equal((await redeem()).status, 200);
  assert.equal((await redeem()).status, 401);
});

test('a hosted private workspace opens from a shareable link; credentials and data stay within its instance', async t => {
  const clientToken = 'mock-study-agent-with-private-host-20261201';
  const start = (origin, token) => listen(t, createApplication({
    file: ':memory:', mode: 'personal', startJobs: false, publicOrigin: origin, env: {
      AGENT_SEED_DEMO:'false', AGENT_WORKBENCH_TOKEN:token,
      AGENT_SKILL_CLIENTS:JSON.stringify([{id:'study',token:clientToken,tools:['timeagent_create_event']}]),
    },
  }));
  const alice = await start('https://alice.example.test/', operatorToken);
  const bob = await start('https://bob.example.test', operatorToken + '-separate');
  const aliceProxy = {Host:'alice.example.test','X-Forwarded-Proto':'https'};
  const bobProxy = {Host:'bob.example.test','X-Forwarded-Proto':'https'};
  const navigate = {'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'};
  assert.equal((await alice('/', {headers:{...aliceProxy,...navigate}})).status, 200);
  assert.match((await alice('/', {headers:aliceProxy})).data, /name="timeagent-mode" content="personal"/);
  assert.equal((await alice('/api/timeagent/state',{headers:{...aliceProxy,...navigate}})).status,403);
  assert.equal((await alice('/api/timeagent/state',{headers:aliceProxy})).status,401);
  for (const headers of [
    {...aliceProxy,Origin:'https://foreign.example.test'},
    {Host:aliceProxy.Host},
    {...aliceProxy,'X-Forwarded-Proto':'http, https'},
    {...aliceProxy,Host:'other.example.test','X-Forwarded-Host':aliceProxy.Host},
    {'X-Forwarded-Proto':'https','X-Forwarded-Host':aliceProxy.Host},
  ]) assert.equal((await post(alice,'/api/workbench/session',{token:operatorToken},headers)).status,403);

  const tokenLogin = await post(alice,'/api/workbench/session',{token:operatorToken},{...aliceProxy,Origin:'https://alice.example.test'});
  assert.equal(tokenLogin.status,200);
  assert.match(tokenLogin.cookie,/HttpOnly; SameSite=Strict; Path=\/api; Secure/);
  const aliceSession = {...aliceProxy,...cookieHeader(tokenLogin)};
  const localSession = cookieHeader(await post(alice,'/api/workbench/session',{token:operatorToken}));
  const {data:launched} = await post(alice,'/api/workbench/calendar-launch',{},localSession);
  assert.equal((await post(bob,'/api/workbench/calendar-launch/redeem',{ticket:launched.ticket},bobProxy)).status,401);
  const redeemed = await post(alice,'/api/workbench/calendar-launch/redeem',{ticket:launched.ticket},aliceProxy);
  assert.equal(redeemed.status,200);
  assert.match(redeemed.cookie,/; Secure/);
  assert.equal((await post(alice,'/api/workbench/calendar-launch/redeem',{ticket:launched.ticket},aliceProxy)).status,401);
  assert.equal((await bob('/api/timeagent/state',{headers:{...bobProxy,...cookieHeader(redeemed)}})).status,401);
  const skill = {Authorization:'Bearer '+clientToken};
  for (const path of ['/api/skill/v1','/api/workbench/calendar-launch','/api/events/webhook','/api/onboarding/integrations/github']) {
    assert.equal((await post(alice,path,{}, {...aliceSession,...skill})).status,404);
  }
  for (const path of ['/?connect=icloud','/classic/','/api/state','/api/memories/export','/api/onboarding/integrations','/calendar-connect/index.html']) {
    assert.equal((await alice(path,{headers:aliceSession})).status,404);
  }
  assert.equal((await alice('/course-import/',{headers:aliceSession})).status,200);
  const course = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//TimeAgent//Study//EN','BEGIN:VEVENT',
    'UID:public-https-course','DTSTART:20261203T010000Z','DTEND:20261203T020000Z','SUMMARY:Hosted import class','END:VEVENT','END:VCALENDAR',''].join('\r\n');
  const imported = await post(alice,'/api/timeagent/tool',{tool:'import_ics',requestId:'hosted-course-import',arguments:{text:course}},aliceSession);
  assert.equal(imported.status,200,JSON.stringify(imported.data));
  assert.equal(imported.data.result.created,1);
  const discovery = await post(alice,'/api/skill/v1',{tool:'list_tools'},skill);
  assert.equal(discovery.data.result.workbenchUrl,'https://alice.example.test/#home');
  assert.equal(discovery.data.result.workspaceId, launched.workspaceId);
  const created = await post(alice,'/api/skill/v1',{tool:'timeagent_create_event',requestId:'hosted-roundtrip',arguments:{
    title:'Workspace owner study session',type:'personal',start:'2026-12-03T09:00',end:'2026-12-03T10:00',
  }},skill);
  assert.equal(created.status,200,JSON.stringify(created.data));
  const refresh = await alice('/api/timeagent/state',{headers:{...aliceProxy,...cookieHeader(redeemed)}});
  assert.equal(refresh.data.state.workspaceId,launched.workspaceId);
  assert.ok(refresh.data.state.events.some(event=>event.title==='Workspace owner study session'));
  assert.ok(refresh.data.state.events.some(event=>event.title==='Hosted import class'));
  const second = await post(bob,'/api/workbench/session',{token:operatorToken+'-separate'},bobProxy);
  const secondState = await bob('/api/timeagent/state',{headers:{...bobProxy,...cookieHeader(second)}});
  assert.notEqual(secondState.data.state.workspaceId,launched.workspaceId);
  assert.deepEqual(secondState.data.state.events,[]);
});

test('private HTTPS deployment validates canonical origin and the direct TLS proxy peer', () => {
  assert.equal(parsePublicOrigin('https://example.test:8443/'),'https://example.test:8443');
  for (const value of ['http://example.test','https://user@example.test','https://example.test/x','https://example.test/?token=x','https://example.test/#open-workbench=test'])
    assert.throws(()=>parsePublicOrigin(value));
  for (const value of ['proxy-service','10.0.0.0/8','*']) assert.throws(()=>parseTrustedProxyIp(value));
  const proxyIp = parseTrustedProxyIp('10.15.0.2');
  const incoming = address=>({headers:{'x-forwarded-proto':'https','x-forwarded-for':'127.0.0.1'},socket:{remoteAddress:address}});
  assert.equal(isTrustedHttpsProxy(incoming('10.15.0.2'),proxyIp),true);
  assert.equal(isTrustedHttpsProxy(incoming('10.15.0.13'),proxyIp),false);
  assert.equal(isTrustedHttpsProxy(incoming('10.15.0.2')),false);
  assert.equal(isTrustedHttpsProxy(incoming('::ffff:127.0.0.1')),true);
});

test('the public demo gateway checks origins, gives each browser a workspace, and resets only that session', async t => {
  const publicOrigin = 'https://lifepilot.example.test';
  const http = await listen(t, createDemoApplication(createApplication, { publicOrigin, env: {
    AGENT_TIME_ZONE: 'UTC', AGENT_WORKBENCH_TOKEN: operatorToken, GOOGLE_CALENDAR_ACCESS_TOKEN: 'mock-personal-google-token',
  } }));

  const blocked = await http('/api/state', { headers: { Host: 'lifepilot.example.test', Origin: 'https://foreign.example.test' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.cookie, undefined);
  const crossSite = await http('/api/state', { headers: { Host: 'lifepilot.example.test', Origin: publicOrigin, 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(crossSite.status, 403);

  const proxy = { Host: 'lifepilot.example.test', Origin: publicOrigin };
  const first = await http('/api/state', { headers: proxy });
  const second = await http('/api/state', { headers: proxy });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(second.status, 200, JSON.stringify(second.data));
  assert.equal(first.data.mode, 'demo');
  assert(first.data.demo && first.data.terms.length && first.data.courses.length);
  assert.match(first.cookie, /^lifepilot-demo=/);
  assert.match(first.cookie, /HttpOnly/);
  assert.match(first.cookie, /SameSite=Strict/);
  assert.match(first.cookie, /Secure/);
  assert.notEqual(first.cookie, second.cookie);
  assert(first.data.integrations.every(provider => !provider.configured));
  const sessionA = { ...proxy, ...cookieHeader(first) };
  const sessionB = { ...proxy, ...cookieHeader(second) };
  const createdA = await post(http, '/api/tasks', { title: 'Session A private task' }, sessionA);
  const createdB = await post(http, '/api/tasks', { title: 'Session B private task' }, sessionB);
  assert.equal(createdA.status, 200, JSON.stringify(createdA.data));
  assert.equal(createdB.status, 200, JSON.stringify(createdB.data));
  for (const [headers, title, other] of [[sessionA, 'Session A private task', 'Session B private task'],
    [sessionB, 'Session B private task', 'Session A private task']]) {
    const { data } = await http('/api/state', { headers });
    assert(data.tasks.some(task => task.title === title));
    assert(!data.tasks.some(task => task.title === other));
  }

  const reset = await post(http, '/api/demo/reset', {}, sessionA);
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  assert.deepEqual(reset.data.state.terms.map(term => term.id), first.data.terms.map(term => term.id));
  assert(!reset.data.state.tasks.some(task => task.title === 'Session A private task'));
  const untouched = await http('/api/state', { headers: sessionB });
  assert(untouched.data.tasks.some(task => task.title === 'Session B private task'));
});

test('personal workbench requires its operator session even without any Skill client', async t => {
  const http = await listen(t, createApplication({ file: ':memory:', mode: 'personal', startJobs: false,
    env: { AGENT_SEED_DEMO: 'false', AGENT_TIME_ZONE: 'UTC', AGENT_WORKBENCH_TOKEN: operatorToken } }));
  const denied = await http('/api/state');
  assert.equal(denied.status, 401);
  assert.equal(denied.data.code, 'WORKBENCH_AUTH_REQUIRED');
  assert.equal((await post(http, '/api/tasks', { title: 'Unauthenticated task' })).status, 401);
  assert.equal((await post(http, '/api/workbench/session', { token: 'bad-token' })).status, 401);
  const unlocked = await post(http, '/api/workbench/session', { token: operatorToken });
  assert.equal(unlocked.status, 200, JSON.stringify(unlocked.data));
  assert.match(unlocked.cookie, /HttpOnly/);
  assert.match(unlocked.cookie, /SameSite=Strict/);
  const operator = cookieHeader(unlocked);
  const state = await http('/api/state', { headers: operator });
  assert.equal(state.status, 200);
  assert.equal(state.data.mode, 'personal');
  assert.deepEqual(state.data.tasks, []);
  assert.equal((await post(http, '/api/demo/reset', {}, operator)).status, 404);
  assert.equal((await post(http, '/api/skill/v1', { tool: 'list_tools' })).status, 404);
});

test('confirmed course import dedupes equivalent rows and automatically replans around the course', async t => {
  const http = await listen(t, createApplication({ file: ':memory:', startJobs: false,
    env: { AGENT_SEED_DEMO: 'false', AGENT_TIME_ZONE: 'UTC' } }));
  const date = shiftDay(new Date().toISOString().slice(0, 10), 1);
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const profile = await http('/api/profile', { method: 'PATCH', body: { weekdays: [weekday] } });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  const term = await post(http, '/api/terms', { name: '导入测试学期', startDate: date, endDate: shiftDay(date, 19),
    slots: [{ id: 'lab', start: '09:00', end: '10:00' }] });
  assert.equal(term.status, 200, JSON.stringify(term.data));
  const task = await post(http, '/api/tasks', { title: '论文准备', estimateMinutes: 60 });
  assert.equal(task.status, 200, JSON.stringify(task.data));
  assert.equal(task.data.state.plan.blocks[0].start, `${date}T09:00:00.000Z`);

  const one = { title: '课程导入验证', weekday: weekday || 7, startSlotId: 'lab', endSlotId: 'lab', parity: 'all' };
  const two = { title: one.title, weekday: one.weekday, startTime: '09:00', endTime: '10:00', parity: 'all' };
  const input = { kind: 'schedule', termId: term.data.state.terms[0].id, courses: [one, two] };
  const imported = await post(http, '/api/intake/apply', input);
  assert.equal(imported.status, 200, JSON.stringify(imported.data));
  assert.equal(imported.data.imported, 1);
  assert.equal(imported.data.skipped, 1);
  assert.equal(imported.data.state.plan.blocks[0].start, `${date}T10:00:00.000Z`);
  const repeat = await post(http, '/api/intake/apply', input);
  assert.equal(repeat.status, 200, JSON.stringify(repeat.data));
  assert.equal(repeat.data.imported, 0);
  assert.equal(repeat.data.skipped, 2);
  const calendar = await http(`/api/calendar?startDate=${date}&endDate=${date}`);
  assert.equal(calendar.status, 200, JSON.stringify(calendar.data));
  const [course] = calendar.data.events.filter(event => event.source === 'course');
  assert.equal(calendar.data.events.filter(event => event.source === 'course').length, 1);
  assert.equal(course.start, `${date}T09:00:00.000Z`);
  assert(course.busy && course.fixed);
});
