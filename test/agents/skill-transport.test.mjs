import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createApplication } from '../../src/server/index.mjs';
import { waitForWorkbenchLink } from '../../scripts/skill-client.mjs';

const mcp = fileURLToPath(new URL('../../scripts/lifepilot-mcp.mjs', import.meta.url));
const run = promisify(execFile);
const client = { id: 'task-skill-client', token: 'mock-lifepilot-skill-token-2026113001', tools: ['list_tasks', 'create_task', 'timeagent_find_free_time'] };
const operatorToken = 'mock-lifepilot-operator-token-2026113001';

test('shell callers wait for the verified link through temporary preparation', async t => {
  const seen = [];
  const server = createServer(async (req, res) => {
    let input = '';
    for await (const chunk of req) input += chunk;
    seen.push([req.url, req.headers.authorization, JSON.parse(input)]);
    const result = seen.length === 1
      ? { status: 'preparing', retryAfterSeconds: 1 }
      : { url: 'https://workspace.example.test/#open-calendar=test', access: 'temporary' };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ clientId: client.id, result }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const args = { page: 'calendar' };
  const reply = await waitForWorkbenchLink(args, { token: client.token, url: 'http://127.0.0.1:' + server.address().port });
  assert.equal(reply.result.access, 'temporary');
  const expected = ['/api/skill/v1', 'Bearer ' + client.token, { tool: 'open_workbench', arguments: args }];
  assert.deepEqual(seen, [expected, expected]);
});

function zipMember(zip, member) {
  for (let offset = 0; offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50;) {
    assert.equal(zip.readUInt16LE(offset + 8), 0);
    const bytes = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extra = zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 30, offset + 30 + nameLength);
    const start = offset + 30 + nameLength + extra;
    if (name === member) return zip.subarray(start, start + bytes);
    offset = start + bytes;
  }
  assert.fail(`Missing ZIP entry ${member}`);
}

test('portable Skill ZIP and MCP stdio bridge share scoped reads and one pending write', { timeout: 15_000 }, async t => {
  const app = createApplication({ mode: 'personal', file: ':memory:', startJobs: false, env: {
    AGENT_SEED_DEMO: 'false', AGENT_TIME_ZONE: 'UTC', AGENT_WORKBENCH_TOKEN: operatorToken, AGENT_SKILL_CLIENTS: JSON.stringify([client]),
  } });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const options = { ...process.env, LIFEPILOT_URL: origin, LIFEPILOT_SKILL_TOKEN: client.token };
  const post = (path, body, headers) => fetch(origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(4000) });
  const session = await post('/api/workbench/session', { token: operatorToken });
  assert.equal(session.status, 200);
  await session.arrayBuffer();
  const loggedIn = { Cookie: session.headers.get('Set-Cookie').split(';')[0] };
  const seeded = await post('/api/tasks', { title: 'Review this week’s notes', estimateMinutes: 30 }, loggedIn);
  assert.equal(seeded.status, 200);
  const [task] = (await seeded.json()).state.tasks;
  const downloaded = await fetch(`${origin}/api/skills/task-manager/download`, { headers: loggedIn, signal: AbortSignal.timeout(4000) });
  assert.equal(downloaded.status, 200);
  assert.match(downloaded.headers.get('Content-Type'), /application\/zip/);
  const zip = Buffer.from(await downloaded.arrayBuffer());
  assert.match(zipMember(zip, 'task-manager/SKILL.md').toString('utf8'), /^---\r?\nname: task-manager\r?\n/);
  const directory = mkdtempSync(join(tmpdir(), 'lifepilot-skill-'));
  const script = join(directory, 'lifepilot.mjs');
  t.after(() => { rmSync(script, { force: true }); rmdirSync(directory); });
  writeFileSync(script, zipMember(zip, 'task-manager/scripts/lifepilot.mjs'));
  const cliOptions = { cwd: directory, env: options, timeout: 5000 };
  const cliList = JSON.parse((await run(process.execPath, [script, 'list_tools'], cliOptions)).stdout);
  assert.equal(cliList.clientId, client.id);
  const allowed = ['create_task', 'get_proposal_status', 'list_tasks', 'list_tools', 'timeagent_find_free_time'];
  assert.deepEqual(cliList.result.tools.map(tool => tool.name).sort(), allowed);

  const bridge = spawn(process.execPath, [mcp], { env: options, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = once(bridge, 'close');
  t.after(async () => { bridge.stdin.end(); bridge.kill(); await closed; });
  const reader = createInterface({ input: bridge.stdout, crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  let requestId = 0;
  async function rpc(method, params) {
    const id = ++requestId;
    bridge.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const line = await lines.next();
    assert(!line.done, `${method} did not return a response`);
    const reply = JSON.parse(line.value);
    assert.equal(reply.jsonrpc, '2.0');
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined, JSON.stringify(reply.error));
    return reply.result;
  }

  const hello = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test-client', version: '1' } });
  assert.equal(hello.protocolVersion, '2025-11-25');
  assert.equal(hello.serverInfo.name, 'lifepilot');
  bridge.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const catalog = await rpc('tools/list');
  assert.deepEqual(catalog.tools.map(tool => tool.name).sort(), allowed);
  assert.equal(catalog.tools.find(tool => tool.name === 'create_task').inputSchema.properties.lifepilotRequestId.type, 'string');
  const visible = await rpc('tools/call', { name: 'list_tasks', arguments: { status: 'todo' } });
  assert.deepEqual(visible.structuredContent.result.items, [task]);
  const empty = await rpc('tools/call', { name: 'timeagent_find_free_time', arguments: { start: '2030-02-10', end: '2030-02-11', minutes: 120 } });
  assert.equal(empty.structuredContent.result.coverage.scope, 'unknown');
  assert.deepEqual(empty.structuredContent.result.slots, []);
  assert.deepEqual(JSON.parse(empty.content[0].text), empty.structuredContent.result);
  const viaCli = run(process.execPath, [script, 'timeagent_find_free_time', '--stdin'], cliOptions);
  viaCli.child.stdin.end(JSON.stringify({ start: '2030-02-10', end: '2030-02-11', minutes: 120 }));
  assert.deepEqual(JSON.parse((await viaCli).stdout).result, empty.structuredContent.result);
  const workspaceWindow = { start: '2030-02-10T14:00', end: '2030-02-10T16:00', minutes: 120, calendarScope: 'workspace' };
  const checkWindow = async () => (await rpc('tools/call', {
    name: 'timeagent_find_free_time', arguments: workspaceWindow,
  })).structuredContent.result;
  const free = await checkWindow();
  assert.equal(free.coverage.scope, 'workspace-only');
  assert.deepEqual(free.slots, [{ start: workspaceWindow.start, end: workspaceWindow.end, minutes: 120 }]);
  const scheduled = await post('/api/timeagent/tool', {
    tool: 'create_event', arguments: { title: '课题讨论', start: '2030-02-10T14:30', end: '2030-02-10T15:00' },
  }, loggedIn);
  assert.equal(scheduled.status, 200);
  await scheduled.arrayBuffer();
  assert.deepEqual((await checkWindow()).slots, []);
  assert.equal((await rpc('tools/call', { name: 'list_memories', arguments: {} })).isError, true);

  const draft = { title: 'Summarize the next practice session' };
  const lifepilotRequestId = 'shared-mcp-cli-write-01';
  const staged = await rpc('tools/call', { name: 'create_task', arguments: { ...draft, lifepilotRequestId } });
  const proposal = staged.structuredContent.result;
  assert.equal(proposal.status, 'pending');
  const replay = run(process.execPath, [script, 'create_task', '--stdin', '--request-id', lifepilotRequestId], cliOptions);
  replay.child.stdin.end(JSON.stringify(draft));
  assert.deepEqual(JSON.parse((await replay).stdout).result, proposal);
  assert.deepEqual(app.store.get().tasks, [task]);
  assert.equal(app.store.get().approvals.filter(item => item.status === 'pending').length, 1);

  bridge.stdin.end();
  assert.deepEqual(await closed, [0, null]);
});
