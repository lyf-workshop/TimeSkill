import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureOnboardingService, verifyOnboardingClient } from './lifepilot-onboarding.mjs';
import { openDesktopUrl } from './lifepilot-local-window.mjs';
import { waitForWorkbenchLink } from './skill-client.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
export const workspaceIdPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const validTicket = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export async function existingWorkbench({root = project} = {}) {
  const data = join(root,'data','onboarding');
  try {
    await Promise.all(['settings.json','workspace.sqlite'].map(file => access(join(data,file))));
  } catch {
    throw new Error('找不到原个人工作区的配置或数据库。请确认服务部署路径和持久化的数据目录。');
  }
  return ensureOnboardingService({root});
}

export async function describeWorkbench({service = existingWorkbench, client = 'openclaw', expected} = {}) {
  const state = await service();
  const info = await verifyOnboardingClient(state,client,{identity:true});
  assertWorkspace(info.workspaceId,expected);
  return {workspaceId:info.workspaceId,client,serviceOrigin:state.url,projectRoot:state.root,
    ...(info.workbenchUrl && {workbenchUrl:info.workbenchUrl})};
}

export async function requestWorkbenchLink({ service = existingWorkbench, client = 'openclaw', expected, page = 'home', browserLocation = 'auto', loginMinutes, approvalId, provider } = {}) {
  const state = await service();
  const identity = await verifyOnboardingClient(state, client, { identity: true });
  assertWorkspace(identity.workspaceId, expected);
  if (!identity.tools.some(tool => tool.name === 'open_workbench')) {
    throw new Error('当前连接未授权生成工作台链接。请核对个人客户端权限，旧版请更新并重启原工作区服务。');
  }
  const reply = await waitForWorkbenchLink({ page, browserLocation, loginMinutes, approvalId, provider }, {
    url: state.url, token: state.settings.clients[client],
  });
  assertWorkspace(reply.result?.workspaceId, identity.workspaceId);
  if (reply.clientId !== client || !reply.result.url) throw new Error('当前连接没有返回预期的工作台链接。');
  return reply.result;
}

export function assertWorkspace(actual, expected) {
  if (!workspaceIdPattern.test(actual ?? '')) throw new Error('此个人服务尚未返回工作区编号，请先更新并重启原服务。');
  if (expected !== undefined && actual !== expected) throw new Error('工作区编号与当前 Agent 的记录不一致，请检查部署位置和项目目录。');
}

export function workbenchBookmark(url, page) {
  if (page !== 'home' && page !== 'calendar') throw new Error('无法打开指定的工作台页面。');
  const bookmark = new URL('/#' + page, url);
  if (bookmark.protocol !== 'http:' || bookmark.hostname !== '127.0.0.1' || bookmark.username || bookmark.password)
    throw new Error('打开个人工作台需要已验证的本机服务。');
  return bookmark;
}

export function workbenchLaunchUrl(bookmark, ticket) {
  const target = new URL(bookmark);
  target.hash = (target.hash === '#home' ? 'open-workbench=' : 'open-calendar=') + ticket;
  return target.href;
}

export async function issueWorkbenchLaunch({url,settings},expected,page = 'calendar') {
  const bookmark = workbenchBookmark(url,page);
  const post = (path, headers, body) => fetch(new URL(path, bookmark), {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(5000), headers, body
  });
  const login = await post('/api/workbench/session',{'Content-Type':'application/json'},JSON.stringify({token:settings.workbenchToken}));
  const cookie = login.headers.get('set-cookie')?.split(';',1)[0];
  await login.body?.cancel();
  if (!login.ok || !cookie) throw new Error('个人工作台身份校验失败，请重新检查本机连接。');
  const launch = await post('/api/workbench/calendar-launch',{Cookie:cookie});
  if (!launch.ok) {
    await launch.body?.cancel();
    if (expected) throw new Error('目标工作台没有提供已绑定的打开凭据，请更新并重启原个人服务。');
    return {bookmark};
  }
  const {ticket,workspaceId,homeLaunch} = await launch.json();
  if (expected) assertWorkspace(workspaceId,expected);
  return {bookmark,workspaceId,homeLaunch:homeLaunch === true,ticket:validTicket(ticket) ? ticket : undefined};
}

export async function openWorkbench({ service, open = openDesktopUrl, expected, page = 'home' } = {}) {
  const state = await (service ?? (expected ? existingWorkbench : ensureOnboardingService))();
  const {bookmark,workspaceId,ticket,homeLaunch} = await issueWorkbenchLaunch(state,expected,page);
  const manual = { status:'needs-browser',url:bookmark.href,workspaceId,
    message:'请在这台电脑的浏览器打开 ' + bookmark.href + '；若提示解锁，可在本机终端运行 npm run connect -- --copy-workbench-key。' };
  // Older frontends only recognize the calendar fragment and would keep a home ticket in browser history.
  if (!ticket || (page === 'home' && !homeLaunch)) return manual;
  if (!await open(workbenchLaunchUrl(bookmark,ticket))) return manual;
  const label = page === 'home' ? '个人工作台首页' : '个人工作台日历';
  return {status:'opened',url:bookmark.href,workspaceId,message:'已打开' + label + '。书签地址为 ' + bookmark.href};
}

export function openWorkbenchCalendar(options = {}) {
  return openWorkbench({...options,page:'calendar'});
}
