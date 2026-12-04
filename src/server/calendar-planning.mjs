import { createHash } from 'node:crypto';
import { academicEvents } from './academic.mjs';
import { getIntegrations } from './integrations.mjs';
import { asInstant, localDay, planningHorizonDays, rebuildPlan, recordActivity, RequestError, shiftDay } from './workspace.mjs';

const google = {
  id: 'google-calendar', name: 'Google 日历', list: 'google_calendar_list', publish: 'banxing_google_focus_publish',
  remove: 'google_calendar_delete', setting: env => env.GOOGLE_CALENDAR_ID?.trim() || 'primary',
};
const icloud = {
  id: 'icloud-calendar', name: 'iCloud 日历', list: 'icloud_calendar_list', publish: 'banxing_icloud_focus_publish',
  remove: 'icloud_calendar_delete', setting: env => env.ICLOUD_CALENDAR_ID?.trim() || '',
};
const providers = [google, icloud];
const providerIds = providers.map(provider => provider.id);

export function configuredCalendars(env) {
  const enabled = new Set(getIntegrations(env).filter(integration => integration.configured).map(integration => integration.id));
  return providers.filter(provider => enabled.has(provider.id));
}

export function selectCalendar(env, id) {
  if (id !== undefined && !providerIds.includes(id)) throw new RequestError('日历服务无效。');
  const configured = configuredCalendars(env);
  const target = id ?? env.AGENT_DEFAULT_CALENDAR_PROVIDER;
  if (target === 'local') throw new RequestError('当前使用本机日程。如需同步外部日历，请明确选择一个已连接的日历。', 409);
  if (!target && configured.length > 1) throw new RequestError('已连接多个日历，请先选择默认日历或指定本次使用的日历。', 409);
  const selected = target ? configured.find(provider => provider.id === target) : configured[0];
  if (!selected) throw new RequestError('所选日历尚未配置。', 409);
  return selected;
}

export function calendarForRemoval(toolName) {
  return providers.find(provider => provider.remove === toolName);
}

export function calendarRevision(state, provider) {
  return state.jobs.calendarRevisions?.[provider.id] ?? 0;
}

export function noteCalendarMutation(state, provider) {
  state.jobs.calendarRevisions ??= {};
  state.jobs.calendarRevisions[provider.id] = calendarRevision(state, provider) + 1;
}

export const syncGoogleCalendarTool = {
  name: 'sync_google_calendar', provider: google.id, write: false,
  description: '读取已配置的 Google 日历并更新伴行专注计划。',
  schema: { type: 'object', properties: {}, additionalProperties: false },
};

export const syncCalendarTool = {
  name: 'sync_calendar', write: false,
  description: '同步已连接的日历并更新当前计划。省略 provider 时使用已选默认日历或唯一已配置的日历。',
  schema: { type: 'object', properties: { provider: { type: 'string', enum: providerIds } }, additionalProperties: false },
};

export const publishCalendarPlanTool = {
  name: 'publish_calendar_plan', provider: 'calendar', write: true,
  description: '将当前计划中选定的 1 至 8 个未来专注时段提交审批，批准后写入选定的 Google 或 iCloud 日历。',
  schema: { type: 'object', properties: {
    provider: { type: 'string', enum: providerIds },
    blockIds: { type: 'array', minItems: 1, maxItems: 8, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 400 } },
  }, required: ['blockIds'], additionalProperties: false },
};

export const publishCourseCalendarTool = {
  name: 'publish_course_calendar', provider: 'calendar', write: true,
  description: '将未来两周内的 1 至 16 个指定课程时段提交审批，批准后批量写入选定的 Google 或 iCloud 日历。',
  schema: { type: 'object', properties: {
    provider: { type: 'string', enum: providerIds },
    eventIds: { type: 'array', minItems: 1, maxItems: 16, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 400 } },
  }, required: ['eventIds'], additionalProperties: false },
};

export const mirrorId = (provider, calendarId, eventId) => `${provider.id}:${calendarId}:${eventId}`;

export function normalizeCalendarEvent(provider, item, calendarId, zone) {
  if (!item.id || !item.start || !item.end || item.status === 'cancelled') return null;
  const start = asInstant(item.start, zone, '事件开始时间');
  const end = asInstant(item.end, zone, '事件结束时间');
  if (end <= start) return null;
  return { id: mirrorId(provider, calendarId, item.id), calendarId, title: item.title || '忙碌', start, end,
    source: provider.id, allDay: Boolean(item.allDay), busy: item.busy !== false,
    ...(item.type === 'course' && { type: 'course' }), ...(item.location && { location: item.location }),
    ...(item.busy === false && { transparency: 'transparent' }), ...(item.url && { url: item.url }),
    ...(item.banxingWorkspaceId && item.banxingTaskId && item.banxingBlockId && {
      banxingWorkspaceId: item.banxingWorkspaceId, banxingTaskId: item.banxingTaskId, banxingBlockId: item.banxingBlockId,
    }),
  };
}

function publishableBlocks(state) {
  const now = new Date().toISOString();
  return new Map(state.plan.blocks.filter(block => !block.committed && block.start > now).map(block => [block.id, block]));
}

function atLocal(value, zone) {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
}

function publicationCalendar(state, provider, env) {
  const setting = provider.setting(env);
  const latest = state.jobs.calendarSources?.[provider.id];
  if (provider.id === google.id) return { calendarId: setting, name: latest?.name, setting };
  if (setting === '*') throw new RequestError('正在汇总全部 iCloud 日历。发布前请先选定一个可写日历。', 409);
  if (!latest || latest.setting !== setting) throw new RequestError('请先同步选定的 iCloud 日历，再提交排程。', 409);
  if (latest.canWrite === false) throw new RequestError('此 iCloud 日历为只读，请选择可编辑的日历。', 409);
  return { calendarId: latest.calendarId, name: latest.name, setting };
}

function externalBlock(state, provider, calendarId, block) {
  const eventParts = provider.id === google.id ? [state.workspaceId, calendarId, block.id] : [state.workspaceId, provider.id, calendarId, block.id];
  const eventId = createHash('sha256').update(JSON.stringify(eventParts)).digest('hex');
  return { eventId, blockId: block.id, taskId: block.taskId, title: block.title, start: block.start, end: block.end };
}

export function previewCalendarPublication(state, args, env) {
  if (!Array.isArray(args.blockIds) || !args.blockIds.length || args.blockIds.length > 8 || new Set(args.blockIds).size !== args.blockIds.length) {
    throw new RequestError('请选择 1 至 8 个不同的专注时间块。');
  }
  const candidates = publishableBlocks(state);
  const chosen = args.blockIds.map(id => candidates.get(id));
  if (chosen.some(block => !block)) throw new RequestError('所选时间块已变更、已发布或已开始。请读取最新计划。', 409);
  const provider = selectCalendar(env, args.provider);
  const { calendarId, name, setting } = publicationCalendar(state, provider, env);
  const blocks = chosen.sort((left, right) => left.start.localeCompare(right.start))
    .map(block => externalBlock(state, provider, calendarId, block));
  const zone = state.profile.timeZone;
  return {
    title: `发布 ${blocks.length} 个专注时段到 ${provider.name}`,
    detail: [`日历 ${name || calendarId} · ${zone}`, ...blocks.map(block => `「${block.title}」 ${atLocal(block.start, zone)}–${atLocal(block.end, zone)}`)].join('\n'),
    snapshot: { provider: provider.id, calendarId, setting, workspaceId: state.workspaceId, blocks },
  };
}

function coursePublicationWindow(state) {
  const now = new Date();
  const { timeZone } = state.profile;
  const today = localDay(now, timeZone);
  const endDate = shiftDay(today, planningHorizonDays);
  const ends = asInstant(endDate, timeZone, '课程发布窗口');
  const events = academicEvents(state, shiftDay(today, -1), endDate);
  const courses = events.filter(event => event.source === 'course' && event.start > now.toISOString() && event.end <= ends);
  return { courses: new Map(courses.map(course => [course.id, course])), events: [...state.events, ...events] };
}

function courseFields(event) {
  return { taskId: `course:${event.courseId}`, title: event.title, start: event.start, end: event.end,
    ...(event.location && { location: event.location }), ...(event.notes && { notes: event.notes }),
    ...(Object.hasOwn(event, 'reminderMinutes') && { reminderMinutes: event.reminderMinutes }) };
}

function matchesOwnCourse(state, source, course) {
  return source.banxingWorkspaceId === state.workspaceId && source.banxingTaskId === `course:${course.courseId}` &&
    source.banxingBlockId === course.id;
}

function ensureCourseAvailability(state, provider, course, events) {
  const alreadyPublished = state.events.some(event => event.source === provider.id && matchesOwnCourse(state, event, course));
  if (alreadyPublished) throw new RequestError(`「${course.title}」已发布至 ${provider.name}。`, 409);
  const conflict = events.find(event => {
    if (event.id === course.id || event.status === 'cancelled' || event.status === 'canceled' || event.busy === false ||
        event.transparency === 'transparent' || event.showAs === 'free') return false;
    if (matchesOwnCourse(state, event, course) && event.start === course.start && event.end === course.end) return false;
    return event.start < course.end && event.end > course.start;
  });
  if (conflict) throw new RequestError(`「${course.title}」与「${conflict.title}」时间重叠，请核对安排。`, 409);
}

export function previewCoursePublication(state, args, env) {
  if (!Array.isArray(args.eventIds) || !args.eventIds.length || args.eventIds.length > 16 || new Set(args.eventIds).size !== args.eventIds.length) {
    throw new RequestError('请选择 1 至 16 个不同的课程时段。');
  }
  const provider = selectCalendar(env, args.provider);
  const { calendarId, name, setting } = publicationCalendar(state, provider, env);
  const { courses, events } = coursePublicationWindow(state);
  const chosen = args.eventIds.map(id => courses.get(id));
  if (chosen.some(course => !course)) throw new RequestError('其中有课程已变更、已开始，或超出未来两周发布窗口。', 409);
  for (const course of chosen) ensureCourseAvailability(state, provider, course, events);
  const blocks = chosen.sort((left, right) => left.start.localeCompare(right.start)).map(course => {
    const fields = courseFields(course);
    return { ...externalBlock(state, provider, calendarId, { ...fields, id: course.id }), ...fields };
  });
  const zone = state.profile.timeZone;
  const rows = blocks.map(block => {
    const reminder = block.reminderMinutes == null ? '无提醒' : `提前 ${block.reminderMinutes} 分钟提醒`;
    const when = `「${block.title}」 ${atLocal(block.start, zone)}–${atLocal(block.end, zone)}`;
    return [when, block.location, block.notes, reminder].filter(Boolean).join(' · ');
  });
  return {
    title: `发布 ${blocks.length} 节课程到 ${provider.name}`,
    detail: [`日历 ${name || calendarId} · ${zone}`, ...rows].join('\n'),
    snapshot: { kind: 'course', provider: provider.id, calendarId, setting, workspaceId: state.workspaceId, blocks },
  };
}

export function assertCurrentPublication(state, snapshot, env) {
  const provider = selectCalendar(env, snapshot.provider ?? google.id);
  const { calendarId, setting } = publicationCalendar(state, provider, env);
  if (snapshot.calendarId !== calendarId || (snapshot.setting !== undefined && snapshot.setting !== setting) || snapshot.workspaceId !== state.workspaceId) {
    throw new RequestError('日历目标已变更，请重新发起发布提案。', 409);
  }
  if (snapshot.kind === 'course') {
    const { courses, events } = coursePublicationWindow(state);
    for (const block of snapshot.blocks) {
      const course = courses.get(block.blockId);
      const fields = course && courseFields(course);
      if (!fields || ['taskId', 'title', 'start', 'end', 'location', 'notes', 'reminderMinutes'].some(key => block[key] !== fields[key])) {
        throw new RequestError('所选课程已变更或已开始，请读取最新课表后重新提交。', 409);
      }
      ensureCourseAvailability(state, provider, course, events);
    }
    return;
  }
  const candidates = publishableBlocks(state);
  if (snapshot.blocks.some(block => {
    const current = candidates.get(block.blockId);
    return !current || current.title !== block.title || current.start !== block.start || current.end !== block.end || current.taskId !== block.taskId;
  })) throw new RequestError('所选时间块已变更、已发布或已开始，请根据最新计划重新提交。', 409);
}

export async function publishCalendarPlan(store, snapshot, env, call, approvalId) {
  const { calendarId, workspaceId, blocks } = snapshot;
  const provider = selectCalendar(env, snapshot.provider ?? google.id);
  const label = snapshot.kind === 'course' ? '课程' : '专注时段';
  const result = { published: [], failure: null };
  for (const block of blocks) {
    let response;
    try {
      response = await call(provider.publish, { ...block, calendarId, workspaceId }, { env });
      store.mutate(state => {
        const event = normalizeCalendarEvent(provider, response.data, calendarId, state.profile.timeZone);
        if (!event || event.id !== mirrorId(provider, calendarId, block.eventId) || event.title !== block.title || event.start !== block.start || event.end !== block.end
            || event.banxingWorkspaceId !== workspaceId || event.banxingTaskId !== block.taskId || event.banxingBlockId !== block.blockId) {
          throw new Error(`${provider.name}返回的事件与已确认${label}不一致，请核对日历。`);
        }
        state.events = [...state.events.filter(previous => previous.id !== event.id), event];
        noteCalendarMutation(state, provider);
        rebuildPlan(state);
        const binding = env.AGENT_MANAGED_PROVIDER_BINDINGS?.[provider.id];
        const undo = response.undo ? { kind: 'remote', ...response.undo, ...(binding && {providerBinding: binding}) } : null;
        const eventLink = event.url ? ` ${event.url}` : '';
        recordActivity(state, `发布${label}「${block.title}」`, `${response.created === false ? '已核对日历中存在此时段。' : `已写入 ${provider.name}。`}${eventLink}`, { kind: 'tool', undo, approvalId });
      });
      result.published.push(block.eventId);
    } catch (error) {
      result.failure = { detail: error.message, uncertain: Boolean(error.uncertain || response), title: block.title };
      break;
    }
  }
  return result;
}
