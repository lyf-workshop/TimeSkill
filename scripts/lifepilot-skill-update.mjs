import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { compareVersions, downloadRelease, fetchLatestRelease } from '../.agents/skills/timeskill/scripts/release-update.mjs';
import { recoverInterruptedUpgrade } from '../.agents/skills/timeskill/scripts/upgrade-runtime.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
const pendingFile = '.timeskill-update-pending.json';

async function optionalText(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function isManagedRuntime(project) {
  const marker = join(project, '.timeagent-bootstrap-v1');
  try { return (await lstat(marker)).isFile() && (await readFile(marker, 'utf8')) === 'TimeAgent personal runtime\n'; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function installedVersion(project) {
  const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
  if (pkg.name !== 'lifepilot') throw new Error('此目录不属于 TimeSkill。');
  compareVersions(pkg.version, pkg.version);
  return pkg.version;
}

export async function pendingVersion(project) {
  const text = await optionalText(join(project, pendingFile));
  return text ? JSON.parse(text).version : null;
}

async function check({ project, fetchImpl }) {
  const currentVersion = await installedVersion(project);
  const managed = await isManagedRuntime(project);
  if (managed && await pendingVersion(project) === currentVersion) {
    return { status: 'finish-update', currentVersion, version: currentVersion, managed };
  }
  let release;
  try { release = await fetchLatestRelease({ fetchImpl }); }
  catch (error) { return { status: 'unavailable', currentVersion, managed, message: error.message }; }
  if (compareVersions(release.version, currentVersion) <= 0) return { status: 'current', currentVersion, managed };
  return { status: 'available', currentVersion, managed, ...release };
}

// Use a fresh Node process so activation loads the just-installed service modules.
export async function serviceCommand(codeRoot, command, project) {
  try {
    const result = await exec(process.execPath, [join(codeRoot, 'scripts/lifepilot-onboarding.mjs'), command, project],
      { windowsHide: true, timeout: 90_000, maxBuffer: 64 * 1024 });
    return JSON.parse(result.stdout.trim());
  } catch (error) { throw new Error(String(error.stderr || error.message).trim().slice(0, 600)); }
}

export async function markPending(project, version) {
  const dest = join(project, pendingFile);
  const temp = dest + '.' + randomUUID();
  try {
    await writeFile(temp, JSON.stringify({ version }), { flag: 'wx', mode: 0o600 });
    await rename(temp, dest);
  } finally { await rm(temp, { force: true }); }
}

export async function acquireUpdateLock(project) {
  const { DatabaseSync } = await import('node:sqlite');
  const lockPath = join(project, '.timeskill-update.sqlite');
  try {
    if (!(await lstat(lockPath)).isFile()) throw new Error('更新锁路径不是普通文件。');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const lock = new DatabaseSync(lockPath);
  try {
    lock.exec('BEGIN IMMEDIATE');
    return lock;
  } catch (error) {
    lock.close();
    if (error.errcode === 5) throw new Error('另一个会话正在升级此安装，请稍后重新检查。');
    throw error;
  }
}

async function apply(version, { project, skillDirectory, fetchImpl, runService = serviceCommand }) {
  if (!await isManagedRuntime(project)) throw new Error('此工作区使用源码部署，请由该部署的维护者更新原项目。');
  const lock = await acquireUpdateLock(project);
  let stage;
  try {
    await recoverInterruptedUpgrade(project);
    const current = await installedVersion(project);
    const previousAttempt = await pendingVersion(project);
    const comparison = compareVersions(version, current);
    if (comparison < 0) throw new Error('本机已有更高版本。请重新检查更新。');
    if (comparison === 0 && previousAttempt !== version) return { status: 'current', currentVersion: current };
    let installerRoot = project;
    if (comparison > 0) {
      const release = await fetchLatestRelease({ fetchImpl });
      if (release.version !== version) throw new Error('官方最新版已变化。请重新检查，并由用户确认新的版本号。');
      stage = await mkdtemp(join(tmpdir(), 'timeskill-release-'));
      const unpacked = await downloadRelease(release, stage, { fetchImpl });
      installerRoot = join(unpacked, 'resources', 'runtime');
      const { refreshInstalledSkills } = await import(pathToFileURL(join(installerRoot, 'scripts/lifepilot-install-skills.mjs')).href);
      await refreshInstalledSkills(project, { skillDirectory, sourceProject: installerRoot, preflight: true });
      const { preparePersonalRuntime } = await import(pathToFileURL(join(unpacked, 'scripts/bootstrap.mjs')).href);
      let suspended = false;
      await preparePersonalRuntime({ source: installerRoot, target: project,
        beforeApply: async () => {
          const result = await runService(installerRoot, '--suspend-upgrade', project);
          suspended = result.status === 'suspended';
          if (result.status === 'restart-required') {
            throw new Error('正在运行的旧版个人服务需要先停止一次。停止后可在聊天中继续这次升级，原版本仍可使用。');
          }
          if (!['suspended', 'inactive'].includes(result.status)) throw new Error('无法核实原工作区服务已暂停，请重新检查。');
          await markPending(project, version);
        },
        afterRollback: async () => { if (suspended) await runService(project, '--activate-upgrade', project); },
      });
    }
    if (await installedVersion(project) !== version) throw new Error('运行时版本与已确认的版本不一致。');
    const { refreshInstalledSkills } = await import(pathToFileURL(join(installerRoot, 'scripts/lifepilot-install-skills.mjs')).href);
    // Recover a stopped service even if a client skill has since been locally edited.
    const service = await runService(project, '--activate-upgrade', project);
    if (!['running', 'inactive'].includes(service.status) || service.version !== version) {
      throw new Error('产品文件已更新，服务版本尚未核实。请重新检查以完成激活。');
    }
    await refreshInstalledSkills(project, { skillDirectory });
    await unlink(join(project, pendingFile));
    return { status: 'updated', version, service: service.status };
  } finally {
    try { if (stage) await rm(stage, { recursive: true, force: true, maxRetries: 3 }); }
    finally { lock.close(); }
  }
}

export async function updateCommand(argv, options = {}) {
  const settings = { project: projectRoot, ...options };
  if (argv.length === 1 && argv[0] === 'check') return check(settings);
  if (argv.length === 3 && argv[0] === 'apply' && argv[1] === '--confirmed-version' && /^\d+\.\d+\.\d+$/.test(argv[2])) {
    return apply(argv[2], settings);
  }
  throw new Error('使用 check 检查版本。用户确认后，使用 apply --confirmed-version X.Y.Z 升级。');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { console.log(JSON.stringify(await updateCommand(process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
