import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { requestOriginAllowed } from './request-origin.mjs';
export { requestOriginAllowed } from './request-origin.mjs';

const idleMs = 90 * 60_000;
const sessionLimit = 64;
const sessionCookie = 'lifepilot-demo';

export function createDemoApplication(createWorkspace, { env, publicOrigin } = {}) {
  const sessions = new Map();
  const demoEnv = { AGENT_MODE: 'demo', AGENT_SEED_DEMO: 'true', AGENT_TIME_ZONE: env.AGENT_TIME_ZONE, AGENT_CALENDAR_SYNC_MINUTES: '0', TIMEAGENT_WEB_AI:env.TIMEAGENT_WEB_AI };
  for (const key of ['BASE_URL', 'MODEL', 'API_KEY', 'DISABLE_THINKING']) {
    const source = key === 'MODEL' ? 'AGENT_DEMO_MODEL' : `AGENT_DEMO_MODEL_${key}`;
    const target = key === 'MODEL' ? 'AGENT_MODEL' : `AGENT_MODEL_${key}`;
    if (env[source]) demoEnv[target] = env[source];
  }
  function discard(id, session) {
    sessions.delete(id);
    void session.application.close().catch(() => {});
  }
  const timer = setInterval(() => {
    const cutoff = Date.now() - idleMs;
    for (const [id, session] of sessions) if (!session.active && session.touched < cutoff) discard(id, session);
  }, 60_000);
  timer.unref();
  const server = createServer((req, res) => {
    if (!requestOriginAllowed(req, server.address()?.port, publicOrigin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '此请求来源不可用。' }));
      return;
    }
    const list = (req.headers.cookie || '').split(';').map(cookie => cookie.trim());
    const id = list.find(cookie => cookie.startsWith(`${sessionCookie}=`))?.split('=')[1];
    let session = sessions.get(id);
    if (!session) {
      if (sessions.size >= sessionLimit) {
        const evictable = [...sessions.entries()].filter(([, candidate]) => !candidate.active).sort((a, b) => a[1].touched - b[1].touched)[0];
        if (evictable) discard(...evictable);
        else {
          res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '演示服务正在处理其他请求，请稍后重试。' }));
          return;
        }
      }
      const token = randomBytes(24).toString('base64url');
      session = { application: createWorkspace({ env: demoEnv, file: ':memory:', mode: 'demo', publicOrigin }), touched: Date.now(), active: 0 };
      sessions.set(token, session);
      const secure = publicOrigin?.startsWith('https:') && new URL(publicOrigin).host === req.headers.host;
      res.setHeader('Set-Cookie', `${sessionCookie}=${token}; HttpOnly; SameSite=Strict; Path=/${secure ? '; Secure' : ''}`);
    }
    session.active++;
    session.touched = Date.now();
    res.once('close', () => { session.active--; });
    session.application.server.emit('request', req, res);
  });
  return { server, async close() {
    clearInterval(timer);
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await Promise.all([...sessions.values()].map(session => session.application.close()));
    sessions.clear();
  } };
}
