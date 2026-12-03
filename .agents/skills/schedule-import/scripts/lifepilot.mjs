import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const maxFile = 8 * 1024 * 1024;
const extensions = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

export async function callLifePilot(tool, args = {}, requestId, connection = {}) {
  const token = connection.token ?? (process.env.LIFEPILOT_SKILL_TOKEN || process.env.BANXING_SKILL_TOKEN);
  if (!token || token.length < 32 || token.length > 512 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) throw new Error('请配置客户端 LIFEPILOT_SKILL_TOKEN。');
  const root = new URL(connection.url ?? (process.env.LIFEPILOT_URL || process.env.BANXING_SKILL_URL || 'http://127.0.0.1:4310'));
  if (!['http:', 'https:'].includes(root.protocol) || !['127.0.0.1', 'localhost'].includes(root.hostname)
      || root.pathname !== '/' || root.username || root.password || root.search || root.hash) throw new Error('LIFEPILOT_URL 需要本机环回源。');
  if (root.hostname === 'localhost') root.hostname = '127.0.0.1';
  const response = await fetch(new URL('/api/skill/v1', root), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(tool === 'open_workbench' ? 225_000 : 90_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool, arguments: args, ...(requestId && { requestId }) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(String(data.error || `HTTP ${response.status}`).replaceAll(token, '[凭据]'));
  return data;
}

// Shell callers can wait through setup. Interactive MCP callers receive the pending status promptly.
export async function waitForWorkbenchLink(args, connection) {
  const deadline = Date.now() + 225_000;
  for (;;) {
    const reply = await callLifePilot('open_workbench', args, undefined, connection);
    if (reply.result?.status !== 'preparing') return reply;
    if (Date.now() >= deadline) throw new Error('临时入口还在准备中，请稍后再打开工作台。');
    const seconds = Number(reply.result.retryAfterSeconds) || 2;
    await delay(Math.max(1, Math.min(10, seconds)) * 1000);
  }
}

// The raw calendar API also serves local calculations. An Agent can only
// recommend time blocks when there is schedule data for the requested dates.
export function agentToolResult(tool, result) {
  return tool === 'timeagent_find_free_time' && result?.coverage?.scope === 'unknown'
    ? { ...result, slots: [] } : result;
}

export async function runSkillCommand([tool, ...flags]) {
  if (!tool || tool === '--help') {
    process.stdout.write('node lifepilot.mjs TOOL [--stdin] [--file PATH] [--kind schedule|notice] [--request-id ID]\n');
    return;
  }
  const args = {};
  let requestId;
  for (let index = 0; index < flags.length; index++) {
    const flag = flags[index];
    if (flag === '--request-id') requestId = flags[++index];
    else if (flag === '--kind') args.kind = flags[++index];
    else if (flag === '--file') {
      const path = flags[++index];
      const mimeType = extensions[path?.split('.').at(-1)?.toLowerCase()];
      if (!mimeType) throw new Error('文件需为 PDF、PNG、JPG 或 WebP。');
      const bytes = await readFile(path);
      if (bytes.length > maxFile) throw new Error('文件超过 8 MiB。');
      args.file = { name: path.split(/[\\/]/).at(-1), mimeType, dataBase64: bytes.toString('base64') };
    } else if (flag === '--stdin') {
      const chunks = [];
      let size = 0;
      for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size > 65536) throw new Error('JSON 输入超过 64 KiB，请用 --file 传输文件。');
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks).toString().replace(/^\uFEFF/, ''));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('stdin 需提供 JSON 对象。');
      Object.assign(args, data);
    } else throw new Error(`未知参数 ${flag}。`);
  }
  const response = tool === 'open_workbench' ? await waitForWorkbenchLink(args) : await callLifePilot(tool, args, requestId);
  process.stdout.write(`${JSON.stringify({ ...response, result: agentToolResult(tool, response.result) })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await runSkillCommand(process.argv.slice(2)); }
  catch (error) { process.stderr.write(`${JSON.stringify({ error: error.message })}\n`); process.exitCode = 1; }
}
