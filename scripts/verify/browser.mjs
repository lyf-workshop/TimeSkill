import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { chromium } from 'playwright';
import ICAL from 'ical.js';
import { createApplication } from '../../src/server/index.mjs';
import { openWorkbench } from '../lifepilot-open-workbench.mjs';
import { openBeforeWorkbenchLoads } from './workbench-launch.mjs';
import { checkReviewedCourseImports } from './reviewed-courses.mjs';
import { checkWeatherLocation } from './weather-location.mjs';
import { checkCalendarSources } from './calendar-sources.mjs';

const base = new URL(process.argv[2] || 'http://127.0.0.1:4310/');
const output = process.env.TIMEAGENT_SCREENSHOTS;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: process.env.TIMEAGENT_BROWSER_CHANNEL || undefined });
const problems = [];
const report = [];
const createContext = (opts) => browser.newContext({ viewport: { width: 1440, height: 1000 }, ...opts });
async function open(context, url) {
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto(url);
  await page.locator('#page .ta-dashboard, #page .lock-panel, #page .scenarios, #page .agent-install, #page [data-calendar-content]').first().waitFor();
  return page;
}
const goto = async (page, name) => {
  await page.evaluate((hash) => (location.hash = hash), name);
  await page.locator('main[data-section="' + name + '"]').waitFor();
};
const act = (page, name) => page.locator('[data-act="' + name + '"]').first();
const form = (page, name) => page.locator('form[data-form="' + name + '"]');
const submit = async (f) => {
  await f.locator('button.primary, button.danger').last().click();
};
const snapshot = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('timeagent.sandbox.v1')));
const shift = (day, n) => new Date(Date.parse(day + 'T12:00Z') + n * 86400000).toISOString().slice(0, 10);
const closeDialog = (page) => page.locator('dialog [data-act=cancel]').first().click();
const shot = async (page, name) => {
  if (output) await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
};
const workspacePages = ['home', 'calendar', 'tasks', 'customize', 'rules', 'playground', 'audit', 'install'];

async function checkPageWidth(page, name) {
  await page.locator(`main[data-section="${name}"]`).waitFor();
  const contentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const viewportWidth = page.viewportSize().width;
  assert(contentWidth <= viewportWidth + 1, `${name} at ${viewportWidth}px has ${contentWidth}px of content`);
}

async function checkHomeWeather() {
  const context = await createContext();
  const forecasts = [];
  const externalRequests = [];
  let offline = false;
  const date = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'}).format(new Date());
  context.on('request', request => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== base.origin) externalRequests.push(url.origin);
  });
  await context.route('https://api.open-meteo.com/v1/forecast?**', async route => {
    const params = new URL(route.request().url()).searchParams;
    const latitude = Number(params.get('latitude'));
    const longitude = Number(params.get('longitude'));
    forecasts.push([latitude, longitude]);
    if (offline) return route.abort('internetdisconnected');
    const temperature = latitude > 35 ? 12 : 24;
    return route.fulfill({json:{
      timezone:'Asia/Shanghai',
      current:{time:date+'T10:15',temperature_2m:temperature,weather_code:0,is_day:1},
      daily:{time:[date],temperature_2m_max:[temperature+3],temperature_2m_min:[temperature-6],precipitation_probability_max:[10]},
      hourly:{time:[date+'T11:00'],temperature_2m:[temperature+1],weather_code:[0],is_day:[1],precipitation_probability:[5]},
    }});
  });
  try {
    const page = await open(context, base.href);
    const card = page.locator('[data-home-weather]');
    const state = name => page.locator(`[data-home-weather][data-weather-state="${name}"]`);
    const picker = page.getByRole('dialog', {name:'选择天气城市'});
    const choose = async city => {
      await card.getByRole('button', {name:/^(选择城市|切换城市)$/}).click();
      await picker.getByRole('button', {name:city,exact:true}).click();
    };
    await state('empty').waitFor();
    await page.waitForLoadState('networkidle');
    assert.deepEqual(externalRequests, [], '首页未选城市时应只加载本站资源');
    const slot = page.locator('[data-open-slot] [data-act=use-open-slot]');
    const originalEvents = (await snapshot(page)).events;
    const start = await slot.getAttribute('data-start');
    const end = await slot.getAttribute('data-end');
    assert.equal(Date.parse(end + 'Z') - Date.parse(start + 'Z'), 30 * 60000);
    await slot.click();
    assert.equal(await form(page, 'event').locator('[name=start]').inputValue(), start);
    assert.equal(await form(page, 'event').locator('[name=end]').inputValue(), end);
    await closeDialog(page);
    assert.deepEqual((await snapshot(page)).events, originalEvents);
    await page.locator('.daybook-signals a[href="#tasks"]').click();
    await checkPageWidth(page, 'tasks');
    await goto(page,'home');
    await page.locator('.dash-week [data-act=pick-day]').first().click();
    await page.locator('[data-browser-calendar][data-view-kind=day]').waitFor();
    await goto(page,'home');
    await choose('北京');
    await state('ready').getByText(/12\s*°/).first().waitFor();
    assert(forecasts.some(([lat,lon]) => Math.abs(lat-40)<1 && Math.abs(lon-116)<1));
    const firstLoadCount = forecasts.length;
    await page.reload();
    await state('ready').getByText(/北京/).first().waitFor();
    assert.equal(forecasts.length, firstLoadCount, '重载应复用新鲜的已选城市缓存');
    offline = true;
    await card.getByRole('button', {name:'刷新天气'}).click();
    await state('stale').getByText(/12\s*°/).first().waitFor();
    await choose('上海');
    await state('error').getByText(/上海/).first().waitFor();
    assert.doesNotMatch(await card.innerText(), /北京|12\s*°/);
    offline = false;
    await card.getByRole('button', {name:'重试天气'}).click();
    await state('ready').getByText(/24\s*°/).first().waitFor();
    assert(forecasts.some(([lat,lon]) => Math.abs(lat-31)<1 && Math.abs(lon-121)<1));
    await enterBrowserWorkbench(page);
    await state('empty').waitFor();
    await page.goto(base.href);
    await state('ready').getByText(/上海/).first().waitFor();
    await card.getByRole('button', {name:'切换城市'}).click();
    await picker.getByRole('button', {name:'移除已选城市'}).click();
    await state('empty').waitFor();
    const afterClear = forecasts.length;
    await page.reload();
    await state('empty').waitFor();
    assert.equal(forecasts.length, afterClear);
    report.push('首页未选城市只加载本站资源；手选北京、重载读缓存、离线回退、切换上海与重试成功，移除城市后不再请求预报');
  } finally {
    await context.close();
  }
}

async function useCalendarTool(page, name) {
  const button = act(page, name);
  if (!await button.isVisible()) await page.locator('details.calendar-more > summary').click();
  await button.click();
}

async function checkCalendarSidebar(page, state) {
  const grid = page.locator('[data-calendar-content]');
  const jump = page.locator('[data-calendar-jump]');
  const columns = grid.locator('.fc-col-header-cell[data-date]');
  assert.equal(await page.locator('[data-browser-calendar]').getAttribute('data-view-kind'), 'week');
  await columns.first().waitFor();
  const firstDay = await columns.first().getAttribute('data-date');
  await page.locator('[data-act=next]:not([data-period=mini-month])').click();
  await grid.locator(`.fc-col-header-cell[data-date="${shift(firstDay, 7)}"]`).waitFor();
  await page.locator('[data-act=prev]:not([data-period=mini-month])').click();
  await grid.locator(`.fc-col-header-cell[data-date="${firstDay}"]`).waitFor();
  const eventOfType = (type) => {
    const event = state.events.find((item) => item.type === type);
    return grid.locator(`[data-act=event][data-id="${event.id}"]`).first();
  };
  const course = eventOfType('course');
  const meeting = eventOfType('meeting');
  const sport = eventOfType('sport');
  const courseFilter = page.locator('[data-calendar-type][value=course]');
  const meetingFilter = page.locator('[data-calendar-type][value=meeting]');
  await course.waitFor();
  await meeting.waitFor();
  await courseFilter.uncheck();
  await meetingFilter.uncheck();
  assert.equal(await course.count(), 0);
  assert.equal(await meeting.count(), 0);
  await sport.waitFor();
  await courseFilter.check();
  await course.waitFor();
  assert.equal(await meeting.count(), 0);
  await meetingFilter.check();
  await meeting.waitFor();

  const mini = page.locator('.mini-calendar');
  const next = new Date(state.today.slice(0, 7) + '-01T12:00Z');
  next.setUTCMonth(next.getUTCMonth() + 1);
  const nextFirst = next.toISOString().slice(0, 10);
  await mini.getByRole('button', {name: '下个月'}).click();
  assert.equal(await mini.locator('h2').innerText(), `${next.getUTCFullYear()} 年 ${next.getUTCMonth() + 1} 月`);
  assert.equal(await columns.first().getAttribute('data-date'), firstDay);
  assert.equal(await jump.inputValue(), state.today);
  await mini.locator(`[data-date="${nextFirst}"]`).click();
  assert.equal(await page.locator('[data-view=day]').getAttribute('aria-pressed'), 'true');
  await grid.locator(`.fc-timegrid-col[data-date="${nextFirst}"]`).waitFor();
  const date = shift(nextFirst, 8);
  await jump.fill(date);
  await grid.locator(`.fc-timegrid-col[data-date="${date}"]`).waitFor();
  await act(page, 'today').click();
  await grid.locator(`.fc-timegrid-col[data-date="${state.today}"]`).waitFor();
  await page.locator('[data-view=week]').click();
}

async function checkMobileCalendar(page) {
  const {today} = await snapshot(page);
  await page.locator('.mobile-tabs a[href="#calendar"]').tap();
  const grid = page.locator('[data-browser-calendar]');
  await grid.locator('.fc-timegrid-col').first().waitFor();
  assert.equal(await grid.getAttribute('data-view-kind'), 'day');
  assert.equal(await grid.locator('.fc-timegrid-col[data-date]').count(), 1);
  const bounds = await grid.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width + 1,
    '手机单日日历应完整显示在屏幕内');
  const strip = page.locator('[data-calendar-week-strip]');
  const days = strip.locator('[data-date]');
  assert.equal(await days.count(), 7);
  const dates = await days.evaluateAll(items => items.map(item => item.dataset.date));
  assert(dates.includes(today));
  const selected = dates.includes(shift(today, 1)) ? shift(today, 1) : shift(today, -1);
  await strip.locator(`[data-date="${selected}"]`).tap();
  await grid.locator(`.fc-timegrid-col[data-date="${selected}"]`).waitFor();
  assert.equal(await strip.locator('[aria-pressed=true]').getAttribute('data-date'), selected);
  await act(page, 'new-event').tap();
  const editor = form(page, 'event');
  assert.equal((await editor.locator('[name=start]').inputValue()).slice(0, 10), selected);
  await editor.locator('[name=title]').fill('手机日历讨论');
  await editor.locator('[name=start]').fill(selected + 'T10:00');
  await editor.locator('[name=end]').fill(selected + 'T10:45');
  await editor.locator('[name=type]').selectOption('meeting');
  await submit(editor);
  await editor.waitFor({state:'hidden'});
  await grid.getByText('手机日历讨论', {exact:true}).tap();
  await editor.locator('[name=title]').fill('手机日历改期');
  await editor.locator('[name=start]').fill(selected + 'T20:15');
  await editor.locator('[name=end]').fill(selected + 'T21:00');
  await submit(editor);
  await editor.waitFor({state:'hidden'});
  const saved = (await snapshot(page)).events.find(event => event.title === '手机日历改期');
  assert.equal(saved?.start, selected + 'T20:15');
  assert.equal(saved?.end, selected + 'T21:00');
  const item = grid.getByText('手机日历改期', {exact:true});
  await item.waitFor();
  await page.locator('[data-act=calendar-sidebar][aria-expanded=false]').tap();
  const meetings = page.locator('#calendar-side [data-calendar-type][value=meeting]');
  await meetings.uncheck();
  await item.waitFor({state:'detached'});
  await meetings.check();
  await item.waitFor({state:'attached'});
  await page.locator(`#calendar-side [data-act=pick-day][data-date="${selected}"]`).tap();
  await page.locator('#calendar-side').waitFor({state:'hidden'});
  await useCalendarTool(page, 'import');
  await form(page, 'import').locator('input[type=file]').waitFor();
  await closeDialog(page);
  const sunday = dates.at(-1);
  await strip.locator(`[data-date="${sunday}"]`).tap();
  await page.getByRole('button', {name:'下一天',exact:true}).tap();
  const monday = shift(sunday, 1);
  await grid.locator(`.fc-timegrid-col[data-date="${monday}"]`).waitFor();
  assert.equal(await days.first().getAttribute('data-date'), monday);
  await page.locator('[data-search]').fill('手机日历改期');
  const elsewhere = page.locator('.search-results section').filter({has:page.getByRole('heading', {name:/其他日期/})});
  await elsewhere.getByRole('button', {name:/定位手机日历改期/}).tap();
  await grid.locator(`.fc-timegrid-col[data-date="${selected}"]`).waitFor();
  await item.waitFor();
  const onScreen = await item.evaluate(el => {
    const tile = el.getBoundingClientRect();
    const pane = el.closest('.fc-scroller').getBoundingClientRect();
    return tile.top >= pane.top && tile.bottom <= pane.bottom;
  });
  assert(onScreen, '从其他日期定位晚间日程后，时间轴应自动滚到该日程');
  await checkPageWidth(page, 'calendar');
}

async function checkSubtaskProgress(page, taskId) {
  const card = page.locator(`[data-task-card="${taskId}"]`);
  const step = card.getByRole('button', {name: /收集材料/});
  async function expand() {
    await card.waitFor();
    if (!(await card.evaluate((details) => details.open))) await card.locator('summary').click();
  }
  await expand();
  assert.equal(await step.getAttribute('aria-pressed'), 'false');
  await step.click();
  await card.locator('[data-act=toggle-step][aria-pressed=true]').waitFor();
  assert.equal(await card.locator('progress').getAttribute('value'), '33');
  await page.reload();
  await expand();
  assert.equal(await step.getAttribute('aria-pressed'), 'true');
  assert.equal(await card.locator('progress').getAttribute('value'), '33');
  const saved = (await snapshot(page)).tasks.find((task) => task.id === taskId);
  assert.equal(saved.subtasks.find(subtask => subtask.title === '收集材料').done, true);
  assert.equal(saved.subtasks.find(subtask => subtask.title === '撰写分析').done, false);
}

async function checkAuditFilters(page) {
  await goto(page, 'calendar');
  const now = Date.now();
  await page.clock.setFixedTime(new Date(now - 10 * 86400000));
  try {
    await useCalendarTool(page, 'free');
    await submit(form(page, 'free'));
    await page.locator('#modal-title').filter({hasText: '查询结果'}).waitFor();
    await closeDialog(page);
  } finally {
    await page.clock.setFixedTime(new Date(now));
  }
  await goto(page, 'audit');
  const {history} = await snapshot(page);
  const playground = history.filter(entry => entry.source === 'Skill Playground');
  const workbench = history.filter(entry => entry.source === '工作台');
  assert.equal(workbench.length, 1);
  assert.equal(workbench[0].tool, 'find_free_time');
  const sources = page.locator('[data-audit-filter=auditSource]');
  const range = page.locator('[data-audit-filter=auditRange]');
  const rows = page.locator('.agent-table tbody tr');
  await sources.selectOption('工作台');
  assert.equal(await rows.count(), 1);
  await range.selectOption('week');
  await page.getByText('没有符合筛选条件的调用', {exact: true}).waitFor();
  assert.equal(await rows.count(), 0);
  await range.selectOption('month');
  assert.equal(await rows.count(), 1);
  await sources.selectOption('Skill Playground');
  await range.selectOption('today');
  assert.equal(await rows.count(), playground.length);
  const record = playground.find(entry => entry.diff?.length);
  assert(record);
  await page.locator(`[data-act=audit-detail][data-id="${record.id}"]`).click();
  await page.locator('dialog[open]').waitFor();
  await closeDialog(page);
  const inspector = page.locator('.audit-inspector');
  for (const [key, expected] of [['args', record.params], ['result', record.result], ['diff', record.diff]]) {
    await inspector.locator(`label[for=audit-view-${key}]`).click();
    const body = inspector.locator('.inspection-body:visible');
    assert.equal(await body.count(), 1);
    assert.deepEqual(JSON.parse(await body.locator('pre').textContent()), expected);
  }
  await sources.selectOption('all');
  await range.selectOption('all');
  assert.equal(await rows.count(), history.length);
}
async function checkPersonalization(page) {
  await goto(page, 'customize');
  const baseState = await snapshot(page);
  const date = shift(baseState.today, 7);
  const movedDate = shift(date, 1);
  await act(page, 'custom-debate-save').click();
  await act(page, 'custom-run').waitFor();
  const configured = await snapshot(page);
  const shortcut = configured.shortcuts.find(item => item.templateId === 'debate-prep');
  const category = configured.categories.find(item => item.name === '辩论');
  assert(shortcut && category);
  assert.equal(category.color, 'ochre');
  await page.reload();
  async function run(button, startDate, title) {
    await button.click();
    const f = form(page, 'custom-preview');
    await f.locator('[name=start]').fill(startDate + 'T19:30');
    await f.locator('[name=title]').fill(title);
    const before = await snapshot(page);
    await submit(f);
    const apply = act(page,'custom-apply');
    await apply.waitFor();
    const preview = await snapshot(page);
    for (const key of ['shortcutRuns','events','tasks','blocks']) assert.deepEqual(preview[key], before[key]);
    await apply.click();
    await page.locator('#modal-title').filter({hasText:'运行结果'}).waitFor();
    await closeDialog(page);
    return snapshot(page);
  }
  const first = await run(act(page,'custom-run'), date, '春季校际模辩');
  const occurrence = first.shortcutRuns.find(item => item.shortcutId === shortcut.id);
  assert(occurrence);
  const eventId = occurrence.records.find(record => record.kind === 'event').id;
  const taskIds = occurrence.records.filter(record => record.kind === 'task').map(record => record.id);
  assert.equal(taskIds.length, 3);
  assert.equal(first.events.find(event => event.id === eventId).categoryId, category.id);
  const again = page.locator(`[data-act=custom-reschedule][data-id="${occurrence.id}"]`).first();
  const rerun = await run(again, date, '春季校际模辩');
  assert.deepEqual(rerun.shortcutRuns.find(item => item.id === occurrence.id).records, occurrence.records);
  assert.equal(rerun.events.length, first.events.length);
  assert.equal(rerun.tasks.length, first.tasks.length);
  const moved = await run(again, movedDate, '改期后的春季校际模辩');
  assert.equal(moved.shortcutRuns.length, first.shortcutRuns.length);
  assert.deepEqual(moved.shortcutRuns.find(item => item.id === occurrence.id).records, occurrence.records);
  const event = moved.events.find(item => item.id === eventId);
  assert.equal(event.start, movedDate + 'T19:30');
  assert.equal(event.title, '改期后的春季校际模辩');
  for (const id of taskIds) {
    const earlier = first.tasks.find(item => item.id === id).dueAt;
    assert.equal(moved.tasks.find(item => item.id === id).dueAt, shift(earlier.slice(0,10),1) + earlier.slice(10));
  }
  await goto(page, 'calendar');
  await act(page, 'today').click();
  if (baseState.today.slice(0,7) !== movedDate.slice(0,7)) {
    await page.locator('.mini-calendar').getByRole('button',{name:'下个月'}).click();
  }
  await page.locator(`.mini-calendar [data-date="${movedDate}"]`).click();
  const calendarEvent = page.locator(`[data-calendar-content] [data-act=event][data-id="${eventId}"]`);
  await calendarEvent.waitFor();
  const filter = page.locator(`[data-calendar-type][value="${category.id}"]`);
  await filter.uncheck();
  assert.equal(await calendarEvent.count(), 0);
  await filter.check();
  await calendarEvent.waitFor();
  assert((await calendarEvent.innerText()).includes(event.title));
}

async function checkPlanningRules(page, readState) {
  await goto(page,'rules');
  const original = await readState();
  for (const key of ['rehearsal','code']) {
    await page.locator(`[data-act=rule-example][data-example="${key}"]`).click();
    const editor = form(page,'rule-save');
    await submit(editor);
    await editor.waitFor({state:'hidden'});
  }
  let state = await readState();
  const weekly = state.planningRules.find(rule => rule.kind === 'weekly_block');
  const focus = state.planningRules.find(rule => rule.kind === 'focus_preference');
  assert(weekly && focus);
  assert.deepEqual(weekly.weekdays,[3]);
  assert.equal(focus.minutes,90);
  const card = page.locator(`[data-rule-id="${weekly.id}"]`);
  await card.locator('[data-act=rule-edit]').click();
  const edit = form(page,'rule-save');
  await edit.locator('[name=name]').fill('每周三晚间排练');
  await submit(edit);
  await edit.waitFor({state:'hidden'});
  await page.reload();
  await card.getByText('每周三晚间排练',{exact:true}).waitFor();
  const next = new Date(original.today+'T12:00Z');
  next.setUTCDate(next.getUTCDate()+7+(3-next.getUTCDay()+7)%7);
  const wed = next.toISOString().slice(0,10);
  await goto(page,'tasks');
  await act(page,'new-task').click();
  const taskForm = form(page,'task');
  const title = '独立完成代码复查';
  await taskForm.locator('[name=title]').fill(title);
  await taskForm.locator('[name=dueAt]').fill(wed+'T21:00');
  await taskForm.locator('[name=estimateMinutes]').fill('90');
  await submit(taskForm);
  await taskForm.waitFor({state:'hidden'});
  const target = (await readState()).tasks.find(task => task.title === title);
  assert(target);
  async function replan(from = '08:00', expectedStatus = 'met') {
    await goto(page,'tasks');
    await act(page,'plan').click();
    const plan = form(page,'plan');
    await plan.locator('[name=from]').fill(wed+'T'+from);
    await submit(plan);
    await page.locator('#modal-title').filter({hasText:'排程结果'}).waitFor();
    const explanation = page.locator('dialog [data-plan-rules] [data-rule-status="' + expectedStatus + '"]').filter({hasText:title});
    await explanation.waitFor({state:'attached'});
    assert((await explanation.innerText()).includes('代码专注'));
    await closeDialog(page);
    return (await readState()).blocks.filter(block => block.taskId === target.id);
  }
  const respected = await replan();
  assert.equal(respected.length,1);
  assert.equal(respected[0].minutes,90);
  assert(respected[0].end <= wed+'T18:00');
  await goto(page,'rules');
  await card.locator('[data-act=rule-pause]').click();
  await card.locator('[data-act=rule-resume]').waitFor();
  await page.reload();
  await card.locator('[data-act=rule-resume]').waitFor();
  state = await readState();
  assert.equal(state.planningRules.find(rule => rule.id === weekly.id).enabled,false);
  const released = await replan();
  assert.deepEqual(released.map(({start,end}) => [start,end]), [[wed+'T19:30',wed+'T21:00']]);
  await goto(page,'calendar');
  await act(page,'new-event').click();
  const meeting = form(page,'event');
  await meeting.locator('[name=title]').fill('固定讨论');
  await meeting.locator('[name=start]').fill(wed+'T20:00');
  await meeting.locator('[name=end]').fill(wed+'T20:15');
  await submit(meeting);
  await meeting.waitFor({state:'hidden'});
  const pieces = await replan('19:15','split');
  assert.deepEqual(pieces.map(block => block.minutes), [45,45]);
  await goto(page,'rules');
  await card.locator('[data-act=rule-resume]').click();
  await card.locator('[data-act=rule-pause]').waitFor();
  assert.equal((await readState()).planningRules.find(rule => rule.id === weekly.id).enabled,true);
}

async function enterBrowserWorkbench(page) {
  await page.getByRole('button', { name:'打开工作台', exact:true }).click();
  await page.getByRole('dialog').getByRole('link', { name:/打开浏览器工作台/ }).click();
  await page.locator('main[data-section="home"] .ta-dashboard').waitFor();
  const bookmark = new URL(page.url());
  assert.equal(bookmark.searchParams.get('workspace'), 'browser');
  assert.equal(bookmark.hash, '#home');
  return bookmark;
}

async function checkWorkbenchBookmark(page) {
  const previous = page.url();
  const address = 'https://campus-workspace.example.invalid/timeagent/';
  let visits = 0;
  await page.route(address, route => {
    visits++;
    return route.fulfill({ contentType:'text/html', body:'<title>校园工作台</title>' });
  });
  const picker = page.getByRole('dialog');
  await page.getByRole('button',{name:'打开工作台',exact:true}).click();
  for (const name of ['部署在自己的电脑','部署在服务器','仅用当前浏览器'])
    await picker.getByRole('heading',{name,exact:true}).waitFor();
  assert.equal(await picker.getByRole('link',{name:'服务器部署指南'}).getAttribute('href'),'./guide/hosted.md');
  const input = picker.getByLabel('工作台地址',{exact:true});
  const save = picker.getByRole('button',{name:'保存地址',exact:true});
  const saved = picker.getByRole('link',{name:/打开已保存的工作台/});
  const local = 'http://127.0.0.1:43210';
  await input.fill(local+'/#calendar');
  await save.click();
  assert.equal(await saved.getAttribute('href'),local+'/#home');
  for (const rejected of ['javascript:alert(1)',address+'#open-workbench=invalid-ticket']) {
    if (!await input.isVisible()) await picker.getByText('已有工作台地址',{exact:true}).click();
    await input.fill(rejected);
    await save.click();
    await picker.getByRole('alert').filter({hasText:/\S/}).waitFor();
    assert.equal(await saved.getAttribute('href'),local+'/#home');
  }
  await input.fill(address);
  await save.click();
  assert.equal(await saved.getAttribute('href'),address+'#home');
  await page.reload();
  await page.getByRole('button',{name:'打开工作台',exact:true}).click();
  assert.equal(await saved.getAttribute('href'),address+'#home');
  assert.equal(visits,0);
  await saved.click();
  await page.waitForURL(address+'#home');
  assert.equal(visits,1);
  await page.goto(previous);
  await page.getByRole('button',{name:'打开工作台',exact:true}).click();
  await picker.getByText('已有工作台地址',{exact:true}).click();
  await input.fill(address);
  await picker.getByRole('button',{name:'保存并打开',exact:true}).click();
  await page.waitForURL(address+'#home');
  assert.equal(visits,2);
  await page.goto(previous);
}

async function checkBrowserCalendar(ctx, demoPage) {
  const original = await snapshot(demoPage);
  const link = demoPage.locator('a[href*="workspace=browser"][href$="#calendar"]').first();
  const target = new URL(await link.getAttribute('href'), demoPage.url());
  assert.equal(target.searchParams.get('workspace'), 'browser');
  assert.equal(target.hash, '#calendar');
  const page = await open(ctx, demoPage.url());
  try {
    await checkWorkbenchBookmark(page);
    const home = await enterBrowserWorkbench(page);
    assert.equal(await page.locator('.dash-agenda [data-act=event]').count(), 0);
    assert.equal(await page.locator('.dash-tasks [data-act=task]').count(), 0);
    await page.goto(target.href);
    const grid = page.locator('[data-calendar-content] .fc');
    await grid.waitFor();
    assert.equal(await grid.locator('[data-act=event]').count(), 0);
    const meetingTitle = '浏览器独立日历的实验讨论';
    const column = grid.locator(`.fc-timegrid-col[data-date="${original.today}"]`);
    const startSlot = grid.locator('.fc-timegrid-slot-lane[data-time="10:00:00"]');
    const endSlot = grid.locator('.fc-timegrid-slot-lane[data-time="11:00:00"]');
    await endSlot.scrollIntoViewIfNeeded();
    const [col, start, end] = await Promise.all([column.boundingBox(), startSlot.boundingBox(), endSlot.boundingBox()]);
    const x = col.x + col.width / 2;
    await page.mouse.move(x, start.y + start.height / 4);
    await page.mouse.down();
    await page.mouse.move(x, end.y + end.height * 3 / 4, {steps:10});
    await page.mouse.up();
    const meeting = form(page, 'event');
    assert.equal(await meeting.locator('[name=start]').inputValue(), original.today + 'T10:00');
    assert.equal(await meeting.locator('[name=end]').inputValue(), original.today + 'T11:30');
    await meeting.locator('[name=title]').fill(meetingTitle);
    await submit(meeting);
    await meeting.waitFor({ state: 'hidden' });
    const tile = grid.locator('.fc-event').filter({hasText:meetingTitle});
    await tile.scrollIntoViewIfNeeded();
    const eventBox = await tile.boundingBox();
    const slotHeight = (await startSlot.boundingBox()).height;
    const grabX = eventBox.x + eventBox.width / 2;
    const grabY = eventBox.y + slotHeight * 0.75;
    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    await page.mouse.move(grabX, grabY + slotHeight, {steps:15});
    await page.mouse.up();
    assert.equal(await meeting.locator('[name=start]').inputValue(), original.today + 'T10:30');
    assert.equal(await meeting.locator('[name=end]').inputValue(), original.today + 'T12:00');
    await closeDialog(page);
    await tile.click();
    assert.equal(await meeting.locator('[name=start]').inputValue(), original.today + 'T10:00');
    await closeDialog(page);
    await page.reload();
    await grid.getByText(meetingTitle, { exact: true }).first().waitFor();
    await useCalendarTool(page, 'import');
    await page.getByRole('link', {name:'从课表 PDF 导入课程'}).click();
    assert.equal(new URL(page.url()).searchParams.get('workspace'), 'browser');
    await page.locator('#try-sample').click();
    await page.locator('#confirm-form:visible').waitFor({timeout:20000});
    await page.getByRole('button', {name:'导入我的网页日历'}).click();
    await page.locator('#outcome:visible').waitFor();
    await page.getByRole('link', {name:/返回日历/}).click();
    await grid.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('workspace'), 'browser');
    assert.equal(new URL(page.url()).hash, '#calendar');
    const savedCalendar = await page.evaluate(() => JSON.parse(localStorage.getItem('timeagent.browser-calendar.v1')));
    assert(savedCalendar.events.some(event => event.title === meetingTitle));
    assert(savedCalendar.events.some(event => event.type === 'course'));
    assert.deepEqual((await snapshot(demoPage)).events, original.events);
    const otherTab = await open(ctx, home.href);
    await otherTab.locator('.dash-agenda').getByText(meetingTitle, {exact:true}).waitFor();
    await otherTab.reload();
    await otherTab.locator('.dash-agenda').getByText(meetingTitle, {exact:true}).waitFor();
    await goto(otherTab,'calendar');
    await otherTab.locator('[data-calendar-content] .fc').getByText(meetingTitle, { exact:true }).first().waitFor();
    await otherTab.close();
    await goto(demoPage, 'playground');
    await act(demoPage, 'reset').click();
    await submit(form(demoPage, 'reset'));
    await form(demoPage, 'reset').waitFor({ state: 'hidden' });
    await page.reload();
    await grid.getByText(meetingTitle, { exact: true }).first().waitFor();
    report.push('浏览器工作台拖选 90 分钟创建日程，拖动已有日程后取消保留原时间，书签与刷新保留手工日程和导入的课表，重置示例不影响个人数据');
  } finally {
    await page.close();
    await goto(demoPage, 'home');
  }
}

async function sandboxChecks() {
  const ctx = await createContext(),
    other = await createContext();
  const publicLaunch = new URL(base);
  publicLaunch.hash = 'open-workbench=' + randomBytes(32).toString('base64url');
  const page = await openBeforeWorkbenchLoads(ctx, publicLaunch.href, { expectExchange: false, problems }),
    second = await open(other, base.href);
  await page.locator('.welcome-head').waitFor();
  await page.locator('[data-workspace-agent]').waitFor();
  const workflow = page.locator('[data-agent-example]');
  if (!await workflow.evaluate(panel => panel.open)) await workflow.locator(':scope > summary').click();
  await page.locator('[data-replay-step="2"]').click();
  await page.locator('[data-replay-frame]:visible').getByText('材料实验组会',{exact:true}).waitFor();
  await page.locator('[data-agent-example] > summary').click();
  await checkBrowserCalendar(ctx, page);
  await checkCalendarSources(browser, base);
  report.push('桌面和手机多本日历单选、多选、全不选，跨视图搜索与类型筛选叠加；刷新记住选择，日程数据保留');
  const old = await snapshot(page),
    today = old.today;
  assert(old.events.length && old.tasks.length);
  await shot(page, 'timeagent-dashboard');
  await goto(page, 'calendar');
  await checkCalendarSidebar(page, old);
  report.push('桌面默认周视图、前后周导航、组合筛选、迷你月历独立翻月、选日与指定日期跳转');
  await act(page, 'new-event').click();
  let f = form(page, 'event');
  await f.locator('[name=title]').fill('浏览器验收组会');
  await f.locator('[name=start]').fill(today + 'T16:00');
  await f.locator('[name=end]').fill(today + 'T15:00');
  await submit(f);
  await f.locator('.form-error').filter({ hasText: /\S/ }).waitFor();
  await f.locator('[name=end]').fill(today + 'T17:00');
  await f.locator('[name=repeat]').selectOption('weekly');
  await f.locator('[name=until]').fill(shift(today, 16));
  await submit(f);
  await f.waitFor({ state: 'hidden' });
  const newEvent = (await snapshot(page)).events.find((x) => x.title === '浏览器验收组会');
  assert(newEvent);
  await page.reload();
  await page.locator('[data-search]').fill(newEvent.title);
  await page.locator('.search-results button').first().click();
  f = form(page, 'event');
  await f.locator('[name=title]').fill('改期后的验收组会');
  await submit(f);
  await f.waitFor({ state: 'hidden' });
  for (const view of ['day', 'month', 'week']) {
    await page.locator('[data-view="' + view + '"]').click();
    assert.equal(await page.locator('[data-view="' + view + '"]').getAttribute('aria-pressed'), 'true');
  }
  await page.locator('[data-search]').fill('改期后的验收组会');
  await page.locator('.search-results button').first().click();
  await act(page, 'delete-event').click();
  await submit(form(page, 'delete-event'));
  await form(page, 'delete-event').waitFor({ state: 'hidden' });
  assert(!(await snapshot(page)).events.some((e) => e.id === newEvent.id));
  await goto(page, 'audit');
  await act(page, 'audit-detail').click();
  await act(page, 'undo').click();
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert((await snapshot(page)).events.some((e) => e.id === newEvent.id));
  assert(!(await snapshot(second)).events.some((e) => e.id === newEvent.id));
  report.push('日历增改查删、日期校验、三种视图、重复日程、刷新持久化、审计撤销及访客隔离');
  await goto(page, 'calendar');
  await useCalendarTool(page, 'free');
  await submit(form(page, 'free'));
  await page.locator('#modal-title').filter({ hasText: '查询结果' }).waitFor();
  await closeDialog(page);
  const download = page.waitForEvent('download');
  await useCalendarTool(page, 'export');
  const d = await download;
  assert.match(await readFile(await d.path(), 'utf8'), /BEGIN:VCALENDAR/);
  await useCalendarTool(page, 'import');
  f = form(page, 'import');
  const ics =
    'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//QA//ZH\r\nBEGIN:VEVENT\r\nUID:test-browser@example.invalid\r\nDTSTART:20261208T090000Z\r\nDTEND:20261208T100000Z\r\nSUMMARY:ICS 导入验收\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  await f
    .locator('[type=file]')
    .setInputFiles({ name: 'test.ics', mimeType: 'text/calendar', buffer: Buffer.from(ics) });
  await submit(f);
  await page.locator('#modal-title').filter({ hasText: 'ICS 导入结果' }).waitFor();
  assert((await snapshot(page)).events.some((e) => e.title === 'ICS 导入验收'));
  await closeDialog(page);
  await useCalendarTool(page, 'import');
  await page.getByRole('dialog').getByRole('link', {name:/从课表 PDF 导入课程/}).click();
  await page.locator('#try-sample').click();
  await page
    .locator('#confirm-form:visible')
    .waitFor({ timeout: 20000 })
    .catch(async (error) => {
      throw Error('PDF 导入：' + (await page.locator('#import-status').textContent()) + ' ' + error.message);
    });
  assert.equal(await page.locator('[data-course]').count(), 4);
  const beforeExport = await snapshot(page);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载手机日历文件（.ics）' }).click();
  const courseDownload = await downloadPromise;
  assert(courseDownload.suggestedFilename().endsWith('.ics'));
  const exported = new ICAL.Component(ICAL.parse(await readFile(await courseDownload.path(), 'utf8')));
  const individual = exported.getAllSubcomponents('vevent');
  assert(individual.length > 4 && individual.every(e => !e.hasProperty('rrule') &&
    e.getFirstPropertyValue('x-timeagent-type') === 'course' && e.hasProperty('dtstamp') &&
    e.getFirstPropertyValue('description').includes('教学周')));
  assert.equal(new Set(individual.map(e => e.getFirstPropertyValue('uid'))).size, individual.length);
  assert.deepEqual(await snapshot(page), beforeExport);
  await page.getByRole('button', { name: '导入工作台日历' }).click();
  await page.locator('#outcome:visible').waitFor();
  const afterPdf = (await snapshot(page)).events.length;
  assert(afterPdf > old.events.length + 2);
  await page.getByRole('button', { name: '导入工作台日历' }).click();
  await page.locator('#outcome:visible').waitFor();
  assert.equal((await snapshot(page)).events.length, afterPdf);
  await page.getByRole('link', {name:/查看任务计划/}).click();
  report.push('连续空闲查询、ICS 文件导出与导入、读取真实示例 PDF、确认教学周与二次导入去重');
  await act(page, 'new-task').click();
  f = form(page, 'task');
  await f.locator('[name=title]').fill('学期实验报告验收');
  await f.locator('[name=dueAt]').fill(shift(today, 4) + 'T20:00');
  await f.locator('[name=estimateMinutes]').fill('90');
  await submit(f);
  await f.waitFor({ state: 'hidden' });
  const task = (await snapshot(page)).tasks.find((t) => t.title === '学期实验报告验收');
  assert(task);
  await page
    .locator('[data-act=task][data-id="' + task.id + '"]')
    .first()
    .click();
  const parentTask = form(page, 'task');
  const draftTitle = '学期实验报告 · 校对版';
  await parentTask.locator('[name=title]').fill(draftTitle);
  await parentTask.locator('[data-act=split]').click();
  f = form(page, 'split');
  await f.locator('[name=sub-title]').fill('取消的拆解修改');
  await page.keyboard.press('Escape');
  await parentTask.waitFor();
  assert.equal(await parentTask.locator('[name=title]').inputValue(),draftTitle);
  assert.deepEqual((await snapshot(page)).tasks.find(item => item.id === task.id).subtasks, task.subtasks);
  await parentTask.locator('[data-act=split]').click();
  await f.locator('[name=sub-title]').fill('收集材料');
  await f.locator('[name=sub-minutes]').fill('30');
  await act(page, 'add-split').click();
  await f.locator('[name=sub-title]').last().fill('撰写分析初稿');
  await f.locator('[name=sub-minutes]').last().fill('60');
  await submit(f);
  await parentTask.waitFor();
  assert.equal(await parentTask.locator('[name=title]').inputValue(),draftTitle);
  const afterSplit = (await snapshot(page)).tasks.find(item => item.id === task.id);
  assert.equal(afterSplit.title,task.title,'保存拆解不应同时提交父任务草稿');
  assert.deepEqual(afterSplit.subtasks.map(step => step.title),['收集材料','撰写分析初稿']);
  await submit(parentTask);
  await parentTask.waitFor({state:'hidden'});
  assert.equal((await snapshot(page)).tasks.find(item => item.id === task.id).title,draftTitle);
  const card = page.locator(`[data-task-card="${task.id}"]`);
  if (!await card.evaluate(el => el.open)) await card.locator('summary').click();
  await card.locator('[data-act=split]').click();
  await f.locator('[name=sub-title]').last().fill('撰写分析');
  await submit(f);
  await f.waitFor({ state: 'hidden' });
  await page.locator('#dialog').waitFor({state:'hidden'});
  assert.equal((await snapshot(page)).tasks.find(item => item.id === task.id).subtasks[1].title,'撰写分析');
  await act(page, 'plan').click();
  await submit(form(page, 'plan'));
  await page.locator('#modal-title').filter({ hasText: '排程结果' }).waitFor();
  await closeDialog(page);
  assert((await snapshot(page)).blocks.some((b) => b.taskId === task.id));
  await checkSubtaskProgress(page, task.id);
  report.push('任务详情拆解取消或保存均返回父草稿，列表可直接保存拆解，子任务按分钟更新进度并参与反向排程');
  await goto(page, 'playground');
  await act(page, 'reset').click();
  await submit(form(page, 'reset'));
  await form(page, 'reset').waitFor({ state: 'hidden' });
  const scenes = await page.locator('[data-act=scene]').evaluateAll((buttons) => buttons.map((b) => b.dataset.id));
  assert.equal(scenes.length, 6);
  for (const id of scenes) {
    await page.locator('[data-act=scene][data-id="' + id + '"]').click();
    const scene = form(page, 'play');
    await scene.locator('button').last().click();
    await page.locator('.trace li').first().waitFor();
    const error = await page.locator('.form-error').first().innerText();
    assert(!error, error);
    report.push(id + ' · ' + (await page.locator('.trace li summary code').allTextContents()).join(', '));
  }
  await shot(page, 'timeagent-playground');
  // The audit scenario backdates a write. Give it a copy so later scenarios keep today's calendar.
  const auditContext = await createContext({ storageState: await ctx.storageState() });
  try {
    await checkAuditFilters(await open(auditContext, base.href));
  } finally {
    await auditContext.close();
  }
  await checkPersonalization(page);
  await checkPlanningRules(second, () => snapshot(second));
  report.push('沙盒规则保存、修改、刷新、停用与恢复；实际排程验证周三留空、完整 90 分钟和两个 45 分钟拆分说明');
  report.push('保存准备模辩、预览零修改、重复执行与同场改期、任务截止联动、自定义日历筛选');
  for (const name of workspacePages) {
    await goto(page, name);
    await checkPageWidth(page, name);
  }
  await goto(page, 'playground');
  report.push('Agent 来源与北京时间范围组合筛选、审计三种详情、1440px 桌面八页布局');
  await act(page, 'reset').click();
  await submit(form(page, 'reset'));
  await form(page, 'reset').waitFor({ state: 'hidden' });
  assert(!(await snapshot(page)).events.some((e) => e.id === newEvent.id));
  await goto(page, 'install');
  await page.locator('a[download]').first().waitFor();
  assert.equal(await page.locator('.brand strong').innerText(), 'TimeSkill');
  assert((await page.title()).includes('TimeSkill'));
  for (const href of [
    './downloads/timeskill.zip',
    './downloads/timeskill-source.zip',
    './guide/installation.md',
    './guide/tools.md',
    './evidence/agent.json',
  ]) {
    const r = await ctx.request.get(new URL(href, base).href);
    assert.equal(r.status(), 200, href);
    if (href.endsWith('.zip')) assert.equal((await r.body()).readUInt32LE(), 0x04034b50);
    if (href.endsWith('.json')) assert.equal((await r.json()).verified, true);
  }
  await page.locator('[data-act=platform][data-id=quick]').click();
  const prompts = await page.locator('.agent-guide [data-act=copy]').evaluateAll(buttons => buttons.map(button => button.dataset.text));
  const localHost = ['localhost','127.0.0.1','[::1]'].includes(base.hostname);
  const sourceArchive = new URL('./downloads/timeskill.zip', base).href;
  assert.equal(prompts[0].includes(sourceArchive), !localHost);
  if (localHost) assert(prompts[0].includes('我提供的 Skill 安装包'));
  assert(prompts[0].includes('打开我的工作台') && prompts[0].includes('沿用已有的个人工作区'));
  assert(prompts.includes('打开我的工作台。'));
  assert((await page.locator('.agent-guide').innerText()).includes('临时 HTTPS'));
  assert.equal(await page.locator('.agent-guide a[href="./guide/hosted.md"]').count(), 1);
  assert(prompts.some(text => text.includes('ICS 附件') && text.includes('新增')));
  // Exercise the click handler without changing the user's desktop clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { document.body.dataset.testClipboard = text; }
    } });
  });
  await page.getByRole('button', {name: '复制首次使用指令'}).click();
  assert.equal(await page.locator('body').getAttribute('data-test-clipboard'), prompts[0]);
  await page.evaluate(() => { delete navigator.clipboard; delete document.body.dataset.testClipboard; });
  await page.locator('.client-shortcuts [data-act=install-client][data-id=OpenClaw]').click();
  const guide = page.locator('.agent-guide');
  assert((await guide.innerText()).includes('npm run connect -- --agent openclaw'));
  for (const [platform, command] of [['OpenClaw', '--agent openclaw'], ['Qoder', '--agent qoder'], ['Claude Code', '--agent claude'], ['Gemini CLI', '--agent gemini'], ['Codex', '--agent codex']]) {
    const tab = page.locator('[data-act=platform][data-id="' + platform + '"]');
    await tab.click();
    assert.equal(await tab.getAttribute('aria-pressed'), 'true');
    assert((await guide.innerText()).includes(command));
  }
  await act(page, 'test-guide').click();
  await closeDialog(page);
  await act(page, 'theme').click();
  const theme = await page.locator('html').getAttribute('data-theme');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
  const mobile = await createContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mp = await open(mobile, base.href);
  await checkMobileCalendar(mp);
  report.push('手机默认单日和七日日期带、跨周换日、创建与改期、筛选与导入、跨日期搜索后定位到晚间日程，日历完整适配 390px');
  await goto(mp, 'playground');
  await submit(form(mp, 'play'));
  await mp.locator('.trace li').first().waitFor();
  for (const name of workspacePages) {
    await mp.getByRole('button', { name: '打开菜单' }).click();
    await mp
      .locator('nav a[href="#' + name + '"]')
      .first()
      .click();
    await checkPageWidth(mp, name);
  }
  await goto(mp, 'home');
  await shot(mp, 'timeagent-mobile');
  await enterBrowserWorkbench(mp);
  await checkPageWidth(mp, 'home');
  assert.equal(await mp.locator('.dash-agenda [data-act=event]').count(), 0);
  report.push('安装页三个平台、Skill 与源码下载、工具文档、实录、主题持久化、390px 移动端八页导航');
  await Promise.all([ctx.close(), other.close(), mobile.close()]);
}
async function privateChecks() {
  const temp = await mkdtemp(join(tmpdir(), 'timeagent-ui-'));
  const token = randomBytes(32).toString('hex'),
    key = randomBytes(32).toString('hex');
  const app = createApplication({
    mode: 'personal',
    file: join(temp, 'test.sqlite'),
    startJobs: false,
    env: {
      AGENT_SEED_DEMO: 'false',
      AGENT_WORKBENCH_TOKEN: token,
      AGENT_SKILL_CLIENTS: JSON.stringify([{ id: 'browser-qa', token: key,
        tools: ['timeagent_create_event', 'timeagent_list_events', 'timeagent_find_free_time', 'open_workbench', 'create_task'] }]),
    },
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + app.server.address().port + '/';
  const agent = new Client({ name: 'browser-calendar-qa', version: '1' });
  async function call(tool, args) {
    const response = await agent.callTool({ name: 'timeagent_' + tool, arguments: args });
    assert(!response.isError, JSON.stringify(response.content));
    return response.structuredContent.result;
  }
  try {
    await agent.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('../lifepilot-mcp.mjs', import.meta.url))],
      env: { LIFEPILOT_URL: url, LIFEPILOT_SKILL_TOKEN: key },
    }));
    const ctx = await createContext(),
      page = await open(ctx, url + '#install');
    const r = await ctx.request.get(url + 'api/timeagent/state');
    assert.equal(r.status(), 401);
    await page.getByRole('button', {name: '复制首次使用指令'}).waitFor();
    await act(page, 'test-guide').waitFor();
    assert.equal(await page.locator('[data-act="test-connection"], [data-form="unlock"]').count(), 0);
    assert.doesNotMatch(await page.locator('#page').innerText(), /已配置 \d+ 个客户端|browser-qa/);
    for (const section of [...workspacePages.filter(section => section !== 'install'), 'connections','approvals','external-plan']) {
      await goto(page, section);
      await form(page, 'unlock').waitFor();
    }
    await goto(page, 'home');
    const f = form(page, 'unlock');
    await f.locator('[name=token]').fill('incorrect');
    await submit(f);
    await f.locator('.form-error:not(:empty)').waitFor();
    await f.locator('[name=token]').fill(token);
    await submit(f);
    await f.waitFor({ state: 'hidden' });
    await page.getByRole('heading',{name:'从哪本日历开始？'}).waitFor();
    await page.locator('[data-home-weather]').getByRole('button', {name:'选择城市'}).click();
    await page.getByRole('dialog', {name:'选择天气城市'}).getByRole('button', {name:'关闭'}).click();
    await page.locator('.start-choice[href="#connections"]').click();
    await page.locator('#page a[href="#connections/feishu"]').first().click();
    await page.getByRole('heading',{name:'飞书',exact:true}).waitFor();
    await goto(page,'home');
    await act(page,'use-local-calendar').click();
    await page.locator('main[data-section="calendar"] .fc').waitFor();
    const invoke = async (tool, args, requestId) => {
      const response = await ctx.request.post(url + 'api/skill/v1', {
        headers:{Authorization:'Bearer ' + key}, data:{tool, arguments:args, requestId}
      });
      assert.equal(response.status(),200);
      return (await response.json()).result;
    };
    const proposal = await invoke('create_task',{title:'核对会议材料',estimateMinutes:30},'check-native-review');
    const link = await invoke('open_workbench',{page:'approvals',approvalId:proposal.approvalId,browserLocation:'same-device'});
    const reviewer = await ctx.newPage();
    try {
      await reviewer.goto(link.url);
      await reviewer.locator('.approval-detail').getByText('核对会议材料',{exact:false}).first().waitFor();
      assert.equal(new URL(reviewer.url()).hash,'#approvals/' + proposal.approvalId);
      await act(reviewer,'approval-reject').click();
      await reviewer.locator('.approval-detail [data-status="rejected"]').waitFor();
      assert.equal((await invoke('get_proposal_status',{approvalId:proposal.approvalId})).status,'rejected');
    } finally { await reviewer.close(); }
    report.push('个人首次选择、飞书连接详情与 Agent 单次链接直达原提案，拒绝决定可从同一客户端读回');
    const day = (await (await ctx.request.get(url + 'api/timeagent/state')).json()).state.today;
    await goto(page, 'calendar');
    const grid = page.locator('[data-calendar-content] .fc');
    await grid.waitFor();
    await call('create_event', { title: '外部 API 同步验收', start: day + 'T09:00', end: day + 'T10:00',
      lifepilotRequestId: 'browser-qa-create' });
    const launchContext = await createContext();
    try {
      let launchedPage;
      const launched = await openWorkbench({
        service:async () => ({url,settings:{workbenchToken:token}}),
        open:async link => {launchedPage = await openBeforeWorkbenchLoads(launchContext,link,{ problems });return true;}
      });
      assert.equal(launched.status,'opened');
      assert.equal(launched.url,url+'#home');
      assert.equal(launchedPage.url(),launched.url);
      await launchedPage.locator('.dash-agenda').getByText('外部 API 同步验收',{exact:true}).waitFor();
      await launchedPage.locator('[data-home-weather][data-weather-state=empty]').getByRole('button', {name:'选择城市'}).waitFor();
      await launchedPage.reload();
      await launchedPage.locator('.dash-agenda').getByText('外部 API 同步验收',{exact:true}).waitFor();
      const bookmarkPage = await open(launchContext,launched.url);
      await bookmarkPage.locator('.dash-agenda').getByText('外部 API 同步验收',{exact:true}).waitFor();
      await enterBrowserWorkbench(bookmarkPage);
      assert.equal(await bookmarkPage.locator('.dash-agenda [data-act=event]').count(),0);
      await bookmarkPage.getByRole('button',{name:'打开工作台',exact:true}).click();
      await bookmarkPage.getByRole('dialog').getByRole('link',{name:/打开个人工作台/}).click();
      await bookmarkPage.locator('.dash-agenda').getByText('外部 API 同步验收',{exact:true}).waitFor();
      assert.equal(bookmarkPage.url(),launched.url);
      report.push('Agent 的一次性授权在新浏览器打开共享工作台首页，地址已清理且刷新和再次打开书签都能看到 MCP 写入的日程');
    } finally {
      await launchContext.close();
    }
    await grid.getByText('外部 API 同步验收', { exact: true }).first().waitFor({ timeout: 14000 });
    await act(page, 'new-event').click();
    const meeting = form(page, 'event');
    await meeting.locator('[name=title]').fill('浏览器个人日历验收');
    const window = { start: day+'T12:00', end: day+'T14:00', calendarScope: 'workspace' };
    await meeting.locator('[name=start]').fill(window.start);
    await meeting.locator('[name=end]').fill(window.end);
    await submit(meeting);
    await meeting.waitFor({ state:'hidden' });
    await page.reload();
    await grid.getByText('浏览器个人日历验收', { exact:true }).first().click();
    await meeting.locator('[name=title]').fill('已改期的浏览器个人日历验收');
    await submit(meeting);
    await meeting.waitFor({ state:'hidden' });
    const stored = (await call('list_events', window)).events;
    assert.equal(stored.length, 1);
    assert.equal(stored[0].title, '已改期的浏览器个人日历验收');
    assert.deepEqual((await call('find_free_time', { ...window, minutes:120 })).slots, []);
    await grid.getByText(stored[0].title, { exact:true }).first().click();
    await act(page, 'delete-event').click();
    await submit(form(page, 'delete-event'));
    await form(page, 'delete-event').waitFor({ state:'hidden' });
    assert.equal((await call('list_events', window)).events.length, 0);
    assert.deepEqual((await call('find_free_time', { ...window, minutes:120 })).slots.map(s => [s.start,s.end]),
      [[window.start,window.end]]);
    report.push('独立个人 SQLite 未配置手机日历：真实 stdio MCP 创建后网页自动更新，网页增改删与刷新后在同一 Agent 查回，删除后恢复两小时空档');
    await goto(page, 'audit');
    await page.getByRole('button', { name: /browser-qa.*create_event/ }).first().click();
    assert((await page.locator('dialog').innerText()).includes('外部 API 同步验收'));
    await closeDialog(page);
    await checkPlanningRules(page, async () => (await (await ctx.request.get(url + 'api/timeagent/state')).json()).state);
    report.push('个人工作台持久化规则，保留排练时段，停用后排入连续 90 分钟，出现固定讨论时拆成两个 45 分钟并说明');
    await ctx.close();
    report.push('匿名直接打开个人站安装指南，其余个人页面需解锁；错误密钥被拒绝、授权外部写入及无需刷新显示记录');
  } finally {
    await agent.close();
    await app.close();
  }
}
try {
  await checkHomeWeather();
  await checkWeatherLocation(browser,base.href);
  report.push('真实浏览器定位授权、已授权自动更新、拒绝和超时回退、手选城市优先、移除后不再定位及迟到位置回调');
  report.push('320px 可点选时段或使用键盘切换上方温度、天气插画和降水概率，支持返回实况，同城刷新保留有效时段');
  report.push('书桌窗景和天气卡按各自可见区域播放，云层和雨点避开读数、预报与按钮；共享暂停、后台、减少动态及省流均已核验');
  await checkReviewedCourseImports(browser);
  report.push('浏览器与个人工作台课表改名改节、旧系列迁移、同名课程、教学周缩减与解析失败恢复');
  await sandboxChecks();
  await privateChecks();
  assert.deepEqual(problems, []);
  console.log(JSON.stringify({ passed: report, pageErrors: problems }, null, 2));
} finally {
  await browser.close();
}
