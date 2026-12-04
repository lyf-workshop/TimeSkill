import { createHash, randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import { createState, runTool, toolDefinitions } from '../shared/timeagent.mjs';
import { catalogNameKey, eventPage, range } from '../shared/timeagent-model.mjs';
import { shortcutRequirements } from '../shared/timeagent-shortcuts.mjs';
import { academicEvents } from './academic.mjs';
import { toolEnabled } from './skill-catalog.mjs';
import { calendarEventsForDisplay, localDay, localParts, RequestError, shiftDay } from './workspace.mjs';

const campus = 'Asia/Shanghai';
const auditLimit = 100;
const receiptLimit = 1000;
const receiptTtl = 30 * 86400_000;
const requestIdPattern = /^[a-zA-Z0-9_.:-]{1,100}$/;
const redactKey = /password|secret|token|authorization|cookie|apikey|api_key|credential|dataBase64/i;
export const agentSource = id => 'Agent · ' + id;
export const timeAgentDefinitions = toolDefinitions.map(tool => ({
  timeAgentTool: tool.name, name: 'timeagent_' + tool.name, description: tool.description,
  schema: tool.inputSchema, write: Boolean(tool.write),
}));
const ajv = new Ajv({ strict: false, ownProperties: true });
const validators = new Map(timeAgentDefinitions.map(tool => [tool.timeAgentTool, ajv.compile(tool.schema)]));

function wall(value) {
  const date = new Date(value);
  if (!Number.isFinite(+date)) return null;
  const p = localParts(date, campus);
  return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute;
}

const calendarProviders = new Map([['icloud-calendar', 'iCloud 日历'], ['google-calendar', 'Google 日历']]);

function workspaceCalendars(workspace, localCalendars) {
  const books = new Map([['local', { id: 'local', name: '工作台日历', provider: 'local' }]]);
  for (const calendar of localCalendars) books.set(calendar.id, calendar);
  const index = new Map();
  const snapshots = workspace.jobs?.calendarSources ?? {};
  function book(provider, calendarId, name) {
    const key = JSON.stringify([provider, calendarId ?? null]);
    const prior = index.get(key);
    if (prior) return prior;
    const id = createHash('sha256').update(key).digest('hex').slice(0, 24);
    books.set(id, { id, provider, name: name || calendarProviders.get(provider) });
    index.set(key, id);
    return id;
  }
  for (const provider of calendarProviders.keys()) {
    const snapshot = snapshots[provider];
    if (!snapshot) continue;
    const calendars = snapshot.calendarId === '*' ? snapshot.calendars ?? [] : [snapshot];
    for (const item of calendars) if (item.calendarId) book(provider, item.calendarId, item.name);
  }
  function eventBook(event) {
    if (!calendarProviders.has(event.source)) return 'local';
    const snapshot = snapshots[event.source];
    // Older single-calendar snapshots persisted their collection only on the snapshot.
    const savedId = snapshot?.calendarId;
    const previousId = savedId && savedId !== '*' && event.id.startsWith(event.source + ':' + savedId + ':') ? savedId : undefined;
    return book(event.source, event.calendarId || previousId, event.calendarName);
  }
  // Include mirrored events outside the current window and older all-calendar snapshots.
  for (const event of workspace.events) eventBook(event);
  return { calendars: [...books.values()], eventBook };
}

// Older academic calendars can contain alternating weeks, holidays and rescheduled
// sessions. Materialize those occurrences with the original schedule rules.
function legacyEvents(workspace, today, eventBook) {
  if (!workspace.events.length && !workspace.courses.length && !workspace.recurringEvents.length) return [];
  const from = [shiftDay(today, -93), ...workspace.terms.map(term => term.startDate)].sort()[0];
  const until = [shiftDay(today, 365), ...workspace.terms.map(term => term.endDate)].sort().at(-1);
  const mergedBooks = new Map();
  const dated = calendarEventsForDisplay({ ...workspace, recurringEvents: [] }, { startDate: from, endDate: until, onMerge(original, copy) {
    const ids = mergedBooks.get(original.id) ?? new Set([eventBook(original)]);
    ids.add(eventBook(copy));
    mergedBooks.set(original.id, ids);
  } });
  const rolling = academicEvents({ recurringEvents: workspace.recurringEvents }, shiftDay(today, -93), shiftDay(today, 365));
  return [...dated, ...rolling]
    .filter(event => event.busy !== false && event.transparency !== 'transparent' && event.showAs !== 'free'
      && !['cancelled', 'canceled'].includes(event.status))
    .map(event => ({
      id: 'legacy:' + event.id, title: event.title, start: wall(event.start), end: wall(event.end),
      calendarId: eventBook(event),
      ...(mergedBooks.get(event.id)?.size > 1 && { calendarIds: [...mergedBooks.get(event.id)] }),
      type: event.source === 'course' && event.courseType === 'exam' ? 'exam'
        : event.source === 'course' || event.type === 'course' ? 'course' : 'personal',
      location: event.location || '', fixed: event.fixed !== false, repeat: 'none', until: null,
      allDay: Boolean(event.allDay && wall(event.start)?.endsWith('T00:00') && wall(event.end)?.endsWith('T00:00')), readOnly: true,
    })).filter(event => event.start && event.end && event.start < event.end);
}

function nativeState(workspace) {
  const today = localDay(new Date(), campus);
  const { calendars, ...saved } = workspace.timeAgent ?? createState({ sample: false, today });
  return { ...saved, today, categories: saved.categories ?? [], shortcuts: saved.shortcuts ?? [], shortcutRuns: saved.shortcutRuns ?? [],
    planningRules: saved.planningRules ?? [] };
}

export function readTimeAgent(workspace) {
  const { localCalendars = [], ...state } = nativeState(workspace);
  const { calendars, eventBook } = workspaceCalendars(workspace, localCalendars);
  return { ...state, workspaceId: workspace.workspaceId, calendars, events: [...state.events, ...legacyEvents(workspace, state.today, eventBook)] };
}

function storeNative(workspace, state) {
  const { calendars, workspaceId, ...native } = state;
  workspace.timeAgent = { ...native, localCalendars: calendars.filter(book => book.provider === 'local' && book.id !== 'local'),
    events: state.events.filter(event => !event.id.startsWith('legacy:')) };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

// Audit entries can contain provider text and file attachments. Preserve their
// shape and useful values within a bounded summary, never store raw attachments.
function summary(value, remaining = { count: 150, chars: 8000 }, depth = 0) {
  if (remaining.count-- <= 0 || remaining.chars <= 0 || depth > 8) return '…';
  if (typeof value === 'string') {
    const limit = Math.min(1536, remaining.chars);
    remaining.chars -= Math.min(value.length, limit);
    return value.length > limit ? value.slice(0, limit) + '…' : value;
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, 35).map(item => summary(item, remaining, depth + 1));
    if (value.length > 35) items.push({ omitted: value.length - 35 });
    return items;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'originalIcs').slice(0, 45).map(([key, item]) =>
      [key.slice(0, 100), redactKey.test(key) ? '[已隐藏]' : summary(item, remaining, depth + 1)]));
  }
  return value ?? null;
}

function auditEntry(source, tool, args, result, status, diff = []) {
  return { id: randomUUID(), time: new Date().toISOString(), source, tool: typeof tool === 'string' ? tool.slice(0, 80) : 'invalid_request',
    params: summary(args), result: summary(result), status, diff, undoable: false };
}

function prepend(state, entry) {
  return { ...state, history: [entry, ...state.history].slice(0, auditLimit) };
}

export function recordExternalCall(store, client, tool, args, result, status, before) {
  store.mutate(workspace => {
    let output = result;
    if (tool === 'list_tools' && Array.isArray(result?.tools)) output = { apiVersion: result.apiVersion, tools: result.tools.map(t => t.name) };
    const diff = [];
    if (result?.approvalId && before && !before.approvals.some(item => item.id === result.approvalId)) {
      diff.push({ collection: 'approvals', id: result.approvalId, before: null,
        after: { id: result.approvalId, title: result.title, status: result.status } });
    }
    if (before && result?.eventsSynced !== undefined) {
      const provider = result.provider ?? 'google-calendar';
      const old = new Map(before.events.filter(event => event.source === provider).map(event => [event.id, event]));
      const next = new Map(workspace.events.filter(event => event.source === provider).map(event => [event.id, event]));
      for (const id of new Set([...old.keys(), ...next.keys()])) {
        if (JSON.stringify(old.get(id)) !== JSON.stringify(next.get(id))) {
          diff.push({ collection: 'events', id, before: summary(old.get(id)), after: summary(next.get(id)) });
        }
      }
    }
    workspace.timeAgent = prepend(nativeState(workspace), auditEntry(agentSource(client), tool, args, output, status, diff));
  });
}

function calendarCoverage(workspace, state, calendar, tool, args, result) {
  if (args.calendarScope === 'workspace') {
    return { scope: 'workspace-only', message: '按个人浏览器日历中已有的日程和排程规则计算，未记录的安排需另行核对。' };
  }
  const { start, end } = range(state, args);
  const snapshot = calendar && workspace.jobs.calendarSources?.[calendar.id];
  if (snapshot?.start && snapshot.end && snapshot.setting === calendar.setting &&
      wall(snapshot.start) <= start && wall(snapshot.end) >= end) {
    return { scope: 'calendar-snapshot', syncedAt: snapshot.syncedAt, message: '所查范围已包含在最近保存的常用日历快照中。' };
  }
  const hasRecords = tool === 'find_free_time'
    ? Boolean(result.ruleNotes?.length || eventPage(state, { start, end, limit: 1 }).events.length)
    : result.events.length > 0;
  if (hasRecords) return { scope: 'workspace-only', message: '结果依据工作台记录，暂未核实整个查询时段的手机日程。' };
  return { scope: 'unknown', message: '目前没有足够记录判断是否有课或真的有空。可提供课表、.ics 文件或连接常用日历来核对。' };
}

export function runWorkspaceTool(store, input, source, { external = false, allowedTools, calendar } = {}) {
  const { tool, arguments: args = {}, requestId } = input;
  const transport = {
    ...(external && { externalTool: 'timeagent_' + String(tool).slice(0, 80) }),
    ...(typeof requestId === 'string' && requestIdPattern.test(requestId) && { requestId }),
  };
  const response = store.mutate(workspace => {
    const state = readTimeAgent(workspace);
    try {
      const validate = validators.get(tool);
      if (!validate) throw new RequestError('未知的 TimeSkill 工具。', 404);
      if (!validate(args)) throw new RequestError('工具参数不符合接口定义。');
      if (requestId !== undefined && (typeof requestId !== 'string' || !requestIdPattern.test(requestId))) {
        throw new RequestError('请求 ID 格式无效。');
      }
      const shortcut = tool === 'run_shortcut';
      const write = timeAgentDefinitions.find(item => item.timeAgentTool === tool).write && !(shortcut && args.preview);
      const signature = write && requestId ? createHash('sha256').update(JSON.stringify([tool, canonical(args)])).digest('hex') : null;
      if (signature) workspace.timeAgentReceipts = (workspace.timeAgentReceipts ?? []).filter(item => item.at > Date.now() - receiptTtl);
      const prior = signature && workspace.timeAgentReceipts.find(item => item.source === source && item.requestId === requestId);
      if (prior && prior.signature !== signature) throw new RequestError('该请求 ID 已用于另一组参数。', 409);
      function checkCourseRemoval(result) {
        if (external && tool === 'import_ics' && args.replacePdfCourses && result.removed &&
            (!allowedTools?.has('timeagent_delete_event') || !toolEnabled(workspace,'timeagent_delete_event'))) {
          throw new RequestError('替换旧教学周需要删除日程权限。',403);
        }
      }
      // A successful create becomes an update on the next execution. A retry
      // must recheck the original operation's grants, including after restart.
      let requiredTools;
      const completingSteps = tool === 'update_task' && args.completedSteps;
      const presetCategory = tool === 'save_shortcut' && args.steps?.some(step => step.categoryId === '@create-debate');
      if (external && (shortcut || completingSteps || presetCategory)) {
        if (prior) requiredTools = prior.requiredTools;
        else if (shortcut) requiredTools = shortcutRequirements(state,args);
        else if (completingSteps) requiredTools = ['save_subtasks'];
        else {
          const category = state.categories.find(item => catalogNameKey(item.name) === '辩论');
          requiredTools = !category ? ['create_category'] : category.archived ? ['update_category'] : [];
        }
        const available = name => allowedTools?.has('timeagent_' + name) && toolEnabled(workspace, 'timeagent_' + name);
        if (!available(tool) || !Array.isArray(requiredTools) || !requiredTools.every(available)) {
          throw new RequestError('此快捷操作包含未获授权的工具。', 403);
        }
      }
      if (prior) {
        checkCourseRemoval(prior.result);
        const entry = { ...auditEntry(source, tool, args, { replayed: true, originalEntryId: prior.entryId }, 'success'), ...transport };
        const next = prepend(state, entry);
        storeNative(workspace, next);
        return { state: next, result: prior.result };
      }
      if (external && tool === 'undo_action' && !state.history.some(entry => entry.id === args.id && entry.source === source)) {
        throw new RequestError('没有可供当前客户端撤销的这条记录。', 404);
      }
      if (['update_event', 'delete_event'].includes(tool) && state.events.some(event => event.id === args.id && event.readOnly)) {
        throw new RequestError('此日程来自课表或已连接的日历，请在原工作台或来源日历更新。', 409);
      }
      const isolatedHistory = external && tool === 'list_audit';
      const scoped = isolatedHistory ? { ...state, history: state.history.filter(entry => entry.source === source) } : state;
      const outcome = runTool(scoped, tool, args, { source });
      checkCourseRemoval(outcome.result);
      if (external && ['get_timetable', 'find_free_time', 'list_events'].includes(tool)) {
        const coverage = calendarCoverage(workspace, state, calendar, tool, args, outcome.result);
        outcome.result.coverage = coverage;
        outcome.entry.result.coverage = coverage;
      }
      if (outcome.entry.diff.some(change => change.collection === 'events' && change.id.startsWith('legacy:'))) {
        throw new RequestError('此日程来自课表或已连接的日历，请在原工作台或来源日历更新。', 409);
      }
      Object.assign(outcome.entry, transport);
      const next = isolatedHistory ? prepend(state, outcome.entry) : outcome.state;
      storeNative(workspace, next);
      if (signature) {
        workspace.timeAgentReceipts.push({ at: Date.now(), source, requestId, signature, result: outcome.result, entryId: outcome.entry.id,
          ...(requiredTools && { requiredTools }) });
        if (workspace.timeAgentReceipts.length > receiptLimit) workspace.timeAgentReceipts.shift();
      }
      return { state: next, result: outcome.result };
    } catch (cause) {
      const status = Number.isInteger(cause.status) && cause.status >= 400 && cause.status <= 599 ? cause.status : 500;
      const error = new RequestError(status === 500 ? '服务暂时无法执行工具。' : cause.message, status);
      const entry = { ...auditEntry(source, tool, args, { error: error.message }, 'error'), ...transport };
      storeNative(workspace, prepend(state, entry));
      error.timeAgentLogged = true;
      return { error };
    }
  });
  if (response.error) throw response.error;
  return response;
}
