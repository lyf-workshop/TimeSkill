import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { readTimeAgent } from '../../src/server/timeagent-service.mjs';
import { shiftDay } from '../../src/server/calendar-date.mjs';
import {
  callIcloudCalendar, getIcloudCalendarStatus, icloudCalendarTools,
} from '../../src/server/icloud-calendar.mjs';

import { root, homePath, target, second, baseEnv, account, password, authorization, collection, fixture, multistatus, ics, vevent, reportItem, item } from '../fixtures/icloud-caldav.mjs';

const window = { start: '2026-11-29T00:00:00Z', end: '2026-12-09T00:00:00Z' };
const block = {
  calendarId: target, eventId: 'ba12345678abcdef', title: 'Research, rehearse & review',
  start: '2026-11-30T17:00:00Z', end: '2026-11-30T18:00:00Z',
  workspaceId: 'workspace-a', taskId: 'task-1', blockId: 'block-1',
};

test('iCloud discovers Apple CalDAV calendars and reports expanded, all-day, and timed events', async () => {
  assert.equal(getIcloudCalendarStatus({}).configured, false);
  assert.equal(getIcloudCalendarStatus(baseEnv).configured, true);
  assert(!JSON.stringify(getIcloudCalendarStatus(baseEnv)).includes(password));
  assert.deepEqual(icloudCalendarTools.map(({ name, write }) => [name, write]), [
    ['icloud_calendar_discover', false], ['icloud_calendar_list', false],
    ['icloud_calendar_create', true], ['icloud_calendar_update', true], ['icloud_calendar_delete_event', true],
  ]);
  const { call } = fixture((url, options) => {
    assert.equal(url, target);
    assert.equal(options.method, 'REPORT');
    assert.match(options.body, /<c:expand start="20261129T000000Z" end="20261209T000000Z"\/>/);
    return multistatus(
      reportItem('timed', ics(...vevent('UID:timed', 'SUMMARY:Research & review',
        'X-TIMEAGENT-TYPE:course', 'LOCATION:Campus room 305',
        'DTSTART;TZID=America/Los_Angeles:20261130T090000', 'DTEND;TZID=America/Los_Angeles:20261130T100000'))),
      reportItem('holiday', ics(...vevent('UID:holiday', 'SUMMARY:Reminder',
        'DTSTART;VALUE=DATE:20261201', 'DTEND;VALUE=DATE:20261202', 'TRANSP:TRANSPARENT'))),
      reportItem('repeat', ics(...vevent('UID:repeat', 'SUMMARY:Weekly research',
        'DTSTART:20261129T170000Z', 'DTEND:20261129T180000Z', 'RRULE:FREQ=WEEKLY;COUNT=3'))),
      reportItem('cancel', ics(
        ...vevent('UID:cancel', 'SUMMARY:Daily review', 'DTSTART:20261129T180000Z', 'DTEND:20261129T190000Z', 'RRULE:FREQ=DAILY;COUNT=3'),
        ...vevent('UID:cancel', 'RECURRENCE-ID:20261130T180000Z', 'STATUS:CANCELLED'),
      )),
    );
  }, { env: { ICLOUD_CALENDAR_ID: 'Home & Habits' } });
  const { data: discovered } = await call('icloud_calendar_discover');
  assert.equal(discovered.calendars.length, 2);
  assert.equal(discovered.calendars[0].id, target);
  assert.equal(discovered.calendars[0].name, 'Home & Habits');
  const { data } = await call('icloud_calendar_list', window);
  assert.equal(data.calendarId, target);
  assert.equal(data.calendarName, 'Home & Habits');
  assert.equal(data.canWrite, true);
  assert.equal(data.timeZone, 'America/Los_Angeles');
  assert.equal(data.items.find(event => event.id === 'timed').start, '2026-11-30T17:00:00.000Z');
  assert.equal(data.items.find(event => event.id === 'timed').title, 'Research & review');
  assert.equal(data.items.find(event => event.id === 'timed').type, 'course');
  assert.equal(data.items.find(event => event.id === 'timed').location, 'Campus room 305');
  const holiday = data.items.find(event => event.id === 'holiday');
  assert.equal(holiday.start, '2026-12-01');
  assert.equal(holiday.end, '2026-12-02');
  assert.equal(holiday.allDay, true);
  assert.equal(holiday.busy, false);
  assert.equal(holiday.type, undefined);
  assert.deepEqual(data.items.filter(event => event.id.startsWith('repeat:')).map(event => event.start), [
    '2026-11-29T17:00:00.000Z', '2026-12-06T17:00:00.000Z',
  ]);
  assert.deepEqual(data.items.filter(event => event.id.startsWith('cancel:')).map(event => event.start), [
    '2026-11-29T18:00:00.000Z', '2026-12-01T18:00:00.000Z',
  ]);
});

test('iCloud recognizes previously published courses without guessing from titles or an isolated task marker', async () => {
  const times = ['SUMMARY:Database lab', 'DTSTART:20261130T000000Z', 'DTEND:20261130T020000Z'];
  const { call } = fixture(() => multistatus(
    reportItem('published', ics(...vevent('UID:a', ...times, 'LOCATION:Lab B',
      'X-BANXING-WORKSPACE-ID:workspace', 'X-BANXING-TASK-ID:course:123', 'X-BANXING-BLOCK-ID:course:123:2026-11-30'))),
    reportItem('personal', ics(...vevent('UID:b', ...times, 'X-BANXING-TASK-ID:course:123'))),
  ));
  const { data: { items } } = await call('icloud_calendar_list', { ...window, calendarId:target });
  assert.equal(items.find(event => event.id === 'published').type, 'course');
  assert.equal(items.find(event => event.id === 'personal').type, undefined);
});

test('personal calendar sync exposes Apple course times and rooms through Skill queries', async t => {
  const day = shiftDay(new Date().toISOString().slice(0, 10), 2);
  const date = day.replaceAll('-', '');
  const entry = (id, start, end, ...properties) => reportItem(id, ics(...vevent('UID:' + id,
    'DTSTART:' + date + 'T' + start + 'Z', 'DTEND:' + date + 'T' + end + 'Z', ...properties)));
  const { call } = fixture(() => multistatus(
    entry('lab', '000000', '015000', 'SUMMARY:Lab course', 'LOCATION:Room B108', 'X-TIMEAGENT-TYPE:course'),
    entry('meeting', '060000', '070000', 'SUMMARY:Seminar', 'LOCATION:Library'),
    entry('optional', '020000', '040000', 'SUMMARY:Optional lab', 'TRANSP:TRANSPARENT'),
    entry('declined', '020000', '040000', 'SUMMARY:Declined invite', 'ATTENDEE;PARTSTAT=DECLINED:mailto:' + account),
  ), { env:{ ICLOUD_CALENDAR_ID:target } });
  const client = { id:'test', token:'test-icloud-calendar-agent-scope-token-123', tools:[
    'sync_calendar', 'get_agenda', 'timeagent_get_timetable', 'timeagent_find_free_time',
  ] };
  const app = createApplication({ file:':memory:', startJobs:false, call,
    env:{ ...baseEnv, AGENT_SEED_DEMO:'false', AGENT_TIME_ZONE:'Asia/Shanghai',
      AGENT_WORKBENCH_TOKEN:'test-icloud-calendar-operator-scope-token-456', AGENT_SKILL_CLIENTS:JSON.stringify([client]) },
  });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  async function use(tool, args) {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/skill/v1`, {
      method:'POST', headers:{ Authorization:'Bearer ' + client.token, 'Content-Type':'application/json' },
      body:JSON.stringify({ tool, arguments:args }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.result;
  }
  assert.equal((await use('sync_calendar', { provider:'icloud-calendar' })).eventsSynced, 4);
  const agenda = await use('get_agenda', { startDate:day, days:1 });
  const mirrored = agenda.events.items.find(event => event.title === 'Lab course');
  assert.equal(mirrored.type, 'course');
  assert.equal(mirrored.location, 'Room B108');
  assert.equal(mirrored.source, 'icloud-calendar');
  assert.equal(agenda.events.items.find(event => event.title === 'Seminar').location, 'Library');
  for (const title of ['Optional lab', 'Declined invite']) {
    assert.equal(agenda.events.items.find(event => event.title === title).busy, false);
  }
  const { events } = await use('timeagent_get_timetable', { start:day, end:shiftDay(day,1) });
  assert.deepEqual(events.map(({ title, location, start, end }) => [title, location, start, end]),
    [['Lab course', 'Room B108', day + 'T08:00', day + 'T09:50']]);
  const { slots } = await use('timeagent_find_free_time', { start:day+'T08:00', end:day+'T12:00', minutes:120 });
  assert.deepEqual(slots, [{ start:day+'T09:50', end:day+'T12:00', minutes:130 }]);
});

test('all iCloud collections form one complete personal snapshot without becoming a publication target', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-07-03T12:00:00Z') });
  const day = shiftDay(new Date().toISOString().slice(0, 10), 2);
  const date = day.replaceAll('-', '');
  let meetingUnavailable = false;
  let habitTitle = 'Piano practice';
  const emptyCalendar = new URL('../empty/', second).href;
  const calendars = [collection(target, '日常'), collection(second, '工作', { write: false }), collection(emptyCalendar, '工作')];
  let missingCollections = false;
  const noCalendars = fixture(() => assert.fail('An empty collection list cannot return events'), { calendars: [] });
  const { call, requests } = fixture((url, options) => {
    assert.equal(options.method, 'REPORT');
    if (url === emptyCalendar) return multistatus();
    assert([target, second].includes(url));
    if (url === second && meetingUnavailable) return new Response(null, { status: 503 });
    const body = ics(...vevent('UID:duplicate', 'SUMMARY:' + (url === target ? habitTitle : 'Group meeting'),
      'DTSTART:' + date + 'T020000Z', 'DTEND:' + date + 'T030000Z'));
    return multistatus(item(new URL('duplicate.ics', url).pathname, '<C:calendar-data><![CDATA[' + body + ']]></C:calendar-data>'));
  }, { calendars, env: { ICLOUD_CALENDAR_ID: '*' } });
  const token = 'mock-icloud-multical-agent-token-1234567';
  const app = createApplication({ file: ':memory:', startJobs: false,
    call: (...args) => (missingCollections ? noCalendars.call : call)(...args), env: {
    ...baseEnv, ICLOUD_CALENDAR_ID: '*', AGENT_SEED_DEMO: 'false', AGENT_TIME_ZONE: 'UTC',
    AGENT_WORKBENCH_TOKEN: 'mock-icloud-multical-operator-token-12345',
    AGENT_SKILL_CLIENTS: JSON.stringify([{ id: 'openclaw', token,
      tools: ['sync_calendar', 'get_agenda', 'timeagent_list_events', 'publish_calendar_plan'] }]),
  } });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  async function skill(tool, args, expectedStatus = 200, requestId) {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/skill/v1`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool, arguments: args, requestId }),
    });
    const body = await response.json();
    assert.equal(response.status, expectedStatus, JSON.stringify(body));
    return body.result;
  }
  const sync = status => skill('sync_calendar', { provider: 'icloud-calendar' }, status);
  const events = async () => (await skill('get_agenda', { startDate: day, days: 1 })).events.items;
  const first = await sync();
  assert.equal(first.eventsSynced, 2);
  assert.equal(first.calendarsSynced, 3);
  const projected = readTimeAgent(app.store.get());
  const workCalendars = projected.calendars.filter(calendar => calendar.name === '工作');
  assert.equal(workCalendars.length, 2);
  assert.notEqual(workCalendars[0].id, workCalendars[1].id);
  assert.equal(projected.calendars.length, 4); // local and three synchronized collections
  assert.equal(projected.events.find(event => event.title === 'Piano practice').calendarId,
    projected.calendars.find(calendar => calendar.name === '日常').id);
  assert(workCalendars.some(calendar => calendar.id === projected.events.find(event => event.title === 'Group meeting').calendarId));
  assert(workCalendars.some(calendar => projected.events.every(event => event.calendarId !== calendar.id)));
  assert(!JSON.stringify(projected.calendars).includes('https:'));

  // Older snapshots omitted the catalogue in all-calendar mode and the book ID on single-calendar events.
  const old = structuredClone(app.store.get());
  const snapshot = old.jobs.calendarSources['icloud-calendar'];
  delete snapshot.calendars;
  assert.equal(readTimeAgent(old).calendars.length, 3); // empty books appear after the first new sync
  Object.assign(snapshot, { calendarId: target, name: '日常' });
  old.events = old.events.filter(event => event.title === 'Piano practice');
  delete old.events[0].calendarId;
  delete old.events[0].calendarName;
  assert.equal(readTimeAgent(old).events[0].calendarId, projected.events.find(event => event.title === 'Piano practice').calendarId);
  const personalDay = start => skill('timeagent_list_events', { start, end: shiftDay(start, 1), calendarScope: 'personal' });
  // Midnight in Shanghai was eight hours before the UTC workspace started this day.
  assert.equal((await personalDay('2027-07-03')).coverage.scope, 'calendar-snapshot');
  const original = await events();
  assert.deepEqual(original.map(e => e.title).sort(), ['Group meeting', 'Piano practice']);
  assert.equal(new Set(original.map(e => e.id)).size, 2);
  const personal = await skill('timeagent_list_events', { start: day, end: shiftDay(day, 1), calendarScope: 'personal' });
  assert.deepEqual(personal.events.map(e => e.title).sort(), ['Group meeting', 'Piano practice']);
  assert.equal(personal.coverage.scope, 'calendar-snapshot');
  await sync();
  assert.deepEqual(await events(), original);

  missingCollections = true;
  await sync(502);
  assert.deepEqual(await events(), original);
  missingCollections = false;

  habitTitle = 'Rescheduled practice';
  meetingUnavailable = true;
  await sync(502);
  assert.deepEqual(await events(), original);
  meetingUnavailable = false;
  assert.equal((await sync()).eventsSynced, 2);
  assert.deepEqual((await events()).map(e => e.title).sort(), ['Group meeting', 'Rescheduled practice']);

  // Shanghai has since reached July 4. The snapshot must cover its last planning day, July 18.
  t.mock.timers.setTime(Date.parse('2027-07-03T18:00:00Z'));
  await sync();
  assert.equal((await personalDay('2027-07-18')).coverage.scope, 'calendar-snapshot');

  const future = new Date(Date.now() + 7200000);
  app.store.mutate(state => state.plan.blocks.push({ id: 'focus', taskId: 'practice',
    title: 'Practice', start: future.toISOString(), end: new Date(+future + 3600000).toISOString() }));
  await skill('publish_calendar_plan', { provider: 'icloud-calendar', blockIds: ['focus'] }, 409, 'all-calendar-focus');
  assert(!requests.some(request => request.method === 'PUT' || request.method === 'DELETE'));
});

test('iCloud uses well-known CalDAV discovery for a missing principal without retrying failed credentials', async () => {
  for (const rootStatus of [404, 405, 207]) {
    const { call, requests } = fixture(() => { throw new Error('Unexpected request'); }, { rootStatus });
    assert.equal((await call('icloud_calendar_discover')).data.calendars.length, 2);
    assert.equal(requests[1].url, `${root}.well-known/caldav`);
  }
  for (const rootStatus of [401, 403]) {
    const denied = fixture(() => { throw new Error('Unexpected request'); }, { rootStatus });
    await assert.rejects(denied.call('icloud_calendar_discover'), { httpStatus: rootStatus });
    assert.deepEqual(denied.requests.map(request => request.url), [root]);
  }
});

test('iCloud follows Apple discovery to a mainland China calendar collection', async () => {
  const region = 'https://caldav.icloud.com.cn/';
  const regionalShard = 'https://p46-caldav.icloud.com.cn';
  const principal = regionalShard + '/4321/principal/';
  const home = regionalShard + homePath;
  const calendar = home + 'study/';
  const requests = [];
  const fetch = async (url, options) => {
    requests.push(url);
    assert.equal(options.headers.Authorization, authorization);
    assert.equal(options.redirect, 'manual');
    if (url === root) return new Response(null, { status: 307, headers: { Location: region } });
    if (url === region) return multistatus(item('/', `<D:current-user-principal><D:href>${principal}</D:href></D:current-user-principal>`));
    if (url === principal) return multistatus(item(principal, `<C:calendar-home-set><D:href>${home}</D:href></C:calendar-home-set>`));
    if (url === home) return multistatus(collection(calendar, 'Study'));
    assert.equal(url, calendar);
    assert.equal(options.method, 'REPORT');
    return multistatus();
  };
  const ctx = { env: { ...baseEnv }, fetch };
  const found = await callIcloudCalendar('icloud_calendar_discover', {}, ctx);
  assert.deepEqual(found.data.calendars.map(c => c.id), [calendar]);
  const list = await callIcloudCalendar('icloud_calendar_list', { ...window, calendarId: calendar }, ctx);
  assert.deepEqual(list.data.items, []);
  assert.deepEqual(requests, [root, region, principal, home, calendar]);
});

test('iCloud selection checks writable calendars and applies the active profile zone only as a fallback', async () => {
  const ambiguous = fixture(() => { throw new Error('Calendar should not have been queried'); });
  await assert.rejects(ambiguous.call('icloud_calendar_list', window), /ICLOUD_CALENDAR_ID/);
  const { call } = fixture((_url, options) => {
    assert.equal(options.method, 'REPORT');
    return multistatus(reportItem('floating', ics(...vevent('UID:floating', 'SUMMARY:Floating time',
      'DTSTART:20261130T090000', 'DTEND:20261130T100000'))));
  }, { calendars: [
    collection(target, 'Personal', { zone: '' }),
    collection(second, 'Tasks only', { component: 'VTODO' }),
  ] });
  const first = (await call('icloud_calendar_list', { ...window, timeZone: 'America/Chicago' })).data;
  const secondRead = (await call('icloud_calendar_list', { ...window, timeZone: 'America/Los_Angeles' })).data;
  assert.equal(first.timeZone, 'America/Chicago');
  assert.equal(first.items[0].start, '2026-11-30T15:00:00.000Z');
  assert.equal(secondRead.timeZone, 'America/Los_Angeles');
  assert.equal(secondRead.items[0].start, '2026-11-30T17:00:00.000Z');
});

test('iCloud PUT reconciles the stable event and DELETE requires its exact ETag', async () => {
  let eventContent;
  let etag = '"icloud-event-v1"';
  const eventUrl = `${target}${block.eventId}.ics`;
  const { call, requests } = fixture((url, options) => {
    if (options.method === 'REPORT') {
      assert.equal(url, target);
      return multistatus(reportItem(block.eventId, eventContent));
    }
    assert.equal(url, eventUrl);
    if (options.method === 'PUT') {
      assert.equal(options.headers['If-None-Match'], '*');
      assert.match(options.body, /UID:ba12345678abcdef/);
      assert.match(options.body, /CLASS:PRIVATE/);
      assert.match(options.body, /DTSTART:20261130T170000Z/);
      if (eventContent) return new Response(null, { status: 412 });
      eventContent = options.body;
      return new Response(null, { status: 201 });
    }
    if (options.method === 'GET') return new Response(eventContent, { headers: { ETag: etag } });
    assert.equal(options.method, 'DELETE');
    if (options.headers['If-Match'] !== etag) return new Response(null, { status: 412 });
    eventContent = undefined;
    return new Response(null, { status: 204 });
  });
  const first = await call('banxing_icloud_focus_publish', block);
  assert.equal(first.created, true);
  assert.equal(first.data.title, block.title);
  assert.equal(first.data.banxingWorkspaceId, block.workspaceId);
  assert.equal(first.data.banxingTaskId, block.taskId);
  assert.equal(first.data.banxingBlockId, block.blockId);
  assert.deepEqual(first.undo, { name: 'icloud_calendar_delete', args: { calendarId: target, eventId: block.eventId, etag } });
  const repeat = await call('banxing_icloud_focus_publish', block);
  assert.equal(repeat.created, false);
  assert.deepEqual(repeat.data, first.data);
  await assert.rejects(call('banxing_icloud_focus_publish', { ...block, workspaceId: 'other-workspace' }), { httpStatus: 409, uncertain: false });
  const list = (await call('icloud_calendar_list', { ...window, calendarId: target })).data;
  assert.equal(list.items[0].banxingBlockId, block.blockId);
  assert.equal(list.items[0].id, block.eventId);
  etag = '"icloud-event-v2"';
  await assert.rejects(call(first.undo.name, first.undo.args), { httpStatus: 412 });
  assert(eventContent);
  await assert.rejects(call(first.undo.name, { ...first.undo.args, etag: '*' }));
  await call(first.undo.name, { ...first.undo.args, etag });
  assert.equal(eventContent, undefined);
  assert.deepEqual(requests.filter(request => request.url === eventUrl).map(request => request.method), [
    'PUT', 'GET', 'PUT', 'GET', 'PUT', 'GET', 'DELETE', 'DELETE',
  ]);
});

test('an iCloud course writes location, notes and its explicit alarm policy and verifies the stored resource', async () => {
  const course = { ...block, title: 'Data Structures', location: 'Science Hall, A101', notes: 'Bring a laptop\nRead chapter 4' };
  for (const reminderMinutes of [30, null]) {
    const commands = [];
    const etag = '"course-version-1"';
    let stored;
    const { call } = fixture((url, { method, body, headers }) => {
      assert.equal(url, `${target}${course.eventId}.ics`);
      commands.push(method);
      if (method === 'PUT') {
        assert.equal(headers['If-None-Match'], '*');
        if (stored) return new Response(null, { status: 412 });
        stored = body;
        return new Response(null, { status: 201 });
      }
      assert.equal(method, 'GET');
      return new Response(stored, { headers: { 'Content-Type': 'text/calendar', ETag: etag } });
    });
    const published = await call('banxing_icloud_focus_publish', { ...course, reminderMinutes });
    assert.match(stored, /^LOCATION:Science Hall\\, A101$/m);
    assert.match(stored, /^DESCRIPTION:Bring a laptop\\nRead chapter 4$/m);
    const alarm = /BEGIN:VALARM\r?\n([\s\S]*?)\r?\nEND:VALARM/.exec(stored)?.[1];
    if (reminderMinutes === null) assert.equal(alarm, undefined);
    else {
      assert.match(alarm, /^ACTION:DISPLAY$/m);
      assert.match(alarm, /^TRIGGER:-PT30M$/m);
    }
    assert.equal(published.created, true);
    assert.equal(published.data.title, course.title);
    assert.equal(published.data.etag, etag);
    assert.equal(published.undo.args.etag, etag);
    await assert.rejects(call('banxing_icloud_focus_publish', {
      ...course, reminderMinutes: reminderMinutes === null ? 30 : null,
    }), { httpStatus: 409, uncertain: false });
    assert.deepEqual(commands, ['PUT', 'GET', 'PUT', 'GET']);
  }
});

test('iCloud never follows off-domain redirects or DAV hrefs and rejects XML document types', async () => {
  const ctx = { env: { ...baseEnv } };
  for (const location of ['https://caldav.icloud.com.evil.example/', 'https://p46-caldav.icloud.com.cn.example/',
    'https://other.icloud.com.cn/', 'http://caldav.icloud.com.cn/', 'https://caldav.icloud.com.cn:444/']) {
    const requests = [];
    const fetch = async url => {
      requests.push(url);
      return new Response(null, { status: 307, headers: { Location: location } });
    };
    await assert.rejects(callIcloudCalendar('icloud_calendar_discover', {}, { ...ctx, fetch }), /Apple HTTPS/);
    assert.deepEqual(requests, [root]);
  }

  const poisoned = { ...ctx, fetch: async (url) => {
    assert.equal(url, root);
    return multistatus(item('/', '<D:current-user-principal><D:href>https://evil.example/spoof</D:href></D:current-user-principal>'));
  } };
  await assert.rejects(callIcloudCalendar('icloud_calendar_discover', {}, poisoned), /Apple HTTPS/);
  const dtd = { ...ctx, fetch: async () => new Response(
    '<!DOCTYPE multistatus [<!ENTITY test SYSTEM "file:///private/local.txt">]><multistatus xmlns="DAV:">&test;</multistatus>',
    { status: 207 },
  ) };
  await assert.rejects(callIcloudCalendar('icloud_calendar_discover', {}, dtd), /CalDAV XML/);
});
