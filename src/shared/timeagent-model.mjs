import { subtractBusy } from '../server/planner.mjs';

export const MINUTE = 60_000;
export const DAY = 1440 * MINUTE;
export const ZONE = 'Asia/Shanghai';
export const eventTypes = ['course', 'meeting', 'sport', 'exam', 'personal', 'focus'];
export const categoryColors = ['blue', 'purple', 'green', 'ochre', 'rose', 'cyan'];
export const catalogNameKey = value => String(value ?? '').trim().normalize('NFKC').toLowerCase();
export const priorities = ['high', 'medium', 'low'];
export const campusDay = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE }).format(date);
export const wall = epoch => new Date(epoch).toISOString().slice(0, 16);
export const epoch = value => Date.parse(value + (value.length === 10 ? 'T00:00' : '') + ':00Z');
export const shiftDay = (day, count) => wall(epoch(day) + count * DAY).slice(0, 10);
export const addMinutes = (value, count) => wall(epoch(value) + count * MINUTE);
export const identifier = prefix => prefix + '-' + crypto.randomUUID();
export function invalid(message, status = 400) { throw Object.assign(new Error(message), { status }); }

export function dateTime(value, { allowDate = false } = {}) {
  if (typeof value !== 'string') invalid('请输入日期和时间。');
  const normalized = allowDate && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T00:00' : value;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized) ||
      !Number.isFinite(epoch(normalized)) || wall(epoch(normalized)) !== normalized ||
      normalized < '1900' || normalized >= '2200') invalid('请使用有效的校园当地日期和时间（YYYY-MM-DDTHH:mm）。');
  return normalized;
}

export function range(state, args = {}) {
  const start = dateTime(args.start ?? state.today, { allowDate: true });
  const end = dateTime(args.end ?? shiftDay(start.slice(0, 10), 7), { allowDate: true });
  if (end <= start || epoch(end) - epoch(start) > 370 * DAY) invalid('时间范围必须大于零且最多为 370 天。');
  return { start, end };
}

export function normalizeEvent(input) {
  const title = input.title?.trim();
  if (!title) invalid('请填写日程名称。');
  const start = dateTime(input.start);
  const end = dateTime(input.end);
  if (end <= start || epoch(end) - epoch(start) > 370 * DAY) invalid('请检查日程起止时间，单次日程最长为 370 天。');
  const repeat = input.repeat ?? 'none';
  const until = input.until || null;
  if (until && (dateTime(until, { allowDate: true }).slice(0, 10) !== until || until < start.slice(0, 10))) invalid('重复截止日期不能早于首日。');
  const period = repeat === 'daily' ? DAY : repeat === 'weekly' ? 7 * DAY : Infinity;
  if (epoch(end) - epoch(start) > period) invalid('重复日程的时长不能大于重复周期。');
  if (input.allDay && (!start.endsWith('T00:00') || !end.endsWith('T00:00'))) invalid('全天日程的开始和结束时间均须为午夜。');
  return { id: input.id, title, start, end, type: input.type ?? 'personal', location: input.location?.trim() ?? '',
    fixed: input.fixed ?? true, repeat, until: repeat === 'none' ? null : until, allDay: input.allDay ?? false,
    ...(input.transparent && {transparent:true}), ...(input.categoryId && {categoryId: input.categoryId}),
    ...(input.sourceKey && {sourceKey: input.sourceKey}), ...(input.uid && {uid: input.uid}),
    ...(input.calendarId && input.calendarId !== 'local' && {calendarId: input.calendarId}) };
}

function occurrenceRange(event, from, to) {
  const original = epoch(event.start), duration = epoch(event.end) - original;
  const period = event.repeat === 'daily' ? DAY : event.repeat === 'weekly' ? 7*DAY : 0;
  const limit = event.until && period ? Math.min(to,epoch(event.until)+DAY) : to;
  const start = period ? original + Math.max(0,Math.floor((from-duration-original)/period)+1)*period : original;
  if (start >= limit || start+duration <= from) return null;
  return {start,duration,period,limit};
}

function eventMatches(e,args) {
  return (!args.type || e.type === args.type) && (!args.categoryId || e.categoryId === args.categoryId)
    && (!args.calendarId || (e.calendarIds?.length ? e.calendarIds.includes(args.calendarId) : (e.calendarId || 'local') === args.calendarId))
    && (!args.sourceKey || e.sourceKey === args.sourceKey) &&
    (!args.query || e.title.includes(args.query) || e.location?.includes(args.query));
}

// Each series is an already-sorted stream. Merge its next instance to keep memory
// proportional to the number of base events when a client reads one calendar page.
function* occurrences(state,args) {
  const bounds = range(state,args), from = Math.max(epoch(bounds.start),args.cursor ? epoch(dateTime(args.cursor.start)) : -Infinity), to = epoch(bounds.end);
  if (from >= to) return;
  const heap = [];
  const less = (a,b) => a.start < b.start || a.start === b.start && a.key.localeCompare(b.key) < 0;
  const push = row => {
    let i=heap.length;
    heap.push(row);
    while(i>0) {
      const p = (i-1)>>1;
      if (!less(row,heap[p])) break;
      heap[i]=heap[p]; i=p;
    }
    heap[i]=row;
  };
  const add = (event,block) => {
    if (!eventMatches(event,args)) return;
    const span = occurrenceRange(event,from,to);
    if (!span) return;
    push({...span,event,block,key:span.period ? event.id+'@'+wall(span.start).slice(0,10) : event.id});
  };
  for (const event of state.events) add(event,false);
  if (args.includeBlocks !== false) for (const block of state.blocks) add(block,true);
  while (heap.length) {
    const row = heap[0], last = heap.pop();
    if (heap.length) {
      let i=0;
      while (2*i+1 < heap.length) {
        let child=2*i+1;
        if (child+1<heap.length && less(heap[child+1],heap[child])) child++;
        if (!less(heap[child],last)) break;
        heap[i]=heap[child]; i=child;
      }
      heap[i]=last;
    }
    const start = row.period ? wall(row.start) : row.event.start;
    if (!args.cursor || start > args.cursor.start || start === args.cursor.start && row.key.localeCompare(args.cursor.id)>0) {
      yield row.block ? row.event : {...row.event,id:row.key,seriesId:row.event.id,start,end:row.period ? wall(row.start+row.duration) : row.event.end};
    }
    if (row.period && row.start+row.period < row.limit) {
      row.start += row.period;
      row.key = row.event.id+'@'+wall(row.start).slice(0,10);
      push(row);
    }
  }
}

export function listEvents(state,args={}) { return [...occurrences(state,args)]; }

export function eventPage(state,args) {
  const events=[],limit=args.limit ?? 500;
  for (const event of occurrences(state,args)) {
    if (events.length === limit) {
      const last=events.at(-1);
      return {events,nextCursor:{start:last.start,id:last.id}};
    }
    events.push(event);
  }
  return {events,nextCursor:null};
}

export function conflictReport(state, args) {
  const bounds = range(state,args);
  const events=[], conflicts=[];
  let active=[], truncated=false;
  for (const b of occurrences(state,args)) {
    if (args.ignoreId && (b.id === args.ignoreId || b.seriesId === args.ignoreId)) continue;
    if (b.transparent) continue;
    if (events.length < 500) events.push(b);
    else truncated=true;
    active=active.filter(a=>a.end>b.start);
    for (const a of active) {
      if (conflicts.length === 500) return {events,conflicts,truncated:true};
      conflicts.push({ id: a.id, otherId: b.id, title: a.title, otherTitle: b.title,
        start: b.start < bounds.start ? bounds.start : b.start,
        end: [a.end,b.end,bounds.end].sort()[0] });
    }
    active.push(b);
  }
  return {events,conflicts,truncated};
}

export function weeklyRuleWindows(state, args) {
  const rules = (state.planningRules ?? []).filter(rule => rule.enabled && rule.kind === 'weekly_block');
  if (!rules.length) return [];
  const {start,end} = range(state,args);
  const periods = [];
  for (let day = start.slice(0,10); day < end; day = shiftDay(day,1)) {
    const weekday = new Date(epoch(day)).getUTCDay() || 7;
    for (const rule of rules) {
      if (!rule.weekdays.includes(weekday)) continue;
      const begins = day + 'T' + rule.startTime, ends = day + 'T' + rule.endTime;
      const left = begins > start ? begins : start, right = ends < end ? ends : end;
      if (left < right) periods.push({ruleId:rule.id,ruleName:rule.name,start:left,end:right});
    }
  }
  return periods.sort((a,b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.ruleId.localeCompare(b.ruleId));
}

export function weeklyRuleNotes(periods) {
  const counts = new Map();
  for (const period of periods) {
    const note = counts.get(period.ruleId);
    if (note) note.occurrences++;
    else counts.set(period.ruleId,{ruleId:period.ruleId,ruleName:period.ruleName,kind:'weekly_block',status:'excluded',occurrences:1});
  }
  return [...counts.values()].map(note => ({...note,message:'「' + note.ruleName + '」在所选范围内保留了 ' + note.occurrences + ' 段时间。'}));
}

export function freeWindows(state, args, includeBlocks = true, protectedPeriods = weeklyRuleWindows(state,args)) {
  const { start, end } = range(state, args);
  const windows = [];
  for (let day = start.slice(0, 10); day <= end.slice(0, 10); day = shiftDay(day, 1)) {
    const earliest = Math.max(epoch(start), epoch(day + 'T08:00'));
    const latest = Math.min(epoch(end), epoch(day + 'T22:00'));
    if (earliest < latest) windows.push({ start: earliest, end: latest });
  }
  const from=epoch(start), to=epoch(end);
  // Minute precision allows a bounded difference array even for hundreds of
  // overlapping daily series spanning the entire planning horizon.
  const coverage = new Int32Array((to-from)/MINUTE+1);
  let count=protectedPeriods.length;
  for (const period of protectedPeriods) {
    coverage[(epoch(period.start)-from)/MINUTE]++;
    coverage[(epoch(period.end)-from)/MINUTE]--;
  }
  for (const items of includeBlocks ? [state.events,state.blocks] : [state.events]) {
    for (const event of items) {
      if (event.transparent) continue;
      const span=occurrenceRange(event,from,to);
      if (!span) continue;
      for (let at=span.start; at<span.limit; at+=span.period) {
        coverage[(Math.max(at,from)-from)/MINUTE]++;
        coverage[(Math.min(at+span.duration,to)-from)/MINUTE]--;
        count++;
        if (!span.period) break;
      }
    }
  }
  if (!count) return windows;
  const busy=[];
  let depth=0, first;
  for(let i=0;i<coverage.length;i++) {
    const prior=depth; depth+=coverage[i];
    if (!prior && depth) first=from+i*MINUTE;
    if (prior && !depth) busy.push({start:first,end:from+i*MINUTE});
  }
  let index=0;
  return windows.flatMap(w => {
    while (index<busy.length && busy[index].end<=w.start) index++;
    let last=index;
    while (last<busy.length && busy[last].start<w.end) last++;
    return subtractBusy([w],busy.slice(index,last));
  });
}

export function normalizeTask(input) {
  const title = input.title?.trim();
  if (!title) invalid('请填写任务名称。');
  const dueAt = dateTime(input.dueAt);
  return { id: input.id, title, dueAt, estimateMinutes: input.estimateMinutes, priority: input.priority ?? 'medium',
    progress: input.progress ?? 0, subtasks: input.subtasks ?? [], ...(input.sourceKey && {sourceKey: input.sourceKey}) };
}

export function changedItems(before, after) {
  const diff = [];
  for (const collection of ['events', 'tasks', 'blocks', 'calendars', 'categories', 'shortcuts', 'shortcutRuns', 'planningRules']) {
    if (before[collection] === after[collection]) continue;
    const left = new Map((before[collection] ?? []).map(item => [item.id, item]));
    const right = new Map((after[collection] ?? []).map(item => [item.id, item]));
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(id) ?? null, b = right.get(id) ?? null;
      if (JSON.stringify(a) !== JSON.stringify(b)) diff.push({ collection, id, before: a, after: b });
    }
  }
  return diff;
}

function reserveSessions(windows, deadline, needed, limit, minimum, placed) {
  for (let i=windows.length-1; i>=0 && needed>0; i--) {
    const w=windows[i], latest=Math.min(w.end,deadline);
    const capacity=(latest-w.start)/MINUTE;
    if (capacity<minimum || needed<minimum) continue;
    const minutes=Math.min(needed,capacity,limit), first=latest-minutes*MINUTE;
    const parts=[];
    if (w.start<first) parts.push({start:w.start,end:first});
    if (latest<w.end) parts.push({start:latest,end:w.end});
    windows.splice(i,1,...parts);
    if (w.start<first) i++;
    placed.push({start:wall(first),end:wall(latest),minutes});
    needed-=minutes;
  }
  return needed;
}

function focusCapacity(windows,deadline,goal) {
  return windows.reduce((n,w) => n+Math.floor(Math.max(0,Math.min(w.end,deadline)-w.start)/(MINUTE*goal)),0);
}

function focusNotes(rules, task, sessions, remaining, missing, earlierLoss, from) {
  // Consecutive subtasks count as one uninterrupted work period, even across a task-step boundary.
  const spans=[];
  for (const session of sessions) {
    const previous=spans.at(-1);
    if (previous && previous.end===session.start) previous.end=session.end;
    else spans.push({start:session.start,end:session.end});
  }
  const lengths=spans.map(span => (epoch(span.end)-epoch(span.start))/MINUTE);
  const longestMinutes=lengths.reduce((max,len) => Math.max(max,len),0);
  return rules.map(rule => {
    const goal=rule.minutes, complete=lengths.reduce((n,len) => n+Math.floor(len/goal),0);
    const base={ruleId:rule.id,ruleName:rule.name,kind:rule.kind,taskId:task.id,taskTitle:task.title,minutes:goal,longestMinutes};
    const target='「'+task.title+'」', preference='连续 '+goal+' 分钟';
    if (!longestMinutes) return {...base,status:'unscheduled',message:target+(task.dueAt<=from ? '已过截止时间' : '截止前没有可用时段')+'，未安排'+preference+'。'};
    if (!missing && remaining<goal && longestMinutes>=remaining)
      return {...base,status:'short_task',message:target+'只剩 '+remaining+' 分钟，已连续安排全部剩余工作。'};
    if (!missing && remaining>=goal && complete>=Math.floor(remaining/goal))
      return {...base,status:'met',message:target+'已获得'+preference+'的时段，最长连续 '+longestMinutes+' 分钟。'};
    const earlier=earlierLoss.has(goal) && complete<Math.floor(remaining/goal);
    const detail=missing ? '截止前仍缺 '+missing+' 分钟。' : '已分段排入截止前的空档。';
    return {...base,status:'split',message:target+'期望'+preference+'，实际最长连续 '+longestMinutes+' 分钟。'
      +(earlier ? '较早截止或同截止排序在前的任务已优先占用时间。' : '')+detail};
  });
}

// Work backward through each task's deadline, handing earlier deadlines capacity first.
export function planRemaining(state, from) {
  const start = dateTime(from, {allowDate:true});
  const end = shiftDay(start.slice(0, 10), 180);
  const protectedPeriods=weeklyRuleWindows(state,{start,end});
  const ruleNotes=weeklyRuleNotes(protectedPeriods);
  const kept = state.blocks.filter(b => b.start < start && (b.end <= start ||
    !listEvents(state, {start, end:b.end, includeBlocks:false}).some(event => !event.transparent))).map(b => {
    if (b.end<=start) return b;
    const due=state.tasks.find(task => task.id===b.taskId)?.dueAt ?? b.end;
    const hard=protectedPeriods.find(period => period.start<b.end && period.end>start);
    const cut=[b.end,due,hard?.start ?? b.end].sort()[0];
    if (cut>=b.end) return b;
    const end=cut<start ? start : cut;
    const clipped={...b,end,minutes:(epoch(end)-epoch(b.start))/MINUTE};
    if (clipped.sessionId) clipped.sessionEnd=end;
    return clipped;
  });
  const windows = freeWindows({...state, blocks:kept}, {start, end},true,protectedPeriods);
  const originalWindows = [...windows];
  const preferences=(state.planningRules ?? []).filter(rule => rule.kind==='focus_preference' && rule.enabled);
  const blocks = [...kept], unscheduled = [];
  const tasks = [...state.tasks].sort((a,b) => a.dueAt.localeCompare(b.dueAt) ||
    priorities.indexOf(a.priority) - priorities.indexOf(b.priority) || a.id.localeCompare(b.id));
  for (const task of tasks) {
    const undone = task.subtasks.filter(step => !step.done);
    const undoneMinutes = undone.reduce((total,step) => total + step.minutes,0);
    const stepMinutes = task.subtasks.reduce((total,step) => total + step.minutes,0);
    const derivedProgress = stepMinutes && Math.floor(100 * (stepMinutes - undoneMinutes) / stepMinutes);
    const remaining = task.subtasks.length && derivedProgress === task.progress && task.estimateMinutes === stepMinutes ?
      undoneMinutes : Math.ceil(task.estimateMinutes * (100 - task.progress) / 100);
    if (!remaining) continue;
    const active=kept.filter(b=>b.taskId===task.id && b.end>start).map(b=>({start,end:b.end}));
    const reserved = active.reduce((sum,b) => sum+(epoch(b.end)-epoch(start))/MINUTE,0);
    let needed = Math.max(0, remaining - reserved);
    // Explicit overall progress can include part of the earliest unfinished step.
    let alreadyWorked = Math.max(0, undoneMinutes - needed);
    const pendingSteps = [];
    for (const step of undone) {
      const credit = Math.min(alreadyWorked,step.minutes);
      alreadyWorked -= credit;
      if (step.minutes > credit) pendingSteps.push({id:step.id,title:step.title,remaining:step.minutes-credit});
    }
    const labels=[task.title,...undone.map(step=>step.title)].map(catalogNameKey);
    const rules=preferences.filter(rule => rule.keywords.some(term => labels.some(label=>label.includes(catalogNameKey(term)))));
    const placed=[], deadline=epoch(task.dueAt);
    const goals=[...new Set(rules.map(rule=>rule.minutes))].sort((a,b)=>b-a);
    const target=goals[0];
    const earlierLoss=new Set(goals.filter(goal=>focusCapacity(windows,deadline,goal)<focusCapacity(originalWindows,deadline,goal)));
    // Finish a stretch already in progress when the part after "from" can be extended uninterrupted.
    if (target && needed && active.length && reserved%target) {
      const tail=Math.min(needed,target-reserved%target);
      const at=epoch(active[0].end);
      const index=windows.findIndex(w=>w.start===at && Math.min(w.end,deadline)>=at+tail*MINUTE);
      if (index>=0) {
        const stop=at+tail*MINUTE, w=windows[index];
        if (stop===w.end) windows.splice(index,1);
        else windows[index]={start:stop,end:w.end};
        placed.push({start:wall(at),end:wall(stop),minutes:tail});
        needed-=tail;
      }
    }
    for (const goal of goals) {
      if (!needed) break;
      needed=reserveSessions(windows,deadline,needed,Math.max(60,goal),goal,placed);
      if (needed>0 && needed<goal) needed=reserveSessions(windows,deadline,needed,needed,needed,placed);
    }
    needed=reserveSessions(windows,deadline,needed,Math.max(60,target || 0),1,placed);
    placed.sort((a,b) => a.start.localeCompare(b.start));
    if (rules.length) {
      ruleNotes.push(...focusNotes(rules,task,[...active,...placed],remaining,needed,earlierLoss,start));
    }
    for (const session of placed) {
      let cursor = session.start, left = session.minutes;
      while (left) {
        const step = pendingSteps[0];
        const minutes = Math.min(left,step?.remaining ?? left), end = addMinutes(cursor,minutes);
        blocks.push({id:'block-' + task.id + '@' + cursor, taskId:task.id, title:step ? task.title + ' · ' + step.title : task.title,
          ...(step && {subtaskId:step.id}), ...(target && {sessionId:'session-'+task.id+'@'+session.start,sessionStart:session.start,sessionEnd:session.end}),
          type:'focus', fixed:false,start:cursor,end,minutes});
        if (blocks.length > 3000) invalid('可保存的专注时段最多为 3000 条，请缩短规划范围或减少碎片化安排。',409);
        if (step) {
          step.remaining -= minutes;
          if (!step.remaining) pendingSteps.shift();
        }
        cursor = end;
        left -= minutes;
      }
    }
    if (needed) unscheduled.push({taskId:task.id,title:task.title,remainingMinutes:needed,
      reason:task.dueAt <= start ? 'deadline_passed' : 'insufficient_capacity'});
  }
  blocks.sort((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  return {blocks,unscheduled,ruleNotes,changes:changedItems(state, {...state,blocks})};
}
