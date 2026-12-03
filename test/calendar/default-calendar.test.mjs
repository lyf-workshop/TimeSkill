import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultCalendarStatus, openGoogleCalendar, syncSelectedCalendar } from '../../scripts/lifepilot-connect-calendar.mjs';
import { selectCalendar } from '../../src/server/calendar-planning.mjs';

const apple = { provider: 'icloud', selection: 'personal', revision: 'apple-version' };
const google = { provider: 'google', selection: 'primary', revision: 'google-version' };
const load = (choices, preferred = null) => async () => ({ preferred, choices });
const refuse = () => assert.fail('This state must not start synchronization or change the default.');

test('first use, legacy unselected credentials, ambiguous choices, and local-only are distinct without I/O', async () => {
  for (const [choices, preferred, status] of [
    [[], null, 'not-connected'], [[{ ...apple, selection: undefined }], null, 'needs-selection'],
    [[apple, google], null, 'choose-default'], [[google], 'icloud', 'not-connected'],
    [[apple, google], 'local', 'local-only'],
  ]) {
    const result = await defaultCalendarStatus({ load: load(choices, preferred), sync: refuse, remember: refuse });
    assert.equal(result.status, status);
    if (status === 'choose-default') assert.deepEqual(result.providers, ['icloud-calendar', 'google-calendar']);
  }
});

test('the unique or preferred calendar is verified with its real identity and never silently replaced', async () => {
  for (const [choices, preferred, expected] of [[[apple], null, apple], [[google], null, google], [[google, apple], 'icloud', apple]]) {
    const result = await defaultCalendarStatus({ load: load(choices, preferred), remember: refuse,
      sync: async (provider, selection) => {
        assert.equal(provider, expected.provider);
        assert.equal(selection, expected.selection);
        return { calendarName: '个人', eventsSynced: 0, token: 'should-stay-private' };
      } });
    assert.deepEqual(result, { status: 'connected', provider: expected.provider + '-calendar', calendarName: '个人', eventsSynced: 0 });
  }
  const attempts = [];
  const failure = await defaultCalendarStatus({ load: load([google, apple], 'icloud'), remember: refuse,
    sync: async provider => { attempts.push(provider); throw Error('secret test credential'); } });
  assert.deepEqual(attempts, ['icloud']);
  assert.equal(failure.status, 'sync-failed');
  assert(!JSON.stringify(failure).includes('secret'));
});

test('adopting a different default is explicit and persists only after a verified read', async () => {
  const selected = [];
  const options = { load: load([apple, google], 'icloud'), setDefault: 'google', remember: value => selected.push(value) };
  const failed = await defaultCalendarStatus({ ...options, sync: async () => { throw Error(); } });
  assert.equal(failed.status, 'sync-failed');
  assert.deepEqual(selected, []);
  const verified = await defaultCalendarStatus({ ...options, sync: async () => ({ calendarName: '学校', eventsSynced: 2 }) });
  assert.equal(verified.provider, 'google-calendar');
  assert.deepEqual(selected, [google]);
  const local = await defaultCalendarStatus({ ...options, setDefault: 'local', sync: refuse });
  assert.equal(local.status, 'local-only');
  assert.deepEqual(selected, [google, { provider: 'local' }]);
});

test('status and selection synchronize with the correct host token and reject a response for another client', async () => {
  const clients = ['codex', 'openclaw', 'claude', 'gemini', 'qoder'];
  const service = async () => ({ url: 'http://127.0.0.1:50000', settings: { clients: Object.fromEntries(clients.map(id => [id, 'test-' + id])) } });
  for (const client of clients) {
    const fetch = async (url, options) => {
      assert.equal(url.pathname, '/api/skill/v1');
      assert.equal(options.headers.Authorization, 'Bearer test-' + client);
      assert.deepEqual(JSON.parse(options.body), { tool: 'sync_calendar', arguments: { provider: 'icloud-calendar' } });
      return Response.json({ clientId: client, result: { provider: 'icloud-calendar', calendarId: 'personal', calendarName: '个人', eventsSynced: 0 } });
    };
    const result = await defaultCalendarStatus({ client, setDefault: 'icloud', load: load([apple]), remember: () => {},
      sync: (provider, selection, id) => syncSelectedCalendar(provider, selection, id, { service, fetch }) });
    assert.equal(result.status, 'connected');
  }
  await assert.rejects(syncSelectedCalendar('icloud', 'personal', 'other-client', { service: refuse }), /不支持的日历客户端/);
  await assert.rejects(syncSelectedCalendar('icloud', 'personal', 'openclaw', { service,
    fetch: async () => Response.json({ clientId: 'codex', result: { provider: 'icloud-calendar', calendarId: 'personal', eventsSynced: 0 } }) }), /同步结果/);
});

test('the Google guide reuses a verified connection and only opens a window for first use or explicit replacement', async () => {
  const result = await openGoogleCalendar({ platform: 'win32', load: load([google]), launch: refuse,
    sync: async () => ({ calendarName: '学校', eventsSynced: 0 }) });
  assert.equal(result.status, 'connected');
  const calls = [];
  const fresh = { platform: 'win32', load: load([]), sync: refuse, launch: request => { calls.push(request.args); return true; } };
  assert.equal((await openGoogleCalendar(fresh)).status, 'awaiting-authorization');
  assert.equal((await openGoogleCalendar({ ...fresh, reconnect: true, load: refuse })).status, 'awaiting-authorization');
  assert.deepEqual(calls, [['--calendar', 'google'], ['--calendar', 'google']]);
  await openGoogleCalendar({ ...fresh, client: 'openclaw' });
  assert.deepEqual(calls.at(-1), ['--calendar', 'google', '--client', 'openclaw']);
  assert.equal((await openGoogleCalendar({ ...fresh, platform: 'linux', launch: refuse })).status, 'needs-terminal');
});

test('unqualified backend operations use a selected provider and reject ambiguous or local-only targets', () => {
  const both = { ICLOUD_CALENDAR_USERNAME: 'test@example.invalid', ICLOUD_CALENDAR_APP_PASSWORD: 'secret-test',
    GOOGLE_CALENDAR_ACCESS_TOKEN: 'secret-test' };
  assert.throws(() => selectCalendar(both), /选择默认日历/);
  assert.equal(selectCalendar({ ...both, AGENT_DEFAULT_CALENDAR_PROVIDER: 'icloud-calendar' }).id, 'icloud-calendar');
  assert.throws(() => selectCalendar({ ...both, AGENT_DEFAULT_CALENDAR_PROVIDER: 'local' }), /本机日程/);
  assert.equal(selectCalendar({ ...both, AGENT_DEFAULT_CALENDAR_PROVIDER: 'local' }, 'google-calendar').id, 'google-calendar');
});
