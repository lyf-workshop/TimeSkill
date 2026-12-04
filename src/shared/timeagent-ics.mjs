import ICAL from './ical.mjs';
import { addMinutes, catalogNameKey, dateTime, epoch, eventTypes, identifier, invalid, MINUTE, normalizeEvent, shiftDay, wall } from './timeagent-model.mjs';

function readTime(property, repeating) {
  const value = property?.getFirstValue();
  if (!value || typeof value.toICALString !== 'function') invalid('ICS 日程缺少有效日期。');
  const zone = property.getParameter('tzid') || value.zone?.tzid || 'floating';
  if (value.isDate) return dateTime(value.toString(), {allowDate:true});
  if (value.second) invalid('支持精确到分钟的 ICS 日程，请先调整带秒数的时间。');
  const local = value.toString().slice(0, 16);
  if (['floating', 'Asia/Shanghai', 'Asia/Chongqing', 'Asia/Hong_Kong'].includes(zone)) return dateTime(local);
  if (zone === 'UTC' || zone === 'Z') return dateTime(wall(value.toJSDate().valueOf() + 480 * MINUTE));
  if (repeating) invalid('跨时区的重复规则可能随夏令时变化，请先展开后导入。');
  try {
    // Use the calendar's VTIMEZONE when ical.js has resolved its zone.
    if (value.zone.tzid === zone) return dateTime(wall(value.toJSDate().valueOf() + 480 * MINUTE));
    const format = new Intl.DateTimeFormat('sv-SE', {timeZone:zone, year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const wanted = epoch(local);
    let guess = wanted;
    for (let i=0; i<3; i++) {
      const printed = format.format(new Date(guess)).replace(' ', 'T');
      if (printed === local) return dateTime(wall(guess + 480 * MINUTE));
      guess += wanted - epoch(printed);
    }
  } catch { /* Unsupported zone is reported with the calendar entry. */ }
  invalid('无法转换 ICS 日程的时区或夏令时边界：' + zone);
}

function recurrence(component, start) {
  const rules = component.getAllProperties('rrule');
  if (!rules.length) return {repeat:'none'};
  const rule = rules[0].getFirstValue();
  const repeat = rule.freq?.toLowerCase();
  const parts = rule.parts ?? {};
  const weekday = ['SU','MO','TU','WE','TH','FR','SA'][component.getFirstPropertyValue('dtstart').dayOfWeek() - 1];
  const sameWeekday = Object.keys(parts).length === 1 && repeat === 'weekly' && parts.BYDAY?.length === 1 && parts.BYDAY[0] === weekday;
  if (rules.length !== 1 || !['daily','weekly'].includes(repeat) || rule.interval !== 1 ||
      (Object.keys(parts).length && !sameWeekday)) invalid('此 ICS 重复规则超出范围，支持每天或每周同一天重复。');
  let until = null;
  if (rule.until) {
    const value = rule.until;
    const ending = value.zone?.tzid === 'UTC' ? wall(value.toJSDate().valueOf() + 480 * MINUTE) : value.toString();
    until = ending.slice(0,10);
    if (!value.isDate && ending.slice(11,16) < start.slice(11,16)) until = shiftDay(until, -1);
  } else if (rule.count != null) {
    if (!Number.isInteger(rule.count) || rule.count < 1 || rule.count > 10000) invalid('ICS 重复次数超出范围。');
    until = shiftDay(start.slice(0,10), (rule.count-1) * (repeat === 'daily' ? 1 : 7));
  }
  return {repeat,until};
}

function reviewedCourseRows(events,items) {
  const groups = new Map(), owners = new Map(), adopt = new Map(), replace = new Set();
  const seriesUid = /^(pdf-[a-f0-9]{64})-(\d{1,2})@timeagent\.course$/;
  for (const item of items) {
    const uid = String(item.getFirstPropertyValue('uid'));
    const match = seriesUid.exec(uid);
    if (!match || item.getFirstPropertyValue('x-timeagent-type') !== 'course') invalid('请从课程核对页提交完整的 PDF 课程。');
    const key = match[1], legacy = item.getFirstPropertyValue('x-timeagent-legacy-course');
    if (legacy && (!/^course-[a-f0-9]{32}$/.test(legacy) || (owners.has(legacy) && owners.get(legacy) !== key))) {
      invalid('无法区分旧课表中的两门课程，请先核对课程。',409);
    }
    if (legacy) owners.set(legacy,key);
    if (!groups.has(key)) groups.set(key,{legacy, current:[], old:[], uids:[]});
    const group = groups.get(key);
    if (group.legacy !== legacy) invalid('同一课程关联了不同的旧记录。');
    group.uids[Number(match[2])] = uid;
  }
  for (const event of events) {
    const current = seriesUid.exec(event.uid || '')?.[1];
    const old = /^course:(course-[a-f0-9]{32}):\d{4}-\d\d-\d\d@timeagent\.course$/.exec(event.uid || '')?.[1];
    const group = groups.get(current || owners.get(old));
    if (!group) continue;
    if (event.readOnly) invalid('该课程由原始日历管理。',409);
    if (current) group.current.push(event);
    else group.old.push(event);
  }
  for (const group of groups.values()) {
    // Once a source row owns a series it cannot adopt further unrelated legacy rows.
    const previous = group.current.length ? group.current : group.old.sort((a,b) => a.start.localeCompare(b.start));
    for (const [index,event] of previous.entries()) {
      replace.add(event.id);
      if (!group.current.length && group.uids[index]) adopt.set(group.uids[index],event);
    }
  }
  return {adopt,replace};
}

export function importCalendar(state, text, replacePdfCourses = false) {
  let calendar, items;
  try {
    calendar = new ICAL.Component(ICAL.parse(text));
    if (calendar.name !== 'vcalendar') invalid('请选择 VCALENDAR 格式文件。');
    items = calendar.getAllSubcomponents('vevent');
    if (!items.length || items.length > 500) invalid('ICS 文件应包含 1 至 500 条日程。');
  } catch (error) { invalid(error.status ? error.message : '无法解析 ICS 日历。'); }
  if (replacePdfCourses && calendar.getFirstPropertyValue('x-timeagent-course-review') !== '2') invalid('请从课程核对页提交完整的 PDF 课程。');
  const reviewed = replacePdfCourses ? reviewedCourseRows(state.events,items) : null;
  const byUid = new Map(state.events.map(e => [e.uid || e.id + '@timeagent.local',e]));
  const focusByUid = new Map(state.blocks.map(b => [b.id + '@timeagent.local',b]));
  const categories = state.categories || [];
  const byCategoryName = new Map(categories.map(category => [catalogNameKey(category.name), category]));
  const unmatched = new Set();
  let created = 0, updated = 0, unchanged = 0;
  const seen = new Set();
  for (const item of items) {
    const uid = String(item.getFirstPropertyValue('uid') || '');
    const title = String(item.getFirstPropertyValue('summary') || '').trim();
    if (!uid || uid.length > 512 || !title || title.length > 240 || seen.has(uid)) invalid('ICS 日程需要唯一 UID 和有效名称，每条日程最多 240 字。');
    seen.add(uid);
    if (['recurrence-id','exdate','rdate','exrule'].some(key => item.hasProperty(key)) ||
      String(item.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED') invalid('此 ICS 包含例外日期、调课或取消实例，请先展开为独立日程后导入。');
    const startProperty = item.getFirstProperty('dtstart');
    const start = readTime(startProperty, item.hasProperty('rrule'));
    const allDay = startProperty.getFirstValue().isDate;
    const endProperty = item.getFirstProperty('dtend');
    const duration = item.getFirstPropertyValue('duration');
    if (duration && (duration.toSeconds() <= 0 || duration.toSeconds() % 60)) invalid('ICS 日程时长必须为正整数分钟。');
    if (endProperty && endProperty.getFirstValue().isDate !== allDay) invalid('ICS 日程的开始与结束日期格式不一致。');
    const end = endProperty ? readTime(endProperty, item.hasProperty('rrule')) : duration ?
      addMinutes(start, duration.toSeconds()/60) : allDay ? addMinutes(start,1440) : null;
    if (!end) invalid('定时日程需要结束时间或持续时长。');
    const rawType = String(item.getFirstPropertyValue('x-timeagent-type') ?? '').toLowerCase();
    const stored = byUid.get(uid) || reviewed?.adopt.get(uid);
    const categoryRef = item.getFirstPropertyValue('x-timeagent-category-id');
    const names = item.getAllProperties('categories').flatMap(property => property.getValues()).map(String);
    const available = category => category && (!category.archived || category.id === stored?.categoryId);
    let category = categories.find(c => c.id === categoryRef && available(c));
    if (!category) category = names.map(name => byCategoryName.get(catalogNameKey(name))).find(available);
    if (!category && categoryRef && names.length) unmatched.add(names[0].slice(0, 100));
    const categoryId = category?.id || stored?.categoryId;
    const location = String(item.getFirstPropertyValue('location') ?? '');
    if (location.length > 240) invalid('ICS 地点最长为 240 字。');
    const event = normalizeEvent({ id:stored?.id ?? identifier('event'), calendarId:stored?.calendarId, title, start, end, allDay,
      transparent: String(item.getFirstPropertyValue('transp')).toUpperCase() === 'TRANSPARENT',
      type:eventTypes.includes(rawType) ? rawType : 'personal', location, fixed:String(item.getFirstPropertyValue('x-timeagent-fixed')).toLowerCase() !== 'false',
      uid, ...(categoryId && {categoryId}), ...(stored?.sourceKey && {sourceKey:stored.sourceKey}), ...recurrence(item,start) });
    const block = focusByUid.get(uid);
    if (block) {
      if (event.type === 'focus' && block.title === event.title && block.start === event.start &&
          block.end === event.end && !event.allDay && event.repeat === 'none' && !event.location && !event.fixed) unchanged++;
      else invalid('此专注时段属于任务排程，请在任务中修改后重新规划。',409);
    } else if (stored) {
      if (!reviewed?.adopt.has(uid) && JSON.stringify(normalizeEvent({...stored,uid})) === JSON.stringify(event)) unchanged++;
      else {
        if (stored.readOnly) invalid('该日程由原始日历或课表管理。',409);
        state.events[state.events.findIndex(e => e.id === stored.id)] = event;
        updated++;
      }
    } else { state.events.push(event); created++; }
  }
  const before = state.events.length;
  if (reviewed) state.events = state.events.filter(event => !reviewed.replace.has(event.id) || seen.has(event.uid));
  const removed = before - state.events.length;
  return {count:items.length,created,updated,unchanged,...(removed && {removed}),...(unmatched.size && {unmatchedCategories:[...unmatched]})};
}

function calendarTime(value, allDay) {
  if (allDay) return ICAL.Time.fromDateString(value.slice(0,10));
  return ICAL.Time.fromJSDate(new Date(epoch(value) - 480 * MINUTE), true);
}

export function exportCalendar(state, now) {
  const calendar = new ICAL.Component('vcalendar');
  calendar.addPropertyWithValue('version','2.0');
  calendar.addPropertyWithValue('prodid','-//TimeSkill//Campus Calendar//ZH');
  const entries = [...state.events, ...state.blocks];
  for (const entry of entries) {
    const event = new ICAL.Component('vevent');
    calendar.addSubcomponent(event);
    event.addPropertyWithValue('uid',entry.uid || entry.id + '@timeagent.local');
    event.addPropertyWithValue('dtstamp',ICAL.Time.fromJSDate(new Date(now),true));
    event.addPropertyWithValue('summary',entry.title);
    event.addPropertyWithValue('dtstart',calendarTime(entry.start,entry.allDay));
    event.addPropertyWithValue('dtend',calendarTime(entry.end,entry.allDay));
    if (entry.transparent) event.addPropertyWithValue('transp','TRANSPARENT');
    if (entry.location) event.addPropertyWithValue('location',entry.location);
    event.addPropertyWithValue('x-timeagent-type',entry.type);
    const category = entry.categoryId && state.categories?.find(c => c.id === entry.categoryId);
    if (category) {
      event.addPropertyWithValue('x-timeagent-category-id',category.id);
      const labels = new ICAL.Property('categories');
      labels.setValues([category.name]);
      event.addProperty(labels);
    }
    event.addPropertyWithValue('x-timeagent-fixed',String(entry.fixed !== false));
    if (entry.repeat && entry.repeat !== 'none') {
      const end = entry.until && calendarTime(entry.until + 'T23:59',entry.allDay);
      event.addPropertyWithValue('rrule',ICAL.Recur.fromString('FREQ=' + entry.repeat.toUpperCase() + (end ? ';UNTIL=' + end.toICALString() : '')));
    }
  }
  return {text:calendar.toString() + '\r\n', count:entries.length};
}
