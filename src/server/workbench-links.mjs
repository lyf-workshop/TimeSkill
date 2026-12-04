import { setTimeout as delay } from 'node:timers/promises';
import { startQuickTunnel } from '../../scripts/workbench-quick-tunnel.mjs';
import { maxWorkbenchLoginMinutes, startTemporaryWorkbenchGateway } from './temporary-workbench-gateway.mjs';
import { RequestError } from './workspace.mjs';

const lifetime = 30 * 60_000;

// The connector can register before the public DNS and edge route actually work.
// Check the gateway's random challenge without sending credentials or user data.
export async function verifyWorkbenchRoute(publicOrigin, probe, signal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
  const address = new URL(probe.path, publicOrigin);
  do {
    try {
      const response = await fetch(address, {
        redirect: 'error', cache: 'no-store',
        signal: AbortSignal.any([deadline, AbortSignal.timeout(4000)]),
      });
      if (response.ok && response.headers.get('content-type')?.startsWith('text/plain')) {
        if ((await response.text()) === probe.expected) return;
      } else await response.body?.cancel();
    } catch { /* Transient DNS and edge propagation failures can resolve during startup. */ }
    await delay(600, undefined, { signal: deadline }).catch(() => {});
  } while (!deadline.aborted);
  throw new RequestError('临时入口未通过公网连通测试。请稍后再说「打开我的工作台」，或使用已有的私人网络连接。', 503);
}

export function createWorkbenchLinks({ getLocalOrigin, publicOrigin, workspaceId, operatorToken, issueTicket,
  startGateway = startTemporaryWorkbenchGateway, startTunnel = startQuickTunnel, verifyRoute = verifyWorkbenchRoute,
  preparationWaitMs = 3000 }) {
  // A workspace owns its connectors. Never reuse one across different applications or owners.
  const stop = new AbortController();
  const sessions = new Set();
  let current;
  let pending;
  let failure;

  function dispose(session) {
    if (!session.closing) {
      if (current === session) current = undefined;
      clearTimeout(session.timer);
      session.closing = Promise.allSettled([session.gateway.close(), session.tunnel.close()])
        .finally(() => sessions.delete(session));
    }
    return session.closing;
  }

  async function launch() {
    const gateway = await startGateway({ upstreamOrigin: getLocalOrigin(), expectedWorkspaceId: workspaceId,
      operatorToken, sessionTtlMs: lifetime });
    let tunnel;
    try {
      stop.signal.throwIfAborted();
      tunnel = await startTunnel({ origin: gateway.origin, ttlMs: lifetime, signal: stop.signal });
      const ended = new AbortController();
      void tunnel.closed.then(() => ended.abort());
      const signal = AbortSignal.any([stop.signal, ended.signal]);
      gateway.activate(tunnel.publicOrigin);
      await verifyRoute(tunnel.publicOrigin, gateway.probe, signal);
      signal.throwIfAborted();
      const session = { gateway, tunnel, expiresAt: tunnel.expiresAt };
      sessions.add(session);
      current = session;
      session.timer = setTimeout(() => void dispose(session), Math.max(0, Date.parse(session.expiresAt) - Date.now()));
      session.timer.unref();
      void tunnel.closed.then(() => dispose(session));
      return session;
    } catch (error) {
      await Promise.allSettled([gateway.close(), tunnel?.close()]);
      throw error;
    }
  }

  return {
    async open({ page = 'home', browserLocation = 'auto', loginMinutes = 1, approvalId, provider } = {}) {
      if (stop.signal.aborted) throw new RequestError('个人服务正在重启，请重新打开工作台。', 503);
      if (!['home', 'calendar', 'approvals', 'connections'].includes(page) || !['auto', 'same-device', 'remote'].includes(browserLocation))
        throw new RequestError('无法识别工作台页面或浏览器位置。');
      const management = page === 'approvals' || page === 'connections';
      if (management && browserLocation !== 'same-device')
        throw new RequestError('应用连接和待确认事项需要在部署设备上打开。请使用该设备的个人工作台。');
      if (approvalId !== undefined && (page !== 'approvals' || typeof approvalId !== 'string' || !/^[\w-]{1,80}$/.test(approvalId)) ||
          provider !== undefined && (page !== 'connections' || typeof provider !== 'string' || !/^[a-z][a-z-]{0,39}$/.test(provider)))
        throw new RequestError('工作台详情与目标页面不匹配。');
      if (!Number.isInteger(loginMinutes) || loginMinutes < 1 || loginMinutes > maxWorkbenchLoginMinutes)
        throw new RequestError(`登录链接有效期须为 1 至 ${maxWorkbenchLoginMinutes} 分钟的整数。`);
      const ticketLifetime = loginMinutes * 60_000;
      if (browserLocation === 'same-device' || publicOrigin) {
        const local = browserLocation === 'same-device';
        const url = new URL('/', local ? getLocalOrigin() : publicOrigin);
        const expiresAt = Date.now() + ticketLifetime;
        url.hash = (page === 'calendar' ? 'open-calendar=' : 'open-workbench=') + issueTicket({expiresAt});
        if (management) url.hash += '&view=' + page + (approvalId || provider ? '/' + (approvalId || provider) : '');
        return { url: url.href, workspaceId, access: local ? 'local' : 'hosted',
          linkExpiresAt: new Date(expiresAt).toISOString() };
      }
      if (!current || Date.parse(current.expiresAt) - Date.now() <= ticketLifetime) {
        if (failure && Date.now() < failure.until) throw failure.error;
        // Polling from the Skill keeps slow first-time downloads outside an MCP request's time budget.
        pending ??= launch().catch(cause => {
          const limited = cause?.code === 'WORKBENCH_TUNNEL_RATE_LIMIT';
          const retrySeconds = limited ? Math.max(1, Number(cause.retryAfterSeconds) || 60) : 15;
          const error = cause instanceof RequestError ? cause :
            new RequestError('未能启动临时工作台。' + (cause?.message || '请检查个人服务的网络后再试。'), limited ? 429 : 503);
          failure = { error, until: Date.now() + retrySeconds * 1000 };
          throw error;
        }).finally(() => { pending = undefined; });
        const ready = await Promise.race([pending, delay(preparationWaitMs, null, { ref: false })]);
        if (!ready) return { status: 'preparing', workspaceId, access: 'temporary', retryAfterSeconds: 2 };
      }
      if (!current || stop.signal.aborted) throw new RequestError('临时连接已结束，请重新打开工作台。', 503);
      if (Date.parse(current.expiresAt) - Date.now() < ticketLifetime)
        throw new RequestError('临时连接剩余时间过短，请重新打开工作台。', 503);
      return { ...current.gateway.issueLink(page, ticketLifetime), workspaceId, access: 'temporary', expiresAt: current.expiresAt };
    },
    async close() {
      stop.abort();
      await pending?.catch(() => {});
      await Promise.all([...sessions].map(dispose));
    },
  };
}
