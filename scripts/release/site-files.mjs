import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveDownload, downloads, releaseMirror, siteHtml, siteManifest } from '../../src/server/timeagent-site.mjs';

const project = fileURLToPath(new URL('../../', import.meta.url));

// The directory served by Qoder and the ZIP submitted to the judges use the same files.
export async function siteFiles() {
  const manifest = await siteManifest();
  const assets = await Promise.all([...manifest].map(async ([name, source]) => {
    const bytes = await readFile(join(project, source));
    return [name, name.endsWith('.html') ? Buffer.from(siteHtml(bytes, 'sandbox', undefined, manifest)) : bytes];
  }));
  const packages = await Promise.all(downloads.map(async name => [name, await archiveDownload(name)]));
  return new Map([...assets, ...packages, ...await releaseMirror()]);
}
