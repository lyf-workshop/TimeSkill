import { callMcpTool, getMcpIntegration, getMcpTools } from "./mcp.mjs";
import { callIcloudCalendar, getIcloudCalendarStatus, icloudCalendarTools } from "./icloud-calendar.mjs";

const googleOAuthKeys = (prefix) => ["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN"].map((key) => `${prefix}_${key}`);
const GOOGLE_OAUTH_KEYS = googleOAuthKeys("GOOGLE");
const GOOGLE_ORIGINS = {
  calendar: "https://www.googleapis.com/calendar/v3",
  gmail: "https://gmail.googleapis.com/gmail/v1",
  tasks: "https://tasks.googleapis.com/tasks/v1",
};

const providers = [
  {
    id: "google-calendar",
    name: "Google 日历",
    description: "同步忙闲时间，按需创建日程",
    token: "GOOGLE_CALENDAR_ACCESS_TOKEN",
    google: "GOOGLE_CALENDAR",
    settings: ["GOOGLE_CALENDAR_ID"],
  },
  {
    id: "gmail",
    name: "Gmail",
    description: "查找邮件，保存及发送草稿",
    token: "GMAIL_ACCESS_TOKEN",
    google: "GMAIL",
  },
  {
    id: "google-tasks",
    name: "Google Tasks",
    description: "读取及创建个人待办事项",
    token: "GOOGLE_TASKS_ACCESS_TOKEN",
    google: "GOOGLE_TASKS",
    settings: ["GOOGLE_TASKLIST_ID"],
  },
  {
    id: "notion",
    name: "Notion",
    description: "搜索已授权页面，在指定页面下添加笔记",
    token: "NOTION_TOKEN",
    settings: ["NOTION_PARENT_PAGE_ID"],
  },
  {
    id: "feishu",
    name: "飞书",
    description: "读取及创建当前飞书用户的任务",
    token: "FEISHU_USER_ACCESS_TOKEN",
    settings: ["FEISHU_CLIENT_ID", "FEISHU_CLIENT_SECRET", "FEISHU_REFRESH_TOKEN", "FEISHU_ACCESS_EXPIRES_AT"],
  },
  {
    id: "github",
    name: "GitHub",
    description: "查阅及提交已授权仓库的 Issue",
    token: "GITHUB_TOKEN",
    settings: ["GITHUB_OWNER", "GITHUB_REPO"],
  },
];

const providerById = new Map(providers.map((provider) => [provider.id, provider]));
const string = (description, maxLength = 1_000) => ({ type: "string", description, minLength: 1, maxLength });
const pageToken = string("上一次结果的分页令牌", 1_000);
const instantText = string("带 UTC 偏移的 ISO 8601 日期时间，如 2026-11-27T09:00:00+08:00", 40);
const repositoryProperties = {
  owner: string("GitHub 仓库所有者，省略时使用服务端配置", 100),
  repo: string("GitHub 仓库名，省略时使用服务端配置", 100),
};

function tool(provider, name, description, properties, required, run, { write = false, destructive = false } = {}) {
  return {
    definition: {
      provider, name, description, write, destructive,
      schema: { type: "object", properties, required, additionalProperties: false },
    },
    run,
  };
}

const actions = [
  tool("google-calendar", "google_calendar_list", "读取 Google 日历中指定时间范围的事件", {
    start: instantText, end: instantText, calendarId: string("Google 日历 ID", 320), pageToken,
  }, ["start", "end"], listCalendar),
  tool("google-calendar", "google_calendar_create", "在 Google 日历中创建一个有起止时间的日程", {
    title: string("日程标题", 200), start: instantText, end: instantText,
    description: string("日程说明", 4_000), calendarId: string("Google 日历 ID", 320),
  }, ["title", "start", "end"], createCalendarEvent, { write: true }),
  tool("gmail", "gmail_search", "按 Gmail 搜索语法查找邮件并返回发件人、主题和摘要", {
    query: string("Gmail 搜索语句", 500), pageToken,
  }, ["query"], searchMail),
  tool("gmail", "gmail_create_draft", "创建纯文本邮件草稿，草稿留在 Gmail 中", {
    to: string("收件人邮箱列表，以逗号分隔", 500), subject: string("邮件主题", 150),
    body: string("纯文本邮件正文", 20_000),
  }, ["to", "subject", "body"], createDraft, { write: true }),
  tool("gmail", "gmail_get_draft", "读取指定 Gmail 草稿用于确认。仅支持单部分纯文本及直接收件人", {
    draftId: string("Gmail 草稿 ID", 200),
  }, ["draftId"], getDraft),
  tool("gmail", "gmail_send_draft", "发送纯文本草稿。确认时须显示草稿 ID、收件人、主题及完整正文", {
    draftId: string("Gmail 草稿 ID", 200), expectedTo: string("要确认的邮箱列表，以逗号分隔", 500),
    expectedSubject: string("要确认的草稿主题", 150), expectedBody: string("要确认的完整纯文本正文", 20_000),
  }, ["draftId", "expectedTo", "expectedSubject", "expectedBody"], sendDraft, { write: true, destructive: true }),
  tool("google-tasks", "google_tasks_list", "读取 Google Tasks 中配置的任务清单", { pageToken }, [], listGoogleTasks),
  tool("google-tasks", "google_tasks_create", "在 Google Tasks 中添加任务", {
    title: string("任务名称", 200), notes: string("任务说明", 4_000), due: string("截止日期 YYYY-MM-DD", 10),
  }, ["title"], createGoogleTask, { write: true }),
  tool("notion", "notion_search", "按标题搜索当前 Notion 集成已获授权的页面和数据源", {
    query: string("标题关键词", 300), pageToken,
  }, ["query"], searchNotion),
  tool("notion", "notion_create_page", "在预先配置的 Notion 父页面下创建一份纯文本笔记", {
    title: string("页面标题", 200), content: string("笔记正文", 12_000),
  }, ["title", "content"], createNotionPage, { write: true }),
  tool("feishu", "feishu_tasks_list", "读取当前飞书用户可访问的个人任务", { pageToken }, [], listFeishuTasks),
  tool("feishu", "feishu_tasks_create", "创建一项飞书任务", {
    title: string("任务名称", 200), description: string("任务说明", 3_000), due: instantText,
  }, ["title"], createFeishuTask, { write: true }),
  tool("github", "github_issues_list", "读取指定 GitHub 仓库的 Issue", {
    ...repositoryProperties,
    state: { ...string("Issue 状态，默认 open", 6), enum: ["open", "closed", "all"] },
  }, [], listGitHubIssues),
  tool("github", "github_issue_create", "在指定 GitHub 仓库提交一个 Issue", {
    ...repositoryProperties,
    title: string("Issue 标题", 256), body: string("Issue 正文", 20_000),
  }, ["title"], createGitHubIssue, { write: true }),
];

const actionByName = new Map(actions.map((action) => [action.definition.name, action]));
export const integrationTools = actions.map((action) => action.definition);
export function getIntegrationTools(env = process.env) {
  return [...integrationTools, ...icloudCalendarTools, ...getMcpTools(env)];
}

export const integrationDefinitions = providers.map(({ id, name, description, token, google, settings = [] }) => ({
  id, name, description,
  environment: [token, ...(google ? [...googleOAuthKeys(google), "GOOGLE_ACCESS_TOKEN", ...GOOGLE_OAUTH_KEYS] : []), ...settings],
  actions: integrationTools.filter((action) => action.provider === id).map((action) => action.name),
}));

function credentialsFor(provider, env) {
  const access = env[provider.token]?.trim();
  if (!provider.google) return { access };
  const scoped = googleOAuthKeys(provider.google).map(key => env[key]?.trim());
  if (access || scoped.some(Boolean)) return { access, refresh: scoped.every(Boolean) ? scoped : undefined };
  const shared = GOOGLE_OAUTH_KEYS.map(key => env[key]?.trim());
  return { access: env.GOOGLE_ACCESS_TOKEN?.trim(), refresh: shared.every(Boolean) ? shared : undefined };
}

function configured(provider, env) {
  const { access, refresh } = credentialsFor(provider, env);
  return Boolean(access || refresh || (provider.id === "feishu" && typeof env.AGENT_FEISHU_MANAGED_TOKEN === "function"));
}

export function getIntegrations(env = process.env) {
  const status = integrationDefinitions.map((definition) => ({
    ...definition,
    configured: configured(providerById.get(definition.id), env),
  }));
  return [...status, getIcloudCalendarStatus(env), getMcpIntegration(env)];
}

export function validateIntegrationArgs(args, schema) {
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("工具参数必须是对象。");
  for (const name of schema.required) {
    if (!Object.hasOwn(args, name)) throw new Error(`缺少参数 ${name}。`);
  }
  for (const [name, value] of Object.entries(args)) {
    const spec = Object.hasOwn(schema.properties, name) && schema.properties[name];
    if (!spec || typeof value !== "string" || !value.trim() || value.length > spec.maxLength
      || (spec.enum && !spec.enum.includes(value))) {
      throw new Error(`参数 ${name} 的类型、长度或取值无效。`);
    }
  }
}

async function request(provider, fetch, url, { method = "GET", token, headers, body } = {}) {
  const mayChangeData = method !== "GET" && Boolean(token);
  let response;
  try {
    response = await fetch(url, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      headers: {
        Accept: "application/json",
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && { "Content-Type": "application/json" }),
        ...headers,
      },
      body: body instanceof URLSearchParams ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error(`${provider.name} 暂时无法访问。`), { uncertain: mayChangeData });
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw Object.assign(new Error(`${provider.name} 凭据无效或缺少当前操作所需权限（HTTP ${response.status}）。`), {
        httpStatus: response.status, uncertain: false,
      });
    }
    throw Object.assign(new Error(`${provider.name} 请求失败（HTTP ${response.status}）。`), {
      httpStatus: response.status,
      uncertain: mayChangeData && (response.status >= 500 || response.status === 408),
    });
  }
  if (response.status === 204 || response.status === 205) return {};
  let data;
  try {
    data = await response.json();
  } catch {
    throw Object.assign(new Error(`${provider.name} 返回了无法读取的响应。`), {
      httpStatus: response.status, uncertain: mayChangeData,
    });
  }
  if (!data || typeof data !== "object") {
    throw Object.assign(new Error(`${provider.name} 返回了无效的响应。`), {
      httpStatus: response.status, uncertain: mayChangeData,
    });
  }
  if (provider.id === "feishu" && data.code !== 0) {
    const providerCode = Number.isInteger(data.code) ? data.code : undefined;
    const code = providerCode ? `（错误码 ${providerCode}）` : "";
    throw Object.assign(new Error(`飞书请求失败${code}。`), {
      httpStatus: response.status, uncertain: !providerCode && mayChangeData, providerCode,
    });
  }
  return data;
}

async function makeClient(providerId, env, fetch) {
  const provider = providerById.get(providerId);
  if (!configured(provider, env)) throw new Error(`请先配置 ${provider.name} 集成凭据。`);
  const { access, refresh } = credentialsFor(provider, env);
  let token = access;
  if (provider.id === "feishu" && typeof env.AGENT_FEISHU_MANAGED_TOKEN === "function") {
    token = await env.AGENT_FEISHU_MANAGED_TOKEN(fetch);
  }
  if (refresh) {
    const [clientId, clientSecret, refreshToken] = refresh;
    const refreshed = await request(provider, fetch, "https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token", client_id: clientId,
        client_secret: clientSecret, refresh_token: refreshToken,
      }),
    });
    if (typeof refreshed.access_token !== "string" || !refreshed.access_token.trim()) {
      throw new Error(`${provider.name} 凭据刷新响应缺少访问令牌。`);
    }
    token = refreshed.access_token;
  }
  return {
    env,
    request: (url, options) => request(provider, fetch, url, { ...options, token }),
  };
}

export async function refreshManagedFeishuToken(env, { fetch = globalThis.fetch, now = Date.now() } = {}) {
  const provider = { ...providerById.get("feishu"), id: "feishu-oauth" };
  const data = await request(provider, fetch, "https://accounts.feishu.cn/oauth/v3/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: env.FEISHU_CLIENT_ID, client_secret: env.FEISHU_CLIENT_SECRET,
      refresh_token: env.FEISHU_REFRESH_TOKEN }),
  });
  const expiresIn = Number(data.expires_in);
  const valid = (value) => typeof value === "string" && value.trim() && value.length <= 8192 && !/[\0\r\n]/.test(value);
  if ((Object.hasOwn(data, "code") && data.code !== 0) || !valid(data.access_token) || !valid(data.refresh_token)
      || !Number.isSafeInteger(expiresIn) || expiresIn <= 0 || expiresIn > 86400) {
    throw new Error("飞书授权刷新失败，请重新连接飞书。");
  }
  return { FEISHU_USER_ACCESS_TOKEN: data.access_token, FEISHU_REFRESH_TOKEN: data.refresh_token,
    FEISHU_ACCESS_EXPIRES_AT: String(now + expiresIn * 1000) };
}

export async function verifyIntegrationConnection(provider, env, { fetch = globalThis.fetch } = {}) {
  if (!providerById.has(provider)) throw new Error("未知的托管连接器。");
  const client = await makeClient(provider, env, fetch);
  switch (provider) {
    case "google-calendar":
      await client.request(endpoint(GOOGLE_ORIGINS.calendar, calendarEventsPath(googleCalendarId({}, env)), { maxResults: 1 }));
      break;
    case "gmail": await client.request(endpoint(GOOGLE_ORIGINS.gmail, `${gmailPath}/messages`, { maxResults: 1 })); break;
    case "google-tasks": await client.request(endpoint(GOOGLE_ORIGINS.tasks, `/lists/${encode(googleTaskListId(env))}/tasks`, { maxResults: 1 })); break;
    case "notion":
      if (env.NOTION_PARENT_PAGE_ID) {
        await client.request(endpoint(notionOrigin, `/pages/${encode(env.NOTION_PARENT_PAGE_ID)}`), { headers: notionHeaders });
      } else {
        await client.request(endpoint(notionOrigin, "/search"), { method: "POST", headers: notionHeaders, body: { page_size: 1 } });
      }
      break;
    case "feishu": await client.request(endpoint(feishuOrigin, "/tasks", { page_size: 1 })); break;
    case "github": {
      const { path } = githubRepo({}, env);
      await client.request(endpoint(githubOrigin, path, { per_page: 1 }), { headers: githubHeaders });
      break;
    }
    default: throw new Error("未知的托管连接器。");
  }
}

export async function callIntegration(name, args, { env = process.env, fetch = globalThis.fetch } = {}) {
  if (name === "banxing_google_focus_publish") return publishGoogleFocusBlock(args, { env, fetch });
  if (name === "banxing_icloud_focus_publish" || name === "icloud_calendar_get" || icloudCalendarTools.some(tool => tool.name === name)) {
    return callIcloudCalendar(name, args, { env, fetch });
  }
  if (typeof name === "string" && name.startsWith("mcp_")) return callMcpTool(name, args, { env, fetch });
  const action = actionByName.get(name);
  if (!action) throw new Error("未知的外部工具。");
  validateIntegrationArgs(args, action.definition.schema);
  if (name === "notion_create_page" && !env.NOTION_PARENT_PAGE_ID?.trim()) {
    throw new Error("请先设置 NOTION_PARENT_PAGE_ID 并向 Notion 集成共享该页面。");
  }
  const client = await makeClient(action.definition.provider, env, fetch);
  return action.run(args, client);
}

function encode(value) {
  if (typeof value !== "string" || !value || value === "." || value === "..") {
    throw new Error("外部资源 ID 无效。");
  }
  return encodeURIComponent(value);
}
const rfc3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;

function instant(value) {
  if (!rfc3339.test(value) || !validDate(value.slice(0, 10)) || !Number.isFinite(Date.parse(value))) {
    throw new Error("日期时间需使用有效的 ISO 8601 格式，包含秒与时区偏移。");
  }
  return new Date(value).toISOString();
}

function remoteId(value) {
  if ((typeof value === "string" && value) || (Number.isSafeInteger(value) && value > 0)) return value;
  throw Object.assign(new Error("外部服务未返回操作记录，请在对应应用中核对执行结果。"), { uncertain: true });
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function timeRange(args) {
  const start = instant(args.start);
  const end = instant(args.end);
  if (end <= start) throw new Error("结束时间应晚于开始时间。");
  return { start, end };
}

function endpoint(origin, path, query = {}) {
  const url = new URL(origin + path);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

function googleCalendarId(args, env) {
  return args.calendarId || env.GOOGLE_CALENDAR_ID?.trim() || "primary";
}

function calendarEventsPath(calendarId) {
  return `/calendars/${encode(calendarId)}/events`;
}

function calendarEvent(event) {
  const properties = event.extendedProperties?.private;
  return {
    id: event.id,
    title: event.summary || "忙碌",
    start: event.start?.dateTime || event.start?.date,
    end: event.end?.dateTime || event.end?.date,
    allDay: Boolean(event.start?.date),
    busy: event.status !== "cancelled" && event.transparency !== "transparent"
      && !event.attendees?.some((attendee) => attendee.self && attendee.responseStatus === "declined"),
    url: event.htmlLink,
    status: event.status,
    etag: event.etag,
    ...(typeof properties?.banxingWorkspaceId === "string" && { banxingWorkspaceId: properties.banxingWorkspaceId }),
    ...(typeof properties?.banxingTaskId === "string" && { banxingTaskId: properties.banxingTaskId }),
    ...(typeof properties?.banxingBlockId === "string" && { banxingBlockId: properties.banxingBlockId }),
  };
}

async function listCalendar(args, client) {
  const { start, end } = timeRange(args);
  const calendarId = googleCalendarId(args, client.env);
  const data = await client.request(endpoint(GOOGLE_ORIGINS.calendar, calendarEventsPath(calendarId), {
    timeMin: start, timeMax: end, singleEvents: true, orderBy: "startTime", maxResults: 200,
    pageToken: args.pageToken,
  }));
  return { data: { calendarId, ...(data.summary && { calendarName: data.summary }), timeZone: data.timeZone,
    items: (data.items || []).map(calendarEvent), nextPageToken: data.nextPageToken } };
}

async function createCalendarEvent(args, client) {
  const { start, end } = timeRange(args);
  const calendarId = googleCalendarId(args, client.env);
  const event = await client.request(endpoint(GOOGLE_ORIGINS.calendar, calendarEventsPath(calendarId), { sendUpdates: "none" }), {
    method: "POST",
    body: { summary: args.title, description: args.description, start: { dateTime: start }, end: { dateTime: end } },
  });
  return {
    data: calendarEvent(event),
    undo: { name: "google_calendar_delete", args: { calendarId, eventId: remoteId(event.id), etag: event.etag } },
  };
}

const focusProperties = {
  calendarId: string("Google 日历 ID", 320),
  eventId: string("稳定的 Google 日历事件 ID", 1_024),
  title: string("专注安排标题"),
  start: instantText,
  end: instantText,
  workspaceId: string("本地工作区 ID", 1_024),
  taskId: string("本地任务 ID", 1_024),
  blockId: string("本地专注时间块 ID", 1_024),
};
const optionalEventText = { location: string('地点', 240), notes: string('备注', 2000) };

function sameFocusEvent(event, expected) {
  return event.id === expected.id && event.summary === expected.summary && event.status !== "cancelled"
    && Date.parse(event.start?.dateTime) === Date.parse(expected.start.dateTime)
    && Date.parse(event.end?.dateTime) === Date.parse(expected.end.dateTime)
    && event.extendedProperties?.private?.banxingWorkspaceId === expected.extendedProperties.private.banxingWorkspaceId
    && event.extendedProperties?.private?.banxingTaskId === expected.extendedProperties.private.banxingTaskId
    && event.extendedProperties?.private?.banxingBlockId === expected.extendedProperties.private.banxingBlockId
    && (event.transparency === undefined || event.transparency === "opaque")
    && (event.visibility === undefined || event.visibility === "private")
    && (expected.location === undefined || event.location === expected.location)
    && (expected.description === undefined || event.description === expected.description)
    && (expected.reminders === undefined || (event.reminders?.useDefault === false &&
      (event.reminders.overrides ?? []).length === expected.reminders.overrides.length &&
      expected.reminders.overrides.every(wanted => event.reminders.overrides.some(actual => actual.method === wanted.method && actual.minutes === wanted.minutes))))
    && !event.attendees?.length && !event.recurrence?.length && !event.recurringEventId;
}

export async function publishGoogleFocusBlock(args, { env = process.env, fetch = globalThis.fetch } = {}) {
  const { reminderMinutes, ...strings } = args ?? {};
  validateIntegrationArgs(strings, { properties: { ...focusProperties, ...optionalEventText }, required: Object.keys(focusProperties) });
  if (reminderMinutes != null && (!Number.isInteger(reminderMinutes) || reminderMinutes < 0 || reminderMinutes > 10080)) throw new Error('提醒分钟数无效。');
  const { calendarId, eventId, title, workspaceId, taskId, blockId } = args;
  if (!/^[a-v0-9]{5,1024}$/.test(eventId)) throw new Error("Google 日历事件 ID 需为 5 至 1024 个小写 base32hex 字符。");
  const { start, end } = timeRange(args);
  const path = calendarEventsPath(calendarId);
  const client = await makeClient("google-calendar", env, fetch);
  const body = {
    id: eventId,
    summary: title,
    start: { dateTime: start },
    end: { dateTime: end },
    transparency: "opaque",
    visibility: "private",
    ...(args.location && { location: args.location }),
    ...(args.notes && { description: args.notes }),
    ...(reminderMinutes !== undefined && { reminders: { useDefault: false,
      overrides: reminderMinutes === null ? [] : [{ method: 'popup', minutes: reminderMinutes }] } }),
    extendedProperties: { private: { banxingWorkspaceId: workspaceId, banxingTaskId: taskId, banxingBlockId: blockId } },
  };

  let event;
  let created = true;
  try {
    event = await client.request(endpoint(GOOGLE_ORIGINS.calendar, path, { sendUpdates: "none" }), { method: "POST", body });
  } catch (error) {
    if (error.httpStatus !== 409) throw error;
    created = false;
    try {
      event = await client.request(endpoint(GOOGLE_ORIGINS.calendar, `${path}/${encode(eventId)}`));
    } catch (lookupError) {
      throw Object.assign(new Error("Google 日历中已存在此安排的标识，但暂时无法核对记录。"), {
        httpStatus: lookupError.httpStatus || 409,
        uncertain: true,
      });
    }
  }
  if (!sameFocusEvent(event, body)) {
    throw Object.assign(new Error(created ? "Google 日历未返回与已提交专注安排一致的记录，请核对结果。"
      : "Google 日历中已有一条与此专注安排不匹配的记录。"), {
      ...(created ? { uncertain: true } : { httpStatus: 409, uncertain: false }),
    });
  }
  const undo = typeof event.etag === "string" && event.etag
    ? { name: "google_calendar_delete", args: { calendarId, eventId, etag: event.etag } }
    : undefined;
  return { data: calendarEvent(event), undo, created };
}

const gmailPath = "/users/me";
const mailAddress = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

function recipients(value) {
  const addresses = value.split(",").map((part) => part.trim());
  if (!addresses.every((address) => mailAddress.test(address))) throw new Error("请提供有效的收件人邮箱地址。");
  return addresses.join(", ");
}

function mailHeaders(message, name) {
  return (message.payload?.headers || [])
    .filter((header) => header.name.toLowerCase() === name)
    .map((header) => header.value);
}

async function searchMail(args, client) {
  const data = await client.request(endpoint(GOOGLE_ORIGINS.gmail, `${gmailPath}/messages`, {
    q: args.query, maxResults: 8, pageToken: args.pageToken,
  }));
  const items = await Promise.all((data.messages || []).map(async ({ id }) => {
    const message = await client.request(endpoint(GOOGLE_ORIGINS.gmail, `${gmailPath}/messages/${encode(id)}`, {
      format: "full", fields: "id,threadId,snippet,payload(headers)",
    }));
    return {
      id,
      threadId: message.threadId,
      from: mailHeaders(message, "from")[0],
      subject: mailHeaders(message, "subject")[0],
      date: mailHeaders(message, "date")[0],
      snippet: message.snippet,
    };
  }));
  return { data: { items, nextPageToken: data.nextPageToken } };
}

function mimeSubject(subject) {
  if (/\r|\n/.test(subject)) throw new Error("邮件主题应为单行文本。");
  const groups = [];
  let group = "";
  for (const character of subject) {
    if (Buffer.byteLength(group + character) > 42) {
      groups.push(group);
      group = "";
    }
    group += character;
  }
  groups.push(group);
  return groups.map((text) => `=?UTF-8?B?${Buffer.from(text).toString("base64")}?=`).join("\r\n ");
}

function decodeMimeSubject(subject) {
  return subject.replace(/(\?=)\s+(=\?utf-8\?b\?)/gi, "$1$2")
    .replace(/=\?utf-8\?b\?([A-Za-z0-9+/=]+)\?=/gi, (_, encoded) => Buffer.from(encoded, "base64").toString("utf8"));
}

function mimeDraft(to, subject, body) {
  const encodedBody = Buffer.from(body.replace(/\r\n|\r|\n/g, "\r\n")).toString("base64");
  return Buffer.from([
    `To: ${to}`,
    `Subject: ${mimeSubject(subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    encodedBody.match(/.{1,76}/g).join("\r\n"),
  ].join("\r\n")).toString("base64url");
}

async function createDraft(args, client) {
  const to = recipients(args.to);
  const raw = mimeDraft(to, args.subject, args.body);
  const draft = await client.request(endpoint(GOOGLE_ORIGINS.gmail, `${gmailPath}/drafts`), {
    method: "POST", body: { message: { raw } },
  });
  return {
    data: { id: remoteId(draft.id), to, subject: args.subject, body: args.body },
    undo: { name: "gmail_delete_draft", args: { draftId: draft.id } },
  };
}

async function getDraft(args, client) {
  const draft = await client.request(endpoint(GOOGLE_ORIGINS.gmail, `${gmailPath}/drafts/${encode(args.draftId)}`, { format: "full" }));
  const message = draft.message || {};
  const to = mailHeaders(message, "to");
  const subjects = mailHeaders(message, "subject");
  const payload = message.payload;
  if (to.length !== 1 || subjects.length !== 1 || payload?.mimeType !== "text/plain"
    || typeof payload.body?.data !== "string" || payload.body.attachmentId
    || mailHeaders(message, "cc").length || mailHeaders(message, "bcc").length) {
    throw new Error("请在 Gmail 中将草稿整理为单部分纯文本，并填写主题和直接收件人。");
  }
  const body = Buffer.from(payload.body.data, "base64url").toString("utf8").replace(/\r\n|\r/g, "\n");
  return { data: { id: draft.id, to: recipients(to[0]), subject: decodeMimeSubject(subjects[0]), body } };
}

function normalizeMailBody(value) {
  return value.replace(/\r\n|\r/g, "\n").replace(/\n$/, "");
}

export function verifiedDraftRecipient(args, reviewed) {
  const expectedTo = recipients(args.expectedTo);
  if (reviewed?.id !== args.draftId || reviewed.to.toLowerCase() !== expectedTo.toLowerCase() || reviewed.subject !== args.expectedSubject
    || normalizeMailBody(reviewed.body) !== normalizeMailBody(args.expectedBody)) {
    throw new Error("草稿须与已确认的收件人、主题及纯文本正文一致。请在 Gmail 中核对后重试。");
  }
  return expectedTo;
}

async function sendDraft(args, client) {
  const { data: reviewed } = await getDraft(args, client);
  const expectedTo = verifiedDraftRecipient(args, reviewed);
  const raw = mimeDraft(expectedTo, args.expectedSubject, args.expectedBody);
  const sent = await client.request(endpoint(GOOGLE_ORIGINS.gmail, `${gmailPath}/drafts/send`), {
    method: "POST", body: { id: args.draftId, message: { raw } },
  });
  return { data: { id: remoteId(sent.id), threadId: sent.threadId, to: expectedTo, subject: args.expectedSubject } };
}

function googleTaskListId(env) {
  return env.GOOGLE_TASKLIST_ID?.trim() || "@default";
}

function googleTask(task) {
  return { id: task.id, title: task.title, notes: task.notes, due: task.due?.slice(0, 10), status: task.status, url: task.webViewLink };
}

async function listGoogleTasks(args, client) {
  const listId = googleTaskListId(client.env);
  const data = await client.request(endpoint(GOOGLE_ORIGINS.tasks, `/lists/${encode(listId)}/tasks`, { maxResults: 50, pageToken: args.pageToken }));
  return { data: { items: (data.items || []).map(googleTask), nextPageToken: data.nextPageToken } };
}

async function createGoogleTask(args, client) {
  if (args.due && !validDate(args.due)) throw new Error("截止日期需使用有效的 YYYY-MM-DD 格式。");
  const listId = googleTaskListId(client.env);
  const task = await client.request(endpoint(GOOGLE_ORIGINS.tasks, `/lists/${encode(listId)}/tasks`), {
    method: "POST",
    body: { title: args.title, notes: args.notes, due: args.due && `${args.due}T00:00:00.000Z` },
  });
  return { data: googleTask(task), undo: { name: "google_tasks_delete", args: { listId, taskId: remoteId(task.id) } } };
}

const notionOrigin = "https://api.notion.com/v1";
const notionHeaders = { "Notion-Version": "2025-09-03" };

function notionTitle(entry) {
  if (Array.isArray(entry.title)) return entry.title.map((part) => part.plain_text || part.text?.content).join("");
  const property = Object.values(entry.properties || {}).find((item) => item.type === "title");
  return property?.title?.map((part) => part.plain_text || part.text?.content).join("") || "";
}

function notionEntry(entry) {
  return { id: entry.id, type: entry.object, title: notionTitle(entry), url: entry.url };
}

async function searchNotion(args, client) {
  const data = await client.request(endpoint(notionOrigin, "/search"), {
    method: "POST", headers: notionHeaders,
    body: { query: args.query, start_cursor: args.pageToken, page_size: 20 },
  });
  return { data: { items: (data.results || []).map(notionEntry), nextPageToken: data.next_cursor } };
}

function notionText(content) {
  return [{ type: "text", text: { content } }];
}

async function createNotionPage(args, client) {
  const paragraphs = Array.from(args.content).reduce((chunks, character) => {
    if (chunks.at(-1).length >= 1_500) chunks.push("");
    chunks[chunks.length - 1] += character;
    return chunks;
  }, [""]);
  const page = await client.request(endpoint(notionOrigin, "/pages"), {
    method: "POST", headers: notionHeaders,
    body: {
      parent: { type: "page_id", page_id: client.env.NOTION_PARENT_PAGE_ID.trim() },
      properties: { title: { type: "title", title: notionText(args.title) } },
      children: paragraphs.map((content) => ({ type: "paragraph", paragraph: { rich_text: notionText(content) } })),
    },
  });
  return { data: notionEntry(page), undo: { name: "notion_archive_page", args: { pageId: remoteId(page.id) } } };
}

const feishuOrigin = "https://open.feishu.cn/open-apis/task/v2";

function feishuTask(task) {
  const timestamp = Number(task.due?.timestamp) || 0;
  const due = timestamp && new Date(timestamp);
  return {
    id: task.guid,
    title: task.summary,
    description: task.description,
    due: due && Number.isFinite(due.getTime()) ? due.toISOString() : undefined,
    ...(task.due?.is_all_day === true && { dueDateOnly: true }),
    completed: Boolean(Number(task.completed_at)),
    url: task.url,
  };
}

async function listFeishuTasks(args, client) {
  const { data } = await client.request(endpoint(feishuOrigin, "/tasks", { page_size: 50, page_token: args.pageToken }));
  return { data: { items: (data?.items || []).map(feishuTask), nextPageToken: data?.page_token } };
}

async function createFeishuTask(args, client) {
  const { data } = await client.request(endpoint(feishuOrigin, "/tasks"), {
    method: "POST",
    body: {
      summary: args.title,
      description: args.description,
      due: args.due && { timestamp: String(Date.parse(instant(args.due))), is_all_day: false },
    },
  });
  const task = data?.task || {};
  return { data: feishuTask(task), undo: { name: "feishu_task_delete", args: { taskId: remoteId(task.guid) } } };
}

const githubOrigin = "https://api.github.com";
const githubHeaders = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };

export function managedGitHubRepoAllowed(owner, repo, env) {
  return !env.AGENT_MANAGED_PROVIDER_BINDINGS?.github
    || (owner.toLowerCase() === env.GITHUB_OWNER?.toLowerCase() && repo.toLowerCase() === env.GITHUB_REPO?.toLowerCase());
}

function githubRepo(args, env) {
  const owner = args.owner || env.GITHUB_OWNER?.trim();
  const repo = args.repo || env.GITHUB_REPO?.trim();
  if (!owner || !repo || !/^[a-zA-Z0-9_-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)
    || repo === "." || repo === "..") throw new Error("请指定有效的 GitHub 仓库所有者和仓库名。");
  if (!managedGitHubRepoAllowed(owner, repo, env)) {
    throw new Error("GitHub 工具仅可访问此连接已授权的仓库。");
  }
  return { owner, repo, path: `/repos/${encode(owner)}/${encode(repo)}/issues` };
}

function githubIssue(issue) {
  return {
    id: issue.id, number: issue.number, title: issue.title, state: issue.state,
    createdAt: issue.created_at, url: issue.html_url,
  };
}

async function listGitHubIssues(args, client) {
  const { path } = githubRepo(args, client.env);
  const issues = await client.request(endpoint(githubOrigin, path, { state: args.state || "open", per_page: 30 }), {
    headers: githubHeaders,
  });
  return { data: { items: issues.filter((issue) => !issue.pull_request).map(githubIssue) } };
}

async function createGitHubIssue(args, client) {
  const { owner, repo, path } = githubRepo(args, client.env);
  const issue = await client.request(endpoint(githubOrigin, path), {
    method: "POST", headers: githubHeaders,
    body: { title: args.title, body: args.body },
  });
  return {
    data: githubIssue(issue),
    undo: { name: "github_issue_close", args: { owner, repo, number: remoteId(issue.number) } },
  };
}

const undoActions = {
  google_calendar_delete: {
    provider: "google-calendar",
    run: (args, client) => client.request(endpoint(GOOGLE_ORIGINS.calendar,
      `${calendarEventsPath(args.calendarId)}/${encode(args.eventId)}`, { sendUpdates: "none" }), {
      method: "DELETE", headers: args.etag ? { "If-Match": args.etag } : undefined,
    }),
  },
  gmail_delete_draft: {
    provider: "gmail",
    run: (args, client) => client.request(endpoint(GOOGLE_ORIGINS.gmail, `${gmailPath}/drafts/${encode(args.draftId)}`), { method: "DELETE" }),
  },
  google_tasks_delete: {
    provider: "google-tasks",
    run: (args, client) => client.request(endpoint(GOOGLE_ORIGINS.tasks, `/lists/${encode(args.listId)}/tasks/${encode(args.taskId)}`), { method: "DELETE" }),
  },
  notion_archive_page: {
    provider: "notion",
    run: (args, client) => client.request(endpoint(notionOrigin, `/pages/${encode(args.pageId)}`), {
      method: "PATCH", headers: notionHeaders, body: { in_trash: true },
    }),
  },
  feishu_task_delete: {
    provider: "feishu",
    run: (args, client) => client.request(endpoint(feishuOrigin, `/tasks/${encode(args.taskId)}`), { method: "DELETE" }),
  },
  github_issue_close: {
    provider: "github",
    run: (args, client) => {
      const { path } = githubRepo(args, client.env);
      if (!Number.isSafeInteger(args.number) || args.number <= 0) throw new Error("Issue 编号无效。");
      return client.request(endpoint(githubOrigin, `${path}/${args.number}`), {
        method: "PATCH", headers: githubHeaders, body: { state: "closed" },
      });
    },
  },
};

const icloudUndoTools = new Set(["icloud_calendar_delete", "icloud_calendar_delete_event", "icloud_calendar_restore_event"]);

export function integrationUndoProvider(name) {
  return icloudUndoTools.has(name) ? "icloud-calendar" : Object.hasOwn(undoActions, name) ? undoActions[name].provider : undefined;
}

export async function callIntegrationUndo({ name, args }, { env = process.env, fetch = globalThis.fetch } = {}) {
  if (icloudUndoTools.has(name)) return callIcloudCalendar(name, args, { env, fetch });
  if (!Object.hasOwn(undoActions, name)) throw new Error("该外部操作没有可用的撤销动作。");
  const action = undoActions[name];
  await action.run(args, await makeClient(action.provider, env, fetch));
  return { data: { undone: true } };
}
