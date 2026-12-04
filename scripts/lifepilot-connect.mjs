import { spawnSync } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { agentCommand, matchesServer, readJson, readServer, registrationArgs, run } from './lifepilot-agent-cli.mjs';
import { agentClients, isAgentClient } from '../src/shared/agent-clients.mjs';
import { installAgentSkills } from './lifepilot-install-skills.mjs';
import { ensureOnboardingService, verifyOnboardingClient } from './lifepilot-onboarding.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const serverName = 'lifepilot';
const bridge = join(project, 'scripts', 'lifepilot-connected-mcp.mjs');

async function skillWorkspace(command, agent, override) {
  if (override) {
    const workspace = resolve(override);
    if (!(await stat(workspace)).isDirectory()) throw new Error('--workspace 需要指向已有的 Agent 工作区目录。');
    return workspace;
  }
  if (agent !== 'openclaw') return undefined;
  const entries = await readJson(command, ['agents', 'list', '--json'], '查找 OpenClaw 工作区');
  const workspace = Array.isArray(entries) && (entries.find(entry => entry.isDefault) ?? entries[0])?.workspace;
  if (typeof workspace !== 'string' || !isAbsolute(workspace)) throw new Error('找不到 OpenClaw 的本机工作区。可用 --workspace 指定已有目录。');
  return workspace;
}

async function connect({ agent, cli, workspace }) {
  if (!isAgentClient(agent)) throw new Error('--agent 可选 ' + agentClients.join('、') + '。');
  const command = await agentCommand(agent, cli);
  command.cwd = resolve(workspace || process.cwd());
  const args = [bridge, '--client', agent];
  const existing = await readServer(command, agent);
  if (existing && !matchesServer(existing, agent, args)) {
    throw new Error(`客户端已有名为 ${serverName} 的不同或停用的 MCP 项。请在客户端检查这个连接的指向和启用状态。`);
  }
  const workspaceDirectory = await skillWorkspace(command, agent, workspace);
  const state = await ensureOnboardingService();
  const identity = await verifyOnboardingClient(state, agent, {identity:true});
  if (!identity.tools.some(tool => tool.name === 'open_workbench')) {
    throw new Error('原个人服务尚未提供工作台登录链接。请保留 data/onboarding，更新并重启这份安装的服务，再重新接入。');
  }
  if (!existing) {
    await run(command, await registrationArgs(agent, args), '注册 LifePilot MCP');
  }
  const registered = await readServer(command, agent);
  if (!registered || !matchesServer(registered, agent, args)) throw new Error('客户端注册后未返回预期的 LifePilot 连接。');
  const installed = await installAgentSkills({ agent, project, workspace: workspaceDirectory, command });
  return { agent, url: state.url, ...(identity.workbenchUrl && { workbenchUrl: identity.workbenchUrl }),
    status: existing ? 'reused' : 'connected', ...installed };
}

function printUsage() {
  console.log('npm run connect -- --agent codex|openclaw|claude|gemini|qoder\n' +
    '可选 --cli <客户端 CLI 文件>、--workspace <目标工作区>、--json\n' +
    'npm run connect -- --app feishu|gmail|google-tasks|notion|github\n' +
    'npm run connect -- --calendar icloud|google\n' +
    'npm run connect -- --calendar icloud|google --open [--json] [--reconnect]\n' +
    'npm run connect -- --calendar icloud --open --wait --json\n' +
    'npm run connect -- --calendar icloud --all [--set-default] [--json]\n' +
    'npm run connect -- --calendar auto|icloud|google --status [--json]\n' +
    'npm run connect -- --calendar local|icloud|google --set-default [--json]\n' +
    '日历操作可用 --client codex|openclaw|claude|gemini|qoder 指定当前 Agent\n' +
    'npm run connect -- --open-workbench [--json]（首页），--open-workbench-calendar 打开日历\n' +
    'npm run connect -- --workbench-link [--page home|calendar|approvals|connections] [--approval-id ID|--provider APP] [--browser-location auto|same-device|remote] [--login-minutes 1..15] [--client codex|openclaw|claude|gemini|qoder] [--json]\n' +
    'npm run connect -- --workbench-info --client codex|openclaw|claude|gemini|qoder [--workspace-id UUID] --json\n' +
    'npm run connect -- --open-workbench --workspace-id UUID [--ssh HOST] [--container NAME] --remote-project /absolute/path [--local-port PORT]\n' +
    'npm run connect -- --calendar icloud --use-saved-password-for <同一 Apple 账户的邮箱>\n' +
    'npm run connect -- --copy-workbench-key');
}

try {
  const { values } = parseArgs({ options: {
    agent: { type: 'string' }, workspace: { type: 'string' }, cli: { type: 'string' }, calendar: { type: 'string' }, app: { type: 'string' },
    client: { type: 'string' },
    'workbench-info': { type: 'boolean' }, 'workspace-id': { type: 'string' }, ssh: { type: 'string' },
    'workbench-link': { type: 'boolean' }, page: { type: 'string' }, 'browser-location': { type: 'string' }, 'login-minutes': { type: 'string' },
    'approval-id': { type: 'string' }, provider: { type: 'string' },
    container: { type: 'string' }, 'remote-project': { type: 'string' }, 'local-port': { type: 'string' },
    'copy-workbench-key': { type: 'boolean' }, 'open-workbench': { type: 'boolean' }, 'open-workbench-calendar': { type: 'boolean' }, 'use-saved-password-for': { type: 'string' },
    open: { type: 'boolean' }, wait: { type: 'boolean' }, reconnect: { type: 'boolean' }, status: { type: 'boolean' }, 'set-default': { type: 'boolean' },
    all: { type: 'boolean' },
    json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  const useSavedPasswordFor = values['use-saved-password-for'];
  const setDefault = values['set-default'];
  const calendar = values.calendar ?? (useSavedPasswordFor !== undefined ? 'icloud' : undefined);
  const opening=values['open-workbench'] || values['open-workbench-calendar'], info=values['workbench-info'];
  const remote=values.ssh!==undefined || values.container!==undefined;
  const link = values['workbench-link'];
  const actions = [values.agent, calendar, values.app, values['copy-workbench-key'], values['open-workbench'], values['open-workbench-calendar'], info, link].filter(Boolean);
  if (values.help) printUsage();
  else if ((remote || values['remote-project']!==undefined || values['local-port']!==undefined) &&
           !(opening && remote && values['remote-project'] && values['workspace-id'])) {
    throw new Error('远程打开工作台需指定 --open-workbench（或日历的 --open-workbench-calendar）、--workspace-id、--remote-project 以及 --ssh 或 --container。');
  } else if (values['workspace-id']!==undefined && !(opening || info || link)) throw new Error('--workspace-id 用于查询或打开工作台。');
  else if (['page','browser-location','login-minutes','approval-id','provider'].some(key => values[key] !== undefined) && !link)
    throw new Error('--page、--browser-location、--login-minutes、--approval-id 和 --provider 用于 --workbench-link。');
  else if (values.all && (calendar !== 'icloud' || values.open || values.status || values.reconnect || useSavedPasswordFor !== undefined)) {
    throw new Error('读取已授权账户的全部日历请使用 --calendar icloud --all，可加 --set-default。');
  }
  else if (values.wait && (calendar !== 'icloud' || !values.open)) throw new Error('等待浏览器授权请使用 --calendar icloud --open --wait。');
  else if (values.client !== undefined && (!(calendar || opening || info || link) || !isAgentClient(values.client))) {
    throw new Error('日历和工作台的 --client 可选 ' + agentClients.join('、') + '。');
  } else if ((values.status || calendar === 'auto') && (!['icloud', 'google', 'auto'].includes(calendar)
      || !values.status || values.open || values.reconnect || setDefault || useSavedPasswordFor !== undefined)) {
    throw new Error('检查常用日历请使用 --calendar auto --status。');
  } else if (setDefault && (!['local', 'icloud', 'google'].includes(calendar) || values.open || values.reconnect || useSavedPasswordFor !== undefined)) {
    throw new Error('选择本机或已连接的默认日历请使用 --calendar local|icloud|google --set-default。');
  } else if ((values.open || values.reconnect) && (!['icloud', 'google'].includes(calendar) || !values.open || useSavedPasswordFor !== undefined)) {
    throw new Error('打开或更换日历请使用 --calendar icloud|google --open，可加 --reconnect 重新授权。');
  } else if (!actions.length) printUsage();
  else if (actions.length !== 1) throw new Error('一次请选择一个接入或工作台操作。');
  else if (values.app) {
    const { managedIntegrationIds } = await import('../src/server/onboarding-integrations.mjs');
    if (!managedIntegrationIds.includes(values.app)) throw new Error(`请选择 ${managedIntegrationIds.join('、')}。`);
    const { url } = await ensureOnboardingService();
    const result = { app: values.app, url: `${url}/#connections/${values.app}`, status: 'awaiting-authorization' };
    if (values.json) console.log(JSON.stringify(result));
    else console.log(`请打开本机授权页 ${result.url} 完成连接。`);
  } else if (calendar) {
    const { connectCalendar, openIcloudCalendar, openGoogleCalendar, defaultCalendarStatus, selectAllSavedIcloud } = await import('./lifepilot-connect-calendar.mjs');
    if (values.open || values.status || setDefault || values.all) {
      let result;
      if (values.all) result = await selectAllSavedIcloud({ client: values.client, setDefault });
      else if (calendar === 'icloud' && !setDefault) result = await openIcloudCalendar({ reconnect: values.reconnect, statusOnly: values.status, wait: values.wait, client: values.client });
      else if (values.open) result = await openGoogleCalendar({ reconnect: values.reconnect, client: values.client });
      else result = await defaultCalendarStatus({ requestedProvider: calendar === 'auto' ? undefined : calendar,
        setDefault: setDefault ? calendar : undefined, client: values.client });
      if (values.json) console.log(JSON.stringify(result));
      else console.log(result.message ?? `已连接「${result.calendarName}」，当前同步窗口内有 ${result.eventsSynced} 条日程。`);
    } else {
      await connectCalendar(calendar, { useSavedPasswordFor, client: values.client });
    }
  } else if (link) {
    const { requestWorkbenchLink } = await import('./lifepilot-open-workbench.mjs');
    const minutes = values['login-minutes'];
    if (minutes !== undefined && !/^(?:[1-9]|1[0-5])$/.test(minutes)) throw new Error('--login-minutes 需要 1 至 15 的整数。');
    const result = await requestWorkbenchLink({
      client: values.client, page: values.page, browserLocation: values['browser-location'], expected: values['workspace-id'],
      approvalId: values['approval-id'], provider: values.provider,
      loginMinutes: minutes === undefined ? undefined : Number(minutes),
    });
    console.log(values.json ? JSON.stringify(result) : result.url);
  } else if (info || opening) {
    const { describeWorkbench, openWorkbench, workspaceIdPattern } = await import('./lifepilot-open-workbench.mjs');
    const expected=values['workspace-id'];
    const page=values['open-workbench'] ? 'home' : 'calendar';
    if (expected!==undefined && !workspaceIdPattern.test(expected)) throw new Error('请输入 Agent 返回的有效工作区编号。');
    if (values['local-port']!==undefined && !/^\d{1,5}$/.test(values['local-port'])) throw new Error('请输入有效本地端口。');
    let result;
    if (info) {
      const binding=await describeWorkbench({client:values.client,expected});
      result={...binding,status:'verified',message:'已认证目标工作区 '+binding.workspaceId+'。浏览器地址为 '+(binding.workbenchUrl ?? (binding.serviceOrigin+'/#home'))+(binding.workbenchUrl ? '。' : '（在部署设备上打开）。')};
    } else if (remote) {
      const {connectRemoteWorkbench}=await import('./lifepilot-workbench-access.mjs');
      const connected=await connectRemoteWorkbench({ssh:values.ssh,container:values.container,project:values['remote-project'],
        client:values.client,expected,port:Number(values['local-port'] ?? 0),page});
      result=connected.result;
      for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>connected.relay.close());
    } else {
      result=await openWorkbench({expected,page});
    }
    console.log(values.json ? JSON.stringify(result) : result.message);
  } else if (values['copy-workbench-key']) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('请在自己的本机终端运行此命令。');
    const clipboard = process.platform === 'win32' ? 'clip.exe' : process.platform === 'darwin' ? 'pbcopy' : 'wl-copy';
    const { url, settings } = await ensureOnboardingService();
    if (typeof settings.workbenchToken !== 'string') throw new Error('找不到本机工作台密钥。');
    const copy = spawnSync(clipboard, [], { input: settings.workbenchToken, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    if (copy.status !== 0) throw new Error('无法写入本机剪贴板。');
    console.log(`已复制本机工作台密钥。打开 ${url} 并粘贴解锁。`);
  } else {
    const result = await connect(values);
    if (values.json) console.log(JSON.stringify(result));
    else {
      console.log(`TimeSkill 已接入 ${result.agent}。在与这个 Agent 的私聊里说「打开我的工作台」即可获取链接。`);
      console.log('直接试试「帮我看看明天有哪些安排」。');
    }
  }
} catch (error) {
  console.error(`LifePilot 接入失败。${error.message}`);
  process.exitCode = 1;
}
