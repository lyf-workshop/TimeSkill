import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { extraRegistration, readExtraServer } from '../scripts/lifepilot-extra-clients.mjs';

async function fixture(t, key) {
  const root = await mkdtemp(join(tmpdir(), 'timeskill clients '));
  const profile = join(root, 'profile');
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  const prior = process.env[key];
  process.env[key] = profile;
  t.after(async () => {
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
    await rm(root, { recursive: true, force: true });
  });
  return { cwd, profile };
}

async function save(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value));
}

const bridge = 'folder with spaces/bridge.mjs';
test('Claude keeps the user argument vector separate from project overrides and opt-outs', async t => {
  const { cwd, profile } = await fixture(t, 'CLAUDE_CONFIG_DIR');
  const path = join(profile, '.claude.json');
  const args = [bridge, '--client', 'claude'];
  const server = { type: 'stdio', command: process.execPath, args, env: {} };
  const settings = { mcpServers: { lifepilot: server } };
  assert.deepEqual(extraRegistration('claude', args), ['mcp','add','--scope','user','--transport','stdio','lifepilot','--', process.execPath, ...args]);
  assert.equal(await readExtraServer({ cwd }, 'claude'), undefined);
  await save(path, settings);
  assert.deepEqual(await readExtraServer({ cwd }, 'claude'), { command: process.execPath, args, enabled: true });
  await save(path, { ...settings, projects: { [cwd]: { disabledMcpServers: ['lifepilot'] } } });
  assert.equal((await readExtraServer({ cwd }, 'claude')).enabled, false);
  await save(path, settings);
  await save(join(cwd, '.mcp.json'), { mcpServers: { lifepilot: { command: 'custom' } } });
  await assert.rejects(readExtraServer({ cwd: join(cwd, 'subfolder') }, 'claude'), /同名/);
});

test('Gemini reads JSONC and checks persistent enablement, workspace collisions, and transport', async t => {
  const { cwd, profile } = await fixture(t, 'GEMINI_CLI_HOME');
  const dir = join(profile, '.gemini');
  const args = [bridge, '--client', 'gemini'];
  const server = { command: process.execPath, args };
  assert.deepEqual(extraRegistration('gemini', args), ['mcp','add','--scope','user','lifepilot', process.execPath,'--', ...args]);
  assert.equal(await readExtraServer({ cwd }, 'gemini'), undefined);
  await save(join(dir, 'settings.json'), `{/* comment */"mcpServers":{"lifepilot":${JSON.stringify(server)},},"url":"https://example.test",}`);
  assert.deepEqual(await readExtraServer({ cwd }, 'gemini'), { ...server, enabled: true });
  await save(join(dir, 'mcp-server-enablement.json'), { lifepilot: { enabled: false } });
  assert.equal((await readExtraServer({ cwd }, 'gemini')).enabled, false);
  await save(join(dir, 'mcp-server-enablement.json'), {});
  const project = join(cwd, '.gemini', 'settings.json');
  await save(project, { mcp: { allowed: ['different'] } });
  assert.equal((await readExtraServer({ cwd }, 'gemini')).enabled, false);
  await save(project, { mcpServers: { lifepilot: { url: 'https://example.test' } } });
  await assert.rejects(readExtraServer({ cwd }, 'gemini'), /同名/);
  await save(project, {});
  await save(join(dir, 'settings.json'), { mcpServers: { lifepilot: { url: 'https://example.test' } } });
  assert.equal((await readExtraServer({ cwd }, 'gemini')).enabled, false);
  await save(join(dir, 'settings.json'), '{');
  await assert.rejects(readExtraServer({ cwd }, 'gemini'), /无法读取/);
});
