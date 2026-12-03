import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// These hashes come from the published source ZIPs. They distinguish local edits
// from product updates, including installations predating per-file receipts.
const baselineFile = new URL('./runtime-baselines.json', import.meta.url);
const rootEntries = new Set(['.agents', 'docs', 'public', 'scripts', 'src', 'test', '.dockerignore',
  '.env.example', '.gitignore', 'Dockerfile', 'package.json', 'package-lock.json', 'README.md']);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function metadata(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function publishedFiles(source, dir = '') {
  const files = [];
  for (const item of await readdir(join(source, dir), { withFileTypes: true })) {
    if ((!dir && !rootEntries.has(item.name)) || item.name === 'local-install.json') continue;
    const name = dir ? dir + '/' + item.name : item.name;
    if (item.isDirectory()) files.push(...await publishedFiles(source, name));
    else if (item.isFile()) files.push(name);
    else throw new Error('安装包内包含非普通文件：' + name);
  }
  return files;
}

async function checkDestination(target, name) {
  let directory = target;
  for (const segment of name.split('/').slice(0, -1)) {
    directory = join(directory, segment);
    const info = await metadata(directory);
    if (info && !info.isDirectory()) throw new Error('升级路径被本机文件或链接占用：' + directory);
  }
  const info = await metadata(join(target, name));
  if (info && !info.isFile()) throw new Error('升级路径被本机目录或链接占用：' + name);
  return info;
}

async function replace(path, bytes, mode) {
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode });
    if (mode !== undefined) await chmod(temp, mode);
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function readBaseline(version) {
  const hashes = JSON.parse(await readFile(baselineFile, 'utf8'));
  if (version === '0.2.1') return hashes['0.2.1'];
  if (version === '0.2.0') return { ...hashes['0.2.1'], ...hashes['0.2.0-changes-from-0.2.1'] };
  throw new Error('当前旧版没有可核对的发布文件摘要。请在原源码仓库更新并保留 data/onboarding，再重启原服务。');
}

export async function upgradeRuntime(source, target, loadBaseline = readBaseline) {
  // SQLite's process lock is released by the OS even if an installer dies.
  const { DatabaseSync } = await import('node:sqlite');
  const lockPath = join(target, '.timeskill-installer.sqlite');
  const lockFile = await metadata(lockPath);
  if (lockFile && !lockFile.isFile()) throw new Error('安装器的锁文件路径被目录或链接占用：' + lockPath);
  const lock = new DatabaseSync(lockPath);
  try {
    const deadline = Date.now() + 60_000;
    for (;;) {
      try { lock.exec('BEGIN IMMEDIATE'); break; }
      catch (error) {
        if (error.errcode !== 5 || Date.now() >= deadline) throw error;
        await wait(100);
      }
    }
    const installed = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
    const incoming = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
    if (installed.version === incoming.version) return;
    const baseline = await loadBaseline(installed.version);
    const changes = [];
    const conflicts = [];
    for (const name of await publishedFiles(source)) {
      const incomingBytes = await readFile(join(source, name));
      const incomingHash = digest(incomingBytes);
      if (baseline[name] === incomingHash) continue;
      const info = await checkDestination(target, name);
      const dest = join(target, name);
      const oldBytes = info && await readFile(dest);
      const oldHash = oldBytes && digest(oldBytes);
      if (oldHash === incomingHash) continue;
      if (oldHash !== (baseline[name] ?? null)) conflicts.push(name);
      else changes.push({ name, dest, oldBytes, incomingBytes, mode: info?.mode });
    }
    if (conflicts.length) throw new Error('以下文件同时有本机修改和新版更新：' + conflicts.join('、')
      + '。请先备份这些文件，将它们恢复为原发布版或替换为新版原件，重试安装后再合并所需的本机修改。');
    // The manifest is the commit marker. After a power loss a retry recognizes
    // already-installed files by digest and completes the rest.
    changes.sort((a, b) => Number(a.name === 'package.json') - Number(b.name === 'package.json'));
    const applied = [];
    try {
      for (const change of changes) {
        await replace(change.dest, change.incomingBytes, change.mode);
        applied.push(change);
      }
    } catch (error) {
      for (const change of applied.reverse()) {
        if (change.oldBytes) await replace(change.dest, change.oldBytes, change.mode);
        else await unlink(change.dest);
      }
      throw error;
    }
  } finally { lock.close(); }
}
