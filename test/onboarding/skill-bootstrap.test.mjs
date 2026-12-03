import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bootstrap, preparePersonalRuntime } from '../../.agents/skills/timeskill/scripts/bootstrap.mjs';
import { upgradeRuntime } from '../../.agents/skills/timeskill/scripts/upgrade-runtime.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'timeagent-bootstrap-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const skillDirectory = join(root, 'skill');
  const source = join(skillDirectory, 'resources', 'runtime');
  const target = join(root, 'user', 'personal');
  await mkdir(join(source, 'scripts'), { recursive: true });
  await writeFile(join(source, 'package.json'), '{"name":"lifepilot"}');
  await writeFile(join(source, 'package-lock.json'), '{}');
  await writeFile(join(source, 'scripts', 'lifepilot-connect.mjs'), '// test runtime');
  await cp(new URL('../../scripts/lifepilot-agent-cli.mjs', import.meta.url), join(source, 'scripts', 'lifepilot-agent-cli.mjs'));
  return { root, skillDirectory, source, target };
}

test('fresh Skill stages one whole runtime, resumes an interrupted install and reuses existing data', async t => {
  const options = await fixture(t);
  const { source, target } = options;
  await mkdir(join(source, 'data'));
  await writeFile(join(source, 'data', 'private.txt'), 'should never ship');
  await assert.rejects(preparePersonalRuntime({ ...options, install: async () => { throw new Error('offline'); } }), /offline/);
  await assert.rejects(stat(target), { code: 'ENOENT' });
  let installs = 0;
  const install = async stage => {
    installs++;
    await mkdir(join(stage, 'node_modules'));
    await writeFile(join(stage, 'node_modules', 'ready'), 'ok');
  };
  await Promise.all([preparePersonalRuntime({ ...options, install }), preparePersonalRuntime({ ...options, install })]);
  await assert.rejects(stat(join(target, 'data')), { code: 'ENOENT' });
  await mkdir(join(target, 'data'));
  await writeFile(join(target, 'data', 'notes'), 'Keep my original calendar');
  const before = installs;
  assert.equal(await preparePersonalRuntime({ ...options, install }), target);
  assert.equal(installs, before);
  await rm(join(target, 'node_modules'), { recursive: true });
  await preparePersonalRuntime({ ...options, install });
  assert.equal(installs, before + 1);
  assert.equal(await readFile(join(target, 'data', 'notes'), 'utf8'), 'Keep my original calendar');
  assert.equal(await readFile(join(target, 'node_modules', 'ready'), 'utf8'), 'ok');
});

test('an existing MCP connection or installation receipt cannot be replaced by a fresh personal workspace', async t => {
  const options = await fixture(t);
  const { root, skillDirectory, target } = options;
  const cli = join(root, 'mock-codex.mjs');
  await writeFile(cli, "console.log(JSON.stringify([{name:'lifepilot',transport:{command:'node',args:['another-bridge']}}]));");
  await assert.rejects(bootstrap({ ...options, agent: 'codex', cli }), /已配置其他/);
  await assert.rejects(stat(target), { code: 'ENOENT' });
  await mkdir(join(skillDirectory, 'references'));
  await writeFile(join(skillDirectory, 'references', 'local-install.json'), JSON.stringify({ projectRoot: join(root, 'my-original-deployment') }));
  await assert.rejects(bootstrap({ ...options, agent: 'codex', cli }), /已绑定其他/);
  await assert.rejects(stat(target), { code: 'ENOENT' });
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'personal-note'), 'original');
  await assert.rejects(preparePersonalRuntime(options), /已存在/);
  assert.equal(await readFile(join(target, 'personal-note'), 'utf8'), 'original');
});

test('a managed upgrade preserves private state and edits, preflights conflicts and resumes a partial update', async t => {
  const { source, target } = await fixture(t);
  const before = {
    'package.json': '{"name":"lifepilot","version":"0.2.1"}',
    'scripts/lifepilot-connect.mjs': 'old connector',
    'README.md': 'unchanged upstream guide',
  };
  for (const [name, bytes] of Object.entries(before)) await writeFile(join(source, name), bytes);
  const baseline = Object.fromEntries(Object.entries(before).map(([name, bytes]) =>
    [name, createHash('sha256').update(bytes).digest('hex')]));
  await preparePersonalRuntime({ source, target, install: stage => mkdir(join(stage, 'node_modules')) });
  const upgrade = () => upgradeRuntime(source, target, async version => {
    assert.equal(version, '0.2.1');
    return baseline;
  });
  await mkdir(join(target, 'data'));
  await writeFile(join(target, 'data', 'settings.json'), 'private original');
  await writeFile(join(target, 'README.md'), 'local guide');
  await writeFile(join(target, 'scripts', 'lifepilot-connect.mjs'), 'my customization');
  await writeFile(join(source, 'package.json'), '{"name":"lifepilot","version":"0.3.0"}');
  await writeFile(join(source, 'scripts', 'lifepilot-connect.mjs'), 'new connector');
  await writeFile(join(source, 'scripts', 'new.mjs'), 'new product code');
  await assert.rejects(upgrade(), /scripts\/lifepilot-connect\.mjs/);
  assert.equal(await readFile(join(target, 'scripts', 'lifepilot-connect.mjs'), 'utf8'), 'my customization');
  assert.equal(await readFile(join(target, 'package.json'), 'utf8'), before['package.json']);
  await assert.rejects(stat(join(target, 'scripts', 'new.mjs')), { code: 'ENOENT' });
  await writeFile(join(target, 'scripts', 'lifepilot-connect.mjs'), before['scripts/lifepilot-connect.mjs']);
  // An interrupted earlier attempt has already installed one file.
  await cp(join(source, 'scripts', 'new.mjs'), join(target, 'scripts', 'new.mjs'));
  await Promise.all([upgrade(), upgrade()]);
  await upgrade();
  assert.equal(await readFile(join(target, 'scripts', 'lifepilot-connect.mjs'), 'utf8'), 'new connector');
  assert.equal(await readFile(join(target, 'README.md'), 'utf8'), 'local guide');
  assert.equal(await readFile(join(target, 'data', 'settings.json'), 'utf8'), 'private original');
  assert.equal(JSON.parse(await readFile(join(target, 'package.json'), 'utf8')).version, '0.3.0');
});

test('renamed Skill installs alongside an existing runtime and preserves its workspace and local skill edits', async t => {
  const options = await fixture(t);
  const { root, source, target } = options;
  const skillRoot = join(root, 'skills');
  await writeFile(join(source, 'scripts', 'lifepilot-connect.mjs'), 'console.log(' + JSON.stringify(JSON.stringify({ skillDirectory: skillRoot })) + ')');
  await preparePersonalRuntime({ ...options, install: stage => mkdir(join(stage, 'node_modules')) });
  await mkdir(join(target, 'data', 'onboarding'), { recursive: true });
  await writeFile(join(target, 'data', 'onboarding', 'workspace.sqlite'), 'original workspace');
  await writeFile(join(target, 'data', 'onboarding', 'settings.json'), '{}');
  await mkdir(join(skillRoot, 'timeagent', 'references'), { recursive: true });
  await writeFile(join(skillRoot, 'timeagent', 'references', 'local-install.json'), JSON.stringify({ projectRoot: target }));
  await writeFile(join(skillRoot, 'timeagent', 'SKILL.md'), 'user edits');
  await cp(new URL('../../.agents/skills/timeskill/', import.meta.url), join(source, '.agents', 'skills', 'timeskill'), {recursive:true});
  await cp(new URL('../../scripts/lifepilot-install-skills.mjs', import.meta.url), join(source, 'scripts', 'lifepilot-install-skills.mjs'));
  const cli = join(root, 'cli.mjs');
  await writeFile(cli, 'console.log("[]");');
  for (let i = 0; i < 2; i++) assert.equal((await bootstrap({ ...options, agent:'codex', cli })).projectRoot, target);
  assert.match(await readFile(join(skillRoot, 'timeskill', 'SKILL.md'), 'utf8'), /^name: timeskill$/m);
  assert.equal(JSON.parse(await readFile(join(skillRoot, 'timeskill', 'references', 'local-install.json'))).projectRoot, target);
  assert.equal(await readFile(join(skillRoot, 'timeagent', 'SKILL.md'), 'utf8'), 'user edits');
  assert.equal(await readFile(join(target, 'data', 'onboarding', 'workspace.sqlite'), 'utf8'), 'original workspace');
});
