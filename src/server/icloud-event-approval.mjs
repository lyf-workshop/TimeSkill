import { RequestError } from './workspace.mjs';
import { icloudEventIdentity, icloudEventRange } from './icloud-calendar.mjs';
import { resolveIcloudCalendar } from './icloud-destination.mjs';
import { activeIcloudPreference } from './icloud-preferences.mjs';

const writesLiveEvent = name => name === 'icloud_calendar_create' || name === 'icloud_calendar_update';
export const isIcloudEventWrite = name => writesLiveEvent(name) || name === 'icloud_calendar_delete_event';
export const icloudShiftTool = {
  name: 'icloud_calendar_shift', approvalTool: 'icloud_calendar_update', provider: 'icloud-calendar', write: true,
  description: '将刚才成功写入 iCloud 的那一场日程按分钟推迟（正数）或提前（负数）。只需上一次已批准的 approvalId 和分钟数；服务器保持原时长，自动计算新起止时间。',
  schema: { type: 'object', additionalProperties: false, required: ['sourceApprovalId', 'minutes'],
    properties: { sourceApprovalId: { type: 'string', minLength: 1, maxLength: 80, description: '原事件上一次成功写入或改期的 approvalId。' },
      minutes: { type: 'integer', description: '推迟传正数，提前传负数。例如推迟半小时传 30。' } } },
};

const label = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim();

export function eventFromApproval(state, args, clientId, accountId, calendarBinding) {
  const { sourceApprovalId, minutes, ...update } = args;
  const item = state.approvals.find(candidate => candidate.id === sourceApprovalId && candidate.requestedBy === clientId);
  const readback = item?.readback;
  if (item?.status !== 'approved' || !writesLiveEvent(item.action.name) || readback?.accountId !== accountId ||
      (item.action.calendarBinding !== undefined && item.action.calendarBinding !== calendarBinding)) {
    throw new RequestError('找不到本客户端在当前账户写入成功的这条回执。请调用 icloud_calendar_list 查询原日历和日期，使用实际返回的事件标识。', 409);
  }
  for (const key of ['accountId', 'calendarId', 'resourceId', 'uid', 'etag']) {
    if (!readback[key] || (update[key] !== undefined && update[key] !== readback[key])) {
      throw new RequestError('事件标识与原回执不一致，请调用 icloud_calendar_list 重新查询这条事件。', 409);
    }
    update[key] = readback[key];
  }
  if (minutes !== undefined) {
    if (!Number.isSafeInteger(minutes) || minutes === 0) throw new RequestError('请给出提前或推迟的非零整数分钟数。');
    for (const key of ['start', 'end']) {
      const time = new Date(Date.parse(readback[key]) + minutes * 60_000);
      if (!Number.isFinite(time.getTime())) throw new RequestError('移动后的日期超出支持范围。');
      update[key] = time.toISOString();
    }
  }
  return update;
}

export async function previewIcloudEvent(name, args, env, call, getState) {
  const updating = name === 'icloud_calendar_update';
  const deleting = name === 'icloud_calendar_delete_event';
  if (!deleting) {
    try { icloudEventRange(args); } catch (error) { throw new RequestError(error.message); }
  }
  const { data } = await call('icloud_calendar_discover', {}, { env });
  if (data?.accountId !== args.accountId) throw new RequestError('发现日历时账户已变化，请刷新日历列表。', 409);
  const preference = args.preferenceLabel ? activeIcloudPreference(getState(), args.accountId, args.preferenceLabel) : undefined;
  if (args.preferenceLabel && !preference) throw new RequestError('此账户没有已启用的这条分类偏好，请重新选择日历。', 409);
  const calendar = resolveIcloudCalendar(data.calendars, args.calendarName || args.calendarId
    ? args : { calendarId: preference?.calendarId });
  if (preference && preference.calendarId !== calendar.id) throw new RequestError('指定的日历和已保存偏好的目标不一致，请选择本次目标。', 409);
  const permission = deleting ? calendar.canDelete : (updating ? calendar.canUpdate : calendar.canCreate) ?? calendar.canWrite;
  if (permission !== true) {
    throw new RequestError('请重新列出 iCloud 日历，选择已确认有相应写入权限的日历编号。', 409);
  }
  let original;
  if (updating || deleting) {
    try {
      const result = await call('icloud_calendar_get', { calendarId: calendar.id, resourceId: args.resourceId }, { env });
      original = result.data;
    } catch (error) {
      throw new RequestError(`无法从原日历读取可修改的日程。请调用 icloud_calendar_list 核对记录。${String(error.message).slice(0, 180)}`, 409);
    }
    if (original?.accountId !== args.accountId || original.calendarId !== calendar.id || original.resourceId !== args.resourceId ||
      original.uid !== args.uid || original.etag !== args.etag) {
      throw new RequestError('这条 iCloud 日程已变化，请调用 icloud_calendar_list 重新查询原日历，再提交提案。', 409);
    }
  }
  const eventTitle = label(args.title ?? original?.title);
  const detail = [`账户　${label(env.ICLOUD_CALENDAR_USERNAME)}`, `日历　${label(calendar.name)}`, `日历标识　${calendar.id}`];
  if (original) detail.push(`原日程　${label(original.title)}　${original.start} – ${original.end}`, `原事件 UID　${label(original.uid)}`);
  if (!deleting) detail.push(`标题　${eventTitle}`, `开始　${args.start}`, `结束　${args.end}`);
  const location = args.location ?? original?.location;
  if (location) detail.push(`地点　${label(location)}`);
  if (preference) detail.push(`分类偏好　${label(preference.label)}`);
  const operation = deleting ? '删除' : updating ? '修改' : '新建';
  return { title: `${operation} iCloud › ${label(calendar.name)} › ${eventTitle}`, detail: detail.join('\n'), calendarId: calendar.id,
    preview: { calendarId: calendar.id, calendarName: calendar.name, title: eventTitle,
      start: deleting ? original.start : args.start, end: deleting ? original.end : args.end,
      ...(updating && { previous: { title: original.title, start: original.start, end: original.end } }) },
    ...(deleting && { originalEvent: { calendarId: calendar.id, calendarName: calendar.name,
      title: original.title, start: original.start, end: original.end } }) };
}

export function verifiedIcloudReceipt(name, args, event, originalEvent) {
  const identity = icloudEventIdentity(name, args);
  const deleting = name === 'icloud_calendar_delete_event';
  const expected = deleting ? originalEvent : args;
  if (event?.accountId !== args.accountId || event.calendarId !== args.calendarId || !event.calendarName || !event.etag ||
      event.resourceId !== identity.resourceId || event.uid !== identity.uid ||
      (deleting && (event.deleted !== true || event.verified !== true || event.etag !== args.etag)) ||
      !expected || !event.title || (expected.title !== undefined && event.title !== expected.title) ||
      (args.location !== undefined && (event.location ?? '') !== args.location) ||
      Date.parse(event.start) !== Date.parse(expected.start) || Date.parse(event.end) !== Date.parse(expected.end)) {
    throw Object.assign(new Error('iCloud 写入后的读回记录与提案不符，请重新查询目标日历核对。'), { uncertain: true });
  }
  const { accountId, calendarId, calendarName, resourceId, uid, etag, title, start, end, location } = event;
  return { accountId, calendarId, calendarName, resourceId, uid, etag, title, start, end, ...(location && { location }),
    ...(deleting && { deleted: true, verified: true }) };
}
