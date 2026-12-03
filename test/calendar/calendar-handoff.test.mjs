import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { createCalendarBrowserSessions, prepareCalendarHandoff, progressPath, registerPath } from '../../src/server/calendar-handoff.mjs';
import { openCalendarBrowser } from '../../scripts/lifepilot-calendar-browser.mjs';

test('only an authorized desktop launch can open a single short-lived iCloud setup session', () => {
  const start = Date.now();
  let now = start;
  const key = 'test-operator-key';
  const sessions = createCalendarBrowserSessions(key, () => now);
  const request = { headers: {} };
  let cookie;
  const res = { setHeader(name, value) { assert.equal(name, 'Set-Cookie'); cookie = value; } };
  const issued = prepareCalendarHandoff('openclaw', key, now);
  const authorization = 'TimeAgent-Calendar ' + issued.ticket;
  assert(!issued.authorization.includes(issued.ticket));
  assert(!sessions.register(prepareCalendarHandoff('codex', 'other-key', now).authorization));
  assert(!sessions.register(issued.authorization.replace('openclaw', 'codex')));
  assert(!sessions.exchange(authorization, res));
  assert(sessions.register(issued.authorization));
  assert.equal(sessions.progress(issued.authorization), 'waiting');
  assert.equal(sessions.progress(issued.authorization.replace('openclaw', 'codex')), null);
  assert(sessions.exchange(authorization, res));
  assert.equal(sessions.progress(issued.authorization), 'opened');
  assert(!sessions.register(issued.authorization));
  assert(!sessions.exchange(authorization, res));
  assert.match(cookie, /; HttpOnly; SameSite=Strict; Path=\/api\/onboarding\/calendar\/icloud\//);
  assert(!cookie.includes(key) && !cookie.includes(issued.ticket));
  request.headers.cookie = cookie.split(';')[0];
  assert.equal(sessions.clientFor(request), 'openclaw');
  sessions.finish(request, res);
  assert.equal(sessions.progress(issued.authorization), 'saved');
  assert(!sessions.allows(request));
  assert.match(cookie, /Max-Age=0/);
  const skipped = prepareCalendarHandoff('codex', key, now);
  assert(sessions.register(skipped.authorization));
  assert(sessions.exchange('TimeAgent-Calendar ' + skipped.ticket, res));
  request.headers.cookie = cookie.split(';')[0];
  sessions.setSaving(request, true);
  assert.equal(sessions.finish(request, res, true), false);
  sessions.setSaving(request, false);
  sessions.finish(request, res, true);
  assert.equal(sessions.progress(skipped.authorization), 'skipped');
  assert(!sessions.allows(request));

  const unused = prepareCalendarHandoff('codex', key, now);
  const active = prepareCalendarHandoff('codex', key, now);
  assert(sessions.register(unused.authorization));
  assert(sessions.register(active.authorization));
  assert(sessions.exchange('TimeAgent-Calendar ' + active.ticket, res));
  request.headers.cookie = cookie.split(';')[0];
  now += 3 * 60_000 + 1;
  assert(!sessions.exchange('TimeAgent-Calendar ' + unused.ticket, res));
  assert(sessions.allows(request));
  now += 20 * 60_000;
  assert(!sessions.allows(request));
});

test('a waiting agent resumes its own request only after the browser saves the selected calendar', async t => {
  const key = 'test-workbench-key';
  const sessions = createCalendarBrowserSessions(key);
  const server = createServer((req, res) => {
    if (req.url === registerPath && sessions.register(req.headers.authorization)) return res.end('{}');
    if (req.url === progressPath) return res.end(JSON.stringify({ progress: sessions.progress(req.headers.authorization) }));
    res.writeHead(403).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const calls = [];
  const result = await openCalendarBrowser({ client: 'openclaw', wait: true, service: async () => ({ url, settings: { workbenchToken: key } }),
    open(link) {
      const target = new URL(link);
      assert.equal(target.origin, url);
      assert.equal(target.pathname, '/calendar-connect/');
      const ticket = new URLSearchParams(target.hash.slice(1)).get('ticket');
      const request = { headers: {} };
      const response = { setHeader(_, value) { request.headers.cookie = value.split(';')[0]; } };
      assert(sessions.exchange('TimeAgent-Calendar ' + ticket, response));
      assert.equal(sessions.clientFor(request), 'openclaw');
      calls.push('opened');
      setTimeout(() => { sessions.finish(request, response); calls.push('saved'); }, 30);
      return true;
    },
    verify() { calls.push('sync'); return { status: 'connected', calendarName: '示例' }; },
  });
  assert.deepEqual(calls, ['opened', 'saved', 'sync']);
  assert.deepEqual(result, { status: 'connected', calendarName: '示例' });
});

test('calendar setup tickets preserve the originating client for each supported Agent', () => {
  const key = 'local-test-key';
  const sessions = createCalendarBrowserSessions(key);
  for (const client of ['claude', 'gemini', 'qoder']) {
    const issued = prepareCalendarHandoff(client, key);
    assert(sessions.register(issued.authorization));
    const request = { headers: {} };
    assert(sessions.exchange('TimeAgent-Calendar ' + issued.ticket, {
      setHeader(_, value) { request.headers.cookie = value.split(';')[0]; },
    }));
    assert.equal(sessions.clientFor(request), client);
    assert.equal(sessions.progress(issued.authorization), 'opened');
  }
  assert.throws(() => prepareCalendarHandoff('unknown', key), /客户端无效/);
});
