import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bootstrap, preparePersonalRuntime } from '../../.agents/skills/timeskill/scripts/bootstrap.mjs';
import { recoverInterruptedUpgrade, upgradeRuntime } from '../../.agents/skills/timeskill/scripts/upgrade-runtime.mjs';
import { installTimeSkill } from '../../scripts/lifepilot-install-skills.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'timeagent-bootstrap-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const skillDirectory = join(root, 'skill');
  const source = join(skillDirectory, 'resources', 'runtime');
  const target = join(root, 'user', 'personal');
  await mkdir(join(source, 'scripts'), { recursive: true });
  await writeFile(join(source, 'package.json'), '{"name":"lifepilot","version":"0.3.0"}');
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

test('successive releases use installed inventories, refresh changed dependencies and keep private and custom files', async t => {
  const { source, target } = await fixture(t);
  const file = name => join(source, name), installed = name => join(target, name);
  async function publish(version, revision) {
    await writeFile(file('package.json'), JSON.stringify({ name: 'lifepilot', version, dependencies: { example: revision } }));
    await writeFile(file('package-lock.json'), JSON.stringify({ version, lockfileVersion: 3,
      packages: { '': { version, dependencies: { example: revision } }, 'node_modules/example': { version: revision } } }));
  }
  let installs = 0;
  async function install(stage) {
    ++installs;
    await mkdir(join(stage, 'node_modules'));
    await writeFile(join(stage, 'node_modules', 'revision'), JSON.parse(await readFile(join(stage,'package.json'))).dependencies.example);
  }
  await publish('1.0.0', '1.0.0');
  await writeFile(file('README.md'), 'Original guide');
  await writeFile(file('scripts/obsolete.mjs'), 'Retired product file');
  await preparePersonalRuntime({ source, target, install });
  await writeFile(installed('README.md'), 'My local guide');
  await writeFile(installed('.env'), 'private');
  await mkdir(installed('data/onboarding'), { recursive: true });
  await writeFile(installed('data/onboarding/workspace.sqlite'), 'original database');
  await writeFile(installed('scripts/local-only.mjs'), 'user code');
  await publish('1.1.0', '1.0.0');
  await rm(file('scripts/obsolete.mjs'));
  await preparePersonalRuntime({ source, target, install });
  assert.equal(installs, 1, 'a version-only lockfile change reuses the installed module tree');
  await assert.rejects(stat(installed('scripts/obsolete.mjs')), { code: 'ENOENT' });
  await publish('2.0.0', '2.0.0');
  await assert.rejects(preparePersonalRuntime({ source, target, install: async () => { throw Error('npm unavailable'); } }), /npm unavailable/);
  assert.equal(JSON.parse(await readFile(installed('package.json'))).version, '1.1.0');
  assert.equal(await readFile(installed('node_modules/revision'), 'utf8'), '1.0.0');
  const hooks = [];
  const options = { source, target, install, beforeApply: info => hooks.push(info) };
  await Promise.all([preparePersonalRuntime(options), preparePersonalRuntime(options)]);
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0].dependenciesChanged, true);
  assert.equal(installs, 2);
  assert.equal(await readFile(installed('node_modules/revision'), 'utf8'), '2.0.0');
  await publish('1.0.0', '1.0.0');
  await preparePersonalRuntime(options);
  assert.equal(JSON.parse(await readFile(installed('package.json'))).version, '2.0.0');
  for (const [name,value] of [['scripts/local-only.mjs','user code'],['.env','private'],['README.md','My local guide'],
      ['data/onboarding/workspace.sqlite','original database']]) assert.equal(await readFile(installed(name), 'utf8'), value);
});

test('failed apply restores installed files and triggers the rollback callback before retry', async t => {
  const { source, target } = await fixture(t);
  const install = stage => mkdir(join(stage, 'node_modules'));
  const file = name => join(source, name), installed = name => join(target, name);
  await writeFile(file('README.md'), 'first');
  await preparePersonalRuntime({ source, target, install });
  await writeFile(file('README.md'), 'second');
  await writeFile(file('scripts/lifepilot-connect.mjs'), 'new connector');
  await writeFile(file('package.json'), '{"name":"lifepilot","version":"0.4.0"}');
  const hooks = [];
  await assert.rejects(preparePersonalRuntime({ source, target, install, beforeApply: async () => {
    hooks.push('pause');
    await writeFile(file('scripts/lifepilot-connect.mjs'), 'changed while applying');
  }, afterRollback: async () => {
    hooks.push('resume');
    assert.equal(await readFile(installed('README.md'), 'utf8'), 'first');
  } }), /新版产品文件在更新中发生变化/);
  assert.equal(JSON.parse(await readFile(installed('package.json'))).version, '0.3.0');
  assert.deepEqual(hooks, ['pause', 'resume']);
  await preparePersonalRuntime({ source, target, install });
  assert.equal(await readFile(installed('README.md'), 'utf8'), 'second');
});

test('a legacy install of unknown provenance is never adopted by a newer version', async t => {
  const { source, target } = await fixture(t);
  await writeFile(join(source, 'package.json'), '{"name":"lifepilot","version":"8.0.0"}');
  const install = stage => mkdir(join(stage, 'node_modules'));
  await preparePersonalRuntime({ source, target, install });
  await rm(join(target, '.timeskill-runtime-manifest.json'));
  await writeFile(join(source, 'package.json'), '{"name":"lifepilot","version":"8.1.0"}');
  await assert.rejects(preparePersonalRuntime({ source, target, install }), /产品文件基线/);
  assert.equal(JSON.parse(await readFile(join(target, 'package.json'))).version, '8.0.0');
});

test('a stopped installer restores its previous module tree and source before retrying a new release', async t => {
  const { source, target } = await fixture(t);
  const install = async stage => {
    const version = JSON.parse(await readFile(join(stage, 'package.json'))).version;
    await mkdir(join(stage,'node_modules'));
    await writeFile(join(stage,'node_modules/revision'), version);
  };
  await preparePersonalRuntime({ source, target, install });
  await writeFile(join(source, 'package.json'), '{"name":"lifepilot","version":"2.0.0","dependencies":{"fixture":"2.0.0"}}');
  const bootstrapUrl = new URL('../../.agents/skills/timeskill/scripts/bootstrap.mjs', import.meta.url).href;
  const child = `
    import fs from 'node:fs/promises';
    import { join } from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    const [bootstrapUrl,source,target,when] = process.argv.slice(1);
    const rename = fs.rename;
    fs.rename = async (from,to) => {
      const commit = to === join(target,'.timeskill-runtime-manifest.json');
      if (commit && when === 'before') process.exit(75);
      const result = await rename(from,to);
      if (commit && when === 'after') process.exit(75);
      return result;
    };
    syncBuiltinESMExports();
    const { preparePersonalRuntime } = await import(bootstrapUrl);
    await preparePersonalRuntime({ source,target,install: async dir => {
      await fs.mkdir(join(dir,'node_modules'));
      await fs.writeFile(join(dir,'node_modules/revision'),JSON.parse(await fs.readFile(join(dir,'package.json'))).version);
    }});
  `;
  const interrupt = when => spawnSync(process.execPath, ['--input-type=module','-e',child,bootstrapUrl,source,target,when],
    { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
  const stopped = interrupt('before');
  assert.equal(stopped.status, 75, stopped.stderr);
  assert.equal(await readFile(join(target,'node_modules/revision'),'utf8'), '2.0.0');
  await recoverInterruptedUpgrade(target);
  assert.equal(JSON.parse(await readFile(join(target,'package.json'))).version, '0.3.0');
  assert.equal(await readFile(join(target,'node_modules/revision'),'utf8'), '0.3.0');
  await writeFile(join(source, 'package.json'), '{"name":"lifepilot","version":"2.1.0","dependencies":{"fixture":"2.1.0"}}');
  await preparePersonalRuntime({ source, target, install, beforeApply: async info => {
    assert.equal(info.fromVersion, '0.3.0');
    assert.equal(await readFile(join(target,'node_modules/revision'),'utf8'), '0.3.0');
  } });
  assert.equal(await readFile(join(target,'node_modules/revision'),'utf8'), '2.1.0');
  await assert.rejects(stat(join(target,'.timeskill-upgrade.json')), { code: 'ENOENT' });
  await writeFile(join(source, 'package.json'), '{"name":"lifepilot","version":"2.2.0","dependencies":{"fixture":"2.2.0"}}');
  const committed = interrupt('after');
  assert.equal(committed.status, 75, committed.stderr);
  await recoverInterruptedUpgrade(target);
  assert.equal(JSON.parse(await readFile(join(target,'package.json'))).version, '2.2.0');
  assert.equal(await readFile(join(target,'node_modules/revision'),'utf8'), '2.2.0');
  await assert.rejects(stat(join(target,'.timeskill-upgrade.json')), { code: 'ENOENT' });
});

test('full ZIP migration waits for a legacy service, resumes activation and refreshes the registered client', async t => {
  const options = await fixture(t);
  const { source, target, root } = options;
  const cli = join(root, 'fake-codex.mjs');
  const clientRoot = join(root, 'original-client', 'skills');
  await writeFile(cli, 'console.log("[]")');
  await cp(new URL('../../.agents/skills/timeskill/', import.meta.url), join(source, '.agents/skills/timeskill'), { recursive: true });
  for (const name of ['lifepilot-skill-update.mjs', 'lifepilot-install-skills.mjs']) {
    await cp(new URL('../../scripts/' + name, import.meta.url), join(source,'scripts',name));
  }
  const skill = join(source,'.agents/skills/timeskill/SKILL.md');
  await writeFile(skill,'original client instructions');
  await writeFile(join(source,'scripts/lifepilot-connect.mjs'), 'console.log(JSON.stringify({skillDirectory:' + JSON.stringify(clientRoot) + '}))');
  const serviceDriver = [
    "import { readFile, appendFile } from 'node:fs/promises'; import { join } from 'node:path';",
    "const [command,root] = process.argv.slice(2); const config = join(root,'data/onboarding');",
    "const version = JSON.parse(await readFile(new URL('../package.json',import.meta.url))).version;",
    "const mode = await readFile(join(config,'service-mode'),'utf8');",
    "await appendFile(join(config,'service-log'), command+' '+version+'\\n');",
    "if (command==='--activate-upgrade' && mode==='fail-activate') { console.error('fixture activation failure'); process.exit(1); }",
    "console.log(JSON.stringify({version,status:command==='--activate-upgrade' ? 'running' : mode==='legacy' ? 'restart-required' : 'suspended'}));",
  ].join('\n');
  await writeFile(join(source,'scripts/lifepilot-onboarding.mjs'),serviceDriver);
  await preparePersonalRuntime({ source, target, install: stage => mkdir(join(stage,'node_modules')) });
  const data = join(target,'data/onboarding');
  await mkdir(data,{recursive:true});
  await writeFile(join(data,'workspace.sqlite'),'original workspace');
  await writeFile(join(data,'settings.json'),'{}');
  await installTimeSkill({ project: target, root: clientRoot });
  await writeFile(skill,'updated client instructions');
  await writeFile(join(source,'package.json'),'{"name":"lifepilot","version":"0.4.0"}');
  const run = () => bootstrap({ ...options, agent:'codex', cli });
  await writeFile(join(data,'service-mode'),'legacy');
  await assert.rejects(run(), /结束该工作区的旧服务一次/);
  assert.equal(JSON.parse(await readFile(join(target,'package.json'))).version,'0.3.0');
  assert.equal(await readFile(join(clientRoot,'timeskill/SKILL.md'),'utf8'),'original client instructions');
  await writeFile(join(data,'service-mode'),'fail-activate');
  await assert.rejects(run(), /fixture activation failure/);
  assert.equal(JSON.parse(await readFile(join(target,'package.json'))).version,'0.4.0');
  assert.equal(JSON.parse(await readFile(join(target,'.timeskill-update-pending.json'))).version,'0.4.0');
  await writeFile(join(data,'service-mode'),'running');
  assert.equal((await run()).status,'connected');
  assert.equal(await readFile(join(clientRoot,'timeskill/SKILL.md'),'utf8'),'updated client instructions');
  assert.equal(await readFile(join(data,'workspace.sqlite'),'utf8'),'original workspace');
  await assert.rejects(stat(join(target,'.timeskill-update-pending.json')), {code:'ENOENT'});
  const commands = await readFile(join(data,'service-log'),'utf8');
  assert.deepEqual(commands.trim().split('\n'), ['--suspend-upgrade 0.4.0','--suspend-upgrade 0.4.0',
    '--activate-upgrade 0.4.0','--activate-upgrade 0.4.0']);
  await run();
  assert.equal(await readFile(join(data,'service-log'),'utf8'), commands);
});



