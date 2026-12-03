import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createApplication } from '../../src/server/index.mjs';
import { createSkillApi } from '../../src/server/skill-api.mjs';
import { createStore } from '../../src/server/workspace.mjs';

const coach = {
  id: 'study-coach',
  token: 'mock-study-coach-capability-token-1234567890',
  tools: ['list_tools', 'get_proposal_status', 'get_agenda', 'list_tasks', 'list_goals', 'simulate_change', 'create_task', 'create_goal_plan'],
};
const releaseBot = {
  id: 'release-bot',
  token: 'mock-release-bot-capability-token-1234567890',
  tools: ['list_tools', 'get_proposal_status', 'github_issues_list', 'github_issue_create'],
};
const workbenchToken = 'mock-workbench-session-token-1234567890';
const providerToken = 'mock-github-test-token';
const trustedRepo = { owner: 'studio', repo: 'release' };
const cli = fileURLToPath(new URL('../../.agents/skills/banxing-personal-workspace/scripts/banxing.mjs', import.meta.url));
const run = promisify(execFile);

test('only a scoped personal client can mint a browser link, and link material never enters the workspace', async t => {
  const owner = { id: 'owner-agent', token: 'mock-personal-agent-token-000000000000001', tools: ['open_workbench'] };
  const env = { AGENT_SEED_DEMO: 'false', AGENT_WORKBENCH_TOKEN: workbenchToken, AGENT_SKILL_CLIENTS: JSON.stringify([coach, owner]) };
  const store = createStore(':memory:', env);
  t.after(() => store.close());
  const calls = [];
  const marker = 'private-test-fragment';
  const openWorkbenchLink = async input => {
    calls.push(input);
    if (input.browserLocation === 'remote') throw new Error(marker);
    if (input.page === 'calendar') return { status: 'preparing', retryAfterSeconds: 2 };
    return { url: 'https://example.test/#open-workbench=' + marker, access: 'hosted' };
  };
  const api = createSkillApi(store, env, { requireOperator: true, openWorkbenchLink });
  const as = (client, tool, args = {}) => api.invoke(api.auth('Bearer ' + client.token), { tool, arguments: args });
  const canOpen = async (which, client) => (await which.invoke(which.auth('Bearer ' + client.token), { tool: 'list_tools' }))
    .result.tools.some(tool => tool.name === 'open_workbench');
  assert.equal(await canOpen(api, coach), false);
  assert.equal(await canOpen(api, owner), true);
  assert.equal(await canOpen(createSkillApi(store, env, { openWorkbenchLink }), owner), false);
  await assert.rejects(as(coach, 'open_workbench'), { status: 403 });
  await assert.rejects(as(owner, 'open_workbench', { unexpected: marker }), { status: 400 });
  assert.equal(calls.length, 0);
  const { result } = await as(owner, 'open_workbench');
  assert.equal(result.workspaceId, store.get().workspaceId);
  assert.equal(new URL(result.url).hash, '#open-workbench=' + marker);
  assert.deepEqual(calls, [{ page: 'home', browserLocation: 'auto', clientId: owner.id }]);
  assert.equal((await as(owner, 'open_workbench', { page: 'calendar' })).result.status, 'preparing');
  await assert.rejects(as(owner, 'open_workbench', { browserLocation: 'remote' }));
  assert(!JSON.stringify(store.get()).includes(marker));
  assert.deepEqual(store.get().timeAgent.history.filter(item => item.tool === 'open_workbench').map(item => item.status),
    ['error', 'success', 'error', 'error']);
});

async function fixture(t, { enabled = true } = {}) {
  const providerCalls = [];
  const application = createApplication({
    env: {
      AGENT_SEED_DEMO: 'false',
      AGENT_TIME_ZONE: 'UTC',
      GITHUB_TOKEN: providerToken,
      GITHUB_OWNER: trustedRepo.owner,
      GITHUB_REPO: trustedRepo.repo,
      ...(enabled && {
        AGENT_SKILL_CLIENTS: JSON.stringify([coach, releaseBot]),
        AGENT_WORKBENCH_TOKEN: workbenchToken,
      }),
    },
    file: ':memory:',
    startJobs: false,
    async call(name, args) {
      providerCalls.push({ name, args });
      if (name === 'github_issues_list') return { data: { items: [{ number: 3, title: 'Review launch notes' }] } };
      assert.equal(name, 'github_issue_create');
      return { data: { number: 4 } };
    },
  });
  t.after(() => application.close());
  application.server.listen(0, '127.0.0.1');
  await once(application.server, 'listening');
  const origin = `http://127.0.0.1:${application.server.address().port}`;

  async function http(path, { body, headers } = {}) {
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    return { status: response.status, data: await response.json(), headers: response.headers };
  }

  function skill(client, tool, args = {}, requestId) {
    return http('/api/skill/v1', {
      body: { tool, arguments: args, ...(requestId !== undefined && { requestId }) },
      headers: client && { Authorization: `Bearer ${client.token}` },
    });
  }

  async function adminSession() {
    const session = await http('/api/workbench/session', { body: { token: workbenchToken } });
    assert.equal(session.status, 200);
    const cookie = session.headers.get('Set-Cookie');
    assert.match(cookie, /HttpOnly/i);
    return { Cookie: cookie.split(';')[0] };
  }

  return { application, origin, http, skill, adminSession, providerCalls };
}

function result(response, client) {
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.equal(response.data.clientId, client.id);
  return response.data.result;
}

test('skill clients discover and use only their own capabilities and cannot open the workbench', async (t) => {
  const { origin, http, skill, providerCalls, adminSession } = await fixture(t);
  for (const response of [
    await skill(null, 'list_tools'),
    await skill({ token: 'wrong-client-token-12345678901234567890' }, 'list_tools'),
    await skill({ token: workbenchToken }, 'list_tools'),
  ]) {
    assert([401, 404].includes(response.status));
    assert.equal(typeof response.data.error, 'string');
  }

  for (const client of [coach, releaseBot]) {
    const { tools } = result(await skill(client, 'list_tools'), client);
    assert.deepEqual(tools.map(tool => tool.name).sort(), [...client.tools].sort());
    for (const tool of tools) {
      assert.equal(typeof tool.description, 'string');
      assert.equal(tool.schema.type, 'object');
      assert.equal(typeof tool.write, 'boolean');
    }
    const response = await http('/api/state', { headers: { Authorization: `Bearer ${client.token}` } });
    assert([401, 403].includes(response.status));
    assert.equal((await http('/api/workbench/session', { body: { token: client.token } })).status, 401);
  }

  assert.equal((await skill(releaseBot, 'list_memories')).status, 403);
  assert.equal((await skill(coach, 'github_issues_list', trustedRepo)).status, 403);
  const agendaArgs = { startDate: '2026-11-30', days: 3 };
  const agenda = result(await skill(coach, 'get_agenda', agendaArgs), coach);
  assert.equal(agenda.timeZone, 'UTC');
  assert.equal(agenda.start, '2026-11-30T00:00:00.000Z');
  assert.equal(agenda.end, '2026-12-03T00:00:00.000Z');
  const { stdout } = await run(process.execPath, [cli, 'get_agenda', JSON.stringify(agendaArgs)], {
    env: { ...process.env, BANXING_SKILL_URL: origin, BANXING_SKILL_TOKEN: coach.token },
    timeout: 5000,
  });
  assert.deepEqual(JSON.parse(stdout), { clientId: coach.id, result: agenda });
  assert.equal(providerCalls.length, 0);
  const headers = await adminSession();
  assert.equal((await http('/api/state', { headers })).status, 200);
});

test('study and release agents can stage independent workflows with one reviewed execution per client key', async (t) => {
  const { application, http, skill, adminSession, providerCalls } = await fixture(t);
  const headers = await adminSession();
  const requestId = 'workflow-2026-11';
  const plan = {
    title: 'Prepare for the algorithms exam',
    tasks: [
      { title: 'Practice graph traversal', priority: 'high', estimateMinutes: 45 },
      { title: 'Review complexity notes', estimateMinutes: 30 },
    ],
  };
  const reorderedPlan = {
    tasks: [
      { estimateMinutes: 45, title: 'Practice graph traversal', priority: 'high' },
      { estimateMinutes: 30, title: 'Review complexity notes' },
    ],
    title: plan.title,
  };
  assert.equal((await skill(coach, 'create_goal_plan', plan)).status, 400);
  const localRequests = await Promise.all([
    skill(coach, 'create_goal_plan', plan, requestId),
    skill(coach, 'create_goal_plan', reorderedPlan, requestId),
  ]);
  const [local, replay] = localRequests.map(response => result(response, coach));
  assert.equal(local.status, 'pending');
  assert.equal(replay.approvalId, local.approvalId);
  assert.equal((await skill(coach, 'create_task', { title: 'Changed tool' }, requestId)).status, 409);
  assert.equal((await skill(coach, 'create_goal_plan', { ...plan, title: 'Changed goal' }, requestId)).status, 409);
  const changedTask = { ...plan.tasks[0], estimateMinutes: 50 };
  assert.equal((await skill(coach, 'create_goal_plan', { ...plan, tasks: [changedTask, plan.tasks[1]] }, requestId)).status, 409);

  const issues = result(await skill(releaseBot, 'github_issues_list', trustedRepo), releaseBot);
  assert.equal(issues.items[0].title, 'Review launch notes');
  const issue = { title: 'Verify release checklist', body: 'Check the launch notes and draft.' };
  const remote = result(await skill(releaseBot, 'github_issue_create', issue, requestId), releaseBot);
  assert.equal(remote.status, 'pending');
  assert.notEqual(remote.approvalId, local.approvalId);
  assert.deepEqual(providerCalls, [{ name: 'github_issues_list', args: trustedRepo }]);

  const pending = (await http('/api/state', { headers })).data;
  assert.equal(pending.goals.length, 0);
  assert.equal(pending.tasks.length, 0);
  assert.equal(pending.approvals.filter(item => item.status === 'pending').length, 2);
  for (const [owner, proposal, other] of [[coach, local, releaseBot], [releaseBot, remote, coach]]) {
    assert.equal(result(await skill(owner, 'get_proposal_status', { approvalId: proposal.approvalId }), owner).status, 'pending');
    const forbidden = await skill(other, 'get_proposal_status', { approvalId: proposal.approvalId });
    const unknown = await skill(other, 'get_proposal_status', { approvalId: '00000000-0000-4000-8000-000000000000' });
    assert.equal(forbidden.status, 404);
    assert.deepEqual(forbidden.data, unknown.data);
  }

  const remotePath = `/api/approvals/${remote.approvalId}`;
  const blocked = await http(remotePath, {
    body: { decision: 'approve' },
    headers: { Authorization: `Bearer ${releaseBot.token}` },
  });
  assert([401, 403].includes(blocked.status));
  assert.equal(providerCalls.length, 1);
  assert.equal((await http(`/api/approvals/${local.approvalId}`, { headers, body: { decision: 'approve' } })).status, 200);
  assert.equal((await http(remotePath, { headers, body: { decision: 'approve' } })).status, 200);
  assert.equal((await http(remotePath, { headers, body: { decision: 'approve' } })).status, 409);
  assert.deepEqual(providerCalls.at(-1), { name: 'github_issue_create', args: { ...trustedRepo, ...issue } });

  for (const [client, tool, args, approval] of [
    [coach, 'create_goal_plan', reorderedPlan, local],
    [releaseBot, 'github_issue_create', issue, remote],
  ]) {
    const completed = result(await skill(client, tool, args, requestId), client);
    assert.equal(completed.approvalId, approval.approvalId);
    assert.equal(completed.status, 'approved');
  }
  assert.equal(providerCalls.length, 2);
  const tasks = result(await skill(coach, 'list_tasks', { status: 'todo' }), coach);
  const goals = result(await skill(coach, 'list_goals'), coach);
  assert.equal(tasks.total, 2);
  assert.deepEqual(tasks.items.map(task => task.title).sort(), plan.tasks.map(task => task.title).sort());
  assert.equal(goals.total, 1);
  assert.equal(goals.items[0].title, plan.title);
  assert.deepEqual(goals.items[0].tasks, { total: 2, completed: 0 });
  const taskId = (await http('/api/state', { headers })).data.tasks[0].id;
  result(await skill(coach, 'simulate_change', { taskId, estimateMinutes: 90 }), coach);
  const optionalTask = { title: 'Optional timed practice' };
  const rejected = result(await skill(coach, 'create_task', optionalTask, 'review-then-reject'), coach);
  assert.equal((await http(`/api/approvals/${rejected.approvalId}`, { headers, body: { decision: 'reject' } })).status, 200);
  const rejectedReplay = result(await skill(coach, 'create_task', optionalTask, 'review-then-reject'), coach);
  assert.equal(rejectedReplay.approvalId, rejected.approvalId);
  assert.equal(rejectedReplay.status, 'rejected');
  const state = application.store.get();
  assert.equal(state.goals.length, 1);
  assert.equal(state.tasks.length, 2);
  assert(state.tasks.every(task => task.estimateMinutes !== 90));
  const serialized = JSON.stringify(state);
  for (const secret of [coach.token, releaseBot.token, workbenchToken, providerToken]) assert(!serialized.includes(secret));
});

test('the skill endpoint is disabled without configured clients', async (t) => {
  const { skill, http } = await fixture(t, { enabled: false });
  assert([401, 404].includes((await skill(coach, 'list_tools')).status));
  assert.equal((await http('/api/state')).status, 200);
});
