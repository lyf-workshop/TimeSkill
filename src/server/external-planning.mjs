import { createHash } from 'node:crypto';
import { addMinutes, dateTime, DAY, epoch, freeWindows, MINUTE, shiftDay, wall, ZONE } from '../shared/timeagent-model.mjs';
import { approvalResult, decideApproval, getDelegatedTools, stageApproval } from './agent.mjs';
import { getIntegrations } from './integrations.mjs';
import { readTimeAgent } from './timeagent-service.mjs';
import { asInstant, cleanText, RequestError } from './workspace.mjs';

const sources = new Map([['feishu', { name: '飞书任务', tool: 'feishu_tasks_list' }],
  ['google-tasks', { name: 'Google Tasks', tool: 'google_tasks_list' }]]);
const calendars = new Map([['local', '个人工作台日历'], ['google-calendar', 'Google 日历'], ['icloud-calendar', 'iCloud 日历']]);
const durations = [15, 30, 45, 60, 90, 120];
const sourceClient = '工作台跨应用排程';
const campusWall = ms => wall(ms + 480 * MINUTE);
const instant = value => new Date(epoch(value) - 480 * MINUTE).toISOString();
const enabled = (env, id) => getIntegrations(env).some(provider => provider.id === id && provider.configured);

async function read(call, tool, args, env) {
  try { return (await call(tool, args, { env })).data; }
  catch (error) { throw new RequestError(String(error.message).slice(0, 300), 502); }
}

async function taskPage(call, env, provider, pageToken) {
  const source = sources.get(provider);
  if (!source || !enabled(env, provider)) throw new RequestError('请先连接所选任务应用。', 409);
  const args = pageToken ? { pageToken: cleanText(pageToken, '任务分页标识', 1000) } : {};
  const data = await read(call, source.tool, args, env);
  if (!Array.isArray(data?.items)) throw new RequestError('应用没有返回可核对的任务列表。', 502);
  const tasks = data.items.filter(t => typeof t.id === 'string' && typeof t.title === 'string' && t.title.trim()
    && !t.completed && t.status !== 'completed').map(t => ({
      id: t.id, title: t.title, due: t.dueDateOnly && t.due ? campusWall(Date.parse(t.due)).slice(0,10) : t.due || null, provider, pageToken: pageToken || '',
    }));
  return { tasks, nextPageToken: data.nextPageToken || '' };
}

async function readTask(call, env, input) {
  const { tasks } = await taskPage(call, env, input.provider, input.pageToken);
  const task = tasks.find(t => t.id === input.taskId);
  if (!task) throw new RequestError('原任务已完成、已移除或列表发生变化，请重新读取。', 409);
  return task;
}

async function icloudTargets(call, env) {
  if (!enabled(env, 'icloud-calendar')) throw new RequestError('请先连接 iCloud 日历。', 409);
  const data = await read(call, 'icloud_calendar_discover', {}, env);
  if (!data?.accountId || !Array.isArray(data.calendars)) throw new RequestError('无法核对 iCloud 日历账户。', 502);
  return data.calendars.filter(c => (c.canCreate ?? c.canWrite) === true)
    .map(c => ({ provider: 'icloud-calendar', calendarId: c.id, name: c.name, accountId: data.accountId }));
}

async function destination(call, env, input) {
  if (input.target === 'local') return { provider: 'local', name: calendars.get('local') };
  if (input.target === 'google-calendar' && enabled(env, input.target)) {
    const calendarId = env.GOOGLE_CALENDAR_ID?.trim() || 'primary';
    return { provider: input.target, calendarId, name: 'Google 日历 · ' + calendarId };
  }
  if (input.target === 'icloud-calendar') {
    const calendar = (await icloudTargets(call, env)).find(c => c.calendarId === input.calendarId);
    if (calendar) return calendar;
  }
  throw new RequestError('请选择已连接且可写的日历。', 409);
}

function timeLimit(task) {
  if (!task.due) return Infinity;
  // Google Tasks supplies only a date; the full due day is available.
  const end = /^\d{4}-\d{2}-\d{2}$/.test(task.due) ? instant(shiftDay(task.due, 1) + 'T00:00') : task.due;
  const ms = Date.parse(end);
  if (!Number.isFinite(ms)) throw new RequestError('来源应用返回的截止时间无效。', 502);
  return ms;
}

async function remoteBusy(call, env, target, start, end) {
  if (target.provider === 'local') return [];
  const google = target.provider === 'google-calendar';
  const args = { start: instant(start), end: instant(end), calendarId: target.calendarId, ...(!google && { timeZone: ZONE }) };
  const all = [], tokens = new Set();
  let pageToken;
  do {
    const data = await read(call, google ? 'google_calendar_list' : 'icloud_calendar_list', { ...args, ...(pageToken && { pageToken }) }, env);
    if (!Array.isArray(data?.items) || data.calendarId !== target.calendarId || (!google && data.accountId !== target.accountId))
      throw new RequestError('无法核对目标日历的忙闲时间。', 502);
    for (const item of data.items) {
      if (item.busy === false || item.status === 'cancelled') continue;
      const zone = data.timeZone || ZONE;
      const from = Date.parse(asInstant(item.start, zone, '日程开始')), to = Date.parse(asInstant(item.end, zone, '日程结束'));
      all.push({ start: campusWall(from), end: campusWall(Math.ceil(to / MINUTE) * MINUTE), repeat: 'none' });
    }
    pageToken = data.nextPageToken;
    if (pageToken && (tokens.has(pageToken) || tokens.size >= 25)) throw new RequestError('目标日历分页不完整。', 502);
    tokens.add(pageToken);
  } while (pageToken);
  return all;
}

function windows(workspace, start, end, busy) {
  const state = readTimeAgent(workspace);
  const blocks = workspace.plan.blocks.map(b => ({ start: campusWall(Date.parse(b.start)), end: campusWall(Date.parse(b.end)), repeat: 'none' }));
  for (const item of workspace.approvals) {
    if (['executing', 'uncertain'].includes(item.status) && item.externalPlan) blocks.push(item.externalPlan);
  }
  return freeWindows({ ...state, events: [...state.events, ...busy, ...blocks] }, { start, end });
}

export function verifyExternalWindow(workspace, plan, busy = []) {
  if (Date.parse(instant(plan.start)) <= Date.now() || !windows(workspace, plan.start, plan.end, busy)
    .some(w => w.start <= epoch(plan.start) && w.end >= epoch(plan.end)))
    throw new RequestError('该时段已开始或被占用，请重新查找空档。', 409);
}

export async function recheckExternalPlan(call, env, plan) {
  const task = await readTask(call, env, plan);
  if (task.title !== plan.title || task.due !== plan.due || (env.AGENT_MANAGED_PROVIDER_BINDINGS?.[plan.provider] || '') !== plan.binding)
    throw new RequestError('来源任务或账户已变化，请重新读取并安排。', 409);
  const target = await destination(call, env, plan);
  if (target.calendarId !== plan.calendarId || target.accountId !== plan.accountId || target.name !== plan.targetName)
    throw new RequestError('目标日历已发生变化，请重新选择。', 409);
  return remoteBusy(call, env, target, plan.start, plan.end);
}

function receipt(item, workspace) {
  const { sourceName, taskId, title, due, targetName, start, end } = item.externalPlan;
  const execution = workspace.activity.find(record => record.approvalId === item.id && record.undo);
  const reversed = execution?.undone ? {status:'undone', message:'这次安排已撤销。'} :
    execution?.status === 'undoing' ? {status:'undoing', message:'正在撤销这次安排。'} :
    item.status === 'approved' && execution?.status === 'uncertain' ? {status:'uncertain', message:'撤销结果有待核对，请查看目标日历。'} : {};
  return { ...approvalResult(item), ...reversed, plan: { sourceName, taskId, title, eventTitle: item.action.args.title, due, targetName, start, end }, detail: item.detail };
}

export async function externalPlanning(store, env, call, input, afterWrite = () => {}) {
  const { operation } = input;
  if (operation === 'status') {
    const proposal = input.approvalId && store.get().approvals.find(a => a.id === input.approvalId && a.externalPlan);
    return {
      sources: [...sources].map(([id, source]) => ({ id, name: source.name, configured: enabled(env, id) })),
      targets: [...calendars].filter(([id]) => id === 'local' || enabled(env, id)).map(([id, name]) => ({ id, name })),
      ...(proposal && { proposal: receipt(proposal, store.get()) }),
    };
  }
  if (operation === 'tasks') return taskPage(call, env, input.provider, input.pageToken);
  if (operation === 'icloud') return { calendars: await icloudTargets(call, env) };
  if (operation === 'decide') {
    const lookup = () => store.get().approvals.find(a => a.id === input.approvalId && a.externalPlan);
    const item = lookup();
    if (!item) throw new RequestError('未找到任务安排提案。', 404);
    if (!['approve', 'reject'].includes(input.decision)) throw new RequestError('确认决定无效。');
    if (item.status === 'pending') afterWrite(await decideApproval(store, item.id, input.decision, env, call));
    return receipt(lookup(), store.get());
  }
  if (!['slots', 'prepare'].includes(operation)) throw new RequestError('未知任务排程操作。', 404);
  if (!durations.includes(input.minutes)) throw new RequestError('请选择可用的安排时长。');
  const task = await readTask(call, env, input);
  const target = await destination(call, env, input);
  const now = Date.now();
  const start = campusWall(Math.ceil((now + 1) / (15 * MINUTE)) * 15 * MINUTE);
  const end = campusWall(Math.min(now + 7 * DAY, timeLimit(task)));
  if (operation === 'slots') {
    const slots = [];
    if (start < end) {
      const remote = await remoteBusy(call, env, target, start, end);
      for (const w of windows(store.get(), start, end, remote)) {
        const first = Math.ceil(w.start / (15 * MINUTE)) * 15 * MINUTE;
        for (let at = first; at <= w.end - input.minutes * MINUTE && at <= first + 120 * MINUTE && slots.length < 12; at += Math.max(60, input.minutes) * MINUTE)
          slots.push({ start: wall(at), end: wall(at + input.minutes * MINUTE) });
        if (slots.length >= 12) break;
      }
    }
    return { task, target, slots };
  }
  const selected = dateTime(input.start);
  const finish = addMinutes(selected, input.minutes);
  if (selected < start || finish > end) throw new RequestError('所选时段超出一周范围或任务截止时间。', 409);
  const plan = { provider: task.provider, sourceName: sources.get(task.provider).name, taskId: task.id, pageToken: task.pageToken,
    title: task.title, due: task.due, binding: env.AGENT_MANAGED_PROVIDER_BINDINGS?.[task.provider] || '',
    target: target.provider, targetName: target.name, calendarId: target.calendarId, accountId: target.accountId, start: selected, end: finish };
  // A retried prepare reopens the same stored proposal, including after the calendar was written.
  const base = createHash('sha256').update(JSON.stringify([plan.provider, plan.taskId, plan.title, plan.due, plan.binding,
    plan.target, plan.calendarId, plan.accountId, plan.start, plan.end])).digest('hex');
  const existing = store.get();
  const matches = existing.approvals.filter(a => a.requestedBy === sourceClient && a.externalPlan && a.action.requestId.startsWith(base + '.'));
  for (const match of matches) {
    const previous = receipt(match, existing);
    if (!['rejected','failed','undone'].includes(previous.status)) return previous;
  }
  const busy = await remoteBusy(call, env, target, selected, finish);
  verifyExternalWindow(store.get(), plan, busy);
  const tool = { local: 'create_event', 'google-calendar': 'google_calendar_create', 'icloud-calendar': 'icloud_calendar_create' }[target.provider];
  const args = { title: task.title.slice(0, 200), start: instant(selected), end: instant(finish) };
  const reference = plan.sourceName + ' · ' + task.id;
  if (target.provider === 'local') args.notes = reference;
  else Object.assign(args, { calendarId: target.calendarId }, target.accountId ? { accountId: target.accountId } : { description: reference });
  const definition = getDelegatedTools(env).find(d => d.name === tool);
  const result = await stageApproval(store, definition, args, env, { clientId: sourceClient, requestId: base + '.' + matches.length, call, externalPlan: plan });
  const workspace = store.get();
  return receipt(workspace.approvals.find(a => a.id === result.approvalId), workspace);
}
