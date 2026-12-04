import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import { approvalResult, decideApproval, getDelegatedTools, stageApproval } from './agent.mjs';
import { configuredCalendars, syncCalendarTool, syncGoogleCalendarTool } from './calendar-planning.mjs';
import { callIntegration } from './integrations.mjs';
import { icloudAccountId, icloudPreferenceTools, runIcloudPreference } from './icloud-preferences.mjs';
import { toolEnabled } from './skill-catalog.mjs';
import { maxWorkbenchLoginMinutes } from './temporary-workbench-gateway.mjs';
import { timeAgentDefinitions, runWorkspaceTool, recordExternalCall, agentSource } from './timeagent-service.mjs';
import { makeBriefing } from './proactive.mjs';
import { asInstant, calendarEventsForDisplay, localDay, recordActivity, RequestError, shiftDay, simWorkspace, workspaceLoad } from './workspace.mjs';

const clientPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const toolPattern = /^[a-zA-Z0-9_-]{1,64}$/;
const requestIdPattern = /^[a-zA-Z0-9_.:-]{1,100}$/;
const cookieName = 'banxing-workbench';
const categories = ['preference', 'habit', 'context', 'goal'];
const tokenIsValid = value => typeof value === 'string' && value.length >= 32 && value.length <= 512
  && /^[A-Za-z0-9._~+/-]+=*$/.test(value);
const fingerprint = value => createHash('sha256').update(value).digest();

const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const listSize = (maximum) => ({ type: 'integer', minimum: 1, maximum });
const date = { type: 'string', maxLength: 40, description: 'ISO 8601 日期或带偏移的日期时间。' };
const openWorkbenchTool = {
  name: 'open_workbench',
  description: '仅在工作区所有者在一对一私聊中要求打开个人工作台或网页日历时使用。返回可直接登录此工作区的一次性私密链接。浏览器位置不确定时用 auto，明确用户与服务同机时才用 same-device。返回 preparing 时按 retryAfterSeconds 等待并用相同参数继续调用，取得 url 后交给本人。',
  schema: object({
    page: { type: 'string', enum: ['home', 'calendar', 'approvals', 'connections'], default: 'home', description: '待确认事项与应用连接在部署设备上打开，使用 same-device。' },
    approvalId: { type:'string', pattern:'^[a-zA-Z0-9_-]{1,80}$', description:'打开本客户端发起的指定提案，配合 page=approvals。' },
    provider: { type:'string', enum:['icloud-calendar','google-calendar','feishu','google-tasks','gmail','notion','github','mcp'], description:'应用连接详情，配合 page=connections。' },
    browserLocation: { type: 'string', enum: ['auto', 'same-device', 'remote'], default: 'auto' },
    loginMinutes: { ...listSize(maxWorkbenchLoginMinutes), default: 1, description: '一次性链接首次打开的有效分钟数。用户希望有更多时间打开时可延长。' },
  }),
};
const autoTools = [
  { name: 'list_tools', description: '列出当前凭据可用的工具及其参数。', schema: object() },
  { name: 'get_proposal_status', description: '查询当前 Agent 提交的操作提案。', schema: object({
    approvalId: { type: 'string', minLength: 1, maxLength: 80 },
  }, ['approvalId']) },
];
const confirmIcloudTool = {
  name: 'confirm_icloud_event_proposal', write: true,
  description: '把提案的具体操作、日历、标题、起止时间展示给本人并询问。只有收到本人随后在聊天中的明确同意或拒绝，才能确认当前客户端提交的这一项普通 iCloud 日程提案。原始执行请求不代替这次答复。',
  schema: object({ approvalId: { type: 'string', minLength: 1, maxLength: 80 },
    decision: { type: 'string', enum: ['approve', 'reject'] } }, ['approvalId', 'decision']),
};
const localReads = [
  { name: 'get_agenda', description: '查询工作区日程、专注时间块和时区。', schema: object({
    startDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: '按用户时区的 YYYY-MM-DD，默认为今天。' }, days: listSize(14),
  }) },
  { name: 'list_tasks', description: '查询任务及关联目标。默认返回待办。', schema: object({
    status: { type: 'string', enum: ['todo', 'done', 'all'] }, limit: listSize(100),
  }) },
  { name: 'list_goals', description: '读取长期目标与关联任务进展。', schema: object({ limit: listSize(60) }) },
  { name: 'list_memories', description: '读取当前授权用户的长期记忆。', schema: object({
    category: { type: 'string', enum: categories }, limit: listSize(50),
  }) },
  { name: 'get_briefing', description: '查询今日简报。', schema: object() },
  { name: 'get_timetable', description: '读取学期、课程、调课和重复日程。', schema: object() },
  { name: 'list_notices', description: '读取后台提醒、风险与简报。', schema: object({ limit: listSize(100) }) },
  { name: 'get_learning', description: '读取实际耗时学习的样本和策略变化。', schema: object({ limit: listSize(60) }) },
  { name: 'get_workload', description: '计算未来最多 31 天的可用容量、待办负载和风险。', schema: object({ days: listSize(31) }) },
  { name: 'parse_intake', description: '从 PDF、图片或文本提取需要核对的课程与通知。', schema: object({
    kind: { type: 'string', enum: ['auto', 'schedule', 'notice'] }, text: { type: 'string', maxLength: 60000 },
    file: object({ name: { type: 'string', maxLength: 220 }, mimeType: { type: 'string', maxLength: 80 }, dataBase64: { type: 'string', maxLength: 11184816 } }, ['name', 'mimeType', 'dataBase64']),
  }) },
  { name: 'get_plan', description: '查询专注计划、冲突和剩余排程用时。', schema: object({ limit: listSize(100) }) },
  { name: 'simulate_change', description: '比较临时日程或任务时长、优先级、截止日期变动前后的计划和目标风险。', schema: object({
    title: { type: 'string', maxLength: 240 }, start: date, end: date,
    taskId: { type: 'string', minLength: 1, maxLength: 80 }, dueAt: { anyOf: [date, { type: 'null' }] },
    priority: { type: 'string', enum: ['low', 'medium', 'high'] }, estimateMinutes: { type: 'integer', minimum: 5, maximum: 10080 },
    newTask: object({ title: { type: 'string', maxLength: 240 }, dueAt: date, priority: { type: 'string', enum: ['low', 'medium', 'high'] },
      estimateMinutes: { type: 'integer', minimum: 5, maximum: 10080 }, goalId: { type: 'string', maxLength: 80 } }, ['title']),
  }) },
];

function configFor(env, requireOperator) {
  const raw = env.AGENT_SKILL_CLIENTS?.trim();
  let entries;
  try { entries = raw ? JSON.parse(raw) : []; } catch { throw new Error('AGENT_SKILL_CLIENTS 需为 JSON 数组。'); }
  if (!Array.isArray(entries) || entries.length > 50) throw new Error('AGENT_SKILL_CLIENTS 需为最多 50 项的 JSON 数组。');
  if (!entries.length && !requireOperator) return null;
  const operator = env.AGENT_WORKBENCH_TOKEN;
  if (!tokenIsValid(operator)) throw new Error('个人工作台或共享 Skill 需设置至少 32 个字符的 AGENT_WORKBENCH_TOKEN。');
  const operatorDigest = fingerprint(operator);
  const credentials = new Set([operatorDigest.toString('hex')]);
  if (env.AGENT_WEBHOOK_TOKEN) {
    const webhook = fingerprint(env.AGENT_WEBHOOK_TOKEN).toString('hex');
    if (credentials.has(webhook)) throw new Error('工作台与事件凭据必须独立。');
    credentials.add(webhook);
  }
  const ids = new Set();
  const clients = [];
  for (const entry of entries) {
    const { id, token, tools } = entry ?? {};
    if (typeof id !== 'string' || !clientPattern.test(id) || !tokenIsValid(token) || !Array.isArray(tools)
        || tools.length > 100 || tools.some(name => typeof name !== 'string' || !toolPattern.test(name))) {
      throw new Error('每个 Skill 客户端需提供有效的 id、独立 token 和工具名称数组。');
    }
    const digest = fingerprint(token);
    const hex = digest.toString('hex');
    if (ids.has(id) || credentials.has(hex)) throw new Error('Skill 客户端 ID 和令牌必须唯一，工作台令牌须独立。');
    credentials.add(hex);
    ids.add(id);
    clients.push({ id, digest, tools: new Set(tools) });
  }
  return { clients, operatorDigest };
}

function list(items, limit) {
  return { items: items.slice(0, limit), total: items.length };
}

function agenda(state, args, now) {
  const { timeZone } = state.profile;
  const day = args.startDate ?? localDay(now, timeZone);
  const start = asInstant(day, timeZone, '起始日期');
  const end = asInstant(shiftDay(day, args.days ?? 1), timeZone, '结束日期');
  const within = item => item.start < end && item.end > start;
  const byStart = (a, b) => a.start.localeCompare(b.start);
  const focusBlocks = state.plan.blocks.filter(within).sort(byStart);
  const committedIds = new Set(focusBlocks.filter(block => block.committed).map(block => block.id));
  const events = calendarEventsForDisplay(state, { startDate: shiftDay(day, -1), endDate: shiftDay(day, args.days ?? 1), now })
    .filter(event => within(event) && !committedIds.has(event.id)).sort(byStart)
    .map(({ banxingWorkspaceId, banxingBlockId, banxingTaskId, ...event }) => event);
  return { timeZone, start, end, events: list(events, 100), focusBlocks: list(focusBlocks, 100) };
}

function queryWorkspace(state, name, args, now) {
  switch (name) {
    case 'get_agenda': return agenda(state, args, now);
    case 'list_tasks': {
      const status = args.status ?? 'todo';
      const tasks = state.tasks.filter(task => status === 'all' || task.status === status).sort((a, b) =>
        (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999') || a.title.localeCompare(b.title));
      return list(tasks, args.limit ?? 50);
    }
    case 'list_goals': {
      const counts = new Map();
      for (const task of state.tasks) {
        const totals = counts.get(task.goalId) ?? { total: 0, completed: 0 };
        totals.total += 1;
        if (task.status === 'done') totals.completed += 1;
        counts.set(task.goalId, totals);
      }
      return list(state.goals.map(goal => ({ ...goal, tasks: counts.get(goal.id) ?? { total: 0, completed: 0 } })), args.limit ?? 30);
    }
    case 'list_memories': return list(state.memories.filter(memory => !args.category || memory.category === args.category), args.limit ?? 20);
    case 'get_briefing': return { timeZone: state.profile.timeZone, text: makeBriefing(state, now, { manual: true }) };
    case 'get_timetable': return { terms: state.terms, courses: state.courses, exceptions: state.courseExceptions, recurring: state.recurringEvents };
    case 'list_notices': return list(state.notices, args.limit ?? 30);
    case 'get_learning': return { ...list(state.learning, args.limit ?? 25), samples: state.feedback };
    case 'get_workload': return workspaceLoad(state, args.days ?? 7, now);
    case 'get_plan': {
      const limit = args.limit ?? 60;
      return { timeZone: state.profile.timeZone, plannedAt: state.plannedAt, summary: state.plan.summary,
        blocks: list(state.plan.blocks, limit), unscheduled: list(state.plan.unscheduled, limit), conflicts: list(state.plan.conflicts, limit) };
    }
    case 'simulate_change': return simWorkspace(state, args, now);
    default: throw new RequestError('未知工作区查询。', 404);
  }
}

function outputDefinition(definition) {
  return { name: definition.name, description: definition.description, schema: definition.schema, write: Boolean(definition.write) };
}

export function createSkillApi(store, env, { call = callIntegration, syncCalendar, refreshAfterCalendarWrite, requireOperator = false, operatorSession, workbenchUrl, openWorkbenchLink } = {}) {
  const config = configFor(env, requireOperator);
  if (!config) return { enabled: false };
  const session = operatorSession ?? randomBytes(32).toString('base64url');
  const sessionDigest = fingerprint(session);
  const operatorCookie = `${cookieName}=${session}; HttpOnly; SameSite=Strict; Path=/api`;
  const launchTickets = new Map();
  const ajv = new Ajv({ strict: false, ownProperties: true });
  const ajv2020 = new Ajv2020({ strict: false, ownProperties: true });
  const delegated = getDelegatedTools(env);
  const calendars = configuredCalendars(env);
  const defaultCalendar = env.AGENT_DEFAULT_CALENDAR_PROVIDER
    ? calendars.find(provider => provider.id === env.AGENT_DEFAULT_CALENDAR_PROVIDER)
    : calendars.length === 1 ? calendars[0] : undefined;
  const syncTools = syncCalendar && calendars.length ? [syncCalendarTool] : [];
  if (syncCalendar && calendars.some(provider => provider.id === 'google-calendar')) syncTools.push(syncGoogleCalendarTool);
  const preferenceTools = calendars.some(provider => provider.id === 'icloud-calendar') ? [...icloudPreferenceTools, confirmIcloudTool] : [];
  const workbenchTools = requireOperator && openWorkbenchLink ? [openWorkbenchTool] : [];
  const definitions = new Map([...autoTools, ...workbenchTools, ...localReads, ...syncTools, ...preferenceTools, ...delegated, ...timeAgentDefinitions].map(definition => {
    const modernSchema = definition.schema.$schema?.includes('2020-12') || (definition.provider === 'mcp' && !definition.schema.$schema);
    const validator = modernSchema ? ajv2020 : ajv;
    const validate = validator.compile(definition.schema);
    return [definition.name, { ...definition, validate }];
  }));

  function auth(authorization) {
    const raw = typeof authorization === 'string' && authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!tokenIsValid(raw)) throw new RequestError('Skill 凭据无效。', 401);
    const hash = fingerprint(raw);
    let selected;
    for (const client of config.clients) {
      if (timingSafeEqual(hash, client.digest)) selected = client;
    }
    if (!selected) throw new RequestError('Skill 凭据无效。', 401);
    return selected;
  }

  function canUse(client, definition, state) {
    if (!definition || !toolEnabled(state, definition.name)) return false;
    if (!client.tools.has(definition.name) && !autoTools.some(tool => tool.name === definition.name)) return false;
    return !definition.approvalTool || (client.tools.has(definition.approvalTool) && toolEnabled(state, definition.approvalTool));
  }

  return {
    enabled: config.clients.length > 0,
    requiresOperator: true,
    unlock(value) {
      if (!tokenIsValid(value) || !timingSafeEqual(fingerprint(value), config.operatorDigest)) throw new RequestError('工作台凭据无效。', 401);
      return operatorCookie;
    },
    issueCalendarLaunch({expiresAt = Date.now() + 60_000} = {}) {
      const now = Date.now();
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt - now > maxWorkbenchLoginMinutes * 60_000)
        throw new RequestError('工作台登录链接截止时间超出范围。');
      for (const [digest, expiry] of launchTickets) if (expiry <= now) launchTickets.delete(digest);
      if (launchTickets.size >= 32) throw new RequestError('待使用的日历打开链接较多，请稍后再试。', 429);
      const ticket = randomBytes(32).toString('base64url');
      launchTickets.set(fingerprint(ticket).toString('hex'), expiresAt);
      return ticket;
    },
    redeemCalendarLaunch(ticket) {
      if (typeof ticket === 'string' && /^[A-Za-z0-9_-]{43}$/.test(ticket)) {
        const digest = fingerprint(ticket).toString('hex');
        const expiry = launchTickets.get(digest);
        launchTickets.delete(digest);
        if (expiry > Date.now()) return operatorCookie;
      }
      throw new RequestError('日历打开链接已失效，请让 Agent 重新打开，或在本机解锁工作台。', 401);
    },
    operatorAuthorized(cookieHeader) {
      const cookie = cookieHeader?.split(';').map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`));
      return Boolean(cookie && timingSafeEqual(fingerprint(cookie.slice(cookieName.length + 1)), sessionDigest));
    },
    auth,
    connections() {
      const state = store.get();
      return config.clients.map(client => ({ id: client.id, tools: [...client.tools].filter(name => canUse(client, definitions.get(name), state)) }));
    },
    async invoke(client, input) {
      const { tool: name, arguments: args = {}, requestId } = input;
      try {
        return await invokeAuthorized(client, name, args, requestId);
      } catch (error) {
        if (!error.timeAgentLogged) {
          if (name === openWorkbenchTool.name) recordExternalCall(store, client.id, name, {}, { issued: false }, 'error');
          else recordExternalCall(store, client.id, name, args, { error: error.message }, 'error');
        }
        throw error;
      }
    },
  };

  async function invokeAuthorized(client, name, args, requestId) {
    if (typeof name !== 'string' || !toolPattern.test(name)) throw new RequestError('工具名称无效。');
    const definition = definitions.get(name);
    const state = store.get();
    if (!canUse(client, definition, state)) throw new RequestError('此工具未授权或当前不可用。', 403);
    if (!definition.validate(args)) {
      if (name === 'icloud_calendar_update') throw new RequestError('请传入新起止时间和上次成功的 sourceApprovalId。其他日程请调用 icloud_calendar_list 查询原件，再使用其账户、日历、资源、UID 和 ETag。');
      if (name === 'icloud_calendar_delete_event') throw new RequestError('请提供创建或改期成功的 sourceApprovalId，或从原日历查询取得 accountId、calendarId、resourceId、uid 和 etag。');
      throw new RequestError('工具参数与已声明的 JSON Schema 不符。');
    }
    if (requestId !== undefined && (typeof requestId !== 'string' || !requestIdPattern.test(requestId))) throw new RequestError('请求 ID 格式无效。');
    const preview = definition.timeAgentTool === 'run_shortcut' && args.preview === true;
    if (definition.write && !preview && !requestId) throw new RequestError('写入需要唯一的 requestId。');

    let result;
    if (definition.timeAgentTool) {
      const out = runWorkspaceTool(store, { tool: definition.timeAgentTool, arguments: args, requestId }, agentSource(client.id),
        { external: true, allowedTools: client.tools, calendar: defaultCalendar && { id: defaultCalendar.id, setting: defaultCalendar.setting(env) } });
      return { clientId: client.id, result: out.result };
    } else if (definition.calendarPreference) {
      result = await runIcloudPreference(definition.calendarPreference, args, { store, env, call, clientId: client.id, requestId });
    } else if (name === openWorkbenchTool.name) {
      const { page = 'home', browserLocation = 'auto' } = args;
      if (args.approvalId && !state.approvals.some(item => item.id === args.approvalId && item.requestedBy === client.id))
        throw new RequestError('未找到当前客户端提交的提案。',404);
      const link = await openWorkbenchLink({ ...args, page, browserLocation, clientId: client.id });
      // The URL grants a browser session. Keep it out of persistent history and replay data.
      if (link?.status !== 'preparing') {
        if (typeof link?.url !== 'string' || !link.url) throw new RequestError('服务未能生成工作台登录链接。', 503);
        recordExternalCall(store, client.id, name, { page, browserLocation }, { issued: true }, 'success');
      }
      return { clientId: client.id, result: { ...link, workspaceId: state.workspaceId } };
    } else if (name === 'list_tools') {
      const options = [...definitions.values()].filter(tool => canUse(client, tool, state));
      result = { apiVersion: 1, workspaceId: state.workspaceId, ...(workbenchUrl && { workbenchUrl }), tools: options.map(outputDefinition) };
    } else if (name === 'get_proposal_status') {
      const item = store.get().approvals.find(approval => approval.id === args.approvalId && approval.requestedBy === client.id);
      if (!item) throw new RequestError('找不到此提案。', 404);
      if (item.action.icloudAccountId && item.action.icloudAccountId !== icloudAccountId(env)) {
        throw new RequestError('此提案属于另一个 iCloud 账户。', 409);
      }
      result = approvalResult(item);
    } else if (name === confirmIcloudTool.name) {
      const changed = await decideApproval(store, args.approvalId, args.decision, env, call, {
        clientId: client.id, requestId, allowed: (tool, workspace) =>
          canUse(client, confirmIcloudTool, workspace) && canUse(client, definitions.get(tool), workspace),
      });
      if (changed) refreshAfterCalendarWrite?.(changed);
      result = approvalResult(store.get().approvals.find(item => item.id === args.approvalId));
    } else if (definition.write) {
      result = await stageApproval(store, definition, args, env, { clientId: client.id, requestId, call });
    } else if (name === syncGoogleCalendarTool.name) {
      const { provider, ...synchronized } = await syncCalendar('google-calendar');
      result = synchronized;
    } else if (name === syncCalendarTool.name) {
      result = await syncCalendar(args.provider);
    } else if (name === 'parse_intake') {
      const { parseIntake } = await import('./intake.mjs');
      result = await parseIntake(args, { env, timeZone: state.profile.timeZone });
    } else if (definition.provider) {
      try {
        const response = await call(name, args, { env });
        const serialized = JSON.stringify(response.data);
        result = serialized?.length > 20000 ? { excerpt: serialized.slice(0, 20000), truncated: true } : response.data;
        store.mutate(state => { recordActivity(state, `Skill · ${client.id}`, `已读取 ${name}。`, { kind: 'tool' }); });
      } catch (error) {
        const detail = String(error.message).slice(0, 350);
        store.mutate(state => { recordActivity(state, `Skill · ${client.id}`, `读取 ${name} 失败。`, { kind: 'tool', status: 'failed' }); });
        throw new RequestError(detail, 502);
      }
    } else {
      result = queryWorkspace(store.get(), name, args, new Date());
    }
    recordExternalCall(store, client.id, name, args, result, 'success', state);
    return { clientId: client.id, result };
  }
}
