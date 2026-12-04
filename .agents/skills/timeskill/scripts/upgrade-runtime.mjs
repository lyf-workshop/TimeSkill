import { createHash, randomUUID } from 'node:crypto';
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { compareVersions } from './release-update.mjs';

const baselineFile = new URL('./runtime-baselines.json', import.meta.url);
const rootEntries = new Set(['.agents', 'docs', 'public', 'scripts', 'src', 'test', '.dockerignore',
  '.env.example', '.gitignore', 'Dockerfile', 'package.json', 'package-lock.json', 'README.md']);
const receiptName = '.timeskill-runtime-manifest.json';
const journalName = '.timeskill-upgrade.json';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function metadata(path) {
  try { return await lstat(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function productPath(name) {
  const parts = name.split('/');
  return rootEntries.has(parts[0]) && parts.every(part => part && part !== '.' && part !== '..' && !/[\\:\0]/u.test(part))
    && !parts.includes('local-install.json');
}

async function productFiles(root, relative = '') {
  const files = [];
  for (const item of await readdir(join(root, relative), { withFileTypes: true })) {
    if (!relative && !rootEntries.has(item.name) || item.name === 'local-install.json') continue;
    const name = relative ? relative + '/' + item.name : item.name;
    if (!productPath(name)) throw new Error('运行包包含无效的产品文件路径。');
    if (item.isDirectory()) files.push(...await productFiles(root, name));
    else if (item.isFile()) files.push(name);
    else throw new Error('安装包内包含非普通文件：' + name);
  }
  return files.sort();
}

export async function copyProductFiles(source, destination) {
  for (const name of await productFiles(source)) {
    const target = join(destination, name);
    await mkdir(dirname(target), { recursive: true });
    await cp(join(source, name), target);
  }
}

async function destinationInfo(root, name) {
  if (!productPath(name)) throw new Error('无效的产品文件路径。');
  let directory = root;
  for (const segment of name.split('/').slice(0, -1)) {
    directory = join(directory, segment);
    const info = await metadata(directory);
    if (info && !info.isDirectory()) throw new Error('升级路径被本机文件或链接占用：' + name);
  }
  const info = await metadata(join(root, name));
  if (info && !info.isFile()) throw new Error('升级路径被本机目录或链接占用：' + name);
  return info;
}

async function replace(path, bytes, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode });
    await chmod(temp, mode);
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function productHashes(source) {
  const files = {};
  for (const name of await productFiles(source)) files[name] = digest(await readFile(join(source, name)));
  return files;
}

function validHashes(files) {
  return files && typeof files === 'object' && !Array.isArray(files) && Object.hasOwn(files, 'package.json') &&
    Object.entries(files).every(([name, hash]) => productPath(name) && /^[0-9a-f]{64}$/.test(hash));
}

async function publishedBaseline(version) {
  const baselines = JSON.parse(await readFile(baselineFile, 'utf8'));
  if (Object.hasOwn(baselines, version)) return baselines[version];
  // 0.2.0 was published as a delta against the original 0.2.1 inventory.
  if (version === '0.2.0') return Object.fromEntries(Object.entries({ ...baselines['0.2.1'],
    ...baselines['0.2.0-changes-from-0.2.1'] }).filter(([,hash]) => hash));
  return null;
}

async function readPrivateJson(target, name) {
  const path = join(target, name);
  const info = await metadata(path);
  if (!info) return null;
  if (!info.isFile()) throw new Error('安装器记录被目录或链接占用：' + name);
  return JSON.parse(await readFile(path, 'utf8'));
}

function inventoryChecksum(version, files) {
  return digest(JSON.stringify([version, Object.entries(files).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)]));
}

async function readReceipt(target) {
  const receipt = await readPrivateJson(target, receiptName);
  if (receipt && (receipt.schema !== 1 || !validHashes(receipt.files) ||
      receipt.checksum !== inventoryChecksum(receipt.version, receipt.files))) {
    throw new Error('个人运行时的产品文件基线已损坏，请恢复安装记录后重试。');
  }
  return receipt;
}

async function saveReceipt(target, version, files, commitId) {
  if (!validHashes(files)) throw new Error('产品文件摘要清单无效。');
  await replace(join(target, receiptName), JSON.stringify({ schema: 1, version, files, checksum: inventoryChecksum(version, files), commitId }) + '\n');
}

export async function recordFreshRuntime(source, target, version) {
  compareVersions(version, version);
  await saveReceipt(target, version, await productHashes(source));
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

async function dependencySignature(root, overrides = {}) {
  const json = async name => JSON.parse(await readFile(join(overrides[name] || root, name), 'utf8'));
  const [pkg, lock] = await Promise.all([json('package.json'), json('package-lock.json')]);
  delete lock.version;
  if (lock.packages?.['']) delete lock.packages[''].version;
  const keys = ['dependencies','devDependencies','optionalDependencies','peerDependencies','peerDependenciesMeta','overrides',
    'bundledDependencies','bundleDependencies','workspaces','os','cpu','libc','engines','packageManager'];
  const lifecycle = ['preinstall','install','postinstall','prepublish','preprepare','prepare','postprepare'];
  const scripts = Object.fromEntries(lifecycle.filter(key => pkg.scripts?.[key]).map(key => [key, pkg.scripts[key]]));
  return digest(JSON.stringify(canonical([lock, Object.fromEntries(keys.map(key => [key,pkg[key]])), scripts])));
}

async function planChanges(source, target, oldFiles, nextFiles) {
  const changes = [];
  const conflicts = [];
  for (const name of new Set([...Object.keys(oldFiles), ...Object.keys(nextFiles)])) {
    const before = oldFiles[name] ?? null;
    const after = nextFiles[name] ?? null;
    if (before === after) continue; // Preserve a local edit when the release did not touch the file.
    const info = await destinationInfo(target, name);
    const actual = info ? digest(await readFile(join(target, name))) : null;
    if (actual === after) continue;
    if (actual !== before) conflicts.push(name);
    else changes.push({ name, before, after, mode: info?.mode ?? (await metadata(join(source, name)))?.mode });
  }
  if (conflicts.length) throw new Error('以下文件同时有本机修改和新版更新：' + conflicts.join('、') + '。请核对这些文件后重试。');
  return changes.sort((a,b) => Number(a.name === 'package.json') - Number(b.name === 'package.json'));
}

async function removeScratch(target, leaf) {
  if (!/^\.timeskill-stage-[A-Za-z0-9_-]+$/.test(leaf)) throw new Error('安装器暂存路径无效。');
  const folder = join(target, leaf);
  const info = await metadata(folder);
  if (info && !info.isDirectory()) throw new Error('安装器暂存路径被链接或文件占用。');
  if (info) {
    for (const name of await readdir(folder)) {
      if (name !== '.owner') await rm(join(folder, name), { recursive: true, force: true, maxRetries: 3 });
    }
    await rm(join(folder, '.owner'), { force: true });
    await rmdir(folder);
  }
}

async function recover(target) {
  const journal = await readPrivateJson(target, journalName);
  if (!journal) return;
  if (!/^\.timeskill-stage-[A-Za-z0-9_-]{6}$/.test(journal.leaf) || !/^[0-9a-f-]{36}$/.test(journal.commitId) ||
      !Array.isArray(journal.changes)) {
    throw new Error('安装器的恢复记录无效。');
  }
  const stage = join(target, journal.leaf);
  const present = await metadata(stage);
  if (present) {
    if (!present.isDirectory()) throw new Error('无法核实安装器暂存目录的来源。');
    const owner = join(stage, '.owner');
    if ((await metadata(owner))?.isFile() ? (await readFile(owner, 'utf8')) !== journal.commitId : (await readdir(stage)).length > 0)
      throw new Error('无法核实安装器暂存目录的来源。');
  }
  const receipt = await readReceipt(target);
  const committed = journal.commitId && receipt?.commitId === journal.commitId;
  if (journal.applying && !committed) {
    for (const change of [...journal.changes].reverse()) {
      const { name, before, after, mode } = change;
      const info = await destinationInfo(target, name);
      const path = join(target, name);
      const current = info && digest(await readFile(path));
      if (current === before) continue;
      if (current !== after) throw new Error('中断的更新包含新的本机修改，请先核对：' + name);
      if (before === null) await unlink(path);
      else {
        const saved = await readFile(join(stage, 'previous', name));
        if (digest(saved) !== before) throw new Error('升级恢复文件校验失败：' + name);
        await replace(path, saved, mode);
      }
    }
    if (journal.dependenciesChanged) {
      const old = join(stage, 'previous-modules'), active = join(target, 'node_modules');
      if (await metadata(old)) {
        if (await metadata(active)) await rename(active, join(stage, 'aborted-modules'));
        await rename(old, active);
      } else if (!journal.hadModules && await metadata(active)) await rename(active, join(stage, 'aborted-modules'));
    }
  }
  await removeScratch(target, journal.leaf);
  await unlink(join(target, journalName));
}

async function applyUpgrade(source, target, { loadBaseline = publishedBaseline, install, beforeApply, afterRollback }) {
  await recover(target);
  const readPackage = async root => JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const installed = await readPackage(target), incoming = await readPackage(source);
  const receipt = await readReceipt(target);
  if (receipt && receipt.version !== installed.version) throw new Error('本机 package.json 版本与安装记录不符，请保留并核对本机修改。');
  const comparison = compareVersions(incoming.version, installed.version);
  const newer = comparison > 0;
  const modules = await metadata(join(target, 'node_modules'));
  if (modules && !modules.isDirectory()) throw new Error('node_modules 被本机链接或文件占用，请核对原安装目录。');
  if (!newer && modules && receipt) return;
  const sourceRoot = newer || comparison === 0 ? source : target;
  const oldFiles = receipt?.files || await loadBaseline(installed.version) || (comparison === 0 ? await productHashes(source) : null);
  if (!oldFiles) throw new Error('当前安装没有可校验的产品文件基线，请使用该版本的官方安装包核对并登记原版后再更新。');
  if (!validHashes(oldFiles)) throw new Error('已安装版本的产品基线无效。');
  if (!receipt) await saveReceipt(target, installed.version, oldFiles);
  if (!newer && modules) return;
  const nextFiles = newer ? await productHashes(source) : oldFiles;
  const changes = newer ? await planChanges(source, target, oldFiles, nextFiles) : [];
  const overrides = Object.fromEntries(changes.filter(change => ['package.json','package-lock.json'].includes(change.name))
    .map(change => [change.name, sourceRoot]));
  // A legacy interrupted installer may already have copied the new lockfile without installing dependencies.
  const preexistingNewLock = newer && oldFiles['package-lock.json'] !== nextFiles['package-lock.json'] && !overrides['package-lock.json'];
  const dependenciesChanged = !modules || preexistingNewLock || await dependencySignature(target) !== await dependencySignature(target, overrides);
  const info = { target, fromVersion: installed.version, toVersion: newer ? incoming.version : installed.version, dependenciesChanged };
  const stage = await mkdtemp(join(target, '.timeskill-stage-'));
  const journal = { leaf: basename(stage), applying: false, changes, dependenciesChanged,
    hadModules: Boolean(modules), commitId: randomUUID() };
  const journalPath = join(target, journalName);
  let beforeCalled = false;
  try {
    await writeFile(join(stage, '.owner'), journal.commitId, { flag: 'wx', mode: 0o600 });
    await replace(journalPath, JSON.stringify(journal));
    for (const change of changes) {
      if (change.before === null) continue;
      const backup = join(stage, 'previous', change.name);
      await mkdir(dirname(backup), { recursive: true });
      await cp(join(target, change.name), backup);
      if (digest(await readFile(backup)) !== change.before) throw new Error('产品文件在更新前发生变化：' + change.name);
    }
    if (dependenciesChanged) {
      const candidate = join(stage, 'candidate');
      await mkdir(candidate);
      await copyProductFiles(sourceRoot, candidate);
      for (const name of ['package.json','package-lock.json']) await cp(join(overrides[name] || target, name), join(candidate, name));
      if (!install) throw new Error('升级需要重新安装本版依赖。');
      await install(candidate);
      if (!(await metadata(join(candidate, 'node_modules')))?.isDirectory()) throw new Error('依赖安装未完成，请重试。');
    }
    if (beforeApply) { beforeCalled = true; await beforeApply(info); }
    journal.applying = true;
    await replace(journalPath, JSON.stringify(journal));
    for (const { name, before, after, mode } of changes) {
      const info = await destinationInfo(target, name);
      const path = join(target, name);
      if ((info ? digest(await readFile(path)) : null) !== before) throw new Error('产品文件在更新中被修改：' + name);
      if (after === null) await unlink(path);
      else {
        const bytes = await readFile(join(source, name));
        if (digest(bytes) !== after) throw new Error('新版产品文件在更新中发生变化：' + name);
        await replace(path, bytes, mode);
      }
    }
    if (dependenciesChanged) {
      const active = join(target, 'node_modules');
      if (modules) await rename(active, join(stage, 'previous-modules'));
      await rename(join(stage, 'candidate', 'node_modules'), active);
    }
    await saveReceipt(target, info.toVersion, nextFiles, journal.commitId);
  } catch (error) {
    if (await metadata(journalPath)) await recover(target);
    else await removeScratch(target, journal.leaf);
    if (beforeCalled && afterRollback) await afterRollback(info);
    throw error;
  }
  await recover(target); // Discard backups only after the manifest and dependencies are committed.
}

async function withInstallerLock(target, work) {
  const marker = join(target, '.timeagent-bootstrap-v1');
  if (!(await metadata(target))?.isDirectory() || !(await metadata(marker))?.isFile() ||
      (await readFile(marker, 'utf8')) !== 'TimeAgent personal runtime\n') throw new Error('此目录不是已登记的托管安装，请通过原源码仓库更新。');
  const { DatabaseSync } = await import('node:sqlite');
  const lockPath = join(target, '.timeskill-installer.sqlite');
  const lockFile = await metadata(lockPath);
  if (lockFile && !lockFile.isFile()) throw new Error('安装器的锁文件路径被占用。');
  const lock = new DatabaseSync(lockPath);
  try {
    const deadline = Date.now() + 660_000; // Includes the bounded npm ci wait in another installer.
    for (;;) {
      try { lock.exec('BEGIN IMMEDIATE'); break; } catch (error) {
        if (error.errcode !== 5 || Date.now() >= deadline) throw error;
        await wait(100);
      }
    }
    return await work();
  } finally { lock.close(); }
}

export async function recoverInterruptedUpgrade(target) {
  if (!await metadata(join(target, journalName))) return;
  await withInstallerLock(target, () => recover(target));
}

export async function upgradeRuntime(source, target, options = {}) {
  return withInstallerLock(target, () => applyUpgrade(source, target, typeof options === 'function' ? { loadBaseline: options } : options));
}

