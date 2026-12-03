import { execFile, spawn } from 'node:child_process';
import { Agent, createServer, request } from 'node:http';
import { connect } from 'node:net';
import { posix, resolve } from 'node:path';
import { Duplex } from 'node:stream';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { assertWorkspace, describeWorkbench, existingWorkbench, issueWorkbenchLaunch, workbenchBookmark, workbenchLaunchUrl } from './lifepilot-open-workbench.mjs';
import { openDesktopUrl } from './lifepilot-local-window.mjs';
import { isAgentClient } from '../src/shared/agent-clients.mjs';

const execute = promisify(execFile);
const quote = word => "'" + word.replaceAll("'", "'\\''") + "'";
const operatorCookie = 'banxing-workbench';
const hopHeaders = new Set(['host','cookie','authorization','proxy-authorization','origin','referer','connection','keep-alive','proxy-connection','te','trailer','transfer-encoding','upgrade','forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto']);

export function remoteCommand({ssh,container,project,expected,client='openclaw'},mode) {
  assertWorkspace(expected,expected);
  if (!['ticket','socket'].includes(mode) || !isAgentClient(client)) throw new Error('工作区连接参数无效。');
  if (!ssh && !container) throw new Error('请选择 SSH 主机或容器。');
  if (ssh && !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]{0,200}$/.test(ssh)) throw new Error('SSH 目标需使用受信任的 SSH 配置别名或 user@host。');
  if (container && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(container)) throw new Error('请输入 Docker 容器名。');
  if (typeof project!=='string' || !posix.isAbsolute(project) || /[\x00-\x1F\x7F]/.test(project)) throw new Error('远端项目需要填写 SSH 主机或容器中的绝对路径。');
  let args=['node',posix.join(project,'scripts/lifepilot-workbench-access.mjs'),mode,expected,client];
  if (container) args=['docker','exec','-i',container,...args];
  if (ssh) return ['ssh','-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=8','-o','ForwardAgent=no',ssh,args.map(quote).join(' ')];
  return args;
}

function validatedHandshake(info,expected) {
  assertWorkspace(info.workspaceId,expected);
  const origin=new URL(info.serviceOrigin);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.href!==origin.origin+'/' ||
      !/^[A-Za-z0-9_-]{43}$/.test(info.ticket || '')) throw new Error('对端未提供有效的个人工作台入口。');
  return origin;
}

function requestHeaders(req,upstream,scopedCookie) {
  const headers={};
  for (const [name,value] of Object.entries(req.headers)) {
    if (!hopHeaders.has(name) && !name.startsWith('x-forwarded-')) headers[name]=value;
  }
  headers.host=upstream.host;
  if (req.headers.origin) headers.origin=upstream.origin;
  const cookie=req.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith(scopedCookie+'='));
  if (cookie) headers.cookie=operatorCookie+cookie.slice(scopedCookie.length);
  return headers;
}

export async function startWorkbenchRelay({workspaceId,upstream,port=0,openSocket,page='calendar'}) {
  if (!Number.isInteger(port) || port<0 || port>65535) throw new Error('本地端口须为 0 至 65535。');
  const bookmark=workbenchBookmark('http://127.0.0.1',page);
  const agent=new Agent({keepAlive:true,maxSockets:4});
  agent.createConnection=openSocket;
  // SSH and docker carry HTTP over pipes without the TCP-only keepalive and ref methods.
  agent.keepSocketAlive=socket=>!socket.destroyed;
  agent.reuseSocket=(_socket,req)=>{req.reusedSocket=true;};
  const scopedCookie='timeagent-'+workspaceId;
  const server=createServer((req,res)=>{
    const local='127.0.0.1:'+server.address().port;
    if (req.headers.host!==local || (req.headers.origin && req.headers.origin!=='http://'+local) ||
        req.headers['sec-fetch-site']==='cross-site' || !req.url.startsWith('/') || req.url.startsWith('//')) {
      res.writeHead(403); return res.end('Forbidden origin');
    }
    const proxy=request({agent,hostname:upstream.hostname,port:upstream.port,path:req.url,method:req.method,
      headers:requestHeaders(req,upstream,scopedCookie)}, response=>{
      const headers={};
      for (const [name,value] of Object.entries(response.headers)) {
        if (!hopHeaders.has(name) && name!=='set-cookie') headers[name]=value;
      }
      const cookies=response.headers['set-cookie']?.filter(value=>value.startsWith(operatorCookie+'='))
        .map(value=>scopedCookie+value.slice(operatorCookie.length));
      if (cookies?.length) headers['set-cookie']=cookies;
      res.writeHead(response.statusCode,headers);
      response.on('error',()=>res.destroy());
      response.pipe(res);
    });
    proxy.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end('Workspace connection closed');});
    res.on('close',()=>{if(!res.writableEnded)proxy.destroy();});
    req.on('error',()=>proxy.destroy());
    req.pipe(proxy);
  });
  server.listen(port,'127.0.0.1');
  try {await once(server,'listening');} catch(error){agent.destroy();throw error;}
  bookmark.port=String(server.address().port);
  return {bookmark:bookmark.href,close(){agent.destroy();server.closeAllConnections();server.close();}};
}

export async function connectRemoteWorkbench(options,{open=openDesktopUrl,command=remoteCommand}={}) {
  const page = options.page ?? 'calendar';
  const [file,...args]=command(options,'ticket');
  let info;
  try {
    const {stdout}=await execute(file,args,{windowsHide:true,timeout:25000,maxBuffer:16000});
    info=JSON.parse(stdout);
  } catch (error) {
    if (error.stderr?.includes('工作区编号与当前 Agent 的记录不一致')) throw new Error('工作区编号与当前 Agent 的记录不一致，请检查部署位置和项目目录。');
    throw new Error('无法认证目标工作区。请核对工作区编号、项目路径，以及本机的 SSH 或 Docker 访问权限。');
  }
  const upstream=validatedHandshake(info,options.expected);
  const [socketFile,...socketArgs]=command(options,'socket');
  const relay=await startWorkbenchRelay({workspaceId:info.workspaceId,upstream,port:options.port,page,
    openSocket(){
      const child=spawn(socketFile,socketArgs,{windowsHide:true,stdio:['pipe','pipe','ignore']});
      const pipe=Duplex.from({readable:child.stdout,writable:child.stdin});
      child.on('error',error=>pipe.destroy(error));
      child.on('close',code=>{if(code && !pipe.destroyed)pipe.destroy(new Error('远端工作区连接已关闭。'));});
      pipe.on('close',()=>{if(child.exitCode===null)child.kill();});
      return pipe;
    }});
  let opened;
  try {
    opened=(page === 'calendar' || info.homeLaunch === true) && await open(workbenchLaunchUrl(relay.bookmark,info.ticket));
  } catch(error){relay.close();throw error;}
  return {relay,result:{status:opened?'opened':'needs-browser',url:relay.bookmark,workspaceId:info.workspaceId,
    message:(opened?'已打开工作区 '+info.workspaceId+'，本机地址为 '+relay.bookmark+'。':'请在本机浏览器打开 '+relay.bookmark+' 并用目标工作台密钥解锁。')+' 保持此终端运行，按 Ctrl+C 关闭连接。'}};
}

async function serveRemote(mode,expected,client) {
  if (!['ticket','socket'].includes(mode) || process.stdout.isTTY || !isAgentClient(client))
    throw new Error('这是受信任 SSH 或 Docker 通道的内部入口。');
  assertWorkspace(expected,expected);
  const state=await existingWorkbench();
  await describeWorkbench({service:async()=>state,client,expected});
  if (mode==='ticket') {
    const launch=await issueWorkbenchLaunch(state,expected);
    if (!launch.ticket) throw new Error('个人服务没有可用的一次性凭据。');
    process.stdout.write(JSON.stringify({workspaceId:expected,serviceOrigin:state.url,ticket:launch.ticket,homeLaunch:launch.homeLaunch}));
    return;
  }
  const socket=connect(Number(new URL(state.url).port),'127.0.0.1');
  socket.on('error',()=>{process.exitCode=1;});
  socket.on('close',()=>process.stdin.destroy());
  process.stdin.on('error',()=>socket.destroy());
  process.stdout.on('error',()=>socket.destroy());
  process.stdin.pipe(socket).pipe(process.stdout);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  serveRemote(...process.argv.slice(2)).catch(error=>{process.stderr.write(error.message+'\n');process.exitCode=1;});
}
