import '../subpage-theme.mjs';
import { defaultSlots, normalizeImportedCourse } from './lib/academic-course.mjs';
import { localDay, shiftDay } from './lib/calendar-date.mjs';
import { pdfRows, textOf } from './lib/intake-layout.mjs';
import { inferIntake } from './lib/intake-parse.mjs';
import { sha256Hex } from './lib/sha256.mjs';
import ICAL from '../shared/ical.mjs';
import { createState, runTool } from '../shared/timeagent.mjs';
import { webWorkspace } from '../shared/web-workspace.mjs';
import { materializeSchedule, normalizeCourse, normalizeTerm } from './lib/schedule.mjs';

const zone = 'Asia/Shanghai';
const today = localDay(new Date(), zone);
const weekdayOf = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
const monday = shiftDay(today, (8 - weekdayOf(today)) % 7);
const byId = (id) => document.getElementById(id);

const reviewForm = byId('confirm-form');
const firstDay = byId('first-day');
const termWeeks = byId('term-weeks');

let proposed = [];
let documentKey = '';
const workspace = webWorkspace(location.search, document.querySelector('meta[name=timeagent-mode]').content === 'personal');
const { personal, storage } = workspace;
if (workspace.query) {
  for (const link of document.querySelectorAll('a[href^="../#"]')) link.search = workspace.query;
}
if (workspace.browser) reviewForm.querySelector('button[value="workspace"]').textContent = '导入我的网页日历';

function node(tag, content, attributes = {}) {
  const element = document.createElement(tag);
  if (content != null) element.textContent = content;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function status(id, text, error = false) {
  const element = byId(id);
  element.textContent = text;
  element.toggleAttribute('data-error', error);
}

function inputField(label, type, value, name, attributes) {
  const input = node('input', null, { type, name, ...attributes });
  input.value = value ?? '';
  const field = node('label', label);
  field.append(input);
  return field;
}

async function pdfContent(blob) {
  if (!blob.size || blob.size > 8 * 1024 * 1024) throw new Error('单个 PDF 最大支持 8 MiB。');
  if (!(await blob.slice(0, 1024).text()).includes('%PDF-')) throw new Error('请选择有效的 PDF。');
  const { getDocument, GlobalWorkerOptions } = await import('./vendor/pdf/pdf.min.mjs');
  const asset = (name) => new URL(`./vendor/pdf/${name}`, import.meta.url).href;
  GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.mjs');
  const data = new Uint8Array(await blob.arrayBuffer());
  const sourceHash = sha256Hex(data);
  const job = getDocument({
    data,
    isEvalSupported: false,
    cMapUrl: asset('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts/'),
    wasmUrl: asset('wasm/'),
    maxImageSize: 24_000_000,
  });
  try {
    const pdf = await job.promise.catch(() => {
      throw new Error('无法打开 PDF，请检查文件或尝试未加密的版本。');
    });
    if (pdf.numPages > 20) throw new Error('PDF 最多支持 20 页，请分段导入。');
    const matrix = [];
    for (let index = 1; index <= pdf.numPages; index += 1) {
      const page = await pdf.getPage(index);
      try {
        matrix.push(pdfRows((await page.getTextContent()).items));
      } finally {
        page.cleanup();
      }
    }
    const text = matrix.map(textOf).join('\n\n').trim();
    if (!text) throw new Error('PDF 中没有可读取的文字层，请使用教务系统的原始 PDF。');
    return { matrix, text, pages: pdf.numPages, sourceHash };
  } finally {
    await job.destroy();
  }
}

function reviewCourses(parsed, sample) {
  const courseFields = parsed.courses.map((course, index) => {
    const group = node('fieldset', null, { 'data-course': index });
    const checked = node('input', null, { name: `include-${index}`, type: 'checkbox', checked: '' });
    const pick = node('label');
    pick.append(checked, `导入第 ${index + 1} 条`);
    const legend = node('legend');
    legend.append(pick);
    const title = inputField('课程', 'text', course.title, 'title', { maxlength: 240 });
    const slotFields = node('div', null, { class: 'demo-fields' });
    slotFields.append(
      inputField('开始节次', 'number', course.startSlot, 'start-slot', { min: 1, max: 24 }),
      inputField('结束节次', 'number', course.endSlot, 'end-slot', { min: 1, max: 24 }),
    );
    const select = node('select', null, { name: 'weekday' });
    select.append(node('option', '请选择', { value: '' }));
    for (let day = 1; day <= 7; day += 1) select.append(node('option', `周${weekdays[day % 7]}`, { value: day }));
    select.value = course.weekday ?? '';
    const dayField = node('label', '星期');
    dayField.append(select);
    const repeat = node('div', null, { class: 'demo-fields' });
    repeat.append(
      dayField,
      inputField('教学周（逗号或范围）', 'text', course.weeks.join(','), 'weeks', { placeholder: '如 1-16' }),
    );
    const details = node('details');
    const extraFields = node('div', null, { class: 'demo-fields' });
    extraFields.append(
      inputField('校区', 'text', course.campus, 'campus', { maxlength: 120 }),
      inputField('授课教师', 'text', course.instructor ?? course.teacher, 'instructor', { maxlength: 120 }),
    );
    details.append(node('summary', '核对校区和教师'), extraFields);
    group.append(
      legend,
      title,
      slotFields,
      repeat,
      inputField('教室', 'text', course.location, 'location', { maxlength: 220 }),
      details,
    );
    checked.addEventListener('change', () => {
      for (const field of group.querySelectorAll('input:not([type="checkbox"]),select')) field.disabled = !checked.checked;
    });
    return group;
  });
  byId('course-review').replaceChildren(...courseFields);
  const maximumSlot = Math.max(defaultSlots.length, ...parsed.courses.map((course) => course.endSlot ?? 0));
  const periodFields = Array.from({ length: maximumSlot }, (_, index) => {
    const row = node('div', null, { class: 'demo-fields', 'data-period': index + 1 });
    row.append(
      inputField(`第 ${index + 1} 节开始`, 'time', defaultSlots[index]?.start, 'start'),
      inputField(`第 ${index + 1} 节结束`, 'time', defaultSlots[index]?.end, 'end'),
    );
    return row;
  });
  byId('period-times').replaceChildren(...periodFields);
  const lastWeek = Math.max(16, ...parsed.courses.flatMap((course) => course.weeks));
  termWeeks.value = lastWeek;
  firstDay.value = sample ? monday : '';
  const additional = parsed.ambiguities.map((item) => item.message);
  byId('import-review').textContent = [
    '请按校历填写第一教学周日期，并核对课程、教学周和节次时间。',
    ...new Set(additional),
  ].join(' ');
}

async function readCoursePdf(filePromise, { sample = false, trigger } = {}) {
  const controls = byId('read-form').querySelectorAll('input, button');
  trigger?.setAttribute('aria-busy','true');
  controls.forEach((control) => {
    control.disabled = true;
  });
  const hadDraft = !reviewForm.hidden;
  reviewForm.inert = true;
  byId('outcome').hidden = true;
  status('import-status', '正在读取课表…');
  try {
    const { matrix, text, pages, sourceHash } = await pdfContent(await filePromise);
    const parsed = inferIntake(text, 'schedule', { matrix, timeZone: zone });
    if (!parsed.courses.length) throw new Error(parsed.ambiguities[0]?.message || '未识别到课程。');
    reviewCourses(parsed, sample);
    proposed = parsed.courses;
    documentKey = sourceHash;
    reviewForm.hidden = false;
    status('import-status', `已读取 ${pages} 页，识别 ${proposed.length} 条课程安排。`);
  } catch (error) {
    status('import-status', error.message + (hadDraft ? ' 已保留上一份核对内容。' : ''), true);
  } finally {
    reviewForm.inert = false;
    controls.forEach((control) => {
      control.disabled = false;
    });
    trigger?.removeAttribute('aria-busy');
    if (trigger && document.activeElement === document.body) (reviewForm.hidden ? trigger : firstDay).focus();
  }
}

function readWeeks(value, termLength) {
  if (!value.trim()) throw new Error('请填写教学周，例如 1-16。');
  const weeks = new Set();
  for (const part of value.normalize('NFKC').trim().split(/[,、]/)) {
    const range = /^\s*(\d{1,2})(?:\s*[-–~至]\s*(\d{1,2}))?\s*$/.exec(part);
    const start = Number(range?.[1]);
    const end = Number(range?.[2] ?? range?.[1]);
    if (!range || start < 1 || end < start || end > termLength) throw new Error('教学周格式无效，或超过学期周数。');
    for (let week = start; week <= end; week += 1) weeks.add(week);
  }
  return [...weeks];
}

function downloadAppleCourses(events, courses, startDate) {
  const calendar = new ICAL.Component('vcalendar');
  calendar.addPropertyWithValue('version', '2.0');
  calendar.addPropertyWithValue('prodid', '-//TimeSkill//Campus PDF//ZH');
  const stamp = ICAL.Time.fromJSDate(new Date(), true);
  for (const event of events) {
    const row = new ICAL.Component('vevent');
    const course = courses.get(event.courseId);
    const periods = [course.startSlotId, course.endSlotId].map(id => id.replace('slot-', ''));
    row.addPropertyWithValue('uid', 'course-' + sha256Hex(event.id) + '@timeagent.course');
    row.addPropertyWithValue('dtstamp', stamp);
    row.addPropertyWithValue('summary', event.title);
    row.addPropertyWithValue('dtstart', ICAL.Time.fromJSDate(new Date(event.start), true));
    row.addPropertyWithValue('dtend', ICAL.Time.fromJSDate(new Date(event.end), true));
    const place = [event.campus, event.location].filter(Boolean).join(' · ');
    if (place) row.addPropertyWithValue('location', place);
    const notes = [`第 ${event.teachingWeek} 教学周 · 第 ${periods.join('–')} 节`,
      event.instructor && '授课教师：' + event.instructor, event.notes].filter(Boolean);
    row.addPropertyWithValue('description', notes.join('\n'));
    row.addPropertyWithValue('x-timeagent-type', 'course');
    calendar.addSubcomponent(row);
  }
  const url = URL.createObjectURL(new Blob([calendar.toString() + '\r\n'], {type:'text/calendar;charset=utf-8'}));
  const link = node('a', null, {href:url, download:`TimeSkill-课表-${startDate}.ics`});
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function legacyCourses() {
  let previous;
  if (personal) {
    const response = await fetch('/api/timeagent/state');
    if (!response.ok) throw new Error(response.status === 401 ? '请先返回个人工作台解锁，再回到此页确认导入。' : '读取既有课程失败，请重试。');
    previous = (await response.json()).state;
  } else previous = JSON.parse(localStorage.getItem(storage) || 'null');
  const families = new Map();
  for (const event of previous?.events || []) {
    const id = /^course:(course-[a-f0-9]{32}):\d{4}-\d\d-\d\d@timeagent\.course$/.exec(event.uid || '')?.[1];
    if (!id || event.readOnly || event.type !== 'course') continue;
    if (!families.has(id)) families.set(id,[]);
    families.get(id).push(event);
  }
  return families;
}

// Older imports used a hash of the complete week list. Recover that exact hash
// from the stored runs, so a matching title alone never adopts another course.
function matchingLegacyCourse(course, term, families, original) {
  if (!families.size) return;
  const shapes = [course];
  // An earlier import may have accepted the extracted row before the user corrected it.
  try { shapes.push(normalizeImportedCourse(original,term)); } catch { /* The PDF row needed manual review. */ }
  const candidates = [];
  for (const [id,events] of families) {
    const relevant = shapes.filter(shape => events.every(event => event.title === shape.title &&
      [course.location,original.location || ''].includes(event.location)));
    if (!relevant.length) continue;
    if (relevant.some(shape => shape.id === id)) { candidates.push(id); continue; }
    const weeks = new Set();
    for (const event of events) {
      const first = event.start.slice(0,10), last = event.repeat === 'weekly' ? event.until : first;
      if (!last || first < term.startDate || last > term.endDate) continue;
      for (let day = first; day <= last; day = shiftDay(day,7)) {
        weeks.add(1 + Math.floor((Date.parse(day) - Date.parse(term.startDate)) / (7 * 86400000)));
      }
    }
    if (weeks.size && relevant.some(shape => normalizeCourse({...shape,id:undefined,weeks:[...weeks]},term).id === id)) candidates.push(id);
  }
  if (candidates.length > 1) throw new Error('存在多个旧版课程系列，请先在日历核对重复记录后再导入。');
  return candidates[0];
}

async function confirmCourses(exportForApple) {
  const startDate = firstDay.value;
  const length = Number(termWeeks.value);
  if (weekdayOf(startDate) !== 1) throw new Error('请选择第一教学周的周一。');
  const slots = [...byId('period-times').querySelectorAll('[data-period]')].flatMap((row) => {
    const start = row.querySelector('[name=start]').value;
    const end = row.querySelector('[name=end]').value;
    if (!start && !end) return [];
    if (!start || !end) throw new Error(`请填写第 ${row.dataset.period} 节的完整起止时间。`);
    return [{ id: `slot-${row.dataset.period}`, start, end }];
  });
  const nextTerm = normalizeTerm({
    name: '课程学期',
    startDate,
    endDate: shiftDay(startDate, length * 7 - 1),
    timeZone: zone,
    slots,
  });
  const imported = new Map();
  const legacyByCourse = new Map();
  const rows = [...byId('course-review').querySelectorAll('[data-course]')].filter(
    (row) => row.querySelector('input[type=checkbox]').checked,
  );
  if (!rows.length) throw new Error('请选择至少一条课程。');
  const families = exportForApple ? new Map() : await legacyCourses();
  for (const row of rows) {
    const index = Number(row.dataset.course);
    const get = (name) => row.querySelector(`[name=${name}]`).value;
    try {
      const startSlotId = `slot-${get('start-slot')}`;
      const endSlotId = `slot-${get('end-slot')}`;
      if (![startSlotId, endSlotId].every((id) => slots.some((slot) => slot.id === id)))
        throw new Error('请核对节次并填写对应的起止时间。');
      const course = normalizeImportedCourse(
        {
          ...proposed[index],
          title: get('title'),
          weekday: get('weekday'),
          startSlotId,
          endSlotId,
          weeks: readWeeks(get('weeks'), length),
          location: get('location'),
          campus: get('campus'),
          instructor: get('instructor'),
        },
        nextTerm,
      );
      if (!exportForApple) {
        const legacy = matchingLegacyCourse(course,nextTerm,families,proposed[index]);
        course.id = 'pdf-' + sha256Hex(JSON.stringify([documentKey,startDate,index]));
        if (legacy) legacyByCourse.set(course.id,legacy);
      }
      imported.set(course.id,course);
    } catch (error) {
      throw new Error(`第 ${index + 1} 条课程：${error.message}`);
    }
  }
  const events = materializeSchedule(
    { terms: [nextTerm], courses: [...imported.values()] },
    { startDate: nextTerm.startDate, endDate: nextTerm.endDate },
  );
  if (!events.length) throw new Error('这些教学周内没有匹配的课程，请核对日期和星期。');
  if (exportForApple) {
    downloadAppleCourses(events, imported, startDate);
    status('import-status', `已生成含 ${events.length} 次课的 .ics 文件。请在自己的日历中导入，操作步骤见下载按钮下方。`);
    return;
  }
  const calendar = new ICAL.Component('vcalendar');
  calendar.addPropertyWithValue('version', '2.0');
  calendar.addPropertyWithValue('prodid', '-//TimeSkill//Campus PDF//ZH');
  calendar.addPropertyWithValue('x-timeagent-course-review','2');
  // Consecutive weeks are one series. Disjoint teaching weeks stay disjoint.
  const byCourse = new Map();
  for (const event of events) {
    if (!byCourse.has(event.courseId)) byCourse.set(event.courseId, []);
    byCourse.get(event.courseId).push(event);
  }
  for (const meetings of byCourse.values()) {
    let session = [];
    let run = 0;
    function append() {
      if (!session.length) return;
      const first = session[0];
      const row = new ICAL.Component('vevent');
      row.addPropertyWithValue('uid', first.courseId + '-' + run++ + '@timeagent.course');
      const legacy = legacyByCourse.get(first.courseId);
      if (legacy) row.addPropertyWithValue('x-timeagent-legacy-course',legacy);
      row.addPropertyWithValue('summary', first.title);
      row.addPropertyWithValue('location', first.location || '');
      row.addPropertyWithValue('x-timeagent-type', 'course');
      row.addPropertyWithValue('dtstart', ICAL.Time.fromJSDate(new Date(first.start), true));
      row.addPropertyWithValue('dtend', ICAL.Time.fromJSDate(new Date(first.end), true));
      if (session.length > 1) {
        const lastStart = ICAL.Time.fromJSDate(new Date(session.at(-1).start), true).toICALString();
        row.addPropertyWithValue('rrule', ICAL.Recur.fromString('FREQ=WEEKLY;UNTIL=' + lastStart));
      }
      calendar.addSubcomponent(row);
      session = [];
    }
    for (const event of meetings) {
      if (session.length && Date.parse(event.start) - Date.parse(session.at(-1).start) !== 7 * 86400000) append();
      session.push(event);
    }
    append();
  }
  const args = { text: calendar.toString(), replacePdfCourses:true };
  let saved;
  if (personal) {
    const response = await fetch('/api/timeagent/tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'import_ics', arguments: args, requestId: crypto.randomUUID() }),
    });
    const body = await response.json();
    if (!response.ok)
      throw new Error(
        response.status === 401 ? '请先返回个人工作台解锁，再回到此页确认导入。' : body.error || '导入失败。',
      );
    saved = body.result;
  } else {
    const commit = () => {
      const previous = JSON.parse(localStorage.getItem(storage) || 'null') || createState({ sample: !workspace.browser });
      const changed = runTool(previous, 'import_ics', args, { source: '课表导入' });
      localStorage.setItem(storage, JSON.stringify(changed.state));
      return changed.result;
    };
    saved = navigator.locks ? await navigator.locks.request(storage, commit) : commit();
  }
  byId('outcome').hidden = false;
  byId('saved-detail').textContent = JSON.stringify(
    saved,
    (key, val) => (key === 'events' && Array.isArray(val) ? val.length : val),
    2,
  );
  status(
    'import-status',
    `已处理 ${imported.size} 条课程安排，共 ${events.length} 次上课。可返回日历查看或在任务页重新排程。`,
  );
}

byId('read-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void readCoursePdf(Promise.resolve(byId('pdf-file').files[0]),{trigger:event.submitter});
});
byId('try-sample').addEventListener('click', () => {
  void readCoursePdf(
    fetch('./examples/course-schedule.pdf').then((response) => {
      if (!response.ok) throw new Error('示例课表暂时无法加载。');
      return response.blob();
    }),
    { sample: true, trigger:byId('try-sample') },
  );
});
reviewForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (reviewForm.inert) return;
  reviewForm.inert = true;
  byId('read-form').inert = true;
  const buttons = reviewForm.querySelectorAll('button[type=submit]');
  event.submitter?.setAttribute('aria-busy','true');
  buttons.forEach(button => { button.disabled = true; });
  byId('outcome').hidden = true;
  try {
    await confirmCourses(event.submitter?.value === 'apple');
  } catch (error) {
    status('import-status', error.message, true);
  } finally {
    reviewForm.inert = false;
    byId('read-form').inert = false;
    buttons.forEach(button => { button.disabled = false; });
    event.submitter?.removeAttribute('aria-busy');
    if (document.activeElement === document.body) event.submitter?.focus({preventScroll:true});
  }
});
byId('read-form')
  .querySelectorAll('button')
  .forEach((button) => {
    button.disabled = false;
  });
