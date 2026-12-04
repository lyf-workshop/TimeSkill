import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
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
const registrationDirectory = '.timeskill-installed-skills';
const receiptPath = target => join(target, 'references', 'local-install.json');
const samePath = (a, b) => relative(resolve(a), resolve(b)) === '';
async function entry(path) {
  try { return await lstat(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function readOptional(file) {
  const stat = await entry(file);
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('技能安装路径被目录或链接占用：' + file);
  return readFile(file);
}
async function replaceFile(file, contents, mode) {
  await mkdir(dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, contents, { flag: 'wx', mode });
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
async function plainDirectory(path) {
  const stat = await entry(path);
  if (stat && !stat.isDirectory()) throw new Error('技能安装目录被文件或链接占用：' + path);
  return Boolean(stat);
}

async function managedRuntime(project) {
  const marker = join(project, '.timeagent-bootstrap-v1');
  return (await entry(marker))?.isFile() && (await readFile(marker, 'utf8')) === 'TimeAgent personal runtime\n';
}

async function planSkill(project, name, target, sourceProject, boundOnly) {
  const source = join(sourceProject, '.agents', 'skills', name);
  const originalSource = join(project, '.agents', 'skills', name);
  if (samePath(target, source) || samePath(target, originalSource)) return;
  if (boundOnly && !(await entry(target))?.isDirectory()) return;
  const exists = await plainDirectory(target);
  if (exists) {
    const actual = await realpath(target);
    for (const path of [source, originalSource]) {
      if ((await entry(path)) && samePath(actual, await realpath(path))) return;
    }
  }
  const receipt = receiptPath(target);
  if (boundOnly && (!(await entry(dirname(receipt)))?.isDirectory() || !(await entry(receipt))?.isFile())) return;
  await plainDirectory(dirname(receipt));
  const previous = await readOptional(receipt);
  const owner = previous && JSON.parse(previous);
  const owned = typeof owner?.projectRoot === 'string' && isAbsolute(owner.projectRoot) && samePath(owner.projectRoot, project);
  if (boundOnly && (!owned || !(await entry(join(target, 'SKILL.md')))?.isFile() || !(await entry(source))?.isDirectory())) return;
  if (owner && !owned) throw new Error('此技能已关联另一个本机项目：' + target);
  await plainDirectory(join(target, 'scripts'));
  const files = {};
  const changes = [];
  const paths = name === 'lifepilot-setup' ? ['SKILL.md'] : ['SKILL.md', 'scripts/lifepilot.mjs'];
  if (name === 'timeskill' && (await entry(join(source, 'scripts/update.mjs')))?.isFile()) paths.push('scripts/update.mjs');
  for (const file of paths) {
    const incoming = await readFile(join(source, file));
    files[file] = digest(incoming);
    const dest = join(target, file);
    const current = await readOptional(dest);
    if (current?.equals(incoming)) continue;
    const baseline = owner?.files?.[file];
    if (boundOnly && files[file] === baseline) continue;
    if ((current && !(owner ? baseline === digest(current) : legacyDigests.has(digest(current)))) ||
        (boundOnly && !current && baseline)) {
      throw new Error('已有同名技能包含本机修改，请保留或迁移该文件后再安装：' + dest);
    }
    changes.push({ dest, current, incoming });
  }
  const metadata = JSON.stringify({ projectRoot: resolve(project), files }, null, 2) + '\n';
  return { name, target, receipt, previous, metadata, changes };
}

async function applySkill(plan) {
  await plainDirectory(plan.target);
  await plainDirectory(dirname(plan.receipt));
  await plainDirectory(join(plan.target, 'scripts'));
  const currentReceipt = await readOptional(plan.receipt);
  if (!sameBytes(currentReceipt, plan.previous) && currentReceipt?.toString() !== plan.metadata) {
    throw new Error('技能安装收据已经变化，请重新检查：' + plan.receipt);
  }
  for (const { dest, current, incoming } of plan.changes) {
    const actual = await readOptional(dest);
    if (actual?.equals(incoming)) continue;
    if (!sameBytes(actual, current)) throw new Error('技能文件刚被修改，请重新检查：' + dest);
    await replaceFile(dest, incoming);
  }
  if (currentReceipt?.toString() !== plan.metadata) await replaceFile(plan.receipt, plan.metadata);
}

const sameBytes = (left, right) => left === null ? right === null : right !== null && left.equals(right);

async function register(project, { name, target }) {
  const directory = join(project, registrationDirectory);
  await plainDirectory(directory);
  await mkdir(directory, { mode: 0o700, recursive: true });
  const path = resolve(target);
  const key = digest(process.platform === 'win32' ? path.toLowerCase() : path);
  const file = join(directory, key + '.json');
  const record = JSON.stringify({ project: resolve(project), name, target: path }) + '\n';
  if ((await readOptional(file))?.toString() !== record) await replaceFile(file, record, 0o600);
}

async function installOne(project, name, target, sourceProject = project) {
  const plan = await planSkill(project, name, target, sourceProject, false);
  if (!plan) return;
  await applySkill(plan);
  if (await managedRuntime(project)) await register(project, plan);
}

// Older personal runtimes can keep serving their existing data and MCP bridge.
export async function installTimeSkill({ project, root, sourceProject = project }) {
  if (samePath(root, join(project, '.agents', 'skills')) || samePath(root, join(sourceProject, '.agents', 'skills'))) return;
  await plainDirectory(join(root, 'timeagent'));
  await plainDirectory(join(root, 'timeagent', 'references'));
  const oldReceipt = await readOptional(join(root, 'timeagent', 'references', 'local-install.json'));
  if (oldReceipt && resolve(JSON.parse(oldReceipt).projectRoot) !== resolve(project))
    throw new Error('原日程 Skill 已关联其他个人工作区，请检查原安装收据。');
  await installOne(project, 'timeskill', join(root, 'timeskill'), sourceProject);
}

// Refresh only actual installations. Old runtimes did not record their clients, so a
// launcher can supply its own skill directory to find receipts from the same installation.
export async function refreshInstalledSkills(project, { skillDirectory, preflight = false, sourceProject = project } = {}) {
  if (!await managedRuntime(project)) return { skills: 0, changed: 0 };
  const locations = new Map();
  function add(name, target) {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]*$/.test(name) || typeof target !== 'string' ||
        !isAbsolute(target) || basename(target) !== name) return;
    const path = resolve(target);
    locations.set(process.platform === 'win32' ? path.toLowerCase() : path, { name, target: path });
  }
  const registry = join(project, registrationDirectory);
  if (await plainDirectory(registry)) {
    for (const info of await readdir(registry, { withFileTypes: true })) {
      if (!info.isFile() || !/^[a-f0-9]{64}\.json$/.test(info.name)) continue;
      const record = JSON.parse(await readFile(join(registry, info.name), 'utf8'));
      if (typeof record.project === 'string' && samePath(record.project, project)) add(record.name, record.target);
    }
  }
  if (skillDirectory) {
    const dir = resolve(skillDirectory);
    const root = basename(dir).toLowerCase() === 'timeskill' ? dirname(dir) : dir;
    if (!samePath(root, join(project, '.agents', 'skills')) && !samePath(root, join(sourceProject, '.agents', 'skills'))) {
      add('timeskill', join(root, 'timeskill'));
      add('lifepilot-setup', join(root, 'lifepilot-setup'));
      const group = join(root, 'lifepilot');
      if ((await entry(group))?.isDirectory()) {
        for (const info of await readdir(group, { withFileTypes: true })) {
          if (info.isDirectory()) add(info.name, join(group, info.name));
        }
      }
    }
  }
  const plans = [];
  for (const { name, target } of locations.values()) {
    const plan = await planSkill(project, name, target, sourceProject, true);
    if (plan) plans.push(plan);
  }
  if (!preflight) {
    for (const plan of plans) {
      await applySkill(plan);
      await register(project, plan);
    }
  }
  return { skills: plans.length, changed: plans.filter(p => p.changes.length || p.previous.toString() !== p.metadata).length };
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
