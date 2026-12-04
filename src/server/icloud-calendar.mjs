import ICAL from 'ical.js';
import { SaxesParser } from 'saxes';
import { asInstant } from './workspace.mjs';
import { icloudAccountId } from './icloud-preferences.mjs';

const DAV = 'DAV:';
const CALDAV = 'urn:ietf:params:xml:ns:caldav';
const origin = 'https://caldav.icloud.com/';
const provider = 'icloud-calendar';
const environment = ['ICLOUD_CALENDAR_USERNAME', 'ICLOUD_CALENDAR_APP_PASSWORD', 'ICLOUD_CALENDAR_ID'];
const discoveryCache = new WeakMap();
const maxBodyBytes = 8 * 1024 * 1024;
const markerNames = {
  banxingWorkspaceId: 'x-banxing-workspace-id',
  banxingTaskId: 'x-banxing-task-id',
  banxingBlockId: 'x-banxing-block-id',
};

const string = (description, maxLength = 1_024) => ({ type: 'string', description, minLength: 1, maxLength });
const range = {
  start: string('带时区偏移的 ISO 8601 起始时间', 40),
  end: string('带时区偏移的 ISO 8601 结束时间', 40),
};
const calendarField = string('iCloud 日历的精确名称或已发现的 CalDAV 地址', 2_048);
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const destination = string('从当前账户发现的具体日历 ID', 2048);
const resource = string('从原日历查询结果取得的 resourceId（含文件后缀）', 2048);
const eventFields = { accountId: string('本次发现返回的账户编号', 80), calendarId: destination, ...range,
  title: string('日程标题', 240), location: string('日程地点', 500) };
const identityFields = { accountId: eventFields.accountId, calendarId: destination, resourceId: resource,
  uid: string('原事件 UID'), etag: string('原事件强 ETag') };
const updateFields = { ...eventFields, ...identityFields };
const originalIdentity = Object.keys(identityFields);
const sourceApprovalId = string('同一 Agent 刚才成功写入这条日程的 approvalId', 80);

export const icloudCalendarTools = [
  {
    name: 'icloud_calendar_discover', provider, write: false,
    description: '读取当前 Apple 账户可用的 iCloud 日历及写入权限。',
    schema: schema({}),
  },
  {
    name: 'icloud_calendar_list', provider, write: false,
    description: '读取 iCloud 日历指定时段内的事件。',
    schema: schema({ ...range, calendarId: calendarField, timeZone: string('无日历时区时使用的 IANA 时区', 100) }, ['start', 'end']),
  },
  {
    name: 'icloud_calendar_create', provider, write: true,
    description: '在指定 iCloud 日历提议新建一次性日程。用户点名时仅传 calendarName 原文；按已保存的分类时仅传 preferenceLabel；同名消歧后可传实际 calendarId。三种方式均需当前 accountId。确认后执行并读回。',
    schema: { ...schema({ ...eventFields, calendarName: string('用户点名的确切日历名称', 240),
      preferenceLabel: string('本人已保存的日历分类偏好标签', 100) }, ['accountId', 'title', 'start', 'end']),
      anyOf: [{ required: ['calendarId'] }, { required: ['calendarName'] }, { required: ['preferenceLabel'] }] },
  },
  {
    name: 'icloud_calendar_update', provider, write: true,
    description: '改期刚办好的日程，传上次成功的 approvalId 至 sourceApprovalId，再传新 start、end。其他日程先自行调用 icloud_calendar_list 获取原事件编号、UID 和 ETag。适用于无邀请的一次性定时日程。',
    schema: { ...schema({ ...updateFields, sourceApprovalId }, ['start', 'end']),
      anyOf: [{ required: ['sourceApprovalId'] }, { required: originalIdentity }] },
  },
  {
    name: 'icloud_calendar_delete_event', provider, write: true,
    description: '提议删除原日历中的单次定时普通日程。传先前写入成功的 sourceApprovalId，或从原日历查询取得账户、日历、资源、UID 和强 ETag。用户确认后删除并核实原资源已不存在。',
    schema: { ...schema({ ...identityFields, sourceApprovalId }),
      anyOf: [{ required: ['sourceApprovalId'] }, { required: originalIdentity }] },
  },
];

const publishSchema = schema({
  ...range, calendarId: calendarField, eventId: string('事件 ID', 1_024), title: string('专注时段标题'),
  workspaceId: string('工作区 ID'), taskId: string('任务 ID'), blockId: string('专注时间块 ID'),
  location: string('地点', 240), notes: string('备注', 2000), reminderMinutes: { type: 'integer', nullable: true },
}, ['start', 'end', 'calendarId', 'eventId', 'title', 'workspaceId', 'taskId', 'blockId']);
const deleteSchema = schema({
  calendarId: calendarField, eventId: string('事件 ID', 1_024), etag: string('事件 ETag'),
}, ['calendarId', 'eventId', 'etag']);
const schemas = new Map([
  ...icloudCalendarTools.map(tool => [tool.name, tool.schema]),
  ['icloud_calendar_create', schema({ ...eventFields, eventId: string('服务端提案写入标识', 64) }, ['accountId', 'calendarId', 'title', 'start', 'end', 'eventId'])],
  ['icloud_calendar_update', schema(updateFields, [...originalIdentity, 'start', 'end'])],
  ['icloud_calendar_delete_event', schema(identityFields, originalIdentity)],
  ['icloud_calendar_restore_event', schema({ ...identityFields, restoreMode: string('恢复方式', 12),
    expectedEtag: identityFields.etag, originalIcs: string('撤回前保存的完整原始日程', maxBodyBytes) },
    [...originalIdentity, 'restoreMode', 'originalIcs'])],
  ['icloud_calendar_get', schema({ calendarId: destination, resourceId: resource }, ['calendarId', 'resourceId'])],
  ['banxing_icloud_focus_publish', publishSchema], ['icloud_calendar_delete', deleteSchema],
]);

function credentials(env) {
  const username = env.ICLOUD_CALENDAR_USERNAME?.trim();
  const password = env.ICLOUD_CALENDAR_APP_PASSWORD?.trim();
  if (!username || !password || /[:\r\n]/.test(username) || /[\r\n]/.test(password)) return null;
  return { username, password };
}

export function getIcloudCalendarStatus(env = process.env) {
  return {
    id: provider,
    name: 'iCloud 日历',
    description: '通过 Apple CalDAV 读写已授权日历的日程、课程和专注时段',
    environment,
    configured: Boolean(credentials(env)),
    actions: icloudCalendarTools.map(tool => tool.name),
  };
}

function validateArgs(name, args) {
  const definition = schemas.get(name);
  if (!definition) throw new Error('未知的 iCloud 日历工具。');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('iCloud 工具参数必须是对象。');
  for (const key of definition.required) {
    if (!Object.hasOwn(args, key)) throw new Error(`缺少参数 ${key}。`);
  }
  for (const [key, value] of Object.entries(args)) {
    const field = Object.hasOwn(definition.properties, key) && definition.properties[key];
    if (key === 'reminderMinutes' && field && (value === null || (Number.isInteger(value) && value >= 0 && value <= 10080))) continue;
    if (!field || typeof value !== 'string' || !value.trim() || value.length > field.maxLength) {
      throw new Error(`iCloud 工具参数 ${key} 无效。`);
    }
  }
  if (name === 'icloud_calendar_create') {
    if (!/^[a-f0-9]{64}$/.test(args.eventId)) throw new Error('iCloud 新日程需要有效的服务端写入标识。');
  } else if (args.eventId && !/^[a-v0-9]{5,1024}$/.test(args.eventId)) throw new Error('无效的 iCloud 专注时段事件 ID。');
}

function trustedUrl(value, base = origin) {
  let url;
  try { url = new URL(value, base); } catch { throw davError('iCloud 返回的 CalDAV 地址无效。'); }
  const appleCalendarHost = /^(?:p\d{1,4}-)?caldav\.icloud\.com(?:\.cn)?$/.test(url.hostname);
  if (url.protocol !== 'https:' || !appleCalendarHost
      || url.port || url.username || url.password || url.href.includes('?') || url.href.includes('#')) {
    throw davError('iCloud CalDAV 地址必须属于获准的 Apple HTTPS 主机。');
  }
  return url;
}

function collectionUrl(value, base) {
  const url = trustedUrl(value, base);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

// Messages on this type are safe for a local diagnostic. Never include DAV bodies,
// account identifiers, complete URLs or raw fetch/parser errors.
export class IcloudDavError extends Error {}

function davError(message, { httpStatus, uncertain = false } = {}) {
  return Object.assign(new IcloudDavError(message), { ...(httpStatus && { httpStatus }), uncertain });
}

function networkMessage(error, signal) {
  const code = error?.cause?.code ?? error?.code;
  const timeouts = ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'];
  if (signal.aborted || error?.name === 'TimeoutError' || timeouts.includes(code)) {
    return '连接 Apple CalDAV 超时。请稍后重试或检查网络代理。';
  }
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return 'DNS 未能解析 Apple CalDAV 主机。请检查本机网络或 DNS。';
  if (typeof code === 'string' && /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) {
    return '与 Apple 的 TLS 安全连接失败。请检查系统时间、证书或网络代理。';
  }
  return '与 Apple CalDAV 的网络连接失败。请检查网络或代理后重试。';
}

function httpError(status, write = false) {
  let message = `iCloud CalDAV 请求失败（HTTP ${status}）。`;
  if (status === 401) message = 'Apple 要求身份验证（HTTP 401）。请核对登录邮箱与同一账户的 App 专用密码。';
  if (status === 403) message = 'Apple 拒绝访问这项日历资源（HTTP 403）。请核对账户的 iCloud 日历授权。';
  if (status === 429) message = 'Apple 暂时限制了请求频率（HTTP 429）。请稍后再试。';
  if (status >= 500) message = `日历服务暂时无法完成请求（HTTP ${status}）。请稍后再试。`;
  return davError(message, { httpStatus: status, uncertain: write && (status >= 500 || status === 408) });
}

async function davRequest(address, auth, fetch, { method = 'GET', headers, body, exactAddress = false } = {}) {
  let url = trustedUrl(address);
  const write = method === 'PUT' || method === 'DELETE';
  const timeout = AbortSignal.timeout(15_000);
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    let response;
    try {
      response = await fetch(url.href, {
        method, redirect: 'manual', signal: timeout, body,
        headers: { Accept: 'application/xml, text/calendar', Authorization: auth, ...headers },
      });
    } catch (error) {
      throw davError(networkMessage(error, timeout), { uncertain: write });
    }
    if ([301, 302, 307, 308].includes(response.status)) {
      const location = response.headers.get('Location');
      await response.body?.cancel().catch(() => {});
      if (redirects === 4 || !location) throw davError('iCloud CalDAV 重定向无效。');
      const next = trustedUrl(location, url);
      if (exactAddress && next.href !== url.href) throw davError('该日程的地址已改变，请重新查询原日历。');
      if (write && next.pathname !== url.pathname) throw davError('iCloud 写入路径已发生变更，请重新同步日历。');
      url = next;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw httpError(response.status, write);
    }
    return { response, url: url.href };
  }
  throw davError('iCloud CalDAV 重定向次数超出限制。');
}

async function readBody(response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBodyBytes) throw new Error('Response too large');
      chunks.push(decoder.decode(value, { stream: true }));
    }
    return chunks.join('') + decoder.decode();
  } catch {
    await reader.cancel().catch(() => {});
    throw davError('无法完整读取 iCloud 日历响应，可能是传输中断、编码无效或数据过大。');
  } finally {
    reader.releaseLock();
  }
}

function parseMultistatus(source) {
  const parser = new SaxesParser({ xmlns: true });
  const stack = [];
  let root;
  let nodes = 0;
  parser.on('opentag', tag => {
    if (++nodes > 50_000 || stack.length >= 64) throw new Error('XML limits exceeded');
    const node = { namespace: tag.uri, name: tag.local, attributes: tag.attributes, text: '', children: [] };
    if (stack.length) stack.at(-1).children.push(node);
    else root = node;
    stack.push(node);
  });
  parser.on('closetag', () => stack.pop());
  const text = value => { if (stack.length) stack.at(-1).text += value; };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('doctype', () => { throw new Error('XML DTD forbidden'); });
  parser.on('error', error => { throw error; });
  try { parser.write(source).close(); } catch { throw davError('iCloud 返回了无法读取的 CalDAV XML。'); }
  if (root?.namespace !== DAV || root.name !== 'multistatus') throw davError('iCloud 未返回 CalDAV 多状态响应。');
  return root.children.filter(node => node.namespace === DAV && node.name === 'response');
}

function nodesNamed(node, namespace, name) {
  return node?.children.filter(child => child.namespace === namespace && child.name === name) ?? [];
}

function nodeNamed(node, namespace, name) {
  return nodesNamed(node, namespace, name)[0];
}

function nodeText(node, namespace, name) {
  return nodeNamed(node, namespace, name)?.text.trim();
}

function properties(response) {
  const valid = nodesNamed(response, DAV, 'propstat')
    .filter(status => /^HTTP\/\S+\s+2\d\d(?:\s|$)/.test(nodeText(status, DAV, 'status') ?? ''));
  return { children: valid.flatMap(status => nodeNamed(status, DAV, 'prop')?.children ?? []) };
}

// A 207 can contain an error on the resource or on the specific property we need.
function checkDiscoveryStatus(responses, namespace, field) {
  for (const response of responses) {
    const propstats = nodesNamed(response, DAV, 'propstat').filter(propstat =>
      nodeNamed(nodeNamed(propstat, DAV, 'prop'), namespace, field));
    for (const result of [response, ...propstats]) {
      const match = /^HTTP\/\S+\s+([45]\d\d)(?:\s|$)/.exec(nodeText(result, DAV, 'status') ?? '');
      if (match) throw httpError(Number(match[1]));
    }
  }
}

function xml(tag, content) {
  return `<?xml version="1.0" encoding="utf-8"?><${tag} xmlns:d="${DAV}" xmlns:c="${CALDAV}">${content}</${tag}>`;
}

async function propfind(client, address, depth, fields) {
  const { response, url } = await client.request(address, {
    method: 'PROPFIND', headers: { Depth: String(depth), 'Content-Type': 'application/xml; charset=utf-8' },
    body: xml('d:propfind', `<d:prop>${fields}</d:prop>`),
  });
  return { responses: parseMultistatus(await readBody(response)), url };
}

function validTimeZone(zone) {
  if (!zone) return undefined;
  try { return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone; } catch { return undefined; }
}

function calendarTimeZone(props) {
  const named = validTimeZone(nodeText(props, CALDAV, 'calendar-timezone-id'));
  if (named) return named;
  const data = nodeText(props, CALDAV, 'calendar-timezone');
  if (!data) return undefined;
  try {
    const component = new ICAL.Component(ICAL.parse(data));
    const zone = component.name === 'vtimezone' ? component : component.getFirstSubcomponent('vtimezone');
    return validTimeZone(zone?.getFirstPropertyValue('tzid'));
  } catch { return undefined; }
}

function calendarPrivileges(props) {
  const node = nodeNamed(props, DAV, 'current-user-privilege-set');
  if (!node) return { canWrite: null, canCreate: null, canUpdate: null, canDelete: null };
  const names = new Set(nodesNamed(node, DAV, 'privilege').flatMap(privilege =>
    privilege.children.filter(child => child.namespace === DAV).map(child => child.name)));
  const write = names.has('all') || names.has('write');
  const canCreate = write || names.has('bind');
  const canUpdate = write || names.has('write-content');
  return { canWrite: canCreate, canCreate, canUpdate, canDelete: write || names.has('unbind') };
}

async function findPrincipal(client, address) {
  const { responses, url } = await propfind(client, address, 0, '<d:current-user-principal/>');
  const href = responses.map(properties).map(props =>
    nodeText(nodeNamed(props, DAV, 'current-user-principal'), DAV, 'href')).find(Boolean);
  if (href) return trustedUrl(href, url);
  checkDiscoveryStatus(responses, DAV, 'current-user-principal');
}

async function discoverPrincipal(client) {
  let principalAddress;
  try { principalAddress = await findPrincipal(client, origin); }
  catch (error) {
    if (![404, 405].includes(error.httpStatus)) throw error;
  }
  principalAddress ??= await findPrincipal(client, new URL('/.well-known/caldav', origin));
  if (!principalAddress) throw davError('Apple 未提供当前账户的 CalDAV 主体地址。');
  return principalAddress;
}

async function discoverHomes(client, principalAddress) {
  const principal = await propfind(client, principalAddress, 0, '<c:calendar-home-set/>');
  const homes = principal.responses.map(properties).flatMap(props =>
    nodesNamed(nodeNamed(props, CALDAV, 'calendar-home-set'), DAV, 'href').map(node => node.text.trim()).filter(Boolean));
  if (!homes.length) {
    checkDiscoveryStatus(principal.responses, CALDAV, 'calendar-home-set');
    throw davError('Apple 未提供这个账户的日历主目录。请在设备设置中核对 iCloud 日历是否已开启。');
  }
  return new Set(homes.map(home => collectionUrl(home, principal.url)));
}

async function discoverCalendars(client, homes) {
  const calendarFields = '<d:displayname/><d:resourcetype/><d:current-user-privilege-set/>'
    + '<c:supported-calendar-component-set/><c:calendar-timezone/><c:calendar-timezone-id/>';
  const calendars = new Map();
  for (const home of homes) {
    const result = await propfind(client, home, 1, calendarFields);
    if (!result.responses.some(response => nodeNamed(properties(response), DAV, 'resourcetype'))) {
      checkDiscoveryStatus(result.responses, DAV, 'resourcetype');
    }
    for (const response of result.responses) {
      const props = properties(response);
      const type = nodeNamed(props, DAV, 'resourcetype');
      const href = nodeText(response, DAV, 'href');
      if (!href || !nodeNamed(type, CALDAV, 'calendar')) continue;
      const supported = nodeNamed(props, CALDAV, 'supported-calendar-component-set');
      if (supported && !nodesNamed(supported, CALDAV, 'comp').some(comp => comp.attributes.name?.value.toUpperCase() === 'VEVENT')) continue;
      const id = collectionUrl(href, result.url);
      calendars.set(id, {
        id,
        name: nodeText(props, DAV, 'displayname') || new URL(id).pathname.split('/').filter(Boolean).at(-1),
        timeZone: calendarTimeZone(props),
        ...calendarPrivileges(props),
      });
    }
  }
  return [...calendars.values()];
}

async function discover(client) {
  let stage = '发现账户';
  try {
    const principal = await discoverPrincipal(client);
    stage = '读取日历主目录';
    const homes = await discoverHomes(client, principal);
    stage = '枚举日历';
    return await discoverCalendars(client, homes);
  } catch (error) {
    const detail = error instanceof IcloudDavError ? error : davError('本机处理 Apple 日历响应时出现异常。');
    throw davError(`【${stage}】${detail.message}`, { httpStatus: detail.httpStatus });
  }
}

async function calendarsFor(env, fetch, auth, client, fresh) {
  const existing = discoveryCache.get(env);
  if (!fresh && existing?.auth === auth && existing.fetch === fetch && existing.expires > Date.now()) {
    return existing.promise;
  }
  const promise = discover(client);
  const entry = { auth, fetch, expires: Date.now() + 60_000, promise };
  discoveryCache.set(env, entry);
  try { return await promise; }
  catch (error) {
    if (discoveryCache.get(env) === entry) discoveryCache.delete(env);
    throw error;
  }
}

function selectCalendar(calendars, selector, { write = false } = {}) {
  let selected;
  if (selector) {
    const key = /^[a-z][a-z0-9+.-]*:\/\//i.test(selector) ? collectionUrl(selector) : selector;
    const matching = calendars.filter(calendar => calendar.id === key || calendar.name === key);
    if (matching.length !== 1) throw new Error('无法唯一匹配 iCloud 日历，请先查询可用日历并选择精确地址。');
    [selected] = matching;
  } else {
    const writable = calendars.filter(calendar => calendar.canWrite === true);
    if (writable.length === 1) [selected] = writable;
    else if (calendars.length === 1) [selected] = calendars;
    else throw new Error('请通过 icloud_calendar_discover 查询可用日历并设置 ICLOUD_CALENDAR_ID。');
  }
  if (write && selected.canWrite === false) throw new Error('所选 iCloud 日历没有写入权限。');
  return selected;
}

function normalizedRange(args) {
  const offset = /(?:Z|[+-]\d\d:\d\d)$/i;
  if (!offset.test(args.start) || !offset.test(args.end)) throw new Error('iCloud 查询和写入日期需要明确的时区偏移。');
  const start = asInstant(args.start, 'UTC', '开始时间');
  const end = asInstant(args.end, 'UTC', '结束时间');
  if (end <= start) throw new Error('结束时间必须晚于开始时间。');
  return { start, end };
}

export function icloudEventRange(args) {
  const window = normalizedRange(args);
  if (!window.start.endsWith('.000Z') || !window.end.endsWith('.000Z')) throw davError('日程时间最小为一秒。');
  return window;
}

function utcIcal(value, roundUp = false) {
  const ms = Date.parse(value);
  const seconds = roundUp ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
  return new Date(seconds * 1000).toISOString().replaceAll(/[-:]/g, '').replace('.000Z', 'Z');
}

function asCalendarTime(time, component, key, zone) {
  if (!time) return undefined;
  if (time.isDate) return time.toString();
  if (time.zone !== ICAL.Timezone.localTimezone) return time.toJSDate().toISOString();
  const parameterZone = validTimeZone(component.getFirstProperty(key)?.getParameter('tzid'));
  return asInstant(time.toString(), parameterZone || zone, 'iCloud 事件时间');
}

function eventStatus(component) {
  return component.getFirstPropertyValue('status')?.toLowerCase() || 'confirmed';
}

function calendarEvent(event, startTime, endTime, id, etag, zone, username, importDetails) {
  const component = event.component;
  const start = asCalendarTime(startTime, component, 'dtstart', zone);
  const end = asCalendarTime(endTime, component, 'dtend', validTimeZone(component.getFirstProperty('dtstart')?.getParameter('tzid')) || zone);
  if (!start || !end || end <= start) return null;
  const props = {};
  for (const [key, marker] of Object.entries(markerNames)) {
    const value = component.getFirstPropertyValue(marker);
    if (typeof value === 'string' && value) props[key] = value;
  }
  const importedCourse = String(component.getFirstPropertyValue('x-timeagent-type') ?? '').toLowerCase() === 'course';
  const publishedCourse = props.banxingWorkspaceId && props.banxingBlockId && props.banxingTaskId?.startsWith('course:');
  const status = eventStatus(component);
  const declined = component.getAllProperties('attendee').some(attendee =>
    String(attendee.getFirstValue()).replace(/^mailto:/i, '').toLowerCase() === username.toLowerCase()
      && attendee.getParameter('partstat')?.toUpperCase() === 'DECLINED');
  return {
    id, title: event.summary || '忙碌', start, end, allDay: startTime.isDate, etag, status,
    uid: event.uid, recurring: event.isRecurring() || event.isRecurrenceException(),
    ...(importDetails && { notes: event.description || '' }),
    ...(event.location && { location: event.location }),
    ...((importedCourse || publishedCourse) && { type: 'course' }),
    busy: status !== 'cancelled' && component.getFirstPropertyValue('transp')?.toUpperCase() !== 'TRANSPARENT' && !declined,
    ...props,
  };
}

function calendarComponents(data) {
  const document = new ICAL.Component(ICAL.parse(data));
  if (document.name !== 'vcalendar') throw new Error('iCloud 返回的内容不是 iCalendar 日程。');
  return document.getAllSubcomponents('vevent');
}

function eventsFromIcal(data, resourceId, etag, zone, username, window, importDetails = false) {
  const items = new Map();
  const components = calendarComponents(data);
  const add = (event, start, end, occurrence) => {
    const id = occurrence ? `${resourceId}:${occurrence}` : resourceId;
    const item = calendarEvent(event, start, end, id, etag, zone, username, importDetails);
    if (item && item.status !== 'cancelled') {
      const localStart = item.allDay ? asInstant(item.start, zone, 'iCloud 全天事件开始日期') : item.start;
      const localEnd = item.allDay ? asInstant(item.end, zone, 'iCloud 全天事件结束日期') : item.end;
      if (!window || (localStart < window.end && localEnd > window.start)) items.set(id, item);
    }
  };
  for (const component of components) {
    if (eventStatus(component) === 'cancelled') continue;
    const event = new ICAL.Event(component, { exceptions: [] });
    if (event.isRecurring() && !event.isRecurrenceException()) {
      if (!window) throw new Error('写入结果包含未预期的周期日程。');
      const exceptions = components.filter(exception => exception.getFirstPropertyValue('uid') === event.uid
        && exception.hasProperty('recurrence-id'));
      const cancelled = new Set();
      for (const exception of exceptions) {
        if (eventStatus(exception) === 'cancelled') {
          cancelled.add(asCalendarTime(exception.getFirstPropertyValue('recurrence-id'), exception, 'recurrence-id', zone));
        } else {
          event.relateException(exception);
        }
      }
      const recurrence = event.iterator();
      for (let count = 0; ; count += 1) {
        if (count >= 100_000) throw new Error('iCloud 周期日程超出可读取范围。');
        const next = recurrence.next();
        if (!next) break;
        const anchor = asCalendarTime(next, component, 'dtstart', zone);
        const anchorInstant = next.isDate ? asInstant(anchor, zone, 'iCloud 周期日程日期') : anchor;
        if (anchorInstant >= window.end) break;
        if (cancelled.has(anchor)) continue;
        const detail = event.getOccurrenceDetails(next);
        add(detail.item, detail.startDate, detail.endDate, anchor);
      }
    } else if (event.startDate) {
      const recurrence = asCalendarTime(event.recurrenceId, component, 'recurrence-id', zone);
      add(event, event.startDate, event.endDate, recurrence);
    }
  }
  return [...items.values()];
}

async function listEvents(client, calendar, window, importDetails = false) {
  const start = utcIcal(window.start);
  const end = utcIcal(window.end, true);
  const filter = `<c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${start}" end="${end}"/></c:comp-filter></c:comp-filter>`;
  const fields = `<d:prop><d:getetag/><c:calendar-data><c:expand start="${start}" end="${end}"/></c:calendar-data></d:prop>`;
  const { response, url } = await client.request(calendar.id, {
    method: 'REPORT', headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
    body: xml('c:calendar-query', `${fields}<c:filter>${filter}</c:filter>`),
  });
  const results = parseMultistatus(await readBody(response));
  const items = new Map();
  for (const result of results) {
    const href = nodeText(result, DAV, 'href');
    if (!href) continue;
    const address = trustedUrl(href, url);
    const path = address.pathname;
    if (address.href === url || address.href === calendar.id) continue;
    if (new URL('.', address).href !== collectionUrl(url)) throw new Error('iCloud 返回了不属于所选日历的事件地址。');
    const props = properties(result);
    const data = nodeText(props, CALDAV, 'calendar-data');
    if (!data) {
      if (/^HTTP\/\S+\s+(404|410)(?:\s|$)/.test(nodeText(result, DAV, 'status') ?? '')) continue;
      throw new Error('iCloud 未返回完整的日程内容，无法确认忙闲时间。');
    }
    try {
      const resourceId = path.split('/').at(-1);
      const id = decodeURIComponent(resourceId).replace(/\.ics$/i, '');
      for (const event of eventsFromIcal(data, id, nodeText(props, DAV, 'getetag'), calendar.timeZone, client.username, window, importDetails)) {
        event.resourceId = resourceId;
        items.set(event.id, event);
      }
    } catch { throw new Error('iCloud 返回了无法完整读取的日程，暂时无法确认忙闲时间。'); }
  }
  return { data: { calendarId: calendar.id, calendarName: calendar.name, canWrite: calendar.canWrite, timeZone: calendar.timeZone,
    items: [...items.values()].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id)) } };
}

function iCalendarFocusBlock(args, window) {
  const calendar = new ICAL.Component('vcalendar');
  calendar.addPropertyWithValue('version', '2.0');
  calendar.addPropertyWithValue('prodid', '-//LifePilot//Calendar//EN');
  const event = new ICAL.Component('vevent');
  event.addPropertyWithValue('uid', args.eventId);
  event.addPropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(), true));
  event.addPropertyWithValue('dtstart', ICAL.Time.fromJSDate(new Date(window.start), true));
  event.addPropertyWithValue('dtend', ICAL.Time.fromJSDate(new Date(window.end), true));
  event.addPropertyWithValue('summary', args.title);
  event.addPropertyWithValue('class', 'PRIVATE');
  event.addPropertyWithValue('transp', 'OPAQUE');
  if (args.location) event.addPropertyWithValue('location', args.location);
  if (args.notes) event.addPropertyWithValue('description', args.notes);
  if (args.reminderMinutes != null) {
    const alarm = new ICAL.Component('valarm');
    alarm.addPropertyWithValue('action', 'DISPLAY');
    alarm.addPropertyWithValue('description', args.title);
    alarm.addPropertyWithValue('trigger', ICAL.Duration.fromSeconds(-60 * args.reminderMinutes));
    event.addSubcomponent(alarm);
  }
  const markers = { banxingWorkspaceId: args.workspaceId, banxingTaskId: args.taskId, banxingBlockId: args.blockId };
  for (const [key, value] of Object.entries(markers)) {
    const property = new ICAL.Property(markerNames[key]);
    property.resetType('text');
    property.setValue(value);
    event.addProperty(property);
  }
  calendar.addSubcomponent(event);
  return `${calendar.toString()}\r\n`;
}

function eventAddress(calendarId, eventId) {
  return new URL(`${eventId}.ics`, calendarId).href;
}

function strongEtag(value) {
  return typeof value === 'string' && /^"[^"\r\n]*"$/.test(value) ? value : undefined;
}

function resourceAddress(calendarId, resourceId) {
  let decoded;
  try { decoded = decodeURIComponent(resourceId); } catch {}
  if (!decoded || decoded === '.' || decoded === '..' || /[/\\%\u0000-\u001f\u007f]/u.test(decoded)
      || /[?#]/.test(resourceId)) throw davError('请使用原日历查询返回的日程资源标识。');
  const address = trustedUrl('./' + resourceId, calendarId);
  if (address.href !== calendarId + resourceId) throw davError('日程资源与所选日历不匹配。');
  return address.href;
}

// Modify only simple VEVENT resources. Calendar invitations and recurrence instances carry
// scheduling semantics that a whole-resource change cannot safely infer from an expanded REPORT.
function ordinaryComponent(document) {
  const events = document.getAllSubcomponents('vevent');
  if (document.name !== 'vcalendar' || document.hasProperty('method') || events.length !== 1
      || document.getAllSubcomponents().some(component => !['vevent', 'vtimezone'].includes(component.name))) {
    throw davError('此日程包含多个组件或邀请，请在原日历中处理。');
  }
  const component = events[0];
  const unsupported = ['rrule', 'rdate', 'exdate', 'exrule', 'recurrence-id', 'organizer', 'attendee', ...Object.values(markerNames)];
  const event = new ICAL.Event(component);
  if (unsupported.some(key => component.hasProperty(key)) || event.startDate?.isDate || !event.startDate || !event.uid
      || eventStatus(component) === 'cancelled' || String(component.getFirstPropertyValue('x-timeagent-type')).toLowerCase() === 'course') {
    throw davError('仅支持未取消、无邀请的单次定时普通日程。周期、全天和已发布的课程或专注时段须在原流程处理。');
  }
  return event;
}

function parseOrdinary(body) {
  try {
    const document = new ICAL.Component(ICAL.parse(body));
    return { document, event: ordinaryComponent(document) };
  } catch (error) {
    if (error instanceof IcloudDavError) throw error;
    throw davError('Apple 返回的日程格式无法核对。');
  }
}

async function readOrdinary(client, calendar, resourceId) {
  const { response } = await client.request(resourceAddress(calendar.id, resourceId), { exactAddress: true, headers: { 'Cache-Control': 'no-cache' } });
  const body = await readBody(response);
  const etag = strongEtag(response.headers.get('ETag'));
  if (!etag) throw davError('Apple 未返回可核对的日程版本，请重新读取原事件。');
  const { document, event } = parseOrdinary(body);
  const id = decodeURIComponent(resourceId).replace(/\.ics$/i, '');
  const entry = calendarEvent(event, event.startDate, event.endDate, id, etag, calendar.timeZone, client.username, false);
  if (!entry) throw davError('无法核对日程的时间。');
  return { body, document, event, data: { ...entry, calendarId: calendar.id, calendarName: calendar.name, resourceId } };
}

export function icloudEventIdentity(name, args) {
  if (name === 'icloud_calendar_create') return { resourceId: args.eventId + '.ics', uid: args.eventId + '@timeagent' };
  return { resourceId: args.resourceId, uid: args.uid };
}

async function readOriginalVersion(client, calendar, args) {
  if (!strongEtag(args.etag)) throw davError('请先查询原日程的当前版本。');
  const original = await readOrdinary(client, calendar, args.resourceId);
  if (original.data.uid !== args.uid || original.data.etag !== args.etag) {
    throw davError('原日程标识或版本已变化，请重新查询。', { httpStatus: 412 });
  }
  return original;
}

const isAbsent = error => error.httpStatus === 404 || error.httpStatus === 410;

function restoreInstruction(accountId, original, expectedEtag) {
  const { calendarId, resourceId, uid, etag } = original.data;
  return { name: 'icloud_calendar_restore_event', args: { accountId, calendarId, resourceId, uid, etag,
    restoreMode: expectedEtag ? 'replace' : 'recreate', ...(expectedEtag && { expectedEtag }), originalIcs: original.body } };
}

async function deleteOrdinary(client, calendar, args) {
  if (calendar.canDelete !== true) throw davError('Apple 未确认对这本日历的删除权限。');
  const address = resourceAddress(calendar.id, args.resourceId);
  let original;
  try {
    original = await readOriginalVersion(client, calendar, args);
    const { response } = await client.request(address, { method: 'DELETE', exactAddress: true, headers: { 'If-Match': args.etag } });
    await response.body?.cancel().catch(() => {});
    if (![200, 202, 204].includes(response.status)) throw davError('Apple 未明确确认删除请求，请核对原日历。', { uncertain: true });
  } catch (error) {
    if (isAbsent(error)) throw davError('原日程已不存在，本次没有删除日程。', { httpStatus: error.httpStatus });
    if (error.httpStatus === 412) throw davError('原日程标识或版本已变化。请重新查询后提交删除。', { httpStatus: 412 });
    throw error;
  }

  try {
    const { response } = await client.request(address, { exactAddress: true, headers: { 'Cache-Control': 'no-cache' } });
    await response.body?.cancel().catch(() => {});
  } catch (error) {
    if (isAbsent(error)) return { data: { ...original.data, deleted: true, verified: true }, undo: restoreInstruction(args.accountId, original) };
    throw davError('已提交删除，但无法核实原资源是否仍存在。请查询原日历。', { httpStatus: error.httpStatus, uncertain: true });
  }
  throw davError('已提交删除，但原资源仍可读取。请查询原日历。', { uncertain: true });
}

async function writeOrdinary(client, calendar, name, args, window) {
  const creating = name === 'icloud_calendar_create';
  if ((creating ? calendar.canCreate : calendar.canUpdate) !== true) throw davError('Apple 未确认对这本日历的写入权限。');
  const { resourceId, uid } = icloudEventIdentity(name, args);
  let document, event, original;
  if (creating) {
    document = new ICAL.Component('vcalendar');
    document.addPropertyWithValue('version', '2.0');
    document.addPropertyWithValue('prodid', '-//TimeSkill//Calendar//EN');
    event = new ICAL.Event();
    event.uid = uid;
    document.addSubcomponent(event.component);
  } else {
    original = await readOriginalVersion(client, calendar, args);
    ({ document, event } = original);
  }
  if (args.title !== undefined) event.summary = args.title;
  if (args.location !== undefined) event.location = args.location;
  event.startDate = ICAL.Time.fromJSDate(new Date(window.start), true);
  event.endDate = ICAL.Time.fromJSDate(new Date(window.end), true);
  const stamp = ICAL.Time.fromJSDate(new Date(), true);
  event.component.updatePropertyWithValue('dtstamp', stamp);
  if (!creating) {
    event.component.updatePropertyWithValue('last-modified', stamp);
    event.sequence = (event.sequence ?? 0) + 1;
  }
  const guard = creating ? { 'If-None-Match': '*' } : { 'If-Match': args.etag };
  const submittedBody = document.toString() + '\r\n';
  let writeResponse;
  try {
    const { response } = await client.request(resourceAddress(calendar.id, resourceId), { method: 'PUT', exactAddress: true,
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', ...guard }, body: submittedBody });
    await response.body?.cancel().catch(() => {});
    if (![200, 201, 204].includes(response.status)) throw davError('Apple 未明确确认写入结果，请核对原日历。', { uncertain: true });
    writeResponse = response;
  } catch (error) {
    if (!creating && error.httpStatus === 412) throw davError('写入前日程已被修改，请重新查询。', { httpStatus: 412 });
    if (!creating || ![409, 412].includes(error.httpStatus)) throw error;
  }
  let actual;
  try {
    actual = await readOrdinary(client, calendar, resourceId);
  } catch (error) {
    throw davError('无法从目标 iCloud 日历读回并核对日程。', { uncertain: Boolean(writeResponse), httpStatus: error.httpStatus });
  }
  if (actual.data.uid !== uid || actual.data.start !== window.start || actual.data.end !== window.end
      || actual.event.summary !== event.summary || actual.event.location !== event.location) {
    throw davError('iCloud 日程与确认的内容不同，请查询原日历。', { uncertain: Boolean(writeResponse), httpStatus: 409 });
  }
  const created = creating && writeResponse?.status === 201;
  if (created || original) {
    const acceptedEtag = strongEtag(writeResponse.headers.get('ETag'));
    const matchesWrite = acceptedEtag ? acceptedEtag === actual.data.etag : actual.body === submittedBody ||
      componentSignature(document.toJSON()) === componentSignature(actual.document.toJSON());
    if (!matchesWrite) throw davError('写入后读到的日程版本已变化，请重新核对原日历。', { uncertain: true });
  }
  if (original) return { data: actual.data, created, undo: restoreInstruction(args.accountId, original, actual.data.etag) };
  if (!created) return { data: actual.data, created };
  return { data: actual.data, created, undo: { name: 'icloud_calendar_delete_event', args: {
    accountId: args.accountId, calendarId: calendar.id, resourceId, uid, etag: actual.data.etag } } };
}

// CalDAV may reorder properties, parameters or sibling components when storing an ICS.
function componentSignature([name, properties, components]) {
  const fields = properties.map(([field, params, ...values]) =>
    JSON.stringify([field, Object.entries(params).sort(([a], [b]) => a.localeCompare(b)), ...values]));
  return JSON.stringify([name, fields.sort(), components.map(componentSignature).sort()]);
}

async function restoreOrdinary(client, calendar, args) {
  const replacing = args.restoreMode === 'replace';
  if (!strongEtag(args.etag) || (replacing ? !strongEtag(args.expectedEtag) : args.restoreMode !== 'recreate' || args.expectedEtag !== undefined)) {
    throw davError('撤回记录缺少可核实的版本条件，请检查原日历。');
  }
  if ((replacing ? calendar.canUpdate : calendar.canCreate) !== true) throw davError('Apple 未确认恢复此日程所需的写入权限。');
  const saved = parseOrdinary(args.originalIcs);
  if (saved.event.uid !== args.uid) throw davError('撤回记录的原始日程 UID 不符。');
  if (replacing) await readOriginalVersion(client, calendar, { ...args, etag: args.expectedEtag });
  const guard = replacing ? { 'If-Match': args.expectedEtag } : { 'If-None-Match': '*' };
  const address = resourceAddress(calendar.id, args.resourceId);
  try {
    const { response } = await client.request(address, { method: 'PUT', exactAddress: true,
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', ...guard }, body: args.originalIcs });
    await response.body?.cancel().catch(() => {});
    if (![200, 201, 204].includes(response.status)) throw davError('Apple 未明确确认日程恢复结果，请核对原日历。', { uncertain: true });
  } catch (error) {
    if (error.httpStatus === 412) throw davError('原资源已被占用或修改，撤回未写入。请核对原日历。', { httpStatus: 412 });
    throw error;
  }
  let actual;
  try { actual = await readOrdinary(client, calendar, args.resourceId); }
  catch (error) { throw davError('已提交恢复，但无法读回原日程。请核对原日历。', { uncertain: true, httpStatus: error.httpStatus }); }
  if (actual.data.uid !== args.uid || (actual.body !== args.originalIcs &&
      componentSignature(actual.document.toJSON()) !== componentSignature(saved.document.toJSON()))) {
    throw davError('读回的日程与原始日程内容不同，请核对原日历。', { uncertain: true });
  }
  return { data: { ...actual.data, restored: true, verified: true } };
}

async function publish(client, calendar, args, window) {
  if (!window.start.endsWith('.000Z') || !window.end.endsWith('.000Z')) {
    throw new Error('iCloud 专注时段须使用整秒时间。');
  }
  const address = eventAddress(calendar.id, args.eventId);
  let created = true;
  try {
    const { response } = await client.request(address, {
      method: 'PUT', headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' },
      body: iCalendarFocusBlock(args, window),
    });
    await response.body?.cancel().catch(() => {});
  } catch (error) {
    if (![409, 412].includes(error.httpStatus)) throw error;
    created = false;
  }
  let event;
  try {
    const { response } = await client.request(address);
    const data = await readBody(response);
    const [component] = calendarComponents(data);
    const items = eventsFromIcal(data, args.eventId, strongEtag(response.headers.get('ETag')), calendar.timeZone, client.username);
    if (items.length === 1 && component?.getFirstPropertyValue('uid') === args.eventId
        && component.getAllProperties('attendee').length === 0
        && !component.getFirstProperty('recurrence-id')
        && !component.getFirstProperty('rrule') && !component.getFirstProperty('rdate')
        && (!component.getFirstProperty('class') || component.getFirstPropertyValue('class')?.toUpperCase() === 'PRIVATE')
        && (args.location === undefined || component.getFirstPropertyValue('location') === args.location)
        && (args.notes === undefined || component.getFirstPropertyValue('description') === args.notes)
        && (args.reminderMinutes === undefined || (args.reminderMinutes === null ? !component.getFirstSubcomponent('valarm') :
          component.getFirstSubcomponent('valarm')?.getFirstPropertyValue('trigger')?.toSeconds?.() === -60 * args.reminderMinutes))) {
      [event] = items;
    }
  } catch (error) {
    throw davError('暂时无法核对 iCloud 日历中的专注时段。', { httpStatus: error.httpStatus, uncertain: true });
  }
  if (!event || event.title !== args.title || !event.busy || event.allDay || event.start !== window.start || event.end !== window.end
      || event.banxingWorkspaceId !== args.workspaceId || event.banxingTaskId !== args.taskId || event.banxingBlockId !== args.blockId) {
    throw davError('iCloud 日历中的事件与确认的专注时段不一致。', { httpStatus: created ? undefined : 409, uncertain: created });
  }
  const undo = event.etag ? { name: 'icloud_calendar_delete', args: { calendarId: calendar.id, eventId: event.id, etag: event.etag } } : undefined;
  return { data: event, undo, created };
}

async function openAccount(env, fetch, requestedZone, fresh = false) {
  const account = credentials(env);
  if (!account) throw davError('【本机账户输入】请核对 Apple 账户登录邮箱和用于 iCloud CalDAV 的 App 专用密码。');
  const auth = `Basic ${Buffer.from(`${account.username}:${account.password}`).toString('base64')}`;
  const client = {
    username: account.username,
    timeZone: requestedZone || validTimeZone(env.AGENT_TIME_ZONE) || 'UTC',
    request: (url, details) => davRequest(url, auth, fetch, details),
  };
  const discovered = await calendarsFor(env, fetch, auth, client, fresh);
  const calendars = discovered.map(calendar => ({ ...calendar, timeZone: calendar.timeZone || client.timeZone }));
  return { client, calendars };
}

// Local import only. Keep the DAV client, credentials and destination URL private.
export async function openIcloudCourseImport(env, fetch = globalThis.fetch) {
  const target = env?.ICLOUD_CALENDAR_ID?.trim();
  if (!target || target === '*') throw davError('请先连接 Apple 日历并选择一个可写日历。');
  const { client, calendars } = await openAccount(env, fetch, 'Asia/Shanghai');
  const calendar = selectCalendar(calendars, target, { write: true });
  if (calendar.canWrite !== true) throw davError('Apple 未确认所选日历可写，请检查此日历的权限。');
  return {
    name: calendar.name,
    timeZone: calendar.timeZone,
    async list(range) {
      const result = await listEvents(client, calendar, normalizedRange(range), true);
      return result.data.items;
    },
    async create(resourceKey, body) {
      if (!/^[a-f0-9]{64}$/.test(resourceKey)) throw new Error('课程文件名无效。');
      const { response } = await client.request(eventAddress(calendar.id, resourceKey), {
        method: 'PUT', headers: { 'If-None-Match': '*', 'Content-Type': 'text/calendar; charset=utf-8' }, body,
      });
      await response.body?.cancel().catch(() => {});
    },
  };
}

export async function callIcloudCalendar(name, args, { env = process.env, fetch = globalThis.fetch } = {}) {
  validateArgs(name, args);
  const deleting = name === 'icloud_calendar_delete_event';
  const restoring = name === 'icloud_calendar_restore_event';
  const ordinaryWrite = deleting || restoring || name === 'icloud_calendar_create' || name === 'icloud_calendar_update';
  const window = args.start && (ordinaryWrite ? icloudEventRange(args) : normalizedRange(args));
  const requestedZone = validTimeZone(args.timeZone);
  if (args.timeZone && !requestedZone) throw new Error('iCloud 日历时区须为有效的 IANA 标识。');
  const ordinary = ordinaryWrite || name === 'icloud_calendar_get';
  const accountId = credentials(env) ? icloudAccountId(env) : undefined;
  if (accountId && ordinaryWrite && args.accountId !== accountId) {
    throw davError('已连接的 iCloud 账户已变化，请重新发现目标日历。');
  }
  const { client, calendars } = await openAccount(env, fetch, requestedZone, ordinary || name === 'icloud_calendar_discover');
  if (name === 'icloud_calendar_discover') return { data: { accountId, calendars } };
  if (name === 'icloud_calendar_list') {
    const calendar = selectCalendar(calendars, args.calendarId || env.ICLOUD_CALENDAR_ID?.trim());
    const result = await listEvents(client, calendar, window);
    result.data.accountId = accountId;
    return result;
  }
  if (ordinary) {
    const calendar = calendars.find(item => item.id === args.calendarId);
    if (!calendar) throw davError('请使用当前 iCloud 账户中已发现的日历编号。');
    let result;
    if (restoring) result = await restoreOrdinary(client, calendar, args);
    else if (deleting) result = await deleteOrdinary(client, calendar, args);
    else if (name === 'icloud_calendar_get') result = { data: (await readOrdinary(client, calendar, args.resourceId)).data };
    else result = await writeOrdinary(client, calendar, name, args, window);
    result.data.accountId = accountId;
    return result;
  }
  const target = collectionUrl(args.calendarId);
  const calendar = selectCalendar(calendars, target, { write: true });
  if (name === 'banxing_icloud_focus_publish') return publish(client, calendar, args, window);
  if (!strongEtag(args.etag)) throw new Error('缺少可安全撤销 iCloud 日程的版本标识。');
  const { response } = await client.request(eventAddress(calendar.id, args.eventId), { method: 'DELETE', headers: { 'If-Match': args.etag } });
  await response.body?.cancel().catch(() => {});
  return { data: { undone: true } };
}
