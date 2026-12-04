import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { listOnboardingIntegrations, readCalendarChoices, saveVerifiedGoogleCalendar } from '../../scripts/lifepilot-onboarding.mjs';

const path = '/api/onboarding/integrations';
const key = 'only-accepted-in-this-isolated-workspace';

async function fixture(t, overrides = {}) {
  const saved = new Map();
  const exchanges = [];
  const app = createApplication({ mode: 'personal', file: ':memory:', startJobs: false,
    env: { AGENT_SEED_DEMO: 'false', AGENT_WORKBENCH_TOKEN: key },
    onboardingIntegrations: {
      list: async () => [...saved.keys()], save: async (id, fields) => saved.set(id, fields), reload: async () => {},
      fetch: async (url, { body }) => {
        exchanges.push({ url, body });
        return Response.json({ code: 0, access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', expires_in: 3600 });
      },
      ...overrides,
    },
  });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(() => app.close());
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (route, options = {}) => fetch(origin + route, { redirect: 'manual', ...options });
  const post = (route, body, headers = {}) => request(route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const login = await post('/api/workbench/session', { token: key });
  const headers = { cookie: login.headers.get('set-cookie').split(';', 1)[0] };
  return { origin, request, post, headers, saved, exchanges };
}

test('managed setup requires operator access, and manual credentials never appear in responses', async t => {
  const { request, post, headers, saved } = await fixture(t);
  assert.equal((await request(path)).status, 401);
  assert.equal((await post(`${path}/notion`, { credentials: { NOTION_TOKEN: 'protected-value' } })).status, 401);
  const listing = (await (await request(path, { headers })).json()).providers;
  assert.equal(listing.length, 5);
  const result = await post(`${path}/notion`, { credentials: { NOTION_TOKEN: 'protected-value' } }, headers);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { configured: true });
  assert.equal(saved.get('notion').NOTION_TOKEN, 'protected-value');
  const updated = await (await request(path, { headers })).text();
  assert.equal(JSON.parse(updated).providers.find(item => item.id === 'notion').configured, true);
  assert(!updated.includes('protected-value'));
  assert.equal((await request(path, { headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
});

test('Feishu OAuth matches the browser proof, exchanges PKCE once and accepts a cross-site callback', async t => {
  const { origin, request, post, headers, saved, exchanges } = await fixture(t);
  const started = await post(`${path}/feishu`, { oauth: true, credentials: { FEISHU_CLIENT_ID: 'cli_virtual', FEISHU_CLIENT_SECRET: 'secret' } }, headers);
  assert.equal(started.status, 200);
  const authorization = new URL((await started.json()).authorizationUrl);
  assert.equal(authorization.host, 'accounts.feishu.cn');
  assert.equal(authorization.searchParams.get('redirect_uri'), `${origin}${path}/feishu/callback`);
  assert.equal(authorization.searchParams.get('scope'), 'task:task:write offline_access');
  assert(!authorization.href.includes('secret'));
  const callback = `${path}/feishu/callback?code=synthetic-code&state=${authorization.searchParams.get('state')}`;
  const crossSite = { 'Sec-Fetch-Site': 'cross-site' };
  assert.equal((await request(callback, { headers: crossSite })).headers.get('location'), '/?connectError=feishu#integrations');
  assert.equal(exchanges.length, 0);
  const browser = started.headers.get('set-cookie').split(';', 1)[0];
  const returned = await request(callback, { headers: { ...crossSite, cookie: browser } });
  assert.equal(returned.headers.get('location'), '/?connected=feishu#integrations');
  assert.equal(exchanges[0].url, 'https://accounts.feishu.cn/oauth/v3/token');
  assert.equal(createHash('sha256').update(exchanges[0].body.get('code_verifier')).digest('base64url'), authorization.searchParams.get('code_challenge'));
  assert.equal(saved.get('feishu').FEISHU_REFRESH_TOKEN, 'synthetic-refresh');
  assert.equal((await request(callback, { headers: { ...crossSite, cookie: browser } })).headers.get('location'), '/?connectError=feishu#integrations');
  assert.equal(exchanges.length, 1);
});

test('Google Tasks OAuth requests only Tasks scopes and stores its own refreshing credentials', async t => {
  const { request, post, headers, saved, exchanges } = await fixture(t);
  const started = await post(`${path}/google-tasks`, { oauth: true, credentials: { GOOGLE_TASKS_CLIENT_ID: 'tasks-client',
    GOOGLE_TASKS_CLIENT_SECRET: 'tasks-client-key', GOOGLE_TASKLIST_ID: 'selected-list' } }, headers);
  const authorization = new URL((await started.json()).authorizationUrl);
  assert.equal(authorization.origin, 'https://accounts.google.com');
  assert.equal(authorization.searchParams.get('scope'), 'https://www.googleapis.com/auth/tasks');
  const callback = `${path}/google-tasks/callback?code=synthetic-code&state=${authorization.searchParams.get('state')}`;
  const cookie = started.headers.get('set-cookie').split(';', 1)[0];
  assert.equal((await request(callback, { headers: { cookie, 'Sec-Fetch-Site': 'cross-site' } })).headers.get('location'), '/?connected=google-tasks#integrations');
  assert.equal(exchanges[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(saved.get('google-tasks').GOOGLE_TASKS_REFRESH_TOKEN, 'synthetic-refresh');
  assert.equal(saved.get('google-tasks').GOOGLE_TASKLIST_ID, 'selected-list');
  assert(!saved.has('gmail'));
});

test('workbench Google Calendar verifies the selected calendar before saving to the calendar account', async t => {
  const root = await mkdtemp(join(tmpdir(), 'timeskill-calendar-web-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const selections = [];
  const options = { root, port: 0, reload: false, fetch: async (input, init) => {
    const url = new URL(input);
    if (url.origin === 'https://oauth2.googleapis.com') {
      assert.equal(init.body.get('grant_type'), 'refresh_token');
      assert.equal(init.body.get('client_id'), 'calendar-client');
      return Response.json({access_token:'calendar-fixture-access'});
    }
    assert.equal(init.headers.Authorization, 'Bearer calendar-fixture-access');
    assert.equal(url.origin, 'https://www.googleapis.com');
    selections.push(url.pathname);
    return Response.json({}, {status: url.pathname.includes('unavailable') ? 404 : 200});
  }};
  const { request, post, headers, saved } = await fixture(t, {
    saveGoogleCalendar: fields => saveVerifiedGoogleCalendar(fields, options),
  });
  const listing = await (await request('/api/timeagent/integrations', {headers})).json();
  const schema = listing.providers.find(item => item.id === 'google-calendar');
  assert(schema.oauthFields.some(field => field.key === 'GOOGLE_CALENDAR_ID'));
  assert(schema.fields.some(field => field.key === 'GOOGLE_REFRESH_TOKEN' && field.secret));
  assert(!(await (await request(path, {headers})).json()).providers.some(item => item.id === 'google-calendar'));
  const fields = {GOOGLE_CLIENT_ID:'calendar-client', GOOGLE_CLIENT_SECRET:'calendar-secret', GOOGLE_CALENDAR_ID:'lab@example.com'};
  const start = await post(path + '/google-calendar', {oauth:true, returnTo:'connections', credentials:fields}, headers);
  const consent = new URL((await start.json()).authorizationUrl);
  assert.equal(consent.searchParams.get('scope'), 'https://www.googleapis.com/auth/calendar.events');
  const callback = await request(path + '/google-calendar/callback?code=fixture-code&state=' + consent.searchParams.get('state'),
    {headers:{cookie:start.headers.get('set-cookie').split(';',1)[0], 'Sec-Fetch-Site':'cross-site'}});
  assert.equal(callback.headers.get('location'), '/?connected=google-calendar#connections/google-calendar');
  assert.deepEqual(selections, ['/calendar/v3/calendars/lab%40example.com/events']);
  assert.equal((await readCalendarChoices(options)).choices[0].selection, 'lab@example.com');
  const update = credentials => post(path + '/google-calendar', {credentials:{...fields,GOOGLE_REFRESH_TOKEN:'calendar-fixture-refresh',...credentials}}, headers);
  assert.equal((await update({GOOGLE_CALENDAR_ID:'unavailable'})).status, 502);
  assert.equal((await readCalendarChoices(options)).choices[0].selection, 'lab@example.com');
  assert.equal((await update({GOOGLE_CALENDAR_ID:''})).status, 200);
  assert.equal((await readCalendarChoices(options)).choices[0].selection, 'primary');
  assert.equal(saved.size, 0);
  assert.deepEqual(await listOnboardingIntegrations(options), []);
});
