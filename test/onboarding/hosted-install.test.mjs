import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { configureHosting, createHostedLogin } from '../../scripts/workbench-host.mjs';
import { getOnboardingState, verifyOnboardingClient } from '../../scripts/lifepilot-onboarding.mjs';
import { requestWorkbenchLink } from '../../scripts/lifepilot-open-workbench.mjs';

test('hosting an existing managed workspace retains its identity and issues a single-use HTTPS login',async t=>{
  const root=await mkdtemp(join(tmpdir(),'timeagent-hosted-test-'));
  const state=await getOnboardingState({root,port:0});
  const script=fileURLToPath(new URL('../../scripts/lifepilot-onboarding.mjs',import.meta.url));
  const server=spawn(process.execPath,[script,'--serve',root],{stdio:'ignore',windowsHide:true});
  t.after(async()=>{
    if (server.exitCode===null && server.signalCode===null) {
      const done=once(server,'exit');server.kill();await done;
    }
    await rm(root,{recursive:true,force:true,maxRetries:3});
  });
  let initialized=false;
  for (let i=0;i<100 && !initialized;i++) {
    const r=await fetch(state.url+'/_lifepilot_onboarding/health?nonce='+'e'.repeat(36)).catch(()=>null);
    initialized=r?.ok && (await r.json()).ready;
    if (!initialized) await wait(60);
  }
  assert.ok(initialized);
  const previous=await verifyOnboardingClient(state,'codex',{identity:true});
  const personalLink = options => requestWorkbenchLink({ service: async () => state, client: 'codex', expected: previous.workspaceId, ...options });
  const calendar = await personalLink({ browserLocation: 'same-device', page: 'calendar' });
  assert.equal(new URL(calendar.url).origin, state.url);
  assert.match(new URL(calendar.url).hash, /^#open-calendar=[A-Za-z0-9_-]{43}$/);
  assert.equal(calendar.access, 'local');
  const localTicket = new URL(calendar.url).hash.split('=')[1];
  const unlockedCalendar = await fetch(state.url + '/api/workbench/calendar-launch/redeem', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: localTicket }) });
  assert.equal(unlockedCalendar.status, 200);
  const calendarState = await fetch(state.url + '/api/timeagent/state', { headers: { Cookie: unlockedCalendar.headers.get('set-cookie').split(';')[0] } });
  const data = await calendarState.json();
  assert.equal(data.state.workspaceId, previous.workspaceId);
  assert(!JSON.stringify(data).includes(localTicket));
  const domain='https://student.example.test:8443';
  const options={root,env:{}};
  const hosted=await configureHosting(domain,options);
  const hostedAgentLink = await personalLink({ page: 'home' });
  assert.equal(new URL(hostedAgentLink.url).origin, domain);
  assert.equal(hostedAgentLink.access, 'hosted');
  const mcp = fileURLToPath(new URL('../../scripts/lifepilot-mcp.mjs', import.meta.url));
  const rpc = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params });
  const bridge = spawnSync(process.execPath, [mcp], {
    env: { ...process.env, LIFEPILOT_URL: state.url, LIFEPILOT_SKILL_TOKEN: state.settings.clients.openclaw },
    input: [rpc(1, 'initialize', { protocolVersion: '2025-11-25' }), rpc(2, 'tools/list', {}),
      rpc(3, 'tools/call', { name: 'open_workbench', arguments: { page: 'calendar' } })].join('\n') + '\n',
    timeout: 8000, encoding: 'utf8', windowsHide: true,
  });
  assert.equal(bridge.status, 0);
  const [hello, catalog, opened] = bridge.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line).result);
  assert.equal(hello.serverInfo.name, 'lifepilot');
  assert(catalog.tools.some(tool => tool.name === 'open_workbench'));
  const mcpLink = opened.structuredContent.result;
  assert.equal(mcpLink.workspaceId, previous.workspaceId);
  assert.equal(new URL(mcpLink.url).origin, domain);
  assert.match(new URL(mcpLink.url).hash, /^#open-calendar=[A-Za-z0-9_-]{43}$/);
  assert.equal(hosted.workspaceId,previous.workspaceId);
  assert.equal(hosted.bookmark,domain+'/#home');
  assert.ok((await readFile(hosted.file,'utf8')).includes('reverse_proxy 127.0.0.1:'+state.settings.port));
  const link=new URL(await createHostedLogin(options));
  assert.equal(link.origin,domain);
  const ticket=link.hash.slice('#open-workbench='.length);
  assert.match(ticket,/^[A-Za-z0-9_-]{43}$/);
  const redeem=()=>new Promise((resolve,reject)=>{
    const req=request(state.url+'/api/workbench/calendar-launch/redeem',{method:'POST',headers:{
      Host:new URL(domain).host,Origin:domain,'X-Forwarded-Proto':'https','Content-Type':'application/json',
    }},res=>{res.resume();res.on('end',()=>resolve(res));});req.on('error',reject);req.end(JSON.stringify({ticket}));
  });
  const unlocked=await redeem();
  assert.equal(unlocked.statusCode,200);
  assert.match(unlocked.headers['set-cookie'][0],/; Secure/);
  assert.notEqual((await redeem()).statusCode,200);
  const disabled=await configureHosting(null,options);
  assert.equal(disabled.workspaceId,previous.workspaceId);
  assert.equal(disabled.bookmark,undefined);
  await assert.rejects(createHostedLogin(options),/尚未启用/);
});

test('a manual personal workspace is never silently replaced with an empty managed database',async t=>{
  const root=await mkdtemp(join(tmpdir(),'timeagent-hosted-test-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  await writeFile(join(root,'.env'),'AGENT_MODE=personal\nAGENT_DB_FILE=/my/real/database.sqlite\n');
  await assert.rejects(configureHosting('https://student.example.test',{root,env:{}}),/手工管理/);
  await assert.rejects(stat(join(root,'data','onboarding','settings.json')),{code:'ENOENT'});
});
