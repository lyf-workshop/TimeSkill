import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { installAgentSkills } from '../../scripts/lifepilot-install-skills.mjs';
import { setSkillEnabled, skillListings, toolEnabled } from '../../src/server/skill-catalog.mjs';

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
