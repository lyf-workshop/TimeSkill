import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { activateOnboardingUpgrade, ensureOnboardingService, getOnboardingState, suspendOnboardingUpgrade,
  verifyOnboardingClient } from '../../scripts/lifepilot-onboarding.mjs';

const project = fileURLToPath(new URL('../../', import.meta.url));
const current = JSON.parse(await readFile(join(project,'package.json'),'utf8')).version;

async function fixture(t) {
  const base = await realpath(tmpdir());
  const root = await mkdtemp(join(base,'timeskill-activation-test-'));
  t.after(async () => {
    const path = await realpath(root);
    assert(dirname(path) === base && basename(path).startsWith('timeskill-activation-test-'));
    await rm(path,{recursive:true,force:true,maxRetries:4});
  });
  return root;
}

async function startOld(t,root,state) {
  const script = join(root,'scripts','lifepilot-onboarding.mjs');
  await mkdir(dirname(script));
  await copyFile(join(project,'scripts','lifepilot-onboarding.mjs'),script);
  await symlink(join(project,'src'),join(root,'src'),process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(join(root,'package.json'),JSON.stringify({version:'0.0.1',type:'module'}));
  const worker = spawn(process.execPath,[script,'--serve',root],{windowsHide:true,stdio:'ignore'});
  // This test owns the handle, even if startup fails before creating its listener.
  t.after(async () => {
    if (worker.exitCode === null && worker.signalCode === null) {
      const exit = once(worker,'exit');
      worker.kill();
      await exit;
    }
  });
  const probe = () => fetch(state.url+'/_lifepilot_onboarding/health?nonce='+'f'.repeat(36))
    .then(response => response.json()).catch(() => null);
  for (let i=0;i<120;i++) {
    if ((await probe())?.ready) return probe;
    if (worker.exitCode !== null) throw Error('Isolated old service exited before startup');
    await wait(40);
  }
  throw Error('Isolated old service did not become ready');
}

test('suspend drains an owned service and activation restores the same workspace, port and credentials on new code', async t => {
  const root = await fixture(t);
  assert.deepEqual(await suspendOnboardingUpgrade({root}),{status:'inactive',version:current});
  assert.deepEqual(await activateOnboardingUpgrade({root}),{status:'inactive',version:current});
  await assert.rejects(stat(join(root,'data')),{code:'ENOENT'});
  const state = await getOnboardingState({root,port:0});
  const probe = await startOld(t,root,state);
  try {
    const before = await probe();
    assert.equal(before.runtime.version,'0.0.1');
    const identity = await verifyOnboardingClient(state,'codex',{identity:true});
    const settingsFile = join(state.stateDir,'settings.json');
    const saved = await readFile(settingsFile);
    await writeFile(join(root,'package.json'),JSON.stringify({version:current,type:'module'}));
    assert.equal((await probe()).runtime.version,'0.0.1');
    const retire = await fetch(state.url+'/_lifepilot_onboarding/retire',{method:'POST'});
    assert.equal(retire.status,401);
    // Keep an authenticated workflow request in progress until the retirement
    // attempt responds. Independent workers must finish their active requests.
    const loginBody = JSON.stringify({token:state.settings.workbenchToken});
    const login = request(state.url+'/api/workbench/session',{method:'POST',headers:{
      Expect:'100-continue','Content-Type':'application/json','Content-Length':Buffer.byteLength(loginBody)}});
    const accepted = once(login,'continue');
    const completed = once(login,'response');
    login.flushHeaders();
    try {
      await accepted;
      const nonce = 'a'.repeat(36);
      const signature = createHmac('sha256',state.settings.workbenchToken)
        .update(JSON.stringify(['retire',before.runtime.instance,nonce])).digest('hex');
      const busy = await fetch(state.url+'/_lifepilot_onboarding/retire',{method:'POST',
        headers:{Authorization:'LifePilot '+nonce+'.'+signature}});
      assert.equal(busy.status,409);
    } finally {
      login.end(loginBody);
      const [response] = await completed;
      response.resume();
      assert.equal(response.statusCode,200);
    }
    assert.deepEqual(await suspendOnboardingUpgrade({root}),{status:'suspended',version:current});
    assert.equal(await probe(),null);
    assert.equal((await suspendOnboardingUpgrade({root})).status,'suspended');
    await assert.rejects(ensureOnboardingService({root}),/正在更新/);
    assert.deepEqual(await activateOnboardingUpgrade({root}),{status:'running',version:current});
    const after = await probe();
    assert.equal(after.runtime.version,current);
    assert.notEqual(after.runtime.instance,before.runtime.instance);
    assert.notEqual(after.runtime.pid,before.runtime.pid);
    const reopened = await getOnboardingState({root});
    assert.equal(reopened.url,state.url);
    assert.deepEqual(await readFile(settingsFile),saved);
    assert.equal((await verifyOnboardingClient(reopened,'codex',{identity:true})).workspaceId,identity.workspaceId);
    assert.equal((await activateOnboardingUpgrade({root})).status,'running');
    assert.equal((await probe()).runtime.instance,after.runtime.instance);
    await assert.rejects(stat(join(state.stateDir,'runtime-activation.json')),{code:'ENOENT'});
  } finally {
    await suspendOnboardingUpgrade({root});
  }
});

test('activation also replaces a verified outdated service when dependencies did not need suspension', async t => {
  const root = await fixture(t);
  const state = await getOnboardingState({root,port:0});
  const probe = await startOld(t,root,state);
  try {
    const original = await probe();
    assert.deepEqual(await activateOnboardingUpgrade({root}),{status:'running',version:current});
    const after = await probe();
    assert.equal(after.runtime.version,current);
    assert.notEqual(after.runtime.instance,original.runtime.instance);
  } finally {
    await suspendOnboardingUpgrade({root});
  }
});

test('an unrelated listener is left alone and a verified legacy listener reports its one-time restart requirement', async t => {
  const root = await fixture(t);
  const state = await getOnboardingState({root,port:0});
  let legacy = false;
  const paths = [];
  const server = createServer((req,res) => {
    const url = new URL(req.url,state.url);
    paths.push(url.pathname);
    assert.equal(req.headers.authorization,undefined);
    if (!legacy) { res.end('{}'); return; }
    const revision = 'a'.repeat(64);
    const signature = createHmac('sha256',state.settings.workbenchToken)
      .update(JSON.stringify(['health',url.searchParams.get('nonce'),true,revision])).digest('hex');
    res.end(JSON.stringify({ready:true,revision,signature}));
  });
  server.listen(state.settings.port,'127.0.0.1');
  await once(server,'listening');
  try {
    await assert.rejects(suspendOnboardingUpgrade({root}),/无法验证/);
    await assert.rejects(activateOnboardingUpgrade({root}),/无法验证/);
    legacy = true;
    assert.equal((await suspendOnboardingUpgrade({root})).status,'restart-required');
    await assert.rejects(activateOnboardingUpgrade({root}),/旧服务/);
    assert.deepEqual(new Set(paths),new Set(['/_lifepilot_onboarding/health']));
    await assert.rejects(stat(join(state.stateDir,'runtime-activation.json')),{code:'ENOENT'});
  } finally { await new Promise(resolve => server.close(resolve)); }
});
