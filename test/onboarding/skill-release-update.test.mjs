import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareVersions, downloadRelease, fetchLatestRelease } from '../../.agents/skills/timeskill/scripts/release-update.mjs';
import { zipFiles } from '../../src/server/skill-catalog.mjs';

const repo = 'https://github.com/lyf-workshop/TimeSkill';
const release = { version: '0.10.1', tag: 'v0.10.1', notes: 'Added calendar updates.', url: repo + '/releases/tag/v0.10.1' };
const metadata = { tag_name: release.tag, draft: false, prerelease: false, body: release.notes,
  assets: ['SHA256SUMS.txt', 'timeskill.zip'].map(name => ({ name, state: 'uploaded' })) };
const prefix = repo + '/releases/download/' + release.tag + '/';
const coreFiles = [['timeskill/SKILL.md', Buffer.from('# TimeSkill')],
  ['timeskill/resources/runtime/package.json', Buffer.from(JSON.stringify({ name: 'lifepilot', version: release.version }))]];
const zip = zipFiles(coreFiles);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function assets(bytes = zip, manifest = sha(bytes) + '  timeskill.zip\n') {
  return async (url, options) => {
    assert(options.signal instanceof AbortSignal);
    assert.equal(options.redirect, 'manual');
    if (url === prefix + 'SHA256SUMS.txt') return new Response(manifest);
    if (url === prefix + 'timeskill.zip') return new Response(bytes);
    assert.fail('Unexpected download URL');
  };
}

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'timeskill-release-test-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  return dir;
}

test('compares stable versions numerically and reads the official complete stable release', async () => {
  assert.equal(compareVersions('v0.10.1', '0.9.20'), 1);
  assert.equal(compareVersions('0.10.1', 'v0.10.1'), 0);
  assert.equal(compareVersions('0.9.9', '1.0.0'), -1);
  assert.throws(() => compareVersions('0.03.1', '0.3.1'));
  const details = await fetchLatestRelease({ fetchImpl: async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/lyf-workshop/TimeSkill/releases/latest');
    assert(options.signal instanceof AbortSignal);
    return Response.json(metadata);
  } });
  assert.deepEqual(details, release);
  for (const patch of [{ draft: true }, { prerelease: true }, { tag_name: 'v0.10.1-rc.1' }, { assets: [] }]) {
    await assert.rejects(fetchLatestRelease({ fetchImpl: async () => Response.json({ ...metadata, ...patch }) }));
  }
});

test('downloads the pinned checksums and ZIP, follows GitHub CDN, and never overlays a prior extraction', async t => {
  const dir = await scratch(t);
  const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/sample';
  const normal = assets();
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push(url);
    if (url === prefix + 'timeskill.zip') return Response.redirect(cdn, 302);
    if (url === cdn) return new Response(zip);
    return normal(url, options);
  };
  const folder = await downloadRelease({ ...release, url: 'https://example.invalid/unused' }, dir, { fetchImpl });
  assert.equal(await readFile(join(folder, 'SKILL.md'), 'utf8'), '# TimeSkill');
  assert.equal(JSON.parse(await readFile(join(folder, 'resources/runtime/package.json'))).version, release.version);
  assert.deepEqual(requests, [prefix + 'SHA256SUMS.txt', prefix + 'timeskill.zip', cdn]);
  await writeFile(join(folder, 'SKILL.md'), 'local edit');
  await assert.rejects(downloadRelease(release, dir, { fetchImpl: normal }), { code: 'EEXIST' });
  assert.equal(await readFile(join(folder, 'SKILL.md'), 'utf8'), 'local edit');
});

test('rejects mismatched checksums, duplicate checksum entries and unexpected tags or network responses', async t => {
  const dir = await scratch(t);
  const run = fetchImpl => downloadRelease(release, dir, { fetchImpl });
  await assert.rejects(run(assets(zip, '0'.repeat(64) + '  timeskill.zip')), /SHA-256/);
  const line = sha(zip) + '  timeskill.zip\n';
  await assert.rejects(run(assets(zip, line + line)), /唯一/);
  await assert.rejects(downloadRelease({ ...release, version: '0.3.0' }, dir, { fetchImpl: async () => assert.fail() }), /标签/);
  await assert.rejects(run(async () => Response.redirect('https://example.invalid/asset', 302)), /重定向/);
  await assert.rejects(run(async () => new Response('too big', { headers: { 'Content-Length': '999999999' } })), /大小限制/);
  await assert.rejects(run(async () => new Response(Buffer.alloc(131073))), /大小限制/);
  await assert.rejects(run(async () => new Response(null, { status: 403 })), /403/);
  assert.deepEqual(await readdir(dir), []);
});

test('validates regular archive entries and the packaged runtime version before exposing files', async t => {
  const dir = await scratch(t);
  for (const name of ['timeskill/../other', 'elsewhere/file', 'timeskill/NUL.txt', 'timeskill/SKILL.MD']) {
    const bytes = zipFiles([...coreFiles, [name, Buffer.from('fixture')]]);
    await assert.rejects(downloadRelease(release, dir, { fetchImpl: assets(bytes) }), /ZIP/);
  }
  const wrongVersion = zipFiles([coreFiles[0], ['timeskill/resources/runtime/package.json', Buffer.from('{"version":"0.1.0"}')]]);
  await assert.rejects(downloadRelease(release, dir, { fetchImpl: assets(wrongVersion) }), /版本/);
  const corrupt = Buffer.from(zip);
  corrupt[30 + Buffer.byteLength(coreFiles[0][0])] ^= 1;
  await assert.rejects(downloadRelease(release, dir, { fetchImpl: assets(corrupt) }), /ZIP/);
  const pathConflict = zipFiles([...coreFiles, ['timeskill/resources', Buffer.from('file')]]);
  await mkdir(join(dir, 'unrelated'));
  await assert.rejects(downloadRelease(release, dir, { fetchImpl: assets(pathConflict) }));
  assert.deepEqual(await readdir(dir), ['unrelated']);
});
