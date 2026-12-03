import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parsePublicOrigin } from '../src/server/request-origin.mjs';
import { ensureOnboardingService, getOnboardingState, readWorkbenchOrigin, setWorkbenchOrigin, verifyOnboardingClient } from './lifepilot-onboarding.mjs';
import { issueWorkbenchLaunch, workbenchLaunchUrl } from './lifepilot-open-workbench.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const configHeader = '# TimeAgent managed site';
const manualMessage = '发现手工管理的个人服务。请沿用它当前的 AGENT_DB_FILE、访问凭据和启动命令，增加 AGENT_PUBLIC_ORIGIN 并配置反向代理。详见 docs/guides/hosted.md。';
const usage = 'npm run workbench:host -- https://你的域名 [--configure-only]\n' +
  'npm run workbench:host -- --login-link\nnpm run workbench:host -- --disable';

async function optionalFile(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function exists(path) {
  try { return (await stat(path)).isFile(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function checkWorkspace(root, env, allowNew) {
  const data = join(root, 'data');
  const [settings, database, manualDb, legacyDb] = await Promise.all(
    ['onboarding/settings.json','onboarding/workspace.sqlite','lifepilot.sqlite','workspace.sqlite'].map(name => exists(join(data,name)))
  );
  if (env.AGENT_MODE === 'personal' || env.AGENT_DB_FILE || env.AGENT_WORKBENCH_TOKEN) throw new Error(manualMessage);
  if (settings !== database) throw new Error('个人安装目录中的设置或数据库缺失。请恢复原 data/onboarding 目录后继续。');
  if (settings) return true;
  const dotEnv = await optionalFile(join(root,'.env'));
  if (manualDb || legacyDb || /^\s*(?:export\s+)?(?:AGENT_MODE\s*=\s*['"]?personal|(?:AGENT_DB_FILE|AGENT_WORKBENCH_TOKEN)\s*=\s*['"]?[^\s'"#])/m.test(dotEnv || '')) throw new Error(manualMessage);
  if (!allowNew) throw new Error('这个目录尚未初始化个人工作台。请在原安装目录运行命令。');
  return false;
}

function normalizeHostingOrigin(value) {
  const origin = parsePublicOrigin(value);
  if (!origin || !/^[a-z0-9.-]+$/i.test(new URL(origin).hostname)) throw new Error('请使用你管理的 HTTPS 域名，如 https://time.example.edu。');
  return origin;
}

async function writeSiteConfig(file, origin, port) {
  const host = new URL(origin).host;
  const config = `${configHeader}\n${origin} {\n\treverse_proxy 127.0.0.1:${port} {\n\t\theader_up Host ${host}\n\t\theader_up X-Forwarded-Proto https\n\t}\n}\n`;
  const previous = await optionalFile(file);
  if (previous === config) return;
  if (previous !== undefined && !previous.startsWith(configHeader+'\n')) throw new Error('已有自定义 Caddyfile，请先另存自己的配置。');
  await mkdir(dirname(file),{recursive:true});
  const temporary = file+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(temporary,config,{flag:'wx',mode:0o644});
    await rename(temporary,file);
  } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

export async function configureHosting(value, {root = project, env = process.env, port} = {}) {
  const origin = value === null ? undefined : normalizeHostingOrigin(value);
  const existing = await checkWorkspace(root,env,Boolean(origin));
  // Finish local initialization first so a proxy configuration error can be fixed and retried.
  const state = existing ? await getOnboardingState({root,port}) : await ensureOnboardingService({root,port});
  const file = join(state.root,'data','hosting','Caddyfile');
  if (origin) await writeSiteConfig(file,origin,state.settings.port);
  await setWorkbenchOrigin(state.stateDir,origin);
  try { await ensureOnboardingService({root}); }
  catch (error) {
    throw new Error(error.message+' 若已有后台运行旧版程序，请重启该项目的 TimeAgent 服务后再试；原数据库仍在 data/onboarding。');
  }
  const info = await verifyOnboardingClient(state,'codex',{identity:true});
  const bookmark = origin && new URL('/#home',origin).href;
  if (info.workbenchUrl !== bookmark) throw new Error('服务返回的访问地址和配置不符。请确认已重启原安装目录的个人服务。');
  return {file,bookmark,workspaceId:info.workspaceId};
}

export async function createHostedLogin({root = project, env = process.env} = {}) {
  await checkWorkspace(root,env,false);
  const state = await ensureOnboardingService({root});
  const origin = await readWorkbenchOrigin(state.stateDir);
  if (!origin) throw new Error('此个人服务尚未启用 HTTPS 工作台。');
  const info = await verifyOnboardingClient(state,'codex',{identity:true});
  const bookmark = new URL('/#home',origin);
  if (info.workbenchUrl !== bookmark.href) throw new Error('工作台的已验证地址与当前域名配置不符。');
  const {ticket,homeLaunch} = await issueWorkbenchLaunch(state,info.workspaceId,'home');
  if (!ticket || !homeLaunch) throw new Error('当前个人服务不支持此登录方式，请更新并重启原实例。');
  return workbenchLaunchUrl(bookmark,ticket);
}

async function runCaddy(file) {
  await new Promise((resolve,reject) => {
    const child = spawn('caddy',['run','--config',file,'--adapter','caddyfile'],{stdio:'inherit',windowsHide:true});
    child.once('error',error => reject(error.code === 'ENOENT' ? new Error('未找到 Caddy。请安装 Caddy 后重试，或把生成的站点配置导入现有 Caddy 服务。') : error));
    child.once('exit',(code,signal) => code === 0 || signal === 'SIGINT' || signal === 'SIGTERM' ? resolve() : reject(new Error('Caddy 未正常退出，请检查上方日志。已有 Caddy 占用端口时，请使用 --configure-only 并导入站点配置。')));
  });
}

async function main() {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{
    'configure-only':{type:'boolean'},'login-link':{type:'boolean'},disable:{type:'boolean'},help:{type:'boolean',short:'h'}
  }});
  if (values.help) return console.log(usage);
  if (values['login-link'] || values.disable) {
    if (positionals.length || values['configure-only'] || (values['login-link'] && values.disable)) throw new Error(usage);
    if (values.disable) {
      await configureHosting(null);
      return console.log('已关闭此实例的外部工作台入口。请停止独立的 Caddy 进程，或从共享代理移除该站点。');
    }
    if (!process.stdout.isTTY || !process.stdin.isTTY) throw new Error('请在服务器的私有交互终端执行此命令，登录链接仅显示在该终端。');
    const login = await createHostedLogin();
    return console.log('在自己的浏览器打开以下一次性链接（60 秒有效），登录后收藏地址栏里的普通网址。\n'+login);
  }
  if (positionals.length !== 1) throw new Error(usage);
  const {file,bookmark} = await configureHosting(positionals[0]);
  console.log('个人工作台书签 '+bookmark+'\nCaddy 站点配置 '+file);
  console.log('域名和 HTTPS 代理生效后，在服务器的私有终端运行 npm run workbench:host -- --login-link 登录。');
  if (values['configure-only']) return console.log('已生成配置。请将此站点配置导入现有 Caddy 并重新加载。');
  await runCaddy(file);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
