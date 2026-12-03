import { addNotice, calendarEventsForDisplay, localDay, localParts, rebuildPlan, recordActivity, shiftDay } from './workspace.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const REMINDER_WINDOW = 15 * MINUTE;
const PLAN_GRACE = 10 * MINUTE;

function clockAt(value, timeZone) {
  const { hour, minute } = localParts(new Date(value), timeZone);
  return `${hour}:${minute}`;
}

function dateAndClock(value, timeZone) {
  return `${localDay(new Date(value), timeZone)} ${clockAt(value, timeZone)}`;
}

function noticeAt(state, now, type, title, detail, key) {
  if (!addNotice(state, type, title, detail, key)) return false;
  state.notices[0].createdAt = now.toISOString();
  return true;
}

function agenda(state, now) {
  const blocks = state.plan?.blocks ?? [];
  const committedIds = new Set(blocks.filter(block => block.committed).map(block => block.id));
  const events = calendarEventsForDisplay(state, { now }).filter(event => event.status !== 'cancelled' && event.status !== 'canceled' && !committedIds.has(event.id))
    .map(event => ({ ...event, agendaType: 'event' }));
  const focus = blocks.map(block => ({ ...block, agendaType: 'focus' }));
  return [...events, ...focus].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

function todayAgenda(state, today, timeZone, now) {
  return agenda(state, now).filter(item => {
    const start = Date.parse(item.start);
    const end = Date.parse(item.end);
    return Number.isFinite(start) && Number.isFinite(end) && start < end &&
      localDay(new Date(start), timeZone) <= today && today <= localDay(new Date(end - 1), timeZone);
  });
}

function formatAgenda(item, today, timeZone) {
  let label = '全天';
  if (!item.allDay) {
    const start = new Date(item.start);
    const end = new Date(item.end);
    const startLabel = localDay(start, timeZone) < today ? '昨日延续' : clockAt(start, timeZone);
    const endLabel = localDay(end, timeZone) > today ? '跨日' : clockAt(end, timeZone);
    label = `${startLabel}–${endLabel}`;
  }
  const category = item.agendaType === 'focus' ? '专注' : '日程';
  return `${label} ${category}「${item.title}」`;
}

function tasksByGoal(state) {
  const groups = new Map();
  for (const task of state.tasks) {
    if (!task.goalId) continue;
    const group = groups.get(task.goalId) ?? [];
    group.push(task);
    groups.set(task.goalId, group);
  }
  return groups;
}

function dueFirst(a, b) {
  return (Date.parse(a.dueAt) || Infinity) - (Date.parse(b.dueAt) || Infinity);
}

export function makeBriefing(state, now = new Date(), { manual = false } = {}) {
  const { timeZone, briefingTime = '08:30' } = state.profile;
  const today = localDay(now, timeZone);
  if (!manual && (clockAt(now, timeZone) < briefingTime || state.jobs?.lastBriefingDay === today)) return null;

  const items = todayAgenda(state, today, timeZone, now);
  const open = state.tasks.filter(task => task.status !== 'done');
  const dueToday = open.filter(task => task.dueAt && localDay(new Date(task.dueAt), timeZone) === today)
    .sort(dueFirst);
  const overdue = open.filter(task => Date.parse(task.dueAt) < now).sort(dueFirst);
  const outstanding = state.plan?.unscheduled ?? [];
  const conflicts = (state.plan?.conflicts ?? []).filter(conflict => Date.parse(conflict.end) > now);
  const goalTasks = tasksByGoal(state);
  const goals = [...state.goals].sort((a, b) => (Date.parse(a.targetAt) || Infinity) - (Date.parse(b.targetAt) || Infinity));

  const paragraphs = [];
  const fixed = items.filter(item => item.agendaType === 'event').length;
  const focus = items.length - fixed;
  if (items.length) {
    const firstItems = items.slice(0, 5).map(item => formatAgenda(item, today, timeZone)).join('，');
    paragraphs.push(`今天有 ${fixed} 项日程、${focus} 个专注时段。${firstItems}${items.length > 5 ? `，另有 ${items.length - 5} 项安排` : ''}。`);
  } else {
    paragraphs.push('今天没有日程或专注时段。');
  }

  const titles = dueToday.slice(0, 3).map(task => `「${task.title}」`).join('、');
  paragraphs.push(`待办共 ${open.length} 项，今日到期 ${dueToday.length} 项${titles ? `，包括${titles}` : ''}。`);
  if (overdue.length || outstanding.length || conflicts.length) {
    const risks = [];
    if (overdue.length) risks.push(`${overdue.length} 项已逾期`);
    if (outstanding.length) risks.push(`${outstanding.length} 项尚有时间未排入计划`);
    if (conflicts.length) risks.push(`${conflicts.length} 处日程冲突`);
    paragraphs.push(`需要留意 ${risks.join('、')}。`);
  }

  if (goals.length) {
    const progress = goals.slice(0, 3).map(goal => {
      const tasks = goalTasks.get(goal.id) ?? [];
      const completed = tasks.filter(task => task.status === 'done').length;
      return `「${goal.title}」${tasks.length ? `已完成 ${completed}/${tasks.length} 项任务` : '尚无关联任务'}`;
    });
    paragraphs.push(`目标进展 · ${progress.join('，')}。`);
  }

  const detail = paragraphs.join('\n');
  const key = `briefing:${today}`;
  const added = noticeAt(state, now, 'briefing', '每日简报', detail, key);
  state.jobs ??= {};
  state.jobs.lastBriefingDay = today;
  return manual || added ? detail : null;
}

function lastBlockByTask(plan) {
  const last = new Map();
  for (const block of plan?.blocks ?? []) {
    const end = Date.parse(block.end);
    const previous = last.get(block.taskId);
    if (Number.isFinite(end) && (!previous || end > previous)) last.set(block.taskId, end);
  }
  return last;
}

function rollPlan(state, now, timeZone, silent) {
  const plannedAt = Date.parse(state.plannedAt ?? state.plan?.generatedAt);
  const timestamp = now.valueOf();
  const today = localDay(now, timeZone);
  const newDay = !Number.isFinite(plannedAt) || today !== localDay(new Date(plannedAt), timeZone);
  const last = lastBlockByTask(state.plan);
  const open = state.tasks.filter(task => task.status !== 'done');
  const expired = open.filter(task => {
    const end = last.get(task.id);
    return end > plannedAt && end + PLAN_GRACE <= timestamp;
  });
  const goalDeadlines = new Map(state.goals.map(goal => [goal.id, Date.parse(goal.targetAt)]));
  const passedDeadline = open.some(task => {
    const due = Math.min(Date.parse(task.dueAt) || Infinity, goalDeadlines.get(task.goalId) || Infinity);
    return due > plannedAt && due <= timestamp;
  });
  const resolvedConflict = (state.plan?.conflicts ?? []).some(conflict => {
    const end = Date.parse(conflict.end);
    return end > plannedAt && end <= timestamp;
  });
  if (state.plan && !newDay && !expired.length && !passedDeadline && !resolvedConflict) {
    return { replanned: false, noticesAdded: 0 };
  }

  const plan = rebuildPlan(state, { now });
  if (!expired.length || silent) return { replanned: true, noticesAdded: 0 };
  const affected = expired.slice(0, 3).map(task => `「${task.title}」`).join('、');
  const title = '已复查待办的专注计划';
  const detail = `${affected}${expired.length > 3 ? `等 ${expired.length} 项任务` : ''}的原定专注时段已结束，完成状态仍为待办。已刷新安排，当前有 ${plan.unscheduled.length} 项任务尚有时间未排入计划。`;
  const key = `plan-roll:${expired.map(task => `${task.id}@${last.get(task.id)}`).sort().join('|')}`;
  const added = noticeAt(state, now, 'plan', title, detail, key);
  if (added) recordActivity(state, title, detail, { kind: 'plan' }).createdAt = now.toISOString();
  return { replanned: true, noticesAdded: Number(added) };
}

function upcomingReminders(state, now, timeZone) {
  const timestamp = now.valueOf();
  let added = 0;
  for (const item of agenda(state, now)) {
    if (item.allDay) continue;
    const start = Date.parse(item.start);
    const lead = (item.reminderMinutes ?? (item.source === 'course' ? 30 : REMINDER_WINDOW / MINUTE)) * MINUTE;
    if (!(start + MINUTE >= timestamp && start <= timestamp + lead)) continue;
    const label = item.source === 'course' ? '课程' : item.agendaType === 'focus' ? '专注时段' : '日程';
    added += Number(noticeAt(state, now, 'reminder', `${label}即将开始`,
      `${clockAt(start, timeZone)} 开始${item.agendaType === 'focus' ? '专注处理' : ''}「${item.title}」${item.location ? `，地点 ${item.location}` : ''}。`,
      `reminder:${item.agendaType}:${item.id}:${item.start}`));
  }
  return added;
}

function noticeTaskReminders(state, now, today, timeZone) {
  let added = 0;
  for (const task of state.tasks) {
    if (task.category !== 'notice' || task.status === 'done') continue;
    if (task.createdAt && localDay(new Date(task.createdAt), timeZone) === today) {
      added += Number(noticeAt(state, now, 'reminder', '准备新通知事项', `「${task.title}」已入待办${task.dueAt ? `，截止 ${dateAndClock(task.dueAt, timeZone)}` : ''}。`, `notice-added:${task.id}`));
    }
    if (task.dueAt && localDay(new Date(task.dueAt), timeZone) === shiftDay(today, 3)) {
      added += Number(noticeAt(state, now, 'reminder', '通知事项将在三天后截止', `「${task.title}」请在 ${dateAndClock(task.dueAt, timeZone)} 前完成。`, `notice-deadline:${task.id}:${task.dueAt}`));
    }
  }
  return added;
}

function reflections(state, now, today, timeZone) {
  const clock = clockAt(now, timeZone);
  const weekDay = new Date(`${today}T12:00:00Z`).getUTCDay();
  const completedSince = day => state.tasks.filter(task => task.status === 'done' && task.completedAt
    && localDay(new Date(task.completedAt), timeZone) >= day);
  let count = 0;
  if (state.profile.eveningTime && clock >= state.profile.eveningTime) {
    const done = completedSince(today);
    count += Number(noticeAt(state, now, 'briefing', '晚间复盘', `今天完成 ${done.length} 项，当前还有 ${state.tasks.filter(task => task.status !== 'done').length} 项待办。${done.length ? `已完成 ${done.slice(0, 4).map(task => `「${task.title}」`).join('、')}。` : ''}`, `evening:${today}`));
  }
  if (weekDay === 0 && state.profile.weeklyTime && clock >= state.profile.weeklyTime) {
    const done = completedSince(shiftDay(today, -6));
    const actual = done.reduce((minutes, task) => minutes + (task.actualMinutes || 0), 0);
    count += Number(noticeAt(state, now, 'briefing', '每周任务总结', `本周已完成 ${done.length} 项，记录了 ${actual} 分钟实际用时。未来计划还有 ${state.plan.unscheduled.length} 项存在时间缺口。`, `weekly:${today}`));
  }
  return count;
}

function deadlineRisks(state, now, today, timeZone) {
  const timestamp = now.valueOf();
  const unplaced = new Map((state.plan?.unscheduled ?? []).map(task => [task.taskId, task]));
  let added = 0;

  for (const task of state.tasks) {
    if (task.status === 'done') continue;
    const due = Date.parse(task.dueAt);
    const unscheduled = unplaced.get(task.id);
    let title;
    let detail;
    let keyPart;
    if (due <= timestamp) {
      title = '任务已逾期';
      detail = `「${task.title}」的截止时间为 ${dateAndClock(due, timeZone)}，完成状态仍为待办。`;
      keyPart = `overdue:${task.dueAt}`;
    } else if (unscheduled && due <= timestamp + 2 * DAY) {
      title = '截止前缺少可用时间';
      detail = `「${task.title}」将在 ${dateAndClock(due, timeZone)} 截止，仍有 ${unscheduled.remainingMinutes} 分钟未安排。`;
      keyPart = `capacity-before-deadline:${task.dueAt}`;
    } else if (unscheduled) {
      title = '计划尚有时间缺口';
      detail = `「${task.title}」还有 ${unscheduled.remainingMinutes} 分钟未安排。${unscheduled.explanation ?? ''}`;
      keyPart = `capacity:${today}:${unscheduled.reason}`;
    } else if (due <= timestamp + DAY) {
      title = '任务即将到期';
      detail = `「${task.title}」将在 ${dateAndClock(due, timeZone)} 截止，完成状态仍为待办。`;
      keyPart = `deadline:${task.dueAt}`;
    }

    if (title) added += Number(noticeAt(state, now, 'risk', title, detail, `task-risk:${task.id}:${keyPart}`));
  }

  const grouped = tasksByGoal(state);
  const last = lastBlockByTask(state.plan);
  for (const goal of state.goals) {
    const target = Date.parse(goal.targetAt);
    if (!Number.isFinite(target) || target > timestamp + 7 * DAY) continue;
    const tasks = grouped.get(goal.id) ?? [];
    const pending = tasks.filter(task => task.status !== 'done');
    const atRisk = pending.filter(task => target <= timestamp || unplaced.has(task.id) || last.get(task.id) > target);
    if (!atRisk.length && (tasks.length || target > timestamp + 2 * DAY)) continue;
    const title = target <= timestamp ? '目标日期已过' : '目标进度存在风险';
    const progress = tasks.length ? `有 ${atRisk.length} 项待办尚未完成或缺少目标日期前的安排` : '尚无关联任务可用于追踪进度';
    const detail = `「${goal.title}」的目标日期为 ${dateAndClock(target, timeZone)}，${progress}。`;
    const stage = target <= timestamp ? 'overdue' : 'upcoming';
    added += Number(noticeAt(state, now, 'risk', title, detail, `goal-risk:${goal.id}:${goal.targetAt}:${stage}`));
  }

  for (const conflict of state.plan?.conflicts ?? []) {
    const start = Date.parse(conflict.start);
    if (!(Date.parse(conflict.end) > timestamp && start <= timestamp + 2 * DAY)) continue;
    const names = conflict.titles?.filter(Boolean).map(title => `「${title}」`).join('与');
    added += Number(noticeAt(state, now, 'risk', '日程时间重叠',
      `${names || '两项日程'}在 ${dateAndClock(start, timeZone)} 开始重叠。`,
      `calendar-conflict:${[...conflict.eventIds].sort().join('|')}:${conflict.start}:${conflict.end}`));
  }
  return added;
}

export function processDueJobs(state, now = new Date()) {
  const { timeZone } = state.profile;
  const today = localDay(now, timeZone);
  const { quietStart, quietEnd, silenceSchoolHolidays } = state.profile;
  const clock = clockAt(now, timeZone);
  const quiet = quietStart && quietEnd && (quietStart <= quietEnd ? quietStart <= clock && clock < quietEnd : clock >= quietStart || clock < quietEnd);
  const holiday = silenceSchoolHolidays && state.terms?.some(term => term.holidays?.some(range => range.startDate <= today && today <= range.endDate));
  const plan = rollPlan(state, now, timeZone, quiet || holiday);
  if (quiet || holiday) return { changed: plan.replanned || plan.noticesAdded > 0, noticesAdded: plan.noticesAdded, replanned: plan.replanned, briefing: null };
  const reminders = upcomingReminders(state, now, timeZone) + noticeTaskReminders(state, now, today, timeZone);
  const risks = deadlineRisks(state, now, today, timeZone);
  const briefing = makeBriefing(state, now);
  const noticesAdded = plan.noticesAdded + reminders + risks + reflections(state, now, today, timeZone) + Number(Boolean(briefing));
  return { changed: plan.replanned || noticesAdded > 0, noticesAdded, replanned: plan.replanned, briefing };
}
