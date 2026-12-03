import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { existingWorkbench, issueWorkbenchLaunch } from '../../scripts/lifepilot-open-workbench.mjs';
import { connectRemoteWorkbench, remoteCommand, startWorkbenchRelay } from '../../scripts/lifepilot-workbench-access.mjs';

test('an installation receipt with a missing database cannot start a replacement workspace', async () => {
  const root = await mkdtemp(join(tmpdir(),'timeagent-moved-workspace-'));
  const data = join(root,'data','onboarding'), settings = join(data,'settings.json');
  await mkdir(data,{recursive:true});
  await writeFile(settings,'{}');
  try {
    await assert.rejects(existingWorkbench({root}),/配置或数据库/);
    await assert.rejects(access(join(data,'workspace.sqlite')), {code:'ENOENT'});
  } finally {
    await rm(settings);
    await rmdir(data);
    await rmdir(join(root,'data'));
    await rmdir(root);
  }
});

test('connection commands use the selected service directory, client and workspace identity', () => {
  const expected = randomUUID();
  const options = { expected, project: "/srv/My team's workbench", container: 'calendar-1', client: 'codex' };
  assert.deepEqual(remoteCommand(options, 'ticket'), ['docker','exec','-i','calendar-1','node',
    options.project + '/scripts/lifepilot-workbench-access.mjs','ticket',expected,'codex']);
  const ssh = remoteCommand({...options,ssh:'owner@calendar-host'}, 'socket');
  assert.equal(ssh[0], 'ssh');
  assert.equal(ssh.at(-2), 'owner@calendar-host');
  assert(ssh.at(-1).includes("'docker' 'exec' '-i'"));
  assert(ssh.at(-1).includes("team'\\''s"));
  assert(ssh.includes('StrictHostKeyChecking=yes'));
  assert.throws(() => remoteCommand({...options,ssh:'-F'}, 'ticket'), /SSH/);
  assert.throws(() => remoteCommand({...options,project:'relative'}, 'ticket'), /绝对路径/);
  assert.throws(() => remoteCommand({...options,expected:'unknown'}, 'socket'), /编号/);
});

test('the browser authenticates through a private relay and sees the actual Agent import', async t => {
  const owner = randomUUID(), token = randomUUID();
  const app = createApplication({mode:'personal', file:':memory:', startJobs:false, env:{
    AGENT_WORKBENCH_TOKEN:owner, AGENT_SEED_DEMO:'false',
    AGENT_SKILL_CLIENTS:JSON.stringify([{id:'openclaw',token,tools:['timeagent_import_ics','timeagent_list_events']}]),
  }});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  const port = app.server.address().port;
  const upstream = new URL('http://127.0.0.1:'+port);
  let relay;
  t.after(async () => { relay?.close(); await app.close(); });
  const call = (origin,path,body,headers={}) => fetch(new URL(path,origin),{
    method:body?'POST':'GET',headers:{'Content-Type':'application/json',...headers},body:body && JSON.stringify(body)
  });
  const asAgent = async (tool,args={}) => {
    const response = await call(upstream,'/api/skill/v1',{tool,arguments:args,requestId:randomUUID()},{Authorization:'Bearer '+token});
    assert.equal(response.status,200);
    return (await response.json()).result;
  };
  const {workspaceId} = await asAgent('list_tools');
  const text = ['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:relay-fixture@timeagent',
    'DTSTART:20270106T140000','DTEND:20270106T150000','SUMMARY:模辩排练','END:VEVENT','END:VCALENDAR'].join('\r\n');
  assert.equal((await asAgent('timeagent_import_ics',{text})).created,1);
  const {events} = await asAgent('timeagent_list_events',{calendarScope:'workspace',start:'2027-01-06',end:'2027-01-07'});
  assert.equal(events.length,1);
  const state = {url:upstream.origin,settings:{workbenchToken:owner}};
  await assert.rejects(issueWorkbenchLaunch(state,randomUUID()), /不一致/);
  const {ticket} = await issueWorkbenchLaunch(state,workspaceId);
  relay = await startWorkbenchRelay({workspaceId,upstream,openSocket() {
    const socket=connect(port,'127.0.0.1');
    return Duplex.from({readable:socket,writable:socket});
  }});
  const local = new URL(relay.bookmark);
  const statePath = '/api/timeagent/state', redeem = '/api/workbench/calendar-launch/redeem';
  assert.notEqual(local.port,upstream.port);
  assert.equal((await call(local,statePath)).status,401);
  assert.equal((await call(local,statePath,undefined,{Authorization:'Bearer '+owner})).status,401);
  assert.equal((await call(local,redeem,{ticket},{Origin:'https://other.invalid'})).status,403);
  const session = await call(local,redeem,{ticket},{Origin:local.origin});
  assert.equal(session.status,200);
  const cookie = session.headers.get('set-cookie');
  assert(cookie.startsWith('timeagent-'+workspaceId+'='));
  assert.match(cookie, /HttpOnly; SameSite=Strict; Path=\/api/);
  const auth = cookie.split(';')[0];
  assert.equal((await call(local,statePath,undefined,{Cookie:auth.replace('timeagent-'+workspaceId,'banxing-workbench')})).status,401);
  const browser = await call(local,statePath,undefined,{Cookie:auth});
  assert.equal(browser.status,200);
  const personal = (await browser.json()).state;
  assert.equal(personal.workspaceId, workspaceId);
  assert.equal(personal.events.length, 1);
  assert.equal(personal.events[0].title, events[0].title);
  assert.equal(personal.events[0].id, events[0].seriesId ?? events[0].id);
  assert.equal((await call(local,redeem,{ticket})).status,401);
});

test('the relay opens the home bookmark and supports older calendar-only installations', async () => {
  const expected=randomUUID();
  const reply={workspaceId:expected,serviceOrigin:'http://127.0.0.1:4313',ticket:'c'.repeat(43)};
  for (const [page,homeLaunch,shouldOpen] of [['home',true,true],['home',undefined,false],['calendar',undefined,true]]) {
    const command=()=>[process.execPath,'-e','process.stdout.write(process.argv[1])',JSON.stringify({...reply,homeLaunch})];
    let received;
    const connection=await connectRemoteWorkbench({expected,page},{command,open:url=>{received=new URL(url);return true;}});
    try {
      assert.equal(new URL(connection.result.url).hash,'#'+page);
      assert.equal(connection.result.status,shouldOpen?'opened':'needs-browser');
      assert.equal(received?.hash,shouldOpen?(page==='home'?'#open-workbench=':'#open-calendar=')+reply.ticket:undefined);
      assert(!JSON.stringify(connection.result).includes(reply.ticket));
    } finally {connection.relay.close();}
  }
});
