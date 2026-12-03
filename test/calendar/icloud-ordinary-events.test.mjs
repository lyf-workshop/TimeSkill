import assert from 'node:assert/strict';
import test from 'node:test';
import ICAL from 'ical.js';
import { icloudAccountId } from '../../src/server/icloud-preferences.mjs';
import { ordinaryEventFixture, baseEnv, collection, ics, vevent, second, target } from '../fixtures/icloud-caldav.mjs';

const accountId = icloudAccountId(baseEnv);
const first = { accountId, title: '材料组会', start: '2026-12-04T15:00:00+08:00', end: '2026-12-04T16:00:00+08:00' };
const later = { accountId, start: '2026-12-04T15:30:00+08:00', end: '2026-12-04T16:30:00+08:00' };
const wholeDay = { start: '2026-12-04T00:00:00+08:00', end: '2026-12-05T00:00:00+08:00' };
const eventId = 'abc12345'.repeat(8);
const resourceId = 'calendar%20item.ics';
const identity = { resourceId, uid: 'other-client-uid@example.test', etag: '"original-v1"' };
const content = (...extra) => ics(...vevent('UID:' + identity.uid, 'SUMMARY:研讨会', 'LOCATION:材料楼 302',
  'DTSTART;TZID=Asia/Shanghai:20261204T150000', 'DURATION:PT1H', 'DESCRIPTION:保留备注', 'X-ORIGINAL:keep',
  'BEGIN:VALARM', 'TRIGGER:-PT15M', 'ACTION:DISPLAY', 'DESCRIPTION:出发', 'END:VALARM', ...extra));

test('creates in exactly one authorized calendar and verifies or safely retries the same resource', async () => {
  const { calendars, call, requests, resources } = ordinaryEventFixture();
  const args = { calendarId: calendars.lab, eventId, ...first, location: '材料楼 302' };
  const saved = await call('icloud_calendar_create', args);
  assert.equal(saved.created, true);
  assert.equal(saved.data.accountId, accountId);
  assert.equal(saved.data.calendarId, calendars.lab);
  assert.equal(saved.data.calendarName, '实验室');
  assert.equal(saved.data.title, first.title);
  assert.equal(saved.data.start, '2026-12-04T07:00:00.000Z');
  assert.equal(saved.data.resourceId, eventId+'.ics');
  assert.equal(saved.data.location, args.location);
  assert.equal((await call('icloud_calendar_create', args)).created, false);
  const puts = requests.filter(req => req.method === 'PUT');
  assert(puts.every(req => req.headers['If-None-Match'] === '*' && req.url === calendars.lab + eventId + '.ics'));
  assert.equal(resources.size, 1);
  await assert.rejects(call('icloud_calendar_create', { ...args, title: '另一事项' }), { httpStatus: 409 });
  for (const bad of ['实验室', '*', calendars.lab.replace('4321', '2222')]) {
    await assert.rejects(call('icloud_calendar_create', { ...args, calendarId: bad }), /已发现的日历编号/);
  }
  const found = await call('icloud_calendar_list', { calendarId: calendars.lab, ...wholeDay });
  assert.equal(found.data.accountId, accountId);
  assert.equal((await call('icloud_calendar_discover')).data.accountId, accountId);
  const [item] = found.data.items;
  assert.equal(item.resourceId, saved.data.resourceId);
  assert.equal(item.uid, saved.data.uid);
  assert.equal(item.etag, saved.data.etag);
  assert.equal(resources.size, 1);
});

test('reschedules the original external event while preserving its UID, alarms, metadata and other calendar', async () => {
  const { calendars, call, resources, requests } = ordinaryEventFixture();
  const record = { body: content('SEQUENCE:7'), etag: identity.etag };
  resources.set(calendars.personal + resourceId, record);
  resources.set(calendars.lab + resourceId, record);
  const original = (await call('icloud_calendar_get', { calendarId: calendars.lab, resourceId })).data;
  assert.equal(original.uid, identity.uid);
  const updated = await call('icloud_calendar_update', { calendarId: calendars.lab, ...identity, ...later });
  assert.equal(updated.data.start, '2026-12-04T07:30:00.000Z');
  assert.equal(updated.data.title, original.title);
  assert.equal(updated.data.location, '材料楼 302');
  assert.equal(updated.data.uid, original.uid);
  assert.equal(updated.data.resourceId, original.resourceId);
  assert.notEqual(updated.data.etag, original.etag);
  const puts = requests.filter(req => req.method === 'PUT');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].headers['If-Match'], identity.etag);
  assert.equal(resources.get(calendars.personal + resourceId), record);
  const event = new ICAL.Component(ICAL.parse(resources.get(calendars.lab + resourceId).body)).getFirstSubcomponent('vevent');
  assert.equal(event.getFirstPropertyValue('description'), '保留备注');
  assert.equal(event.getFirstPropertyValue('sequence'), 8);
  assert.equal(event.getFirstPropertyValue('x-original'), 'keep');
  assert.equal(event.getFirstSubcomponent('valarm').getFirstPropertyValue('trigger').toSeconds(), -900);
  assert.equal(event.getFirstProperty('dtstart').getParameter('tzid'), undefined);
  assert.equal(event.hasProperty('duration'), false);
  await assert.rejects(call('icloud_calendar_update', { calendarId: calendars.lab, ...identity, ...later }), { httpStatus: 412 });
  assert.equal(requests.filter(req => req.method === 'PUT').length, 1);
});

test('refuses ambiguous resources, recurrence, invitations, mismatched identities and missing or revoked write rights', async () => {
  const books = [collection(target, '个人', { write: false }), collection(second, '实验室')];
  const { call, resources, requests } = ordinaryEventFixture({ collections: books });
  resources.set(second + resourceId, { body: content(), etag: identity.etag });
  const args = { calendarId: second, ...identity, ...later };
  for (const extra of ['RRULE:FREQ=WEEKLY', 'ATTENDEE:mailto:person@example.test', 'RECURRENCE-ID:20261204T070000Z']) {
    resources.set(second + resourceId, { body: content(extra), etag: identity.etag });
    await assert.rejects(call('icloud_calendar_update', args), /普通日程/);
  }
  resources.set(second + resourceId, { body: ics(...vevent('UID:' + identity.uid,
    'DTSTART;VALUE=DATE:20261204', 'DTEND;VALUE=DATE:20261205')), etag: identity.etag });
  await assert.rejects(call('icloud_calendar_update', args), /普通日程/);
  resources.set(second + resourceId, { body: content(), etag: identity.etag });
  await assert.rejects(call('icloud_calendar_update', { ...args, uid: 'different' }), { httpStatus: 412 });
  await assert.rejects(call('icloud_calendar_update', { ...args, etag: '*' }), /当前版本/);
  for (const bad of ['../other.ics', '%2e%2e%2fother.ics', 'https://p93-caldav.icloud.com/other.ics']) {
    await assert.rejects(call('icloud_calendar_update', { ...args, resourceId: bad }), /资源标识|不匹配/);
  }
  await assert.rejects(call('icloud_calendar_create', { calendarId: target, ...first, eventId }), /写入权限/);
  await assert.rejects(call('icloud_calendar_update', { ...args, accountId: 'icloud:' + '0'.repeat(64) }), /账户已变化/);
  books[1] = collection(second, '实验室', { write: false });
  await assert.rejects(call('icloud_calendar_update', args), /写入权限/);
  assert.equal(requests.filter(req => req.method === 'PUT').length, 0);
});

test('handles a concurrent modification and reports uncertainty if the post-write readback fails', async () => {
  const raced = ordinaryEventFixture({ intercept(url, options, resources) {
    if (options.method === 'PUT') resources.set(url, { body: content(), etag: '"modified-elsewhere"' });
  } });
  raced.resources.set(second + resourceId, { body: content(), etag: identity.etag });
  await assert.rejects(raced.call('icloud_calendar_update', { calendarId: second, ...identity, ...later }), { httpStatus: 412 });
  assert.equal(raced.resources.get(second + resourceId).etag, '"modified-elsewhere"');
  const uncertain = ordinaryEventFixture({ intercept(url, options) {
    if (options.method === 'GET') return new Response(null, { status: 503 });
  } });
  await assert.rejects(uncertain.call('icloud_calendar_create', { calendarId: target, ...first, eventId }), { uncertain: true });
});
