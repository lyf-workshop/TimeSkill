import { createHash } from 'node:crypto';
import { lstat, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';

const repository = 'https://github.com/lyf-workshop/TimeSkill';
const latest = 'https://api.github.com/repos/lyf-workshop/TimeSkill/releases/latest';
const archiveName = 'timeskill.zip';
const checksumName = 'SHA256SUMS.txt';
const maxArchiveBytes = 64 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function stableVersion(value) {
  if (typeof value !== 'string' || value.length > 80 || !/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) {
    throw new Error('需要正式发行版本号，例如 v0.3.0。');
  }
  return value.replace(/^v/, '');
}

export function compareVersions(a, b) {
  const left = stableVersion(a).split('.').map(BigInt);
  const right = stableVersion(b).split('.').map(BigInt);
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return 0;
}

async function fetchBytes(url, fetchImpl, maxBytes, timeout, accept) {
  const signal = AbortSignal.timeout(timeout);
  for (let redirects = 0; redirects <= 5; redirects++) {
    const response = await fetchImpl(url, { signal, redirect: 'manual',
      headers: { Accept: accept, 'User-Agent': 'TimeSkill-release-updater' } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) throw new Error('GitHub 下载重定向缺少地址。');
      const next = new URL(location, url);
      if (next.protocol !== 'https:' || next.port || next.username || next.password ||
          !(next.hostname === 'github.com' || next.hostname === 'api.github.com' || next.hostname.endsWith('.githubusercontent.com'))) {
        throw new Error('GitHub 下载重定向地址不受支持。');
      }
      url = next.href;
      continue;
    }
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      throw new Error('读取 GitHub 发行文件失败（HTTP ' + response.status + '）。');
    }
    if (Number(response.headers.get('Content-Length')) > maxBytes) {
      await response.body.cancel();
      throw new Error('GitHub 发行文件超过大小限制。');
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      total += chunk.byteLength;
      if (total > maxBytes) throw new Error('GitHub 发行文件超过大小限制。');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total);
  }
  throw new Error('GitHub 下载重定向次数超过限制。');
}

export async function fetchLatestRelease({ fetchImpl = globalThis.fetch } = {}) {
  const bytes = await fetchBytes(latest, fetchImpl, 1024 * 1024, 3_000, 'application/vnd.github+json');
  const release = JSON.parse(utf8.decode(bytes));
  if (release.draft !== false || release.prerelease !== false) throw new Error('GitHub 返回的版本不是正式发行版。');
  const tag = release.tag_name;
  const version = stableVersion(tag);
  for (const name of [archiveName, checksumName]) {
    if (!Array.isArray(release.assets) || release.assets.filter(asset => asset?.name === name &&
        (!asset.state || asset.state === 'uploaded')).length !== 1) throw new Error('正式版缺少唯一可用的 ' + name + '。');
  }
  const notes = typeof release.body === 'string' ? release.body.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 4000) : '';
  return { version, tag, notes, url: repository + '/releases/tag/' + tag };
}

function expectedHash(manifest) {
  const values = utf8.decode(manifest).split(/\r?\n/).map(line =>
    /^([\da-f]{64})[ \t]+\*?timeskill\.zip$/i.exec(line.trim())).filter(Boolean);
  if (values.length !== 1) throw new Error('校验清单缺少唯一的 timeskill.zip SHA-256。');
  return values[0][1].toLowerCase();
}

function invalidZip() { throw new Error('TimeSkill ZIP 格式、条目路径或文件内容无效。'); }

function relativeName(filename) {
  const parts = filename.split('/');
  if (parts.shift() !== 'timeskill' || !parts.length) invalidZip();
  for (const part of parts) {
    if (!part || /[<>:"|?*\\\u0000-\u001f\u007f]/u.test(part) || /[. ]$/.test(part) ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:\.|$)/i.test(part)) invalidZip();
  }
  return parts.join('/');
}

// The release packer produces UTF-8 STORE archives with regular files in local/central order.
function releaseFiles(zip, version) {
  const tail = zip.length - 22;
  if (tail < 0 || zip.readUInt32LE(tail) !== 0x06054b50 || zip.readUInt32LE(tail + 4) || zip.readUInt16LE(tail + 20)) invalidZip();
  const count = zip.readUInt16LE(tail + 10);
  const directory = zip.readUInt32LE(tail + 16);
  if (!count || count > 8192 || zip.readUInt16LE(tail + 8) !== count || directory + zip.readUInt32LE(tail + 12) !== tail) invalidZip();
  const files = new Map();
  const used = new Set();
  let header = 0, index = directory;
  for (let i = 0; i < count; i++) {
    if (index + 46 > tail || header + 30 > directory ||
        zip.readUInt32LE(index) !== 0x02014b50 || zip.readUInt32LE(header) !== 0x04034b50) invalidZip();
    const pathLength = zip.readUInt16LE(index + 28);
    const size = zip.readUInt32LE(index + 24);
    if (!pathLength || pathLength > 2048 || index + 46 + pathLength > tail ||
        zip.readUInt32LE(index + 8) !== 0x0800 || zip.readUInt32LE(header + 6) !== 0x0800 ||
        zip.readUInt32LE(index + 30) || zip.readUInt16LE(index + 34) || zip.readUInt32LE(index + 38) ||
        zip.readUInt32LE(index + 42) !== header || zip.readUInt16LE(header + 26) !== pathLength || zip.readUInt16LE(header + 28) ||
        zip.readUInt32LE(index + 20) !== size || zip.readUInt32LE(header + 18) !== size || zip.readUInt32LE(header + 22) !== size) invalidZip();
    const start = header + 30 + pathLength;
    if (start + size > directory) invalidZip();
    const nameBytes = zip.subarray(header + 30, start);
    if (!zip.subarray(index + 46, index + 46 + pathLength).equals(nameBytes)) invalidZip();
    const name = relativeName(utf8.decode(nameBytes));
    const key = name.normalize('NFC').toLowerCase();
    const data = zip.subarray(start, start + size);
    const crc = zip.readUInt32LE(index + 16);
    if (used.has(key) || zip.readUInt32LE(header + 14) !== crc || crc32(data) !== crc) invalidZip();
    used.add(key);
    files.set(name, data);
    header = start + size;
    index += 46 + pathLength;
  }
  if (header !== directory || index !== tail || !files.get('SKILL.md')?.length) invalidZip();
  const pkg = files.get('resources/runtime/package.json');
  if (!pkg || JSON.parse(utf8.decode(pkg)).version !== version) throw new Error('包内个人服务版本与所选发行版不一致。');
  return files;
}

export async function downloadRelease(release, dest, { fetchImpl = globalThis.fetch } = {}) {
  const version = stableVersion(release?.tag);
  if (release.version !== version) throw new Error('发行版标签与版本号不符。');
  const prefix = repository + '/releases/download/' + release.tag + '/';
  const manifest = await fetchBytes(prefix + checksumName, fetchImpl, 128 * 1024, 15_000, 'application/octet-stream');
  const expected = expectedHash(manifest);
  const zip = await fetchBytes(prefix + archiveName, fetchImpl, maxArchiveBytes, 120_000, 'application/octet-stream');
  if (createHash('sha256').update(zip).digest('hex') !== expected) throw new Error('timeskill.zip 的 SHA-256 与该版本校验清单不符。');
  const files = releaseFiles(zip, version);
  const parent = resolve(dest);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  if (!(await lstat(parent)).isDirectory()) throw new Error('下载目录必须是本机目录。');
  const folder = join(await realpath(parent), 'timeskill');
  // Exclusive creation prevents concurrent extractions and preserves existing files.
  await mkdir(folder, { mode: 0o700 });
  try {
    for (const [name, data] of files) {
      const path = join(folder, name);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, data, { flag: 'wx', mode: 0o600 });
    }
    return folder;
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}
