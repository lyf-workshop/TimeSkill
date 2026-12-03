import { localDay, shiftDay } from './calendar-date.mjs';

const days = ['一', '二', '三', '四', '五', '六', '日'];
const weekdayTokens = '(?:(?:星期|礼拜|周)\\s*[一二三四五六日天1-7]|(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?))';
const weekdayMatch = new RegExp(weekdayTokens, 'i');
const englishDays = /^(mon|tue|wed|thu|fri|sat|sun)/i;
const separators = /\s*(?:\||\t+)\s*/;
const slotRange = /(?:第\s*)?(\d{1,2})(?:\s*(?:-|至|到|~)\s*(\d{1,2}))?\s*(?:节(?:次)?|periods?\b)/i;
const plainRange = /^(?:第\s*)?(\d{1,2})(?:\s*(?:-|至|到|~)\s*(\d{1,2}))?(?:\s*节(?:次)?)?$/;
const courseHeaders = [
  [/^(?:课程(?:名称)?|科目|课程名|course(?: name)?|subject)$/i, 'title'],
  [/^(?:星期|曜日|周几|上课日|day|weekday)$/i, 'day'],
  [/^(?:节次|节数|时段|上课节次|periods?|slots?)$/i, 'slot'],
  [/^(?:周次|教学周|上课周|weeks?)$/i, 'weeks'],
  [/^(?:教师|老师|任课教师|teacher|instructor)$/i, 'teacher'],
  [/^(?:上课地点|地点|教室|location|room|classroom)$/i, 'location'],
  [/^(?:校区|campus)$/i, 'campus'],
  [/^(?:类别|类型|课程类型|type|category)$/i, 'category'],
  [/^(?:备注|说明|notes?)$/i, 'notes'],
];

const normalize = text => text.normalize('NFKC').replace(/[‐‑‒–—−]/gu, '-').replace(/\r\n?/g, '\n');
const compact = text => (text || '').trim().replace(/^[,，。:：|/;\s]+|[,，。:：|/;\s]+$/g, '');

function weekdayOf(value, allowBare = false) {
  const raw = (value || '').trim();
  const en = englishDays.exec(raw)?.[1]?.toLowerCase();
  if (en) return ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(en) + 1;
  const local = /^(?:(?:周|星期|礼拜)\s*)?([一二三四五六日天1-7])$/.exec(raw);
  if (!local || (!allowBare && raw === local[1])) return undefined;
  const token = local[1] === '天' ? '日' : local[1];
  return /\d/.test(token) ? Number(token) : days.indexOf(token) + 1;
}

function slotsOf(value, allowBare = false) {
  const match = (allowBare ? plainRange : slotRange).exec(value || '');
  if (!match) return {};
  const startSlot = Number(match[1]);
  const endSlot = Number(match[2] ?? match[1]);
  return startSlot >= 1 && endSlot >= startSlot && endSlot <= 24 ? { startSlot, endSlot } : {};
}

function weeksOf(value, allowBare = false) {
  const raw = value || '';
  const match = /\bweeks?\s*[:：]?\s*((?:\d{1,2}\s*[-~,，、至到]?\s*)+)/i.exec(raw)
    ?? /((?:\d{1,2}\s*(?:[-~,，、至到]\s*)?)+)\s*周/.exec(raw);
  const numeric = match?.[1] ?? (allowBare ? /^[第\s]*(\d{1,2}(?:\s*[0-9,，、~\-至到])*)/.exec(raw)?.[1] : null);
  if (!numeric) return [];
  const out = new Set();
  for (const part of numeric.split(/[,，、]/)) {
    const range = /^\s*(\d{1,2})\s*(?:[-~至到]\s*(\d{1,2}))?\s*$/.exec(part);
    if (!range) continue;
    const from = Number(range[1]);
    const to = Number(range[2] ?? range[1]);
    for (let week = Math.max(1, from); week <= to && week <= 32; week += 1) out.add(week);
  }
  const parity = /单\s*周|\bodd\b/i.test(raw) ? 1 : /双\s*周|\beven\b/i.test(raw) ? 0 : null;
  return [...out].filter(week => parity === null || week % 2 === parity).sort((a, b) => a - b);
}

function labeled(text, tag) {
  return compact(new RegExp(`(?:${tag})\\s*[:：]\\s*([^|\\t,，;；。\\n]+)`, 'i').exec(text)?.[1]);
}

function categoryOf(value) {
  const text = value || '';
  if (/实验|实践|\blab\b/i.test(text)) return 'lab';
  if (/选修|\belective\b/i.test(text)) return 'elective';
  if (/公共|通识|\bpublic\b/i.test(text)) return 'public';
  if (/专业|\bmajor\b/i.test(text)) return 'major';
}

function course({ title, day, slot, weeks, teacher, location, campus, category, notes }, allowBare = false) {
  const cleanTitle = compact((title || '').replace(/^(?:课程(?:名称)?|course|subject)\s*[:：]\s*/i, ''))
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '');
  if (!cleanTitle) return null;
  return {
    title: cleanTitle.slice(0, 240), weekday: weekdayOf(day, allowBare), ...slotsOf(slot, allowBare),
    weeks: weeksOf(weeks, allowBare),
    ...(teacher && { teacher: compact(teacher).slice(0, 120) }),
    ...(location && { location: compact(location).slice(0, 220) }),
    ...(campus && { campus: compact(campus).slice(0, 120) }),
    ...(categoryOf(category) && { category: categoryOf(category) }),
    ...(notes && { notes: compact(notes).slice(0, 500) }),
  };
}

function splitColumns(line, csv = false) {
  if (!csv) return line.split(separators).map(compact);
  return [...line.matchAll(/(?:^|,)\s*(?:"((?:[^"]|"")*)"|([^,]*))/g)]
    .map(match => compact(match[1]?.replaceAll('""', '"') ?? match[2]));
}

function headerFor(cells) {
  const keys = cells.map(cell => courseHeaders.find(([match]) => match.test(cell))?.[1]);
  return keys.includes('title') && keys.includes('day') && keys.includes('slot') ? keys : null;
}

function readCourseLine(line, columns) {
  const dayIndex = columns.findIndex(cell => weekdayOf(cell));
  if (dayIndex >= 0 && columns.length >= 3) {
    const titleIndex = dayIndex === 0 ? 1 : 0;
    const slotIndex = dayIndex === 0 ? 2 : dayIndex + 1;
    const fields = columns.slice(slotIndex + 1);
    return course({
      title: columns[titleIndex], day: columns[dayIndex], slot: columns[slotIndex],
      weeks: fields[0], teacher: fields[1]?.replace(/^(?:教师|老师|teacher)\s*[:：]\s*/i, ''),
      location: fields[2]?.replace(/^(?:地点|教室|room|location)\s*[:：]\s*/i, ''),
      campus: fields[3], category: fields[4], notes: fields[5],
    }, true);
  }
  const day = weekdayMatch.exec(line);
  const slot = slotRange.exec(line);
  if (!day || !slot || /^(课程名称|星期|周次|节次)(?:\s|\||$)/.test(line)) return null;
  const title = labeled(line, '课程名称|课程名|course|subject') || (day.index === 0
    ? line.slice(day[0].length, slot.index) : line.slice(0, day.index));
  const rest = line.slice(slot.index + slot[0].length);
  return course({
    title, day: day[0], slot: slot[0], weeks: rest,
    teacher: labeled(rest, '任课教师|教师|老师|teacher|instructor'),
    location: labeled(rest, '地点|教室|room|location'),
    campus: labeled(rest, '校区|campus'), category: labeled(rest, '类别|类型|category'),
    notes: labeled(rest, '备注|说明|notes'),
  });
}

function matrixCell(text, weekday, slots) {
  const lines = text.map(compact).filter(Boolean);
  const combined = lines.join(' / ');
  const label = lines.find(line => !/(?:^第?\d|^\(?[单双]周|^\d.*周|^教师\s*[:：]|^地点\s*[:：]|^教室\s*[:：]|^校区\s*[:：])/.test(line));
  if (!label) return null;
  const title = compact(label.split(/[[(（]/)[0]);
  const fields = {
    title, day: String(weekday), slot: slots, weeks: combined,
    teacher: labeled(combined, '教师|老师|teacher'), location: labeled(combined, '地点|教室|location|room'),
    campus: labeled(combined, '校区|campus'), category: labeled(combined, '类型|类别|category'),
  };
  return course(fields, true);
}

const embeddedSlots = /\(\s*(\d{1,2})(?:\s*[-~至到]\s*(\d{1,2}))?\s*节(?:次)?\s*\)/;
const embeddedFields = {
  校区: 'campus', 场地: 'location', 教室: 'location', 地点: 'location', 上课地点: 'location',
  教师: 'teacher', 老师: 'teacher', 任课教师: 'teacher', 课程类型: 'category', 课程性质: 'category', 类别: 'category',
};

function embeddedWeeks(text) {
  const weeks = new Set(weeksOf(text));
  for (const match of text.matchAll(/(?:第\s*)?(\d{1,2}(?:\s*[-~至到]\s*\d{1,2})?)\s*周/g)) {
    for (const week of weeksOf(`${match[1]}周`)) weeks.add(week);
  }
  const parity = /单\s*周|\(\s*单\s*\)|\bodd\b/i.test(text) ? 1 : /双\s*周|\(\s*双\s*\)|\beven\b/i.test(text) ? 0 : null;
  return [...weeks].filter(week => parity === null || week % 2 === parity).sort((a, b) => a - b);
}

function rowCourseRecords(row) {
  const fragments = (row.parts ?? row.cells).map(part => normalize(part.text));
  const markers = [];
  for (const [index, fragment] of fragments.entries()) {
    const mark = embeddedSlots.exec(fragment);
    if (!mark) continue;
    let startIndex = index;
    let title = fragment.slice(0, mark.index);
    const previousMarker = markers.at(-1)?.index ?? -1;
    if (!title.trim()) {
      while (startIndex > previousMarker + 1) {
        const part = fragments[startIndex - 1];
        if (!/\p{L}/u.test(part) || /[/：:;；]/.test(part) || embeddedSlots.test(part)) break;
        title = part + title;
        startIndex -= 1;
      }
    }
    title = compact(title).replace(/\*+$/, '').trim();
    if (!title || /[/：:;；]/.test(title)) continue;
    markers.push({ index, startIndex, title, slot: `${mark[1]}-${mark[2] ?? mark[1]}`, offset: mark.index + mark[0].length });
  }

  return markers.map((marker, index) => {
    const endIndex = markers[index + 1]?.startIndex ?? fragments.length;
    const metadata = [fragments[marker.index].slice(marker.offset), ...fragments.slice(marker.index + 1, endIndex)].join('');
    const [weekText, ...fields] = metadata.split('/');
    const tags = Object.fromEntries(fields.flatMap(field => {
      const split = field.indexOf(':');
      const key = field.slice(0, split).trim();
      return split >= 1 && Object.hasOwn(embeddedFields, key) ? [[embeddedFields[key], compact(field.slice(split + 1))]] : [];
    }));
    return { title: marker.title, slot: marker.slot, weeks: embeddedWeeks(weekText), ...tags };
  });
}

function weekdayRows(rows) {
  const candidates = rows.flatMap((row, index) => {
    const cells = row.cells.filter(cell => weekdayOf(normalize(cell.text)));
    return cells.length === 1 && Number.isFinite(row.y) ? [{ index, day: weekdayOf(normalize(cells[0].text)), x: cells[0].x, y: row.y }] : [];
  });
  if (candidates.length < 3) return [];
  const left = Math.min(...candidates.map(item => item.x));
  const aligned = candidates.filter(item => Math.abs(item.x - left) <= 5);
  return aligned.length >= 3 && new Set(aligned.map(item => item.day)).size === aligned.length ? aligned : [];
}

function hasPeriodAxis(rows) {
  return rows.some(row => row.cells.filter(cell => /^(?:[1-9]|1\d|2[0-4])$/.test(normalize(cell.text).replace(/\s/g, ''))).length >= 2);
}

function readTransposedMatrix(matrix) {
  const items = [];
  let continuation;
  function add(records, weekday) {
    for (const record of records) {
      const item = course({ ...record, day: String(weekday), weeks: '' }, true);
      if (item?.startSlot) items.push({ ...item, weeks: record.weeks });
    }
  }

  for (const rows of matrix) {
    const marks = weekdayRows(rows);
    if (!marks.length) {
      if (!continuation || !hasPeriodAxis(rows)) { continuation = undefined; continue; }
      for (const row of rows) {
        const matching = continuation.targets.filter(target => Math.abs(row.y - target.y) <= continuation.tolerance);
        if (matching.length === 1) add(rowCourseRecords(row), matching[0].day);
      }
      continue;
    }

    const byIndex = new Map(marks.map(mark => [mark.index, mark]));
    const offsets = new Map();
    let active;
    for (const [index, row] of rows.entries()) {
      if (byIndex.has(index)) active = byIndex.get(index);
      if (!active) continue;
      const records = rowCourseRecords(row);
      if (records.length) {
        add(records, active.day);
        if (!offsets.has(active.day)) offsets.set(active.day, row.y - active.y);
      }
    }
    const observed = [...offsets.values()].sort((a, b) => a - b);
    const spacing = Math.min(...marks.slice(1).map((mark, index) => mark.y - marks[index].y));
    const tolerance = Math.min(4, spacing * 0.08);
    const offset = observed[Math.floor(observed.length / 2)];
    continuation = observed.filter(value => Math.abs(value - offset) <= tolerance).length >= 2
      ? { tolerance, targets: marks.map(mark => ({ day: mark.day, y: mark.y + offset })) } : undefined;
  }
  return items;
}

function readCourseMatrix(matrix) {
  const courses = [];
  for (const rows of matrix) {
    const head = rows.findIndex(row => row.cells.filter(cell => weekdayOf(cell.text, true)).length >= 3);
    if (head < 0) continue;
    const headings = rows[head].cells.filter(cell => weekdayOf(cell.text, true)).map(cell => ({
      day: weekdayOf(cell.text, true), x: cell.x,
    }));
    const positions = headings.map(cell => cell.x).sort((left, right) => left - right);
    const columns = headings.sort((left, right) => left.x - right.x);
    const scale = positions[1] - positions[0];
    if (scale <= 0) continue;
    const left = positions[0] - scale * 0.42;
    let active = null;
    const flush = () => {
      if (!active) return;
      for (const [weekday, text] of active.cells) {
        const item = matrixCell(text, weekday, active.slots);
        if (item) courses.push(item);
      }
    };
    for (const row of rows.slice(head + 1)) {
      const slot = row.cells.find(cell => cell.x < left && (slotsOf(cell.text, true).startSlot));
      if (slot) {
        flush();
        active = { slots: slot.text, cells: new Map() };
      }
      if (!active) continue;
      for (const cell of row.cells.filter(cell => cell.x >= left)) {
        const chosen = columns.reduce((best, current) => Math.abs(current.x - cell.x) < Math.abs(best.x - cell.x) ? current : best);
        const text = active.cells.get(chosen.day) ?? [];
        text.push(cell.text);
        active.cells.set(chosen.day, text);
      }
    }
    flush();
  }
  return courses;
}

function scheduleFrom(text, matrix) {
  let found = [];
  let keys;
  let csv = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const cells = splitColumns(line, keys ? csv : !separators.test(line) && line.includes(','));
    const possibleHeader = headerFor(cells);
    if (possibleHeader) {
      keys = possibleHeader;
      csv = !separators.test(line) && line.includes(',');
      continue;
    }
    let item;
    if (keys && cells.length >= 3) {
      const fields = Object.fromEntries(keys.flatMap((key, index) => key ? [[key, cells[index]]] : []));
      item = course(fields, true);
    } else item = readCourseLine(line, splitColumns(line));
    if (item) found.push(item);
  }
  const transposed = readTransposedMatrix(matrix);
  const fromMatrix = transposed.length ? transposed : readCourseMatrix(matrix);
  if (transposed.length || fromMatrix.length && !found.some(item => item.weekday && item.startSlot && item.weeks.length)) found = fromMatrix;
  const seen = new Set();
  const courses = found.filter(item => {
    const key = JSON.stringify([item.title, item.weekday, item.startSlot, item.endSlot, item.weeks, item.location]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 80);
  const ambiguities = [];
  for (const [row, item] of courses.entries()) {
    if (!item.weekday) ambiguities.push({ row, field: 'weekday', message: '请确认上课星期。', alternatives: days.map(day => `周${day}`) });
    if (!item.startSlot || !item.endSlot) ambiguities.push({ row, field: 'slots', message: '请确认课程开始和结束节次。' });
    if (!item.weeks.length) ambiguities.push({ row, field: 'weeks', message: '未读出教学周范围，请填写实际周次。' });
  }
  if (!courses.length) ambiguities.push({ field: 'courses', message: '未找到可辨认的课程行。可以补充表头，或用“课程 | 星期 | 节次 | 周次 | 教师 | 教室”逐行输入。' });
  if (found.length > courses.length && seen.size > courses.length) ambiguities.push({ field: 'courses', message: '本次预览最多显示 80 门课程，请分批导入。' });
  return { kind: 'schedule', courses, tasks: [], ambiguities,
    confidence: courses.length ? Math.max(0.25, 0.97 - 0.25 * ambiguities.length / courses.length) : 0 };
}

const chineseNumbers = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function parseNumber(text) {
  if (/^\d+$/.test(text)) return Number(text);
  if (text.includes('十')) {
    const [tens, ones] = text.split('十');
    return (chineseNumbers[tens] || 1) * 10 + (chineseNumbers[ones] || 0);
  }
  return chineseNumbers[text];
}

function explicitDay(year, month, day) {
  const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const value = new Date(`${key}T00:00:00.000Z`);
  return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === key ? key : undefined;
}

function deadlineTime(value) {
  const iso = /^T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?/.exec(value);
  if (iso && Number(iso[1]) <= 23 && Number(iso[2]) <= 59 && Number(iso[3] ?? 0) <= 59) {
    return `${iso[1]}:${iso[2]}:${iso[3] ?? '00'}${iso[4] || ''}`;
  }
  const digits = '[0-9零〇一二两三四五六七八九十]+';
  const matcher = new RegExp(`^\\s*(?:[,，]\\s*)?(凌晨|早上|上午|中午|下午|傍晚|晚上|晚间)?\\s*${digits}(?::\\d{2}|(?:点|时)\\s*(?:半|${digits}\\s*分?)?)`);
  const match = matcher.exec(value);
  if (!match) return undefined;
  const normalized = match[0].replace(/^[:：,，\s]*/, '').replace(/^(?:凌晨|早上|上午|中午|下午|傍晚|晚上|晚间)\s*/, '');
  const parts = new RegExp(`^(${digits})(?::(\\d{2})|(?:点|时)\\s*(半|${digits})?)`).exec(normalized);
  if (!parts) return undefined;
  let hour = parseNumber(parts[1]);
  const minute = parts[3] === '半' ? 30 : parseNumber(parts[2] ?? parts[3] ?? '0');
  if (/下午|傍晚|晚上|晚间/.test(match[1] || '') && hour < 12) hour += 12;
  if (/凌晨|早上|上午/.test(match[1] || '') && hour === 12) hour = 0;
  if (!Number.isInteger(hour) || hour > 23 || !Number.isInteger(minute) || minute > 59) return undefined;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

function deadlineCandidates(text, today) {
  const [year, currentMonth] = today.split('-').map(Number);
  const datePattern = /(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号]|\d{1,2}\s*月\s*\d{1,2}\s*[日号]|今天|明天|后天|月底|(?:本|这|下)?(?:周|星期)[一二三四五六日天])/g;
  const available = [];
  for (const match of text.matchAll(datePattern)) {
    const raw = match[0];
    const rest = text.slice(match.index + raw.length);
    const before = text.slice(Math.max(0, match.index - 26), match.index);
    const deadline = /(?:截止(?:时间|日期)?|截至|到期|最迟|前完成|请于|请在|务必在|提交时间|报名时间)[^。；\n]*$/u.test(before)
      || /^(?:([^。；\n]{0,12}))?(?:前|截止)(?:[\s，,。；;]|提交|完成|报名|上传|$)/.test(rest);
    let date;
    let ambiguity;
    if (/^\d/.test(raw)) {
      const parts = raw.match(/\d+/g).map(Number);
      if (parts.length === 3) date = explicitDay(...parts);
      else {
        date = explicitDay(year, ...parts);
        ambiguity = '原文没有年份，暂按当前年份填写。';
      }
    } else if (/^(今天|明天|后天)$/.test(raw)) {
      date = shiftDay(today, ['今天', '明天', '后天'].indexOf(raw));
    } else if (raw === '月底') {
      const last = new Date(Date.UTC(year, currentMonth, 0)).getUTCDate();
      date = explicitDay(year, currentMonth, last);
      ambiguity = '“月底”按当前月份最后一天理解。';
    } else {
      const named = raw.at(-1) === '天' ? '日' : raw.at(-1);
      const target = days.indexOf(named) + 1;
      const current = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
      if (raw.startsWith('下')) date = shiftDay(today, target - current + 7);
      else if (/^[本这]/.test(raw)) date = shiftDay(today, target - current);
      else {
        date = shiftDay(today, (target - current + 7) % 7);
        ambiguity = '原文没有注明哪一周，暂按最近一次该星期填写。';
      }
    }
    if (!date) continue;
    const clock = deadlineTime(rest);
    available.push({ dueAt: clock ? `${date}T${clock}` : date, deadline, ambiguity, raw: match[0] });
  }
  const marked = available.filter(item => item.deadline);
  return [...new Map((marked.length ? marked : available).map(item => [item.dueAt, item])).values()];
}

function checklist(text, label) {
  const marker = new RegExp(`(?:${label})\\s*[:：]?\\s*(.*)`);
  const numbered = /^(?:[-•·]|\d+\s*[.)、]|[一二三四五六七八九十]+\s*[、.)])\s*(.+)$/;
  const lines = text.split(/[\n；;]/).map(line => line.trim());
  const output = [];
  let continuation = false;
  let open = false;
  const add = value => output.push(...value.split(/[、。]/).map(compact).filter(Boolean));
  for (const line of lines) {
    const match = marker.exec(line);
    if (match) {
      if (match[1]) add(match[1]);
      open = true;
      continuation = !match[1];
      continue;
    }
    if (!line || /^(?:[\p{L}\p{N}\s]{1,18}[:：]|截止|报名时间|提交时间|提交地点|联系人|请于|请在)/u.test(line)) {
      open = false;
      continue;
    }
    if (!open) continue;
    const bullet = numbered.exec(line);
    if (bullet) add(bullet[1]);
    else if (continuation) add(line);
    else open = false;
  }
  return [...new Set(output)].slice(0, 12).map(value => value.slice(0, 280));
}

function noticeFrom(text, { now, timeZone }) {
  const lines = text.split('\n').map(compact).filter(Boolean);
  const header = lines.find(line => /^【[^】]+】$|^\[[^\]]+\]$|^(?:标题|主题)\s*[:：]/.test(line));
  const first = header || lines.find(line => !/^(同学们|各位同学|各班班委|大家好)[,，!！。\s]*$/.test(line)) || '';
  const proposedTitle = compact(first.replace(/^(?:标题|主题)\s*[:：]|^[【[]|[】\]]$/g, ''));
  const title = proposedTitle.slice(0, 120) || '待确认通知';
  const dateCandidates = deadlineCandidates(text, localDay(now, timeZone));
  const ambiguities = [];
  let dueAt;
  if (dateCandidates.length === 1) {
    const [choice] = dateCandidates;
    dueAt = choice.dueAt;
    if (choice.ambiguity) ambiguities.push({ row: 0, field: 'dueAt', message: choice.ambiguity, alternatives: [dueAt] });
    if (!choice.deadline) ambiguities.push({ row: 0, field: 'dueAt', message: '只发现日期，原文没有明确说明它是截止时间。', alternatives: [dueAt] });
  } else if (dateCandidates.length > 1) {
    ambiguities.push({ row: 0, field: 'dueAt', message: '原文出现多个日期，请确认对应截止时间。', alternatives: dateCandidates.map(item => item.dueAt) });
  } else {
    ambiguities.push({ row: 0, field: 'dueAt', message: '未识别到明确的截止日期。如不需要截止日期，可以留空。' });
  }
  const requirements = checklist(text, '提交要求|报名要求|具体要求|注意事项|要求\\s*[:：]|须完成');
  const materials = checklist(text, '准备材料|所需材料|提交材料\\s*[:：]|材料包括|材料清单|需携带|请携带|附件\\s*[:：]|材料\\s*[:：]');
  const location = labeled(text, '提交地点|报名地点|活动地点|交至|地点');
  const priority = /(?:紧急|加急|优先级\s*[:：]\s*高)/.test(text) ? 'high'
    : /优先级\s*[:：]\s*低/.test(text) ? 'low' : 'medium';
  const tasks = [{ title, ...(dueAt && { dueAt }), priority, requirements, materials, ...(location && { location: location.slice(0, 220) }) }];
  return { kind: 'notice', courses: [], tasks, ambiguities, confidence: Math.max(0.25, 0.94 - 0.18 * ambiguities.length) };
}

export function inferIntake(text, kind, { matrix = [], now = new Date(), timeZone = 'America/Chicago' } = {}) {
  const normalized = normalize(text);
  const likelySchedule = /^(?:[^\n]{0,30}(?:学期|学生)\s*)?(?:课表|课程表|timetable)\s*$/im.test(normalized)
    || (weekdayMatch.test(normalized) && (slotRange.test(normalized) || /节次|教学周|\bperiods\b|\bweeks\b/i.test(normalized)));
  return kind === 'schedule' || (kind === 'auto' && likelySchedule)
    ? scheduleFrom(normalized, matrix) : noticeFrom(normalized, { now, timeZone });
}
