import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { qoderRegistration, qoderSkillConfig, readQoderServer } from '../../scripts/lifepilot-qoder-client.mjs';

const bridge = { command: process.execPath, args: ['/example/bridge.mjs', '--client', 'qoder'] };

function stored(user, effective = user) {
  return async (_command, args) => {
    const scoped = args.includes('--scope');
    assert.deepEqual(args, ['mcp', 'get', '--json', ...(scoped ? ['--scope', 'user'] : []), 'lifepilot']);
    const entry = scoped ? user : effective;
    return entry ? JSON.stringify({ lifepilot: entry }) : `Server "lifepilot" not found in ${scoped ? 'user' : 'any'} settings.`;
  };
}

test('Qoder looks up both scopes and preserves disabled or differently configured servers', async () => {
  assert.deepEqual(await readQoderServer({}, stored(bridge)), { ...bridge, enabled: true });
  assert.equal(await readQoderServer({}, stored(undefined)), undefined);
  assert.equal((await readQoderServer({}, stored({ ...bridge, disabled: true }))).enabled, false);
  for (const override of [{ cwd: '/elsewhere' }, { env: { PROJECT: 'elsewhere' } }, { qoder_url: 'https://example.com' }]) {
    assert.equal((await readQoderServer({}, stored({ ...bridge, ...override }))).enabled, false);
  }
  const local = { command: 'other', args: [] };
  await assert.rejects(readQoderServer({}, stored(undefined, local)), /同名/);
  await assert.rejects(readQoderServer({}, stored(bridge, local)), /同名/);
  await assert.rejects(readQoderServer({}, async () => '{}'), /无法识别/);
  assert.deepEqual(qoderRegistration(bridge.args), ['mcp', 'add', '--scope', 'user', 'lifepilot', '--', bridge.command, ...bridge.args]);
});

test('Qoder editions select distinct configured user roots and share the project Skill location', t => {
  const root = resolve('/qoder-sandbox');
  const restore = Object.fromEntries(['QODER_CONFIG_DIR', 'QODERCN_CONFIG_DIR'].map(name => [name, process.env[name]]));
  t.after(() => {
    for (const [key, value] of Object.entries(restore)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.QODER_CONFIG_DIR = join(root, 'global');
  process.env.QODERCN_CONFIG_DIR = join(root, 'cn');
  for (const file of ['qoder', 'qodercli.exe']) {
    assert.equal(qoderSkillConfig({ file }), join(root, 'global'));
  }
  for (const file of ['qodercn', 'qoderclicn.exe', 'C:/npm/node_modules/@qodercn-ai/qoderclicn/bundle/qodercn-npm-dispatcher.cjs']) {
    const command = { file: process.execPath, prefix: [file] };
    assert.equal(qoderSkillConfig(command), join(root, 'cn'));
    assert.equal(qoderSkillConfig(command, root), join(root, '.qoder'));
  }
});
