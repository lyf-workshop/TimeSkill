import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

// Published asset SHA-256 values from github.com/cloudflare/cloudflared/releases/tag/2026.11.2.
// macOS also pins the executable inside each official archive for cache verification.
const version = '2026.11.2';
const assets = {
  'darwin-arm64': ['darwin-arm64.tgz', 'f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55', '8654fbdc9057f3e13e95f7892f417f8643113bee1b91ee2388fd0acb05210d55'],
  'darwin-x64': ['darwin-amd64.tgz', '6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311', '870dc2094f98befdd993c455234562be4eee51f8fca6e2e356df4579fa7e6766'],
  'linux-arm64': ['linux-arm64', '04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281'],
  'linux-arm': ['linux-armhf', 'ab8dda127892266ef25d9787ea43be2314832204e2e32272901ae36010454684'],
  'linux-x64': ['linux-amd64', '56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf'],
  'linux-ia32': ['linux-386', '6bfb8ee3731194223d9a07f4a70f52c203525db5cccccbd55647a0d3c01641b1'],
  'win32-ia32': ['windows-386.exe', '272154d4b8a83a2a9bd55502ab27e721838c42772396751eb5a5fc4739c9f23a'],
  'win32-x64': ['windows-amd64.exe', '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113'],
};
const maxBytes = 80 * 1024 * 1024;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function matchesBinary(file, hash, signal) {
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > maxBytes || (process.platform !== 'win32' && !(stat.mode & 0o111))) return false;
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(file, { signal })) digest.update(chunk);
    return digest.digest('hex') === hash;
  } catch (error) {
    signal?.throwIfAborted();
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) return false;
    throw error;
  }
}

async function downloadAsset(suffix, signal, request) {
  const url = 'https://github.com/cloudflare/cloudflared/releases/download/' + version + '/cloudflared-' + suffix;
  const deadline = AbortSignal.timeout(120_000);
  let response;
  try {
    response = await request(url, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
    const source = new URL(response.url);
    if (!response.ok || source.protocol !== 'https:' || !['github.com', 'release-assets.githubusercontent.com'].includes(source.hostname)) throw new Error();
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) throw new Error();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } catch {
    signal?.throwIfAborted();
    throw new Error('无法下载已校验版本的 cloudflared。请检查此设备到 GitHub Releases 的 HTTPS 连接后重试。');
  } finally {
    await response?.body?.cancel().catch(() => {});
  }
}

export async function verifiedCloudflared({
  signal, cacheRoot = join(homedir(), '.cache', 'timeagent', 'cloudflared'), searchPath = process.env.PATH || '', request = fetch,
} = {}) {
  // Cloudflare publishes x64 for Windows. Windows 11 on Arm can run this same binary.
  const arch = process.platform === 'win32' && process.arch === 'arm64' ? 'x64' : process.arch;
  const asset = assets[process.platform + '-' + arch];
  if (!asset) throw new Error('当前操作系统或处理器没有受支持的临时连接程序。');
  const [suffix, archiveHash, binaryHash = archiveHash] = asset;
  const cache = join(cacheRoot, version, process.platform + '-' + process.arch);
  const name = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const destination = join(cache, name);
  const search = searchPath.split(delimiter).filter(isAbsolute).map(dir => join(dir, name));
  for (const candidate of [destination, ...new Set(search)]) {
    signal?.throwIfAborted();
    if (await matchesBinary(candidate, binaryHash, signal)) return candidate;
  }

  let bytes = await downloadAsset(suffix, signal, request);
  if (sha256(bytes) !== archiveHash) throw new Error('cloudflared 下载文件的 SHA-256 校验失败。');
  if (suffix.endsWith('.tgz')) {
    // Both pinned tarballs have exactly one regular file named cloudflared.
    const tar = gunzipSync(bytes, { maxOutputLength: maxBytes });
    const size = Number.parseInt(tar.toString('ascii', 124, 136), 8);
    if (tar.toString('ascii', 0, 11) !== 'cloudflared' || tar[11] !== 0 || tar[156] !== 48 || !Number.isSafeInteger(size) || size < 1 || size > tar.length - 512) throw new Error('cloudflared 安装包格式无效。');
    bytes = tar.subarray(512, 512 + size);
    if (sha256(bytes) !== binaryHash) throw new Error('cloudflared 可执行文件的 SHA-256 校验失败。');
  }
  signal?.throwIfAborted();
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const temp = join(cache, randomUUID() + '.tmp');
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o700, signal });
    try {
      await rename(temp, destination);
    } catch (error) {
      // Windows can lock the identical file installed by a simultaneous request.
      if (!await matchesBinary(destination, binaryHash, signal)) throw error;
    }
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  return destination;
}
