import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
const primary = ['timeskill', 'lifepilot-setup'];
// Previously distributed, unmarked files can be upgraded without replacing personal edits.
const legacyDigests = new Set([
  '699b8d67662d3b5325dc103eae57faa11811958a874e9c7232d81d0f4ee11455', // timeagent
  '9d89e04b3def8cc9af458c1874bd780cce59ca6681189415c5f8d22f8fbe023d', // setup
  '18071b9eaf66c4ffb67fb45698017c2fe3686c5c1b332bc2decbb048557096d3', // calendar
  '04bdaa8123ea281d133f13f916e3370b2b3e057b11fac0ef9a47c705b4d469ff', // planner
  '8cbc2419621da9b749ef71615b71bf43953cbf89e689b5e7e768ab5eba7bc894', // schedule import
  '6eddc233da0fa4aae4dceb1d39651ac1c22b3bdb73510653e4517ca0f88888fb', // daily briefing
  'b7f67319ded1f2e99c7b19868e7766d6e8b2cae62e17fd95df1a10c0ed8b2af9', // shared CLI
]);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function readOptional(file) {
  try { return await readFile(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function replaceFile(file, contents) {
  await mkdir(dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, contents, { flag: 'wx' });
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
async function installOne(project, name, target, sourceProject = project) {
  const source = join(sourceProject, '.agents', 'skills', name);
  if (resolve(target) === resolve(source)) return;
  const entry = await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (entry?.isSymbolicLink()) throw new Error('同名技能目录已有链接，请检查其来源：' + target);
  const receipt = join(target, 'references', 'local-install.json');
  const previous = await readOptional(receipt);
  const owner = previous && JSON.parse(previous);
  if (owner && resolve(owner.projectRoot) !== resolve(project)) throw new Error('此技能已关联另一个本机项目：' + target);
  const files = {};
  const changes = [];
  for (const relative of name === 'lifepilot-setup' ? ['SKILL.md'] : ['SKILL.md', 'scripts/lifepilot.mjs']) {
    const incoming = await readFile(join(source, relative));
    files[relative] = digest(incoming);
    const dest = join(target, relative);
    const current = await readOptional(dest);
    if (current?.equals(incoming)) continue;
    if (current && !(owner ? owner.files?.[relative] === digest(current) : legacyDigests.has(digest(current))))
      throw new Error('已有同名技能包含本机修改，请保留或迁移该文件后再安装：' + dest);
    changes.push([dest, incoming]);
  }
  for (const [file, contents] of changes) await replaceFile(file, contents);
  const metadata = JSON.stringify({ projectRoot: resolve(project), files }, null, 2) + '\n';
  if (previous?.toString() !== metadata) await replaceFile(receipt, metadata);
}

// Older personal runtimes can keep serving their existing data and MCP bridge.
export async function installTimeSkill({ project, root, sourceProject = project }) {
  const oldReceipt = await readOptional(join(root, 'timeagent', 'references', 'local-install.json'));
  if (oldReceipt && resolve(JSON.parse(oldReceipt).projectRoot) !== resolve(project))
    throw new Error('原日程 Skill 已关联其他个人工作区，请检查原安装收据。');
  await installOne(project, 'timeskill', join(root, 'timeskill'), sourceProject);
}

export async function installAgentSkills({ agent, project, workspace, userSkillDirectory, command }) {
  if (['claude', 'gemini', 'qoder'].includes(agent)) {
    const hostDirectory = { claude: '.claude', gemini: '.gemini', qoder: '.qoder' }[agent];
    const userConfig = { claude: process.env.CLAUDE_CONFIG_DIR,
      gemini: process.env.GEMINI_CLI_HOME && join(process.env.GEMINI_CLI_HOME, '.gemini') }[agent] || join(homedir(), hostDirectory);
    const config = agent === 'qoder' ? (await import('./lifepilot-qoder-client.mjs')).qoderSkillConfig(command, workspace)
      : workspace ? join(workspace, hostDirectory) : userConfig;
    const root = userSkillDirectory ?? join(config, 'skills');
    await installTimeSkill({ project, root });
    return { skills: 1, skillDirectory: root };
  }
  userSkillDirectory ??= join(homedir(), '.agents', 'skills');
  // Codex searches user skills from unrelated repositories. An explicit workspace stays project-scoped.
  const userWide = agent === 'codex' && !workspace;
  const names = userWide ? primary : ['lifepilot-setup', ...(await import('../src/server/skill-catalog.mjs')).skillCatalog.map(skill => skill.id)];
  const root = userWide ? userSkillDirectory : agent === 'codex' ? join(workspace, '.agents', 'skills') : join(workspace, 'skills');
  if (!userWide && resolve(root) === resolve(project, '.agents', 'skills')) return { skills: names.length, skillDirectory: root };
  for (const name of names) {
    if (name === 'timeskill') await installTimeSkill({ project, root });
    else await installOne(project, name, userWide ? join(root, name) : join(root, 'lifepilot', name));
  }
  return { skills: names.length, skillDirectory: root };
}
