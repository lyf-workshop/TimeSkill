const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const DEFAULT_ZONE = 'America/Chicago';
const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5];
const PRIORITY = { high: 3, medium: 2, low: 1 };
const FINISHED = new Set(['done', 'completed', 'cancelled', 'canceled', 'archived']);
const REASONS = {
  due_passed: '截止时间已过，剩余工作需要重新确认截止时间。',
  deadline_capacity: '截止前的有效空档不足，或空档无法容纳所需的连续时间。',
  horizon_capacity: '规划周期内的有效空档不足，或空档无法容纳所需的连续时间。',
  not_yet_available: '任务的最早可开始时间超出本次可安排的时间范围。',
  dependency_missing: '关联的前置任务不存在或已取消。',
  dependency_cycle: '任务的依赖关系包含循环，需要先调整前置任务。',
  dependency_blocked: '前置任务尚未完成，也没有完整排入计划。',
  dependency_deadline: '前置任务的计划结束时间超出了本任务的可安排时间。',
};

const formatters = new Map();

function formatterFor(zone) {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }));
  }
  return formatters.get(zone);
}

function resolveZone(value) {
  const zone = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_ZONE;
  try {
    return formatterFor(zone).resolvedOptions().timeZone;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return DEFAULT_ZONE;
  }
}

function localParts(epoch, zone) {
  const parts = formatterFor(zone).formatToParts(epoch);
  return Object.fromEntries(parts.filter(part => part.type !== 'literal')
    .map(part => [part.type, Number(part.value)]));
}

function wallValue({ year, month, day, hour = 0, minute = 0, second = 0 }) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.valueOf();
}

function offsetAt(epoch, zone) {
  return wallValue(localParts(epoch, zone)) - epoch;
}

function fromWall(parts, zone) {
  const wall = wallValue(parts);
  const offsets = [...new Set([-DAY, 0, DAY].map(delta => offsetAt(wall + delta, zone)))];
  const candidates = offsets.map(offset => {
    const epoch = wall - offset;
    return { epoch, shift: wallValue(localParts(epoch, zone)) - wall };
  });
  // Use the earlier occurrence during a fall-back. Advance by the DST gap in spring.
  candidates.sort((a, b) => a.shift - b.shift || a.epoch - b.epoch);
  return (candidates.find(candidate => candidate.shift >= 0) ?? candidates[0]).epoch;
}

function localDay(parts, offset = 0) {
  const date = new Date(wallValue({ year: parts.year, month: parts.month, day: parts.day }) + offset * DAY);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday: date.getUTCDay() };
}

function instant(value, zone, endOfDate = false) {
  if (value instanceof Date) return Number.isFinite(value.valueOf()) ? value.valueOf() : null;
  if (typeof value === 'number') return Number.isFinite(new Date(value).valueOf()) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/.exec(value.trim());
  if (!local) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const [, year, month, day, hour, minute, second, fraction] = local;
  const parts = {
    year: Number(year), month: Number(month), day: Number(day),
    hour: Number(hour ?? 0), minute: Number(minute ?? 0), second: Number(second ?? 0),
  };
  const normalized = localDay(parts);
  if (normalized.month !== parts.month || normalized.day !== parts.day ||
    parts.hour > 23 || parts.minute > 59 || parts.second > 59) return null;
  if (hour == null && endOfDate) return fromWall(localDay(parts, 1), zone);
  return fromWall(parts, zone) + Number((fraction ?? '').padEnd(3, '0'));
}

function parseClock(value) {
  const match = typeof value === 'string' && /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return minute < 60 && (hour < 24 || (hour === 24 && minute === 0)) ? hour * 60 + minute : null;
}

function clockOnDay(day, minutes, zone) {
  const date = minutes === 1440 ? localDay(day, 1) : day;
  return fromWall({ ...date, hour: Math.floor(minutes / 60) % 24, minute: minutes % 60 }, zone);
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 ? Math.floor(number) : fallback;
}

function normalizePreferences(preferences) {
  const zone = resolveZone(preferences.timeZone ?? preferences.timezone);
  const weekdays = new Set((Array.isArray(preferences.weekdays) ? preferences.weekdays : DEFAULT_WEEKDAYS)
    .map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6));
  const workStart = parseClock(preferences.workStart) ?? 9 * 60;
  const workEnd = parseClock(preferences.workEnd) ?? 18 * 60;
  const lunchStart = parseClock(preferences.lunchStart);
  const lunchEnd = parseClock(preferences.lunchEnd);
  const focusStart = parseClock(preferences.preferredFocusStart);
  const focusEnd = parseClock(preferences.preferredFocusEnd);
  const focusBlockMinutes = positiveInteger(preferences.focusBlockMinutes, 60);
  const minBlockMinutes = Math.min(focusBlockMinutes, positiveInteger(preferences.minBlockMinutes, 15));
  return { zone, weekdays, workStart, workEnd, lunchStart, lunchEnd, focusStart, focusEnd, focusBlockMinutes, minBlockMinutes };
}

export function subtractBusy(windows, busy) {
  return windows.flatMap(window => {
    let start = window.start;
    const free = [];
    for (const period of busy) {
      if (period.end <= start) continue;
      if (period.start >= window.end) break;
      if (period.start > start) free.push({ ...window, start, end: period.start });
      start = Math.max(start, period.end);
      if (start >= window.end) break;
    }
    if (start < window.end) free.push({ ...window, start });
    return free;
  });
}

function makeWindows(firstDay, horizonDays, earliest, preferences) {
  const { zone, weekdays, workStart, workEnd, lunchStart, lunchEnd, focusStart, focusEnd } = preferences;
  const windows = [];
  for (let index = 0; index < horizonDays; index += 1) {
    const day = localDay(firstDay, index);
    if (!weekdays.has(day.weekday)) continue;
    const end = clockOnDay(day, workEnd, zone);
    const start = Math.max(earliest, clockOnDay(day, workStart, zone));
    if (start >= end) continue;
    const focus = focusStart != null && focusEnd != null && focusEnd > focusStart ? {
      start: clockOnDay(day, focusStart, zone), end: clockOnDay(day, focusEnd, zone),
    } : null;
    const window = { start, end, focus };
    const lunch = lunchStart != null && lunchEnd != null && lunchEnd > lunchStart ? [{
      start: clockOnDay(day, lunchStart, zone), end: clockOnDay(day, lunchEnd, zone),
    }] : [];
    windows.push(...subtractBusy([window], lunch));
  }
  return windows;
}

function normalizeEvents(events, zone) {
  return events.flatMap((event, index) => {
    if (!event || event.status === 'cancelled' || event.status === 'canceled' || event.busy === false ||
      event.transparency === 'transparent' || event.showAs === 'free') return [];
    const start = instant(event.start ?? event.startAt, zone);
    const end = instant(event.end ?? event.endAt, zone);
    if (start == null || end == null || end <= start) return [];
    return [{ id: event.id ?? `event-${index + 1}`, title: event.title ?? '', start, end }];
  }).sort((a, b) => a.start - b.start || a.end - b.end);
}

function normalizeCommitments(commitments, zone) {
  const ids = new Set();
  return commitments.flatMap(block => {
    if (!block?.id || !block.taskId || ids.has(block.id)) return [];
    const start = instant(block.start, zone);
    const end = instant(block.end, zone);
    if (start == null || end == null || end <= start) return [];
    ids.add(block.id);
    return [{ id: block.id, taskId: block.taskId, title: block.title, start, end }];
  }).sort((a, b) => a.start - b.start || a.end - b.end || String(a.id).localeCompare(String(b.id)));
}

function iso(epoch) {
  return new Date(epoch).toISOString();
}

function overlappingEvents(events, earliest, horizonEnd) {
  const conflicts = [];
  for (let index = 0; index < events.length; index += 1) {
    const first = events[index];
    for (let next = index + 1; next < events.length; next += 1) {
      const other = events[next];
      if (other.start >= first.end) break;
      const start = Math.max(first.start, other.start);
      const end = Math.min(first.end, other.end);
      if (end <= earliest || start >= horizonEnd || first.id === other.id) continue;
      conflicts.push({ eventIds: [first.id, other.id], titles: [first.title, other.title], start: iso(start), end: iso(end) });
    }
  }
  return conflicts;
}

function normalizeTasks(tasks, zone) {
  return tasks.flatMap((task, index) => {
    if (!task || FINISHED.has(String(task.status ?? '').toLowerCase())) return [];
    const estimate = positiveInteger(task.estimateMinutes ?? task.estimatedMinutes ?? task.durationMinutes, 60);
    const remaining = task.remainingMinutes == null ? estimate : Math.max(0, Math.ceil(Number(task.remainingMinutes)));
    const minutes = Number.isFinite(remaining) ? remaining : estimate;
    if (minutes === 0) return [];
    const dueAt = task.dueAt ?? task.deadline ?? null;
    return [{
      id: task.id ?? `task-${index + 1}`,
      title: task.title ?? '未命名任务',
      goalId: task.goalId ?? null,
      priority: task.priority ?? 'medium',
      dueAt,
      due: instant(dueAt, zone, true) ?? Infinity,
      earliest: instant(task.notBefore ?? task.availableFrom, zone) ?? -Infinity,
      minutes,
      splittable: task.splittable !== false,
      dependsOn: Array.isArray(task.dependsOn) ? [...new Set(task.dependsOn.filter(id => typeof id === 'string' && id))] : [],
      index,
    }];
  }).sort((a, b) => {
    if (a.due !== b.due) return a.due - b.due;
    return (PRIORITY[b.priority] ?? PRIORITY.medium) - (PRIORITY[a.priority] ?? PRIORITY.medium) || a.index - b.index;
  });
}

function orderDependencies(tasks) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const ordered = [];
  const indexes = new Map();
  const lows = new Map();
  const active = new Set();
  const stack = [];
  const cycles = new Set();
  function visit(task) {
    const index = indexes.size;
    indexes.set(task.id, index);
    lows.set(task.id, index);
    active.add(task.id);
    stack.push(task.id);
    for (const id of task.dependsOn) {
      const dependency = byId.get(id);
      if (!dependency) continue;
      if (!indexes.has(id)) {
        visit(dependency);
        lows.set(task.id, Math.min(lows.get(task.id), lows.get(id)));
      } else if (active.has(id)) lows.set(task.id, Math.min(lows.get(task.id), indexes.get(id)));
    }
    if (lows.get(task.id) === index) {
      const group = [];
      let id;
      do {
        id = stack.pop();
        active.delete(id);
        group.push(id);
      } while (id !== task.id);
      if (group.length > 1 || task.dependsOn.includes(task.id)) for (const member of group) cycles.add(member);
    }
    ordered.push(task);
  }
  for (const task of tasks) if (!indexes.has(task.id)) visit(task);
  return { ordered, openIds: new Set(byId.keys()), cycles };
}

function fitInWindow(task, remaining, start, end, preferences) {
  const available = Math.floor((end - start) / MINUTE);
  if (!task.splittable) return available >= remaining ? remaining : 0;
  const { minBlockMinutes, focusBlockMinutes } = preferences;
  if (available < Math.min(remaining, minBlockMinutes)) return 0;
  const minutes = Math.min(available, remaining, focusBlockMinutes);
  const left = remaining - minutes;
  if (available >= remaining && left > 0 && left < minBlockMinutes && remaining - minBlockMinutes >= minBlockMinutes) {
    return remaining - minBlockMinutes;
  }
  return minutes;
}

function reserveWindow(windows, index, start, end) {
  const window = windows[index];
  const available = [];
  if (window.start < start) available.push({ ...window, end: start });
  if (end < window.end) available.push({ ...window, start: end });
  windows.splice(index, 1, ...available);
}

function placeTasks(tasks, freeWindows, preferences, preferFocus, context) {
  const windows = [...freeWindows];
  const blocks = [];
  const remainder = new Map();
  const completed = new Map([...context.done].map(id => [id, -Infinity]));
  const blocked = new Map();
  const credits = new Map();
  for (const task of tasks) {
    const unmet = task.dependsOn.filter(id => !completed.has(id));
    if (unmet.length) {
      const missing = unmet.filter(id => !context.openIds.has(id));
      const reason = context.cycles.has(task.id) ? 'dependency_cycle' : missing.length ? 'dependency_missing' : 'dependency_blocked';
      blocked.set(task.id, { reason, blockedBy: missing.length ? missing : unmet });
      remainder.set(task.id, task.minutes);
      continue;
    }
    const releasedAt = task.dependsOn.reduce((start, id) => Math.max(start, completed.get(id)), task.earliest);
    if (releasedAt > task.earliest && releasedAt >= Math.min(task.due, context.horizonEnd)) {
      blocked.set(task.id, { reason: 'dependency_deadline', blockedBy: task.dependsOn.filter(id => completed.get(id) === releasedAt) });
    }
    const fixed = creditCommitments(task.minutes, releasedAt, context.anchors.get(task.id));
    for (const [id, minutes] of fixed.credits) credits.set(id, minutes);
    const active = context.active.get(task.id);
    let remaining = fixed.remaining - (active?.minutes ?? 0);
    let lastEnd = Math.max(fixed.lastEnd, active ? Date.parse(active.end) : -Infinity);
    for (let index = 0; index < windows.length && remaining > 0;) {
      const window = windows[index];
      if (window.start >= task.due) break;
      const earliest = Math.ceil(Math.max(window.start, releasedAt) / MINUTE) * MINUTE;
      const latest = Math.min(window.end, task.due);
      let start = earliest;
      let minutes = fitInWindow(task, remaining, earliest, latest, preferences);
      if (!minutes) {
        index += 1;
        continue;
      }
      if (preferFocus && task.priority !== 'low' && window.focus) {
        const preferredStart = Math.max(earliest, window.focus.start);
        const preferredEnd = Math.min(latest, window.focus.end);
        if (preferredEnd - preferredStart >= minutes * MINUTE) start = preferredStart;
      }
      const end = start + minutes * MINUTE;
      const startIso = iso(start);
      blocks.push({
        id: `${task.id}@${startIso}`,
        taskId: task.id,
        title: task.title,
        start: startIso,
        end: iso(end),
        minutes,
        goalId: task.goalId,
        priority: task.priority,
        dueAt: task.dueAt,
      });
      reserveWindow(windows, index, start, end);
      remaining -= minutes;
      lastEnd = Math.max(lastEnd, end);
    }
    remainder.set(task.id, remaining);
    if (!remaining) completed.set(task.id, lastEnd);
  }
  return { blocks, remainder, blocked, credits };
}

function placements(blocks, now) {
  const map = new Map();
  for (const block of blocks) {
    if (!block || !block.start || (now !== undefined && Date.parse(block.end) <= now)) continue;
    const placement = map.get(block.taskId) ?? { title: block.title, minutes: 0, sessions: [] };
    placement.minutes += creditedMinutes(block);
    placement.sessions.push(`${block.start}/${block.end}`);
    map.set(block.taskId, placement);
  }
  for (const placement of map.values()) placement.sessions.sort();
  return map;
}

function compareBlocks(previousBlocks, blocks, now) {
  const previous = placements(previousBlocks, now);
  const current = placements(blocks);
  return [...new Set([...previous.keys(), ...current.keys()])].flatMap(taskId => {
    const before = previous.get(taskId);
    const after = current.get(taskId);
    if (before?.sessions.join('|') === after?.sessions.join('|') && before?.minutes === after?.minutes) return [];
    let type = 'moved';
    if (!before) type = 'added';
    else if (!after) type = 'removed';
    else if (after.minutes < before.minutes) type = 'reduced';
    else if (after.minutes > before.minutes) type = 'expanded';
    return [{
      taskId,
      title: after?.title ?? before?.title,
      previousStart: before?.sessions[0]?.split('/')[0] ?? null,
      start: after?.sessions[0]?.split('/')[0] ?? null,
      previousEnd: before?.sessions.at(-1)?.split('/')[1] ?? null,
      end: after?.sessions.at(-1)?.split('/')[1] ?? null,
      previousMinutes: before?.minutes ?? 0,
      minutes: after?.minutes ?? 0,
      type,
    }];
  });
}

function findUnscheduled(tasks, remainder, now, horizonEnd, blocked) {
  return tasks.flatMap(task => {
    const remainingMinutes = remainder.get(task.id);
    if (!remainingMinutes) return [];
    let reason = task.due <= horizonEnd ? 'deadline_capacity' : 'horizon_capacity';
    if (task.due <= now) reason = 'due_passed';
    else if (task.earliest >= Math.min(task.due, horizonEnd)) reason = 'not_yet_available';
    const dependency = blocked.get(task.id);
    reason = dependency?.reason ?? reason;
    return [{ taskId: task.id, title: task.title, remainingMinutes, reason, explanation: REASONS[reason], dueAt: task.dueAt,
      goalId: task.goalId, ...(dependency && { blockedBy: dependency.blockedBy }) }];
  });
}

function creditedMinutes(block) {
  return Number(block.creditedMinutes ?? block.minutes) || 0;
}

function anchorCommitments(commitments, tasks, busy, horizonEnd) {
  const tasksById = new Map(tasks.map(task => [task.id, task]));
  const anchors = new Map();
  const blocks = commitments.map(commitment => {
    const task = tasksById.get(commitment.taskId);
    if (task) {
      const start = Math.max(commitment.start, task.earliest);
      const end = Math.min(commitment.end, task.due, horizonEnd);
      if (start < end) {
        const overlapping = busy.filter(period => period.id !== commitment.id && period.start < end && period.end > start);
        const slots = anchors.get(task.id) ?? [];
        slots.push({ id: commitment.id, windows: subtractBusy([{ start, end }], overlapping) });
        anchors.set(task.id, slots);
      }
    }
    return {
      id: commitment.id,
      taskId: commitment.taskId,
      title: commitment.title ?? task?.title ?? '已发布专注时段',
      start: iso(commitment.start),
      end: iso(commitment.end),
      minutes: Math.floor((commitment.end - commitment.start) / MINUTE),
      committed: true,
      goalId: task?.goalId ?? null,
      priority: task?.priority ?? null,
      dueAt: task?.dueAt ?? null,
    };
  });
  return { blocks, anchors };
}

function creditCommitments(minutes, earliest, anchors = []) {
  let remaining = minutes;
  let lastEnd = -Infinity;
  const credits = new Map();
  for (const anchor of anchors) {
    let credit = 0;
    for (const window of anchor.windows) {
      const start = Math.max(window.start, earliest);
      const available = Math.max(0, Math.floor((window.end - start) / MINUTE));
      const placed = Math.min(remaining, available);
      if (!placed) continue;
      credit += placed;
      remaining -= placed;
      lastEnd = Math.max(lastEnd, start + placed * MINUTE);
    }
    if (credit) credits.set(anchor.id, credit);
    if (!remaining) break;
  }
  return { remaining, lastEnd, credits };
}

function preserveActiveBlocks(previousBlocks, tasks, busy, now, zone, anchors, done) {
  const tasksById = new Map(tasks.map(task => [task.id, task]));
  const reserved = [];
  const blocks = [];
  for (const block of previousBlocks) {
    if (!block || block.committed) continue;
    const task = tasksById.get(block.taskId);
    const start = instant(block.start, zone);
    const end = instant(block.end, zone);
    if (!task || task.dependsOn.some(id => !done.has(id)) || start == null || end == null || start > now || end <= now ||
      start < task.earliest || end > task.due) continue;
    const minutes = (end - start) / MINUTE;
    if (!Number.isInteger(minutes) || minutes > creditCommitments(task.minutes, task.earliest, anchors.get(task.id)).remaining || reserved.length ||
      busy.some(event => event.start < end && event.end > now)) continue;
    reserved.push({ start: now, end });
    blocks.push({ ...block, title: task.title, minutes, goalId: task.goalId, dueAt: task.dueAt, priority: task.priority });
  }
  return { blocks, reserved };
}

export function planSchedule({ tasks = [], events = [], preferences = {}, now = new Date(), horizonDays = 14,
  previousBlocks = [], committedBlocks = [] } = {}) {
  const prefs = normalizePreferences(preferences);
  const currentTime = instant(now, prefs.zone) ?? Date.now();
  const firstDay = localDay(localParts(currentTime, prefs.zone));
  const days = positiveInteger(horizonDays, 14);
  const horizonEnd = fromWall(localDay(firstDay, days), prefs.zone);
  const earliest = Math.ceil(currentTime / (5 * MINUTE)) * 5 * MINUTE;
  const normalizedCommitments = normalizeCommitments(committedBlocks, prefs.zone);
  const committedIds = new Set(normalizedCommitments.map(commitment => commitment.id));
  const commitments = normalizedCommitments.filter(commitment => commitment.end > currentTime && commitment.start < horizonEnd);
  const busy = normalizeEvents(events, prefs.zone).filter(event => !committedIds.has(event.id)).concat(normalizedCommitments)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const orderedTasks = normalizeTasks(tasks, prefs.zone);
  const done = new Set(tasks.filter(task => ['done', 'completed'].includes(String(task?.status ?? '').toLowerCase())).map(task => task.id));
  const graph = orderDependencies(orderedTasks);
  const fixed = anchorCommitments(commitments, orderedTasks, busy, horizonEnd);
  const active = preserveActiveBlocks(previousBlocks, orderedTasks, busy, currentTime, prefs.zone, fixed.anchors, done);
  const workWindows = makeWindows(firstDay, days, earliest, prefs);
  const windows = subtractBusy(subtractBusy(workWindows, busy), active.reserved);
  const context = { ...graph, anchors: fixed.anchors, done, horizonEnd, active: new Map(active.blocks.map(block => [block.taskId, block])) };
  let result = placeTasks(graph.ordered, windows, prefs, false, context);
  if (windows.some(window => window.focus)) {
    const focused = placeTasks(graph.ordered, windows, prefs, true, context);
    // A preferred focus time can never reduce capacity for another task.
    if (orderedTasks.every(task => focused.remainder.get(task.id) <= result.remainder.get(task.id))) result = focused;
  }
  const committed = fixed.blocks.map(block => ({ ...block, creditedMinutes: result.credits.get(block.id) ?? 0 }));
  const blocks = committed.concat(active.blocks, result.blocks).sort((a, b) => a.start.localeCompare(b.start) || String(a.id).localeCompare(String(b.id)));
  const unscheduled = findUnscheduled(orderedTasks, result.remainder, currentTime, horizonEnd, result.blocked);
  return {
    blocks,
    unscheduled,
    conflicts: overlappingEvents(busy, currentTime, horizonEnd),
    changes: compareBlocks(previousBlocks, blocks, currentTime),
    generatedAt: iso(currentTime),
    horizonEnd: iso(horizonEnd),
    timeZone: prefs.zone,
    summary: {
      availableMinutes: windows.reduce((total, window) => total + Math.max(0, Math.floor(window.end / MINUTE) - Math.ceil(window.start / MINUTE)), 0),
      scheduledMinutes: blocks.reduce((total, block) => total + creditedMinutes(block), 0),
      remainingMinutes: unscheduled.reduce((total, task) => total + task.remainingMinutes, 0),
      scheduledTasks: new Set(blocks.filter(block => creditedMinutes(block) > 0).map(block => block.taskId)).size,
      fullyScheduledTasks: orderedTasks.length - unscheduled.length,
      totalTasks: orderedTasks.length,
    },
  };
}

function impactOnGoals(affectedTasks) {
  const goals = new Map();
  for (const task of affectedTasks) {
    if (task.goalId == null) continue;
    const goal = goals.get(task.goalId) ?? {
      goalId: task.goalId, taskIds: [], scheduledMinutesDelta: 0, remainingMinutesDelta: 0, delayedTasks: 0,
    };
    goal.taskIds.push(task.taskId);
    goal.scheduledMinutesDelta += task.minutes - task.previousMinutes;
    goal.remainingMinutesDelta += task.remainingMinutesDelta;
    if (task.delayMinutes > 0 || task.completionDelayMinutes > 0) goal.delayedTasks += 1;
    goals.set(task.goalId, goal);
  }
  return [...goals.values()].map(goal => ({
    ...goal,
    status: goal.remainingMinutesDelta > 0 ? 'at_risk' : goal.remainingMinutesDelta < 0 ? 'improved' : goal.delayedTasks ? 'delayed' : 'changed',
  }));
}

export function simulateSchedule(parameters = {}, options = {}) {
  const { extraEvents = [], removeEventIds = [], taskOverrides = {}, extraTasks = [] } = options;
  const overrides = Array.isArray(taskOverrides)
    ? new Map(taskOverrides.map(override => [String(override.taskId ?? override.id), override]))
    : new Map(Object.entries(taskOverrides));
  const removed = new Set(removeEventIds);
  const now = parameters.now ?? new Date();
  const baselineTasks = parameters.tasks ?? [];
  const scenarioTasks = baselineTasks.map(task => ({ ...task, ...overrides.get(String(task.id)), id: task.id })).concat(extraTasks);
  const baseline = planSchedule({ ...parameters, now });
  const scenario = planSchedule({
    ...parameters,
    now,
    tasks: scenarioTasks,
    events: (parameters.events ?? []).filter(event => !removed.has(event.id)).concat(extraEvents),
    previousBlocks: baseline.blocks,
  });
  const before = new Map(baseline.unscheduled.map(task => [task.taskId, task.remainingMinutes]));
  const after = new Map(scenario.unscheduled.map(task => [task.taskId, task.remainingMinutes]));
  const changes = new Map(scenario.changes.map(change => [change.taskId, change]));
  const affectedTasks = scenarioTasks.flatMap(task => {
    const change = changes.get(task.id);
    const remainingMinutesDelta = (after.get(task.id) ?? 0) - (before.get(task.id) ?? 0);
    if (!change && !remainingMinutesDelta) return [];
    const {
      previousStart = null, start = null, previousEnd = null, end = null, previousMinutes = 0, minutes = 0,
    } = change ?? {};
    return [{
      taskId: task.id, title: task.title, goalId: task.goalId ?? null, type: change?.type ?? 'capacity',
      previousStart, start, previousEnd, end, previousMinutes, minutes, remainingMinutesDelta,
      delayMinutes: previousStart && start ? (Date.parse(start) - Date.parse(previousStart)) / MINUTE : null,
      completionDelayMinutes: previousEnd && end ? (Date.parse(end) - Date.parse(previousEnd)) / MINUTE : null,
    }];
  });
  const conflictKey = conflict => JSON.stringify([[...conflict.eventIds].sort(), conflict.start, conflict.end]);
  const baselineConflicts = new Set(baseline.conflicts.map(conflictKey));
  return {
    baseline,
    scenario,
    impact: {
      scheduledMinutesDelta: scenario.summary.scheduledMinutes - baseline.summary.scheduledMinutes,
      remainingMinutesDelta: scenario.summary.remainingMinutes - baseline.summary.remainingMinutes,
      affectedTasks,
      goals: impactOnGoals(affectedTasks),
      newConflicts: scenario.conflicts.filter(conflict => !baselineConflicts.has(conflictKey(conflict))),
    },
  };
}
