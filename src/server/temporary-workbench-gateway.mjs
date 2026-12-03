import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { isWorkbenchNavigation, parsePublicOrigin } from './request-origin.mjs';
import { serveTimeAgentAsset } from './timeagent-site.mjs';
import { isWorkbenchDataRoute } from './workbench-browser-routes.mjs';

const cookieName = '__Host-TimeAgent';
const redeemPath = '/api/workbench/calendar-launch/redeem';
const secret = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
const validSecret = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
export const maxWorkbenchLoginMinutes = 15;
const validTicketTtl = value => Number.isInteger(value) && value > 0 && value <= maxWorkbenchLoginMinutes * 60_000;

function json(res, status, body) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'});
  res.end(JSON.stringify(body));
}

async function readBody(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function authenticate(upstreamOrigin, operatorToken, expectedId) {
  const upstream = new URL(upstreamOrigin);
  if (upstream.protocol !== 'http:' || !['127.0.0.1','[::1]'].includes(upstream.hostname) || upstream.href !== upstream.origin + '/')
    throw new Error('临时工作台需要原个人服务的回环地址。');
  const localFetch = (path, options) => fetch(new URL(path, upstream), {
    redirect:'error', signal:AbortSignal.timeout(5000), ...options,
  });
  const login = await localFetch('/api/workbench/session', {method:'POST',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify({token:operatorToken})});
  const cookie = login.headers.get('set-cookie')?.split(';',1)[0];
  await login.body?.cancel();
  if (!login.ok || !cookie) throw new Error('原个人工作台身份校验失败。');
  const identity = await localFetch('/api/timeagent/state', {headers:{Cookie:cookie}});
  if (!identity.ok) {
    await identity.body?.cancel();
    throw new Error('原个人工作台尚未就绪。');
  }
  const data = await identity.json();
  const workspaceId = data.state?.workspaceId;
  if (data.mode !== 'personal' || typeof workspaceId !== 'string' ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(workspaceId) || (expectedId !== undefined && workspaceId !== expectedId))
    throw new Error('原个人工作台编号与当前 Agent 的连接不一致。');
  return {cookie, workspaceId};
}

export async function startTemporaryWorkbenchGateway({upstreamOrigin, operatorToken, expectedWorkspaceId,
  ticketTtlMs = 60_000, sessionTtlMs = 30 * 60_000, now = Date.now}) {
  if (!validTicketTtl(ticketTtlMs) ||
      !Number.isInteger(sessionTtlMs) || sessionTtlMs <= 0 || sessionTtlMs > 30 * 60_000)
    throw new Error('临时访问有效期超出范围。');
  const {cookie, workspaceId} = await authenticate(upstreamOrigin, operatorToken, expectedWorkspaceId);
  const probe = {path:'/.well-known/timeagent/' + secret(), expected:secret()};
  const tickets = new Map(), sessions = new Map();
  const lifetime = new AbortController();
  let origin, host, closing;

  function clearExpired(entries, time) {
    for (const [key, expiry] of entries) if (expiry <= time) entries.delete(key);
  }
  function redeem(res, ticket) {
    const key = validSecret(ticket) && digest(ticket);
    const expiry = tickets.get(key);
    tickets.delete(key);
    const time = now();
    if (!expiry || expiry <= time)
      return json(res,401,{error:'打开链接已失效。请让 Agent 重新打开工作台。'});
    clearExpired(sessions, time);
    if (sessions.size >= 32) sessions.delete(sessions.keys().next().value);
    const session = secret();
    sessions.set(digest(session), time + sessionTtlMs);
    res.setHeader('Set-Cookie', cookieName + '=' + session +
      '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + Math.ceil(sessionTtlMs / 1000));
    return json(res,200,{ok:true});
  }
  function loggedIn(req) {
    const pair = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='));
    const session = pair?.slice(cookieName.length + 1);
    return validSecret(session) && sessions.get(digest(session)) > now();
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if (!origin || req.headers.host !== host ||
          (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') ||
          (req.headers.origin && req.headers.origin !== origin) ||
          (req.headers['sec-fetch-site'] === 'cross-site' && !isWorkbenchNavigation(req)) ||
          (req.method === 'POST' && req.headers.origin !== origin))
        return json(res,403,{error:'请使用 Agent 提供的 HTTPS 工作台链接。'});
      const url = URL.parse(req.url, origin);
      if (!url || url.origin !== origin || !req.url.startsWith('/') || url.searchParams.has('connect'))
        return json(res,404,{error:'工作台入口不存在。'});
      const path = url.pathname;
      if (req.method === 'GET' && req.url === probe.path) {
        res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
        return res.end(probe.expected);
      }
      if (!path.startsWith('/api/')) {
        // Never package repository files on an anonymous request to a temporary personal workspace.
        if (!path.startsWith('/source') && !path.startsWith('/downloads/') &&
            await serveTimeAgentAsset(req,res,path,'personal',{temporary:true})) return;
        return json(res,404,{error:'工作台入口不存在。'});
      }
      const isRedeem = req.method === 'POST' && path === redeemPath;
      if (url.search || (!isRedeem && !isWorkbenchDataRoute(req.method,path)))
        return json(res,404,{error:'临时入口仅提供网页工作台。'});
      if (!isRedeem && !loggedIn(req)) return json(res,401,{error:'请让 Agent 重新打开工作台。'});
      let body;
      if (req.method === 'POST') {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
          return json(res,415,{error:'请求需使用 application/json。'});
        body = await readBody(req, isRedeem ? 1024 : 4 * 1024 * 1024);
        if (!body) return json(res,413,{error:'请求过大。'});
        if (isRedeem) {
          let input;
          try { input = JSON.parse(body); } catch { return json(res,400,{error:'请求格式错误。'}); }
          return redeem(res,input?.ticket);
        }
      }
      // Construct a new request with the gateway's own credentials. Forward neither browser
      // credentials nor edge-provided forwarding headers to the deployment's private service.
      const response = await fetch(new URL(path,upstreamOrigin), {method:req.method, redirect:'error', body,
        signal:AbortSignal.any([lifetime.signal,AbortSignal.timeout(90_000)]),
        headers:{Cookie:cookie, ...(body && {'Content-Type':'application/json'})}});
      res.writeHead(response.status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      if (response.body) await pipeline(response.body,res);
      else res.end();
    } catch {
      if (!res.headersSent && !res.destroyed) json(res,502,{error:'原个人工作台暂时无法访问。'});
      else res.destroy();
    }
  });
  server.requestTimeout = 30_000;
  server.listen(0,'127.0.0.1');
  await once(server,'listening');

  return {
    origin:'http://127.0.0.1:' + server.address().port, workspaceId, probe,
    activate(value) {
      if (closing || origin) throw new Error('临时工作台入口已关闭或已绑定。');
      const canonical = parsePublicOrigin(value);
      if (!canonical) throw new Error('缺少临时 HTTPS 地址。');
      origin = canonical;
      host = new URL(origin).host;
    },
    issueLink(page = 'home', ttlMs = ticketTtlMs) {
      if (closing || !origin || !['home','calendar'].includes(page)) throw new Error('临时工作台入口尚未就绪。');
      if (!validTicketTtl(ttlMs)) throw new Error('临时登录链接有效期超出范围。');
      const time = now();
      clearExpired(tickets,time);
      if (tickets.size >= 32) throw new Error('待打开的链接较多，请稍后再试。');
      const ticket = secret(), expiry = time + ttlMs;
      tickets.set(digest(ticket),expiry);
      return {url:origin + '/#open-' + (page === 'calendar' ? 'calendar' : 'workbench') + '=' + ticket,
        linkExpiresAt:new Date(expiry).toISOString()};
    },
    close() {
      if (!closing) {
        lifetime.abort();
        sessions.clear();
        tickets.clear();
        origin = undefined;
        closing = new Promise(resolve => server.close(resolve));
        server.closeAllConnections();
      }
      return closing;
    },
  };
}
