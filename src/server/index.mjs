import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ZONE as timeAgentZone } from '../shared/timeagent-model.mjs';
import { applyIntake, deleteAcademic, recordAcademic, saveAcademic } from './academic.mjs';
import { createAgent, decideApproval, stageApproval, undoActivity } from './agent.mjs';
import { createDemoApplication } from './demo.mjs';
import { isPublicWorkbenchHost, isTrustedHttpsProxy, isTrustedWorkbenchPeer, isWorkbenchNavigation, parsePublicOrigin, parseTrustedProxyIp, requestOriginAllowed } from './request-origin.mjs';
import { calendarForRemoval, calendarRevision, configuredCalendars, normalizeCalendarEvent, publishCalendarPlanTool, publishCourseCalendarTool, selectCalendar } from './calendar-planning.mjs';
import { callIntegration, getIntegrations } from './integrations.mjs';
import { createManagedIntegrationRoutes, isManagedOAuthCallback } from './onboarding-integrations.mjs';
import { createIcloudBrowserSetup, serveCalendarSetupAsset } from './icloud-browser-onboarding.mjs';
import { isIcloudEventWrite } from './icloud-event-approval.mjs';
import { makeBriefing, processDueJobs } from './proactive.mjs';
import { createSkillApi } from './skill-api.mjs';
import { createWorkbenchLinks } from './workbench-links.mjs';
import { readTimeAgent, runWorkspaceTool, recordExternalCall } from './timeagent-service.mjs';
import { archiveDownload, serveTimeAgentAsset } from './timeagent-site.mjs';
import { isWorkbenchDataRoute } from './workbench-browser-routes.mjs';
import { workbenchApprovals, workbenchIntegrations, workbenchOverview } from './workbench-approvals.mjs';
import { createWorkspaceAssistant } from './timeagent-assistant.mjs';
import { externalPlanning } from './external-planning.mjs';
import { runAppAction, workbenchAppTools } from './workbench-app-actions.mjs';
import { setSkillEnabled, skillDownload, skillListings } from './skill-catalog.mjs';
import { addNotice, asInstant, calendarRange, cleanText, createStore, editMemory, executeLocal, findItem, localDay,
  normalizeEvent, planningHorizonDays, publicState, rebuildPlan, recordActivity, removeMemory, removeWorkspaceItem,
  RequestError, setLearningStrategy, shiftDay, simWorkspace, updateProfile, workspaceLoad } from './workspace.mjs';

const root = new URL('../../', import.meta.url);
const hostedWorkbenchRoutes = new Set([
  'POST /api/workbench/session',
  'POST /api/workbench/calendar-launch/redeem',
]);
const mimeTypes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/orbit.webp', ['orbit.webp', 'image/webp']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/examples/course-schedule.pdf', ['examples/course-schedule.pdf', 'application/pdf']],
]);

const academicRoutes = { terms: 'terms', courses: 'courses', 'course-exceptions': 'courseExceptions', 'recurring-events': 'recurringEvents' };

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function jsonBody(req, limit = 65536) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new RequestError('请求需使用 application/json。', 415);
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new RequestError('请求过大。', 413);
    }
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new RequestError('请求 JSON 无效。'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('请求需为 JSON 对象。');
  return body;
}

function tokenMatches(expected, raw) {
  if (!expected || typeof raw !== 'string' || !raw.startsWith('Bearer ')) return false;
  const fingerprint = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(fingerprint(expected), fingerprint(raw.slice(7)));
}

function resetInterruptedOperations(state) {
  for (const item of state.approvals) {
    if (item.status !== 'executing') continue;
    item.status = 'uncertain';
    addNotice(state, 'risk', '需要核对第三方操作', `服务重启时「${item.title}」正在执行，请核对第三方结果后再决定是否重试。`);
  }
  for (const activity of state.activity) {
    if (activity.status !== 'executing' && activity.status !== 'undoing') continue;
    activity.status = 'uncertain';
    activity.detail = '服务重启中断了结果确认，请核对第三方实际状态。';
  }
}

function saveDirect(state, name, args) {
  const result = executeLocal(state, name, args);
  recordActivity(state, result.title, '通过工作台修改。', { undo: result.undo });
  processDueJobs(state);
}

function editEvent(state, id, body) {
  const previous = findItem(state.events, id, '日程');
  if (previous.source !== 'local' && previous.source !== 'demo') throw new RequestError('此日程需要在来源应用中修改。', 409);
  const normalized = normalizeEvent(state, { ...previous, ...body });
  const updated = { ...normalized, id, source: previous.source };
  state.events = state.events.map(event => event.id === id ? updated : event);
  rebuildPlan(state);
  recordActivity(state, `调整日程「${updated.title}」`, `已重排专注计划，调整 ${state.plan.changes.length} 项安排。`, {
    undo: { kind: 'local', action: 'restore', collection: 'events', expected: updated, previous },
  });
  processDueJobs(state);
}

function applyWebhook(store, input) {
  const id = `webhook:${cleanText(input.id, '事件 ID', 200)}`;
  const action = input.action ?? 'upsert';
  if (!['upsert', 'delete'].includes(action)) throw new RequestError('事件操作应为 upsert 或 delete。');
  store.mutate(state => {
    const previous = state.events.find(event => event.id === id);
    if (action === 'delete' && !previous) return;
    const next = action === 'upsert' ? { ...normalizeEvent(state, input), id, source: 'webhook' } : null;
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    state.events = state.events.filter(event => event.id !== id);
    if (next) state.events.push(next);
    rebuildPlan(state);
    const title = `事件触发 · ${next ? '接收日程' : '移除日程'}`;
    const detail = `「${next?.title ?? previous.title}」已更新，调整 ${state.plan.changes.length} 项专注安排。`;
    addNotice(state, 'plan', title, detail);
    recordActivity(state, title, detail, { kind: 'plan' });
    processDueJobs(state);
  });
}

async function readCalendarWindow(provider, { start, end, zone, env, call }, collected, selectedId) {
  const visited = new Set();
  let pageToken;
  let calendarId = selectedId;
  let calendarName;
  let canWrite;
  do {
    if (pageToken && (visited.has(pageToken) || visited.size >= 25)) throw new Error('日历分页超出可处理范围，请缩小日历范围。');
    if (pageToken) visited.add(pageToken);
    const { data } = await call(provider.list, { start, end, ...(selectedId && { calendarId: selectedId }),
      ...(pageToken && { pageToken }), ...(provider.id === 'icloud-calendar' && { timeZone: zone }) }, { env });
    if (!data?.calendarId || (calendarId && calendarId !== data.calendarId)) throw new Error(`同步时${provider.name}的日历标识无效。`);
    calendarId = data.calendarId;
    calendarName ??= data.calendarName;
    canWrite ??= data.canWrite;
    for (const item of data.items) {
      const event = normalizeCalendarEvent(provider, item, calendarId, item.allDay ? (data.timeZone || zone) : zone);
      if (event) {
        if (calendarName) event.calendarName = calendarName;
        collected.set(event.id, event);
      }
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return { calendarId, name: calendarName, canWrite };
}

async function readCalendarSnapshot(provider, context, collected, allIcloudCalendars) {
  if (!allIcloudCalendars) {
    return readCalendarWindow(provider, context, collected);
  }
  const { data } = await context.call('icloud_calendar_discover', {}, { env: context.env });
  if (!Array.isArray(data?.calendars) || data.calendars.some(calendar => typeof calendar?.id !== 'string' || !calendar.id || calendar.id === '*')) {
    throw new Error('iCloud 未返回有效的日历清单。');
  }
  if (!data.calendars.length) throw new Error('未发现可同步的 iCloud 日历。');
  const available = new Map(data.calendars.map(calendar => [calendar.id, calendar]));
  const calendars = [];
  for (const calendar of available.values()) {
    const listed = await readCalendarWindow(provider, context, collected, calendar.id);
    calendars.push({ calendarId: calendar.id, name: listed.name || calendar.name });
  }
  return { calendarId: '*', name: '全部 iCloud 日历', canWrite: false, calendarsSynced: calendars.length, calendars };
}

function planningWindow(now, zone) {
  const today = localDay(now, zone);
  return {
    start: asInstant(today, zone, '同步起始日期'),
    end: asInstant(shiftDay(today, planningHorizonDays + 1), zone, '同步结束日期'),
  };
}

function createCalendarSync(store, env, call) {
  const active = new Map();
  async function run(provider, automatic) {
    const today = localDay(new Date(), store.get().profile.timeZone);
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const state = store.get();
        const zone = state.profile.timeZone;
        const revision = calendarRevision(state, provider);
        const now = new Date();
        const allIcloudCalendars = provider.id === 'icloud-calendar' && provider.setting(env) === '*';
        let { start, end } = planningWindow(now, zone);
        if (allIcloudCalendars && zone !== timeAgentZone) {
          const campus = planningWindow(now, timeAgentZone);
          if (campus.start < start) start = campus.start;
          if (campus.end > end) end = campus.end;
        }
        const collected = new Map();
        const snapshot = await readCalendarSnapshot(provider, { start, end, zone, env, call }, collected, allIcloudCalendars);

        const synchronized = store.mutate(latest => {
          if (latest.profile.timeZone !== zone || calendarRevision(latest, provider) !== revision) return null;
          const old = latest.events.filter(event => event.source === provider.id);
          const items = [...collected.values()].sort((a, b) => a.id.localeCompare(b.id));
          old.sort((a, b) => a.id.localeCompare(b.id));
          latest.jobs.calendarSources ??= {};
          latest.jobs.calendarSources[provider.id] = { ...snapshot, setting: provider.setting(env),
            start, end, syncedAt: new Date().toISOString() };
          const changed = JSON.stringify(old) !== JSON.stringify(items);
          if (changed) {
            latest.events = [...latest.events.filter(event => event.source !== provider.id), ...items];
            rebuildPlan(latest);
            if (latest.plan.changes.length || latest.plan.conflicts.length) {
              addNotice(latest, 'plan', `${provider.name}变动已应用`, `已根据同步结果调整 ${latest.plan.changes.length} 项专注安排。`);
            }
          }
          if (changed || !automatic) recordActivity(latest, `同步 ${provider.name}`, `已读取 ${items.length} 项日程并更新规划。`, { kind: 'tool' });
          processDueJobs(latest);
          return { provider: provider.id, calendarId: snapshot.calendarId, ...(snapshot.name && { calendarName: snapshot.name }),
            ...(snapshot.calendarsSynced !== undefined && { calendarsSynced: snapshot.calendarsSynced, start, end }),
            eventsSynced: items.length, plannedAt: latest.plannedAt };
        });
        if (synchronized) return synchronized;
      }
      throw new RequestError('同步期间时区或日历发生变化，请重新同步。', 409);
    } catch (error) {
      const detail = String(error.message).slice(0, 350);
      store.mutate(latest => {
        const key = `calendar-sync:${provider.id}:${today}:${detail}`;
        if (!automatic || addNotice(latest, 'risk', `${provider.name}同步失败`, detail, key)) {
          recordActivity(latest, `同步 ${provider.name}`, detail, { kind: 'tool', status: 'failed' });
        }
      });
      throw error instanceof RequestError ? error : new RequestError(detail, 502);
    }
  }
  return (provider, automatic = false) => {
    if (!active.has(provider.id)) active.set(provider.id, run(provider, automatic).finally(() => active.delete(provider.id)));
    const pending = active.get(provider.id);
    return automatic ? pending.catch(() => undefined) : pending;
  };
}

export function createApplication({ env = process.env, file = env.AGENT_DB_FILE || fileURLToPath(new URL('data/workspace.sqlite', root)),
  call = callIntegration, callUndo, startJobs = true, syncOnStart = true, mode = 'local', publicOrigin, localWorkbenchOrigin, onboardingIntegrations, operatorSession } = {}) {
  publicOrigin = parsePublicOrigin(publicOrigin);
  if (onboardingIntegrations?.calendarBindings && !env.AGENT_MANAGED_CALENDAR_BINDINGS) {
    env = { ...env, AGENT_MANAGED_CALENDAR_BINDINGS: onboardingIntegrations.calendarBindings };
  }
  if (publicOrigin && mode === 'local') throw new Error('对外开放工作台需要 personal 或 demo 模式。');
  const trustedProxyIp = publicOrigin && mode === 'personal' ? parseTrustedProxyIp(env.AGENT_TRUSTED_PROXY_IP) : undefined;
  const store = createStore(file, env);
  const workspaceAssistant = createWorkspaceAssistant({env,mode,store,publicOrigin});
  const syncCalendar = createCalendarSync(store, env, call);
  const managed = mode === 'personal' && onboardingIntegrations ? createManagedIntegrationRoutes(onboardingIntegrations) : null;
  const calendarSetup = managed && onboardingIntegrations.saveIcloud && onboardingIntegrations.loadIcloud
    ? createIcloudBrowserSetup(onboardingIntegrations) : null;
  let skillApi, workbenchLinks;
  try { skillApi = createSkillApi(store, env, { call, requireOperator: mode === 'personal', operatorSession,
    openWorkbenchLink: mode === 'personal' ? args => workbenchLinks.open(args) : undefined,
    workbenchUrl: mode === 'personal' && publicOrigin ? publicOrigin + '/#home' : undefined,
    syncCalendar: providerId => syncCalendar(selectCalendar(env, providerId)),
    refreshAfterCalendarWrite: name => refreshAfterCalendarWrite(name) }); }
  catch (error) { store.close(); throw error; }
  const integrationStatus = () => getIntegrations(env);
  const canChooseCalendar = typeof onboardingIntegrations?.rememberCalendarDefault === 'function';
  const calendarBindings = onboardingIntegrations?.calendarBindings || {};
  const overviewFor = workspace => ({
    ...workbenchOverview(workspace, integrationStatus()),
    ...(env.AGENT_DEFAULT_CALENDAR_PROVIDER === 'local' && {localCalendarSelected: true}),
  });
  const agent = createAgent(store, env, { call });
  const refreshAfterCalendarWrite = (toolName) => {
    const provider = toolName === 'google_calendar_create' ? selectCalendar(env, 'google-calendar')
      : isIcloudEventWrite(toolName) || toolName === 'icloud_calendar_restore_event' ? selectCalendar(env, 'icloud-calendar') : calendarForRemoval(toolName);
    if (provider) void syncCalendar(provider, true);
  };
  const getState = () => ({ ...publicState(store.get(), integrationStatus(), agent.status), mode });
  const jobs = new Set();
  let pendingActions = 0;
  store.mutate(state => {
    resetInterruptedOperations(state);
    if (startJobs) processDueJobs(state);
  });

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const callback = Boolean(managed && isManagedOAuthCallback(req));
      const external = isPublicWorkbenchHost(req, publicOrigin);
      const allowCrossSite = callback || (mode === 'personal' && isWorkbenchNavigation(req));
      if (!requestOriginAllowed(req, server.address()?.port ?? req.socket.localPort, publicOrigin, { allowCrossSite })) throw new RequestError('此请求来源不可用。', 403);
      if (mode === 'personal' && publicOrigin) {
        const trusted = external ? isTrustedHttpsProxy(req, trustedProxyIp) :
          isTrustedWorkbenchPeer(req, trustedProxyIp) && !Object.keys(req.headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-'));
        if (!trusted) throw new RequestError('请通过配置的 HTTPS 工作台地址或本机服务访问。', 403);
      }
      const origin = external ? publicOrigin : new URL(`http://${req.headers.host}`).origin;
      const url = new URL(req.url, origin);
      if (url.origin !== origin) throw new RequestError('工作台请求地址与当前来源不符。', 403);
      if (external) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      const { pathname: path } = url;
      // FullCalendar embeds its icon font in its locally distributed standard bundle.
      const embeddedFont = (path === '/' && !url.searchParams.has('connect')) || path === '/index.html';
      res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'${embeddedFont ? ' data:' : ''}; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
      const method = req.method;
      const privateSite = mode === 'personal' && external;
      if (privateSite && !hostedWorkbenchRoutes.has(method + ' ' + path) && !isWorkbenchDataRoute(method, path)) {
        if (!url.searchParams.has('connect') && await serveTimeAgentAsset(req, res, path, mode)) return;
        throw new RequestError('此入口仅提供个人网页工作台。请在原服务的本机入口使用其他管理功能。', 404);
      }
      if (callback) return await managed.handleCallback(req, res, url);
      if (calendarSetup && path.startsWith('/calendar-connect/') && await serveCalendarSetupAsset(req, res, path)) return;
      if (path.startsWith('/api/onboarding/calendar/icloud/')) {
        if (!calendarSetup) throw new RequestError('请从本机个人工作台打开日历连接。', 404);
        const allowed = skillApi.operatorAuthorized(req.headers.cookie) || onboardingIntegrations.calendarBrowserSessions?.allows(req);
        if (!allowed) throw new RequestError('请从 Agent 重新打开连接页，或先解锁个人工作台。', 401);
        const action = path.slice('/api/onboarding/calendar/icloud/'.length);
        if (method === 'GET' && action === 'status') return json(res, 200, await calendarSetup.status(req));
        if (method === 'POST' && ['discover', 'select'].includes(action))
          return json(res, 200, await calendarSetup.submit(action, req, res, await jsonBody(req, 4096)));
        throw new RequestError('找不到此日历连接操作。', 404);
      }
      const classic = path === '/classic' || path === '/classic/' || (path === '/' && url.searchParams.has('connect'));
      if (!classic && await serveTimeAgentAsset(req, res, path, mode)) return;
      const asset = mimeTypes.get(classic ? '/' : path.startsWith('/classic/') ? path.slice(8) : path);
      if (asset && (method === 'GET' || method === 'HEAD')) {
        const [filename, type] = asset;
        const data = await readFile(new URL(`public/${filename}`, root)).catch(error => {
          if (error.code === 'ENOENT') throw new RequestError('文件不存在。', 404);
          throw error;
        });
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        const body = classic ? data.toString().replaceAll('href="/styles.css"', 'href="/classic/styles.css"').replaceAll('src="/app.js"', 'src="/classic/app.js"') : data;
        return res.end(method === 'GET' ? body : undefined);
      }
      if (path === '/api/skill/v1') {
        if (!skillApi.enabled || method !== 'POST') throw new RequestError('Skill 接口未启用。', 404);
        const client = skillApi.auth(req.headers.authorization);
        let input;
        try { input = await jsonBody(req, 12 * 1024 * 1024); }
        catch (error) { recordExternalCall(store, client.id, 'invalid_request', {}, { error: error.message }, 'error'); throw error; }
        return json(res, 200, await skillApi.invoke(client, input));
      }
      if (path === '/api/workbench/session' && method === 'POST' && skillApi.requiresOperator) {
        const { token } = await jsonBody(req);
        res.setHeader('Set-Cookie', skillApi.unlock(token) + (external ? '; Secure' : ''));
        return json(res, 200, { ok: true });
      }
      if (mode === 'personal' && path === '/api/workbench/calendar-launch/redeem' && method === 'POST') {
        const { ticket } = await jsonBody(req, 1024);
        res.setHeader('Set-Cookie', skillApi.redeemCalendarLaunch(ticket) + (external ? '; Secure' : ''));
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && path === '/api/events/webhook') {
        if (!tokenMatches(env.AGENT_WEBHOOK_TOKEN, req.headers.authorization)) throw new RequestError('事件凭据无效。', 401);
        applyWebhook(store, await jsonBody(req));
        return json(res, 200, { ok: true });
      }
      if (path.startsWith('/api/') && skillApi.requiresOperator && !skillApi.operatorAuthorized(req.headers.cookie)) {
        return json(res, 401, { error: '请输入工作台凭据。', code: 'WORKBENCH_AUTH_REQUIRED' });
      }
      if (mode === 'personal' && path === '/api/workbench/calendar-launch' && method === 'POST') {
        return json(res, 200, { ticket: skillApi.issueCalendarLaunch(), workspaceId: store.get().workspaceId, homeLaunch: true });
      }
      if (path.startsWith('/api/timeagent/assistant/') && ['personal','demo'].includes(mode)) {
        if (method === 'GET' && path.endsWith('/assistant/status')) return json(res,200,await workspaceAssistant.status(req));
        if (method === 'POST' && path.endsWith('/assistant/run')) return json(res,200,await workspaceAssistant.run(req,await jsonBody(req,6000)));
        if (method === 'POST' && path.endsWith('/assistant/confirm')) return json(res,200,workspaceAssistant.confirm(await jsonBody(req,512)));
        throw new RequestError('工作台助理接口不存在。',404);
      }
      if (path.startsWith('/api/timeagent/')) {
        if (!skillApi.requiresOperator || mode === 'demo') throw new RequestError('请连接本机 TimeSkill 个人工作台。', 404);
        const localPersonal = mode === 'personal' && !external && isTrustedWorkbenchPeer(req);
        if (localPersonal && method === 'POST' && path === '/api/timeagent/calendar-default') {
          if (!canChooseCalendar) throw new RequestError('此服务由手动配置管理默认日历。', 409);
          const {provider, defaultBinding, workspaceId} = await jsonBody(req, 1024);
          if (workspaceId !== undefined && workspaceId !== store.get().workspaceId)
            throw new RequestError('当前工作区已变化，请刷新后重新选择。',409);
          if (!['local', 'icloud-calendar', 'google-calendar'].includes(provider)) throw new RequestError('请选择有效的日历来源。');
          if (provider !== 'local' && (!defaultBinding || defaultBinding !== calendarBindings[provider]
              || !integrationStatus().some(item => item.id === provider && item.configured))) {
            throw new RequestError('日历连接已变化，请刷新应用连接后重新选择。', 409);
          }
          await onboardingIntegrations.rememberCalendarDefault({provider: provider.split('-')[0], revision: defaultBinding});
          managed.reloadAfter(res);
          return json(res, 200, {calendarDefault: {canChoose: true, provider}});
        }
        if (localPersonal && path === '/api/timeagent/external-planning' && method === 'POST')
          return json(res, 200, await externalPlanning(store, env, call, await jsonBody(req, 8192), refreshAfterCalendarWrite));
        if (localPersonal && path === '/api/timeagent/app-action' && method === 'POST')
          return json(res, 200, await runAppAction(store, env, call, await jsonBody(req, 96 * 1024)));
        if (localPersonal && method === 'GET') {
          if (path === '/api/timeagent/overview') return json(res, 200, overviewFor(store.get()));
          if (path === '/api/timeagent/approvals') return json(res, 200, workbenchApprovals(store.get(), integrationStatus()));
          if (path === '/api/timeagent/integrations') {
            const workspace = store.get();
            const integrations = workbenchIntegrations(workspace, integrationStatus())
              .map(item => ({ ...item, tools: workbenchAppTools(workspace,item,env),
                ...(canChooseCalendar && item.configured && calendarBindings[item.id] && {defaultBinding: calendarBindings[item.id]}) }));
            const googleCalendarConfigured = integrations.some(item => item.id === 'google-calendar' && item.configured);
            const preferred = env.AGENT_DEFAULT_CALENDAR_PROVIDER;
            const provider = preferred === 'local' || integrations.some(item => item.id === preferred && item.configured && ['icloud-calendar','google-calendar'].includes(item.id))
              ? preferred : null;
            return json(res, 200, {integrations, providers: managed ? await managed.describe(origin, {googleCalendarConfigured}) : [],
              icloudSetup: Boolean(calendarSetup), managed: Boolean(managed), calendarDefault: {canChoose: canChooseCalendar, provider}});
          }
        }
        if (method === 'GET' && path === '/api/timeagent/state') {
          const workspace = store.get();
          return json(res, 200, {
            state: { ...readTimeAgent(workspace), workspaceId: workspace.workspaceId },
            mode: 'personal', connections: skillApi.connections(),
            ...(localPersonal && url.searchParams.get('overview') === '1' && {overview: overviewFor(workspace)}),
          });
        }
        if (method === 'POST' && path === '/api/timeagent/tool') {
          const input = await jsonBody(req, 4 * 1024 * 1024);
          const { state, result } = runWorkspaceTool(store, input, '个人工作台');
          return json(res, 200, { state, result });
        }
        throw new RequestError('TimeSkill 接口不存在。', 404);
      }
      if (managed && method === 'GET' && path === '/api/onboarding/integrations') {
        return json(res, 200, { providers: await managed.describe(origin), ...(calendarSetup && { icloudSetup: true }) });
      }
      const appSetup = managed && method === 'POST' && /^\/api\/onboarding\/integrations\/([a-z-]+)$/.exec(path);
      if (appSetup) return json(res, 200, await managed.start(appSetup[1], await jsonBody(req, 32768), origin, res));
      if (method === 'GET' && path === '/api/state') return json(res, 200, getState());
      if (method === 'GET' && path === '/api/skills') return json(res, 200, { skills: skillListings(store.get()) });
      const skill = /^\/api\/skills\/([a-z-]+)(\/download)?$/.exec(path);
      if (method === 'GET' && skill?.[2]) {
        const archive = { timeskill: 'downloads/timeskill.zip', timeagent: 'downloads/timeagent-skill.zip' };
        const contents = Object.hasOwn(archive, skill[1]) ? await archiveDownload(archive[skill[1]]) : await skillDownload(skill[1]);
        if (!contents) throw new RequestError('找不到此技能。', 404);
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${skill[1]}.zip"` });
        return res.end(contents);
      }
      if (method === 'GET' && path === '/api/workload') return json(res, 200, workspaceLoad(store.get(), Number(url.searchParams.get('days') || 7)));
      if (method === 'GET' && path === '/api/calendar') {
        return json(res, 200, { events: calendarRange(store.get(), url.searchParams.get('startDate'), url.searchParams.get('endDate')) });
      }
      if (method === 'GET' && path === '/api/memories/export') return json(res, 200, { memories: store.get().memories });
      if (!path.startsWith('/api/') || !['POST', 'PATCH', 'DELETE'].includes(method)) throw new RequestError('接口不存在。', 404);
      const input = method === 'DELETE' && !req.headers['content-type'] ? {} : await jsonBody(req, path === '/api/intake/parse' ? 12 * 1024 * 1024 : undefined);
      const direct = {
        '/api/tasks': 'create_task', '/api/events': 'create_event', '/api/goals': 'create_goal', '/api/memories': 'save_memory',
      };
      const item = /^\/api\/(tasks|events|memories|approvals|activity|notices)\/([\w-]+)(?:\/(read|undo))?$/.exec(path);
      const academic = /^\/api\/(terms|courses|course-exceptions|recurring-events)(?:\/([\w-]+))?$/.exec(path);
      if (method === 'POST' && Object.hasOwn(direct, path)) {
        store.mutate(state => { saveDirect(state, direct[path], input); });
      } else if (method === 'PATCH' && skill && !skill[2]) {
        const result = store.mutate(state => setSkillEnabled(state, skill[1], input.enabled));
        if (!result) throw new RequestError('技能或启停参数无效。');
        return json(res, 200, { skills: skillListings(store.get()) });
      } else if (method === 'PATCH' && /^\/api\/learning\/[^/]+$/.test(path)) {
        const category = decodeURIComponent(path.split('/').at(-1));
        store.mutate(state => { setLearningStrategy(state, category, input.enabled); });
      } else if (method === 'POST' && path === '/api/chat') {
        pendingActions++;
        try { await agent.chat(input.message); } finally { pendingActions--; }
      } else if (method === 'POST' && path === '/api/demo/reset' && mode === 'demo') {
        if (pendingActions) throw new RequestError('请等待当前处理结束再重置。', 409);
        store.reset();
        store.mutate(processDueJobs);
      } else if (method === 'POST' && path === '/api/intake/parse') {
        pendingActions++;
        try {
          const { parseIntake } = await import('./intake.mjs');
          return json(res, 200, await parseIntake(input, { env, timeZone: store.get().profile.timeZone }));
        } finally { pendingActions--; }
      } else if (method === 'POST' && path === '/api/intake/apply') {
        const { imported, skipped } = store.mutate(state => { const applied = applyIntake(state, input); processDueJobs(state); return applied; });
        return json(res, 200, { state: getState(), imported, skipped });
      } else if (method === 'POST' && path === '/api/calendar/publish-courses') {
        const proposal = await stageApproval(store, publishCourseCalendarTool, input, env);
        return json(res, 200, { state: getState(), proposal });
      } else if (academic && ((method === 'POST' && !academic[2]) || (['PATCH', 'DELETE'].includes(method) && academic[2]))) {
        const collection = academicRoutes[academic[1]];
        store.mutate(state => {
          const result = method === 'DELETE' ? deleteAcademic(state, collection, academic[2]) : saveAcademic(state, collection, input, academic[2]);
          recordAcademic(state, result);
          processDueJobs(state);
        });
      } else if (method === 'POST' && path === '/api/plan/rebuild') {
        store.mutate(state => { rebuildPlan(state, { record: true }); processDueJobs(state); });
      } else if (method === 'POST' && path === '/api/simulate') return json(res, 200, simWorkspace(store.get(), input));
      else if (method === 'PATCH' && path === '/api/profile') {
        store.mutate(state => { updateProfile(state, input); processDueJobs(state); });
      } else if (method === 'POST' && path === '/api/briefing') {
        store.mutate(state => { makeBriefing(state, new Date(), { manual: true }); });
      } else if (method === 'POST' && /^\/api\/integrations\/(google-calendar|icloud-calendar)\/sync$/.test(path)) {
        await syncCalendar(selectCalendar(env, path.split('/')[3]));
      } else if (item) {
        const [, collection, id, action] = item;
        if (collection === 'tasks' && method === 'PATCH' && !action) store.mutate(state => { saveDirect(state, 'update_task', { ...input, taskId: id }); });
        else if (collection === 'events' && method === 'PATCH' && !action) store.mutate(state => { editEvent(state, id, input); });
        else if (['events', 'tasks'].includes(collection) && method === 'DELETE' && !action) store.mutate(state => { removeWorkspaceItem(state, collection, id); processDueJobs(state); });
        else if (collection === 'memories' && method === 'PATCH' && !action) store.mutate(state => { editMemory(state, id, input); });
        else if (collection === 'memories' && method === 'DELETE' && !action) store.mutate(state => { removeMemory(state, id); });
        else if (collection === 'approvals' && method === 'POST' && !action) {
          const workspace = store.get();
          const approval = findItem(workspace.approvals, id, '操作提案');
          if (input.decision === 'approve' && approval.status === 'pending' && [publishCalendarPlanTool.name, publishCourseCalendarTool.name].includes(approval.action.name)) {
            const destination = selectCalendar(env, approval.action.provider);
            const sources = configuredCalendars(env).filter(provider => provider.id === destination.id || workspace.jobs.calendarSources?.[provider.id]);
            await Promise.all(sources.map(provider => syncCalendar(provider)));
          }
          refreshAfterCalendarWrite(await decideApproval(store, id, input.decision, env, call));
        }
        else if (collection === 'activity' && method === 'POST' && action === 'undo') refreshAfterCalendarWrite(await undoActivity(store, id, env, callUndo));
        else if (collection === 'notices' && method === 'POST' && action === 'read') store.mutate(state => { findItem(state.notices, id, '通知').read = true; });
        else throw new RequestError('接口不存在。', 404);
      } else throw new RequestError('接口不存在。', 404);
      return json(res, 200, { state: getState() });
    } catch (error) {
      const status = error instanceof RequestError || (Number.isInteger(error.status) && error.status >= 400 && error.status <= 599) ? error.status : 500;
      if (status === 500) console.error('Unexpected application error:', error.name, error.message);
      if (!res.headersSent) json(res, status, { error: status !== 500 ? error.message : '服务暂时无法处理请求。' });
      else res.end();
    }
  });

  if (mode === 'personal') workbenchLinks = createWorkbenchLinks({
    getLocalOrigin() {
      if (localWorkbenchOrigin) return localWorkbenchOrigin;
      const address = server.address();
      if (!address?.port) throw new RequestError('个人服务尚未开始监听。', 503);
      const host = address.family === 'IPv6' ? '[::1]' : '127.0.0.1';
      return 'http://' + host + ':' + address.port;
    },
    workspaceId: store.get().workspaceId, publicOrigin, operatorToken: env.AGENT_WORKBENCH_TOKEN,
    issueTicket: options => skillApi.issueCalendarLaunch(options),
  });

  function schedule(task, ms) {
    const timer = setInterval(() => {
      Promise.resolve().then(task).catch(error => console.error('Background job failed:', error.message));
    }, ms);
    timer.unref();
    jobs.add(timer);
  }

  if (startJobs) {
    schedule(() => store.mutate(processDueJobs), 30000);
    const syncMinutes = Number(env.AGENT_CALENDAR_SYNC_MINUTES || 10);
    const calendars = configuredCalendars(env);
    if (Number.isFinite(syncMinutes) && syncMinutes >= 1 && calendars.length) {
      const syncConfigured = () => Promise.all(calendars.map(provider => syncCalendar(provider, true)));
      if (syncOnStart) server.once('listening', () => { void syncConfigured().catch(error => console.error('Calendar sync failed:', error.message)); });
      schedule(syncConfigured, syncMinutes * 60000);
    }
  }

  return { server, store, getState, async close() {
    calendarSetup?.close();
    for (const timer of jobs) clearInterval(timer);
    await workbenchLinks?.close();
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    store.close();
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.loadEnvFile(fileURLToPath(new URL('.env', root))); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const port = Number(process.env.PORT || 4310);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须在 1 至 65535 之间。');
  const mode = process.env.AGENT_MODE || 'demo';
  if (!['demo', 'personal'].includes(mode)) throw new Error('AGENT_MODE 需为 demo 或 personal。');
  const publicOrigin = parsePublicOrigin(process.env.AGENT_PUBLIC_ORIGIN);
  const env = mode === 'personal' ? { ...process.env, AGENT_SEED_DEMO: 'false' } : process.env;
  const application = mode === 'demo' ? createDemoApplication(createApplication, { env, publicOrigin })
    : createApplication({ env, mode, publicOrigin, file: env.AGENT_DB_FILE || fileURLToPath(new URL('data/lifepilot.sqlite', root)) });
  const host = process.env.AGENT_LISTEN_HOST || '127.0.0.1';
  application.server.listen(port, host, () => console.log(`TimeSkill 已启动 · http://${host}:${port} · ${mode}`));
}
