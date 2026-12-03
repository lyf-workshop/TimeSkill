import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import ICAL from 'ical.js';
import { asInstant } from '../src/server/workspace.mjs';
import { IcloudDavError, openIcloudCourseImport } from '../src/server/icloud-calendar.mjs';
import { readSavedIcloud } from './lifepilot-onboarding.mjs';
import { openWindowsTerminal } from './lifepilot-local-window.mjs';

const zone = 'Asia/Shanghai';
const script = fileURLToPath(import.meta.url);
const maxBytes = 2 * 1024 * 1024;
const safeLabel = value => String(value).replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 180);
class ImportError extends Error {}
const invalid = message => { throw new ImportError(message); };
const pairKey = e => JSON.stringify([e.title, e.start]);
const clock = instant => new Date(Date.parse(instant) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

function courseTime(component, field) {
  const property = component.getFirstProperty(field);
  const time = property?.getFirstValue();
  if (!time || time.isDate || time.second || typeof time.toICALString !== 'function') invalid('每次课程需要精确到分钟的开始与结束时间。');
  if (time.toICALString().endsWith('Z') && !property.getParameter('tzid')) return time.toJSDate().toISOString();
  if (property.getParameter('tzid') !== zone) invalid('课表时间需标注 Asia/Shanghai 或使用 UTC。');
  return asInstant(time.toString().slice(0,19), zone, '课程时间');
}

function readCourse(component) {
  const value = key => String(component.getFirstPropertyValue(key) ?? '');
  const unsupported = ['rrule','rdate','exrule','exdate','recurrence-id','attendee','organizer','attach','duration','url'];
  if (value('x-timeagent-type').toLowerCase() !== 'course' || unsupported.some(key => component.hasProperty(key)) ||
      component.getAllSubcomponents().length || ['CANCELLED','TENTATIVE'].includes(value('status').toUpperCase())) {
    invalid('请选择已核对、按上课日期展开的 TimeSkill 课程 ICS，去除邀请、附件、提醒及重复规则。');
  }
  if (value('transp').toUpperCase() === 'TRANSPARENT' || value('x-timeagent-fixed').toLowerCase() === 'false') {
    invalid('课表导入仅接受固定且占用时间的课程。');
  }
  const uid = value('uid'), title = value('summary'), location = value('location');
  const notes = value('description').replace(/\r\n?/g, '\n');
  if (!uid.trim() || uid.length > 255 || !title.trim() || title.length > 240 || location.length > 240 || notes.length > 4000 ||
      /[\p{Cc}\p{Cf}]/u.test(uid + title + location + notes.replaceAll('\n', ''))) invalid('课程标识、名称、教室或备注格式无效。');
  const start = courseTime(component,'dtstart'), end = courseTime(component,'dtend');
  if (start >= end || Date.parse(end)-Date.parse(start) > 24 * 3600_000) invalid('单次课程须在 24 小时内结束。');
  return { uid, title, location, notes, start, end };
}

export function parseCourseFile(text) {
  try {
    const cal = new ICAL.Component(ICAL.parse(text.replace(/^\uFEFF/, '')));
    if (cal.name !== 'vcalendar' || cal.hasProperty('method') ||
        cal.getAllSubcomponents().some(c => !['vevent','vtimezone'].includes(c.name))) invalid('请选择 TimeSkill 导出的课程日历文件。');
    const rows = cal.getAllSubcomponents('vevent').map(readCourse).sort((a,b) => a.start.localeCompare(b.start));
    if (!rows.length || rows.length > 500 || new Set(rows.map(e=>e.uid)).size !== rows.length ||
        new Set(rows.map(pairKey)).size !== rows.length) invalid('课表须含 1 至 500 次不同的课程，请核对重复记录。');
    const range = { start: rows[0].start, end: rows.map(e=>e.end).sort().at(-1) };
    if (Date.parse(range.end)-Date.parse(range.start) > 366*86400_000) invalid('请按学期选择课表文件。');
    return { rows, range };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    invalid('无法解析课程时间或 ICS 格式，请重新从 TimeSkill 导出。');
  }
}

const campusZone = ['BEGIN:VTIMEZONE','TZID:Asia/Shanghai','BEGIN:STANDARD','DTSTART:19920101T000000',
  'TZOFFSETFROM:+0800','TZOFFSETTO:+0800','TZNAME:CST','END:STANDARD','END:VTIMEZONE'].join('\r\n');

function singleCourse(row) {
  const calendar = new ICAL.Component('vcalendar');
  calendar.addPropertyWithValue('version','2.0');
  calendar.addPropertyWithValue('prodid','-//TimeSkill//Campus Calendar//ZH');
  const timezone = new ICAL.Component(ICAL.parse(campusZone));
  calendar.addSubcomponent(timezone);
  const item = new ICAL.Component('vevent');
  calendar.addSubcomponent(item);
  item.addPropertyWithValue('dtstamp',ICAL.Time.fromJSDate(new Date(),true));
  item.addPropertyWithValue('uid',row.uid);
  item.addPropertyWithValue('summary',row.title);
  if (row.location) item.addPropertyWithValue('location',row.location);
  if (row.notes) item.addPropertyWithValue('description',row.notes);
  item.addPropertyWithValue('x-timeagent-type','course');
  item.addPropertyWithValue('x-timeagent-fixed','true');
  for (const [field, instant] of [['dtstart',row.start],['dtend',row.end]]) {
    const time = ICAL.Time.fromDateTimeString(clock(instant).replace(' ','T')+':00');
    time.zone = new ICAL.Timezone(timezone);
    item.addPropertyWithValue(field,time).setParameter('tzid',zone);
  }
  return calendar.toString()+'\r\n';
}

function classify(rows, existing, timeZone) {
  const pending = [], conflicts = [], overlaps = [];
  let verified = 0;
  for (const row of rows) {
    const uidMatches = existing.filter(other => other.uid === row.uid);
    const sameStart = existing.filter(other => pairKey(other) === pairKey(row));
    if (uidMatches.length || sameStart.length) {
      const other = uidMatches[0];
      if (uidMatches.length === 1 && sameStart.length === 1 && sameStart[0] === other && other.end === row.end &&
          other.busy && !other.recurring && other.type === 'course' && (other.location || '') === row.location &&
          (other.notes || '').replace(/\r\n?/g,'\n') === row.notes) verified++;
      else conflicts.push(row);
      continue;
    }
    pending.push(row);
    const overlap = existing.some(event => {
      if (event.busy === false) return false;
      const start = event.allDay ? asInstant(event.start,timeZone,'全天事件') : event.start;
      const end = event.allDay ? asInstant(event.end,timeZone,'全天事件') : event.end;
      return start < row.end && end > row.start;
    }) || rows.some(other => other !== row && other.start < row.end && other.end > row.start);
    if (overlap) overlaps.push(row);
  }
  return { verified, pending, conflicts, overlaps };
}

async function answerInTerminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) invalid('请在本机交互窗口确认，或使用 --open 打开。');
  const reader = createInterface({ input:process.stdin, output:process.stdout });
  try { return (await reader.question('确认将以上缺少的课程添加到这个日历？输入 Y 后回车：')).trim().toUpperCase() === 'Y'; }
  finally { reader.close(); }
}

function show(result) {
  const lines = ['目标日历「'+result.calendar+'」 · 北京时间 '+result.from+' 至 '+result.to,
    '课程 '+result.total+' 次，已核对 '+result.verified+' 次，待添加 '+result.pending+' 次，记录冲突 '+result.conflicts+' 次。'];
  if (result.overlaps) lines.push('其中 '+result.overlaps+' 次待添加课程与其他安排时间重叠。');
  if (result.diagnosis) lines.push(result.diagnosis);
  for (const e of result.examples) lines.push(e);
  return lines.join('\n');
}

const messages = {
  preview:'预检完成。', verified:'Apple 读回核对完成，所有课程均唯一且一致。', cancelled:'已取消。',
  conflicts:'已有记录不一致或重复，请核对后再导入。', 'window-opened':'已打开本机确认窗口。',
  'terminal-required':'请在本机终端将 --open 改为 --interactive 完成确认。',
  partial:'导入尚未全部核对，通过预检后可重复运行继续。', uncertain:'暂未取得最终读回结果，请重新预检核对已写入数量。',
};

export async function runIcloudCourseImport({ file, interactive = false, open = false }, {
  readConnection = readSavedIcloud, fetch = globalThis.fetch, confirm = answerInTerminal,
  print = console.log, openWindow = openWindowsTerminal,
} = {}) {
  const path = resolve(file);
  let text;
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > maxBytes) invalid('请选择小于 2 MiB 的本机 ICS 文件。');
    const bytes = await readFile(path);
    if (bytes.length > maxBytes) invalid('请选择小于 2 MiB 的本机 ICS 文件。');
    text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  } catch (error) { if (error instanceof ImportError) throw error; invalid('无法读取本机 UTF-8 课表文件。'); }
  const { rows, range } = parseCourseFile(text);
  const saved = await readConnection();
  if (!saved?.env.ICLOUD_CALENDAR_ID) invalid('请先让 Agent 帮你连接 Apple 日历并选择要使用的日历。');
  if (saved.env.ICLOUD_CALENDAR_ID === '*') invalid('当前汇总读取全部 iCloud 日历。导入课表需要先选定一本可写的目标日历。');
  const session = await openIcloudCourseImport(saved.env,fetch);
  async function scan() { return classify(rows,await session.list(range),session.timeZone); }
  function report(state, result) {
    const samples = (label,items) => items.slice(0,5).map(e => label+' · '+clock(e.start)+' '+safeLabel(e.title));
    return { state, calendar:safeLabel(session.name), from:clock(range.start), to:clock(range.end), total:rows.length,
      verified:result.verified, pending:result.pending.length, conflicts:result.conflicts.length, overlaps:result.overlaps.length,
      examples:[...samples('记录冲突',result.conflicts),...samples('时间重叠',result.overlaps)] };
  }
  const before = await scan();
  if (before.conflicts.length) return report('conflicts',before);
  if (!before.pending.length) return report('verified',before);
  if (open) {
    const launched = openWindow({title:'TimeSkill · 导入 Apple 日历',script,args:['--file',path,'--interactive']});
    return report(launched ? 'window-opened' : 'terminal-required',before);
  }
  if (!interactive) return report('preview',before);
  print(show(report('preview',before)));
  if (!await confirm()) return report('cancelled',before);
  const unchanged = async () => {
    const current = await readConnection();
    if (!current || current.revision !== saved.revision || current.env.ICLOUD_CALENDAR_ID !== saved.env.ICLOUD_CALENDAR_ID) {
      invalid('已选日历连接发生变化，请重新预检。');
    }
  };
  await unchanged();
  const now = await scan();
  if (now.conflicts.length || now.overlaps.some(row => !before.overlaps.includes(row)) ||
      now.pending.some(row => !before.pending.includes(row))) return report(now.conflicts.length?'conflicts':'preview',now);
  let attempted = 0, failure;
  try {
    for (let i=0;i<now.pending.length;i+=3) {
      await unchanged();
      const batch = now.pending.slice(i,i+3);
      attempted += batch.length;
      const outcomes = await Promise.allSettled(batch.map(row =>
        session.create(createHash('sha256').update(row.uid).digest('hex'),singleCourse(row))));
      failure = outcomes.find(item => item.status === 'rejected')?.reason;
      if (failure) break;
    }
    const after = await scan();
    const state = after.verified === rows.length ? 'verified' : 'partial';
    const diagnosis = state === 'partial' && failure instanceof IcloudDavError ? failure.message : undefined;
    return {...report(state,after),attempted,...(diagnosis && {diagnosis})};
  } catch (error) {
    if (!attempted) throw error;
    const diagnosis = error instanceof IcloudDavError || error instanceof ImportError ? error.message : undefined;
    return {...report('uncertain',now),attempted,verifiedAfterWrite:false,...(diagnosis && {diagnosis})};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const {values} = parseArgs({options:{file:{type:'string'},interactive:{type:'boolean'},open:{type:'boolean'},json:{type:'boolean'},help:{type:'boolean'}}});
    if (values.help) console.log('node scripts/lifepilot-import-icloud.mjs --file <课程.ics> [--open | --interactive] [--json]');
    else {
      if (!values.file || values.open && values.interactive || values.json && values.interactive) invalid('请用 --file 指定课程文件，--open 或 --interactive 可任选其一。交互模式使用人类可读输出。');
      const result = await runIcloudCourseImport(values);
      console.log(values.json ? JSON.stringify(result) : show(result)+'\n'+messages[result.state]);
      if (['partial','uncertain','conflicts','terminal-required'].includes(result.state)) process.exitCode=2;
    }
  } catch(error) {
    console.error(error instanceof ImportError || error instanceof IcloudDavError ? error.message : '课表导入未完成，请检查本机日历连接和命令参数。');
    process.exitCode=1;
  }
}

