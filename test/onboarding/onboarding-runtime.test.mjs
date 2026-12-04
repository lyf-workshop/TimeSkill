import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { callIntegration, getIntegrations } from '../../src/server/integrations.mjs';
import {
  ensureOnboardingService, getOnboardingState, listOnboardingIntegrations, readCalendarChoices, rememberCalendarDefault,
  saveOnboardingCalendar, saveOnboardingIntegration, verifyOnboardingClient,
} from '../../scripts/lifepilot-onboarding.mjs';

const oauth = (prefix, id) => ({
  [`${prefix}_CLIENT_ID`]: `client-${id}`,
  [`${prefix}_CLIENT_SECRET`]: `secret-${id}`,
  [`${prefix}_REFRESH_TOKEN`]: `refresh-${id}`,
});

test('Google adapters use only the scoped credentials of the requested service', async () => {
  const google = ['google-calendar', 'gmail', 'google-tasks'];
  const env = { ...oauth('GOOGLE_CALENDAR', 'calendar'), ...oauth('GMAIL', 'gmail'), ...oauth('GOOGLE_TASKS', 'tasks') };
  const requests = [];
  const fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      const id = options.body.get('refresh_token').replace('refresh-', '');
      assert.equal(options.body.get('client_id'), `client-${id}`);
      assert.equal(options.body.get('client_secret'), `secret-${id}`);
      return Response.json({ access_token: `token-${id}` });
    }
    requests.push([url.hostname, options.headers.Authorization]);
    return Response.json({});
  };
  await Promise.all([
    callIntegration('google_calendar_list', { start: '2026-11-29T09:00:00Z', end: '2026-11-30T09:00:00Z' }, { env, fetch }),
    callIntegration('gmail_search', { query: 'test' }, { env, fetch }),
    callIntegration('google_tasks_list', {}, { env, fetch }),
  ]);
  assert.deepEqual(Object.fromEntries(requests), {
    'www.googleapis.com': 'Bearer token-calendar', 'gmail.googleapis.com': 'Bearer token-gmail', 'tasks.googleapis.com': 'Bearer token-tasks',
  });
  assert.deepEqual(getIntegrations(oauth('GMAIL', 'gmail')).filter(item => item.configured).map(item => item.id), ['gmail']);
  const legacy = { ...oauth('GOOGLE', 'legacy'), GMAIL_REFRESH_TOKEN: 'incomplete' };
  assert.deepEqual(getIntegrations(legacy).filter(item => item.configured).map(item => item.id), google.filter(id => id !== 'gmail'));
});

const fixture = `
import { appendFileSync } from 'node:fs';
const ordinary = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.hostname === '127.0.0.1') return ordinary(input, options);
  const method = options.method || 'GET';
  if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/primary/events') && method === 'GET'
      && options.headers.Authorization === 'Bearer calendar-for-testing') return Response.json({ items: [], summary: 'Study' });
  if (url.hostname === 'accounts.feishu.cn' && url.pathname === '/oauth/v3/token' && method === 'POST'
      && options.body.get('refresh_token') === 'refresh-feishu' && options.body.get('grant_type') === 'refresh_token') {
    appendFileSync(process.env.FAKE_FEISHU_REFRESH_COUNT, '1');
    return Response.json({ code: 0, access_token: 'feishu-fresh', refresh_token: 'feishu-rotated', expires_in: 7200 });
  }
  if (url.hostname === 'open.feishu.cn' && method === 'GET' && options.headers.Authorization === 'Bearer feishu-fresh') {
    return Response.json({ code: 0, data: { items: [] } });
  }
  if (url.hostname === 'api.github.com' && url.pathname === '/repos/lifepilot/project/issues' && method === 'POST') {
    appendFileSync(process.env.FAKE_GITHUB_WRITES, '1');
    return Response.json({ id: 71, number: 7, title: JSON.parse(options.body).title, state: 'open' });
  }
  throw new Error('Fixture blocked an unexpected external request');
};
`;

function isolatedWorker(root, file, count, writes) {
  const script = fileURLToPath(new URL('../../scripts/lifepilot-onboarding.mjs', import.meta.url));
  const worker = spawn(process.execPath, ['--import', pathToFileURL(file).href, script, '--serve', root], {
    env: { ...process.env, FAKE_FEISHU_REFRESH_COUNT: count, FAKE_GITHUB_WRITES: writes },
    stdio: 'ignore', windowsHide: true,
  });
  return worker;
}

async function stop(worker) {
  if (!worker || worker.exitCode !== null || worker.signalCode !== null) return;
  const exited = once(worker, 'exit');
  worker.kill();
  await exited;
}

async function ready(workspace, worker) {
  // Wait for the child socket so this test never launches an unowned worker.
  for (let retry = 0; retry < 60; retry++) {
    if (worker.exitCode !== null || worker.signalCode !== null) throw new Error('Isolated onboarding runtime exited.');
    const response = await fetch(`${workspace.url}/_lifepilot_onboarding/health?nonce=${'f'.repeat(36)}`).catch(() => null);
    if (response?.ok) return;
    await wait(40);
  }
  throw new Error('Isolated onboarding runtime did not bind its port.');
}

async function clean(root, base) {
  const path = await realpath(root);
  if (dirname(path) === base && basename(path).startsWith('lifepilot-managed-test-')) {
    await rm(path, { recursive: true, force: true, maxRetries: 3 });
  }
}

test('calendar preferences survive restart, preserve the previous single calendar, and stop unqualified external access in local mode', async () => {
  const base = await realpath(tmpdir());
  const root = await mkdtemp(join(base, 'lifepilot-managed-test-'));
  const source = join(root, 'fixture.mjs');
  const start = () => isolatedWorker(root, source, join(root, 'feishu'), join(root, 'github'));
  let worker;
  try {
    assert.deepEqual(await readCalendarChoices({ root }), { preferred: null, choices: [] });
    await assert.rejects(readFile(join(root, 'data', 'onboarding', 'settings.json')), { code: 'ENOENT' });
    const workspace = await getOnboardingState({ root, port: 0 });
    await writeFile(source, fixture);
    worker = start();
    await ready(workspace, worker);
    await saveOnboardingCalendar('google', { GOOGLE_ACCESS_TOKEN: 'calendar-for-testing' }, { root });
    await saveOnboardingCalendar('icloud', { ICLOUD_CALENDAR_USERNAME: 'abc@example.invalid',
      ICLOUD_CALENDAR_APP_PASSWORD: 'testing-only', ICLOUD_CALENDAR_ID: 'course' }, { root });
    const choices = await readCalendarChoices({ root });
    assert.equal(choices.preferred, 'google');
    assert.equal(choices.choices.length, 2);
    const sync = () => fetch(workspace.url + '/api/skill/v1', { method: 'POST',
      headers: { Authorization: 'Bearer ' + workspace.settings.clients.openclaw, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'sync_calendar', arguments: {} }) });
    const result = await (await sync()).json();
    assert.equal(result.result.calendarName, 'Study');
    assert.equal(result.result.provider, 'google-calendar');
    const google = choices.choices.find(choice => choice.provider === 'google');
    await assert.rejects(rememberCalendarDefault({ ...google, revision: 'stale' }, { root }), /发生了变化/);
    await rememberCalendarDefault({ provider: 'local' }, { root });
    assert.equal((await sync()).status, 409);
    await stop(worker);
    worker = start();
    await ready(workspace, worker);
    await ensureOnboardingService({ root });
    assert.equal((await readCalendarChoices({ root })).preferred, 'local');
    assert.equal((await sync()).status, 409);
    await rememberCalendarDefault(google, { root });
    assert.equal((await (await sync()).json()).result.eventsSynced, 0);
  } finally {
    await stop(worker);
    await clean(root, base);
  }
});

test('a local operator selects saved calendar bindings, and a stale browser cannot select a replaced account', async () => {
  const base = await realpath(tmpdir());
  const root = await mkdtemp(join(base, 'lifepilot-managed-test-'));
  const source = join(root, 'fixture.mjs');
  const calls = join(root, 'calendar-calls');
  let worker;
  try {
    const workspace = await getOnboardingState({root, port:0});
    await writeFile(calls, '');
    await writeFile(source, fixture + `
      const testFetch = globalThis.fetch;
      globalThis.fetch = (url, options) => {
        if (new URL(url).hostname !== '127.0.0.1') appendFileSync(${JSON.stringify(calls)}, '1');
        return testFetch(url, options);
      };`);
    worker = isolatedWorker(root, source, join(root, 'feishu'), join(root, 'github'));
    await ready(workspace, worker);
    let cookie;
    const request = (path, input) => fetch(workspace.url + '/api/' + path, {method:input ? 'POST' : 'GET',
      headers:{'Content-Type':'application/json', ...(cookie && {Cookie:cookie})}, body:input && JSON.stringify(input)});
    const choose = (provider, defaultBinding) => request('timeagent/calendar-default',{provider,defaultBinding});
    assert.equal((await choose('local')).status, 401);
    const session = await request('workbench/session',{token:workspace.settings.workbenchToken});
    cookie = session.headers.get('set-cookie').split(';')[0];
    const list = async () => (await request('timeagent/integrations')).json();
    assert.deepEqual((await list()).calendarDefault,{canChoose:true,provider:null});
    assert.equal((await choose('icloud-calendar','unknown')).status,409);
    assert.equal((await choose('github')).status,400);
    assert.equal((await choose('local')).status,200);
    await ensureOnboardingService({root});
    assert.equal((await (await request('timeagent/state?overview=1')).json()).overview.localCalendarSelected,true);
    await saveOnboardingCalendar('google',{GOOGLE_ACCESS_TOKEN:'calendar-for-testing'},{root});
    await saveOnboardingCalendar('icloud',{ICLOUD_CALENDAR_USERNAME:'test@example.invalid',ICLOUD_CALENDAR_APP_PASSWORD:'fixture',ICLOUD_CALENDAR_ID:'study'},{root});
    const data = await list();
    const google = data.integrations.find(item => item.id === 'google-calendar');
    const icloud = data.integrations.find(item => item.id === 'icloud-calendar');
    assert(google.defaultBinding && icloud.defaultBinding);
    const before = await readFile(calls,'utf8');
    for (const calendar of [icloud,google]) {
      const response = await choose(calendar.id,calendar.defaultBinding);
      assert.equal(response.status,200);
      assert.equal((await response.json()).calendarDefault.provider,calendar.id);
      await ensureOnboardingService({root});
      assert.equal((await list()).calendarDefault.provider,calendar.id);
      assert.equal((await (await request('timeagent/state?overview=1')).json()).overview.localCalendarSelected,undefined);
    }
    assert.equal(await readFile(calls,'utf8'),before);
    // Emulate the time between a concurrent account change on disk and its service reload.
    await saveOnboardingCalendar('icloud',{ICLOUD_CALENDAR_USERNAME:'other@example.invalid',ICLOUD_CALENDAR_APP_PASSWORD:'fixture',ICLOUD_CALENDAR_ID:'work'},{root,reload:false});
    assert.equal((await choose(icloud.id,icloud.defaultBinding)).status,409);
    assert.equal((await readCalendarChoices({root})).preferred,'google');
  } finally {
    await stop(worker);
    await clean(root,base);
  }
});

test('a verified legacy runtime requests a restart without retrying or sending credentials', async () => {
  const base = await realpath(tmpdir());
  const root = await mkdtemp(join(base, 'lifepilot-managed-test-'));
  let listener;
  try {
    const state = await getOnboardingState({ root, port: 0 });
    let requests = 0;
    listener = createServer((req, res) => {
      requests++;
      const url = new URL(req.url, state.url);
      assert.equal(url.pathname, '/_lifepilot_onboarding/health');
      assert.equal(req.headers.authorization, undefined);
      const revision = '-:-';
      const proof = ['health', url.searchParams.get('nonce'), true, revision];
      const signature = createHmac('sha256', state.settings.workbenchToken).update(JSON.stringify(proof)).digest('hex');
      res.end(JSON.stringify({ ready: true, revision, signature }));
    });
    listener.listen(state.settings.port, '127.0.0.1');
    await once(listener, 'listening');
    await assert.rejects(ensureOnboardingService({ root }), {
      message: '正在运行的 LifePilot 服务版本较旧，请重启该本机服务后重试。',
    });
    assert.equal(requests, 1);
  } finally {
    if (listener?.listening) await new Promise(resolve => listener.close(resolve));
    await clean(root, base);
  }
});

test('existing workspaces keep their identity while three new MCP clients share the calendar with distinct credentials', async () => {
  const base = await realpath(tmpdir());
  const root = await mkdtemp(join(base, 'lifepilot-managed-test-'));
  let worker;
  try {
    const { stateDir, settings } = await getOnboardingState({ root, port: 0 });
    const original = { ...settings, clients: { codex: settings.clients.codex, openclaw: settings.clients.openclaw } };
    const file = join(stateDir, 'settings.json');
    await writeFile(file, JSON.stringify(original));
    const [workspace, simultaneous] = await Promise.all([getOnboardingState({ root }), getOnboardingState({ root })]);
    assert.deepEqual(workspace.settings, simultaneous.settings);
    assert.equal(await readFile(file, 'utf8'), JSON.stringify(original));
    assert.equal(new Set([settings.workbenchToken, ...Object.values(workspace.settings.clients)]).size, 6);
    assert.equal(workspace.settings.clients.codex, original.clients.codex);
    assert.equal(workspace.settings.clients.openclaw, original.clients.openclaw);
    const fixturePath = join(root, 'fixture.mjs');
    await writeFile(fixturePath, fixture);
    worker = isolatedWorker(root, fixturePath, join(root, 'unused-count'), join(root, 'unused-writes'));
    await ready(workspace, worker);
    const { workspaceId } = await verifyOnboardingClient(workspace, 'codex', { identity: true });
    const bridge = new URL('../../scripts/lifepilot-connected-mcp.mjs', import.meta.url);
    const entry = 'import { startConnectedMcp } from ' + JSON.stringify(bridge.href)
      + '; await startConnectedMcp(process.argv[1], {root:process.argv[2]});';
    const event = { title: '跨客户端模辩', start: '2027-01-04T14:00', end: '2027-01-04T15:00', type: 'meeting' };
    for (const client of ['claude', 'gemini', 'qoder']) {
      const info = await verifyOnboardingClient(workspace, client, { identity: true });
      assert.equal(info.workspaceId, workspaceId);
      const rpc = (id, method, params) => JSON.stringify({ id, jsonrpc: '2.0', method, params });
      const messages = [rpc(1, 'initialize', { protocolVersion: '2025-11-25' }), rpc(2, 'tools/list', {})];
      if (client === 'claude') messages.push(rpc(3, 'tools/call', {
        name: 'timeagent_create_event', arguments: { ...event, lifepilotRequestId: 'multi-agent-debate' },
      }));
      messages.push(rpc(4, 'tools/call', { name: 'timeagent_list_events',
        arguments: { start: '2027-01-04', end: '2027-01-05', calendarScope: 'workspace' } }));
      const child = spawnSync(process.execPath, ['--input-type=module', '--eval', entry, client, root], {
        input: messages.join('\n') + '\n', encoding: 'utf8', windowsHide: true, timeout: 12000,
      });
      assert.equal(child.status, 0, child.stderr);
      const answers = child.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line).result);
      assert(answers[1].tools.some(tool => tool.name === 'open_workbench'));
      const records = answers.at(-1).structuredContent.result.events;
      assert.deepEqual(records.map(record => record.title), [event.title]);
    }
    await assert.rejects(verifyOnboardingClient(workspace, 'unknown'), /不支持/);
  } finally {
    await stop(worker);
    await clean(root, base);
  }
});

test('managed providers verify before saving, expose scoped tools, and persist rotating Feishu credentials', async () => {
  const base = await realpath(tmpdir());
  const root = await mkdtemp(join(base, 'lifepilot-managed-test-'));
  const options = { root, port: 0, reload: false };
  const fixturePath = join(root, 'fixture.mjs');
  const count = join(root, 'feishu-calls.txt');
  const writes = join(root, 'github-writes.txt');
  const verified = [];
  const fetchFixture = async (input, request) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: request.body.get('refresh_token') });
    verified.push([url.hostname, request.method]);
    if (request.headers.Authorization === 'Bearer invalid') return Response.json({}, { status: 401 });
    return Response.json(url.hostname === 'open.feishu.cn' ? { code: 0 } : {});
  };
  let worker;
  try {
    const workspace = await getOnboardingState(options);
    await writeFile(fixturePath, fixture);
    worker = isolatedWorker(root, fixturePath, count, writes);
    await ready(workspace, worker);
    await ensureOnboardingService({ root });
    const before = await verifyOnboardingClient(workspace, 'codex');
    assert(!before.some(tool => tool.name === 'gmail_search' || tool.name === 'github_issue_create'));
    await Promise.all([
      saveOnboardingIntegration('gmail', oauth('GMAIL', 'gmail'), { ...options, fetch: fetchFixture }),
      saveOnboardingIntegration('google-tasks', oauth('GOOGLE_TASKS', 'tasks'), { ...options, fetch: fetchFixture }),
      saveOnboardingIntegration('notion', { NOTION_TOKEN: 'notion-auth' }, { ...options, fetch: fetchFixture }),
      saveOnboardingIntegration('feishu', {
        ...oauth('FEISHU', 'feishu'), FEISHU_USER_ACCESS_TOKEN: 'feishu-auth', FEISHU_ACCESS_EXPIRES_AT: Date.now() + 1000,
      }, { ...options, fetch: fetchFixture }),
      saveOnboardingIntegration('github', { GITHUB_TOKEN: 'github-auth', GITHUB_OWNER: 'lifepilot', GITHUB_REPO: 'project' },
        { ...options, fetch: fetchFixture }),
    ]);
    assert.deepEqual(await listOnboardingIntegrations(options), ['gmail', 'google-tasks', 'notion', 'feishu', 'github']);
    assert.deepEqual(Object.fromEntries(verified), {
      'gmail.googleapis.com': 'GET', 'tasks.googleapis.com': 'GET', 'api.notion.com': 'POST',
      'open.feishu.cn': 'GET', 'api.github.com': 'GET',
    });
    const githubFile = join(workspace.stateDir, 'integration-github.json');
    const beforeFailure = await readFile(githubFile, 'utf8');
    await assert.rejects(saveOnboardingIntegration('github', {
      GITHUB_TOKEN: 'invalid', GITHUB_OWNER: 'lifepilot', GITHUB_REPO: 'project',
    }, { ...options, fetch: fetchFixture }), /未能验证/);
    assert.equal(await readFile(githubFile, 'utf8'), beforeFailure);
    await ensureOnboardingService({ root });
    const tools = await verifyOnboardingClient(workspace, 'openclaw');
    for (const name of ['gmail_search', 'gmail_send_draft', 'google_tasks_list', 'notion_search', 'feishu_tasks_list', 'github_issue_create']) {
      assert(tools.some(tool => tool.name === name), name);
    }
    assert(!tools.some(tool => tool.name === 'notion_create_page' || tool.name === 'sync_calendar'));
    const skill = (client, tool, args = {}, requestId) => fetch(`${workspace.url}/api/skill/v1`, {
      method: 'POST', headers: { Authorization: `Bearer ${workspace.settings.clients[client]}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool, arguments: args, requestId }),
    });
    const feishu = await Promise.all(['codex', 'openclaw'].map(client => skill(client, 'feishu_tasks_list')));
    assert(feishu.every(res => res.ok));
    assert.equal(await readFile(count, 'utf8'), '1');
    const feishuRecord = JSON.parse(await readFile(join(workspace.stateDir, 'integration-feishu.json'), 'utf8'));
    const rotated = JSON.parse(await readFile(join(workspace.stateDir, `integration-feishu-tokens-${feishuRecord.revision}.json`), 'utf8'));
    assert.equal(rotated.FEISHU_REFRESH_TOKEN, 'feishu-rotated');
    assert.equal(rotated.FEISHU_USER_ACCESS_TOKEN, 'feishu-fresh');
    assert.equal((await skill('codex', 'github_issue_create', { repo: 'other', title: 'Blocked' }, 'scope')).status, 403);

    const pending = [];
    for (const title of ['Approved', 'Pending']) {
      const response = await skill('codex', 'github_issue_create', { title }, title);
      assert.equal(response.status, 200);
      pending.push((await response.json()).result.approvalId);
    }
    const login = await fetch(`${workspace.url}/api/workbench/session`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: workspace.settings.workbenchToken }),
    });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const operator = (route, body) => fetch(`${workspace.url}/api/${route}`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const approved = await operator(`approvals/${pending[0]}`, { decision: 'approve' });
    assert.equal(approved.status, 200);
    const activity = (await approved.json()).state.activity.find(item => item.undoable && item.title.includes('GitHub'));
    assert(activity);

    await saveOnboardingIntegration('github', { GITHUB_TOKEN: 'github-new', GITHUB_OWNER: 'lifepilot', GITHUB_REPO: 'project' },
      { ...options, fetch: fetchFixture });
    await ensureOnboardingService({ root });
    assert.equal((await operator(`approvals/${pending[1]}`, { decision: 'approve' })).status, 409);
    assert.equal((await operator(`activity/${activity.id}/undo`, {})).status, 409);
    assert.equal(await readFile(writes, 'utf8'), '1');
    await stop(worker);
    worker = isolatedWorker(root, fixturePath, count, writes);
    await ready(workspace, worker);
    await ensureOnboardingService({ root });
    assert.equal((await skill('codex', 'feishu_tasks_list')).status, 200);
    assert.equal(await readFile(count, 'utf8'), '1');
  } finally {
    await stop(worker);
    await clean(root, base);
  }
});
