import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { answer } from '../../scripts/lifepilot-mcp.mjs';
import { updateCommand } from '../../scripts/lifepilot-skill-update.mjs';
import { updateSession, updateTools } from '../../scripts/lifepilot-update-session.mjs';

const release = { status: 'available', currentVersion: '0.4.0', version: '0.5.0', managed: true };
const call = (name, args = {}) => ({ method: 'tools/call', params: { name, arguments: args } });

test('normal local tool use surfaces one offer, and only the displayed version can be applied', async t => {
  const oldToken = process.env.LIFEPILOT_SKILL_TOKEN;
  process.env.LIFEPILOT_SKILL_TOKEN = 'synthetic-test-token-for-private-bridge';
  t.after(() => {
    if (oldToken === undefined) delete process.env.LIFEPILOT_SKILL_TOKEN;
    else process.env.LIFEPILOT_SKILL_TOKEN = oldToken;
  });
  const tasks = { items: [] };
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const { tool } = JSON.parse(body);
    return Response.json({ result: tool === 'list_tools' ? { tools: [] } : tasks });
  });
  let checks = 0;
  const applied = [];
  const updates = updateSession({
    check: async () => { checks++; return release; },
    apply: async version => { applied.push(version); return { status: 'updated', version }; },
  });
  const catalog = { method: 'tools/list' };
  assert.deepEqual((await answer(catalog)).tools, []);
  assert.deepEqual((await answer(catalog, updates)).tools, updateTools);
  const apply = version => answer(call('timeskill_apply_update', { confirmedVersion: version }), updates);
  await assert.rejects(apply(release.version), /确认/);
  const reply = await answer(call('list_tasks'), updates);
  assert.deepEqual(JSON.parse(reply.content[0].text), tasks);
  assert.deepEqual(reply.structuredContent, { result: tasks, skillUpdate: release });
  assert.equal((await answer(call('list_tasks'), updates)).content.length, 1);
  assert.equal(checks, 1);
  await assert.rejects(apply('0.6.0'), /确认/);
  assert.deepEqual(applied, []);
  assert.equal((await apply(release.version)).structuredContent.result.status, 'updated');
  assert.deepEqual(applied, [release.version]);
  await assert.rejects(apply(release.version), /确认/);
});

test('an unavailable check is silent and the next explicit check can offer a release', async () => {
  let offline = true;
  const updates = updateSession({ check: async () => {
    if (offline) throw new Error('offline');
    return release;
  } });
  assert.equal(await updates.notice(), null);
  offline = false;
  assert.deepEqual(await updates.call('timeskill_check_update'), release);
  assert.equal(await updates.notice(), null);
});

test('a slow install can be polled in chat without starting another install', async () => {
  let finish;
  let executions = 0;
  const result = { status: 'updated', version: release.version, service: 'running' };
  const updates = updateSession({ check: async () => release, replyWaitMs: 2,
    apply: () => { executions++; return new Promise(resolve => { finish = resolve; }); } });
  await updates.notice();
  const apply = () => updates.call('timeskill_apply_update', { confirmedVersion: release.version });
  assert.equal((await apply()).status, 'updating');
  assert.equal((await updates.call('timeskill_check_update')).status, 'updating');
  assert.equal((await apply()).status, 'updating');
  finish(result);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await updates.call('timeskill_check_update'), result);
  assert.equal(executions, 1);
});

test('check only reads metadata and apply stops if the approved version has been superseded', async t => {
  const project = await mkdtemp(join(tmpdir(), 'timeskill-version-check-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await writeFile(join(project, 'package.json'), JSON.stringify({ name: 'lifepilot', version: '0.4.0' }));
  const calls = [];
  let tag = 'v0.5.0';
  const opts = { project, fetchImpl: async url => {
    calls.push(url);
    assert.match(url, /\/releases\/latest$/);
    return Response.json({ tag_name: tag, draft: false, prerelease: false, body: '本次更新',
      assets: [{ name: 'timeskill.zip' }, { name: 'SHA256SUMS.txt' }] });
  } };
  const apply = () => updateCommand(['apply', '--confirmed-version', '0.5.0'], opts);
  assert.equal((await updateCommand(['check'], opts)).managed, false);
  await assert.rejects(apply(), /源码/);
  await writeFile(join(project, '.timeagent-bootstrap-v1'), 'TimeAgent personal runtime\n');
  const before = await readdir(project);
  const result = await updateCommand(['check'], opts);
  assert.equal(result.version, '0.5.0');
  assert.equal(result.status, 'available');
  assert.deepEqual(await readdir(project), before);
  tag = 'v0.6.0';
  await assert.rejects(apply(), /最新版已变化/);
  assert.equal(calls.length, 3);
  assert.equal(JSON.parse(await readFile(join(project, 'package.json'))).version, '0.4.0');
});

test('a committed update with unfinished activation can finish offline after the service recovers', async t => {
  const project = await mkdtemp(join(tmpdir(), 'timeskill-resume-check-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await writeFile(join(project, '.timeagent-bootstrap-v1'), 'TimeAgent personal runtime\n');
  await writeFile(join(project, 'package.json'), JSON.stringify({ name: 'lifepilot', version: '0.5.0' }));
  await writeFile(join(project, '.timeskill-update-pending.json'), JSON.stringify({ version: '0.5.0' }));
  await mkdir(join(project, 'scripts'));
  await writeFile(join(project, 'scripts/lifepilot-install-skills.mjs'), 'export async function refreshInstalledSkills() {}');
  const opts = { project, fetchImpl: async () => assert.fail('repair must work offline'),
    runService: async () => { throw new Error('service busy'); } };
  assert.equal((await updateCommand(['check'], opts)).status, 'finish-update');
  const apply = () => updateCommand(['apply', '--confirmed-version', '0.5.0'], opts);
  await assert.rejects(apply(), /service busy/);
  opts.runService = async () => ({ status: 'running', version: '0.4.0' });
  await assert.rejects(apply(), /服务版本尚未核实/);
  opts.runService = async () => ({ status: 'running', version: '0.5.0' });
  assert.deepEqual(await apply(), { status: 'updated', version: '0.5.0', service: 'running' });
  assert.ok(!(await readdir(project)).includes('.timeskill-update-pending.json'));
});
