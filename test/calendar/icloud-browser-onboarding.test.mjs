import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';

const api = '/api/onboarding/calendar/icloud/';
const credentials = { email: 'test@example.org', password: 'test-app-password' };
const calendars = [{ id: 'work-id', name: '工作', canWrite: false }, { id: 'home-id', name: '个人', canWrite: true }];

async function fixture(t, options = {}) {
  const saved = [], calls = [], finished = [];
  const app = createApplication({ mode: 'personal', file: ':memory:', startJobs: false,
    env: { AGENT_WORKBENCH_TOKEN: 'isolated-workbench-token-for-calendar-tests' },
    onboardingIntegrations: {
      list: async () => [], reload: async () => {}, loadIcloud: async () => saved.at(-1),
      saveIcloud: async record => saved.push(record),
      calendarBrowserSessions: {
        allows: req => /^setup=(alice|bob)$/.test(req.headers.cookie || '') && !finished.includes(req.headers.cookie),
        idFor: req => /^setup=(alice|bob)$/.test(req.headers.cookie || '') && !finished.includes(req.headers.cookie) ? req.headers.cookie : null,
        finish: req => finished.push(req.headers.cookie),
      },
      calendarCall: async (tool, args, { env }) => {
        calls.push(tool);
        assert.equal(env.ICLOUD_CALENDAR_USERNAME, credentials.email);
        assert.equal(env.ICLOUD_CALENDAR_APP_PASSWORD, credentials.password);
        if (tool === 'icloud_calendar_discover') return { data: { calendars: options.calendars ?? calendars } };
        if (options.failVerification) throw new Error('third-party failure: ' + credentials.password);
        assert.equal(tool, 'icloud_calendar_list');
        await options.beforeRead?.();
        return { data: { calendarId: args.calendarId, items: [{ title: 'private event text' }], canWrite: true } };
      },
    } });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  t.after(() => app.close());
  const url = 'http://127.0.0.1:' + app.server.address().port;
  const request = (path, body, cookie = 'setup=alice', extra = {}) => fetch(url + path, {
    method: body ? 'POST' : 'GET', headers: { cookie, ...(body && { 'Content-Type': 'application/json' }), ...extra },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { saved, calls, request, finished };
}

test('narrow Apple setup session can only verify and save the selected real calendar', async t => {
  const { saved, calls, request, finished } = await fixture(t);
  assert.equal((await request('/calendar-connect/')).status, 200);
  assert.equal((await request(api + 'status', null, '')).status, 401);
  assert.equal((await request('/api/timeagent/state')).status, 401);
  assert.equal((await request('/api/workbench/calendar-launch', {})).status, 401);
  assert.equal((await request(api + 'discover', credentials, 'setup=alice', { Origin: 'https://other.test' })).status, 403);
  const result = await (await request(api + 'discover', credentials)).json();
  assert.deepEqual(result.calendars, [{ index: 0, name: '工作', readOnly: true }, { index: 1, name: '个人', readOnly: false }]);
  assert(!JSON.stringify(result).includes(credentials.email) && !JSON.stringify(result).includes(credentials.password));
  assert.equal(saved.length, 0);
  const choice = { attempt: result.attempt, index: 1 };
  assert.equal((await request(api + 'select', choice, 'setup=bob')).status, 409);
  assert.equal((await request(api + 'select', { ...choice, index: 3 })).status, 400);
  assert.deepEqual(await (await request(api + 'select', choice)).json(), {
    status: 'connected', calendarName: '个人', readOnly: false, next24Hours: 1 });
  assert.equal((await request(api + 'select', choice)).status, 401);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].ICLOUD_CALENDAR_ID, 'home-id');
  assert.deepEqual(calls, ['icloud_calendar_discover', 'icloud_calendar_list']);
  assert.deepEqual(finished, ['setup=alice']);
  assert.deepEqual(await (await request(api + 'status', null, 'setup=bob')).json(), { hasSavedAccount: true, canSkip: true });
  const reused = await (await request(api + 'discover', { saved: true }, 'setup=bob')).json();
  assert.equal(reused.status, 'choose-calendar');
});

test('skip while an Apple read is in flight prevents saving the skipped connection', async t => {
  let reading, resume;
  const began = new Promise(resolve => { reading = resolve; });
  const proceed = new Promise(resolve => { resume = resolve; });
  const pending = await fixture(t, { calendars: [calendars[1]], beforeRead: () => { reading(); return proceed; } });
  const write = pending.request(api + 'discover', credentials);
  await began;
  pending.finished.push('setup=alice');
  resume();
  assert.equal((await write).status, 409);
  assert.equal(pending.saved.length, 0);
});

test('all-calendar setup commits the selection only after verifying every calendar', async t => {
  let reads = 0;
  const { saved, finished, request } = await fixture(t, { beforeRead() {
    if (++reads === 2) throw new Error('second calendar is temporarily unavailable');
  } });
  const { attempt } = await (await request(api + 'discover', credentials)).json();
  const choice = { attempt, scope: 'all' };
  assert.equal((await request(api + 'select', { ...choice, index: 0 })).status, 400);
  assert.equal((await request(api + 'select', choice)).status, 502);
  assert.equal(saved.length, 0);
  assert.equal(finished.length, 0);
  const response = await request(api + 'select', choice);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.next24Hours, 2);
  assert.equal(result.readOnly, true);
  assert.deepEqual(saved.map(record => record.ICLOUD_CALENDAR_ID), ['*']);
});

test('one calendar verifies in a single submit and failed Apple reads leave previous credentials alone', async t => {
  const single = await fixture(t, { calendars: [calendars[1]] });
  const response = await single.request(api + 'discover', credentials);
  assert.equal((await response.json()).status, 'connected');
  assert.equal(single.saved.length, 1);
  const failed = await fixture(t, { calendars: [calendars[1]], failVerification: true });
  const denied = await failed.request(api + 'discover', credentials);
  assert.equal(denied.status, 502); assert(!(await denied.text()).includes(credentials.password));
  assert.equal(failed.saved.length, 0); assert.deepEqual(failed.finished, []);
});
