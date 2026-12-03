import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callIntegration, callIntegrationUndo, getIntegrationTools, publishGoogleFocusBlock,
} from '../../src/server/integrations.mjs';

const env = { GOOGLE_CALENDAR_ACCESS_TOKEN: 'mock-calendar-adapter-token' };
const args = {
  calendarId: 'personal@example.test',
  eventId: 'ba1234567890abcdef',
  workspaceId: 'workspace-a',
  taskId: 'task-123',
  blockId: 'stable-block-1',
  title: 'Practice graph traversal',
  start: '2026-11-30T09:00:00-06:00',
  end: '2026-11-30T10:00:00-06:00',
};
const path = '/calendar/v3/calendars/personal%40example.test/events';
const etag = '"focus-v1"';
const privateProperties = { banxingWorkspaceId: args.workspaceId, banxingTaskId: args.taskId, banxingBlockId: args.blockId };

test('publishing a stable block tags and reconciles one Google event with version-guarded undo', async () => {
  assert(!getIntegrationTools(env).some(tool => tool.name === 'banxing_google_focus_publish'));
  const requests = [];
  let event;
  const fetch = async (url, options) => {
    const { origin, pathname, searchParams } = new URL(url);
    assert.equal(origin, 'https://www.googleapis.com');
    assert.equal(options.headers.Authorization, `Bearer ${env.GOOGLE_CALENDAR_ACCESS_TOKEN}`);
    assert.equal(options.redirect, 'error');
    requests.push(options.method);
    if (options.method === 'POST') {
      assert.equal(pathname, path);
      assert.equal(searchParams.get('sendUpdates'), 'none');
      const body = JSON.parse(options.body);
      assert.deepEqual(body, {
        id: args.eventId,
        summary: args.title,
        start: { dateTime: '2026-11-30T15:00:00.000Z' },
        end: { dateTime: '2026-11-30T16:00:00.000Z' },
        transparency: 'opaque',
        visibility: 'private',
        extendedProperties: { private: privateProperties },
      });
      if (event) return new Response(null, { status: 409 });
      event = { ...body, etag, status: 'confirmed', htmlLink: 'https://calendar.google.com/calendar/event?eid=mock',
        extendedProperties: { private: { ...privateProperties, unrelatedKey: 'never included in mapped results' } } };
      return Response.json(event);
    }
    if (options.method === 'DELETE') {
      assert.equal(pathname, `${path}/${args.eventId}`);
      assert.equal(options.headers['If-Match'], etag);
      return new Response(null, { status: 204 });
    }
    if (pathname === path) return Response.json({ items: [
      event,
      { id: 'ordinary', summary: 'Regular event', start: { dateTime: args.start }, end: { dateTime: args.end } },
    ], timeZone: 'America/Chicago' });
    assert.equal(pathname, `${path}/${args.eventId}`);
    return Response.json({ ...event, start: { dateTime: args.start }, end: { dateTime: args.end } });
  };
  const ctx = { env, fetch };
  const first = await callIntegration('banxing_google_focus_publish', args, ctx);
  assert.equal(first.created, true);
  assert.equal(first.data.id, args.eventId);
  assert.equal(first.data.etag, etag);
  assert(first.data.busy);
  assert.deepEqual(first.undo, { name: 'google_calendar_delete', args: { calendarId: args.calendarId, eventId: args.eventId, etag } });

  const repeated = await publishGoogleFocusBlock(args, ctx);
  assert.equal(repeated.created, false);
  assert.deepEqual(repeated.undo, first.undo);
  const { data: list } = await callIntegration('google_calendar_list', {
    calendarId: args.calendarId, start: args.start, end: args.end,
  }, ctx);
  for (const [key, value] of Object.entries(privateProperties)) {
    assert.equal(list.items[0][key], value);
    assert(!Object.hasOwn(list.items[1], key));
  }
  assert(!Object.hasOwn(list.items[0], 'unrelatedKey'));
  await callIntegrationUndo(first.undo, ctx);
  assert.deepEqual(requests, ['POST', 'POST', 'GET', 'GET', 'DELETE']);
});

test('a Google event collision only reconciles a matching workbench event', async () => {
  const matching = {
    id: args.eventId,
    summary: args.title,
    start: { dateTime: args.start },
    end: { dateTime: args.end },
    extendedProperties: { private: privateProperties },
  };
  for (const existing of [
    { ...matching, extendedProperties: { private: { ...privateProperties, banxingWorkspaceId: 'other-workspace' } } },
    { ...matching, start: { dateTime: '2026-11-30T08:00:00-06:00' } },
    { ...matching, attendees: [{ email: 'guest@example.test' }] },
    { ...matching, status: 'cancelled' },
  ]) {
    const requests = [];
    const fetch = async (_url, options) => {
      requests.push(options.method);
      return options.method === 'POST' ? new Response(null, { status: 409 }) : Response.json(existing);
    };
    await assert.rejects(publishGoogleFocusBlock(args, { env, fetch }), { httpStatus: 409, uncertain: false });
    assert.deepEqual(requests, ['POST', 'GET']);
  }
  const failedLookup = async (_url, options) => new Response(null, { status: options.method === 'POST' ? 409 : 503 });
  await assert.rejects(publishGoogleFocusBlock(args, { env, fetch: failedLookup }), { httpStatus: 503, uncertain: true });
  const unexpectedCreateResult = async () => Response.json({ ...matching, id: 'wrong-event' });
  await assert.rejects(publishGoogleFocusBlock(args, { env, fetch: unexpectedCreateResult }), { uncertain: true });
});

test('Google course publication confirms an explicit popup or disables the calendar default', async () => {
  const course = { ...args, title: 'Data Structures', location: 'Science Hall, A101', notes: 'Bring a laptop\nRead chapter 4' };
  for (const [reminderMinutes, overrides] of [[30, [{ method: 'popup', minutes: 30 }]], [null, []]]) {
    const fetch = async (url, options) => {
      assert.equal(new URL(url).pathname, path);
      assert.equal(options.method, 'POST');
      const body = JSON.parse(options.body);
      assert.equal(body.location, course.location);
      assert.equal(body.description, course.notes);
      assert.deepEqual(body.reminders, { useDefault: false, overrides });
      const reminders = reminderMinutes === null ? { useDefault: false } : { useDefault: false, overrides: [{ minutes: 30, method: 'popup' }] };
      return Response.json({ ...body, reminders, etag, status: 'confirmed' });
    };
    const published = await publishGoogleFocusBlock({ ...course, reminderMinutes }, { env, fetch });
    assert.equal(published.data.title, course.title);
    assert.equal(published.undo.args.etag, etag);
  }
});

test('invalid publication identity or timing fails before calling Google', async () => {
  let requests = 0;
  const ctx = { env, fetch: async () => { requests += 1; } };
  await assert.rejects(publishGoogleFocusBlock({ ...args, eventId: 'xinvalid' }, ctx));
  await assert.rejects(publishGoogleFocusBlock({ ...args, workspaceId: '' }, ctx));
  await assert.rejects(publishGoogleFocusBlock({ ...args, end: args.start }, ctx));
  assert.equal(requests, 0);
});
