import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteFiles } from './site-files.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'output', 'qoder-sites');
await mkdir(output, { recursive: true });
const files = await siteFiles();
const web = join(await mkdtemp(join(output, 'timeagent-')), 'site');
await Promise.all(
  [...files].map(async ([name, bytes]) => {
    const target = join(web, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }),
);
console.log(web);
