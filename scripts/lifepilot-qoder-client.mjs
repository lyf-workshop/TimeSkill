import { isDeepStrictEqual } from 'node:util';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const name = 'lifepilot';

export function qoderSkillConfig(command, workspace) {
  if (workspace) return join(workspace, '.qoder');
  // The two official distributions have different user roots but the same project root.
  const entry = (command?.prefix?.[0] ?? command?.file ?? '').replaceAll('\\', '/');
  const cn = /(?:^|\/)(?:@qodercn-ai\/|qoder(?:cli)?cn(?:$|[.\-]))/i.test(entry);
  const configured = cn ? process.env.QODERCN_CONFIG_DIR : process.env.QODER_CONFIG_DIR;
  return configured ? resolve(configured) : join(homedir(), cn ? '.qoder-cn' : '.qoder');
}

async function readConfig(command, run, scope) {
  const scopeArgs = scope ? ['--scope', scope] : [];
  const output = (await run(command, ['mcp', 'get', '--json', ...scopeArgs, name], '读取 Qoder MCP 配置')).trim();
  // Qoder returns success and an English sentence for a missing server.
  if (output === `Server "${name}" not found in ${scope ?? 'any'} settings.`) return undefined;
  let config;
  try { config = JSON.parse(output)?.[name]; } catch { /* Validate the response below. */ }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('无法识别 Qoder MCP 配置。请使用支持 mcp get --json 的 Qoder CLI。');
  }
  return config;
}

export async function readQoderServer(command, run) {
  const user = await readConfig(command, run, 'user');
  const effective = await readConfig(command, run);
  if (!isDeepStrictEqual(user, effective)) {
    throw new Error('当前 Qoder 项目有同名的 lifepilot MCP 配置。请先在 Qoder 检查项目级和用户级连接。');
  }
  if (!user) return undefined;
  if ((user.type && user.type !== 'stdio') || user.url || user.httpUrl || user.qoder_url ||
      user.cwd || Object.keys(user.env ?? {}).length) return { enabled: false };
  return { command: user.command, args: user.args, enabled: user.disabled !== true && user.enabled !== false };
}

export function qoderRegistration(args) {
  return ['mcp', 'add', '--scope', 'user', name, '--', process.execPath, ...args];
}
