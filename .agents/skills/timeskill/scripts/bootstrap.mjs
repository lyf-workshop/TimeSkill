import { execFile } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const exec = promisify(execFile);
const skill = fileURLToPath(new URL('../', import.meta.url));
const marker = '.timeagent-bootstrap-v1';
const markerText = 'TimeAgent personal runtime\n';

async function entry(path) {
  try { return await lstat(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function checkRuntime(path) {
  const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
  if (pkg.name !== 'lifepilot' || !(await entry(join(path, 'package-lock.json')))?.isFile() ||
      !(await entry(join(path, 'scripts', 'lifepilot-connect.mjs')))?.isFile()) {
    throw new Error('安装包缺少 TimeSkill 运行所需的文件，请重新下载完整的 Skill ZIP。');
  }
  return pkg;
}

async function owned(path) {
  if (!(await entry(path))?.isDirectory()) return false;
  const flag = join(path, marker);
  return (await entry(flag))?.isFile() && (await readFile(flag, 'utf8')) === markerText;
}

async function installDependencies(cwd) {
  let file = 'npm';
  let args = ['ci', '--no-audit', '--no-fund'];
  if (process.platform === 'win32') {
    const dirs = [dirname(process.execPath), ...(process.env.PATH || '').split(delimiter)];
    let npmCli;
    for (const dir of dirs) {
      const candidate = join(dir.replace(/^"|"$/g, ''), 'node_modules', 'npm', 'bin', 'npm-cli.js');
      if (isAbsolute(candidate) && (await entry(candidate))?.isFile()) { npmCli = candidate; break; }
    }
    if (!npmCli) throw new Error('未找到 npm，请安装包含 npm 的 Node.js，再重新打开工作台。');
    file = process.execPath;
    args = [npmCli, ...args];
  }
  try { await exec(file, args, { cwd, windowsHide: true, timeout: 600_000, maxBuffer: 4_000_000 }); }
  catch { throw new Error('安装 TimeSkill 依赖失败，请检查 npm 和网络连接，再重新打开工作台。'); }
}

export async function preparePersonalRuntime({ source, target, install = installDependencies }) {
  const incoming = await checkRuntime(source);
  const exists = await entry(target);
  if (exists && !await owned(target)) throw new Error('个人安装目录已存在，无法确认它的来源。请使用原有工作区。');
  if (exists) {
    const installed = await checkRuntime(target);
    if (incoming.version === '0.3.0' && ['0.2.0', '0.2.1'].includes(installed.version)) {
      const { upgradeRuntime } = await import('./upgrade-runtime.mjs');
      await upgradeRuntime(source, target);
    } else if (incoming.version === '0.3.0' && (!installed.version || /^0\.[012]\./.test(installed.version))) {
      throw new Error('没有这份旧运行时的发布文件摘要，无法识别本机定制。请先备份原目录，停止原服务，把新版 resources/runtime 中的产品文件合并到 '
        + target + '，保留 data 和本机配置，然后在该目录运行 npm ci 并重试安装。');
    }
    if ((await entry(join(target, 'node_modules')))?.isDirectory()) return target;
  }
  const parent = dirname(target);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(parent, '.timeagent-install-'));
  try {
    if (exists) {
      for (const name of ['package.json', 'package-lock.json']) await cp(join(target, name), join(stage, name));
    } else {
      await cp(source, stage, { recursive: true, filter(path) {
        const rootEntry = relative(source, path).split(/[\\/]/)[0];
        return !['.git', '.env', 'data', 'node_modules'].includes(rootEntry);
      } });
    }
    await install(stage);
    if (!(await entry(join(stage, 'node_modules')))?.isDirectory()) throw new Error('依赖安装未完成，请重试。');
    if (!exists) await writeFile(join(stage, marker), markerText, { mode: 0o600, flag: 'wx' });
    try {
      await rename(exists ? join(stage, 'node_modules') : stage, exists ? join(target, 'node_modules') : target);
    } catch (error) {
      // Another first launch can finish installing its own complete copy first.
      if (!await owned(target) || !(await entry(join(target, 'node_modules')))?.isDirectory()) throw error;
    }
  } finally {
    // stage is the unique directory this invocation created directly under parent.
    if (dirname(stage) === parent) await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
  return target;
}

export async function bootstrap({ agent, cli, skillDirectory = skill, target = join(homedir(), '.timeagent', 'personal') }) {
  if (!['codex', 'openclaw', 'claude', 'gemini', 'qoder'].includes(agent)) throw new Error('--agent 可选 codex、openclaw、claude、gemini 或 qoder。');
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 16)) throw new Error('需要 Node.js 22.16 或更高版本。');
  const source = join(skillDirectory, 'resources', 'runtime');
  const receipt = join(skillDirectory, 'references', 'local-install.json');
  const bound = await entry(receipt);
  if (bound && resolve(JSON.parse(await readFile(receipt, 'utf8')).projectRoot) !== resolve(target)) {
    throw new Error('此 Skill 已绑定其他个人工作区，请通过原安装收据或当前 MCP 连接继续打开。');
  }
  if (!(await entry(source))?.isDirectory()) throw new Error('这份 Skill 缺少内置运行包。已接入时使用原连接，首次安装请下载新版 Skill ZIP。');
  await checkRuntime(source);
  const { agentCommand, readServer, matchesServer } = await import(pathToFileURL(join(source, 'scripts', 'lifepilot-agent-cli.mjs')).href);
  const command = await agentCommand(agent, cli);
  command.cwd = process.cwd();
  const configured = await readServer(command, agent);
  const bridgeArgs = [join(target, 'scripts', 'lifepilot-connected-mcp.mjs'), '--client', agent];
  if (configured && !matchesServer(configured, agent, bridgeArgs)) {
    throw new Error('这个 Agent 已配置其他或已停用的 LifePilot 连接，请在原连接中核对授权。');
  }
  const data = join(target, 'data', 'onboarding');
  const hasSettings = (await entry(join(data, 'settings.json')))?.isFile();
  const hasWorkspace = (await entry(join(data, 'workspace.sqlite')))?.isFile();
  if (((configured || bound) && !(hasSettings && hasWorkspace)) || (hasWorkspace && !hasSettings)) {
    throw new Error('已有工作区缺少原配置或数据库，请恢复原目录后再打开工作台。');
  }
  await preparePersonalRuntime({ source, target });
  const connect = join(target, 'scripts', 'lifepilot-connect.mjs');
  let connected;
  try {
    const { stdout } = await exec(process.execPath, [connect, '--agent', agent, '--json', ...(cli ? ['--cli', resolve(cli)] : [])],
      { cwd: command.cwd, timeout: 150_000, windowsHide: true });
    connected = JSON.parse(stdout.trim());
  } catch (error) {
    const detail = String(error.stderr || '').trim();
    throw new Error(detail.startsWith('LifePilot 接入失败。') ? detail.slice(0, 350) : '个人服务已准备好，请在此安装目录重试接入当前 Agent。');
  }
  if (!(await entry(join(target, '.agents', 'skills', 'timeskill', 'SKILL.md')))?.isFile()) {
    const { installTimeSkill } = await import(pathToFileURL(join(source, 'scripts', 'lifepilot-install-skills.mjs')).href);
    if (typeof connected?.skillDirectory !== 'string' || !isAbsolute(connected.skillDirectory))
      throw new Error('原个人服务未返回 Agent 的技能安装目录。');
    await installTimeSkill({ project: target, root: connected.skillDirectory, sourceProject: source });
  }
  return { status: 'connected', agent, projectRoot: target };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { agent: { type: 'string' }, cli: { type: 'string' } } });
    console.log(JSON.stringify(await bootstrap(values)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
