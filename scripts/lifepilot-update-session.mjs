import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isManagedRuntime, updateCommand } from './lifepilot-skill-update.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const updater = fileURLToPath(new URL('./lifepilot-skill-update.mjs', import.meta.url));
const exec = promisify(execFile);
const interval = 60 * 60_000;
export const updateTools = [
  { name: 'timeskill_check_update', description: '检查此本机 TimeSkill 安装的官方正式版。发现新版时告诉用户版本与更新摘要，询问是否升级。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'timeskill_apply_update', description: '仅在用户于本次对话明确确认所展示的版本后，下载、校验并升级本机 TimeSkill。',
    inputSchema: { type: 'object', properties: { confirmedVersion: { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+$' } }, required: ['confirmedVersion'], additionalProperties: false } },
];

async function applyInFreshProcess(version) {
  try {
    const r = await exec(process.execPath, [updater, 'apply', '--confirmed-version', version],
      { windowsHide: true, timeout: 15 * 60_000, maxBuffer: 256 * 1024 });
    return JSON.parse(r.stdout.trim());
  } catch (error) { throw new Error(String(error.stderr || error.message).trim().slice(0, 600)); }
}

export function updateSession({ check = () => updateCommand(['check']), apply = applyInFreshProcess, now = Date.now, replyWaitMs = 4000 } = {}) {
  let lastCheck = -Infinity, shown;
  let installation;
  const available = r => r.status === 'available' || r.status === 'finish-update';
  function progress(job) {
    if (!job.outcome) return { status: 'updating', version: job.version, retryAfterSeconds: 5 };
    if (installation === job) installation = undefined;
    if (job.outcome.error) throw job.outcome.error;
    shown = undefined;
    return job.outcome.result;
  }
  return {
    async notice() {
      if (installation || now() - lastCheck < interval) return null;
      lastCheck = now();
      try {
        const result = await check();
        if (available(result) && result.version !== shown) {
          shown = result.version;
          return result;
        }
      } catch { /* A version lookup cannot fail the user's calendar operation. */ }
      return null;
    },
    async call(name, args = {}) {
      if (name === 'timeskill_check_update') {
        if (Object.keys(args).length) throw new Error('检查更新无需参数。');
        if (installation) return progress(installation);
        lastCheck = now();
        const result = await check();
        shown = available(result) ? result.version : undefined;
        return result;
      }
      if (name !== 'timeskill_apply_update' || Object.keys(args).length !== 1 ||
          typeof args.confirmedVersion !== 'string' || args.confirmedVersion !== shown) {
        throw new Error('先检查并向用户展示新版，再提交用户明确确认的版本号。');
      }
      if (installation) return progress(installation);
      const job = { version: shown };
      installation = job;
      const completed = Promise.resolve().then(() => apply(job.version)).then(
        result => { job.outcome = { result }; },
        error => { job.outcome = { error }; },
      );
      // Return progress before the MCP host times out during a large dependency install.
      let timer;
      try {
        await Promise.race([completed, new Promise(resolve => { timer = setTimeout(resolve, replyWaitMs); })]);
        return progress(job);
      } finally { clearTimeout(timer); }
    },
  };
}

export async function managedUpdateSession() {
  return await isManagedRuntime(root) ? updateSession() : null;
}
