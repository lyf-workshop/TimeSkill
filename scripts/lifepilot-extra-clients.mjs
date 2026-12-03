import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const name = 'lifepilot';
const defaultCwd = fileURLToPath(new URL('../', import.meta.url));

async function readSettings(file, allowComments = false) {
  let text;
  try { text = await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  try {
    if (allowComments) {
      // Preserve quoted URLs and paths while accepting Gemini's JSON-with-comments settings.
      text = text.replace(/"(?:\\[\s\S]|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, token => token.startsWith('"') ? token : ' ');
      text = text.replace(/"(?:\\[\s\S]|[^"\\])*"|,(?=\s*[}\]])/g, token => token === ',' ? '' : token);
    }
    const settings = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error();
    return settings;
  } catch { throw new Error(`无法读取客户端配置 ${file}。请先在客户端检查该文件。`); }
}

function normalPath(path) {
  const value = resolve(path);
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function projectScopes(cwd) {
  const scopes = [];
  for (let folder = resolve(cwd);; folder = dirname(folder)) {
    scopes.push(folder);
    if (dirname(folder) === folder) return scopes;
  }
}

function blocksGemini(settings) {
  return settings.mcp?.excluded?.includes(name)
    || (Array.isArray(settings.mcp?.allowed) && !settings.mcp.allowed.includes(name));
}

function checkProjectEntry(settings, file) {
  if (Object.hasOwn(settings.mcpServers ?? {}, name))
    throw new Error(`项目已有同名 MCP 配置（${file}），请先检查其作用域和指向。`);
}

async function readClaude(scopes) {
  const base = process.env.CLAUDE_CONFIG_DIR;
  const user = await readSettings(join(base || homedir(), '.claude.json'));
  const projects = new Map(Object.entries(user.projects ?? {}).map(([path, settings]) => [normalPath(path), settings]));
  let projectRoot = scopes[0];
  for (const scope of scopes) {
    if (await stat(join(scope, '.git')).catch(error => { if (error.code !== 'ENOENT') throw error; })) {
      projectRoot = scope;
      break;
    }
  }
  const local = projects.get(normalPath(projectRoot)) ?? {};
  if (local.disabledMcpServers?.includes(name)) return { enabled: false };
  checkProjectEntry(local, projectRoot);
  for (const scope of scopes) {
    const file = join(scope, '.mcp.json');
    checkProjectEntry(await readSettings(file), file);
  }
  return serverEntry(user);
}

async function readGemini(cwd) {
  const base = join(process.env.GEMINI_CLI_HOME || homedir(), '.gemini');
  const path = join(base, 'settings.json');
  const user = await readSettings(path, true);
  const enabled = await readSettings(join(base, 'mcp-server-enablement.json'));
  if (enabled[name]?.enabled === false || blocksGemini(user)) return { enabled: false };
  const file = join(cwd, '.gemini', 'settings.json');
  if (normalPath(file) !== normalPath(path)) {
    const project = await readSettings(file, true);
    checkProjectEntry(project, file);
    if (blocksGemini(project)) return { enabled: false };
  }
  return serverEntry(user);
}

function serverEntry(settings) {
  if (!Object.hasOwn(settings.mcpServers ?? {}, name)) return undefined;
  const current = settings.mcpServers[name];
  if (!current || (current.type && current.type !== 'stdio') || current.url || current.httpUrl
      || Object.keys(current.env ?? {}).length || current.cwd) return { enabled: false };
  return { command: current.command, args: current.args, enabled: current.enabled !== false };
}

// Native list/get probes can start configured commands. Inspect the exact saved argv instead.
export async function readExtraServer(command, agent) {
  const cwd = resolve(command.cwd || defaultCwd);
  if (agent === 'claude') return readClaude(projectScopes(cwd));
  if (agent === 'gemini') return readGemini(cwd);
  throw new Error('无法识别客户端。');
}

export function extraRegistration(agent, args) {
  if (agent === 'claude') return ['mcp', 'add', '--scope', 'user', '--transport', 'stdio', name, '--', process.execPath, ...args];
  if (agent === 'gemini') return ['mcp', 'add', '--scope', 'user', name, process.execPath, '--', ...args];
  throw new Error('无法识别客户端。');
}
