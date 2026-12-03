import { fork, spawn } from 'node:child_process';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { verifiedCloudflared } from './workbench-cloudflared.mjs';

const modulePath = fileURLToPath(import.meta.url);
const connectionFailure = 'Cloudflare 临时连接未就绪。请检查到 api.trycloudflare.com 的 HTTPS 连接以及到 Cloudflare Tunnel 的出站 TCP 7844 连接。';
const rateLimitCode = 'WORKBENCH_TUNNEL_RATE_LIMIT';
const transientCode = 'WORKBENCH_TUNNEL_TRANSIENT';
const retryDelayMs = 800;

function classifyConnectorLine(line, failure) {
  // Never propagate the log text: it can contain a public URL, local paths and identifiers.
  if (/(?:^|\b(?:status(?:[_ -]?code)?|code|http(?:\/[\d.]+)?)["'\s:=]+)(?:429|1015)\b|\btoo many (?:requests|connections|tunnels)\b|\brate[\s_-]*limit(?:ed|ing|s)?\b/i.test(line) ||
      failure.code === rateLimitCode) {
    const seconds = Number(line.match(/\bretry[-_ ]after["'\s:=]+(\d{1,6})\b/i)?.[1]);
    const retryAfterSeconds = seconds > 0 ? Math.max(1, Math.min(seconds, 86_400)) : failure.retryAfterSeconds ?? 60;
    return { code: rateLimitCode, retryAfterSeconds,
      error: 'Cloudflare 正在限制临时入口的申请频率。请等待 ' + retryAfterSeconds + ' 秒后再让 Agent 打开工作台。' };
  }
  if (/(?:^|\b(?:status(?:[_ -]?code)?|code|http(?:\/[\d.]+)?)["'\s:=]+)5\d\d\b|\b(?:EOF|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b|\b(?:i\/o timeout|handshake timeout|timed out|deadline exceeded|connection reset|connection refused|temporarily unavailable|server misbehaving|network is unreachable|unexpected end of JSON input)\b/i.test(line)) {
    return { code: transientCode, error: connectionFailure };
  }
  return failure;
}

function connectorEnvironment() {
  // Never pass workspace tokens, Apple credentials, or an existing named tunnel's settings.
  const allowed = /^(systemroot|windir|comspec|path|pathext|temp|tmp|tmpdir|home|userprofile|localappdata|appdata|https?_proxy|all_proxy|no_proxy|ssl_cert_(file|dir)|lang)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)));
}

export async function startQuickTunnel({ origin, ttlMs = 30 * 60_000, signal, executable, executableArgs = [], startupTimeoutMs = 45_000 }) {
  const target = new URL(origin);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port || target.href !== target.origin + '/') {
    throw new Error('临时连接需要使用当前工作区的专用回环网关端口。');
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 24 * 60 * 60_000 ||
      !Number.isSafeInteger(startupTimeoutMs) || startupTimeoutMs < 1 || startupTimeoutMs > 120_000 ||
      (executable !== undefined && !isAbsolute(executable)) || !Array.isArray(executableArgs) ||
      executableArgs.some(arg => typeof arg !== 'string') || (executableArgs.length && !executable)) {
    throw new Error('临时连接参数无效。');
  }
  signal?.throwIfAborted();
  const binary = executable ?? await verifiedCloudflared({ signal });
  signal?.throwIfAborted();
  const deadline = Date.now() + startupTimeoutMs;
  const attempt = () => startConnector({ origin: target.origin, ttlMs, executable: binary, executableArgs, signal, deadline });
  try {
    return await attempt();
  } catch (error) {
    if (error.code !== transientCode || deadline - Date.now() <= retryDelayMs + 250) throw error;
    await delay(retryDelayMs, undefined, { signal });
    signal?.throwIfAborted();
    if (Date.now() >= deadline) throw error;
    return await attempt();
  }
}

async function startConnector({ origin, ttlMs, executable, executableArgs, signal, deadline }) {
  // The owner is the persistent personal service. Its IPC disappearance also tears
  // down the connector after an abrupt service exit, before its port can be reused.
  const supervisor = fork(modulePath, ['--timeagent-tunnel-supervisor'], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, execArgv: [], env: connectorEnvironment(),
  });
  const closed = new Promise(resolve => supervisor.once('close', resolve)).then(() => {});
  let stopping = false;
  function close() {
    if (!stopping) {
      stopping = true;
      if (supervisor.connected) supervisor.send({ stop: true }, () => {});
    }
    return closed;
  }
  const onAbort = () => { void close(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const ready = await new Promise((resolve, reject) => {
      supervisor.on('error', () => reject(new Error('无法启动临时连接进程。')));
      supervisor.on('message', message => {
        if (message?.error) {
          const error = new Error(message.error);
          if (message.code) error.code = message.code;
          if (message.retryAfterSeconds) error.retryAfterSeconds = message.retryAfterSeconds;
          reject(error);
        }
        else if (message?.publicOrigin) resolve(message);
      });
      void closed.then(() => reject(new Error(connectionFailure)));
      supervisor.send({ origin, ttlMs, executable, executableArgs, deadline }, error => {
        if (error) reject(new Error('无法启动临时连接进程。'));
      });
    });
    signal?.throwIfAborted();
    return { ...ready, closed, close };
  } catch (error) {
    await close();
    signal?.throwIfAborted();
    throw error;
  } finally {
    void closed.then(() => signal?.removeEventListener('abort', onAbort));
  }
}

async function supervise({ origin, ttlMs, executable, executableArgs, deadline }) {
  let child, directory, startup, lifetime, killTimer, stopping = false;
  const stop = () => {
    stopping = true;
    if (child?.pid && child.exitCode === null && child.signalCode === null && !killTimer) {
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 1500);
    }
  };
  const send = message => {
    if (process.connected) process.send(message, error => { if (error) stop(); });
  };
  process.once('disconnect', stop);
  process.on('message', message => { if (message?.stop) stop(); });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    directory = await mkdtemp(join(tmpdir(), 'timeagent-connector-'));
    const config = join(directory, 'config.yml');
    await writeFile(config, '{}\n', { mode: 0o600 });
    if (stopping || !process.connected) return;
    child = spawn(executable, [...executableArgs, 'tunnel', '--config', config, '--no-autoupdate', '--protocol', 'http2',
      '--metrics', '127.0.0.1:0', '--grace-period', '0s', '--url', origin], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, cwd: directory,
    });
    let publicOrigin, registered = false, ready = false, failure = { error: connectionFailure };
    const handleLine = line => {
      if (ready) return;
      failure = classifyConnectorLine(line, failure);
      if (failure.code === rateLimitCode) return stop();
      if (stopping) return;
      // Only take the generated hostname from the quick-tunnel URL banner.
      const match = line.match(/(?:^|[\s|])https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)(?=[\s|]|$)/i);
      if (match) publicOrigin = 'https://' + match[1].toLowerCase();
      if (/\bRegistered tunnel connection\b/i.test(line)) registered = true;
      if (publicOrigin && registered) {
        ready = true;
        clearTimeout(startup);
        const expiresAt = new Date(Date.now() + ttlMs).toISOString();
        lifetime = setTimeout(stop, ttlMs);
        send({ publicOrigin, expiresAt });
      }
    };
    for (const input of [child.stdout, child.stderr]) createInterface({ input }).on('line', handleLine);
    startup = setTimeout(stop, Math.max(1, deadline - Date.now()));
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    if (!ready) send(failure);
  } catch {
    send({ error: '无法运行 cloudflared 临时连接程序。请检查此设备的可执行文件及临时目录权限。' });
  } finally {
    clearTimeout(startup);
    clearTimeout(lifetime);
    clearTimeout(killTimer);
    if (directory) {
      await unlink(join(directory, 'config.yml')).catch(() => {});
      await rmdir(directory).catch(() => {});
    }
    if (process.connected) process.disconnect();
  }
}

if (process.argv[1] === modulePath && process.argv[2] === '--timeagent-tunnel-supervisor' && process.send) {
  process.once('message', config => { void supervise(config); });
}
