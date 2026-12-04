import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { runWorkspaceTool } from '../../src/server/timeagent-service.mjs';
import { openWorkbench, openWorkbenchCalendar } from '../../scripts/lifepilot-open-workbench.mjs';

const owner = 'operator-fixture-key-for-timeagent-20261129';
const coach = { id: 'coach', token: 'practice-agent-token-for-coach-20261129',
  tools: ['list_audit', 'create_event', 'update_event', 'delete_event', 'undo_action', 'list_events', 'get_timetable'] };
const viewer = { id: 'reader', token: 'practice-agent-token-for-reader-20261129', tools: ['list_events', 'list_audit', 'undo_action'] };
const env = { AGENT_SEED_DEMO: 'false', AGENT_WORKBENCH_TOKEN: owner, AGENT_TIME_ZONE: 'UTC',
  AGENT_SKILL_CLIENTS: JSON.stringify([coach, viewer].map(client => ({ ...client, tools: client.tools.map(name => 'timeagent_' + name) }))) };
const example = { title: '通知对接验收', start: '2027-01-04T14:00', end: '2027-01-04T15:00', type: 'meeting' };

async function listen(file, clients) {
  const config = clients ? { ...env, AGENT_SKILL_CLIENTS: JSON.stringify(clients.map(client => ({
    ...client, tools: client.tools.map(name => 'timeagent_' + name),
  }))) } : env;
  const app = createApplication({ mode: 'personal', file, startJobs: false, env: config });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = 'http://127.0.0.1:' + app.server.address().port;
  async function request(path, body, headers = {}) {
    const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...headers },
      body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json(), headers: res.headers };
  }
  const login = await request('/api/workbench/session', { token: owner });
  const admin = { Cookie: login.headers.get('set-cookie').split(';')[0] };
  const skill = (client, tool, args = {}, requestId) => request('/api/skill/v1',
    { tool: 'timeagent_' + tool, arguments: args, requestId }, { Authorization: 'Bearer ' + client.token });
  const state = async () => (await request('/api/timeagent/state', null, admin)).data.state;
  return { app, request, skill, state, admin };
}

test('compound form writes require the corresponding underlying grants for external clients', async t => {
  const limited = {id:'form-limited',token:'isolated-form-limited-client-credentials',tools:['update_task','save_shortcut']};
  const complete = {id:'form-complete',token:'isolated-form-complete-client-credentials',tools:[...limited.tools,'save_subtasks','create_category']};
  const server = await listen(':memory:',[limited,complete]);
  t.after(() => server.app.close());
  const workbench = (tool,args) => server.request('/api/timeagent/tool',{tool,arguments:args},server.admin);
  const created = await workbench('create_task',{title:'权限测试',dueAt:'2027-03-01T15:00',estimateMinutes:20});
  const id = created.data.result.task.id;
  await workbench('save_subtasks',{id,subtasks:[{id:'read',title:'阅读',minutes:20}]});
  const args = {id,completedSteps:[{id:'read',done:true}]};
  assert.equal((await server.skill(limited,'update_task',args,'limited-check-step')).status,403);
  assert.equal((await server.state()).tasks[0].progress,0);
  assert.equal((await server.skill(complete,'update_task',args,'complete-check-step')).status,200);
  const preset = {name:'原子模板',templateId:'debate-prep',steps:[{key:'match',kind:'event',title:'讨论',
    dayOffset:0,time:'11:30',minutes:30,type:'personal',categoryId:'@create-debate'}]};
  assert.equal((await server.skill(limited,'save_shortcut',preset,'limited-category')).status,403);
  assert.equal((await server.state()).categories.length,0);
  assert.equal((await server.skill(complete,'save_shortcut',preset,'complete-category')).status,200);
  assert.equal((await server.state()).categories.length,1);
});

test('reviewed course imports require deletion grants only when removing obsolete series', async t => {
  const importer = {id:'course-importer',token:'course-importer-fixture-token-2032',tools:['import_ics']};
  const editor = {id:'course-editor',token:'course-editor-fixture-token-2032',tools:['import_ics','delete_event']};
  const server = await listen(':memory:', [importer,editor]);
  t.after(() => server.app.close());
  const rows = (groups) => ['BEGIN:VCALENDAR','VERSION:2.0','X-TIMEAGENT-COURSE-REVIEW:2',
    ...groups.flatMap(([key,run]) => ['BEGIN:VEVENT',`UID:pdf-${key.repeat(64)}-${run}@timeagent.course`,
      'SUMMARY:同名课程','X-TIMEAGENT-TYPE:course',`DTSTART:203204${run ? '19' : '05'}T080000`,
      `DTEND:203204${run ? '19' : '05'}T094000`,'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
  const draft = {text:rows([['a',0],['a',1],['b',0]]),replacePdfCourses:true};
  const first = await server.skill(importer,'import_ics',draft,'first-course-import');
  assert.equal(first.status,200,JSON.stringify(first.data));
  assert.equal(first.data.result.created,3);
  const original = (await server.state()).events;
  const shortened = {text:rows([['a',0]]),replacePdfCourses:true};
  assert.equal((await server.skill(importer,'import_ics',{text:shortened.text},'regular-ics')).status,200);
  assert.equal((await server.skill(importer,'import_ics',shortened,'prune-denied')).status,403);
  assert.deepEqual((await server.state()).events,original);
  const changed = await server.skill(editor,'import_ics',shortened,'prune-authorized');
  assert.equal(changed.status,200,JSON.stringify(changed.data));
  assert.equal(changed.data.result.removed,1);
  assert.deepEqual((await server.state()).events,original.filter(event => !event.uid.endsWith('-1@timeagent.course')));
  const retry = await server.skill(editor,'import_ics',shortened,'prune-authorized');
  assert.deepEqual(retry.data.result,changed.data.result);
  const replay = {tool:'import_ics',arguments:shortened,requestId:'prune-authorized'};
  assert.throws(() => runWorkspaceTool(server.app.store,replay,'Agent · ' + editor.id,
    {external:true,allowedTools:new Set(['timeagent_import_ics'])}),error => error.status === 403);
});

test('the desktop opens the private calendar with an expiring single-use launch ticket', async t => {
  const server = await listen(':memory:');
  t.after(() => server.app.close());
  const url = 'http://127.0.0.1:' + server.app.server.address().port;
  const launch = '/api/workbench/calendar-launch';
  const redeem = launch + '/redeem';
  assert.equal((await server.request(launch, {})).status, 401);
  assert.equal((await server.request(launch, {}, { Authorization: 'Bearer ' + coach.token })).status, 401);
  const service = async () => ({ url, settings: { workbenchToken: owner } });
  let link;
  const opened = await openWorkbenchCalendar({ service, open: value => { link = new URL(value); return true; } });
  assert.equal(opened.status, 'opened');
  assert.equal(opened.url, url + '/#calendar');
  assert.equal(link.origin, url);
  assert.equal(link.search, '');
  const ticket = new URLSearchParams(link.hash.slice(1)).get('open-calendar');
  assert.match(ticket, /^[A-Za-z0-9_-]{43}$/);
  assert(!JSON.stringify(opened).includes(ticket) && !link.href.includes(owner));
  const session = await server.request(redeem, { ticket });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Strict; Path=\/api/);
  assert.equal((await server.request('/api/timeagent/state', null, { Cookie: cookie.split(';')[0] })).status, 200);
  assert.equal((await server.request(redeem, { ticket })).status, 401);
  const expiring = (await server.request(launch, {}, server.admin)).data.ticket;
  const late = Date.now() + 61_000;
  const clock = t.mock.method(Date, 'now', () => late);
  try { assert.equal((await server.request(redeem, { ticket: expiring })).status, 401); }
  finally { clock.mock.restore(); }
  const manual = await openWorkbenchCalendar({ service, open: () => false });
  assert.equal(manual.status, 'needs-browser');
  assert.equal(manual.url, url + '/#calendar');
  assert(!JSON.stringify(manual).includes('open-calendar='));

  const home = await openWorkbench({service,expected:opened.workspaceId,open: value => { link = new URL(value); return true; }});
  assert.equal(home.status, 'opened');
  assert.equal(home.url, url + '/#home');
  const homeTicket = new URLSearchParams(link.hash.slice(1)).get('open-workbench');
  assert.match(homeTicket, /^[A-Za-z0-9_-]{43}$/);
  assert(!JSON.stringify(home).includes(homeTicket));
  assert.equal((await server.request(redeem, {ticket:homeTicket})).status, 200);
  assert.equal((await server.request(redeem, {ticket:homeTicket})).status, 401);
  const manualHome = await openWorkbench({ service, open: () => false });
  assert.equal(manualHome.status, 'needs-browser');
  assert.equal(manualHome.url, url + '/#home');
  assert(!JSON.stringify(manualHome).includes('open-workbench='));
});

test('private calendar and scoped Agent share durable writes, guarded undo, retry identity and audit', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'timeagent-api-'));
  const file = join(dir, 'test.sqlite');
  let server;
  t.after(async () => {
    await server?.app.close();
    for (const suffix of ['', '-wal', '-shm']) await rm(file + suffix, { force: true });
    await rmdir(dir);
  });
  server = await listen(file);
  const { skill, request, admin } = server;
  assert.equal((await request('/api/timeagent/state')).status, 401);
  assert.equal((await request('/api/timeagent/state', null, { Authorization: 'Bearer ' + coach.token })).status, 401);
  for (const tool of ['list_events', 'get_timetable']) {
    const result = await skill(coach, tool, { calendarScope: 'workspace', start: '2027-01-04', end: '2027-01-05' });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.result.events, []);
    assert.equal(result.data.result.coverage.scope, 'workspace-only');
  }
  const attempts = await Promise.all([skill(coach, 'create_event', example, 'create-01'),
    skill(coach, 'create_event', { ...example }, 'create-01')]);
  attempts.forEach(out => assert.equal(out.status, 200, JSON.stringify(out.data)));
  assert.deepEqual(attempts[0].data.result, attempts[1].data.result);
  assert.equal((await skill(coach, 'create_event', { ...example, title: '重复键' }, 'create-01')).status, 409);
  assert.equal((await skill(viewer, 'delete_event', { id: 'x' }, 'denied')).status, 403);
  assert.equal((await skill(coach, 'create_event', { ...example, end: example.start }, 'invalid')).status, 400);
  assert.equal((await skill(coach, 'create_event', { ...example, password: 'hidden-test-secret' }, 'invalid-unknown')).status, 400);
  const initial = await server.state();
  assert.equal(initial.events.length, 1);
  const { id } = initial.events[0];
  const created = initial.history.find(entry => entry.tool === 'create_event' && entry.undoable);
  assert(created?.diff.some(change => change.before === null && change.after.id === id));
  assert.equal(created.externalTool, 'timeagent_create_event');
  assert.equal(created.requestId, 'create-01');
  assert(initial.history.some(entry => entry.status === 'error' && entry.source.includes('reader')));
  assert(!JSON.stringify(initial).includes('hidden-test-secret'));
  const readHistory = await skill(viewer, 'list_audit');
  assert.equal(readHistory.status, 200);
  assert(!JSON.stringify(readHistory.data.result).includes(coach.id));
  assert.equal((await skill(viewer, 'undo_action', { id: created.id }, 'other-undo')).status, 404);
  const updated = await request('/api/timeagent/tool', { tool: 'update_event', arguments: { id, title: '已更新' } }, admin);
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal((await skill(coach, 'undo_action', { id: created.id }, 'stale-undo')).status, 409);
  await server.app.close();
  server = await listen(file);
  assert.equal((await server.state()).events[0].title, '已更新');
  const retry = await server.skill(coach, 'create_event', example, 'create-01');
  assert.deepEqual(retry.data.result, attempts[0].data.result);
  const deleted = await server.skill(coach, 'delete_event', { id }, 'fresh-delete');
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  assert.equal((await server.state()).events.length, 0);
  const deletion = (await server.state()).history.find(entry => entry.tool === 'delete_event' && entry.undoable);
  assert.equal((await server.skill(coach, 'undo_action', { id: deletion.id }, 'undo-delete')).status, 200);
  assert.equal((await server.state()).events[0].title, '已更新');
});

test('web and scoped Agents share durable local calendar books alongside read-only sync sources', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'timeagent-books-'));
  const file = join(dir, 'workspace.sqlite');
  const writer = {...coach,tools:['create_calendar','list_calendars','create_event','update_event']};
  const reader = {...viewer,tools:['list_calendars']};
  let server = await listen(file,[writer,reader]);
  t.after(async () => {
    await server.app.close();
    for (const suffix of ['', '-wal', '-shm']) await rm(file + suffix,{force:true});
    await rmdir(dir);
  });
  const web = (tool,args = {}) => server.request('/api/timeagent/tool',{tool,arguments:args},server.admin);
  server.app.store.mutate(workspace => {
    workspace.jobs.calendarSources = {'icloud-calendar':{calendarId:'fixture-remote',name:'远程日历'}};
  });
  const external = (await server.state()).calendars.find(book => book.provider === 'icloud-calendar');
  assert.ok(external);
  assert.equal((await server.skill(reader,'create_calendar',{name:'无权限'},'no-write')).status,403);
  const created = await server.skill(writer,'create_calendar',{name:'课题组'},'create-lab');
  assert.equal(created.status,200,JSON.stringify(created.data));
  const lab = created.data.result.calendar;
  assert.equal(lab.provider,'local');
  const retry = await server.skill(writer,'create_calendar',{name:'课题组'},'create-lab');
  assert.deepEqual(retry.data.result,created.data.result);
  const repeated = await web('create_calendar',{name:'课题组'});
  assert.equal(repeated.status,200,JSON.stringify(repeated.data));
  assert.equal(repeated.data.result.created,false);
  assert.equal(repeated.data.result.calendar.id,lab.id);
  const initialEvent = await web('create_event',example);
  const eventId = initialEvent.data.result.event.id;
  const moved = await server.skill(writer,'update_event',{id:eventId,calendarId:lab.id},'move-to-lab');
  assert.equal(moved.status,200,JSON.stringify(moved.data));
  assert.equal((await server.state()).events.find(event => event.id === eventId).calendarId,lab.id);
  const denied = await web('update_event',{id:eventId,calendarId:external.id});
  assert(denied.status >= 400 && denied.status < 500);
  const invited = await server.skill(writer,'create_event',{...example,calendarId:lab.id},'another-lab-event');
  assert.equal(invited.status,200,JSON.stringify(invited.data));
  const saved = server.app.store.get().timeAgent;
  assert.deepEqual(saved.localCalendars,[lab]);
  assert.equal(saved.calendars,undefined);
  await server.app.close();
  server = await listen(file,[writer,reader]);
  const listed = await server.skill(reader,'list_calendars');
  assert.equal(listed.status,200,JSON.stringify(listed.data));
  const state = await server.state();
  assert.deepEqual(listed.data.result.calendars,state.calendars);
  assert.deepEqual(new Set(state.calendars.map(book => book.id)),new Set(['local',lab.id,external.id]));
  assert.equal(state.events.filter(event => event.calendarId === lab.id).length,2);
});

test('legacy course import feeds the private timetable and retains the source time zone', async t => {
  const server = await listen(':memory:');
  t.after(() => server.app.close());
  const term = await server.request('/api/terms', { name: '课程验证', startDate: '2027-01-04', endDate: '2027-01-12',
    timeZone: 'UTC', slots: [{ id: 'a', start: '01:00', end: '02:00' }] }, server.admin);
  assert.equal(term.status, 200);
  const imported = await server.request('/api/intake/apply', { kind: 'schedule', termId: term.data.state.terms[0].id,
    courses: [{ title: '系统工程', weekday: 1, startSlotId: 'a', endSlotId: 'a', parity: 'all' }] }, server.admin);
  assert.equal(imported.status, 200, JSON.stringify(imported.data));
  const projected = (await server.state()).events.find(event => event.start === '2027-01-04T09:00');
  assert.equal(projected.type, 'course');
  assert.equal(projected.end, '2027-01-04T10:00');
  assert(projected.readOnly);
  const course = await server.skill(coach, 'get_timetable', { start: '2027-01-04', end: '2027-01-05' });
  assert.equal(course.status, 200, JSON.stringify(course.data));
  assert(JSON.stringify(course.data.result).includes('系统工程'));
  assert.equal((await server.skill(coach, 'delete_event', { id: projected.id }, 'source-readonly')).status, 409);
  const exported = await server.request('/api/timeagent/tool', { tool: 'export_ics' }, server.admin);
  assert.equal(exported.status, 200);
  const roundtrip = await server.request('/api/timeagent/tool', { tool: 'import_ics', arguments: { text: exported.data.result.text } }, server.admin);
  assert.equal(roundtrip.status, 200, JSON.stringify(roundtrip.data));
  assert.equal(roundtrip.data.result.unchanged, exported.data.result.count);
  const reimport = await server.request('/api/timeagent/tool', { tool: 'import_ics',
    arguments: { text: exported.data.result.text.replace('SUMMARY:系统工程', 'SUMMARY:未授权的修改') } }, server.admin);
  assert.equal(reimport.status, 409, JSON.stringify(reimport.data));
  const unchanged = (await server.state()).events.filter(event => event.id === projected.id);
  assert.equal(unchanged.length, 1);
  assert.equal(unchanged[0].title, '系统工程');
  assert(unchanged[0].readOnly);
});

test('personal shortcut preview, run, replay and undo honor nested grants and caller identity', async t => {
  const runner = {
    id: 'debate-agent', token: 'debate-agent-independent-fixture-credential',
    tools: ['run_shortcut', 'create_event', 'create_task', 'plan_tasks', 'list_audit', 'undo_action'],
  };
  const partial = {
    id: 'draft-agent', token: 'draft-agent-independent-fixture-credential',
    tools: ['run_shortcut', 'create_event', 'create_task', 'list_audit', 'undo_action'],
  };
  const folder = await mkdtemp(join(tmpdir(), 'timeagent-shortcut-'));
  const file = join(folder, 'scope.sqlite');
  let server;
  t.after(async () => {
    await server?.app.close();
    for (const suffix of ['', '-wal', '-shm']) await rm(file + suffix, {force: true});
    await rmdir(folder);
  });
  server = await listen(file, [runner, partial]);
  const legacy = await server.state();
  const {categories, shortcuts, shortcutRuns, planningRules, ...previousSchema} = legacy;
  server.app.store.mutate(workspace => { workspace.timeAgent = previousSchema; });
  const upgraded = await server.state();
  assert.deepEqual(upgraded, {...previousSchema, categories: [], shortcuts: [], shortcutRuns: [], planningRules: []});
  const workbench = (tool, args) => server.request('/api/timeagent/tool', {tool, arguments: args}, server.admin);
  const date = new Date(Date.parse((await server.state()).today + 'T12:00Z') + 7 * 86400000).toISOString().slice(0,10);
  const unrelated = await workbench('create_task', {title: '个人工作区中的另一项任务', estimateMinutes: 30, dueAt: date+'T17:00'});
  assert.equal(unrelated.status, 200);
  const saved = await workbench('save_shortcut', {name: '准备模辩', steps: [
    {kind: 'event', key: 'round', title: '模拟辩论', anchor: true, dayOffset: 0, time: '19:00', minutes: 60},
    {kind: 'task', key: 'brief', title: '整理质询材料', dayOffset: 0, time: '16:00', minutes: 30},
    {kind: 'plan', key: 'planning'},
  ]});
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const args = {id: saved.data.result.shortcut.id, date, occurrenceKey: 'round-1'};
  const before = await server.state();
  const domain = ({events, tasks, blocks, shortcuts, shortcutRuns}) => ({events, tasks, blocks, shortcuts, shortcutRuns});

  for (const preview of [true, false]) {
    const denied = await server.skill(partial, 'run_shortcut', {...args, preview}, preview ? undefined : 'denied-run');
    assert.equal(denied.status, 403, JSON.stringify(denied.data));
    assert(!JSON.stringify(denied.data).includes('个人工作区中的另一项任务'));
  }
  const previewed = await server.skill(runner, 'run_shortcut', {...args, preview: true});
  assert.equal(previewed.status, 200, JSON.stringify(previewed.data));
  assert.equal(previewed.data.result.preview, true);
  assert.deepEqual(domain(await server.state()), domain(before));
  assert.equal((await server.skill(runner, 'run_shortcut', args)).status, 400);

  const results = await Promise.all([1,2].map(() => server.skill(runner, 'run_shortcut', args, 'round-submit')));
  for (const result of results) assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.deepEqual(results[0].data.result, results[1].data.result);
  const after = await server.state();
  assert.equal(after.events.length, before.events.length + 1);
  assert.equal(after.tasks.length, before.tasks.length + 1);
  assert.equal(after.shortcutRuns.length, 1);
  const entry = after.history.find(item => item.tool === 'run_shortcut' && item.undoable);
  assert.equal(entry.source, 'Agent · debate-agent');
  assert.equal(entry.externalTool, 'timeagent_run_shortcut');
  assert.equal(entry.requestId, 'round-submit');
  assert.equal((await server.skill(runner, 'run_shortcut', {...args, time:'20:00'}, 'round-submit')).status, 409);

  // A new submission would update records; this identity can only create them.
  assert.equal((await server.skill(runner, 'run_shortcut', {...args, preview: true, time:'20:00'})).status, 403);
  assert.equal((await server.skill(runner, 'run_shortcut', {...args, time:'20:00'}, 'round-edit')).status, 403);
  assert.equal((await server.skill(partial, 'undo_action', {id: entry.id}, 'other-undo')).status, 404);
  const partialHistory = (await server.skill(partial, 'list_audit')).data.result.entries;
  assert(partialHistory.length > 0 && partialHistory.every(item => item.source === 'Agent · draft-agent'));
  assert(!JSON.stringify(partialHistory).includes('个人工作区中的另一项任务'));

  await server.app.close();
  server = await listen(file, [runner, partial]);
  const retried = await server.skill(runner, 'run_shortcut', args, 'round-submit');
  assert.deepEqual(retried.data.result, results[0].data.result);
  const undone = await server.skill(runner, 'undo_action', {id: entry.id}, 'own-undo');
  assert.equal(undone.status, 200, JSON.stringify(undone.data));
  assert.deepEqual(domain(await server.state()), domain(before));
  await server.app.close();
  server = await listen(file, [{...runner, tools: ['run_shortcut']}, partial]);
  const revoked = await server.skill(runner, 'run_shortcut', args, 'round-submit');
  assert.equal(revoked.status, 403, JSON.stringify(revoked.data));
  assert(!JSON.stringify(revoked.data).includes('个人工作区中的另一项任务'));
});

test('personal rules survive restart, keep read and write grants distinct and govern authorized shortcut previews and runs', async t => {
  const writer = {id:'rule-writer', token:'fixture-token-rule-writer-unique-2027', tools:['save_planning_rule','list_planning_rules']};
  const reader = {id:'rule-reader', token:'fixture-token-rule-reader-unique-2027', tools:['list_planning_rules','find_free_time','check_conflicts']};
  const runner = {id:'rule-runner', token:'fixture-token-rule-runner-unique-2027', tools:['run_shortcut','create_task','update_task','plan_tasks']};
  const clients = [writer,reader,runner];
  const dir = await mkdtemp(join(tmpdir(),'timeagent-planning-rules-'));
  const file = join(dir,'workspace.sqlite');
  let server;
  t.after(async () => {
    await server?.app.close();
    for (const suffix of ['', '-wal', '-shm']) await rm(file + suffix,{force:true});
    await rmdir(dir);
  });
  server = await listen(file,clients);
  const discover = async client => (await server.request('/api/skill/v1',{tool:'list_tools'},
    {Authorization:'Bearer '+client.token})).data.result.tools;
  const advertised = await discover(reader);
  assert(advertised.some(tool => tool.name === 'timeagent_list_planning_rules' && tool.write === false));
  assert(!advertised.some(tool => tool.name === 'timeagent_save_planning_rule'));
  assert((await discover(writer)).some(tool => tool.name === 'timeagent_save_planning_rule' && tool.write === true));
  const weekly = {kind:'weekly_block',name:'每周排练',weekdays:[3],startTime:'18:00',endTime:'21:00'};
  const focus = {kind:'focus_preference',name:'编码专注',keywords:['代码'],minutes:90};
  assert.equal((await server.skill(reader,'save_planning_rule',weekly,'reader-create')).status,403);
  assert.equal((await server.skill(writer,'save_planning_rule',weekly)).status,400);
  const first = await server.skill(writer,'save_planning_rule',weekly,'wednesday');
  assert.equal(first.status,200,JSON.stringify(first.data));
  const rule = first.data.result.rule;
  const userWrite = async (tool,args) => server.request('/api/timeagent/tool',{tool,arguments:args},server.admin);
  const soft = await userWrite('save_planning_rule',focus);
  assert.equal(soft.status,200,JSON.stringify(soft.data));
  await server.app.close();
  server = await listen(file,clients);
  assert.deepEqual((await server.skill(writer,'save_planning_rule',weekly,'wednesday')).data.result,first.data.result);
  const saved = (await server.skill(reader,'list_planning_rules')).data.result.rules;
  assert.deepEqual(saved.map(item => item.id).sort(),[rule.id,soft.data.result.rule.id].sort());
  assert.equal((await server.skill(reader,'save_planning_rule',{id:rule.id,enabled:false},'reader-disable')).status,403);

  const date = new Date((await server.state()).today+'T12:00Z');
  date.setUTCDate(date.getUTCDate()+7+(3-date.getUTCDay()+7)%7);
  const wed = date.toISOString().slice(0,10);
  const query = {start:wed+'T18:00',end:wed+'T21:00',minutes:90};
  const windows = await server.skill(reader,'find_free_time',query);
  assert.deepEqual(windows.data.result.slots,[]);
  const template = await userWrite('save_shortcut',{name:'代码集训',steps:[
    {kind:'task',key:'code',title:'代码实现',time:'21:00',minutes:90}, {kind:'plan',key:'plan'}
  ]});
  assert.equal(template.status,200,JSON.stringify(template.data));
  const args = {id:template.data.result.shortcut.id,date:wed};
  const preview = await server.skill(runner,'run_shortcut',{...args,preview:true});
  assert.equal(preview.status,200,JSON.stringify(preview.data));
  assert.deepEqual((await server.state()).blocks,[]);
  const firstPlan = await server.skill(runner,'run_shortcut',args,'apply-code');
  assert.equal(firstPlan.status,200,JSON.stringify(firstPlan.data));
  const scheduled = firstPlan.data.result.plan;
  assert(scheduled.ruleNotes.some(note => note.ruleId === rule.id && note.status === 'excluded'));
  assert(scheduled.ruleNotes.some(note => note.ruleId === soft.data.result.rule.id && note.status === 'met'));
  assert.deepEqual(scheduled.blocks.map(({start,end}) => [start,end]),[[wed+'T16:30',wed+'T18:00']]);
  assert.deepEqual((await server.state()).blocks,scheduled.blocks);
  const disabled = await userWrite('save_planning_rule',{id:rule.id,enabled:false});
  assert.equal(disabled.status,200);
  const moved = await server.skill(runner,'run_shortcut',args,'replan-code');
  assert.equal(moved.status,200,JSON.stringify(moved.data));
  assert.deepEqual(moved.data.result.plan.blocks.map(({start,end}) => [start,end]),[[wed+'T19:30',wed+'T21:00']]);
  assert.equal((await server.state()).tasks.length,1);
});
