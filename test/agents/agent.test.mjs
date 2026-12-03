import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';

const modelKey = 'test-model-credential';
const providerKey = 'test-provider-credential';
const modelName = 'loopback-test-model';
const trustedRepo = { owner: 'trusted-owner', repo: 'trusted-repo' };
const issueReadMarker = 'private-issue-result';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

function modelCall(id, name, args) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

function toolTurn(...calls) {
  return { finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: calls } };
}

function textTurn(content) {
  return { finish_reason: 'stop', message: { role: 'assistant', content } };
}

async function fixture(t, steps, { call, callUndo }) {
  const modelRequests = [];
  const modelServer = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      modelRequests.push({ method: req.method, path: req.url, authorization: req.headers.authorization, payload });
      const choice = steps[modelRequests.length - 1];
      if (!choice) throw new Error('Unexpected model request');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: `completion-${modelRequests.length}`,
        object: 'chat.completion',
        created: 1700000000,
        model: modelName,
        choices: [{ index: 0, ...choice }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      }));
    } catch {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Invalid mock completion request' } }));
    }
  });
  const modelOrigin = await listen(modelServer);
  t.after(() => new Promise((resolve, reject) => modelServer.close(error => error ? reject(error) : resolve())));

  const env = {
    AGENT_MODEL_BASE_URL: `${modelOrigin}/v1`,
    AGENT_MODEL: modelName,
    AGENT_MODEL_API_KEY: modelKey,
    AGENT_SEED_DEMO: 'false',
    GITHUB_TOKEN: providerKey,
    GITHUB_OWNER: trustedRepo.owner,
    GITHUB_REPO: trustedRepo.repo,
  };
  const app = createApplication({ env, file: ':memory:', startJobs: false, call, callUndo });
  t.after(() => app.close());
  const appOrigin = await listen(app.server);

  async function request(path, { body, headers } = {}) {
    const response = await fetch(appOrigin + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    return { status: response.status, data: await response.json() };
  }

  return { app, modelRequests, request };
}

test('model reads provider data and stages the exact write for one execution and undo', { timeout: 8000 }, async (t) => {
  const proposed = { title: 'Review release notes', body: 'Check the publication date.' };
  const writeStarted = Promise.withResolvers();
  const finishWrite = Promise.withResolvers();
  t.after(() => finishWrite.resolve());
  const providerCalls = [];
  const providerUndos = [];
  const { app, modelRequests, request } = await fixture(t, [
    toolTurn(modelCall('workspace', 'get_workspace', {}), modelCall('read', 'github_issues_list', trustedRepo)),
    toolTurn(modelCall('write', 'github_issue_create', proposed), modelCall('same_write', 'github_issue_create', {
      body: proposed.body, title: proposed.title,
    })),
    textTurn('The proposed issue is ready to review.'),
  ], {
    async call(name, args) {
      providerCalls.push({ name, args });
      if (name === 'github_issues_list') return { data: { items: [{ title: issueReadMarker }] } };
      assert.equal(name, 'github_issue_create');
      writeStarted.resolve();
      await finishWrite.promise;
      return {
        data: { number: 42, url: 'https://github.example/trusted-owner/trusted-repo/issues/42' },
        undo: { name: 'github_issue_close', args: { ...trustedRepo, number: 42 } },
      };
    },
    async callUndo({ name, args }) {
      providerUndos.push({ name, args });
      return { data: { undone: true } };
    },
  });

  const chat = await request('/api/chat', { body: { message: 'Find the repository issues and prepare a release review issue.' } });
  assert.equal(chat.status, 200);
  assert.equal(chat.data.state.messages.at(-1).content, 'The proposed issue is ready to review.');
  assert.equal(modelRequests.length, 3);
  assert.equal(modelRequests[0].path, '/v1/chat/completions');
  assert.equal(modelRequests[0].method, 'POST');
  assert.equal(modelRequests[0].authorization, `Bearer ${modelKey}`);
  const offeredTools = modelRequests[0].payload.tools.map(item => item.function.name);
  assert(offeredTools.includes('get_workspace'));
  assert(offeredTools.includes('github_issue_create'));
  assert(!offeredTools.includes('gmail_send_draft'));
  assert(JSON.stringify(modelRequests[1].payload.messages).includes(issueReadMarker));
  assert(!JSON.stringify(modelRequests).includes(providerKey));
  assert.deepEqual(providerCalls, [{ name: 'github_issues_list', args: trustedRepo }]);

  const [approval] = chat.data.state.approvals;
  assert.equal(chat.data.state.approvals.length, 1);
  assert.equal(approval.status, 'pending');
  for (const value of Object.values({ ...trustedRepo, ...proposed })) assert(approval.detail.includes(value));
  assert(!Object.hasOwn(approval, 'action'));

  const approvalPath = `/api/approvals/${approval.id}`;
  const invalid = await request(approvalPath, { body: { decision: 'run' } });
  assert.equal(invalid.status, 400);
  assert.equal(providerCalls.length, 1);
  const untrustedOrigin = await request(approvalPath, {
    body: { decision: 'approve' }, headers: { Origin: 'https://other.example' },
  });
  assert.equal(untrustedOrigin.status, 403);
  assert.equal(providerCalls.length, 1);

  const firstApproval = request(approvalPath, {
    body: { decision: 'approve', args: { title: 'Unreviewed replacement', repo: 'other-repo' } },
  });
  await Promise.race([
    writeStarted.promise,
    firstApproval.then(() => assert.fail('Approval finished without requesting the provider write')),
  ]);
  try {
    const inProgress = await request('/api/state');
    assert.equal(inProgress.data.approvals[0].status, 'executing');
    assert.equal((await request(approvalPath, { body: { decision: 'approve' } })).status, 409);
  } finally {
    finishWrite.resolve();
  }
  const approved = await firstApproval;
  assert.equal(approved.status, 200);
  assert.equal(approved.data.state.approvals[0].status, 'approved');
  assert.deepEqual(providerCalls[1], { name: 'github_issue_create', args: { ...trustedRepo, ...proposed } });
  assert.equal((await request(approvalPath, { body: { decision: 'approve' } })).status, 409);
  assert.equal(providerCalls.length, 2);

  const activity = approved.data.state.activity.find(item => item.undoable);
  assert(activity);
  assert(!Object.hasOwn(activity, 'undo'));
  for (const record of [approved.data.state, app.store.get()]) {
    const serialized = JSON.stringify(record);
    assert(!serialized.includes(modelKey));
    assert(!serialized.includes(providerKey));
    assert(!serialized.includes(issueReadMarker));
    assert(!serialized.includes('Unreviewed replacement'));
  }
  const undoPath = `/api/activity/${activity.id}/undo`;
  const undo = await request(undoPath, { body: {} });
  assert.equal(undo.status, 200);
  assert.equal(undo.data.state.activity.find(item => item.id === activity.id).undone, true);
  assert.equal((await request(undoPath, { body: {} })).status, 409);
  assert.deepEqual(providerUndos, [{ name: 'github_issue_close', args: { ...trustedRepo, number: 42 } }]);
});

test('rejection and failed or uncertain writes record final state and prevent replay', { timeout: 8000 }, async (t) => {
  const cases = [
    { title: 'Declined issue', decision: 'reject', expected: 'rejected' },
    { title: 'Denied by provider', decision: 'approve', expected: 'failed' },
    { title: 'Interrupted write', decision: 'approve', expected: 'uncertain' },
  ];
  const providerCalls = [];
  const steps = cases.flatMap(({ title }, index) => [
    toolTurn(modelCall(`request-${index}`, 'github_issue_create', { title })),
    textTurn('Ready to review.'),
  ]);
  const { request } = await fixture(t, steps, {
    async call(name, args) {
      assert.equal(name, 'github_issue_create');
      providerCalls.push(args.title);
      if (args.title === 'Interrupted write') {
        throw Object.assign(new Error('The connection closed before confirmation.'), { uncertain: true });
      }
      throw Object.assign(new Error('Provider denied this action.'), { httpStatus: 403, uncertain: false });
    },
  });
  for (const { title, decision, expected } of cases) {
    const chat = await request('/api/chat', { body: { message: `Prepare the issue: ${title}` } });
    assert.equal(chat.status, 200);
    const [approval] = chat.data.state.approvals;
    assert.equal(approval.status, 'pending');
    const path = `/api/approvals/${approval.id}`;
    const executed = await request(path, { body: { decision } });
    assert.equal(executed.status, 200);
    assert.equal(executed.data.state.approvals[0].status, expected);
    if (expected !== 'rejected') {
      assert(executed.data.state.activity.some(item => item.status === expected && !item.undoable));
    }
    assert.equal((await request(path, { body: { decision: 'approve' } })).status, 409);
  }
  assert.deepEqual(providerCalls, ['Denied by provider', 'Interrupted write']);
});
