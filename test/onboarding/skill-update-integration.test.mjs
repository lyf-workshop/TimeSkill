import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { downloadRelease } from '../../.agents/skills/timeskill/scripts/release-update.mjs';
import { recordFreshRuntime } from '../../.agents/skills/timeskill/scripts/upgrade-runtime.mjs';
import { getOnboardingState } from '../../scripts/lifepilot-onboarding.mjs';
import { installTimeSkill } from '../../scripts/lifepilot-install-skills.mjs';
import { updateCommand } from '../../scripts/lifepilot-skill-update.mjs';
import { archiveDownload } from '../../src/server/timeagent-site.mjs';

const checkout = fileURLToPath(new URL('../../',import.meta.url));
const version = JSON.parse(await readFile(join(checkout,'package.json'),'utf8')).version;
const archived = process.env.TIMESKILL_TEST_V030_ZIP;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async path => JSON.parse(await readFile(path,'utf8'));
const run = promisify(execFile);

function releaseTransport(version, zip, checksum = sha256(zip)) {
  const calls = [];
  const metadata = {draft:false,prerelease:false,tag_name:'v'+version,body:'integration release',
    assets:[{name:'timeskill.zip'},{name:'SHA256SUMS.txt'}]};
  async function fetchImpl(url) {
    calls.push(url);
    const prefix = 'https://github.com/lyf-workshop/TimeSkill/releases/download/v'+version+'/';
    if (url === 'https://api.github.com/repos/lyf-workshop/TimeSkill/releases/latest') return Response.json(metadata);
    if (url === prefix+'SHA256SUMS.txt') return new Response(checksum+'  timeskill.zip\n');
    if (url === prefix+'timeskill.zip') return new Response(zip);
    throw new Error('Unexpected network request in isolated update: '+url);
  }
  return {fetchImpl,metadata,calls};
}

async function seedRuntime(base, project, client, artifact) {
  let install = installTimeSkill;
  if (artifact) {
    const zip = await readFile(artifact);
    const checksummed = releaseTransport('0.3.0',zip,'ae2ea8b79e75a72b5d8196a14995f59e58e0327b91e3f70eb319e9545af96f10');
    const skill = await downloadRelease({version:'0.3.0',tag:'v0.3.0'},join(base,'previous'),checksummed);
    await rename(join(skill,'resources','runtime'),project);
    ({installTimeSkill:install} = await import(pathToFileURL(join(project,'scripts/lifepilot-install-skills.mjs')).href));
  } else {
    // An earlier installation with a recorded manifest keeps this test independent
    // of a GitHub connection and of historical release binaries in source clones.
    const oldVersion = '0.0.1';
    const skill = join(project,'.agents','skills','timeskill');
    await mkdir(join(skill,'scripts'),{recursive:true});
    await writeFile(join(skill,'SKILL.md'),'# Installed fixture skill\n');
    await writeFile(join(skill,'scripts','lifepilot.mjs'),'// previous client\n');
    await mkdir(join(project,'scripts'));
    await writeFile(join(project,'scripts','lifepilot-connect.mjs'),'// previous connector\n');
    const pkg = await json(join(checkout,'package.json')), lock = await json(join(checkout,'package-lock.json'));
    pkg.version = oldVersion;
    lock.version = oldVersion;
    lock.packages[''].version = oldVersion;
    await writeFile(join(project,'package.json'),JSON.stringify(pkg));
    await writeFile(join(project,'package-lock.json'),JSON.stringify(lock));
    await recordFreshRuntime(project,project,oldVersion);
  }
  await writeFile(join(project,'.timeagent-bootstrap-v1'),'TimeAgent personal runtime\n');
  await mkdir(join(project,'node_modules'));
  await writeFile(join(project,'node_modules','preserved-fixture'),'existing dependency tree');
  await install({project,root:client});
}

async function runUpdate(t, artifact) {
  const parent = await realpath(tmpdir()), base = await mkdtemp(join(parent,'timeskill-update-e2e-'));
  t.after(async () => {
    const actual = await realpath(base);
    assert(dirname(actual) === parent && basename(actual).startsWith('timeskill-update-e2e-'));
    await rm(actual,{recursive:true,force:true,maxRetries:4});
  });
  const project = join(base,'personal'), client = join(base,'client','skills'), skillDirectory = join(client,'timeskill');
  await seedRuntime(base,project,client,artifact);
  const state = await getOnboardingState({root:project,port:0});
  const dbPath = join(state.stateDir,'workspace.sqlite');
  const db = new DatabaseSync(dbPath);
  try { db.exec("CREATE TABLE fixture_data (id TEXT PRIMARY KEY); INSERT INTO fixture_data VALUES ('original workspace');"); }
  finally { db.close(); }
  const database = await readFile(dbPath), settings = await readFile(join(state.stateDir,'settings.json'));
  const oldVersion = (await json(join(project,'package.json'))).version;
  const clientReceipt = join(skillDirectory,'references','local-install.json');
  const oldBinding = await json(clientReceipt);
  const zip = await archiveDownload('downloads/timeskill.zip');
  const release = releaseTransport(version,zip);
  const options = {project,skillDirectory,fetchImpl:release.fetchImpl};
  const information = await updateCommand(['check'],options);
  assert.equal(information.status,'available');
  assert.equal(information.currentVersion,oldVersion);
  assert.equal(information.version,version);
  assert.equal(release.calls.length,1);
  assert.deepEqual(await json(clientReceipt),oldBinding);
  assert.deepEqual(await updateCommand(['apply','--confirmed-version',version],options),{status:'updated',version,service:'inactive'});
  assert.equal((await json(join(project,'package.json'))).version,version);
  assert.deepEqual(await readFile(dbPath),database);
  assert.deepEqual(await readFile(join(state.stateDir,'settings.json')),settings);
  assert.equal(await readFile(join(project,'node_modules','preserved-fixture'),'utf8'),'existing dependency tree');
  const receipt = await json(clientReceipt);
  assert.equal(receipt.projectRoot,oldBinding.projectRoot);
  for (const name of ['SKILL.md','scripts/lifepilot.mjs','scripts/update.mjs']) {
    const bytes = await readFile(join(skillDirectory,name));
    assert.equal(receipt.files[name],sha256(bytes));
    assert.deepEqual(bytes,await readFile(join(project,'.agents','skills','timeskill',name)));
  }
  await assert.rejects(stat(join(project,'.timeskill-update-pending.json')),{code:'ENOENT'});
  const requests = release.calls.length;
  assert.equal((await updateCommand(['apply','--confirmed-version',version],options)).status,'current');
  assert.equal(release.calls.length,requests);
  // Exercise the user-facing copied launcher in a fresh process and a foreign cwd.
  const mock = join(base,'mock-release.mjs');
  await writeFile(mock,`globalThis.fetch = async url => {
    if (url !== 'https://api.github.com/repos/lyf-workshop/TimeSkill/releases/latest') throw Error('unexpected URL');
    return Response.json(${JSON.stringify(release.metadata)});
  };`);
  const launcher = join(skillDirectory,'scripts','update.mjs');
  const result = await run(process.execPath,['--import',pathToFileURL(mock).href,launcher,'check'],{cwd:base,windowsHide:true});
  assert.deepEqual(JSON.parse(result.stdout),{status:'current',currentVersion:version,managed:true});
}

test('updateCommand installs the packaged release, preserves data and refreshes the bound client launcher', async t => runUpdate(t));
test('updates the original v0.3.0 release ZIP using its legacy installation receipt', {skip:!archived}, async t => runUpdate(t,archived));
