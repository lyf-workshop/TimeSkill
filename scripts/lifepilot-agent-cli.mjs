import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import { basename, delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const serverName = 'lifepilot';
const packages = {
  codex: ['@openai/codex'], openclaw: ['openclaw'], claude: ['@anthropic-ai/claude-code'],
  gemini: ['@google/gemini-cli'], qoder: ['@qoder-ai/qodercli', '@qodercn-ai/qoderclicn'],
};

async function isFile(path) {
  try { return (await stat(path)).isFile(); }
  catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; return false; }
}

export async function agentCommand(agent, override) {
  if (override) {
    const path = resolve(override);
    if (!(await isFile(path))) throw new Error(`找不到 ${agent} CLI 文件。`);
    if (/\.[cm]?js$/i.test(path)) return { file: process.execPath, prefix: [path] };
    if (process.platform === 'win32' && /\.(cmd|bat|ps1)$/i.test(path)) {
      throw new Error('请将 --cli 指到 CLI 的 .exe 或 Node 入口文件。');
    }
    return { file: path, prefix: [] };
  }

  const directories = (process.env.PATH || '').split(delimiter).map(path => path.trim().replace(/^"|"$/g, ''));
  for (const directory of directories.filter(Boolean)) {
    const names = agent === 'qoder' ? ['qoder', 'qodercli', 'qodercn', 'qoderclicn'] : [agent];
    for (const name of names) {
      const candidate = join(directory, process.platform === 'win32' ? `${name}.exe` : name);
      if (await isFile(candidate)) {
        await access(candidate, constants.X_OK);
        return { file: candidate, prefix: [] };
      }
    }
    if (process.platform !== 'win32') continue;
    for (const pkg of packages[agent] ?? []) {
      const root = join(directory, 'node_modules', pkg);
      if (!(await isFile(join(root, 'package.json')))) continue;
      const { bin } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
      const entry = typeof bin === 'string' ? bin : names.map(name => bin?.[name]).find(Boolean);
      if (!entry) continue;
      const path = resolve(root, entry);
      if (await isFile(path)) {
        if (/\.exe$/i.test(path)) return { file: path, prefix: [] };
        return { file: process.execPath, prefix: [path] };
      }
    }
  }
  throw new Error(`没有找到 ${agent} CLI。请先安装该客户端，或用 --cli 指定现有 CLI 的文件路径。`);
}

export async function run(command, args, action) {
  return new Promise((fulfill, reject) => {
    const child = spawn(command.file, [...command.prefix, ...args], {
      cwd: command.cwd ?? project, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], signal: AbortSignal.timeout(70_000),
    });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.length > 1_000_000) child.kill();
    });
    child.on('error', () => reject(new Error(`${action}时无法运行客户端 CLI。`)));
    child.on('close', code => {
      if (code === 0) fulfill(output.trim());
      else reject(new Error(`${action}失败（${code ?? '超时'}）。请检查客户端是否已初始化，以及当前账号能否管理 MCP。`));
    });
  });
}

export async function readJson(command, args, action) {
  const result = await run(command, args, action);
  try { return JSON.parse(result); }
  catch { throw new Error(`${action}时未收到可识别的客户端结果。`); }
}

export async function readServer(command, agent) {
  if (agent === 'qoder') {
    const { readQoderServer } = await import('./lifepilot-qoder-client.mjs');
    return readQoderServer(command, run);
  }
  if (agent === 'claude' || agent === 'gemini') {
    const { readExtraServer } = await import('./lifepilot-extra-clients.mjs');
    return readExtraServer(command, agent, run);
  }
  const result = await readJson(command, ['mcp', 'list', '--json'], '读取 MCP 配置');
  if (agent === 'codex' && Array.isArray(result)) return result.find(entry => entry.name === serverName);
  if (agent === 'openclaw' && result && typeof result === 'object' && !Array.isArray(result)) return result[serverName];
  throw new Error('客户端 MCP 配置格式无法识别。');
}

export async function registrationArgs(agent, args) {
  if (agent === 'qoder') return (await import('./lifepilot-qoder-client.mjs')).qoderRegistration(args);
  if (agent === 'claude' || agent === 'gemini') return (await import('./lifepilot-extra-clients.mjs')).extraRegistration(agent, args);
  if (agent === 'codex') return ['mcp', 'add', serverName, '--', process.execPath, ...args];
  if (agent === 'openclaw') return ['mcp', 'add', serverName, '--command', process.execPath, ...args.map(arg => `--arg=${arg}`), '--no-probe'];
  throw new Error('未知的 MCP 客户端。');
}

export function matchesServer(current, agent, args) {
  const transport = agent === 'codex' ? current.transport : current;
  const configured = transport?.args;
  return current.enabled !== false && typeof transport?.command === 'string' && /^node(?:\.exe)?$/i.test(basename(transport.command)) && Array.isArray(configured) &&
    configured.length === args.length && configured.every((value, index) => value === args[index]);
}
