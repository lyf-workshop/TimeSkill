import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { installAgentSkills, installTimeSkill, refreshInstalledSkills } from '../../scripts/lifepilot-install-skills.mjs';
import { setSkillEnabled, skillCatalog, skillListings, toolEnabled } from '../../src/server/skill-catalog.mjs';

const project = fileURLToPath(new URL('../..', import.meta.url));
test('Codex discovers personal skills outside the source project and preserves local changes on reinstall', async t => {
  const base = await realpath(tmpdir());
  const dir = await mkdtemp(join(base, 'timeagent-user-skills-'));
  t.after(async () => { if (dirname(await realpath(dir)) === base) await rm(dir, { recursive: true }); });
  const options = { project, agent: 'codex', userSkillDirectory: dir };
  assert.equal((await installAgentSkills(options)).skills, 2);
  for (const name of ['timeskill', 'lifepilot-setup']) {
    const info = JSON.parse(await readFile(join(dir, name, 'references', 'local-install.json'), 'utf8'));
    assert.equal(info.projectRoot, resolve(project));
    assert.deepEqual(await readFile(join(dir, name, 'SKILL.md')), await readFile(join(project, '.agents', 'skills', name, 'SKILL.md')));
  }
  await installAgentSkills(options);
  const custom = join(dir, 'timeskill', 'SKILL.md');
  await writeFile(custom, 'my local version');
  await assert.rejects(installAgentSkills(options), /本机修改/);
  assert.equal(await readFile(custom, 'utf8'), 'my local version');
});

test('existing TimeAgent disable settings also apply to TimeSkill and can be changed by either client', () => {
  const state = { disabledSkills:['timeagent'] };
  assert.equal(skillListings(state).find(skill => skill.id === 'timeskill').enabled, false);
  assert.equal(toolEnabled(state,'open_workbench'), false);
  assert.equal(setSkillEnabled(state,'timeskill',true), true);
  assert.equal(toolEnabled(state,'open_workbench'), true);
  assert.equal(setSkillEnabled(state,'timeagent',false), true);
  assert.deepEqual(state.disabledSkills,['timeskill']);
});

async function sampleProjects(t) {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'timeskill-managed-clients-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const original = join(dir, 'original'), incoming = join(dir, 'incoming');
  const names = ['lifepilot-setup', ...skillCatalog.map(s => s.id)];
  for (const [source, revision] of [[original, 'old'], [incoming, 'new']]) {
    for (const name of names) {
      const skill = join(source, '.agents', 'skills', name);
      await mkdir(join(skill, 'scripts'), { recursive: true });
      await writeFile(join(skill, 'SKILL.md'), name + ' ' + revision);
      if (name !== 'lifepilot-setup') await writeFile(join(skill, 'scripts/lifepilot.mjs'), 'client from release');
      if (name === 'timeskill' && revision === 'new') await writeFile(join(skill, 'scripts/update.mjs'), 'update launcher');
    }
  }
  return { dir, original, incoming, markManaged: () => writeFile(join(original, '.timeagent-bootstrap-v1'), 'TimeAgent personal runtime\n') };
}

test('refreshes all concurrently registered clients from one staged release after a read-only preflight', async t => {
  const { dir, original, incoming, markManaged } = await sampleProjects(t);
  await markManaged();
  const first = join(dir, 'codex-skills'), second = join(dir, 'claude-skills');
  await Promise.all([
    installAgentSkills({ project: original, agent: 'codex', userSkillDirectory: first }),
    installAgentSkills({ project: original, agent: 'claude', userSkillDirectory: second }),
  ]);
  const local = join(first, 'timeskill/scripts/lifepilot.mjs');
  await writeFile(local, 'my local client');
  const options = { sourceProject: incoming };
  assert.deepEqual(await refreshInstalledSkills(original, { ...options, preflight: true }), { skills: 3, changed: 3 });
  assert.equal(await readFile(join(second, 'timeskill/SKILL.md'), 'utf8'), 'timeskill old');
  await assert.rejects(readFile(join(second, 'timeskill/scripts/update.mjs')), { code: 'ENOENT' });
  assert.deepEqual(await refreshInstalledSkills(original, options), { skills: 3, changed: 3 });
  for (const client of [first, second]) {
    assert.equal(await readFile(join(client, 'timeskill/SKILL.md'), 'utf8'), 'timeskill new');
    assert.equal(await readFile(join(client, 'timeskill/scripts/update.mjs'), 'utf8'), 'update launcher');
  }
  assert.equal(await readFile(local, 'utf8'), 'my local client');
  assert.deepEqual(await refreshInstalledSkills(original, options), { skills: 3, changed: 0 });
  assert.equal(await readFile(join(original, '.agents/skills/timeskill/SKILL.md'), 'utf8'), 'timeskill old');
});

test('checks every receipt before applying, and leaves uninstalled skills and a different workspace alone', async t => {
  const { dir, original, incoming, markManaged } = await sampleProjects(t);
  await markManaged();
  const client = join(dir, 'codex-skills');
  await installAgentSkills({ project: original, agent: 'codex', userSkillDirectory: client });
  const setup = join(client, 'lifepilot-setup');
  const custom = join(setup, 'SKILL.md');
  await writeFile(custom, 'custom setup');
  const options = { sourceProject: incoming };
  await assert.rejects(refreshInstalledSkills(original, { ...options, preflight: true }), /本机修改/);
  await assert.rejects(refreshInstalledSkills(original, options), /本机修改/);
  assert.equal(await readFile(join(client, 'timeskill/SKILL.md'), 'utf8'), 'timeskill old');
  const receipt = join(setup, 'references/local-install.json');
  await writeFile(receipt, JSON.stringify({ projectRoot: join(dir, 'other-workspace') }));
  await rm(join(client, 'timeskill'), { recursive: true });
  assert.deepEqual(await refreshInstalledSkills(original, options), { skills: 0, changed: 0 });
  await assert.rejects(readFile(join(client, 'timeskill/SKILL.md')), { code: 'ENOENT' });
  assert.equal(await readFile(custom, 'utf8'), 'custom setup');
});

test('adopts legacy receipts in a supplied client directory and skips the project source directory', async t => {
  const { dir, original, incoming, markManaged } = await sampleProjects(t);
  const workspace = join(dir, 'client');
  const { skillDirectory, skills } = await installAgentSkills({ project: original, agent: 'openclaw', workspace });
  assert.deepEqual(await refreshInstalledSkills(original, { skillDirectory, sourceProject: incoming }), { skills: 0, changed: 0 });
  await markManaged();
  const options = { sourceProject: incoming, skillDirectory: join(skillDirectory, 'timeskill') };
  assert.deepEqual(await refreshInstalledSkills(original, { ...options, preflight: true }), { skills, changed: skills });
  assert.deepEqual(await refreshInstalledSkills(original, { sourceProject: incoming }), { skills: 0, changed: 0 });
  // Simulate a file copied before an interrupted receipt write.
  await writeFile(join(skillDirectory, 'timeskill/SKILL.md'), 'timeskill new');
  assert.deepEqual(await refreshInstalledSkills(original, options), { skills, changed: skills });
  assert.equal(await readFile(join(skillDirectory, 'lifepilot/calendar/SKILL.md'), 'utf8'), 'calendar new');
  assert.deepEqual(await refreshInstalledSkills(original, { sourceProject: incoming }), { skills, changed: 0 });
  const source = join(original, '.agents/skills');
  await installTimeSkill({ project: original, sourceProject: incoming, root: source });
  await assert.rejects(readFile(join(source, 'timeskill/references/local-install.json')), { code: 'ENOENT' });
});
