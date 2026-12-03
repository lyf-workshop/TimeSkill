import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startQuickTunnel } from '../../scripts/workbench-quick-tunnel.mjs';
import { verifiedCloudflared } from '../../scripts/workbench-cloudflared.mjs';

const origin = 'http://127.0.0.1:54321';
const banner = ' |  https://example-test-only.trycloudflare.com   | ';
const registered = 'INF Registered tunnel connection connIndex=0';
const logs = 'console.error(' + JSON.stringify(banner) + ');console.error(' + JSON.stringify(registered) + ');';
function fixture(script, options = {}) {
  return { origin, executable: process.execPath, executableArgs: ['-e', script, '--'], startupTimeoutMs: 4000, ...options };
}

test('transport passes only the dedicated loopback bridge to the connector and expires it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeagent-transport-test-'));
  const facts = join(dir, 'args.json');
  process.env.TIMEAGENT_TEST_SECRET = 'private fixture';
  try {
    const script = "require('node:fs').writeFileSync(" + JSON.stringify(facts) + ",JSON.stringify({args:process.argv.slice(1),privateEnv:process.env.TIMEAGENT_TEST_SECRET,dir:process.cwd()}));";
    const tunnel = await startQuickTunnel(fixture(script + logs + 'setInterval(()=>{},2000);', { ttlMs: 180 }));
    assert.equal(tunnel.publicOrigin, 'https://example-test-only.trycloudflare.com');
    assert.ok(Date.parse(tunnel.expiresAt) <= Date.now() + 180);
    const { args, privateEnv, dir: configDir } = JSON.parse(await readFile(facts, 'utf8'));
    assert.equal(privateEnv, undefined);
    assert.equal(args[args.indexOf('--url') + 1], origin);
    assert.equal(args[args.indexOf('--metrics') + 1], '127.0.0.1:0');
    assert.equal(await readFile(join(configDir, 'config.yml'), 'utf8'), '{}\n');
    await tunnel.closed;
    await tunnel.close();
    await assert.rejects(readFile(join(configDir, 'config.yml')), { code: 'ENOENT' });
  } finally {
    delete process.env.TIMEAGENT_TEST_SECRET;
    await unlink(facts).catch(() => {});
    await rmdir(dir);
  }
});

test('an assigned hostname with no network registration and a spoofed hostname both fail', async () => {
  for (const lines of [[banner], [registered, 'https://other.trycloudflare.com.example'], [registered, 'https://other.trycloudflare.com:123']]) {
    await assert.rejects(startQuickTunnel(fixture('console.error(' + JSON.stringify(lines.join('\n')) + ');')), /未就绪/);
  }
  await assert.rejects(startQuickTunnel(fixture('setInterval(()=>{},1000);', { startupTimeoutMs: 100 })), /未就绪/);
});

test('a stopped or aborted request tears down the connector', async () => {
  const controller = new AbortController();
  const tunnel = await startQuickTunnel(fixture(logs + 'setInterval(()=>{},1000);', { signal: controller.signal }));
  controller.abort();
  await tunnel.closed;
  await tunnel.close();
  await assert.rejects(startQuickTunnel(fixture('', { signal: controller.signal })), { name: 'AbortError' });
});

async function withAttemptCounter(run) {
  const dir = await mkdtemp(join(tmpdir(), 'timeagent-tunnel-retry-'));
  const countFile = join(dir, 'attempts');
  const prelude = "const fs=require('node:fs'),f=" + JSON.stringify(countFile) + ";fs.appendFileSync(f,'x');const attempt=fs.statSync(f).size;";
  try {
    await run(prelude, async () => (await readFile(countFile)).length);
  } finally {
    await unlink(countFile).catch(() => {});
    await rmdir(dir);
  }
}

test('rate-limited startup reports a safe waiting time and does not retry', async () => {
  for (const [providerText, seconds] of [
    ['quick tunnel provisioning failed with status 429; Retry-After: 92', 92],
    ['error code: 1015', 60], ['Too Many Requests', 60], ['rate-limited', 60],
  ]) {
    await withAttemptCounter(async (prelude, count) => {
      const script = prelude + 'console.error(' + JSON.stringify(providerText + ' private-marker') + ');';
      await assert.rejects(startQuickTunnel(fixture(script)), error => {
        assert.equal(error.code, 'WORKBENCH_TUNNEL_RATE_LIMIT');
        assert.equal(error.retryAfterSeconds, seconds);
        assert.ok(error.message.includes('等待 ' + seconds + ' 秒'));
        assert.ok(!error.message.includes('private-marker'));
        return true;
      });
      assert.equal(await count(), 1);
    });
  }
});

test('temporary failures retry once within the original deadline without copying provider logs', async () => {
  await withAttemptCounter(async (prelude, count) => {
    const script = prelude + "if(attempt===1){console.error('quick tunnel provisioning failed with status 503');}" +
      'else {' + logs + 'setInterval(()=>{},1000);}';
    const tunnel = await startQuickTunnel(fixture(script));
    await tunnel.close();
    assert.equal(await count(), 2);
  });
  const failures = "console.error('failed to request quick Tunnel: EOF private-marker');";
  for (const [startupTimeoutMs, attempts] of [[3500, 2], [700, 1]]) {
    await withAttemptCounter(async (prelude, count) => {
      await assert.rejects(startQuickTunnel(fixture(prelude + failures, { startupTimeoutMs })), error => {
        assert.equal(error.code, 'WORKBENCH_TUNNEL_TRANSIENT');
        assert.ok(!error.message.includes('private-marker'));
        return true;
      });
      assert.equal(await count(), attempts);
    });
  }
});

test('the connector is stopped even when the owning service is killed', { timeout: 12_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeagent-owner-test-'));
  const pidFile = join(dir, 'connector.pid');
  const script = "require('node:fs').writeFileSync(" + JSON.stringify(pidFile) + ', String(process.pid));' + logs + 'setInterval(()=>{},1000);';
  const moduleUrl = new URL('../../scripts/workbench-quick-tunnel.mjs', import.meta.url).href;
  const ownerCode = 'import {startQuickTunnel} from ' + JSON.stringify(moduleUrl) +
    '; await startQuickTunnel(' + JSON.stringify(fixture(script)) + ');process.send("ready");';
  const owner = spawn(process.execPath, ['--input-type=module', '-e', ownerCode], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  let pid;
  try {
    const [status] = await Promise.race([once(owner, 'message'), once(owner, 'exit')]);
    assert.equal(status, 'ready');
    pid = Number(await readFile(pidFile, 'utf8'));
    owner.kill('SIGKILL');
    for (let i = 0; i < 100; i++) {
      try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return; throw error; }
      await delay(40);
    }
    assert.fail('connector survived owner exit');
  } finally {
    if (owner.exitCode === null && owner.signalCode === null) owner.kill();
    await unlink(pidFile).catch(() => {});
    await rmdir(dir);
  }
});

test('an arbitrary external service cannot be used as a tunnel origin', async () => {
  for (const invalid of ['http://example.com:3000', 'http://127.0.0.1', 'https://127.0.0.1:1234', origin + '/private', 'http://user:pass@127.0.0.1:1234']) {
    await assert.rejects(startQuickTunnel(fixture('', { origin: invalid })), /回环/);
  }
});

test('the installer rejects an unpinned executable on PATH and a corrupted release download', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeagent-install-test-'));
  const executable = join(dir, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
  try {
    await writeFile(executable, 'untrusted bytes', { mode: 0o700 });
    let requests = 0;
    const request = async url => {
      requests++;
      assert.match(url, /^https:\/\/github\.com\/cloudflare\/cloudflared\/releases\/download\//);
      const response = new Response('invalid binary');
      Object.defineProperty(response, 'url', { value: url });
      return response;
    };
    await assert.rejects(verifiedCloudflared({ cacheRoot: dir, searchPath: dir, request }), /SHA-256/);
    assert.equal(requests, 1);
  } finally {
    await unlink(executable);
    await rmdir(dir);
  }
});
