import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipFiles } from '../../src/server/skill-catalog.mjs';
import { downloads } from '../../src/server/timeagent-site.mjs';
import { siteFiles } from './site-files.mjs';

const directory = fileURLToPath(new URL('../../output/release/', import.meta.url));
await mkdir(directory, { recursive: true });

async function save(name, bytes) {
  const destination = join(directory, name);
  const temporary = destination + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, destination);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

const hashes = [];
const site = await siteFiles();
const siteArchive = 'TimeSkill-Qoder-Sites.zip';
const archive = zipFiles([...site.keys()].sort().map(name => [name, site.get(name)]));
const packages = new Map([[siteArchive, archive]]);
for (const download of downloads) {
  packages.set(basename(download), site.get(download));
}
for (const [name, bytes] of packages) {
  await save(name, bytes);
  hashes.push(createHash('sha256').update(bytes).digest('hex') + '  ' + name);
}
await save('SHA256SUMS.txt', hashes.join('\n') + '\n');
console.log(directory);
